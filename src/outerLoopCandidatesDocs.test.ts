/**
 * Docs guard for the outer-loop candidates document (AH-0MVRNIWHG0099ZS3).
 *
 * This is a deliberate docs grep: it asserts the canonical structure of the
 * design deliverable, not source behaviour. The deliverable is
 * `docs/OUTER_LOOP_CANDIDATES.md`, the decision-ready catalogue of outer-loop
 * candidates for the game (parent AH-0MVNSSY9L001P1CC).
 *
 * It follows the sibling convention established by
 * `src/classicPowerUpWeaponResearchDocs.test.ts` (and
 * `src/classicEnemyResearchDocs.test.ts`) for research catalogues.
 *
 * The guard asserts **headings and required terms only, never prose wording**,
 * so the document stays freely editable by the content slice and by later
 * revisions.
 *
 * Acceptance criteria validated:
 *
 * - AC1: The document exists, frames the problem with the inner/middle/outer
 *   tier definitions and the comparison criteria, and states it is design-only.
 * - AC2/AC3: Each of the three candidates carries the twelve required section
 *   headings.
 * - AC4: A comparison section carries a ranked comparison table.
 * - AC5: The "Considered but not selected" and "Producer decision record"
 *   sections exist.
 * - AC7 (cross-link slice AH-0MVRNJ6BB009IGZX): the document is referenced from
 *   the GDD §8 future-scope section and from the README, and every reference
 *   resolves to a file on disk.
 * - AC11–AC12 (Candidate D slice AH-0MVTE4EOS008RMQ7): Candidate D — Hangar War
 *   carries the twelve required sections plus a Progression rules subsection,
 *   and the cross-cutting progression-rules section exists and names every
 *   candidate.
 * - AC16 (producer decision, AH-0MVNSSY9L001P1CC): the producer chose
 *   Candidate D, the choice is recorded in the decision record with a date and
 *   in GDD §8, the ring timing is an evening's play (5–15 minutes per hex;
 *   ring 1's six hexes derive 30–90 minutes and ring 2's twelve 60–180), the anti-checklist mitigations and the playstyles the
 *   loop must support are documented, and the build-out work item is
 *   cross-referenced from the decision record and the GDD.
 * - Build status (AH-0MVUXCC5J0028OGQ): Candidate D records that it is
 *   **implemented and shipped** (not design-only), names the shipped ring-win
 *   gate and the post-MVP backlog items with their work-item ids, and GDD §8.2
 *   carries the playable ring specification — ring model and growth, the
 *   capture cycle, the resolver and frontier-tick numbers, the defence report,
 *   the measured ring timings and the supported playstyles.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { MAX_EQUIPMENT_SLOTS, POWER_UP_SLOT_CAP } from './core/constants';

const DOC_PATH = path.resolve(
  process.cwd(),
  'docs/OUTER_LOOP_CANDIDATES.md',
);

const GDD_PATH = path.resolve(process.cwd(), 'docs/Game Design Document.md');
const README_PATH = path.resolve(process.cwd(), 'README.md');
const EVALUATION_PATH = path.resolve(process.cwd(), 'docs/EVALUATION.md');

/** The committed ring-timing baseline artifact — the guard's source of truth. */
const RING_TIMING_BASELINE_PATH = path.resolve(
  process.cwd(),
  'docs/dev/ring-timing-baseline.json',
);

/**
 * The measured ring-timing mean the GDD §8.2 prose must quote for a ring and
 * line: `summary.totalMinutes.mean.toFixed(1)` from the committed artifact
 * (AH-0MW0KSCU20096B02). Deriving at test runtime keeps the guard consistent
 * with the artifact — recalibrating the artifact updates the guard without
 * manual edits, and a GDD quote that drifts from the measurement fails.
 */
const ringTimingMean = (ringIndex: number, strategy: string): string => {
  const artifact = JSON.parse(
    fs.readFileSync(RING_TIMING_BASELINE_PATH, 'utf8'),
  ) as Array<{
    ringIndex: number;
    strategy: string;
    summary: { totalMinutes: { mean: number } };
  }>;
  const entry = artifact.find(
    (candidate) =>
      candidate.ringIndex === ringIndex && candidate.strategy === strategy,
  );
  if (!entry) {
    throw new Error(
      `ring-timing baseline artifact ${RING_TIMING_BASELINE_PATH} has no ` +
        `${ringIndex}-${strategy} entry`,
    );
  }
  return entry.summary.totalMinutes.mean.toFixed(1);
};

/**
 * The derived budget verdict the GDD §8.2 prose must quote for a ring and
 * line, read from the committed artifact's own `budget.verdict` so a
 * re-measurement that changes the ruling fails this guard instead of silently
 * drifting from the artefact.
 */
const ringTimingBudgetVerdict = (
  ringIndex: number,
  strategy: string,
): string => {
  const artifact = JSON.parse(
    fs.readFileSync(RING_TIMING_BASELINE_PATH, 'utf8'),
  ) as Array<{
    ringIndex: number;
    strategy: string;
    budget: { verdict: string };
  }>;
  const entry = artifact.find(
    (candidate) =>
      candidate.ringIndex === ringIndex && candidate.strategy === strategy,
  );
  if (!entry) {
    throw new Error(
      `ring-timing baseline artifact ${RING_TIMING_BASELINE_PATH} has no ` +
        `${ringIndex}-${strategy} entry`,
    );
  }
  return entry.budget.verdict;
};

/**
 * The measured per-deployment mean (`summary.deploymentMinutes.mean`) the docs
 * restate for a ring and line, formatted from the committed artifact
 * (AH-0MWFDQCFV007BZE5). The EVALUATION.md "Per-deployment (mean)" column and
 * the OUTER_LOOP_CANDIDATES.md § Session shape split quote this value, so
 * deriving it at test runtime keeps the docs and the artifact in step: a
 * re-measurement that moves the mean fails the guard instead of leaving stale
 * prose behind.
 */
const ringTimingDeploymentMean = (
  ringIndex: number,
  strategy: string,
  decimals = 1,
): string => {
  const artifact = JSON.parse(
    fs.readFileSync(RING_TIMING_BASELINE_PATH, 'utf8'),
  ) as Array<{
    ringIndex: number;
    strategy: string;
    summary: { deploymentMinutes: { mean: number } };
  }>;
  const entry = artifact.find(
    (candidate) =>
      candidate.ringIndex === ringIndex && candidate.strategy === strategy,
  );
  if (!entry) {
    throw new Error(
      `ring-timing baseline artifact ${RING_TIMING_BASELINE_PATH} has no ` +
        `${ringIndex}-${strategy} entry`,
    );
  }
  return entry.summary.deploymentMinutes.mean.toFixed(decimals);
};

/**
 * The modelled **retry** mean (`retryMinutes` averaged over the seeds) the docs
 * restate for a ring and line, formatted from the committed artifact
 * (AH-0MWFDQ9EY004NO4X). Only lost deployments are retried, so this is no
 * longer the per-deployment mean once captures exist; deriving it keeps the
 * § Session shape split honest when the capture/loss mix moves.
 */
const ringTimingRetryMean = (
  ringIndex: number,
  strategy: string,
  decimals = 1,
): string => {
  const artifact = JSON.parse(
    fs.readFileSync(RING_TIMING_BASELINE_PATH, 'utf8'),
  ) as Array<{
    ringIndex: number;
    strategy: string;
    runs: Array<{ retryMinutes: number }>;
  }>;
  const entry = artifact.find(
    (candidate) =>
      candidate.ringIndex === ringIndex && candidate.strategy === strategy,
  );
  if (!entry || entry.runs.length === 0) {
    throw new Error(
      `ring-timing baseline artifact ${RING_TIMING_BASELINE_PATH} has no ` +
        `${ringIndex}-${strategy} runs`,
    );
  }
  const mean =
    entry.runs.reduce((sum, run) => sum + run.retryMinutes, 0) /
    entry.runs.length;
  return mean.toFixed(decimals);
};

/**
 * The work item created to build the chosen loop (AC16).
 *
 * A stable id, asserted so the decision record and GDD §8 can never claim a
 * choice without pointing at the item that builds it.
 */
const BUILD_OUT_ITEM_ID = 'AH-0MVU3VNJI00066YE';

/** The three loop tiers the document must define. */
const TIERS = ['Inner', 'Middle', 'Outer'];

/** The comparison criteria agreed in the work item. */
const CRITERIA = [
  /fiction/i,
  /reuse of shipped systems/i,
  /new[- ]system cost/i,
  /persistence complexity/i,
  /session[- ]length fit/i,
  /legibility of progress/i,
  /gym\s*\/\s*bot testability/i,
  /trivialis/i,
];

/**
 * The three candidates, each keyed by the `## Candidate ...` heading it must
 * carry. Candidates B and C are the two additional directions; Candidate A is
 * the producer's proposal recorded as proposed.
 */
const CANDIDATES = [
  {
    label: 'Candidate A — Contested Regions / Home World',
    heading: /^##\s+Candidate A\s*[—–-]\s*Contested Regions\s*\/\s*Home World\s*$/im,
  },
  {
    label: 'Candidate B — Salvage Fleet',
    heading: /^##\s+Candidate B\s*[—–-]\s*Salvage Fleet\s*$/im,
  },
  {
    label: 'Candidate C — Signal Decode',
    heading: /^##\s+Candidate C\s*[—–-]\s*Signal Decode\s*$/im,
  },
  {
    label: 'Candidate D — Hangar War',
    heading: /^##\s+Candidate D\s*[—–-]\s*Hangar War\s*$/im,
  },
];

/** The twelve required `###` section headings per candidate. */
const REQUIRED_SECTIONS = [
  'Fantasy / pitch',
  'Loop structure',
  'States',
  'New systems required',
  'Reuse of existing systems',
  'Persistence and save model',
  'Session shape',
  'UI / scene surface',
  'Gym testability and the bot',
  'Pillar impact',
  'Effort and risk',
  'Minimal first slice',
];

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Locate `## Candidate ...`'s body: up to the next level-2 heading. */
const candidateSection = (doc: string, heading: RegExp): string => {
  const match = heading.exec(doc);
  if (!match || match.index === undefined) return '';
  const start = match.index;
  const rest = doc.slice(start + match[0].length);
  const nextHeading = /\n##\s+/.exec(rest);
  return nextHeading
    ? rest.slice(0, nextHeading.index)
    : rest;
};

const doc = fs.existsSync(DOC_PATH) ? fs.readFileSync(DOC_PATH, 'utf8') : '';

describe('Outer-loop candidates are documented (AH-0MVRNIWHG0099ZS3)', () => {
  it('the outer-loop candidates document exists (AC1)', () => {
    expect(fs.existsSync(DOC_PATH)).toBe(true);
  });

  // ── AC1: framing — design-only statement, tiers, criteria ───────────

  it('states that the document is design-only and nothing is scheduled (AC1)', () => {
    expect(doc.search(/design[- ]only/i)).toBeGreaterThan(-1);
    expect(doc.search(/not scheduled/i)).toBeGreaterThan(-1);
  });

  it('defines the inner/middle/outer loop tiers (AC1)', () => {
    const tierTable = doc.search(/\|\s*Tier\s*\|/i);
    expect(tierTable).toBeGreaterThan(-1);
    const table = doc.slice(tierTable, tierTable + 1500);
    for (const tier of TIERS) {
      expect(table).toMatch(new RegExp(`\\b${tier}\\b`, 'i'));
    }
    // Timescales: seconds (inner), a run (middle), hours (outer).
    expect(table).toMatch(/seconds/i);
    expect(table).toMatch(/\brun\b/i);
    expect(table).toMatch(/hours/i);
    // The outer loop is the one that does not exist today.
    expect(table).toMatch(/\b(no|does not exist|not)\b/i);
  });

  it('publishes the comparison criteria before the candidates (AC1, AC4)', () => {
    const criteriaIdx = doc.search(/comparison criteria/i);
    const firstCandidateIdx = CANDIDATES[0].heading.exec(doc)?.index ?? -1;
    expect(criteriaIdx).toBeGreaterThan(-1);
    expect(firstCandidateIdx).toBeGreaterThan(criteriaIdx);
    // Every agreed criterion is named.
    for (const criterion of CRITERIA) {
      expect(criteriaIdx >= 0 ? doc.slice(criteriaIdx, firstCandidateIdx) : doc).toMatch(
        criterion,
      );
    }
  });

  // ── AC2/AC3: three candidates, twelve headings each ─────────────────

  describe.each(CANDIDATES.map((candidate) => [candidate.label, candidate.heading] as const))(
    '%s',
    (_label, heading) => {
      const body = candidateSection(doc, heading);

      it('exists as a level-2 section (AC2/AC3)', () => {
        expect(heading.exec(doc)).not.toBeNull();
      });

      it.each(REQUIRED_SECTIONS)(
        'carries the "%s" heading (AC2/AC3)',
        (section) => {
          const headingPattern = new RegExp(
            `^###\\s+${escapeRegExp(section)}\\s*$`,
            'im',
          );
          expect(body).toMatch(headingPattern);
        },
      );

      // AC12 (AH-0MVTE4EOS008RMQ7): every candidate states how it complies
      // with the cross-cutting progression rules.
      it('states how it complies with the progression rules (AC12)', () => {
        expect(body).toMatch(/^###\s+Progression rules\s*$/im);
      });
    },
  );

  // ── AC16: the chosen loop is documented as chosen, with its design ──

  describe('Chosen loop — Candidate D (AC16)', () => {
    const body = candidateSection(doc, CANDIDATES[3].heading);

    it.each([
      'Playstyles supported',
      'Known-ahead intel and anti-checklist mitigations',
    ])('documents the "%s" subsection (AC16)', (section) => {
      expect(body).toMatch(
        new RegExp(`^###\\s+${escapeRegExp(section)}\\s*$`, 'im'),
      );
    });

    it('targets an evening-length one-ring MVP and a larger second ring (AC16)', () => {
      // The budget is authored per hex deployment (5–15 minutes), deriving
      // ring 1's 30–90-minute window (six hexes); ring 2 is 12 hexes.
      expect(body).toMatch(/5\s*[–—-]\s*15\s*minutes/i);
      expect(body).toMatch(/30\s*[–—-]\s*90/i);
      expect(body).toMatch(/12\s+hexes/i);
      expect(body).toMatch(/ring/i);
    });

    it('states a ring-2 grind split whose terms sum to the measured total (AH-0MWFDQCFV007BZE5)', () => {
      // Pin the spend split to the committed artifact: a docs split that does
      // not sum to the measured total (it once stated 4.1 + 24 + 4.1 = 32.2
      // against a 57.0 total) fails here instead of silently drifting.
      const sessionShape =
        /###\s+Session shape\s*\n([\s\S]*?)(?=\n###\s|$)/i.exec(body)?.[1] ?? '';
      expect(sessionShape).not.toBe('');
      // Collapse Markdown's hard line-wrapping so a phrase that spans a line
      // break still matches its stated terms.
      const flat = sessionShape.replace(/\s+/g, ' ');
      const deploy = ringTimingDeploymentMean(2, 'grind'); // "22.2"
      const retry = ringTimingRetryMean(2, 'grind'); // "5.5"
      const total = ringTimingMean(2, 'grind'); // "51.7"
      // The four split terms, each restated from the artifact. The retry term
      // prices the LOST attempts only, so it is its own figure once the ring
      // captures half its hexes (AH-0MWFDQ9EY004NO4X).
      expect(flat).toContain(`${deploy} of measured deployments`);
      expect(flat).toContain('24 between sorties');
      expect(flat).toContain(`${retry} of modelled retries`);
      expect(flat).toContain('0.0 of re-capture');
      // The section states the total as the artifact measures it, and shows the
      // four terms summing to that total.
      expect(flat).toContain(total);
      expect(flat).toContain(`${deploy} + 24 + ${retry} + 0.0 = ${total}`);
    });

    it('makes boss and weapon strength known ahead of a deployment (AC16)', () => {
      expect(body).toMatch(/known ahead/i);
      expect(body).toMatch(/boss/i);
      expect(body).toMatch(/weak/i);
    });

    it('records the playstyles the loop must support (AC16)', () => {
      expect(body).toMatch(/grind/i);
      expect(body).toMatch(/completer|completion/i);
      expect(body).toMatch(/hardest hex/i);
    });

    it('records the post-MVP anti-checklist mitigations (AC16)', () => {
      expect(body).toMatch(/special missions/i);
      expect(body).toMatch(/upgraded bots/i);
      expect(body).toMatch(/extra hull|hull type|upgrade bays/i);
    });

    it('keeps the shipped run loadout when stating Rule 1 compliance (AC16)', () => {
      const rule = /###\s+Progression rules[\s\S]*$/i.exec(body)?.[0] ?? '';
      // The fleet starts minimal, but the run keeps its six slots plus the two
      // slot-free kinds; the outer loop must not strip the middle loop.
      expect(rule).toMatch(/six/i);
      expect(rule).toMatch(/Extra Life/i);
      expect(rule).toMatch(/Mystery UFO/i);
    });
  });

  // ── AC12: cross-cutting progression rules ──────────────────────────

  it('records the progression rules common to every candidate (AC12)', () => {
    const heading = /^##\s+Progression rules common to every candidate\s*$/im.exec(
      doc,
    );
    expect(heading).not.toBeNull();
    const afterHeading = doc.slice((heading?.index ?? 0) + (heading?.[0].length ?? 0));
    const nextHeading = /\n##\s+/.exec(afterHeading);
    const section = nextHeading
      ? afterHeading.slice(0, nextHeading.index)
      : afterHeading;

    // Rule 1: a reduced starting kit, so power is discovered through play.
    expect(section).toMatch(/reduced set of power-ups and upgrades/i);
    // AC16 clarification: the reduction is in what the fleet owns before a run —
    // the shipped run keeps its six shared slots plus the two slot-free kinds.
    expect(section).toMatch(/six/i);
    expect(section).toMatch(/Extra Life/i);
    expect(section).toMatch(/Mystery UFO/i);
    // Rule 2: mini-bosses introduce upgrades/weapons the player must first
    // defeat, then may use.
    expect(section).toMatch(/mini-bosses/i);
    expect(section).toMatch(/defeat/i);
    // The section is published before the candidates and names each of them,
    // so no candidate can quietly opt out.
    const firstCandidateIdx = CANDIDATES[0].heading.exec(doc)?.index ?? -1;
    expect(heading?.index ?? -1).toBeLessThan(firstCandidateIdx);
    for (const candidate of CANDIDATES) {
      expect(section).toContain(candidate.label.split(' — ')[0]);
    }
  });

  // ── AC4: comparison table ──────────────────────────────────────────

  it('contains a "Comparison" section with a criteria comparison table (AC4)', () => {
    const comparisonHeading = /^##\s+Comparison\s*$/im.exec(doc);
    expect(comparisonHeading).not.toBeNull();
    const start = comparisonHeading?.index ?? 0;
    const afterHeading = doc.slice(start + (comparisonHeading?.[0].length ?? 0));
    const nextHeading = /\n##\s+/.exec(afterHeading);
    const section = nextHeading
      ? afterHeading.slice(0, nextHeading.index)
      : afterHeading;

    // A markdown table: a header row, a separator row, at least one body row.
    expect(section).toMatch(/\|.*\|/);
    expect(section).toMatch(/\|[\s:-]+\|/);
    // The table compares all three candidates on the agreed criteria.
    expect(section).toMatch(/Candidate A/i);
    expect(section).toMatch(/Candidate B/i);
    expect(section).toMatch(/Candidate C/i);
    // AC14 (AH-0MVTE4EOS008RMQ7): Candidate D is scored in the same table.
    expect(section).toMatch(/Candidate D/i);
    expect(section).toMatch(/recommend/i);
  });

  // ── AC5: deferrals and the staged producer decision ────────────────

  it('contains a "Considered but not selected" section (AC5)', () => {
    expect(doc).toMatch(/^##\s+Considered but not selected\s*$/im);
  });

  it('contains a "Recommendation" section (AC4)', () => {
    expect(doc).toMatch(/^##\s+Recommendation\s*$/im);
  });

  it('records the producer decision for the chosen candidate (AC5, AC16)', () => {
    const headingMatch = /^##\s+Producer decision record\s*$/im.exec(doc);
    expect(headingMatch).not.toBeNull();
    const start = headingMatch?.index ?? 0;
    const section = doc.slice(start);
    // The record is a table with a follow-on note.
    expect(section).toMatch(/\|.*\|/);
    expect(section).toMatch(/follow[- ]on/i);

    // AC16: the producer chose Candidate D, so its row carries a decision and a
    // date instead of "pending".
    const chosenRow =
      section.split('\n').find((line) => /\|.*Candidate D/i.test(line)) ?? '';
    expect(chosenRow).not.toBe('');
    expect(chosenRow).not.toMatch(/pending/i);
    expect(chosenRow).toMatch(/accept|chosen|selected/i);
    expect(chosenRow).toMatch(/\d{4}-\d{2}-\d{2}/);

    // The decision names the work item that builds the chosen loop.
    expect(section).toContain(BUILD_OUT_ITEM_ID);
  });
});

/**
 * Every markdown link target in `text` that points at the deliverable.
 * Kept deliberately narrow: the guard only resolves links to *this* document
 * (AC7 of the parent item), never the rest of the file's prose.
 */
const outerLoopLinkTargets = (text: string): string[] => {
  const targets: string[] = [];
  const pattern = /\]\(([^)\s]*OUTER_LOOP_CANDIDATES[^)\s]*)\)/g;
  let match: RegExpExecArray | null = pattern.exec(text);
  while (match !== null) {
    targets.push(match[1]);
    match = pattern.exec(text);
  }
  return targets;
};

describe('Outer-loop candidates are cross-linked, not orphaned (AH-0MVRNJ6BB009IGZX)', () => {
  it.each([
    ['the Game Design Document §8 future scope', GDD_PATH],
    ['the README', README_PATH],
  ])('is referenced from %s (AC7)', (_label, filePath) => {
    expect(fs.existsSync(filePath)).toBe(true);
    const text = fs.readFileSync(filePath, 'utf8');
    expect(text).toContain('OUTER_LOOP_CANDIDATES');
  });

  it.each([
    ['the Game Design Document §8 future scope', GDD_PATH],
    ['the README', README_PATH],
  ])('every reference from %s resolves to a file (AC7)', (_label, filePath) => {
    const text = fs.readFileSync(filePath, 'utf8');
    const targets = outerLoopLinkTargets(text);
    // A prose mention without a resolvable link would re-orphan the document.
    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets) {
      const [filePart] = target.split('#');
      const resolved = path.resolve(path.dirname(filePath), filePart);
      expect(fs.existsSync(resolved)).toBe(true);
    }
  });
});

/** The GDD's §8 future-scope text (up to the next level-2 heading). */
const gddFutureScope = (): string => {
  const text = fs.readFileSync(GDD_PATH, 'utf8');
  const heading = /^##\s*8\.\s*Future Scope.*$/im.exec(text);
  if (!heading || heading.index === undefined) return '';
  const rest = text.slice(heading.index + heading[0].length);
  const nextHeading = /\n##\s+/.exec(rest);
  return nextHeading ? rest.slice(0, nextHeading.index) : rest;
};

/** Candidate D's body, up to the next level-2 heading (build status guard). */
const candidateDBody = (): string =>
  candidateSection(doc, CANDIDATES[3].heading);

/** AC of AH-0MVUXCC5J0028OGQ: the build status and the deferred backlog ids. */
describe('Candidate D records its build status (AH-0MVUXCC5J0028OGQ)', () => {
  it('records Candidate D as implemented and shipped', () => {
    const body = candidateDBody();
    expect(body).toMatch(/build status/i);
    expect(body).toMatch(/implemented/i);
    expect(body).toMatch(/shipped/i);
    // The stale "design only, not scheduled" marker is gone from the built
    // candidate's own section; the other three candidates keep theirs.
    expect(body).not.toMatch(/design only, not scheduled/i);
  });

  it('records the shipped ring-end win/lose gate with its work-item id', () => {
    const body = candidateDBody();
    expect(body).toContain('AH-0MVUVL2O2006W4QK');
    expect(body).toMatch(/massed/i);
    expect(body).toMatch(/hangar[- ]falls/i);
    // AH-0MWEZZE5U0028G86 AC2: the States section records the chosen
    // win/lose semantics — a hangar fall is a full campaign reset — instead of
    // the MVP's "no assault / no lose state" deferral note.
    expect(body).toMatch(/full campaign reset/i);
    expect(body).not.toMatch(/no hangar assault pass/i);
    expect(body).not.toMatch(/campaign loss are tracked by/i);
  });

  it('records the post-MVP backlog items with their work-item ids', () => {
    const body = candidateDBody();
    // Special missions, upgraded bots and hex variety.
    expect(body).toContain('AH-0MVWZYIWX0008C55');
    expect(body).toContain('AH-0MVWZYJ740037EZ1');
    expect(body).toContain('AH-0MVWZYQN8007SXIG');
    expect(body).toMatch(/special missions/i);
    expect(body).toMatch(/upgraded bots/i);
  });

  it('keeps the design-only framing for the candidates that are not built', () => {
    expect(doc).toMatch(/design[- ]only/i);
    expect(doc).toMatch(/not scheduled/i);
    // A/B/C remain unbuilt; D is the shipped one.
    expect(doc).toMatch(/Candidates? A[^\n]*\bnot scheduled\b/i);
  });

  it('points at the playable ring specification in GDD §8.2', () => {
    expect(candidateDBody()).toMatch(/§8\.2/);
  });
});

/** AC16: the decision of record, its timing and its cross-references. */
describe('The chosen loop is recorded in the GDD (AC16)', () => {
  it('names Candidate D as the chosen outer loop', () => {
    const scope = gddFutureScope();
    expect(scope).toMatch(/Candidate D/i);
    expect(scope).toMatch(/chose|chosen|selected/i);
  });

  it('records the ring timing the producer set (5–15 minutes per hex deployment)', () => {
    const scope = gddFutureScope();
    expect(scope).toMatch(/5\s*[–—-]\s*15\s*minutes/i);
    expect(scope).toMatch(/30\s*[–—-]\s*90/i);
    expect(scope).toMatch(/60\s*[–—-]\s*180/i);
    expect(scope).toMatch(/12\s+hexes/i);
  });

  it('records the known-ahead intel, the playstyles and the mitigation backlog', () => {
    const scope = gddFutureScope();
    expect(scope).toMatch(/known ahead/i);
    expect(scope).toMatch(/grind/i);
    expect(scope).toMatch(/special missions/i);
    expect(scope).toMatch(/upgraded bots/i);
  });

  it('keeps the shipped run loadout explicit (six slots, Extra Life, Mystery UFO)', () => {
    const scope = gddFutureScope();
    expect(scope).toMatch(/six/i);
    expect(scope).toMatch(/Extra Life/i);
    expect(scope).toMatch(/Mystery UFO/i);
  });

  it('points at the work item that builds the chosen loop', () => {
    expect(gddFutureScope()).toContain(BUILD_OUT_ITEM_ID);
    expect(doc).toContain(BUILD_OUT_ITEM_ID);
  });
});

/** The GDD's §8.2 ring specification (up to the next level-2 heading). */
const gddRingSpec = (): string => {
  const text = fs.readFileSync(GDD_PATH, 'utf8');
  const heading = /^###\s*8\.2\s+Hangar War[^\n]*$/im.exec(text);
  if (!heading || heading.index === undefined) return '';
  const rest = text.slice(heading.index + heading[0].length);
  const nextHeading = /\n##\s/.exec(rest);
  return nextHeading ? rest.slice(0, nextHeading.index) : rest;
};

/** The subsections the playable ring specification must carry. */
const RING_SPEC_SECTIONS = [
  'Entry surface and the ring screens',
  'The hangar and its economy',
  'The hex ring and ring growth',
  'The capture cycle',
  'The defence resolver and the frontier tick',
  'The defence report',
  'Measured ring timings',
  'Supported playstyles',
  'Persistence: one key for hangar and ring',
  'Gym coverage and parity',
];

/** AH-0MVUXCC5J0028OGQ: the ring is documented as a playable mode. */
describe('The ring is specified as a playable mode in the GDD (AH-0MVUXCC5J0028OGQ)', () => {
  it('has a §8.2 ring specification section', () => {
    expect(gddRingSpec().trim().length).toBeGreaterThan(0);
  });

  it.each(RING_SPEC_SECTIONS)('carries the "%s" subsection', (section) => {
    expect(gddRingSpec()).toMatch(
      new RegExp(`^####\\s+${escapeRegExp(section)}\\s*$`, 'im'),
    );
  });

  it('states the ring model and the 6 × n growth rule', () => {
    const spec = gddRingSpec();
    expect(spec).toMatch(/6\s*[×x*]\s*n/);
    expect(spec).toMatch(/ring 1[^\n]*\b6\b|\b6\b[^\n]*ring 1/i);
    expect(spec).toMatch(/ring 2[^\n]*\b12\b|\b12\b[^\n]*ring 2/i);
    // Exactly one weapon hex, and it is the ring's hardest.
    expect(spec).toMatch(/weapon hex/i);
    expect(spec).toMatch(/hardest/i);
  });

  it('states the capture cycle end to end', () => {
    const spec = gddRingSpec();
    expect(spec).toMatch(/capture cycle/i);
    expect(spec).toMatch(/salvage/i);
    expect(spec).toMatch(/boss/i);
    expect(spec).toMatch(/defend/i);
    expect(spec).toMatch(/ring secured/i);
  });

  it('states the shipped resolver and frontier-tick numbers', () => {
    const spec = gddRingSpec();
    // Aggression is redistributed inside a strength-derived budget to a
    // ceiling of 9, with at least one beatable hex left every tick.
    expect(spec).toMatch(/redistributed/i);
    expect(spec).toMatch(/budget/i);
    expect(spec).toMatch(/beatable ceiling/i);
    expect(spec).toMatch(/\b9\b/);
    // +15 % per point of aggression, ±10 % seeded jitter, 85 % attack chance
    // (raised above the old 70 %; the frontier tick telegraphs the wave and
    // scales it with the player's held hexes — AH-0MXCHSUB60010V8J).
    expect(spec).toMatch(/15\s*%/);
    expect(spec).toMatch(/±\s*10\s*%/);
    expect(spec).toMatch(/85\s*%/);
    expect(spec).not.toMatch(/70\s*%\s*attack chance/i);
    expect(spec).toMatch(/telegraph/i);
    expect(spec).toMatch(/heldHexes/);
    // Attack force 2 + the origin neighbour's aggression.
    expect(spec).toMatch(/force\s*\*{0,2}2\*{0,2}/i);
    expect(spec).toMatch(/neighbour'?s aggression/i);
    // A tie holds the line.
    expect(spec).toMatch(/tie holds/i);
  });

  it('states that defence is algorithmic, never a simulated battle', () => {
    const spec = gddRingSpec();
    expect(spec).toMatch(/no battle was simulated|never (a )?simulated/i);
    expect(spec).toMatch(/stored numbers/i);
  });

  it('records the measured ring timings and their tolerance, derived from the one-level artifact', () => {
    const spec = gddRingSpec();
    // The four means are derived from the committed artifact's
    // summary.totalMinutes.mean.toFixed(1) at test runtime, so a recalibration
    // updates the guard without manual edits — the measured figures cannot
    // drift from the baseline (AC1/AC2, AH-0MW0KSCU20096B02).
    const ring1Grind = ringTimingMean(1, 'grind');
    const ring2Grind = ringTimingMean(2, 'grind');
    const ring1Rush = ringTimingMean(1, 'rush');
    const ring2Rush = ringTimingMean(2, 'rush');
    // Ring 1 grind mean and ring 2 grind mean, measured with the arena and
    // requoted from the regenerated one-level artifact (AH-0MWCOWSVN003X81A).
    expect(spec).toMatch(new RegExp(escapeRegExp(ring1Grind)));
    expect(spec).toMatch(new RegExp(escapeRegExp(ring2Grind)));
    // The rush line is faster: ring 1 and ring 2.
    expect(spec).toMatch(new RegExp(escapeRegExp(ring1Rush)));
    expect(spec).toMatch(new RegExp(escapeRegExp(ring2Rush)));
    // The per-hex budget and the derived windows stay authored; the tolerance
    // follows the window widths (±6 ring 1, ±12 ring 2).
    expect(spec).toMatch(/\b5\s*[–—-]\s*15\b/);
    expect(spec).toMatch(/30\s*[–—-]\s*90/);
    expect(spec).toMatch(/60\s*[–—-]\s*180/);
    expect(spec).toMatch(/±\s*6\s*min/i);
    expect(spec).toMatch(/±\s*12\s*min/i);
    // The grind verdicts are re-rated against the derived windows and derived
    // from the artifacts' own budget rulings, with their linked rebalancing
    // items: ring 1 reads `missed`; ring 2 read `within-tolerance` before the
    // calmer, pass-through flying bot shortened every ring and now reads
    // `missed`.
    expect(spec).toMatch(
      new RegExp(
        `${escapeRegExp(ring1Grind)}[^\\n]*\\b${ringTimingBudgetVerdict(1, 'grind')}\\b`,
        'i',
      ),
    );
    expect(spec).toMatch(
      new RegExp(
        `${escapeRegExp(ring2Grind)}[^\\n]*\\b${ringTimingBudgetVerdict(2, 'grind').replace('-', '\\-')}\\b`,
        'i',
      ),
    );
    expect(spec).toContain('AH-0MWFDQ9EY004NO4X');
    expect(spec).toContain('AH-0MWFDQCFV007BZE5');
    // The measurement is reproducible from the committed artifact.
    expect(spec).toContain('docs/dev/ring-timing-baseline.json');
  });

  it('records the re-baselined one-level income, requoted from the artifact (AH-0MWCOWTOR00994NA)', () => {
    const spec = gddRingSpec();
    // The artifact carries the measured lines plus the divergence probes
    // (AH-0MWT5CTCO009MJ24); the docs requote the lines.
    const income = (
      JSON.parse(
        fs.readFileSync(
          path.resolve(process.cwd(), 'docs/dev/one-level-income-baseline.json'),
          'utf8',
        ),
      ) as {
        lines: Array<{
          ringIndex: number;
          strategy: string;
          income: {
            mineralsPerDeployment: number;
            coresPerDeployment: number;
            mineralsPerCapturedDeployment: number;
            captureRate: number;
          };
          unlockPace: Array<{ id: string; deploymentsToAfford: number }>;
        }>;
      }
    ).lines;
    const r1g = income.find((entry) => entry.ringIndex === 1 && entry.strategy === 'grind')!;
    const r2g = income.find((entry) => entry.ringIndex === 2 && entry.strategy === 'grind')!;
    // After income per deployment and the captured-deployment checkpoint hold.
    expect(spec).toContain(`${r1g.income.mineralsPerDeployment.toFixed(1)} / ${r1g.income.coresPerDeployment.toFixed(1)}`);
    expect(spec).toContain(`${r2g.income.mineralsPerDeployment.toFixed(1)} / ${r2g.income.coresPerDeployment.toFixed(1)}`);
    expect(spec).toContain(`${r1g.income.mineralsPerCapturedDeployment.toFixed(1)} / 1.0`);
    // The unlock pace requotes the artifact's derived numbers.
    for (const entry of r1g.unlockPace) {
      expect(spec).toMatch(
        new RegExp(`${entry.id}[^\n]*\\*\\*${entry.deploymentsToAfford}\\*\\*`),
      );
    }
    // Capture rate is stated as a percentage, derived from the artifact so the
    // prose cannot drift from a re-measurement (50.0 % on both rings after the
    // wave fire gate and the capture-progress ramp, AH-0MWFDQ9EY004NO4X); the
    // campaign-slice "before" rates stay as measured.
    const percent = (rate: number): string => `${(rate * 100).toFixed(1)} %`;
    expect(spec).toContain(`(${percent(r1g.income.captureRate)})`);
    expect(spec).toContain(`(${percent(r2g.income.captureRate)})`);
    expect(spec).toMatch(/\(22\.2\s*%\)/);
    expect(spec).toMatch(/\(11\.1\s*%\)/);
    // The reproducible artifact and the producer's reward-value ruling.
    expect(spec).toContain('docs/dev/one-level-income-baseline.json');
    expect(spec).toContain('AH-0MWEVNBMM000QFO2');
    expect(spec).toMatch(/suppressed on the winning deployment path/i);
    expect(spec).toMatch(new RegExp(`before[^\\n]*ring-1 grind`, 'i'));
  });

  it('records the supported playstyles and that neither dominates', () => {
    const spec = gddRingSpec();
    expect(spec).toMatch(/rush/i);
    expect(spec).toMatch(/grind/i);
    expect(spec).toMatch(/neither (line )?dominates/i);
  });

  it('names the gym scenes and the parity matrix', () => {
    const spec = gddRingSpec();
    expect(spec).toContain('GymHangar');
    expect(spec).toContain('GymHexWar');
    expect(spec).toContain('docs/GYM_PARITY.md');
  });

  it('keeps the producer decision record', () => {
    expect(gddFutureScope()).toMatch(/producer/i);
    expect(gddFutureScope()).toMatch(/2026-10-2\d/);
  });
});

describe('EVALUATION.md quotes the committed per-deployment means (AH-0MWFDQCFV007BZE5)', () => {
  const evaluation = fs.existsSync(EVALUATION_PATH)
    ? fs.readFileSync(EVALUATION_PATH, 'utf8')
    : '';

  it('exists', () => {
    expect(evaluation).not.toBe('');
  });

  it('reconciles every ring/line "Per-deployment (mean)" cell with the artifact', () => {
    // The table's per-deployment column once quoted 2.1 / 0.1 / 4.1 / 0.2, which
    // do not reconcile with the artifact's deployment means (1.70 / 0.21 /
    // 16.51 / 0.43). Derive each cell from the artifact so a re-measurement
    // that moves a deployment mean fails here rather than leaving stale prose.
    const lines = evaluation.split('\n');
    for (const ringIndex of [1, 2] as const) {
      for (const strategy of ['grind', 'rush'] as const) {
        const row = lines.find(
          (line) =>
            new RegExp(
              `^\\|\\s*${ringIndex}\\s*\\(.*\\)\\s*\\|\\s*${strategy}\\s*\\|`,
            ).test(line),
        );
        expect(row, `${ringIndex}-${strategy} row`).toBeDefined();
        // Two decimals, exactly as the artifact-derived cell is formatted.
        expect(row).toContain(`${ringTimingDeploymentMean(ringIndex, strategy, 2)} min`);
      }
    }
    // The header says what the column measures, rather than implying a ring
    // total (the next column already states that).
    expect(evaluation).toMatch(/\|\s*Per-deployment \(mean\)\s*\|/i);
    expect(evaluation).not.toMatch(/\|\s*Measured runs\s*\|/i);
  });
});

/**
 * The § *Measured baseline* retry sentence must quote the grind line's retry
 * minutes and share from the committed seed aggregate, never seed 1's sample
 * (AH-0MWGVXRFS009HBR5). Both figures are derived from the artifact so a
 * re-measurement fails here instead of leaving stale prose behind.
 */
describe('EVALUATION.md quotes the aggregate retry share (AH-0MWGVXRFS009HBR5)', () => {
  const evaluation = fs.existsSync(EVALUATION_PATH)
    ? fs.readFileSync(EVALUATION_PATH, 'utf8')
    : '';
  const baseline =
    /###\s+Measured baseline\s*\n([\s\S]*?)(?=\n###\s|$)/i.exec(evaluation)?.[1] ??
    '';
  // Collapse Markdown's hard line-wrapping so a phrase that spans a line break
  // still matches its stated terms.
  const flat = baseline.replace(/\s+/g, ' ');

  it('exists', () => {
    expect(flat).not.toBe('');
  });

  it('quotes ring 2 grind retries and their share from the seed-set mean', () => {
    // From the committed artifact: ring 2 grind `retryMinutes` mean "5.37"
    // (per-run 4.83 / 5.34 / 5.93) over the "55.6" min mean total — a 9.7 %
    // share. Seed 1's own 4.83 min must never stand in for the seed set.
    const retry = ringTimingRetryMean(2, 'grind', 2); // "5.37"
    const total = ringTimingMean(2, 'grind'); // "55.6"
    const share = ((Number(retry) / Number(total)) * 100).toFixed(1); // "9.7"
    expect(flat).toContain(`${retry} min of modelled retries`);
    expect(flat).toContain(
      `${retry} min mean is ≈${share} % of the ${total} min mean total`,
    );
    // The rendered report line names the same one-decimal aggregate mean.
    expect(flat).toContain(`retries ${ringTimingRetryMean(2, 'grind')} min`);
  });

  it('never presents seed 1’s retry figure as the seed-set figure', () => {
    const artifact = JSON.parse(
      fs.readFileSync(RING_TIMING_BASELINE_PATH, 'utf8'),
    ) as Array<{
      ringIndex: number;
      strategy: string;
      runs: Array<{ retryMinutes: number }>;
    }>;
    const ring2Grind = artifact.find(
      (entry) => entry.ringIndex === 2 && entry.strategy === 'grind',
    );
    expect(ring2Grind).toBeDefined();
    const seed1Retry = ring2Grind!.runs[0].retryMinutes.toFixed(2); // "4.83"
    const aggregateRetry = ringTimingRetryMean(2, 'grind', 2); // "5.37"
    expect(seed1Retry).not.toBe(aggregateRetry);
    expect(flat).not.toContain(`${seed1Retry} min of modelled retries`);
  });
});

/**
 * The hangar unlock tree's weapon rows are **derived** from the shipped roster
 * (parent AH-0MWW6PNA5008NC91, AC11/AC13). The docs once stated a fixed
 * "three unlockable starting weapons" tree size; that count went stale when
 * every shipped weapon became a derived catalogue entry. These guards pin the
 * corrected wording so a hand-authored count cannot silently drift back.
 */
describe('The derived hangar weapon roster is documented, not a fixed count (AH-0MWWI3KIO001DY5C)', () => {
  const CATALOGUE_PATH = path.resolve(
    process.cwd(),
    'src/data/hangarCatalogue.ts',
  );

  it('the catalogue module header documents the derivation, exclusion and import direction', () => {
    const text = fs.readFileSync(CATALOGUE_PATH, 'utf8');
    expect(text).toMatch(/Derivation, exclusions and guards/);
    expect(text).toMatch(/Import direction \(no cycle/);
    expect(text).toContain('HANGAR_EXCLUDED_WEAPON_IDS');
    expect(text).toMatch(/tracks `src\/data\/weapons\.csv`/);
  });

  it.each([
    ['the outer-loop catalogue', DOC_PATH],
    ['the README', README_PATH],
    ['the Game Design Document', GDD_PATH],
  ])('%s no longer claims a fixed three-weapon unlock tree', (_label, filePath) => {
    const text = fs.readFileSync(filePath, 'utf8');
    expect(text).not.toMatch(/three unlockable starting weapons/i);
    expect(text).not.toMatch(/three starting weapons/i);
  });

  it('the outer-loop catalogue states the roster is derived from weapons.csv', () => {
    const text = fs.readFileSync(DOC_PATH, 'utf8');
    expect(text).toContain('weapons.csv');
    expect(text).toMatch(/derived into the unlock tree/i);
    // The single documented exclusion keeps the promise honest.
    expect(text).toMatch(/`cannon`/);
  });

  it('the README states the derived roster instead of a fixed weapon count', () => {
    const text = fs.readFileSync(README_PATH, 'utf8');
    expect(text).toContain('src/data/weapons.csv');
    expect(text).toMatch(/priced row for every other shipped weapon/i);
    expect(text).toMatch(/`rapid`/);
  });

  it('the Game Design Document states the derived roster and the sellable ladder', () => {
    const text = fs.readFileSync(GDD_PATH, 'utf8');
    expect(text).toMatch(/builds one entry per\s+`src\/data\/weapons\.csv` row/i);
    expect(text).toMatch(/grant-only/i);
    // Since the producer's price ladder every non-excluded weapon is sold, so
    // the "four purchasable weapon rows" statement is gone.
    expect(text).toMatch(/non-excluded weapon is now sellable/i);
  });

  it('EVALUATION.md no longer claims a granted weapon can be uncatalogued', () => {
    const text = fs.readFileSync(EVALUATION_PATH, 'utf8');
    expect(text).not.toMatch(/A grant the catalogue does not itemise/i);
    expect(text).toMatch(/derives one weapon entry per/i);
  });
});

// ── Shipped hull upgrade-bay axis (parent AH-0MWEUSVJ1007EXJY) ──────
//
// The upgrade-bay reward axis is shipped: a hull may author
// `HullRunStats.upgradeBays` and the pure `hangarEquipmentCap` rule clamps the
// run equipment cap between the base 6 (`POWER_UP_SLOT_CAP`) and the
// `MAX_EQUIPMENT_SLOTS` ceiling. The docs must name the shipped semantics
// instead of a post-MVP aspiration, and the numbers they quote must match
// `src/core/constants.ts`.
describe('the shipped hull upgrade-bay axis is documented (AH-0MY7ZDITB000YYH7)', () => {
  const gddSpec = gddRingSpec();
  const candidateD = candidateDBody();

  it('GDD §8.2 names the shipped bay semantics', () => {
    expect(gddSpec).toMatch(/upgrade[- ]bays?/i);
    // The authored catalogue field.
    expect(gddSpec).toContain('HullRunStats.upgradeBays');
    // The resolved total travels as deployment launch data.
    expect(gddSpec).toContain('equipmentCap');
    expect(gddSpec).toMatch(/launch data/i);
    // The pre-shipped out-of-scope note is gone.
    expect(gddSpec).not.toMatch(/upgrade bays remain out of scope/i);
  });

  it('quotes the base and ceiling by value, consistent with src/core/constants.ts', () => {
    expect(gddSpec).toMatch(new RegExp(`base\\s+\\*\\*${POWER_UP_SLOT_CAP}\\*\\*`));
    expect(gddSpec).toMatch(
      new RegExp(`ceiling\\s+(?:of\\s+)?\\*\\*${MAX_EQUIPMENT_SLOTS}\\*\\*`),
    );
  });

  it('Candidate D records the bay reward axis as shipped, not a post-MVP backlog item', () => {
    expect(candidateD).toMatch(/upgrade[- ]bays?[\s\S]{0,120}?shipped/i);
    // The shipped grant-only bay hull is named.
    expect(candidateD).toContain('hull-5');
    expect(candidateD).toMatch(/Fitters Hull/);
    expect(candidateD).toMatch(/grant-only/i);
    // The special-missions offer wiring stays a follow-on under the epic.
    expect(candidateD).toContain('AH-0MVWZYIWX0008C55');
    // The numbers quoted match the shipped constants by value.
    expect(candidateD).toMatch(
      new RegExp(`base\\s+${POWER_UP_SLOT_CAP}\\s+\\(\`POWER_UP_SLOT_CAP\`\\)`),
    );
    expect(candidateD).toMatch(
      new RegExp(`the\\s+${MAX_EQUIPMENT_SLOTS}\\s+\\(\`MAX_EQUIPMENT_SLOTS\`\\)`),
    );
    // The old out-of-scope backlog phrasing is gone.
    expect(candidateD).not.toMatch(/upgrade[- ]bay rewards remain out of scope/i);
    expect(candidateD).not.toMatch(/extra upgrade bays/i);
  });
});
