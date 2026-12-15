/**
 * Docs guard for the "no rate of fire increase — a level adds onsets, never
 * speed" rule (parent AH-0MXEI2YRQ0040YY1 AC5/AC6; docs AH-0MXHFLJ0Q0028JK5).
 *
 * The rule, the Speed Boost exemption and the Mining Laser's onset-rung ledger
 * are quoted by `docs/Game Design Document.md` §4.4.2 and `docs/BALANCING.md`.
 * Like the sibling docs guards (`weaponBalanceDocs.test.ts`,
 * `weaponLevelingDocs.test.ts`, `powerUpLevelingDocs.test.ts`) this is a
 * deliberate docs grep: the ledger rows and the rung sequence are **derived
 * from the shipped resolver and rung data** (`resolveMiningLaserOnsetPattern`,
 * `MINING_LASER_ONSET_RUNGS`), never re-implemented, so the documentation
 * cannot silently disagree with `powerUpLevels.ts` / `constants.ts`.
 *
 * It also guards the inverse: no reference may describe the Mining Laser's
 * levelled cadence as a shortening interval or a fire-rate increase.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  MINING_LASER_ONSET_RUNGS,
  MINING_LASER_ONSET_TILE_STEPS,
} from './core/constants';
import { resolveMiningLaserOnsetPattern } from './powerups/powerUpLevels';
import {
  SIXTEENTH_NOTE_STEP_MS,
  euclideanOnsetsPerBeat,
  euclideanOnsetsPerMinute,
  type EuclideanPattern,
} from './utils/weaponLevels';

const ROOT = process.cwd();
const GDD_PATH = path.resolve(ROOT, 'docs/Game Design Document.md');
const BALANCING_PATH = path.resolve(ROOT, 'docs/BALANCING.md');
const README_PATH = path.resolve(ROOT, 'README.md');
const DOCS_DIR = path.resolve(ROOT, 'docs');

/**
 * The rule sentence both references carry verbatim. This is the item's
 * one-line statement of the invariant, so it is authored here once rather
 * than restated in two slightly different prose variants.
 */
const RULE_SENTENCE =
  "No level increases a weapon's rate of fire: a level adds onsets to the " +
  'rhythm, it never shortens the step.';

/**
 * The exemption sentence both references carry verbatim: Speed Boost is
 * exempt **because** it is a timed power-up, not a weapon upgrade (producer
 * decision Q1 = A, parent AH-0MXEI2YRQ0040YY1).
 */
const EXEMPTION_SENTENCE =
  'The one deliberate exemption is Speed Boost: it is a timed power-up, not a ' +
  'weapon upgrade, so its timed lattice-step acceleration (the fire-rate ' +
  'multiplier, ×1.5 → ×2.5 for 10 s) stays.';

/** Slices a markdown document between two headings. */
function slice(doc: string, start: string, end: string): string {
  const from = doc.indexOf(start);
  expect(from, `missing section: ${start}`).toBeGreaterThanOrEqual(0);
  const to = doc.indexOf(end, from);
  expect(to, `missing section end: ${end}`).toBeGreaterThan(from);
  return doc.slice(from, to);
}

/** Every markdown file the rule guards: `docs/` plus the README. */
function markdownFiles(): string[] {
  const files: string[] = [README_PATH];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.md')) files.push(full);
    }
  };
  walk(DOCS_DIR);
  return files;
}

interface LedgerRow {
  level: number;
  k: number;
  n: number;
  rotation: number;
  stepMs: number;
  onsetsPerBeat: number;
  onsetsPerMinute: number;
}

/**
 * The ledger the docs must quote, derived from the shipped rung data through
 * the one resolver. The resolver deliberately carries no `stepMs`, so the
 * shared 16th-note lattice step is applied here — the exact value the docs
 * ledger quotes.
 */
function expectedLedger(): LedgerRow[] {
  return MINING_LASER_ONSET_RUNGS.map((rung) => {
    const pattern = resolveMiningLaserOnsetPattern(rung.level);
    // The authored rung and the resolver must agree before the docs are read.
    expect(pattern.k, `resolver k at level ${rung.level}`).toBe(rung.k);
    expect(pattern.n, `resolver n at level ${rung.level}`).toBe(rung.n);
    expect(pattern.rotation, `resolver rotation at level ${rung.level}`).toBe(
      rung.rotation,
    );
    expect(pattern.n, `tile steps at level ${rung.level}`).toBe(
      MINING_LASER_ONSET_TILE_STEPS,
    );
    // `k` onsets means `k` distinct lattice steps.
    expect(pattern.onsets.length, `onset count at level ${rung.level}`).toBe(
      rung.k,
    );

    const lattice: EuclideanPattern = {
      k: pattern.k,
      n: pattern.n,
      rotation: pattern.rotation,
      stepMs: SIXTEENTH_NOTE_STEP_MS,
    };
    return {
      level: rung.level,
      k: pattern.k,
      n: pattern.n,
      rotation: pattern.rotation,
      stepMs: SIXTEENTH_NOTE_STEP_MS,
      onsetsPerBeat: euclideanOnsetsPerBeat(lattice),
      onsetsPerMinute: euclideanOnsetsPerMinute(lattice),
    };
  });
}

const gdd = fs.readFileSync(GDD_PATH, 'utf8');
const balancing = fs.readFileSync(BALANCING_PATH, 'utf8');

const levelingSection = slice(
  gdd,
  '#### 4.4.2 Weapon Leveling',
  '#### 4.4.3 Power-Up Leveling',
);
const ladderSection = slice(
  balancing,
  '## Weapon Euclidean upgrade ladder',
  '## Weapon 40 % trim / flattened curve',
);

describe('the "add onsets, never speed" rule is documented (AC5)', () => {
  it('the GDD §4.4.2 and BALANCING.md state the rule verbatim', () => {
    expect(levelingSection).toContain(RULE_SENTENCE);
    expect(ladderSection).toContain(RULE_SENTENCE);
  });

  it('the GDD §4.4.2 and BALANCING.md record the Speed Boost exemption with its reason', () => {
    for (const [name, section] of [
      ['GDD §4.4.2', levelingSection],
      ['BALANCING.md ladder section', ladderSection],
    ] as const) {
      expect(section, name).toContain(EXEMPTION_SENTENCE);
      // The reason is load-bearing: a timed power-up, not a weapon upgrade.
      expect(section, name).toContain('timed power-up');
      expect(section, name).toContain('not a weapon upgrade');
    }
  });

  it('the GDD §4.4.2 describes the Mining Laser cadence as the shipped onset rungs', () => {
    // Derive the rung sequence (e.g. `4 → 8 → 12 → 16`) and the level span
    // (e.g. `0–3`) from the code ledger, not from prose.
    const rungs = expectedLedger();
    const kSequence = rungs.map((rung) => rung.k).join(' → ');
    const firstLevel = rungs[0].level;
    const lastLevel = rungs[rungs.length - 1].level;

    expect(levelingSection).toContain('Mining Laser');
    expect(levelingSection).toContain(`k = ${kSequence}`);
    expect(levelingSection).toContain(`n = ${MINING_LASER_ONSET_TILE_STEPS}`);
    expect(levelingSection).toContain(
      `resolver levels ${firstLevel}–${lastLevel}`,
    );
    expect(levelingSection).toContain('resolveMiningLaserOnsetPattern');
  });
});

describe('BALANCING.md carries the machine-verified Mining Laser ledger (AC5)', () => {
  it('the ledger table matches the shipped rung data row for row', () => {
    const start = balancing.indexOf('<!-- mining-laser-ladder:start -->');
    const end = balancing.indexOf('<!-- mining-laser-ladder:end -->');
    expect(start, 'mining-laser ladder start marker').toBeGreaterThanOrEqual(0);
    expect(end, 'mining-laser ladder end marker').toBeGreaterThan(start);
    const block = balancing.slice(start, end);

    // The same column shape as the weapon ledger table.
    expect(block).toContain(
      '| Level | k | n | Rotation | Step (ms) | Onsets/beat | Onsets/min |',
    );

    const rowPattern =
      /^\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|$/;
    const documented = block
      .split('\n')
      .map((line) => rowPattern.exec(line.trim()))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => ({
        level: Number(match[1]),
        k: Number(match[2]),
        n: Number(match[3]),
        rotation: Number(match[4]),
        stepMs: Number(match[5]),
        onsetsPerBeat: Number(match[6]),
        onsetsPerMinute: Number(match[7]),
      }));

    const expected = expectedLedger();
    expect(documented).toHaveLength(expected.length);
    documented.forEach((row, index) => {
      const want = expected[index];
      expect(row.level, `row ${index} level`).toBe(want.level);
      expect(row.k, `row ${index} k`).toBe(want.k);
      expect(row.n, `row ${index} n`).toBe(want.n);
      expect(row.rotation, `row ${index} rotation`).toBe(want.rotation);
      expect(row.stepMs, `row ${index} step`).toBeCloseTo(want.stepMs, 9);
      expect(row.onsetsPerBeat, `row ${index} onsets/beat`).toBeCloseTo(
        want.onsetsPerBeat,
        9,
      );
      expect(row.onsetsPerMinute, `row ${index} onsets/min`).toBeCloseTo(
        want.onsetsPerMinute,
        9,
      );
    });

    // The ledger names the one resolver and the tuning surface it comes from.
    expect(block).toContain('resolveMiningLaserOnsetPattern');
    expect(block).toContain('MINING_LASER_ONSET_RUNGS');
  });

  it('the existing weapon rung ledger and its markers are untouched (AC5)', () => {
    expect(balancing).toContain('<!-- euclidean-ladder:start -->');
    expect(balancing).toContain('<!-- euclidean-ladder:end -->');
    expect(ladderSection).toContain(
      '| Weapon | Level | k | n | Rotation | Step (ms) | Onsets/beat | Onsets/min |',
    );
  });
});

describe('no reference describes the Mining Laser cadence as an interval (AC4)', () => {
  it('no docs/ or README.md line pairs the Mining Laser with interval-era wording', () => {
    // Interval-era phrasing the conversion retired. The negative forms the
    // docs legitimately use ("never shortens the step") do not match these.
    const forbidden: ReadonlyArray<readonly [string, RegExp]> = [
      ['retired interval axis name', /miningLaserInterval/],
      ['interval ladder', /interval ladder/i],
      ['old 0.75 s → 0.1875 s interval', /0\.75\s*s?\s*(→|->)\s*0\.1875/],
      ['shortening interval', /shorten(?:s|ing)? the interval/i],
      ['fire-rate increase', /fire[- ]rate (?:increase|boost|upgrade)/i],
      // Only the positive claim; the docs' negations ("never fires it faster")
      // must stay allowed.
      ['faster cadence', /\b(?:fires?|plays?|shoots?) (?:it )?faster\b/i],
    ];

    const offenders: string[] = [];
    for (const file of markdownFiles()) {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (!/mining\s*laser/i.test(line)) return;
        for (const [label, pattern] of forbidden) {
          if (pattern.test(line)) {
            offenders.push(
              `${path.relative(ROOT, file)}:${index + 1} — ${label}`,
            );
          }
        }
      });
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('the README describes the Mining Laser cadence as level-derived beats', () => {
    const readme = fs.readFileSync(README_PATH, 'utf8');
    const entry = readme
      .split('\n')
      .find((line) => /mining\s*laser/i.test(line));
    expect(entry, 'README Mining Laser entry').toBeDefined();
    expect(entry as string).toContain('beat cadence');
  });
});
