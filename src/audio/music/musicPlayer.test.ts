/**
 * Behavioural tests for the music playback facade (AH-0MVMH34700084SGM).
 *
 * Covers the gesture/autoplay guard, the seamless loop flag, reuse of the
 * playback provider's single shared `AudioContext`, independent music
 * volume/mute routing (isolated from the SFX master gain), bar-boundary stop
 * and the safe no-op path without an `AudioContext`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  lastGainValue,
  RecordingAudioContext,
} from '../../test/audioTestDouble';
import { WebAudioSfxProvider } from '../sfxPlayback';
import * as effects from '../effects';
import { createBeatClock } from '../../utils/beat';
import {
  MusicPlayer,
  setActiveMusicPlayer,
  setMusicMuted,
  setMusicVolume,
} from './musicPlayer';
import { MENU_AMBIENT_STEM_URL } from './stemManifest';

const fakeBuffer = { duration: 48 } as AudioBuffer;

/** Flushes the microtask chain used by the immediate async buffer loader. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 16; i += 1) await Promise.resolve();
};

afterEach(() => {
  setActiveMusicPlayer(null);
  effects._resetAudioContextForTests();
  vi.restoreAllMocks();
});

describe('MusicPlayer — gesture guard and looping (AC1, AC2)', () => {
  it('does not load or play anything before a user gesture', async () => {
    const context = new RecordingAudioContext() as unknown as AudioContext;
    const loadBuffer = vi.fn(async () => fakeBuffer);
    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      getAudioContext: () => context,
      loadBuffer,
    });

    player.requestState('MENU_ATTRACT');
    await player.update(0); // t=0 is a bar boundary; state commits

    expect(player.state).toBe('MENU_ATTRACT');
    expect(player.hasUserGesture()).toBe(false);
    await flush();
    expect(loadBuffer).not.toHaveBeenCalled();
    expect(player.isPlaying()).toBe(false);
    expect((context as unknown as RecordingAudioContext).bufferSources).toHaveLength(0);
  });

  it('starts the baked menu stem as a seamless loop after a gesture', async () => {
    const recording = new RecordingAudioContext();
    const context = recording as unknown as AudioContext;
    const loadBuffer = vi.fn(async () => fakeBuffer);
    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      getAudioContext: () => context,
      loadBuffer,
    });

    expect(player.unlock()).toBe(false);
    player.requestState('MENU_ATTRACT');
    const transition = await player.update(0);

    expect(transition?.to).toBe('MENU_ATTRACT');
    expect(player.state).toBe('MENU_ATTRACT');
    expect(player.isPlaying()).toBe(true);
    expect(loadBuffer).toHaveBeenCalledWith(context, MENU_AMBIENT_STEM_URL);

    expect(recording.bufferSources).toHaveLength(1);
    expect(recording.bufferSources[0].loop).toBe(true);
    const sourceRec = recording.oscillators.find(
      (source) => source.kind === 'bufferSource',
    );
    expect(sourceRec?.starts).toHaveLength(1);
  });

  it('starts playback on a later gesture if the state was already committed', async () => {
    const context = new RecordingAudioContext() as unknown as AudioContext;
    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      getAudioContext: () => context,
      loadBuffer: async () => fakeBuffer,
    });

    player.requestState('MENU_ATTRACT');
    await player.update(0);
    expect(player.state).toBe('MENU_ATTRACT');
    expect(player.isPlaying()).toBe(false);

    player.unlock();
    await flush();
    expect(player.isPlaying()).toBe(true);
  });

  it('resumes a suspended shared AudioContext on the user gesture', () => {
    const resume = vi.fn(async () => {});
    const context = {
      state: 'suspended',
      resume,
      currentTime: 0,
      destination: {},
    } as unknown as AudioContext;
    const player = new MusicPlayer({
      getAudioContext: () => context,
      loadBuffer: async () => fakeBuffer,
    });

    expect(player.unlock()).toBe(true);
    expect(resume).toHaveBeenCalledOnce();
    expect(player.hasUserGesture()).toBe(true);
  });

  it('leaves the menu state and stops only at a bar boundary (AC4)', async () => {
    const recording = new RecordingAudioContext();
    const context = recording as unknown as AudioContext;
    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      getAudioContext: () => context,
      loadBuffer: async () => fakeBuffer,
    });

    player.unlock();
    player.requestState('MENU_ATTRACT');
    await player.update(0);
    expect(player.isPlaying()).toBe(true);

    await player.update(4000); // clock now 4000 ms
    player.requestState('SILENT');
    expect(player.pendingTransitionAtMs).toBe(6000);

    await player.update(1999); // 5999 ms — still mid-bar
    expect(player.state).toBe('MENU_ATTRACT');
    expect(player.isPlaying()).toBe(true);

    await player.update(1); // 6000 ms — bar boundary
    expect(player.state).toBe('SILENT');
    expect(player.isPlaying()).toBe(false);
    const sourceRec = recording.oscillators.find(
      (source) => source.kind === 'bufferSource',
    );
    expect(sourceRec?.stops).toHaveLength(1);
  });
});

describe('MusicPlayer — shared AudioContext and independent volume (AC2, AC3)', () => {
  it('reuses the single shared AudioContext owned by the playback provider', async () => {
    const recording = new RecordingAudioContext();
    const context = recording as unknown as AudioContext;
    const provider = new WebAudioSfxProvider();
    provider.useAudioContext(context);
    effects.setSfxSoundProvider(provider);

    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      // No explicit getAudioContext: the default seam is the provider's.
      loadBuffer: async () => fakeBuffer,
    });
    player.unlock();
    player.requestState('MENU_ATTRACT');
    await player.update(0);

    expect(player.isPlaying()).toBe(true);
    expect(effects.getAudioContext()).toBe(context);
    expect(provider.getAudioContext()).toBe(context);
    // The music voice lives on that same context (one context total).
    expect(recording.bufferSources).toHaveLength(1);
  });

  it('routes music volume/mute independently of the SFX master gain', async () => {
    const recording = new RecordingAudioContext();
    const context = recording as unknown as AudioContext;
    const provider = new WebAudioSfxProvider();
    provider.useAudioContext(context);
    effects.setSfxSoundProvider(provider);

    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      volume: 0.7,
      muted: false,
      loadBuffer: async () => fakeBuffer,
    });
    setActiveMusicPlayer(player);
    player.unlock();
    player.requestState('MENU_ATTRACT');
    await player.update(0);

    const sfxMaster = recording.gains[0];
    const musicGain = recording.gains[recording.gains.length - 1];
    expect(sfxMaster).toBeDefined();
    expect(musicGain).toBeDefined();
    expect(musicGain).not.toBe(sfxMaster);
    // Music gain is wired straight to the destination, not through SFX.
    expect(musicGain?.connectTargets).toContain(recording.destination);
    expect(musicGain?.connectTargets).not.toContain(sfxMaster?.node);

    // Changing SFX volume never moves the music bus.
    effects.setSfxVolume(0.2);
    expect(lastGainValue(sfxMaster!)).toBe(0.2);
    expect(lastGainValue(musicGain!)).toBe(0.7);

    // Changing music volume never moves the SFX master.
    setMusicVolume(0.3);
    expect(lastGainValue(musicGain!)).toBe(0.3);
    expect(lastGainValue(sfxMaster!)).toBe(0.2);

    // Music mute leaves SFX alone and preserves the music volume level.
    setMusicMuted(true);
    expect(lastGainValue(musicGain!)).toBe(0);
    expect(lastGainValue(sfxMaster!)).toBe(0.2);
    setMusicMuted(false);
    expect(lastGainValue(musicGain!)).toBe(0.3);

    // SFX mute leaves music alone.
    effects.setSfxMuted(true);
    expect(lastGainValue(sfxMaster!)).toBe(0);
    expect(lastGainValue(musicGain!)).toBe(0.3);
  });
});

describe('MusicPlayer — safe degradation without an AudioContext (AC5)', () => {
  it('is a silent, non-throwing no-op when no context exists', async () => {
    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      getAudioContext: () => null,
      loadBuffer: async () => fakeBuffer,
    });

    expect(() => player.unlock()).not.toThrow();
    player.requestState('MENU_ATTRACT');
    await expect(player.update(0)).resolves.toMatchObject({
      to: 'MENU_ATTRACT',
    });
    expect(player.state).toBe('MENU_ATTRACT');
    expect(player.isPlaying()).toBe(false);

    expect(() => player.setVolume(0.4)).not.toThrow();
    expect(() => player.setMuted(true)).not.toThrow();
    expect(player.getVolume()).toBe(0.4);
    expect(player.isMuted()).toBe(true);
    expect(() => player.dispose()).not.toThrow();
    expect(() => player.dispose()).not.toThrow();
  });

  it('stays silent when the buffer cannot be loaded', async () => {
    const context = new RecordingAudioContext() as unknown as AudioContext;
    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      getAudioContext: () => context,
      loadBuffer: async () => null,
    });
    player.unlock();
    player.requestState('MENU_ATTRACT');
    await player.update(0);
    expect(player.isPlaying()).toBe(false);
  });
});
