/**
 * Wave-combat music facade tests (AH-0MVMH3B84007LT7Q AC1–AC3, AC6).
 *
 * Covers the AMBIENT → WAVE_COMBAT bar-boundary transition, the three combat
 * stems starting with Motif A ("Incoming Wave") first, the per-layer §4 gain
 * targets, SFX-cue ducking through the shared SFX funnel with priority tiers,
 * and tempo coherence with the shared beat grid.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  lastGainValue,
  RecordingAudioContext,
  RecordingSfxProvider,
} from '../../test/audioTestDouble';
import { createBeatClock } from '../../utils/beat';
import * as effects from '../effects';
import {
  MusicPlayer,
  setActiveMusicPlayer,
} from './musicPlayer';
import {
  COMBAT_MOTIF_A_STEM_URL,
  COMBAT_MOTIF_B_STEM_URL,
  COMBAT_PROGRESSION_STEM_URL,
  MENU_AMBIENT_STEM_URL,
} from './stemManifest';
import { dbToGain, layerTargetDb } from './mixing';

const fakeBuffer = { duration: 24 } as AudioBuffer;

afterEach(() => {
  setActiveMusicPlayer(null);
  effects.setSfxSoundProvider(null);
  effects._resetAudioContextForTests();
  vi.restoreAllMocks();
});

function makePlayer(overrides: Partial<ConstructorParameters<typeof MusicPlayer>[0]> = {}) {
  const recording = new RecordingAudioContext();
  const loadBuffer = vi.fn(
    async (_context: AudioContext, _url: string) => fakeBuffer,
  );
  const player = new MusicPlayer({
    clock: createBeatClock({ bpm: 80 }),
    getAudioContext: () => recording as unknown as AudioContext,
    loadBuffer,
    volume: 0.8,
    muted: false,
    ...overrides,
  });
  return { recording, player, loadBuffer };
}

describe('MusicPlayer — ambient → wave-combat transition (AC1)', () => {
  it('transitions MENU_ATTRACT → WAVE_COMBAT only at a bar boundary', async () => {
    const clock = createBeatClock({ bpm: 80 }); // bar = 3000 ms
    const p = new MusicPlayer({
      clock,
      getAudioContext: () => null, // silence is enough to assert state order
      loadBuffer: async () => fakeBuffer,
      volume: 0.8,
    });
    p.unlock();

    p.requestState('MENU_ATTRACT');
    await p.update(0);
    expect(p.state).toBe('MENU_ATTRACT');

    await p.update(1000); // mid-bar
    p.requestState('WAVE_COMBAT');
    expect(p.pendingTransitionAtMs).toBe(3000);
    expect(p.state).toBe('MENU_ATTRACT');

    await p.update(1999); // 2999 ms — still ambient
    expect(p.state).toBe('MENU_ATTRACT');
    await p.update(1); // 3000 ms — bar boundary
    expect(p.state).toBe('WAVE_COMBAT');
  });

  it('starts the combat stem stack with Motif A introducing the state', async () => {
    const { recording, player, loadBuffer } = makePlayer();
    player.unlock();

    player.requestState('MENU_ATTRACT');
    await player.update(0);
    expect(player.state).toBe('MENU_ATTRACT');
    expect(player.getPlayingStemUrls()).toEqual([MENU_AMBIENT_STEM_URL]);
    expect(recording.bufferSources).toHaveLength(1);

    await player.update(1000);
    player.requestState('WAVE_COMBAT');
    await player.update(1999);
    expect(player.state).toBe('MENU_ATTRACT');
    expect(player.getPlayingStemUrls()).toEqual([MENU_AMBIENT_STEM_URL]);

    await player.update(1); // exactly on the shared bar boundary
    expect(player.state).toBe('WAVE_COMBAT');
    // Motif A is the first combat stem requested and played, so it introduces
    // the combat state; Motif B and the progression bed layer underneath.
    expect(player.getPlayingStemUrls()).toEqual([
      COMBAT_MOTIF_A_STEM_URL,
      COMBAT_MOTIF_B_STEM_URL,
      COMBAT_PROGRESSION_STEM_URL,
    ]);
    const urls = loadBuffer.mock.calls.map((call) => call[1]);
    expect(urls).toEqual([
      MENU_AMBIENT_STEM_URL,
      COMBAT_MOTIF_A_STEM_URL,
      COMBAT_MOTIF_B_STEM_URL,
      COMBAT_PROGRESSION_STEM_URL,
    ]);
    // Ambient voice stopped, three combat loop voices started.
    expect(recording.bufferSources).toHaveLength(4);
    for (const source of recording.bufferSources) {
      expect(source.loop).toBe(true);
    }
  });

  it('applies the chapter §4 per-layer gain targets to the combat stems', async () => {
    const { recording, player } = makePlayer();
    player.unlock();
    player.requestState('WAVE_COMBAT');
    await player.update(0);
    expect(player.state).toBe('WAVE_COMBAT');

    // gains[0] = music bus, then the three combat stem layer gains in stack order.
    expect(recording.gains).toHaveLength(4);
    const bus = recording.gains[0];
    expect(lastGainValue(bus)).toBeCloseTo(0.8, 6);
    expect(player.getCombatLayerTargets()).toEqual([
      { layer: 'lead', targetDb: layerTargetDb('ENGAGED', 'lead') },
      { layer: 'arp', targetDb: layerTargetDb('ENGAGED', 'arp') },
      { layer: 'bass', targetDb: layerTargetDb('ENGAGED', 'bass') },
    ]);
    expect(player.getCombatLayerTargets().map((entry) => entry.targetDb)).toEqual([
      -6, -9, -3,
    ]);
    expect(lastGainValue(recording.gains[1])).toBeCloseTo(dbToGain(-6), 6);
    expect(lastGainValue(recording.gains[2])).toBeCloseTo(dbToGain(-9), 6);
    expect(lastGainValue(recording.gains[3])).toBeCloseTo(dbToGain(-3), 6);
  });
});

describe('MusicPlayer — SFX ducking and priority tiers (AC3, AC6)', () => {
  async function startedPlayer() {
    const recording = new RecordingAudioContext();
    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      getAudioContext: () => recording as unknown as AudioContext,
      loadBuffer: async () => fakeBuffer,
      volume: 0.8,
    });
    setActiveMusicPlayer(player);
    player.unlock();
    player.requestState('WAVE_COMBAT');
    await player.update(0);
    expect(player.state).toBe('WAVE_COMBAT');
    return { recording, player, bus: recording.gains[0] };
  }

  it('ducks the music bus under a key telegraph cue through the shared SFX funnel and restores after the hold', async () => {
    effects.setSfxSoundProvider(new RecordingSfxProvider());
    const { player, bus } = await startedPlayer();
    expect(lastGainValue(bus)).toBeCloseTo(0.8, 6);

    effects.playScoutAdvanceCue();
    expect(player.getDuckOffsetDb()).toBe(-6);
    expect(player.getActiveDuckTier()).toBe('telegraph');
    expect(lastGainValue(bus)).toBeCloseTo(0.8 * dbToGain(-6), 6);

    // 600 ms hold in game time; still ducked just before it expires.
    await player.update(599);
    expect(player.getDuckOffsetDb()).toBe(-6);
    await player.update(1);
    expect(player.getDuckOffsetDb()).toBe(0);
    expect(lastGainValue(bus)).toBeCloseTo(0.8, 6);
  });

  it('ducks deeper for critical cues and preserves priority when cues overlap', async () => {
    effects.setSfxSoundProvider(new RecordingSfxProvider());
    const { player, bus } = await startedPlayer();

    effects.playScoutAdvanceCue(); // telegraph: priority 2, -6 dB
    expect(player.getDuckOffsetDb()).toBe(-6);

    // Higher-priority critical cue overrides: -12 dB.
    effects.playCountdownTickSound();
    expect(player.getActiveDuckTier()).toBe('critical');
    expect(player.getDuckOffsetDb()).toBe(-12);
    expect(lastGainValue(bus)).toBeCloseTo(0.8 * dbToGain(-12), 6);

    // A lower-priority telegraph cue cannot weaken the active critical duck.
    effects.playTankAdvanceCue();
    expect(player.getActiveDuckTier()).toBe('critical');
    expect(player.getDuckOffsetDb()).toBe(-12);

    // Routine cues never duck at all (after the critical hold expires).
    await player.update(1500);
    expect(player.getDuckOffsetDb()).toBe(0);
    effects.playScoutFireSound();
    expect(player.getDuckOffsetDb()).toBe(0);
    expect(player.getActiveDuckTier()).toBeNull();
  });

  it('ignores routine cues entirely', async () => {
    const { player, bus } = await startedPlayer();
    player.notifySfxCue('playCannonImpactSound');
    expect(player.getDuckOffsetDb()).toBe(0);
    expect(lastGainValue(bus)).toBeCloseTo(0.8, 6);
  });
});

describe('MusicPlayer — combat tempo coherence (AC2)', () => {
  it('defaults the combat stem stack to the shared 80 BPM grid (160 BPM = 2×)', async () => {
    const { player } = makePlayer();
    const stems = player.getCombatStems();
    expect(stems).toHaveLength(3);
    // Combat stems are baked at 160 BPM = 2 × the default 80 BPM beatBpm, so a
    // combat bar is exactly two shared beats and never fights the fire grid.
    expect(stems.map((stem) => stem.assetUrl)).toEqual([
      COMBAT_MOTIF_A_STEM_URL,
      COMBAT_MOTIF_B_STEM_URL,
      COMBAT_PROGRESSION_STEM_URL,
    ]);
  });

  it('retargets the state machine clock when a combat scene adopts the player', async () => {
    const menuClock = createBeatClock({ bpm: 80 });
    const { player } = makePlayer({ clock: menuClock, getAudioContext: () => null });
    player.unlock();
    player.requestState('MENU_ATTRACT');
    await player.update(0);
    expect(player.state).toBe('MENU_ATTRACT');

    const battleClock = createBeatClock({ bpm: 80 });
    battleClock.advance(1000);
    player.adoptClock(battleClock);
    player.requestState('WAVE_COMBAT');
    expect(player.pendingTransitionAtMs).toBe(3000);
  });
});
