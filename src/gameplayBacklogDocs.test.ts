/**
 * Docs guard for the gameplay-mechanics backlog record (AH-0MWL7VOJZ009F5F0).
 *
 * The 2026-11-17 gameplay-mechanics review is recorded in the GDD in two
 * places: §8.3 (the six accepted mechanics, each pointing at its authoritative
 * work item) and §11 (the four rejected proposals with their rationale, plus a
 * disposition table covering all ten). This is a deliberate docs grep: the
 * deliverable is the design record, so the guard fails when a section, an
 * entry or the disposition table drifts out of agreement with the rest of the
 * document.
 *
 * Acceptance criteria validated:
 *
 * - AC1: §8.3 exists with a subsection per accepted mechanic, each naming its
 *   work item id (with title) and its priority, and the section states plainly
 *   that nothing in it is scheduled.
 * - AC2: §11 records each rejected idea's rationale and revival condition, and
 *   its disposition table covers all ten proposals exactly once with the
 *   accepted rows naming their work items.
 * - AC3: the disposition table agrees with §8.3 on what has shipped — a
 *   mechanic §8.3 marks shipped is not still sold as an open proposal in §11.
 * - AC4: §9 and §10 precede §11, which precedes the end-of-document line.
 *
 * It does not assert source behaviour (covered by the per-mechanic guards such
 * as `weaponEvolutionDocs.test.ts` and `counterPushDocs.test.ts`).
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const GDD_PATH = path.resolve(process.cwd(), 'docs/Game Design Document.md');
const gdd = fs.readFileSync(GDD_PATH, 'utf8');

/**
 * The six accepted mechanics: their review rank, the work-item id the entry
 * names, the entry heading text and the work-item title quoted in the entry.
 */
const ACCEPTED = [
  {
    rank: 10,
    id: 'AH-0MWL7ORK8007LXJI',
    heading: 'Graze and Danger Multiplier',
    title: 'Graze and Danger Multiplier: reward near-miss dodging with score',
  },
  {
    rank: 8,
    id: 'AH-0MWL7OWPF003E4TP',
    heading: 'Weapon evolutions',
    title: 'Weapon evolutions: fuse two active weapon kinds into an evolved weapon',
  },
  {
    rank: 7,
    id: 'AH-0MWL7P1AO003LKXT',
    heading: 'Anomaly (elite) enemies and wave twists',
    title: 'Anomaly (elite) enemies and wave twists',
  },
  {
    rank: 6,
    id: 'AH-0MVKXT7O70061FXU',
    heading: 'Beat-locked soundtrack and intensity mix',
    title: 'Implement the Music System from the Audio Design Chapter',
  },
  {
    rank: 5,
    id: 'AH-0MWL5376H001WJFZ',
    heading: 'Matchup combat from hex intel',
    title: 'Make hex strengths and weaknesses matter in combat',
  },
  {
    rank: 2,
    id: 'AH-0MWL7P5T50030229',
    heading: 'Pre-emptive counter-push',
    title: 'Pre-emptive counter-push: defuse a pending frontier attack by deploying at its origin',
  },
] as const;

/** The four rejected proposals, keyed by their review rank and heading text. */
const REJECTED = [
  { rank: 9, heading: 'Manual Overdrive' },
  { rank: 4, heading: 'Focus (precision) mode' },
  { rank: 3, heading: 'Extraction banking' },
  { rank: 1, heading: 'Run grade and medals' },
] as const;

/** Collapse markdown line wrapping so a phrase can be matched across lines. */
const flat = (text: string): string => text.replace(/\s+/g, ' ');

/** Slice the document between two markers, asserting both exist in order. */
function slice(doc: string, start: string, end: string): string {
  const from = doc.indexOf(start);
  expect(from, `missing marker: ${start}`).toBeGreaterThanOrEqual(0);
  const to = doc.indexOf(end, from + start.length);
  expect(to, `missing marker after ${start}: ${end}`).toBeGreaterThan(from);
  return doc.slice(from, to);
}

const backlog = slice(
  gdd,
  '### 8.3 Proposed gameplay mechanics',
  '## 9. Appendix: Clarifying Questions',
);
const appendix = slice(
  gdd,
  '## 11. Appendix: Gameplay mechanics considered but not implemented',
  '*End of Game Design Document.*',
);

/** The `####` backlog entry for one accepted mechanic (heading included). */
const backlogEntry = (heading: string): string => {
  const marker = `#### ${heading}`;
  const from = backlog.indexOf(marker);
  expect(from, `missing §8.3 entry: ${marker}`).toBeGreaterThanOrEqual(0);
  const next = backlog.indexOf('\n#### ', from + marker.length);
  return next < 0
    ? backlog.slice(from)
    : backlog.slice(from, next);
};

/** The `###` appendix entry for one rejected idea (heading included). */
const rejectedEntry = (rank: number): string => {
  const marker = `(ranked ${rank})`;
  const at = appendix.indexOf(marker);
  expect(at, `missing §11 entry: ${marker}`).toBeGreaterThanOrEqual(0);
  const from = appendix.lastIndexOf('\n### ', at);
  expect(from, `missing §11 heading for ${marker}`).toBeGreaterThanOrEqual(0);
  const next = appendix.indexOf('\n### ', at);
  return next < 0 ? appendix.slice(from) : appendix.slice(from, next);
};

/** Rows of the disposition table, keyed by rank. */
const dispositionRows = (): Map<number, { mechanic: string; disposition: string; destination: string }> => {
  const table = slice(
    appendix,
    '### Disposition of all ten proposals',
    '\n---',
  );
  const rows = new Map<number, { mechanic: string; disposition: string; destination: string }>();
  for (const line of table.split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells.length < 6) continue;
    const rank = Number(cells[1]);
    if (!Number.isInteger(rank)) continue;
    expect(rows.has(rank), `duplicate disposition row for rank ${rank}`).toBe(false);
    rows.set(rank, {
      mechanic: cells[2],
      disposition: cells[3],
      destination: cells[4],
    });
  }
  return rows;
};

describe('GDD §8.3 records the accepted gameplay-mechanics backlog (AH-0MWL7VOJZ009F5F0)', () => {
  it('states plainly that the section is a backlog, not a schedule (AC1)', () => {
    // The section says plainly that nothing recorded here is scheduled, and
    // explains the *shipped* marker so a landed entry is never mistaken for a
    // proposal (and a proposal never for shipped behaviour).
    expect(flat(backlog)).toMatch(/None of it is scheduled/i);
    expect(flat(backlog)).toMatch(/marked \*shipped\* has landed/i);
    // The rejected proposals are cross-referenced rather than restated.
    expect(flat(backlog)).toMatch(/§11/);
  });

  it('carries one subsection per accepted mechanic naming its work item, title and rank (AC1)', () => {
    for (const mechanic of ACCEPTED) {
      const entry = backlogEntry(mechanic.heading);
      // The heading carries the review rank and the short mechanic name.
      expect(entry.split('\n')[0], mechanic.heading).toContain(`ranked ${mechanic.rank}`);
      // The work item is named in full — title plus id — and the entry states
      // a priority (or that the item was already planned).
      expect(entry, mechanic.id).toContain(mechanic.id);
      expect(flat(entry), mechanic.title).toContain(mechanic.title);
      expect(flat(entry), mechanic.heading).toMatch(/priority|already planned/);
    }
  });

  it('every accepted entry states its loop tier, the gap it closes and the mechanic (AC1)', () => {
    for (const mechanic of ACCEPTED) {
      const entry = backlogEntry(mechanic.heading);
      expect(entry, mechanic.heading).toContain('**Tier:**');
      expect(entry, mechanic.heading).toContain('**Gap:**');
      expect(entry, mechanic.heading).toContain('**Mechanic:**');
    }
  });
});

describe('GDD §11 records the rejected gameplay mechanics and the disposition of all ten (AH-0MWL7VOJZ009F5F0)', () => {
  it('records each rejected idea with its rationale and revival condition (AC2)', () => {
    for (const idea of REJECTED) {
      const entry = rejectedEntry(idea.rank);
      expect(entry, idea.heading).toContain(idea.heading);
      expect(entry, idea.heading).toContain('**What it was:**');
      expect(entry, idea.heading).toContain('**Why rejected:**');
      expect(entry, idea.heading).toContain('**What would revive it:**');
    }
  });

  it('the disposition table covers all ten proposals exactly once (AC2)', () => {
    const rows = dispositionRows();
    const expected = [
      ...ACCEPTED.map((mechanic) => mechanic.rank),
      ...REJECTED.map((idea) => idea.rank),
    ].sort((a, b) => a - b);
    expect([...rows.keys()].sort((a, b) => a - b)).toEqual(expected);
  });

  it('the accepted rows name the same work items §8.3 records (AC2)', () => {
    const rows = dispositionRows();
    for (const mechanic of ACCEPTED) {
      const row = rows.get(mechanic.rank);
      expect(row, `rank ${mechanic.rank}`).toBeDefined();
      expect(row!.destination, `rank ${mechanic.rank}`).toContain(mechanic.id);
    }
    for (const idea of REJECTED) {
      const row = rows.get(idea.rank);
      expect(row, `rank ${idea.rank}`).toBeDefined();
      expect(row!.destination, `rank ${idea.rank}`).toMatch(/this appendix/);
    }
  });

  it('the disposition table agrees with §8.3 on what has shipped (AC3)', () => {
    const rows = dispositionRows();
    for (const mechanic of ACCEPTED) {
      const heading = backlogEntry(mechanic.heading).split('\n')[0];
      const row = rows.get(mechanic.rank)!;
      const shippedInBacklog = /\*\*shipped/i.test(heading);
      const shippedInTable = /shipped/i.test(row.disposition);
      expect(
        shippedInTable,
        `rank ${mechanic.rank} (${mechanic.heading}): §8.3 heading says ` +
          `"${heading}" but the disposition table says "${row.disposition}"`,
      ).toBe(shippedInBacklog);
    }
  });
});

describe('GDD section numbering is intact (AH-0MWL7VOJZ009F5F0)', () => {
  it('§9 and §10 precede §11, which precedes the end-of-document line (AC4)', () => {
    const nine = gdd.indexOf('## 9. Appendix: Clarifying Questions');
    const ten = gdd.indexOf('## 10. Validation Checklist');
    const eleven = gdd.indexOf(
      '## 11. Appendix: Gameplay mechanics considered but not implemented',
    );
    const end = gdd.lastIndexOf('*End of Game Design Document.*');
    expect(nine).toBeGreaterThanOrEqual(0);
    expect(ten).toBeGreaterThan(nine);
    expect(eleven).toBeGreaterThan(ten);
    expect(end).toBeGreaterThan(eleven);
    // Nothing but the closing rule follows the end-of-document line.
    expect(gdd.slice(end).trim()).toBe('*End of Game Design Document.*');
  });
});
