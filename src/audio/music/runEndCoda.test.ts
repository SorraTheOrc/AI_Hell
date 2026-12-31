/**
 * Run-end coda and accessibility-control facade tests
 * (AH-0MVMH3MP20008CZ8 AC1–AC4).
 *
 * Covers the RESOLVE run-end state and its baked victory/defeat stinger
 * cues, the terminal cue bypassing the 2 s suppression window, the death
 * duck, the §8 reduced-range high-shelf option and the stinger headroom trim.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  RecordingAudioContext,
  lastFilterFrequency,
  lastGainValue,
} from '../../test/audioTestDouble';
import { createBeatClock } from '../../utils/beat';
import * as effects from '../effects';
import { saveSettings, DEFAULT_SETTINGS, loadSettings } from '../../core/settingsStore';
import { MusicPlayer, setActiveMusicPlayer } from './musicPlayer';
import { CombatMusicDriver } from '../../scenes/core/combatMusicDriver';
import {
  COMBAT_MOTIF_A_STEM_URL,
  COMBAT_MOTIF_B_STEM_URL,
  COMBAT_PROGRESSION_STEM_URL,
  MENU_AMBIENT_STEM_URL,
  stingerStemUrl,
} from './stemManifest';
import {
  REDUCED_RANGE_HIGH_SHELF_DB,
  REDUCED_RANGE_HIGH_SHELF_HZ,
  STINGER_GAIN_DB,
  dbToGain,
} from './mixing';

const fakeBuffer = { duration: 24 } as AudioBuffer;

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

afterEach(() => {
  setActiveMusicPlayer(null);
  effects.setSfxSoundProvider(null);
  effects._resetAudioContextForTests();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

function makePlayer(overrides: Partial<ConstructorParameters<typeof MusicPlayer>[0]> = {}) {
  const recording = new RecordingAudioContext();
  const loadBuffer = vi.fn(
    async (_context: AudioContext, _url: string) => fakeBuffer,
  );
  const player = new MusicPlayer({
    clock: createBeatClock({ bpm: 80 }), // bar = 3000 ms
    getAudioContext: () => recording as unknown as AudioContext,
    loadBuffer,
    volume: 0.8,
    muted: false,
    ...overrides,
  });
  return { recording, player, loadBuffer };
}

async function reachWaveCombat(player: MusicPlayer): Promise<void> {
  player.unlock();
  player.requestState('MENU_ATTRACT');
  await player.update(0);
  await player.update(1000);
  expect(player.requestState('WAVE_COMBAT')).toBe(true);
  await player.update(1999);
  await player.update(1); // t=3000 bar boundary → WAVE_COMBAT
  expect(player.state).toBe('WAVE_COMBAT');
}

describe('MusicPlayer — run-end RESOLVE state and stingers (AC1)', () => {
  it('resolves combat layers into the RESOLVE ambient bed at the bar boundary', async () => {
    const { recording, player, loadBuffer } = makePlayer();
    await reachWaveCombat(player);
    expect(player.getPlayingStemUrls()).toEqual([
      COMBAT_MOTIF_A_STEM_URL,
      COMBAT_MOTIF_B_STEM_URL,
      COMBAT_PROGRESSION_STEM_URL,
    ]);

    await player.update(1000); // mid-bar
    expect(player.requestState('RESOLVE')).toBe(true);
    expect(player.state).toBe('WAVE_COMBAT');
    expect(player.pendingTransitionAtMs).toBe(6000);

    await player.update(2000); // t=6000 bar boundary
    expect(player.state).toBe('RESOLVE');
    // Every combat layer is gone; only the ambient resolution bed remains.
    expect(player.getCombatLayerTargets()).toEqual([]);
    expect(player.getPlayingStemUrls()).toEqual([MENU_AMBIENT_STEM_URL]);
    const urls = loadBuffer.mock.calls.map((call) => call[1]);
    expect(urls).toContain(MENU_AMBIENT_STEM_URL);

    // A combat stem source was stopped cleanly at the transition.
    expect(recording.bufferSources.some((source) => source.loop)).toBe(true);
    expect(recording.oscillators.some((rec) => rec.stops.length > 0)).toBe(true);
  });

  it('bakes and plays the victory stinger as a trimmed one-shot over RESOLVE', async () => {
    const { recording, player, loadBuffer } = makePlayer();
    await reachWaveCombat(player);
    await player.update(1000);
    expect(player.requestState('RESOLVE')).toBe(true);

    const fire = player.playStinger('victory', { bypassSuppression: true });
    expect(fire?.id).toBe('victory');
    expect(fire?.cutIn).toBe(false);
    await player.update(2000); // RESOLVE commits and tick starts the stinger
    await flushMicrotasks();

    expect(player.state).toBe('RESOLVE');
    expect(loadBuffer.mock.calls.map((call) => call[1])).toContain(
      stingerStemUrl('victory'),
    );
    const stingerSource = recording.bufferSources.find((source) => !source.loop);
    expect(stingerSource, 'victory stinger voice not started').toBeDefined();
    expect(stingerSource!.loop).toBe(false);
    // §8 no-sudden-level-spikes: stinger voice carries the shared trim.
    const gains = recording.gains;
    expect(
      gains.some((g) => lastGainValue(g) === dbToGain(STINGER_GAIN_DB)),
    ).toBe(true);
  });

  it('fires the terminal defeat stinger even inside the 2-second stacking window', async () => {
    const { player } = makePlayer();
    await reachWaveCombat(player);
    await player.update(1000);

    // A lower-priority stinger fires first and opens a suppression window.
    expect(player.playStinger('last-life')).not.toBeNull();
    // A normal stinger is suppressed inside the window…
    expect(player.playStinger('wave-incoming')).toBeNull();
    // …but the terminal run-end cue bypasses it.
    const fire = player.playStinger('defeat', { bypassSuppression: true });
    expect(fire?.id).toBe('defeat');
    expect(player.getLastStinger()?.id).toBe('defeat');
  });

  it('detaches from a scene clock with its own clock at the same phase', async () => {
    const sceneClock = createBeatClock({ bpm: 80 });
    sceneClock.advance(1500);
    const player = new MusicPlayer({
      clock: sceneClock,
      getAudioContext: () => null,
      loadBuffer: async () => fakeBuffer,
    });

    player.detachFromSceneClock();
    expect(player.requestState('MENU_ATTRACT')).toBe(true);
    expect(player.pendingTransitionAtMs).toBe(3000);
    await player.update(1500);
    expect(player.state).toBe('MENU_ATTRACT');
    // The combat scene's shared clock is untouched by the detached player.
    expect(sceneClock.now()).toBe(1500);
  });

  it('applies and expires the §4 death duck (−18 dB for 500 ms)', async () => {
    const { player } = makePlayer();
    await reachWaveCombat(player);
    expect(player.getDuckOffsetDb()).toBe(0);

    player.applyDeathDuck();
    expect(player.getDuckOffsetDb()).toBe(-18);

    await player.update(250);
    expect(player.getDuckOffsetDb()).toBe(-18);
    await player.update(250);
    expect(player.getDuckOffsetDb()).toBe(0);
  });
});

describe('CombatMusicDriver — shared run-end hook (AC1)', () => {
  it('victory requests RESOLVE, fires victory and is idempotent', async () => {
    const recording = new RecordingAudioContext();
    const clock = createBeatClock({ bpm: 80 });
    const driver = new CombatMusicDriver({
      clock,
      createPlayer: () =>
        new MusicPlayer({
          clock,
          advanceClock: false,
          getAudioContext: () => recording as unknown as AudioContext,
          loadBuffer: async () => fakeBuffer,
        }),
    });
    driver.onWaveStart();
    driver.update(0);
    expect(driver.getPlayer()!.state).toBe('WAVE_COMBAT');

    driver.onRunEnd(true);
    expect(driver.isRunEnded()).toBe(true);
    expect(driver.getPlayer()!.requestedState).toBe('RESOLVE');
    expect(driver.getPlayer()!.getLastStinger()?.id).toBe('victory');

    // A second run-end call does not re-fire the terminal cue.
    driver.onRunEnd(true);
    expect(driver.getPlayer()!.getLastStinger()?.id).toBe('victory');
    driver.dispose();
  });

  it('defeat applies the death duck and fires the defeat cue past a prior stinger', async () => {
    const recording = new RecordingAudioContext();
    const clock = createBeatClock({ bpm: 80 });
    const driver = new CombatMusicDriver({
      clock,
      createPlayer: () =>
        new MusicPlayer({
          clock,
          advanceClock: false,
          getAudioContext: () => recording as unknown as AudioContext,
          loadBuffer: async () => fakeBuffer,
        }),
    });
    driver.onWaveStart(); // also fires wave-incoming, opening suppression
    driver.onRunEnd(false);

    const player = driver.getPlayer()!;
    expect(player.requestedState).toBe('RESOLVE');
    expect(player.getLastStinger()?.id).toBe('defeat');
    expect(player.getDuckOffsetDb()).toBe(-18);
    driver.dispose();
  });
});

describe('MusicPlayer — reduced-range accessibility option (AC2, AC3)', () => {
  it('is off by default and routes the music bus straight to the destination', async () => {
    const { recording, player } = makePlayer();
    expect(player.isReducedRange()).toBe(false);
    player.unlock();
    player.requestState('MENU_ATTRACT');
    await player.update(0);

    expect(recording.filters).toHaveLength(0);
    expect(recording.gains[0].connectTargets).toContain(recording.destination);
  });

  it('applies a −12 dB high-shelf at 2.5 kHz on the music bus when enabled', async () => {
    const { recording, player } = makePlayer({ reducedRange: true });
    expect(player.isReducedRange()).toBe(true);
    player.unlock();
    player.requestState('MENU_ATTRACT');
    await player.update(0);

    const shelf = recording.filters.find((f) => f.type === 'highshelf');
    expect(shelf, 'no high-shelf filter created').toBeDefined();
    expect(lastFilterFrequency(shelf!)).toBe(REDUCED_RANGE_HIGH_SHELF_HZ);
    const gainEvent = shelf!.gainEvents.find((e) => e.method === 'setValueAtTime');
    expect(gainEvent?.value).toBe(REDUCED_RANGE_HIGH_SHELF_DB);
    // The music bus gain now feeds the filter, which feeds the destination.
    expect(recording.gains[0].connectTargets).toContain(shelf!.node);
    expect(recording.connections).toContain(recording.destination);
  });

  it('toggles the filter live without touching the independent volume/mute gain', async () => {
    const { recording, player } = makePlayer();
    player.unlock();
    player.requestState('MENU_ATTRACT');
    await player.update(0);
    const busGain = recording.gains[0];
    const volumeBefore = lastGainValue(busGain);

    player.setReducedRange(true);
    expect(player.isReducedRange()).toBe(true);
    expect(recording.filters.some((f) => f.type === 'highshelf')).toBe(true);
    expect(lastGainValue(busGain)).toBe(volumeBefore);

    player.setReducedRange(false);
    expect(player.isReducedRange()).toBe(false);
  });

  it('reads the persisted reduced-range setting by default', async () => {
    saveSettings({ ...DEFAULT_SETTINGS, reducedRange: true });
    expect(loadSettings().reducedRange).toBe(true);
    const { player } = makePlayer();
    expect(player.isReducedRange()).toBe(true);
  });
});
