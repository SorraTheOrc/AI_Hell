/**
 * Docs guard for the Hex War ring-availability rule
 * (AH-0MXCJOE78002JG9F, parent AH-0MXCGXMUC009G97Q).
 *
 * Pins that the GDD states the rule in both places it matters (§4.4 drop pool
 * / hold-full choice and the Hangar War ring-progression section), that
 * `docs/GYM_PARITY.md` records the ring-eligible set as a Hex-War-only input
 * to the shared drop/reward seams with every drop-bearing gym passing no
 * input, and that the three module headers name the parent work item and
 * point at the one helper (no second list).
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string): string =>
  readFileSync(resolve(process.cwd(), path), 'utf8');

/** Slice from `heading` up to the next heading matching `next` (exclusive). */
function section(source: string, heading: string, next: RegExp): string {
  const start = source.indexOf(heading);
  expect(start, `missing heading: ${heading}`).toBeGreaterThan(-1);
  const rest = source.slice(start + heading.length);
  const end = rest.search(next);
  return end === -1 ? rest : rest.slice(0, end);
}

const RULE_TERMS = [
  'cannon',
  'minRing <= ringIndex',
  'availableDropIdsAtRing',
  'extra_life',
  'mystery_ufo',
  'reset',
  'Skirmish',
];

function expectRuleTerms(body: string, label: string): void {
  for (const term of RULE_TERMS) {
    expect(body, `${label} must state ${term}`).toContain(term);
  }
}

describe('Hex War ring-availability docs (AH-0MXCJOE78002JG9F)', () => {
  it('GDD §4.4 states the drop-pool and hold-full-choice rule', () => {
    const gdd = read('docs/Game Design Document.md');
    const powerUps = section(gdd, '### 4.4 Power-Ups', /\n### 4\.5 /);
    expectRuleTerms(powerUps, 'GDD §4.4');
    expect(powerUps).toContain('AH-0MXCGXMUC009G97Q');
    expect(powerUps).toContain('src/core/hangarWar/availability.ts');
    expect(powerUps).toContain('drawNextDrop');
    expect(powerUps).toContain('hold-full choice');
  });

  it('GDD Hangar War ring-progression section states the same rule', () => {
    const gdd = read('docs/Game Design Document.md');
    const ringSection = section(
      gdd,
      '#### The hex ring and ring growth',
      /\n#### /,
    );
    expectRuleTerms(ringSection, 'GDD §8.2 ring progression');
    expect(ringSection).toContain('AH-0MXCGXMUC009G97Q');
    expect(ringSection).toContain('drawNextDrop');
    expect(ringSection).toContain('ChoiceContext.ringEligibleIds');
    expect(ringSection).toContain('every drop-bearing gym passes none');
  });

  it('GYM_PARITY records the Hex-War-only input and unchanged drop-bearing gyms', () => {
    const parity = read('docs/GYM_PARITY.md');
    const row = parity
      .split('\n')
      .find((line) => line.includes('Ring-gated Hex War drop and reward surfaces recorded by'));
    expect(row).toBeDefined();
    expect(row!).toContain('AH-0MXCGXMUC009G97Q');
    expect(row!).toContain('Every drop-bearing gym passes no input');
    expect(row!).toContain('availableDropIdsAtRing');
    expect(row!).toContain('choicePool.parity.test.ts');
    expect(row!).toContain('slots.parity.test.ts');
  });

  it('module headers state the one rule, name the parent and point at the helper', () => {
    const headers: ReadonlyArray<[string, string]> = [
      ['src/scenes/core/dropLayer.ts', 'dropLayer'],
      ['src/core/hangarWar/availability.ts', 'availability'],
      ['src/powerups/choice.ts', 'choice'],
    ];
    for (const [file, label] of headers) {
      const source = read(file);
      const header = source.slice(0, source.indexOf('*/') + 2);
      expect(header, `${label} names the parent work item`).toContain(
        'AH-0MXCGXMUC009G97Q',
      );
      expect(header, `${label} points at the one helper`).toContain(
        'availableDropIdsAtRing',
      );
      expect(header, `${label} states the rule`).toContain('minRing');
      expect(header, `${label} states the Skirmish/gym boundary`).toContain(
        'Skirmish',
      );
      expect(header, `${label} states gym parity`).toMatch(/gym/);
    }
  });
});
