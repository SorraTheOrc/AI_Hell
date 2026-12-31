/**
 * Seeded deterministic variation scheduler tests (AH-0MY90LSBP002PSVZ).
 *
 * Covers the source purity guard, the seeded PRNG, the §6.3 tier binding to
 * the density-variant stems, determinism across seeds, the 4-minute
 * anti-repetition guarantee, the low→high intensity ramp response, and
 * bar-boundary/invariant-harness compliance (including the 4-bar ENGAGED
 * hold).
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { MUSIC_STATES, type MusicStateName } from './contract';
import { layerTargetDb } from './mixing';
import { ENGAGED_HOLD_BARS, barPeriodMs } from './musicStateMachine';
import {
  ARP_FAST_STEM_ID,
  ARP_SLOW_STEM_ID,
  PERC_DENSE_STEM_ID,
  PERC_SPARSE_STEM_ID,
} from './stemManifest';
import {
  arrangementSignature,
  arpeggioStemId,
  arpeggioTierFor,
  buildVariationSchedule,
  createSeededRng,
  percussionStemId,
  percussionTierFor,
  variationDrive,
  type ArrangementBar,
  type VariationBarInput,
  type VariationIntensitySample,
} from './variationScheduler';
import {
  assertTimelineInvariants,
  isBarBoundary,
} from './variationInvariants';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..',
);

const MODULE_PATH = path.join(
  REPO_ROOT,
  'src/audio/music/variationScheduler.ts',
);

/** A one-bar sample; defaults keep parameters calm and lives full. */
function barInput(
  state: MusicStateName,
  intensity: VariationIntensitySample | number,
  overrides: Partial<{
    enemyDensity: number;
    waveProgress: number;
    livesRemaining: number;
  }> = {},
): VariationBarInput {
  return {
    state,
    intensity,
    parameters: {
      enemyDensity: overrides.enemyDensity ?? 0.3,
      waveProgress: overrides.waveProgress ?? 0.5,
      livesRemaining: overrides.livesRemaining ?? 3,
    },
  };
}

/**
 * A simulated four-minute combat wave at 160 BPM (160 bars × 1.5 s = 240 s):
 * ENGAGED then ESCALATION (an upward-only ENGAGED/ESCALATION sequence, so no
 * ESCALATION → ENGAGED hold freezes any bar) with drifting intensity, density
 * and wave progress.
 */
function simulatedFourMinuteBattle(): VariationBarInput[] {
  const bars: VariationBarInput[] = [];
  for (let index = 0; index < 160; index += 1) {
    const state: MusicStateName = index < 64 ? 'ENGAGED' : 'ESCALATION';
    const intensity = 0.3 + 0.45 * (0.5 + 0.5 * Math.sin(index * 0.7));
    const enemyDensity = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(index * 0.31 + 1.1));
    bars.push(
      barInput(state, { intensity }, {
        enemyDensity,
        waveProgress: index / 159,
        livesRemaining: index < 100 ? 3 : 1,
      }),
    );
  }
  return bars;
}

/** First repeated window of length ≥ 2 among `signatures`, or null. */
function findRepeatedWindow(signatures: readonly string[]): string | null {
  for (
    let length = 2;
    length <= Math.floor(signatures.length / 2);
    length += 1
  ) {
    const seen = new Map<string, number>();
    for (let start = 0; start + length <= signatures.length; start += 1) {
      const key = signatures.slice(start, start + length).join('#');
      const prior = seen.get(key);
      if (prior !== undefined && prior !== start) {
        return `window of length ${length} repeats at bars ${prior} and ${start}`;
      }
      seen.set(key, start);
    }
  }
  return null;
}

const tierRank: Record<string, number> = {
  sparse: 0,
  dense: 1,
  slow: 0,
  fast: 1,
};

function assertMonotonicWithStrictStep(
  tiers: readonly (string | null)[],
  label: string,
): void {
  const ranks = tiers.map((tier) => {
    expect(tier, `${label} tier is present in ENGAGED`).not.toBeNull();
    return tierRank[tier as string];
  });
  const nonDecreasing = ranks.every(
    (rank, index) => index === 0 || rank >= ranks[index - 1],
  );
  expect(nonDecreasing, `${label} tiers are monotonically non-decreasing`).toBe(
    true,
  );
  const strictStep = ranks.some(
    (rank, index) => index > 0 && rank > ranks[index - 1],
  );
  expect(strictStep, `${label} tiers contain at least one strict step`).toBe(
    true,
  );
}

describe('variationScheduler — source guard', () => {
  it('contains no Math.random, Date.now or performance.now', () => {
    const source = fs.readFileSync(MODULE_PATH, 'utf8');
    expect(source).not.toMatch(/Math\.random/);
    expect(source).not.toMatch(/Date\.now/);
    expect(source).not.toMatch(/performance\.now/);
  });
});

describe('variationScheduler — seeded PRNG', () => {
  it('replays the same stream for the same seed', () => {
    const draw = (seed: number): number[] => {
      const rng = createSeededRng(seed);
      return Array.from({ length: 16 }, () => rng.next());
    };
    expect(draw(12345)).toEqual(draw(12345));
    expect(draw(12345)).not.toEqual(draw(54321));
  });

  it('returns unit floats in [0, 1) and bounded integers', () => {
    const rng = createSeededRng(99);
    for (let index = 0; index < 200; index += 1) {
      const value = rng.next();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      const bounded = rng.int(7);
      expect(Number.isInteger(bounded)).toBe(true);
      expect(bounded).toBeGreaterThanOrEqual(0);
      expect(bounded).toBeLessThan(7);
    }
  });
});

describe('variationScheduler — §6.3 tier mapping and manifest binding', () => {
  it('maps the percussion density tier to the sparse/dense variation stems', () => {
    expect(percussionStemId('sparse')).toBe(PERC_SPARSE_STEM_ID);
    expect(percussionStemId('dense')).toBe(PERC_DENSE_STEM_ID);
  });

  it('maps the arpeggio note-rate tier to the slow/fast variation stems', () => {
    expect(arpeggioStemId('slow')).toBe(ARP_SLOW_STEM_ID);
    expect(arpeggioStemId('fast')).toBe(ARP_FAST_STEM_ID);
  });

  it('derives the tiers monotonically from the drive', () => {
    expect(percussionTierFor(0)).toBe('sparse');
    expect(percussionTierFor(1)).toBe('dense');
    expect(arpeggioTierFor(0)).toBe('slow');
    expect(arpeggioTierFor(1)).toBe('fast');
    for (let step = 1; step <= 20; step += 1) {
      const lower = step / 20 - 0.05;
      const higher = step / 20;
      expect(tierRank[percussionTierFor(higher)]).toBeGreaterThanOrEqual(
        tierRank[percussionTierFor(lower)],
      );
      expect(tierRank[arpeggioTierFor(higher)]).toBeGreaterThanOrEqual(
        tierRank[arpeggioTierFor(lower)],
      );
    }
  });

  it('computes a clamped drive that rises with intensity and enemy density', () => {
    const calm = variationDrive(
      { intensity: 0 },
      { enemyDensity: 0, waveProgress: 0, livesRemaining: 3 },
    );
    const busy = variationDrive(
      { intensity: 1 },
      { enemyDensity: 1, waveProgress: 1, livesRemaining: 0 },
    );
    expect(calm).toBe(0);
    expect(busy).toBe(1);
    expect(
      variationDrive(
        { intensity: Number.NaN },
        { enemyDensity: 0, waveProgress: 0, livesRemaining: 3 },
      ),
    ).toBe(0);
  });

  it('stamps each bar with the tier-bound variation stem ids', () => {
    const schedule = buildVariationSchedule({
      seed: 3,
      bpm: 160,
      bars: [
        barInput('ENGAGED', 0.1, { enemyDensity: 0.1 }),
        barInput('ENGAGED', 0.9, { enemyDensity: 0.9 }),
      ],
    });
    for (const bar of schedule.bars) {
      expect(bar.variationStemIds.percussion).toBe(
        percussionStemId(bar.percussionTier as 'sparse' | 'dense'),
      );
      expect(bar.variationStemIds.arpeggio).toBe(
        arpeggioStemId(bar.arpeggioTier as 'slow' | 'fast'),
      );
    }
    expect(schedule.bars[0].percussionTier).toBe('sparse');
    expect(schedule.bars[0].arpeggioTier).toBe('slow');
    expect(schedule.bars[1].percussionTier).toBe('dense');
    expect(schedule.bars[1].arpeggioTier).toBe('fast');
  });
});

describe('variationScheduler — determinism', () => {
  const input = {
    seed: 4242,
    bpm: 160,
    anchorMs: 0,
    bars: simulatedFourMinuteBattle(),
  };

  it('yields an identical timeline for the same seed and parameter sequence', () => {
    const first = buildVariationSchedule(input);
    const second = buildVariationSchedule(input);
    expect(second).toEqual(first);
    expect(second.bars.map(arrangementSignature)).toEqual(
      first.bars.map(arrangementSignature),
    );
  });

  it('yields a different timeline for a different seed while keeping intensity-driven tiers', () => {
    const first = buildVariationSchedule(input);
    const other = buildVariationSchedule({ ...input, seed: 9001 });
    expect(other.bars.map(arrangementSignature)).not.toEqual(
      first.bars.map(arrangementSignature),
    );
    // Tiers follow the live intensity/density, never the seed.
    const tierKey = (bar: ArrangementBar): string =>
      `${bar.percussionTier}/${bar.arpeggioTier}`;
    expect(other.bars.map(tierKey)).toEqual(first.bars.map(tierKey));
  });
});

describe('variationScheduler — anti-repetition over four minutes', () => {
  for (const seed of [4242, 77]) {
    it(`has no repeated arrangement window (length ≥ 2) and a phrase rest at 160 BPM (seed ${seed})`, () => {
      const schedule = buildVariationSchedule({
        seed,
        bpm: 160,
        anchorMs: 0,
        bars: simulatedFourMinuteBattle(),
      });
      expect(schedule.bars).toHaveLength(160);
      expect(schedule.bars.length * barPeriodMs(160)).toBe(240_000);

      const signatures = schedule.bars.map(arrangementSignature);
      expect(findRepeatedWindow(signatures)).toBeNull();
      expect(schedule.bars.some((bar) => bar.phraseRest)).toBe(true);
    });
  }
});

describe('variationScheduler — intensity ramp response', () => {
  const RAMP_BARS = 48;
  const ramp: VariationBarInput[] = Array.from(
    { length: RAMP_BARS },
    (_unused, index) =>
      barInput('ENGAGED', index / (RAMP_BARS - 1), {
        enemyDensity: 0.3,
        waveProgress: 0.5,
        livesRemaining: 3,
      }),
  );
  const schedule = buildVariationSchedule({ seed: 1234, bpm: 160, bars: ramp });

  it('raises both density tiers monotonically with at least one strict step', () => {
    assertMonotonicWithStrictStep(
      schedule.bars.map((bar) => bar.percussionTier),
      'percussion',
    );
    assertMonotonicWithStrictStep(
      schedule.bars.map((bar) => bar.arpeggioTier),
      'arpeggio',
    );
    expect(schedule.bars[0].percussionTier).toBe('sparse');
    expect(schedule.bars[0].arpeggioTier).toBe('slow');
    expect(schedule.bars[RAMP_BARS - 1].percussionTier).toBe('dense');
    expect(schedule.bars[RAMP_BARS - 1].arpeggioTier).toBe('fast');
  });

  it('differs between the low and high ends in layer gain targets or active layer set', () => {
    const playable = schedule.bars.filter((bar) => !bar.phraseRest);
    const first = playable[0];
    const last = playable[playable.length - 1];
    const targetsDiffer =
      JSON.stringify(first.layerTargetsDb) !==
      JSON.stringify(last.layerTargetsDb);
    const layersDiffer =
      first.activeLayers.join(',') !== last.activeLayers.join(',');
    expect(targetsDiffer || layersDiffer).toBe(true);
  });
});

describe('variationScheduler — bar-boundary commits and invariant harness compliance', () => {
  const BPM = 160;
  const ANCHOR_MS = 137;
  const period = barPeriodMs(BPM);
  const at = (barIndex: number): number => ANCHOR_MS + barIndex * period;

  // ENGAGED (0–7) → ESCALATION (8–15) → ENGAGED at 16 (hold bars 16–19;
  // an ESCALATION request at 19 inside the hold is deferred to bar 20) →
  // ESCALATION (20–21) → ENGAGED at 22 (second hold, bars 22–25) → tail.
  const stateAt = (index: number): MusicStateName => {
    if (index < 8) return 'ENGAGED';
    if (index < 16) return 'ESCALATION';
    if (index < 19) return 'ENGAGED';
    if (index < 22) return 'ESCALATION';
    return 'ENGAGED';
  };
  const bars: VariationBarInput[] = Array.from({ length: 48 }, (_unused, index) =>
    barInput(stateAt(index), {
      intensity: 0.2 + 0.6 * ((index % 9) / 8),
    }, {
      enemyDensity: 0.1 + 0.8 * ((index % 7) / 6),
      waveProgress: index / 47,
      livesRemaining: index < 24 ? 3 : 1,
    }),
  );
  const schedule = buildVariationSchedule({
    seed: 2026,
    bpm: BPM,
    anchorMs: ANCHOR_MS,
    bars,
  });

  it('stamps every bar with a bar-boundary time of the shared beat clock', () => {
    expect(schedule.bars).toHaveLength(48);
    schedule.bars.forEach((bar, index) => {
      expect(bar.barIndex).toBe(index);
      expect(bar.atMs).toBe(at(index));
      expect(isBarBoundary(BPM, ANCHOR_MS, bar.atMs)).toBe(true);
    });
  });

  it('satisfies the invariant harness (legal stems, gain ceilings, hold)', () => {
    expect(assertTimelineInvariants(schedule.decisions, BPM, ANCHOR_MS)).toEqual(
      [],
    );
  });

  it('keeps every bar arrangement legal for its mix state and under the §4 ceilings', () => {
    for (const bar of schedule.bars) {
      const mix = MUSIC_STATES.find((entry) => entry.name === bar.state);
      expect(mix).toBeDefined();
      const legalStems = new Set(
        (mix?.stems ?? []).map((layer) => layer.stem),
      );
      for (const stem of bar.activeLayers) {
        expect(legalStems.has(stem)).toBe(true);
        const target = bar.layerTargetsDb[stem];
        expect(target).toBeDefined();
        const ceiling = layerTargetDb(bar.state, stem);
        expect(ceiling).not.toBeNull();
        expect(target as number).toBeLessThanOrEqual(ceiling as number);
      }
      if (bar.phraseRest) {
        expect(bar.activeLayers).toEqual([]);
        expect(bar.layerTargetsDb).toEqual({});
      }
    }
  });

  it('emits the ESCALATION → ENGAGED transition and holds variation for 4 bars', () => {
    const holdStartBar = 16;
    const holdEndBar = holdStartBar + ENGAGED_HOLD_BARS;
    expect(
      schedule.decisions.some(
        (decision) =>
          decision.atMs === at(holdStartBar) &&
          decision.state === 'ESCALATION' &&
          decision.changesState === true &&
          decision.toState === 'ENGAGED',
      ),
    ).toBe(true);
    for (
      let index = holdStartBar;
      index < holdEndBar;
      index += 1
    ) {
      expect(schedule.bars[index].held).toBe(true);
    }
    expect(schedule.bars[holdEndBar].held).toBe(false);
    // No decision fires strictly inside the hold window.
    expect(
      schedule.decisions.every(
        (decision) =>
          decision.atMs <= at(holdStartBar) ||
          decision.atMs >= at(holdEndBar),
      ),
    ).toBe(true);
  });

  it('defers a state change requested inside the hold until the hold ends', () => {
    // Bar 19 requested ESCALATION but sits inside the hold: it stays ENGAGED.
    expect(schedule.bars[19].state).toBe('ENGAGED');
    expect(schedule.bars[19].held).toBe(true);
    // The deferred ENGAGED → ESCALATION transition commits at bar 20.
    expect(schedule.bars[20].state).toBe('ESCALATION');
    expect(schedule.bars[20].held).toBe(false);
    expect(
      schedule.decisions.some(
        (decision) =>
          decision.atMs === at(20) &&
          decision.state === 'ENGAGED' &&
          decision.changesState === true &&
          decision.toState === 'ESCALATION',
      ),
    ).toBe(true);
  });

  it('emits a stem decision per active layer at a decision-bearing bar', () => {
    const bar = schedule.bars[20];
    expect(bar.phraseRest).toBe(false);
    for (const stem of bar.activeLayers) {
      expect(schedule.decisions).toContainEqual({
        atMs: bar.atMs,
        state: bar.state,
        stem,
        targetLevelDb: bar.layerTargetsDb[stem],
      });
    }
  });
});

describe('variationScheduler — edge cases', () => {
  it('returns an empty timeline for empty input and echoes the clock settings', () => {
    const schedule = buildVariationSchedule({
      seed: 5,
      bpm: 80,
      anchorMs: 250,
      bars: [],
    });
    expect(schedule.bars).toEqual([]);
    expect(schedule.decisions).toEqual([]);
    expect(schedule.bpm).toBe(80);
    expect(schedule.anchorMs).toBe(250);
  });

  it('clamps out-of-range and non-finite intensity and leaves non-combat tiers null', () => {
    const quiet = buildVariationSchedule({
      seed: 11,
      bpm: 160,
      bars: [barInput('ENGAGED', { intensity: Number.NaN })],
    });
    expect(quiet.bars[0].percussionTier).toBe('sparse');
    expect(quiet.bars[0].arpeggioTier).toBe('slow');

    const loud = buildVariationSchedule({
      seed: 11,
      bpm: 160,
      bars: [barInput('ENGAGED', 5, { enemyDensity: 5 })],
    });
    expect(loud.bars[0].percussionTier).toBe('dense');
    expect(loud.bars[0].arpeggioTier).toBe('fast');

    const ambient = buildVariationSchedule({
      seed: 11,
      bpm: 80,
      bars: [barInput('AMBIENT', 0.5)],
    });
    expect(ambient.bars[0].percussionTier).toBeNull();
    expect(ambient.bars[0].arpeggioTier).toBeNull();
    expect(ambient.bars[0].variationStemIds).toEqual({
      percussion: null,
      arpeggio: null,
    });
    expect(assertTimelineInvariants(ambient.decisions, 80, 0)).toEqual([]);
  });

  it('defaults a missing or non-finite anchor to 0', () => {
    const missing = buildVariationSchedule({
      seed: 2,
      bpm: 160,
      bars: [barInput('ENGAGED', 0.5)],
    });
    expect(missing.anchorMs).toBe(0);
    expect(missing.bars[0].atMs).toBe(0);

    const nonFinite = buildVariationSchedule({
      seed: 2,
      bpm: 160,
      anchorMs: Number.NaN,
      bars: [barInput('ENGAGED', 0.5)],
    });
    expect(nonFinite.anchorMs).toBe(0);
    expect(nonFinite.bars[0].atMs).toBe(0);
  });
});
