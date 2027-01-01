/**
 * MusicPlayer × variation-scheduler integration tests
 * (AH-0MY90LSX4003YZYM; parent AH-0MY8V8FZ7008YN1G).
 *
 * Covers the player consuming a seeded variation timeline and applying each
 * bar's arrangement at its bar-boundary time on the shared beat clock (never
 * mid-bar): per-bar gain targets and the active stem set match the timeline,
 * applied gains stay inside the §4 `levelDb` ceiling and the independent
 * music volume/mute product (`musicBusGain`) at the ladder extremes, the duck
 * tiers / stinger rules / autoplay gesture guard / 4-bar ENGAGED hold invariants
 * stay green through the shared harness, a missing baked variation stem degrades
 * that layer to silence without stalling or throwing, and two players fed the
 * same seed and parameter sequence produce identical applied timelines.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  lastGainValue,
  RecordingAudioContext,
} from '../../test/audioTestDouble';
import { createBeatClock } from '../../utils/beat';
import * as effects from '../effects';
import { layerTargetDb, dbToGain, musicBusGain } from './mixing';
import { MusicPlayer } from './musicPlayer';
import { ENGAGED_HOLD_BARS } from './musicStateMachine';
import {
  ARPEGGIO_RATE_STEMS,
  COMBAT_MOTIF_B_STEM_URL,
  PERCUSSION_DENSITY_STEMS,
} from './stemManifest';
import {
  buildVariationSchedule,
  type VariationBarInput,
  type VariationParameters,
  type VariationSchedule,
} from './variationScheduler';
import { assertTimelineConforms } from './variationInvariants';

/** A fake decoded stem (the tests assert scheduling, not audio content). */
const fakeBuffer = { duration: 12 } as AudioBuffer;

/** One bar at the default 80 BPM combat grid (4 beats × 750 ms). */
const BAR_MS = 3000;

/** The four baked density-variant stem URLs. */
const VARIATION_STEM_URLS = new Set<string>([
  PERCUSSION_DENSITY_STEMS.sparse.assetUrl,
  PERCUSSION_DENSITY_STEMS.dense.assetUrl,
  ARPEGGIO_RATE_STEMS.slow.assetUrl,
  ARPEGGIO_RATE_STEMS.fast.assetUrl,
]);

/** §6.3 parameters for the calm-but-varied timeline. */
const PARAMETERS: VariationParameters = {
  enemyDensity: 0.5,
  waveProgress: 0.5,
  livesRemaining: 3,
};

function buildSchedule(states: readonly string[], seed: number): VariationSchedule {
  return buildVariationSchedule({
    seed,
    bpm: 80,
    anchorMs: 0,
    bars: states.map((state, index) => ({
      state: state as VariationBarInput['state'],
      intensity: 0.2 + 0.05 * (index % 5),
      parameters: PARAMETERS,
    })),
  });
}

interface TestPlayer {
  readonly recording: RecordingAudioContext;
  readonly player: MusicPlayer;
  readonly clock: ReturnType<typeof createBeatClock>;
  readonly loadBuffer: ReturnType<typeof vi.fn>;
}

function makePlayer(
  overrides: Partial<ConstructorParameters<typeof MusicPlayer>[0]> = {},
  loadBufferImpl?: (url: string) => AudioBuffer | null,
): TestPlayer {
  const recording = new RecordingAudioContext();
  const clock = createBeatClock({ bpm: 80 });
  const loadBuffer = vi.fn(
    async (_context: AudioContext, url: string) =>
      loadBufferImpl === undefined ? fakeBuffer : loadBufferImpl(url),
  );
  const player = new MusicPlayer({
    clock,
    getAudioContext: () => recording as unknown as AudioContext,
    loadBuffer,
    volume: 0.8,
    muted: false,
    ...overrides,
  });
  return { recording, player, clock, loadBuffer };
}

/** Unlocks the player and commits WAVE_COMBAT at the t=0 bar boundary. */
async function startCombat(player: MusicPlayer): Promise<void> {
  player.unlock();
  player.requestState('WAVE_COMBAT');
  await player.update(0);
  expect(player.state).toBe('WAVE_COMBAT');
}

/** The music-bus gain node (created first, before every layer gain). */
function busGainOf(recording: RecordingAudioContext) {
  return recording.gains[0];
}

/** The layer-gain nodes for the combat voices (bus first, then voices in order). */
function layerGainNodes(
  recording: RecordingAudioContext,
): RecordingAudioContext['gains'] {
  return recording.gains.slice(1);
}

afterEach(() => {
  effects.setSfxSoundProvider(null);
  effects._resetAudioContextForTests();
  vi.restoreAllMocks();
});

describe('MusicPlayer — bar-boundary variation application (AC1)', () => {
  it('applies each bar decision at its bar-boundary time, never mid-bar', async () => {
    const { player, clock } = makePlayer({
      variationSchedule: buildSchedule(
        Array.from({ length: 8 }, () => 'ENGAGED'),
        4242,
      ),
    });
    await startCombat(player);

    // Bar 0 commits at t=0; the first update at/after the boundary applies it.
    await player.update(0);
    expect(player.getAppliedVariationBars()).toHaveLength(1);

    // Mid-bar: no further decision fires before the next boundary.
    await player.update(1000);
    await player.update(1998); // t=2999, still inside bar 0's window
    expect(player.getAppliedVariationBars()).toHaveLength(1);
    expect(clock.now()).toBe(2998);

    // Crossing into bar 1 applies exactly one decision.
    await player.update(1); // t=2999; still not the boundary
    expect(player.getAppliedVariationBars()).toHaveLength(1);
    await player.update(1); // t=3000
    const records = player.getAppliedVariationBars();
    expect(records).toHaveLength(2);
    expect(records[1].barIndex).toBe(1);
    expect(records[1].atMs).toBe(BAR_MS);
  });

  it('applies per-bar gain values and the active stem set that match the timeline', async () => {
    const schedule = buildSchedule(
      Array.from({ length: 8 }, () => 'ENGAGED'),
      4242,
    );
    const { recording, player, clock } = makePlayer();
    await startCombat(player);
    player.setVariationSchedule(schedule);
    await player.update(0); // bar 0 at t=0

    for (const bar of schedule.bars) {
      await player.update(bar.atMs - clock.now());
      const records = player.getAppliedVariationBars();
      const record = records[records.length - 1];
      expect(record.barIndex).toBe(bar.barIndex);
      expect(record.atMs).toBe(bar.atMs);
      expect(record.phraseRest).toBe(bar.phraseRest);

      const targets = player.getCombatLayerTargets();
      const voiceLayers = new Set(targets.map((entry) => entry.layer));

      if (bar.phraseRest) {
        // A phrase rest mutes every layer: no finite gain targets remain.
        expect(Object.keys(record.layerTargetsDb)).toHaveLength(0);
        for (const entry of targets) {
          expect(Number.isFinite(entry.targetDb)).toBe(false);
        }
        continue;
      }

      // Active layers carry the timeline's (already ceiling-legal) target.
      for (const [layer, db] of Object.entries(bar.layerTargetsDb)) {
        if (!voiceLayers.has(layer as never)) continue;
        expect(record.layerTargetsDb[layer as never]).toBe(db);
      }
      // Dropped layers are silent (absent from the applied targets).
      for (const layer of voiceLayers) {
        if (!bar.activeLayers.includes(layer)) {
          expect(record.layerTargetsDb[layer]).toBeUndefined();
        }
      }

      // The injected graph carries the applied values on every voice gain.
      const nodes = layerGainNodes(recording);
      targets.forEach((entry, index) => {
        const expected = Number.isFinite(entry.targetDb)
          ? dbToGain(entry.targetDb)
          : 0;
        expect(lastGainValue(nodes[index])).toBeCloseTo(expected, 6);
      });

      // Arpeggio note-rate variant: the arp voice binds to the tier's stem.
      if (
        bar.arpeggioTier !== null &&
        bar.layerTargetsDb.arp !== undefined &&
        voiceLayers.has('arp')
      ) {
        const urls = player.getPlayingStemUrls();
        expect(urls).toContain(ARPEGGIO_RATE_STEMS[bar.arpeggioTier].assetUrl);
        // The base 16th-note arp material is replaced, not doubled.
        expect(urls).not.toContain(COMBAT_MOTIF_B_STEM_URL);
      }
      // Percussion density variant: a perc voice bound to the tier's stem.
      if (
        bar.percussionTier !== null &&
        bar.layerTargetsDb.perc !== undefined
      ) {
        const urls = player.getPlayingStemUrls();
        expect(urls).toContain(
          PERCUSSION_DENSITY_STEMS[bar.percussionTier].assetUrl,
        );
        expect(record.variationStemUrls.percussion).toBe(
          PERCUSSION_DENSITY_STEMS[bar.percussionTier].assetUrl,
        );
      }
    }
  });

  it('mutes every layer for a phrase-rest bar and restores the next bar', async () => {
    // A 16-bar ENGAGED timeline always contains a phrase rest (the rest cycle
    // forces one by its end); find it and drive to it.
    const schedule = buildSchedule(
      Array.from({ length: 18 }, () => 'ENGAGED'),
      909,
    );
    const restIndex = schedule.bars.findIndex((bar) => bar.phraseRest);
    expect(restIndex).toBeGreaterThanOrEqual(0);

    const { player, clock } = makePlayer();
    await startCombat(player);
    player.setVariationSchedule(schedule);

    for (const bar of schedule.bars) {
      await player.update(bar.atMs - clock.now());
    }
    const records = player.getAppliedVariationBars();
    expect(records.length).toBe(schedule.bars.length);

    const rest = records[restIndex];
    expect(rest.phraseRest).toBe(true);
    expect(Object.keys(rest.layerTargetsDb)).toHaveLength(0);

    // Re-drive and stop exactly on the rest bar to observe its silent gains.
    const second = makePlayer();
    await startCombat(second.player);
    second.player.setVariationSchedule(schedule);
    for (let index = 0; index <= restIndex; index += 1) {
      await second.player.update(schedule.bars[index].atMs - second.clock.now());
    }
    for (const node of layerGainNodes(second.recording)) {
      expect(lastGainValue(node)).toBe(0);
    }

    // The bar after the rest plays again (finite targets, sound restored).
    if (restIndex + 1 < records.length) {
      const next = records[restIndex + 1];
      expect(next.phraseRest).toBe(false);
      expect(Object.keys(next.layerTargetsDb).length).toBeGreaterThan(0);
    }
  });
});

describe('MusicPlayer — gain ceilings and the music-bus ladder (AC2)', () => {
  const LADDER: ReadonlyArray<{ volume: number; muted: boolean }> = [
    { volume: 0, muted: false },
    { volume: 1, muted: false },
    { volume: 0.8, muted: true },
  ];

  it('never applies a gain above the §4 levelDb ceiling at the ladder extremes', async () => {
    const schedule = buildSchedule(
      Array.from({ length: 8 }, () => 'ENGAGED'),
      4242,
    );
    for (const rung of LADDER) {
      const { player, clock } = makePlayer({
        volume: rung.volume,
        muted: rung.muted,
        variationSchedule: schedule,
      });
      await startCombat(player);
      for (const bar of schedule.bars) {
        await player.update(bar.atMs - clock.now());
      }
      for (const record of player.getAppliedVariationBars()) {
        for (const [layer, db] of Object.entries(record.layerTargetsDb)) {
          const ceiling = layerTargetDb('ENGAGED', layer as never);
          expect(ceiling).not.toBeNull();
          expect(db).toBeLessThanOrEqual(ceiling as number);
        }
      }
    }
  });

  it('keeps the effective gain inside the volume×duck product and never writes the bus', async () => {
    const schedule = buildSchedule(
      Array.from({ length: 6 }, () => 'ENGAGED'),
      4242,
    );
    for (const rung of LADDER) {
      const { recording, player, clock } = makePlayer({
        volume: rung.volume,
        muted: rung.muted,
      });
      await startCombat(player);
      player.setVariationSchedule(schedule);
      const busEventsBefore = busGainOf(recording).gainEvents.length;

      for (const bar of schedule.bars) {
        await player.update(bar.atMs - clock.now());
        // Variation application never touches the music bus: the independent
        // volume/mute product (musicBusGain) stays the only bus authority.
        expect(busGainOf(recording).gainEvents.length).toBe(busEventsBefore);
        expect(lastGainValue(busGainOf(recording))).toBeCloseTo(
          musicBusGain(rung.volume, rung.muted, 0),
          8,
        );
        const record = player.getAppliedVariationBars().at(-1)!;
        for (const [layer, db] of Object.entries(record.layerTargetsDb)) {
          const ceiling = layerTargetDb('ENGAGED', layer as never) ?? 0;
          const bus = musicBusGain(rung.volume, rung.muted, 0);
          // Effective layer gain = layerGain × busGain ≤ ceiling × busGain.
          expect(dbToGain(db) * bus).toBeLessThanOrEqual(
            dbToGain(ceiling) * bus + 1e-9,
          );
        }
      }
    }
  });
});

describe('MusicPlayer — variation invariants stay green (AC3)', () => {
  it('applies nothing before the user gesture (autoplay guard)', async () => {
    const schedule = buildSchedule(
      Array.from({ length: 6 }, () => 'ENGAGED'),
      4242,
    );
    const { recording, player, loadBuffer } = makePlayer({
      variationSchedule: schedule,
    });
    // No unlock(): two bar boundaries pass with the schedule adopted.
    await player.update(BAR_MS * 2);
    expect(player.hasUserGesture()).toBe(false);
    expect(player.getAppliedVariationBars()).toHaveLength(0);
    expect(recording.gains).toHaveLength(0);
    expect(recording.bufferSources).toHaveLength(0);
    expect(loadBuffer).not.toHaveBeenCalled();
  });

  it('keeps the duck tiers intact while variation decisions apply', async () => {
    const schedule = buildSchedule(
      Array.from({ length: 6 }, () => 'ENGAGED'),
      4242,
    );
    const { recording, player } = makePlayer();
    await startCombat(player);
    player.setVariationSchedule(schedule);
    await player.update(0);
    await player.update(BAR_MS - 400); // t=2600, 400 ms before the bar boundary

    // A telegraph cue ducks the bus; a variation bar applies underneath it.
    player.notifySfxCue('playScoutAdvanceCue');
    expect(player.getDuckOffsetDb()).toBe(-6);
    expect(player.getActiveDuckTier()).toBe('telegraph');
    expect(lastGainValue(busGainOf(recording))).toBeCloseTo(
      0.8 * dbToGain(-6),
      6,
    );

    await player.update(400); // cross into bar 1 (t=3000), still within the 600 ms hold
    const record = player.getAppliedVariationBars().at(-1)!;
    expect(record.barIndex).toBe(1);
    // The duck survives the variation apply: bus still ducked, layers retargeted.
    expect(player.getDuckOffsetDb()).toBe(-6);
    expect(lastGainValue(busGainOf(recording))).toBeCloseTo(
      0.8 * dbToGain(-6),
      6,
    );
    for (const [layer, db] of Object.entries(record.layerTargetsDb)) {
      const ceiling = layerTargetDb('ENGAGED', layer as never);
      expect(db).toBeLessThanOrEqual(ceiling as number);
    }
  });

  it('freezes variation through the 4-bar ENGAGED hold (shared harness)', async () => {
    // Player sequence: WAVE_COMBAT → ESCALATION → WAVE_COMBAT (hold). The
    // timeline mirrors it: two ENGAGED bars, one ESCALATION bar, then ENGAGED
    // from the transition bar — the scheduler freezes the 4 hold bars.
    const states = [
      'ENGAGED',
      'ENGAGED',
      'ESCALATION',
      ...Array.from({ length: 9 }, () => 'ENGAGED'),
    ];
    const schedule = buildSchedule(states, 31337);
    // The scheduler's own timeline satisfies the invariant harness (the same
    // harness the variation slices guard with).
    assertTimelineConforms(schedule.decisions, 80, 0);
    const transitionBar = schedule.bars.findIndex(
      (bar, index) =>
        index > 0 &&
        bar.state === 'ENGAGED' &&
        schedule.bars[index - 1].state === 'ESCALATION',
    );
    expect(transitionBar).toBe(3);

    const { player } = makePlayer();
    await startCombat(player);
    player.setVariationSchedule(schedule);

    await player.update(1); // bar 0 (t=0)
    await player.update(BAR_MS - 1); // t=3000 — bar 1
    player.requestState('ESCALATION');
    await player.update(0); // commits ESCALATION at t=3000
    await player.update(BAR_MS); // t=6000 — bar 2 (ESCALATION)
    await player.update(1); // t=6001
    player.requestState('WAVE_COMBAT'); // pending at the next boundary (t=9000)
    await player.update(BAR_MS - 1); // t=9000 — transition bar + frozen bar
    // Drive through the remaining frozen hold bars (4, 5, 6) and past them.
    for (let bar = 0; bar < ENGAGED_HOLD_BARS; bar += 1) {
      await player.update(BAR_MS);
    }

    const records = player.getAppliedVariationBars();
    const held = records.filter((record) => record.held);
    expect(held.length).toBeGreaterThanOrEqual(3);
    // Frozen bars carry the same arrangement: no new decision fires inside the
    // 4-bar ENGAGED hold.
    const first = held[0];
    for (const record of held.slice(1)) {
      expect(record.layerTargetsDb).toEqual(first.layerTargetsDb);
      expect(record.variationStemUrls).toEqual(first.variationStemUrls);
    }
    // The transition bar is the first frozen bar of the hold.
    expect(records[transitionBar].held).toBe(true);
    expect(records[transitionBar].phraseRest).toBe(false);

    // After the hold window the arrangement unfreezes.
    const last = player.getAppliedVariationBars().at(-1)!;
    expect(last.held).toBe(false);
  });
});

describe('MusicPlayer — missing baked stems degrade to silence (AC4)', () => {
  it('silences the affected layer without stalling or throwing when the loader returns null', async () => {
    const schedule = buildSchedule(
      Array.from({ length: 6 }, () => 'ENGAGED'),
      4242,
    );
    const { recording, player, clock, loadBuffer } = makePlayer(
      {},
      (url) => (VARIATION_STEM_URLS.has(url) ? null : fakeBuffer),
    );
    await startCombat(player);
    player.setVariationSchedule(schedule);

    // Every bar applies without throwing; the variation stems are attempted.
    for (const bar of schedule.bars) {
      await expect(
        player.update(bar.atMs - clock.now()),
      ).resolves.not.toThrow();
    }
    const records = player.getAppliedVariationBars();
    expect(records).toHaveLength(schedule.bars.length); // no stall

    // No variation voice exists and no variation stem is playing.
    const urls = player.getPlayingStemUrls();
    for (const url of urls) expect(VARIATION_STEM_URLS.has(url)).toBe(false);
    expect(
      player.getCombatLayerTargets().some((entry) => entry.layer === 'perc'),
    ).toBe(false);
    // The loader was asked for the baked variation stems (degraded, not skipped).
    const loadedUrls = loadBuffer.mock.calls.map((call) => call[1]);
    expect(loadedUrls.some((url: string) => VARIATION_STEM_URLS.has(url))).toBe(
      true,
    );

    // The arpeggio layer degrades to silence wherever it was active: its gain
    // node carries 0 and the record carries no finite arp target.
    const nodes = layerGainNodes(recording);
    const arpIndex = player
      .getCombatLayerTargets()
      .findIndex((entry) => entry.layer === 'arp');
    expect(arpIndex).toBeGreaterThanOrEqual(0);
    expect(lastGainValue(nodes[arpIndex])).toBe(0);
    for (const record of records) {
      expect(record.layerTargetsDb.arp).toBeUndefined();
      expect(record.variationStemUrls.arpeggio).toBeNull();
    }
    // The non-variation layers keep playing at their timeline targets.
    const leadTarget = player
      .getCombatLayerTargets()
      .find((entry) => entry.layer === 'lead');
    expect(Number.isFinite(leadTarget?.targetDb)).toBe(true);
  });
});

describe('MusicPlayer — determinism (AC5)', () => {
  async function drivePlayer(seed: number): Promise<{
    applied: ReturnType<MusicPlayer['getAppliedVariationBars']>;
    urls: string[];
    targets: ReturnType<MusicPlayer['getCombatLayerTargets']>;
  }> {
    const schedule = buildSchedule(
      Array.from({ length: 10 }, () => 'ENGAGED'),
      seed,
    );
    const { player, clock } = makePlayer({ variationSchedule: schedule });
    await startCombat(player);
    for (const bar of schedule.bars) {
      await player.update(bar.atMs - clock.now());
    }
    return {
      applied: player.getAppliedVariationBars(),
      urls: player.getPlayingStemUrls(),
      targets: player.getCombatLayerTargets(),
    };
  }

  it('two players fed the same seed and parameter sequence produce identical timelines', async () => {
    const first = await drivePlayer(777);
    const second = await drivePlayer(777);
    expect(second.applied).toEqual(first.applied);
    expect(second.urls).toEqual(first.urls);
    expect(second.targets).toEqual(first.targets);
    expect(first.applied.length).toBe(10);
  });

  it('a different seed produces a different applied timeline (the seed shapes it)', async () => {
    const first = await drivePlayer(777);
    const other = await drivePlayer(778);
    expect(other.applied).not.toEqual(first.applied);
  });
});
