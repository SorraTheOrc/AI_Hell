/**
 * Boss and low-health tension music facade tests
 * (AH-0MVMH3H0D0083NQT AC1–AC4).
 *
 * Covers the BOSS/ESCALATION bar-boundary transitions and their documented
 * stem stacks + §4 layer targets, boss phase extension, invalid-transition
 * rejection, the immediate boss-arrival stinger cut-in, quantised one-shot
 * stingers that leave the underlying state playing, the 2-second suppression
 * window and the reset path.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  RecordingAudioContext,
} from '../../test/audioTestDouble';
import { createBeatClock } from '../../utils/beat';
import * as effects from '../effects';
import { MusicPlayer, setActiveMusicPlayer } from './musicPlayer';
import {
  BOSS_EXTENSION_STEM_URL,
  BOSS_PROGRESSION_STEM_URL,
  COMBAT_MOTIF_A_STEM_URL,
  COMBAT_MOTIF_B_STEM_URL,
  COMBAT_PROGRESSION_STEM_URL,
  ESCALATION_TENSION_STEM_URL,
  MENU_AMBIENT_STEM_URL,
  stingerStemUrl,
} from './stemManifest';
import { layerTargetDb } from './mixing';

const fakeBuffer = { duration: 24 } as AudioBuffer;

afterEach(() => {
  setActiveMusicPlayer(null);
  effects.setSfxSoundProvider(null);
  effects._resetAudioContextForTests();
  vi.restoreAllMocks();
});

function makePlayer() {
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
  });
  return { recording, player, loadBuffer };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

async function reachWaveCombat(player: MusicPlayer): Promise<void> {
  player.unlock();
  player.requestState('MENU_ATTRACT');
  await player.update(0); // t=0 commits MENU_ATTRACT
  await player.update(1000); // t=1000 mid-bar
  expect(player.requestState('WAVE_COMBAT')).toBe(true);
  await player.update(1999);
  expect(player.state).toBe('MENU_ATTRACT');
  await player.update(1); // t=3000 bar boundary
  expect(player.state).toBe('WAVE_COMBAT');
}

describe('MusicPlayer — BOSS state (AC1)', () => {
  it('enters BOSS at a bar boundary and plays the documented E-C-D-F-E progression first', async () => {
    const { player, loadBuffer } = makePlayer();
    await reachWaveCombat(player);

    // Entering from ENGAGED via the boss cut-in is requested mid-bar.
    await player.update(1000); // t=4000, mid-bar
    expect(player.requestState('BOSS')).toBe(true);
    expect(player.pendingTransitionAtMs).toBe(6000);
    await player.update(1999); // t=5999 — still before the boundary
    expect(player.state).toBe('WAVE_COMBAT');

    await player.update(1); // t=6000 bar boundary
    expect(player.state).toBe('BOSS');
    expect(player.getPlayingStemUrls()).toEqual([
      BOSS_PROGRESSION_STEM_URL,
      COMBAT_MOTIF_B_STEM_URL,
    ]);
    expect(loadBuffer.mock.calls.map((call) => call[1])).toContain(
      BOSS_PROGRESSION_STEM_URL,
    );
    // BOSS §4 layer targets: bass 0 dB, arp −6 dB.
    expect(player.getCombatLayerTargets()).toEqual([
      { layer: 'bass', targetDb: layerTargetDb('BOSS', 'bass') },
      { layer: 'arp', targetDb: layerTargetDb('BOSS', 'arp') },
    ]);
    expect(player.getCombatLayerTargets()).toEqual([
      { layer: 'bass', targetDb: 0 },
      { layer: 'arp', targetDb: -6 },
    ]);
  });

  it('extends the boss stack with the boss extension stem from phase 2 onwards', async () => {
    const { player } = makePlayer();
    await reachWaveCombat(player);
    player.requestState('BOSS'); // at t=3000, a bar boundary → commits next update
    await player.update(0);
    expect(player.state).toBe('BOSS');
    expect(player.getBossPhase()).toBe(1);
    expect(player.getPlayingStemUrls()).not.toContain(BOSS_EXTENSION_STEM_URL);

    player.setBossPhase(2);
    await player.update(0);
    expect(player.getBossPhase()).toBe(2);
    expect(player.getPlayingStemUrls()).toEqual([
      BOSS_PROGRESSION_STEM_URL,
      COMBAT_MOTIF_B_STEM_URL,
      BOSS_EXTENSION_STEM_URL,
    ]);
    expect(player.getCombatLayerTargets()).toEqual([
      { layer: 'bass', targetDb: 0 },
      { layer: 'arp', targetDb: -6 },
      { layer: 'brass', targetDb: layerTargetDb('BOSS', 'brass') },
    ]);
    // Still in BOSS: the phase change extends the track without leaving it.
    expect(player.state).toBe('BOSS');
  });
});

describe('MusicPlayer — low-health tension state (AC2)', () => {
  it('enters ESCALATION with the tension stem, then returns to ENGAGED when health restores', async () => {
    const { player, loadBuffer } = makePlayer();
    await reachWaveCombat(player);
    expect(player.state).toBe('WAVE_COMBAT');

    // Cross into low health mid-bar → ESCALATION at the next boundary.
    await player.update(500); // t=3500
    expect(player.requestState('ESCALATION')).toBe(true);
    expect(player.state).toBe('WAVE_COMBAT');
    await player.update(2499); // t=5999
    expect(player.state).toBe('WAVE_COMBAT');
    await player.update(1); // t=6000
    expect(player.state).toBe('ESCALATION');
    expect(player.getPlayingStemUrls()).toEqual([
      COMBAT_MOTIF_A_STEM_URL,
      COMBAT_MOTIF_B_STEM_URL,
      COMBAT_PROGRESSION_STEM_URL,
      ESCALATION_TENSION_STEM_URL,
    ]);
    expect(loadBuffer.mock.calls.map((call) => call[1])).toContain(
      ESCALATION_TENSION_STEM_URL,
    );
    // ESCALATION §4 layer targets: lead −4, arp −7, bass −1, subLead −10.
    expect(player.getCombatLayerTargets()).toEqual([
      { layer: 'lead', targetDb: layerTargetDb('ESCALATION', 'lead') },
      { layer: 'arp', targetDb: layerTargetDb('ESCALATION', 'arp') },
      { layer: 'bass', targetDb: layerTargetDb('ESCALATION', 'bass') },
      {
        layer: 'subLead',
        targetDb: layerTargetDb('ESCALATION', 'subLead'),
      },
    ]);
    expect(player.getCombatLayerTargets().map((entry) => entry.targetDb)).toEqual([
      -4, -7, -1, -10,
    ]);

    // Restoring health returns to the underlying ENGAGED state and stack.
    await player.update(1000); // t=7000
    expect(player.requestState('WAVE_COMBAT')).toBe(true);
    await player.update(1999); // t=8999
    expect(player.state).toBe('ESCALATION');
    await player.update(1); // t=9000 bar boundary
    expect(player.state).toBe('WAVE_COMBAT');
    expect(player.getPlayingStemUrls()).toEqual([
      COMBAT_MOTIF_A_STEM_URL,
      COMBAT_MOTIF_B_STEM_URL,
      COMBAT_PROGRESSION_STEM_URL,
    ]);
  });

  it('rejects an undocumented direct ESCALATION → MENU_ATTRACT transition', async () => {
    const { player } = makePlayer();
    await reachWaveCombat(player);
    await player.update(500);
    player.requestState('ESCALATION');
    await player.update(2500); // t=6000 → ESCALATION committed
    expect(player.state).toBe('ESCALATION');
    const pendingBefore = player.pendingTransitionAtMs;
    expect(player.requestState('MENU_ATTRACT')).toBe(false);
    expect(player.state).toBe('ESCALATION');
    expect(player.requestedState).toBe('ESCALATION');
    expect(player.pendingTransitionAtMs).toBe(pendingBefore);
  });
});

describe('MusicPlayer — stinger cut-ins (AC3)', () => {
  it('fires boss-arrival immediately as a one-shot cut-in without changing the underlying state', async () => {
    const { recording, player, loadBuffer } = makePlayer();
    await reachWaveCombat(player);
    await player.update(500); // t=3500, mid-bar
    const underlying = player.getPlayingStemUrls();
    const sourcesBefore = recording.bufferSources.length;

    const fire = player.playStinger('boss-arrival');
    expect(fire).not.toBeNull();
    expect(fire?.cutIn).toBe(true);
    expect(fire?.atMs).toBe(3500);
    expect(player.getActiveStinger()).toBe('boss-arrival');
    // The underlying playback state is untouched; it keeps looping underneath.
    expect(player.state).toBe('WAVE_COMBAT');
    expect(player.getPlayingStemUrls()).toEqual(underlying);

    await flushMicrotasks();
    expect(loadBuffer.mock.calls.map((call) => call[1])).toContain(
      stingerStemUrl('boss-arrival'),
    );
    // The stinger voice is a one-shot (loop=false), unlike the looping stems.
    const stingerSource = recording.bufferSources[recording.bufferSources.length - 1];
    expect(recording.bufferSources.length).toBe(sourcesBefore + 1);
    expect(stingerSource.loop).toBe(false);

    // After the stinger's 3 s duration the one-shot ends and the underlying
    // state (and its looping stems) carries on.
    await player.update(3000); // t=6500
    expect(player.getActiveStinger()).toBeNull();
    expect(player.isStingerPlaying()).toBe(false);
    expect(player.state).toBe('WAVE_COMBAT');
    expect(player.getPlayingStemUrls()).toEqual(underlying);
  });

  it('quantises a non-cut-in stinger to the next 16th-note tick, not a bar boundary', async () => {
    const { player } = makePlayer();
    await reachWaveCombat(player);
    await player.update(500); // t=3500; next 16th tick is 3562.5
    const fire = player.playStinger('boss-phase-shift');
    expect(fire).not.toBeNull();
    expect(fire?.cutIn).toBe(false);
    expect(fire?.atMs).toBe(3562.5);
    // Not started until the shared clock reaches the tick.
    expect(player.getActiveStinger()).toBeNull();
    await player.update(61);
    expect(player.getActiveStinger()).toBeNull();
    await player.update(1.5); // t=3562.5
    expect(player.getActiveStinger()).toBe('boss-phase-shift');
    // Underlying state still unchanged.
    expect(player.state).toBe('WAVE_COMBAT');
  });

  it('suppresses a second stinger inside the 2-second stacking window', async () => {
    const { player } = makePlayer();
    await reachWaveCombat(player);
    await player.update(500); // t=3500
    expect(player.playStinger('boss-arrival')).not.toBeNull();
    expect(player.playStinger('last-life')).toBeNull();
    expect(player.getLastStinger()?.id).toBe('boss-arrival');
    // Still suppressed just before 2000 ms after the first fire.
    await player.update(1999); // t=5499
    expect(player.playStinger('last-life')).toBeNull();
    // Window closes 2000 ms after the boss-arrival fire at 3500 (t=5500).
    await player.update(1);
    expect(player.playStinger('last-life')).not.toBeNull();
    expect(player.getLastStinger()?.id).toBe('last-life');
  });

  it('delays a stinger that would mask an in-flight advance cue to the next beat', async () => {
    const { player } = makePlayer();
    await reachWaveCombat(player);
    await player.update(500); // t=3500
    player.noteAdvanceCue(500); // in-flight ≥ 500 ms telegraph → ends 4000
    const fire = player.playStinger('last-life');
    expect(fire).not.toBeNull();
    expect(fire?.atMs).toBe(4500); // next beat (750 ms grid) after 4000
  });
});

describe('MusicPlayer — reset path (AC4)', () => {
  it('reset returns to SILENT, stops voices and clears pending state and stingers', async () => {
    const { player } = makePlayer();
    await reachWaveCombat(player);
    player.requestState('BOSS');
    await player.update(3000);
    expect(player.state).toBe('BOSS');
    player.playStinger('boss-arrival');
    await flushMicrotasks();
    expect(player.isStingerPlaying()).toBe(true);
    player.requestState('RESOLVE');
    expect(player.pendingTransitionAtMs).not.toBeNull();

    player.reset();
    expect(player.state).toBe('SILENT');
    expect(player.requestedState).toBe('SILENT');
    expect(player.pendingTransitionAtMs).toBeNull();
    expect(player.getPlayingStemUrls()).toEqual([]);
    expect(player.getActiveStinger()).toBeNull();
    expect(player.getLastStinger()).toBeNull();
    expect(player.getBossPhase()).toBe(1);

    // A fresh session can start from the menu again.
    expect(player.requestState('MENU_ATTRACT')).toBe(true);
  });

  it('keeps the ambient stem URL constant for the menu/attract state', () => {
    expect(MENU_AMBIENT_STEM_URL).toContain('star-drift');
  });
});
