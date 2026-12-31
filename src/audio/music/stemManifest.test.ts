/**
 * Manifest + baked-asset guards for the menu/attract ambient stem
 * (AH-0MVMH34700084SGM AC1).
 *
 * The "Star Drift" stem must be declared in the shared cue/stem manifest,
 * baked and checksummed by the deterministic pipeline, be exactly one
 * 16-bar 80 BPM loop (48 s), carry only C Lydian pitches and start/end
 * silently so the runtime loop seam is click-free.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  MENU_AMBIENT_STEM,
  MENU_AMBIENT_STEM_ID,
  MENU_AMBIENT_STEM_URL,
  MUSIC_STEMS,
} from './stemManifest';
import {
  MUSICAL_SCALES,
  MUSIC_MOTIFS,
  MUSIC_PROGRESSIONS,
} from './contract';

const ROOT = process.cwd();
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

const LYDIAN_PITCH_CLASSES = new Set([0, 2, 4, 6, 7, 9, 11]);
const A4 = 440;

/** Converts a frequency to its pitch class (0 = C) in cents. */
function pitchClassOf(frequency: number): { pitchClass: number; cents: number } {
  const midi = 69 + 12 * Math.log2(frequency / A4);
  const nearest = Math.round(midi);
  return { pitchClass: ((nearest % 12) + 12) % 12, cents: Math.abs(midi - nearest) * 100 };
}

/** Reads the 16-bit mono WAV header + samples for seam assertions. */
function readWav(relativePath: string): {
  channels: number;
  bitsPerSample: number;
  sampleRate: number;
  frames: number;
  firstSample: number;
  lastSample: number;
} {
  const bytes = readFileSync(resolve(ROOT, relativePath));
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.toString('ascii', 8, 12)).toBe('WAVE');
  const channels = bytes.readUInt16LE(22);
  const sampleRate = bytes.readUInt32LE(24);
  const bitsPerSample = bytes.readUInt16LE(34);
  const dataSize = bytes.readUInt32LE(40);
  const frames = dataSize / (channels * (bitsPerSample / 8));
  return {
    channels,
    bitsPerSample,
    sampleRate,
    frames,
    firstSample: bytes.readInt16LE(44),
    lastSample: bytes.readInt16LE(44 + dataSize - 2),
  };
}

describe('menu/attract ambient stem manifest (AH-0MVMH34700084SGM AC1)', () => {
  it('declares the Star Drift menu stem in the shared manifest', () => {
    expect(MUSIC_STEMS.length).toBeGreaterThan(0);
    expect(MENU_AMBIENT_STEM.id).toBe(MENU_AMBIENT_STEM_ID);
    expect(MENU_AMBIENT_STEM.recipe).toBe('aihell-star-drift-ambient');
    expect(MENU_AMBIENT_STEM.seed).toBe(32310);
    expect(MENU_AMBIENT_STEM.loop).toBe(true);
    expect(MENU_AMBIENT_STEM.assetUrl).toBe(
      'audio/music/aihell-star-drift-ambient.32310.wav',
    );
    expect(MENU_AMBIENT_STEM_URL).toBe(MENU_AMBIENT_STEM.assetUrl);
  });

  it('is a 16-bar 80 BPM Lydian loop using the ambient progression and Star Drift motif', () => {
    expect(MENU_AMBIENT_STEM.bpm).toBe(80);
    expect(MENU_AMBIENT_STEM.bars).toBe(16);
    expect(MENU_AMBIENT_STEM.beatsPerBar).toBe(4);
    expect(MENU_AMBIENT_STEM.durationSeconds).toBe(48);
    expect(MENU_AMBIENT_STEM.scale).toBe('lydian');
    expect(MENU_AMBIENT_STEM.motif).toBe('star-drift');
    expect(MENU_AMBIENT_STEM.progression).toBe('ambient');

    // The declared musical identity actually exists in the typed contract.
    expect(MUSICAL_SCALES.some((scale) => scale.id === 'lydian')).toBe(true);
    expect(MUSIC_MOTIFS.some((motif) => motif.id === 'star-drift')).toBe(true);
    expect(
      MUSIC_PROGRESSIONS.some((progression) => progression.id === 'ambient'),
    ).toBe(true);
  });

  it('is baked into public/ and checksummed by the audio pipeline', () => {
    const assetPath = `public/${MENU_AMBIENT_STEM.assetUrl}`;
    expect(existsSync(resolve(ROOT, assetPath))).toBe(true);

    const checksums = JSON.parse(
      read('public/audio/sfx/checksums.json'),
    ) as { assets: Record<string, string> };
    const recorded = checksums.assets[MENU_AMBIENT_STEM.assetUrl];
    expect(recorded).toBeDefined();

    const actual = createHash('sha256')
      .update(readFileSync(resolve(ROOT, assetPath)))
      .digest('hex');
    expect(actual).toBe(recorded);
  });

  it('bakes exactly 48 s at 44.1 kHz with a silent loop seam', () => {
    const wav = readWav(`public/${MENU_AMBIENT_STEM.assetUrl}`);
    expect(wav.channels).toBe(1);
    expect(wav.bitsPerSample).toBe(16);
    expect(wav.sampleRate).toBe(44100);
    expect(wav.frames).toBe(48 * 44100);
    // Both ends sit at silence, so looping the buffer cannot click.
    expect(Math.abs(wav.firstSample)).toBeLessThanOrEqual(8);
    expect(Math.abs(wav.lastSample)).toBeLessThanOrEqual(8);
  });

  it('authors only C Lydian pitches and contains the Star Drift motif', () => {
    const recipe = read(
      'audio/toneforge/recipes/aihell-star-drift-ambient.yaml',
    );
    expect(recipe).toContain('duration: 48');
    expect(recipe).toContain('Star Drift');

    const frequencies = [...recipe.matchAll(/^\s+(?:frequency|value):\s*([0-9]+(?:\.[0-9]+)?)\s*$/gm)]
      .map((match) => Number(match[1]))
      .filter((value) => value >= 40);
    expect(frequencies.length).toBeGreaterThan(10);

    for (const frequency of frequencies) {
      const { pitchClass, cents } = pitchClassOf(frequency);
      expect(
        LYDIAN_PITCH_CLASSES.has(pitchClass),
        `${frequency} Hz is not a C Lydian scale degree`,
      ).toBe(true);
      expect(cents).toBeLessThan(5);
    }

    // Star Drift contour C5 - E5 - F#5 - E5 - D5 - C5 frequencies.
    for (const midi of [72, 76, 78, 76, 74, 72]) {
      const motifFrequency = Number(
        (A4 * 2 ** ((midi - 69) / 12)).toFixed(2),
      );
      expect(frequencies).toContain(motifFrequency);
    }
  });
});
