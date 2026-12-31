/**
 * Variation invariants harness tests (AH-0MY90LQGW002LH1P).
 *
 * Covers the four pure invariant assertions (one accept + one reject case
 * each), the combined `assertTimelineInvariants`/`assertTimelineConforms`
 * entry points, and the meta-guard that every invariance-checklist guard file
 * named in the module's doc comment exists.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  assertBarBoundaryCommits,
  assertEngagedHold,
  assertGainCeilings,
  assertLegalStems,
  assertTimelineConforms,
  assertTimelineInvariants,
  engagedHoldMs,
  isBarBoundary,
  type ArrangementTimeline,
} from './variationInvariants';
import { barPeriodMs } from './musicStateMachine';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..',
);

/** A conforming ENGAGED timeline at 160 BPM: bar 0 … bar 4. */
function conformingTimeline(): ArrangementTimeline {
  const bar = barPeriodMs(160); // 1500 ms
  return [
    { atMs: 0, state: 'AMBIENT', stem: 'pad', targetLevelDb: -8 },
    {
      atMs: bar,
      state: 'AMBIENT',
      stem: null,
      changesState: true,
      toState: 'ENGAGED',
    },
    { atMs: bar, state: 'ENGAGED', stem: 'bass', targetLevelDb: -3 },
    { atMs: 2 * bar, state: 'ENGAGED', stem: 'lead', targetLevelDb: -6 },
    { atMs: 3 * bar, state: 'ENGAGED', stem: null },
    { atMs: 4 * bar, state: 'ENGAGED', stem: 'arp', targetLevelDb: -9 },
  ];
}

describe('variation invariants — bar-boundary commits', () => {
  it('accepts decisions that commit on bar boundaries of the shared beat clock', () => {
    expect(assertBarBoundaryCommits(conformingTimeline(), 160, 0)).toEqual([]);
  });

  it('accepts a grid anchored off zero (anchorMs)', () => {
    const anchored: ArrangementTimeline = [
      { atMs: 137, state: 'AMBIENT', stem: null },
      { atMs: 137 + barPeriodMs(160), state: 'AMBIENT', stem: null },
    ];
    expect(assertBarBoundaryCommits(anchored, 160, 137)).toEqual([]);
  });

  it('rejects a decision that commits mid-bar', () => {
    const midBar: ArrangementTimeline = [
      { atMs: 750, state: 'AMBIENT', stem: 'pad', targetLevelDb: -8 },
    ];
    const violations = assertBarBoundaryCommits(midBar, 160, 0);
    expect(violations).toHaveLength(1);
    expect(violations[0].invariant).toBe('bar-boundary');
    expect(violations[0].index).toBe(0);
  });

  it('isBarBoundary tolerates floating-point grid noise only', () => {
    expect(isBarBoundary(160, 0, barPeriodMs(160) * 2)).toBe(true);
    expect(isBarBoundary(160, 0, barPeriodMs(160) * 2 + 1)).toBe(false);
  });
});

describe('variation invariants — legal stems', () => {
  it('accepts stems listed for the committed mix state', () => {
    expect(assertLegalStems(conformingTimeline())).toEqual([]);
  });

  it('rejects a stem that is not legal for the mix state (e.g. brass in AMBIENT)', () => {
    const illegal: ArrangementTimeline = [
      { atMs: 0, state: 'AMBIENT', stem: 'brass', targetLevelDb: -9 },
    ];
    const violations = assertLegalStems(illegal);
    expect(violations).toHaveLength(1);
    expect(violations[0].invariant).toBe('legal-stem');
    expect(violations[0].message).toContain('brass');
  });

  it('rejects a decision chosen under a state the timeline has not committed', () => {
    const mismatched: ArrangementTimeline = [
      // Still AMBIENT: ENGAGED has not been entered at this point.
      { atMs: 0, state: 'ENGAGED', stem: 'lead', targetLevelDb: -6 },
    ];
    const violations = assertLegalStems(mismatched);
    expect(violations).toHaveLength(1);
    expect(violations[0].invariant).toBe('legal-stem');
  });
});

describe('variation invariants — gain ceilings', () => {
  it('accepts gain targets at or below the §4 levelDb ceiling', () => {
    const trimmed: ArrangementTimeline = [
      { atMs: 0, state: 'ENGAGED', stem: 'bass', targetLevelDb: -9 },
    ];
    expect(assertGainCeilings(trimmed)).toEqual([]);
    expect(assertGainCeilings(conformingTimeline())).toEqual([]);
  });

  it('rejects a gain target above the §4 levelDb ceiling', () => {
    const loud: ArrangementTimeline = [
      // ENGAGED bass ceiling is -3 dB.
      { atMs: 0, state: 'ENGAGED', stem: 'bass', targetLevelDb: 0 },
    ];
    const violations = assertGainCeilings(loud);
    expect(violations).toHaveLength(1);
    expect(violations[0].invariant).toBe('gain-ceiling');
    expect(violations[0].message).toContain('-3');
  });

  it('rejects a gain target for a stem that is silent in the state', () => {
    const silent: ArrangementTimeline = [
      // brass is not a sounding layer in AMBIENT.
      { atMs: 0, state: 'AMBIENT', stem: 'brass', targetLevelDb: -40 },
    ];
    const violations = assertGainCeilings(silent);
    expect(violations).toHaveLength(1);
    expect(violations[0].invariant).toBe('gain-ceiling');
  });
});

describe('variation invariants — 4-bar ENGAGED hold', () => {
  const bar = barPeriodMs(160);

  it('accepts decisions once the 4-bar hold has elapsed', () => {
    const timeline: ArrangementTimeline = [
      {
        atMs: bar,
        state: 'ESCALATION',
        stem: null,
        changesState: true,
        toState: 'ENGAGED',
      },
      // Hold ends at bar + 4 bars = 5 bars; a decision at that boundary is legal.
      { atMs: bar + engagedHoldMs(160), state: 'ENGAGED', stem: 'perc' },
    ];
    expect(assertEngagedHold(timeline, 160)).toEqual([]);
  });

  it('rejects a variation decision that fires inside the 4-bar hold', () => {
    const timeline: ArrangementTimeline = [
      {
        atMs: bar,
        state: 'ESCALATION',
        stem: null,
        changesState: true,
        toState: 'ENGAGED',
      },
      // Inside the hold window (bar + 2 bars).
      { atMs: 3 * bar, state: 'ENGAGED', stem: 'perc' },
    ];
    const violations = assertEngagedHold(timeline, 160);
    expect(violations).toHaveLength(1);
    expect(violations[0].invariant).toBe('engaged-hold');
    expect(violations[0].index).toBe(1);
  });
});

describe('variation invariants — combined timeline check', () => {
  it('returns no violations for a conforming timeline and throws for none', () => {
    expect(assertTimelineInvariants(conformingTimeline(), 160, 0)).toEqual([]);
    expect(() => assertTimelineConforms(conformingTimeline(), 160, 0)).not.toThrow();
  });

  it('collects violations from every invariant and names the first when throwing', () => {
    const broken: ArrangementTimeline = [
      // Mid-bar (bar-boundary) + illegal stem for AMBIENT (legal-stem).
      { atMs: 700, state: 'AMBIENT', stem: 'brass', targetLevelDb: 3 },
    ];
    const violations = assertTimelineInvariants(broken, 160, 0);
    const ids = violations.map((v) => v.invariant);
    expect(ids).toContain('bar-boundary');
    expect(ids).toContain('legal-stem');
    expect(ids).toContain('gain-ceiling');
    expect(() => assertTimelineConforms(broken, 160, 0)).toThrow(
      /arrangement timeline violates/,
    );
  });
});

describe('variation invariants — invariance checklist meta-guard', () => {
  const modulePath = path.join(REPO_ROOT, 'src/audio/music/variationInvariants.ts');
  const source = fs.readFileSync(modulePath, 'utf8');

  /** Guard files listed in the module's doc comment checklist. */
  const listedGuards = [
    ...source.matchAll(/^ \* - `(src\/[^`]+\.test\.ts)` —/gm),
  ].map((match) => match[1]);

  it('names the documented guard files in the module doc comment', () => {
    expect(listedGuards.length).toBeGreaterThan(0);
    // Every checklist entry the parent item requires is present.
    expect(listedGuards).toContain('src/audio/music/musicPlayer.combat.test.ts');
    expect(listedGuards).toContain('src/audio/music/musicPlayer.boss.test.ts');
    expect(listedGuards).toContain('src/audio/music/musicPlayer.test.ts');
    expect(listedGuards).toContain('src/audio/music/budget.test.ts');
    expect(listedGuards).toContain('src/audio/sfxNoRegression.test.ts');
  });

  it('fails if any listed guard file is missing', () => {
    for (const guard of listedGuards) {
      expect(fs.existsSync(path.join(REPO_ROOT, guard)), guard).toBe(true);
    }
  });
});