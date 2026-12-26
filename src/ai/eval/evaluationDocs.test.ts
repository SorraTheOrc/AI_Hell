/**
 * Docs guard for the same-seed evaluation harness (AH-0MUY08XLD009K4W4, AC7).
 *
 * The harness contract lives in `docs/EVALUATION.md`: how to run it, what the
 * metrics mean, how to read the A/B confidence interval, the same-seed human
 * comparison, the optional side-by-side video and the reproducibility story.
 * This guard fails if that document — or the key content the acceptance
 * criteria require — is removed or weakened.
 *
 * Like the sibling docs guards (`botFrameworkDocs.test.ts`,
 * `actionIntensityDocs.test.ts`), this is a deliberate docs grep: it asserts
 * the canonical documentation text, not source behaviour.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const DOC_PATH = path.resolve(process.cwd(), 'docs/EVALUATION.md');
const README_PATH = path.resolve(process.cwd(), 'README.md');
const WORK_ITEM_ID = 'AH-0MUY08XLD009K4W4';
const EPIC_ID = 'AH-0MUY089KR003F8S4';

describe('Same-seed evaluation harness is documented (AH-0MUY08XLD009K4W4)', () => {
  it('the evaluation document exists (AC7)', () => {
    expect(fs.existsSync(DOC_PATH)).toBe(true);
  });

  const doc = fs.existsSync(DOC_PATH) ? fs.readFileSync(DOC_PATH, 'utf8') : '';

  it('documents how to run the harness and interpret the report (AC7)', () => {
    for (const heading of [
      '## Quick start',
      '## How it works',
      '## Metrics',
      '## A/B and confidence',
      '## Same-seed human comparison',
      '## Side-by-side video',
      '## Reproducibility',
      '## Fidelity boundary and limitations',
    ]) {
      expect(doc).toContain(heading);
    }
  });

  it('names the commands, artifacts and metrics (AC1–AC5)', () => {
    for (const symbol of [
      'npm run evaluate',
      'report.json',
      'runs.jsonl',
      'ghost.svg',
      'side-by-side',
      '--baseline',
      '--candidate',
      '--human',
      'confidence interval',
      'Avoidable hits',
      'Minerals / min',
      'Survival time',
      'Input cadence',
    ]) {
      expect(doc).toContain(symbol);
    }
  });

  it('explains the reproducibility guarantee and the fidelity boundary', () => {
    expect(doc).toMatch(/byte-stable|byte-identical/);
    expect(doc).toMatch(/not Phaser|closed-loop headless model/);
    expect(doc).toMatch(/seed/i);
  });

  it('references the work item and its parent epic', () => {
    expect(doc).toContain(WORK_ITEM_ID);
    expect(doc).toContain(EPIC_ID);
  });

  it('is cross-linked from the README', () => {
    const readme = fs.readFileSync(README_PATH, 'utf8');
    expect(readme).toContain('docs/EVALUATION.md');
  });

  it('points at the automated-balancing batch capability (AH-0MV81Z2EJ006HD5T)', () => {
    expect(doc).toContain('docs/BALANCING.md');
    expect(doc).toContain('--batch');
  });

  it('documents the human balance report emitted by --human (AH-0MV7WVEWL005XEMN)', () => {
    expect(doc).toContain('human-balance-report.json');
    expect(doc).toContain('extractHumanBalanceStats');
    expect(doc).toContain("policy: 'human'");
    expect(doc).toContain('docs/BALANCING.md');
  });
});

describe('Campaign batch default and its fidelity boundary are documented (AH-0MVD1RO7D000AC4X)', () => {
  const doc = fs.readFileSync(DOC_PATH, 'utf8');

  it('documents the campaign batch default, the --skirmish opt-out and the bounded budget (AC2)', () => {
    expect(doc).toContain('--skirmish');
    expect(doc).toMatch(/full shipped campaign|whole shipped campaign/);
    expect(doc).toContain('18000');
    expect(doc).toMatch(/finite|bounded/);
    expect(doc).toMatch(/boss/);
  });

  it('states the campaign fidelity boundary instead of implying full parity (AC1/AC3)', () => {
    // Modelled: the shared upgrade-choice flow. Simplified: boss/mini-boss,
    // VFX, formations and rendering — so an EVALUATION.md reader knows what
    // a batch report does (and does not) cover.
    expect(doc).toMatch(/upgrade-choice/);
    expect(doc).toMatch(/boss\/mini-boss|boss or mini-boss|mini-boss/i);
    expect(doc).toMatch(/VFX/);
    expect(doc).toMatch(/formation movement/);
    expect(doc).toMatch(/rendering/);
  });

  it('is cross-linked from the README without a stale skirmish-only claim (AC3)', () => {
    const readme = fs.readFileSync(README_PATH, 'utf8');
    expect(readme).toMatch(/full shipped campaign/);
    expect(readme).toMatch(/fidelity boundary/i);
    expect(readme).not.toMatch(/skirmish-only|only a single-level skirmish/i);
  });
});

describe('Tune-loop safety contract is documented in EVALUATION.md (AH-0MVSE1PG7006XBZ9)', () => {
  const doc = fs.readFileSync(DOC_PATH, 'utf8');

  it('documents the --watchdog flag and the full exit-code contract', () => {
    expect(doc).toContain('--watchdog <secs>');
    expect(doc).toMatch(/`0` \(off\)/);
    expect(doc).toMatch(/### Exit codes and fail-fast validation/);
    for (const code of ['`0` success', '`1` unexpected runtime error', '`2` usage error', '`124`']) {
      expect(doc).toContain(code);
    }
  });

  it('states the fail-fast guarantee and links the full contract', () => {
    expect(doc).toContain('AH-0MVSE18XX006ZG5I');
    expect(doc).toContain('output directory not writable');
    expect(doc).toContain('tune CSV not readable');
    expect(doc).toMatch(/before\*\* the SSR core boots|before the SSR core boots/);
    expect(doc).toContain('docs/BALANCING.md');
    expect(doc).toMatch(/SIGKILL/);
  });
});

describe('Reverse-press emission carry is documented in EVALUATION.md (AH-0MY31G8EY009XSAU)', () => {
  const doc = fs.readFileSync(DOC_PATH, 'utf8');

  it('describes the reverse emission carry and the restored arena cap (AC4)', () => {
    expect(doc).toMatch(/reverse-press emission carry/i);
    expect(doc).toContain('humanTurnPressBandEnabled()');
    // The arena reverse-chatter cap is back at its measured value.
    expect(doc).toMatch(/1\.7 \/s/);
    expect(doc).toMatch(/AH-0MXTGQ8PE0053GBZ/);
  });
});
