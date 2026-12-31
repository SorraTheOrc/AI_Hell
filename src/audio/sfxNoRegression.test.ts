/**
 * SFX no-regression guard (AH-0MVMH46J6006HFKM; parent AC8, AC9 and AC6).
 *
 * The music system ships alongside the frozen ToneForge baked-SFX catalogue.
 * These tests make that non-regression contract executable:
 *
 * 1. `audio/toneforge/manifest.json` and
 *    `docs/AUDIO_TONEFORGE_CUE_MAPPING.md` stay byte-for-byte unchanged
 *    (SHA-256 pins). An authorised SFX change — or a music-stem addition to
 *    the shared manifest — re-baselines the manifest pin in the same commit,
 *    under its own tracked work item; the cue catalogue itself is guarded by
 *    the no-music-leak assertions below.
 * 2. The Audio Design Chapter §6.4 technical specifications cover **music
 *    assets only** (scope note), so no §6.4 procedural SFX recipe is adopted:
 *    no music stem/stinger recipe leaks into the SFX cue manifest, the SFX
 *    asset URL set or the SFX output directory, and the music contract keeps
 *    the `no-new-sfx` mixing rule.
 * 3. Music and SFX share the one `AudioContext` owned by the SFX playback
 *    provider — starting music after an SFX cue (or vice versa) never
 *    constructs a second context.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  RecordingAudioContext,
  resetRecordingAudioContext,
} from '../test/audioTestDouble';
import { createBeatClock } from '../utils/beat';
import { CUE_MANIFEST, allSfxAssetUrls } from './cueManifest';
import * as effects from './effects';
import { MIXING_RULES } from './music/contract';
import { MusicPlayer, setActiveMusicPlayer } from './music/musicPlayer';
import { MUSIC_STEMS } from './music/stemManifest';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);

function readText(relativePath: string): string {
  return readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

function sha256(relativePath: string): string {
  return createHash('sha256')
    .update(readFileSync(path.join(REPO_ROOT, relativePath)))
    .digest('hex');
}

/**
 * Pinned SHA-256 digests of the shipped SFX catalogue. Any change here is an
 * SFX regression until it is re-baselined deliberately, in the same commit,
 * under its own tracked work item (music-stem additions register in the shared
 * manifest and re-baseline the manifest pin; the cue catalogue stays frozen).
 */
const PINNED_CUE_MANIFEST_SHA256 =
  'a19616db327d4aa9152a674f8824757a85dc7ae211bb473e13445a2a712c8a20';
const PINNED_CUE_MAPPING_SHA256 =
  '006be16be9cf5cfb1cc4ea0801dce4eb3a712ecadb1e034037165642d1e3363e';

/** Body text of a numbered chapter section (`### 6.4 Title` to the next heading). */
function chapterSectionBody(markdown: string, number: string): string {
  const heading = new RegExp(
    `^#{2,3} ${number.replace('.', '\\.')} [^\\n]*\\n([\\s\\S]*?)(?=^#{1,3} )`,
    'm',
  );
  const match = markdown.match(heading);
  if (match === null) {
    throw new Error(`docs/AUDIO_DESIGN_CHAPTER.md is missing §${number}`);
  }
  return match[1] ?? '';
}

const MUSIC_RECIPES = MUSIC_STEMS.map((stem) => stem.recipe);

interface WindowWithAudioContext {
  AudioContext?: unknown;
  webkitAudioContext?: unknown;
}

function installRecordingContext(): void {
  (window as unknown as WindowWithAudioContext).AudioContext =
    RecordingAudioContext as unknown as typeof AudioContext;
  effects._resetAudioContextForTests();
  resetRecordingAudioContext();
}

function removeRecordingContext(): void {
  const win = window as unknown as WindowWithAudioContext;
  delete win.AudioContext;
  delete win.webkitAudioContext;
  setActiveMusicPlayer(null);
  effects._resetAudioContextForTests();
  resetRecordingAudioContext();
}

const fakeBuffer = { duration: 48 } as AudioBuffer;

// ── 1. Pinned cue manifest and catalogue ─────────────────────────────

describe('SFX no-regression — pinned cue manifest and catalogue (parent AC8)', () => {
  it('keeps audio/toneforge/manifest.json byte-for-byte unchanged', () => {
    expect(
      sha256('audio/toneforge/manifest.json'),
      'audio/toneforge/manifest.json changed: re-baseline PINNED_CUE_MANIFEST_SHA256 in the same commit under a tracked work item, verifying the SFX cue catalogue itself is unchanged',
    ).toBe(PINNED_CUE_MANIFEST_SHA256);
  });

  it('keeps docs/AUDIO_TONEFORGE_CUE_MAPPING.md byte-for-byte unchanged', () => {
    expect(
      sha256('docs/AUDIO_TONEFORGE_CUE_MAPPING.md'),
      'docs/AUDIO_TONEFORGE_CUE_MAPPING.md changed: re-baseline PINNED_CUE_MAPPING_SHA256 in the same commit under a tracked SFX work item',
    ).toBe(PINNED_CUE_MAPPING_SHA256);
  });
});

// ── 2. Chapter §6.4 recipes not adopted ─────────────────────────────

describe('SFX no-regression — chapter §6.4 procedural SFX recipes are not adopted (parent AC8)', () => {
  it('limits the §6.4 technical specifications to music assets', () => {
    const body = chapterSectionBody(
      readText('docs/AUDIO_DESIGN_CHAPTER.md'),
      '6.4',
    );
    expect(body).toContain(
      '**Scope note.** These specifications cover **music assets only**.',
    );
    expect(body).toContain('GDD §7.3');
    expect(body).toContain('AUDIO_TONEFORGE_CUE_MAPPING.md');
    // No procedural SFX recipe specification lives in the music chapter, so
    // none can be adopted from it; future adoption needs its own decision.
    expect(body.toLowerCase()).not.toContain('procedural');
  });

  it('wires no music stem or stinger recipe into the SFX cue manifest', () => {
    expect(MUSIC_RECIPES.length).toBeGreaterThan(0);
    const musicRecipes = new Set(MUSIC_RECIPES);
    const leaked = CUE_MANIFEST.filter((entry) =>
      musicRecipes.has(entry.recipe),
    ).map((entry) => `${entry.cue} -> ${entry.recipe}`);
    expect(leaked).toEqual([]);
  });

  it('keeps every SFX asset under audio/sfx and no music recipe in the SFX URL set', () => {
    const urls = allSfxAssetUrls();
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url.startsWith('audio/sfx/'), url).toBe(true);
      for (const recipe of MUSIC_RECIPES) {
        expect(url.includes(`${recipe}.`), url).toBe(false);
      }
    }
  });

  it('keeps every music stem asset under audio/music, out of the SFX directory', () => {
    for (const stem of MUSIC_STEMS) {
      expect(stem.assetUrl.startsWith('audio/music/'), stem.assetUrl).toBe(
        true,
      );
      expect(stem.assetUrl.startsWith('audio/sfx/'), stem.assetUrl).toBe(
        false,
      );
    }
  });

  it('keeps the no-new-sfx mixing rule in the music contract', () => {
    const rule = MIXING_RULES.find((entry) => entry.id === 'no-new-sfx');
    expect(rule).toBeDefined();
    expect(rule?.summary).toContain('adds no sound effects');
    expect(rule?.section).toBe('4');
  });
});

// ── 3. One shared AudioContext across music and SFX ──────────────────

describe('SFX no-regression — one shared AudioContext across music and SFX (parent AC6)', () => {
  afterEach(() => {
    removeRecordingContext();
  });

  it('reuses the single SFX context when music starts after an SFX cue', async () => {
    installRecordingContext();
    effects.playSpawnSound();
    const context = effects.getAudioContext();
    expect(context).not.toBeNull();

    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      loadBuffer: async () => fakeBuffer,
    });
    setActiveMusicPlayer(player);
    player.unlock();
    player.requestState('MENU_ATTRACT');
    await player.update(0);

    expect(player.isPlaying()).toBe(true);
    expect(effects.getAudioContext()).toBe(context);
    expect(RecordingAudioContext.instances).toHaveLength(1);
  });

  it('reuses the single shared context when an SFX cue fires after music starts', async () => {
    installRecordingContext();
    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      loadBuffer: async () => fakeBuffer,
    });
    setActiveMusicPlayer(player);
    player.unlock();
    player.requestState('MENU_ATTRACT');
    await player.update(0);

    expect(player.isPlaying()).toBe(true);
    const context = effects.getAudioContext();
    expect(context).not.toBeNull();
    effects.playSpawnSound();

    expect(effects.getAudioContext()).toBe(context);
    expect(RecordingAudioContext.instances).toHaveLength(1);
  });
});
