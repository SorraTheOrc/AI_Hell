/**
 * Unit tests for the variation scheduling the shared combat-music driver owns
 * (AH-0MY90LTJU0041AMM, AC1/AC5).
 *
 * The driver is the **only** place that turns the shared core's published live
 * sample into per-bar scheduler inputs and builds the seeded arrangement
 * timeline, so these tests pin the driver's contract in isolation:
 *
 * - one recorded bar input per bar of the shared beat clock, derived from the
 *   published sample alone (a scene never feeds it a second path);
 * - no timeline before the first publication (the signal, not scene state,
 *   drives variation);
 * - the built window is adopted on the player and stays inside the lookahead;
 * - a wave start restarts the timeline;
 * - **determinism**: the same seed and the same parameter sequence across two
 *   runs yield an identical timeline (AC5).
 */

import { describe, expect, it } from 'vitest';

import type { MusicPlayer } from '../../audio/music/musicPlayer';
import type {
  ArrangementBar,
  VariationSchedule,
} from '../../audio/music/variationScheduler';
import { createBeatClock } from '../../utils/beat';
import {
  CombatMusicDriver,
  DEFAULT_VARIATION_SEED,
  VARIATION_LOOKAHEAD_BARS,
} from './combatMusicDriver';
import type { ActionIntensitySample } from './actionIntensity';
import type { CombatMusicLiveSample } from './musicParameters';

/** One bar at the default 80 BPM combat grid (4 beats × 750 ms). */
const BAR_MS = 3000;

/** A minimal live intensity sample (the tests assert scheduling, not audio). */
const intensity = (value: number): ActionIntensitySample =>
  ({ intensity: value } as unknown as ActionIntensitySample);

/** One synthetic live sample of a scripted parameter sequence. */
function sample(index: number): CombatMusicLiveSample {
  return {
    actionIntensity: intensity(0.2 + 0.1 * (index % 4)),
    parameters: {
      enemyDensity: (index % 5) / 4,
      waveProgress: Math.min(1, index / 8),
      livesRemaining: 3 - (index % 3),
    },
  };
}

interface StubPlayer {
  readonly player: MusicPlayer;
  /** Every schedule the driver adopted, in order. */
  readonly adopted: VariationSchedule[];
  /** Every `update` call, in order. */
  readonly updates: number[];
}

/**
 * A player stub: the driver only reads `state`, adopts schedules and advances
 * the player, so the unit tests need no audio graph.
 */
function makeStubPlayer(state: MusicPlayer['state'] = 'WAVE_COMBAT'): StubPlayer {
  const adopted: VariationSchedule[] = [];
  const updates: number[] = [];
  const player = {
    state,
    requestedState: state,
    requestState() {
      /* The stub asserts scheduling, not the state machine. */
    },
    playStinger() {
      /* The stub asserts scheduling, not stingers. */
    },
    setVariationSchedule(schedule: VariationSchedule | null) {
      if (schedule !== null) adopted.push(schedule);
    },
    dispose() {
      /* The stub holds no audio graph to tear down. */
    },
    async update(dtMs: number) {
      updates.push(dtMs);
      return null;
    },
  } as unknown as MusicPlayer;
  return { player, adopted, updates };
}

function makeDriver(
  clock = createBeatClock(),
  options: { seed?: number; lookaheadBars?: number } = {},
): { driver: CombatMusicDriver; stub: StubPlayer; clock: ReturnType<typeof createBeatClock> } {
  const stub = makeStubPlayer();
  const driver = new CombatMusicDriver({
    clock,
    adoptActivePlayer: false,
    createPlayer: () => stub.player,
    ...(options.seed === undefined ? {} : { seed: options.seed }),
    ...(options.lookaheadBars === undefined
      ? {}
      : { lookaheadBars: options.lookaheadBars }),
  });
  driver.onWaveStart();
  return { driver, stub, clock };
}

/** Drives `bars` bar boundaries, publishing `sequence[i]` before each bar. */
function runBars(
  driver: CombatMusicDriver,
  clock: ReturnType<typeof createBeatClock>,
  sequence: readonly CombatMusicLiveSample[],
): void {
  for (let index = 0; index < sequence.length; index += 1) {
    driver.publishSample(sequence[index]);
    clock.advance(BAR_MS);
    void driver.update(BAR_MS);
  }
}

describe('CombatMusicDriver — variation scheduling ownership (AH-0MY90LTJU0041AMM, AC1)', () => {
  it('records no timeline before the first published sample', () => {
    const { driver, stub, clock } = makeDriver();
    clock.advance(BAR_MS * 2);
    void driver.update(BAR_MS);
    // The signal — not the scene — drives variation: nothing is scheduled
    // until the shared core has published a live sample.
    expect(driver.getVariationTimeline().bars).toHaveLength(0);
    expect(driver.getVariationTimeline().schedule).toBeNull();
    expect(stub.adopted).toHaveLength(0);
  });

  it('records one bar input per bar from the published sample and adopts a window', () => {
    const { driver, stub, clock } = makeDriver();
    const sequence = [sample(0), sample(1), sample(2)];
    runBars(driver, clock, sequence);

    const timeline = driver.getVariationTimeline();
    expect(timeline.bars).toHaveLength(3);
    // Bars are numbered on the shared beat clock's absolute grid: the sequence
    // spans the three bars the clock advanced into (bars 1, 2 and 3).
    expect(timeline.bars.map((bar) => bar.barIndex)).toEqual([1, 2, 3]);
    // Each recorded input carries the published parameters and intensity.
    expect(timeline.bars[1].input.parameters).toEqual(sequence[1].parameters);
    expect(timeline.bars[1].input.intensity).toBeCloseTo(0.3, 10);
    // The arrangement window was built and adopted on the player.
    expect(timeline.schedule).not.toBeNull();
    expect(timeline.schedule?.bars.length).toBe(VARIATION_LOOKAHEAD_BARS);
    expect(stub.adopted.length).toBeGreaterThan(0);
    expect(stub.adopted[stub.adopted.length - 1]).toBe(timeline.schedule);
  });

  it('never projects the arrangement further than the lookahead ahead of the signal', () => {
    const { driver, clock } = makeDriver();
    runBars(driver, clock, [sample(0)]);
    const schedule = driver.getVariationTimeline().schedule;
    expect(schedule).not.toBeNull();
    // One recorded bar plus at most the lookahead of projected bars.
    expect(schedule!.bars.length).toBeLessThanOrEqual(
      1 + VARIATION_LOOKAHEAD_BARS,
    );
  });

  it('keeps every bar on the shared beat clock grid', () => {
    const { driver, clock } = makeDriver();
    runBars(driver, clock, [sample(0), sample(1), sample(2)]);
    const schedule = driver.getVariationTimeline().schedule;
    const barMs = BAR_MS;
    for (const bar of schedule!.bars) {
      expect(bar.atMs % barMs).toBe(0);
    }
  });

  it('advances the player after recording the bar inputs', () => {
    const { driver, stub, clock } = makeDriver();
    runBars(driver, clock, [sample(0)]);
    expect(stub.updates).toEqual([BAR_MS]);
  });

  it('restarts the timeline on a wave start', () => {
    const { driver, clock } = makeDriver();
    runBars(driver, clock, [sample(0), sample(1)]);
    expect(driver.getVariationTimeline().bars).toHaveLength(2);

    driver.onWaveStart();
    const timeline = driver.getVariationTimeline();
    expect(timeline.bars).toHaveLength(0);
    expect(timeline.schedule).toBeNull();
  });

  it('drops the timeline when the player is detached or disposed', () => {
    const first = makeDriver();
    runBars(first.driver, first.clock, [sample(0)]);
    first.driver.detachPlayer();
    expect(first.driver.getVariationTimeline().bars).toHaveLength(0);

    const second = makeDriver();
    runBars(second.driver, second.clock, [sample(0)]);
    second.driver.dispose();
    expect(second.driver.getVariationTimeline().bars).toHaveLength(0);
  });

  it('schedules with the documented default seed unless one is injected', () => {
    expect(makeDriver().driver.getVariationSeed()).toBe(DEFAULT_VARIATION_SEED);
    expect(makeDriver(createBeatClock(), { seed: 7 }).driver.getVariationSeed()).toBe(7);
  });
});

/**
 * The clock-position-independent content of an arrangement: the tiers, the
 * rest/held flags, the active layer set and the applied gain targets. Two runs
 * of the same seed and parameter sequence must agree on every one of them.
 */
function arrangementShape(bars: readonly ArrangementBar[]): unknown[] {
  return bars.map((bar) => {
    const record = bar as unknown as {
      percussionTier: unknown;
      arpeggioTier: unknown;
      phraseRest: unknown;
      held: unknown;
      activeLayers: unknown;
      layerTargetsDb: unknown;
      variationStemIds: unknown;
    };
    return {
      percussionTier: record.percussionTier,
      arpeggioTier: record.arpeggioTier,
      phraseRest: record.phraseRest,
      held: record.held,
      activeLayers: record.activeLayers,
      layerTargetsDb: record.layerTargetsDb,
      variationStemIds: record.variationStemIds,
    };
  });
}

describe('CombatMusicDriver — determinism through the driver (AH-0MY90LTJU0041AMM, AC5)', () => {
  const sequence = [0, 1, 2, 3, 4, 5].map(sample);

  const runTwice = (): [
    ReturnType<CombatMusicDriver['getVariationTimeline']>,
    ReturnType<CombatMusicDriver['getVariationTimeline']>,
  ] => {
    const first = makeDriver();
    runBars(first.driver, first.clock, sequence);
    const second = makeDriver();
    runBars(second.driver, second.clock, sequence);
    return [
      first.driver.getVariationTimeline(),
      second.driver.getVariationTimeline(),
    ];
  };

  it('two runs on the same seed and sequence yield an identical timeline', () => {
    const [first, second] = runTwice();
    expect(second).toEqual(first);
  });

  it('two runs yield identical arrangement bars, not merely identical inputs', () => {
    const [first, second] = runTwice();
    expect(first.schedule?.bars).toEqual(second.schedule?.bars);
    expect(first.schedule?.bars.length).toBeGreaterThan(0);
  });

  it('a replayed wave on the same seed rebuilds the identical arrangement', () => {
    const { driver, clock } = makeDriver();
    runBars(driver, clock, sequence);
    const first = driver.getVariationTimeline();

    // A fresh wave restarts the timeline; replaying the same sequence must
    // rebuild exactly the same arrangement. The absolute `atMs`/`barIndex`
    // depend on where on the shared clock the wave started, which is not part
    // of the seed + parameter sequence, so the arrangement shape is compared.
    driver.onWaveStart();
    runBars(driver, clock, sequence);
    const replayed = driver.getVariationTimeline();
    expect(arrangementShape(replayed.schedule?.bars ?? [])).toEqual(
      arrangementShape(first.schedule?.bars ?? []),
    );
    expect(arrangementShape(first.schedule?.bars ?? []).length).toBeGreaterThan(0);
  });

  it('a different seed produces a different arrangement', () => {
    const first = makeDriver();
    runBars(first.driver, first.clock, sequence);
    const other = makeDriver(createBeatClock(), { seed: DEFAULT_VARIATION_SEED + 1 });
    runBars(other.driver, other.clock, sequence);

    expect(other.driver.getVariationTimeline().schedule?.bars).not.toEqual(
      first.driver.getVariationTimeline().schedule?.bars,
    );
  });
});