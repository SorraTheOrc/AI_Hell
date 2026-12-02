/**
 * Docs/copy guard for the shipped Chrono Field nerf
 * (AH-0MWWDSCN8004VKI8, parent AH-0MWW5BI5C006WOI3 AC7/AC8).
 *
 * The Chrono-nerf epic halved the slow axis (`chronoSlowFactor` 0.5 → 0.75
 * removed became 0.25 → 0.375, i.e. bullets keep 75 % → 62.5 % of normal
 * speed) and added a level-scaled ship-centred ring (`chronoRadius` 150 px →
 * 300 px) that makes the effect range-limited. Every **prose** surface that
 * describes the field has to say that, and no surface may keep advertising the
 * removed potency — the same class of slip the earlier `[test-failure]` item
 * AH-0MVYA4DCJ0091RK5 was filed for (risk R5 — stale copy).
 *
 * This guard pins, per surface:
 *
 * - `docs/Game Design Document.md` §4.4.3 — the Chrono table row and the prose.
 * - `docs/GYM_PARITY.md` — the shared range-limited seam, the ring as parity by
 *   construction, and the closed `GymPowerUpsCombat` "no Chrono scale" gap.
 * - `README.md` and `docs/BALANCING.md` — the shipped slow/radius numbers
 *   (BALANCING also records that the batch harness does not model Chrono).
 * - the source comments in `src/powerups/effects.ts`,
 *   `src/powerups/powerUpLevels.ts` and the shared membership resolver.
 * - a **repository-wide scan** for any remaining surface advertising the
 *   removed potency.
 *
 * Like the sibling docs guards (`gymParityDocs.test.ts`,
 * `balancingDocs.test.ts`), it asserts canonical documentation text rather than
 * source behaviour.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = process.cwd();

const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(ROOT, relativePath), 'utf8');

const GDD = read('docs/Game Design Document.md');
const GYM_PARITY = read('docs/GYM_PARITY.md');
const README = read('README.md');
const BALANCING = read('docs/BALANCING.md');
const EFFECTS = read('src/powerups/effects.ts');
const POWER_UP_LEVELS = read('src/powerups/powerUpLevels.ts');
const CHRONO_FIELD = read('src/scenes/core/chronoField.ts');

/** This file, excluded from its own repository-wide scan. */
const SELF = path.resolve(ROOT, 'src/powerups/chronoField.docs.test.ts');

// ── Repository-wide stale-copy scan ──────────────────────────────────

/**
 * Claims the retired Chrono potency made. Each is a label (so a failure names
 * the statement) plus the pattern that spots it.
 */
const STALE_CHRONO_PATTERNS: ReadonlyArray<{
  readonly label: string;
  readonly pattern: RegExp;
}> = [
  {
    label: 'the removed 0.5 → 0.75 "speed removed" axis',
    pattern: /0\.5\s*(?:→|->)\s*0\.75/,
  },
  {
    label: 'bullets at 50 % of their normal speed',
    pattern: /(?:bullets?|speed)[^\n]{0,40}50\s*%/i,
  },
  {
    label: 'a half-speed Chrono field',
    pattern: /half[\s-]?speed/i,
  },
];

/**
 * A line that deliberately records the **history** of the retune (the GDD and
 * BALANCING both name the old numbers so the change is auditable). Such a line
 * is not a live claim and is skipped.
 */
const recordsHistory = (line: string): boolean =>
  /\bformerly\b|\boriginally\b|\boriginal\b|\bsuperseded\b|\bretired\b|\bremoved axis\b/i.test(
    line,
  );

/** Stale Chrono sentences in `source`, as `file:line — claim` strings. */
function staleChronoSentences(source: string, file: string): string[] {
  const offenders: string[] = [];
  source.split('\n').forEach((line, index) => {
    if (!/chrono/i.test(line)) return;
    if (recordsHistory(line)) return;
    for (const { label, pattern } of STALE_CHRONO_PATTERNS) {
      if (pattern.test(line)) {
        offenders.push(`${file}:${index + 1} — ${label}`);
      }
    }
  });
  return offenders;
}

/** Every file the scan covers: `docs/**\/*.md`, `src/**\/*.ts`, README, AGENTS. */
function scannedFiles(): string[] {
  const files: string[] = [];
  const walk = (dir: string, extension: string): void => {
    for (const entry of fs.readdirSync(path.resolve(ROOT, dir), {
      withFileTypes: true,
    })) {
      const relative = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(relative, extension);
      else if (entry.name.endsWith(extension)) files.push(relative);
    }
  };
  walk('docs', '.md');
  walk('src', '.ts');
  files.push('README.md', 'AGENTS.md');
  return files.sort();
}

describe('no surface still advertises the removed Chrono potency (AH-0MWWDSCN8004VKI8)', () => {
  it('reports a stale claim injected into a fixture (red-before)', () => {
    const injected = [
      'The Chrono Field slows enemy bullets to 0.5 → 0.75 speed removed.',
      'Chrono Field: bullets at 50 % of their normal speed inside the ring.',
    ].join('\n');
    expect(staleChronoSentences(injected, 'fixture.md')).toEqual([
      'fixture.md:1 — the removed 0.5 → 0.75 "speed removed" axis',
      'fixture.md:2 — bullets at 50 % of their normal speed',
    ]);
  });

  it('ignores a line that deliberately records the retired numbers as history', () => {
    const historical =
      'Chrono slow was formerly 0.5 → 0.75 speed removed (bullets at 50 %).';
    expect(staleChronoSentences(historical, 'fixture.md')).toEqual([]);
  });

  it('finds no stale Chrono claim in docs, README, AGENTS or src', () => {
    const offenders = scannedFiles()
      .filter((file) => path.resolve(ROOT, file) !== SELF)
      .flatMap((file) =>
        staleChronoSentences(
          fs.readFileSync(path.resolve(ROOT, file), 'utf8'),
          file,
        ),
      );
    expect(offenders).toEqual([]);
  });
});

// ── Game Design Document §4.4.3 ──────────────────────────────────────

describe('docs/Game Design Document.md §4.4.3 states the shipped Chrono axes (AC8)', () => {
  it('carries the Chrono Field table row with the halved slow, the ring and the window', () => {
    const row = GDD.split('\n').find((line) =>
      line.startsWith('| **Chrono Field** |'),
    );
    expect(row).toBeDefined();
    expect(row).toContain('Chrono slow (0.25 → 0.375 speed removed, k=0.25)');
    expect(row).toContain('Chrono radius (150 px → 300 px, k=0.12)');
    expect(row).toContain('Chrono time (5 s → 12 s, k=0.12)');
  });

  it('states 75 % → 62.5 % of normal speed inside the ring in the §4.4.3 prose', () => {
    const start = GDD.indexOf('#### 4.4.3 Power-Up Leveling');
    expect(start).toBeGreaterThanOrEqual(0);
    const section = GDD.slice(start);

    expect(section).toContain('0.25 → 0.375');
    expect(section).toContain('75 %');
    expect(section).toContain('62.5 %');
    expect(section).toContain('150 px → 300 px');
    // The ring is part of the design, not an unspecified visual.
    expect(section).toContain('active-field ring');
    // One radius source shared by the effect, the ring and the copy.
    expect(section).toContain('EffectsRegistry.chronoFieldRadius()');
  });
});

// ── Gym parity ───────────────────────────────────────────────────────

describe('docs/GYM_PARITY.md records the shared range-limited Chrono seam and the ring (AC8)', () => {
  it('names the one membership module and the one scene-facing resolver seam', () => {
    expect(GYM_PARITY).toContain('src/scenes/core/chronoField.ts');
    expect(GYM_PARITY).toContain('createChronoResolverFor');
    expect(GYM_PARITY).toContain('advanceWrappingBullets');
  });

  it('records the ring as reading the same single radius source', () => {
    expect(GYM_PARITY).toContain('drawChronoFieldRing');
    expect(GYM_PARITY).toContain('chronoFieldRadius');
    expect(GYM_PARITY).toContain('parity by construction');
  });

  it("notes that GymPowerUpsCombat's previous \"no Chrono scale\" gap is closed", () => {
    expect(GYM_PARITY).toMatch(
      /GymPowerUpsCombat[^\n]*"no Chrono scale"[^\n]*closed/,
    );
  });

  it('names every bullet-advancing gym consumer, including GymLevel and GymRechargeTuning (AH-0MX60PAWK006ZEBG)', () => {
    expect(GYM_PARITY).toContain('GymLevel.tick');
    expect(GYM_PARITY).toContain('GymRechargeTuning._advanceEnemyBullets');
  });
});

// ── README and BALANCING ─────────────────────────────────────────────

describe('README.md and docs/BALANCING.md match the shipped Chrono numbers (AC8)', () => {
  it('README states the shipped slow and radius where it lists the wired axes', () => {
    expect(README).toContain('chronoRadius');
    expect(README).toContain('75 % → 62.5 %');
    expect(README).toContain('150 px → 300 px');
    expect(README).toContain('AH-0MWWDSA6P003RILE');
  });

  it('BALANCING documents the tuning table and that the batch harness does not model Chrono', () => {
    expect(BALANCING).toContain('chronoSlowFactor');
    expect(BALANCING).toContain('75 %');
    expect(BALANCING).toContain('62.5 %');
    expect(BALANCING).toContain('150 px');
    expect(BALANCING).toContain('300 px');
    // The reading contract: aggregate batch numbers do not cover Chrono.
    expect(BALANCING).toMatch(/does not model Chrono/);
  });
});

// ── Source comments ──────────────────────────────────────────────────

describe('the source comments describe the range-limited behaviour and the single radius source (AC7)', () => {
  it('EffectsRegistry documents the halved scale and the one radius read by every consumer', () => {
    expect(EFFECTS).toContain('reads 0.75');
    expect(EFFECTS).toContain('reads 0.625');
    expect(EFFECTS).toContain(
      'the membership test, the active-field ring and the level-up copy',
    );
  });

  it('the catalogue documents the halved fraction and the range-limited rationale', () => {
    expect(POWER_UP_LEVELS).toContain('75 % then 62.5 % of normal');
    expect(POWER_UP_LEVELS).toMatch(/range-limited/i);
  });

  it('the shared membership resolver documents its range limit and single source', () => {
    expect(CHRONO_FIELD).toMatch(/range-limited/i);
    expect(CHRONO_FIELD).toContain('single radius/scale source');
  });

  it('the shared membership resolver names every bullet-advancing gym consumer (AH-0MX60PAWK006ZEBG)', () => {
    expect(CHRONO_FIELD).toContain('GymLevel.tick');
    expect(CHRONO_FIELD).toContain('GymRechargeTuning._advanceEnemyBullets');
  });
});
