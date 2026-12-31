/**
 * MenuScene music wiring tests (AH-0MVMH34700084SGM AC2, AC4).
 *
 * Boots the real menu scene and proves the ambient music stays silent until a
 * user gesture, then enters the menu/attract state on the next shared
 * bar boundary and loops the baked stem through the playback provider's shared
 * AudioContext.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { advanceGame, bootScene, type BootedGame } from '../test/gameHarness';
import {
  RecordingAudioContext,
  RecordingSfxProvider,
} from '../test/audioTestDouble';
import * as effects from '../audio/effects';
import { MenuScene } from './MenuScene';
import { PlayScene } from './PlayScene';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 16; i += 1) await Promise.resolve();
};

describe('MenuScene — ambient menu music wiring (AH-0MVMH34700084SGM)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    effects._resetAudioContextForTests();
    vi.unstubAllGlobals();
  });

  async function bootMenuWithRecordingAudio(): Promise<{
    scene: MenuScene;
    context: RecordingAudioContext;
    provider: RecordingSfxProvider;
  }> {
    const context = new RecordingAudioContext();
    (context as unknown as {
      decodeAudioData: (
        data: ArrayBuffer,
        ok: (buffer: AudioBuffer) => void,
      ) => void;
    }).decodeAudioData = (_data, ok) => ok({ duration: 48 } as AudioBuffer);
    const provider = new RecordingSfxProvider();
    provider.useAudioContext(context as unknown as AudioContext);
    effects.setSfxSoundProvider(provider);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        arrayBuffer: async () => new ArrayBuffer(8),
      })),
    );

    booted = await bootScene([MenuScene, PlayScene]);
    return {
      scene: booted.scene as MenuScene,
      context,
      provider,
    };
  }

  it('is silent before any user gesture', async () => {
    const { scene, context } = await bootMenuWithRecordingAudio();
    const player = scene.getMusicPlayer();
    expect(player).not.toBeNull();

    await advanceGame(booted!.game, 400);
    await flush();

    expect(player?.state).toBe('SILENT');
    expect(player?.hasUserGesture()).toBe(false);
    expect(player?.isPlaying()).toBe(false);
    expect(context.bufferSources).toHaveLength(0);
  });

  it('starts the looping stem after a gesture on the next bar boundary', async () => {
    const { scene, context, provider } = await bootMenuWithRecordingAudio();
    const player = scene.getMusicPlayer()!;

    // A mid-bar gesture (clock is past the 150 ms boot settle).
    scene.input.keyboard!.emit('keydown', {
      key: 'Shift',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);
    expect(player.hasUserGesture()).toBe(true);
    expect(player.state).toBe('SILENT'); // queued for the bar boundary
    expect(player.pendingTransitionAtMs).toBe(3000);

    await advanceGame(booted!.game, 3200);
    await flush();

    expect(player.state).toBe('MENU_ATTRACT');
    expect(player.isPlaying()).toBe(true);
    expect(context.bufferSources).toHaveLength(1);
    expect(context.bufferSources[0].loop).toBe(true);
    // Reuses the shared context owned by the playback provider.
    expect(effects.getAudioContext()).toBe(context as unknown as AudioContext);
    expect(provider.getAudioContext()).toBe(context as unknown as AudioContext);
  });
});
