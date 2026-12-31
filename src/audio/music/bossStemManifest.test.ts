/**
 * Boss, low-health tension and stinger manifest + baked-asset guards
 * (AH-0MVMH3H0D0083NQT AC1–AC3).
 *
 * Proves the boss progression (E-C-D-F-E) and boss extension stems, the
 * low-health ESCALATION tension stem and the four §5.3 stinger one-shots are
 * declared in the shared manifest, baked and checksummed by the deterministic
 * pipeline, authored purely in E Phrygian Dominant, and that the stingers are
 * one-shot files with a silent 250 ms tail.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  BOSS_EXTENSION_STEM,
  BOSS_EXTENSION_STEM_ID,
  BOSS_PROGRESSION_STEM,
  BOSS_PROGRESSION_STEM_ID,
  BOSS_STEMS,
  ESCALATION_TENSION_STEM,
  ESCALATION_TENSION_STEM_ID,
  STINGER_STEMS,
  stingerStemEntry,
  stingerStemUrl,
} from './stemManifest';
import { MUSIC_STINGERS } from './contract';

const ROOT = process.cwd();
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

// E Phrygian Dominant: E F G# A B C D.
const PHRYGIAN_DOMINANT_PITCH_CLASSES = new Set([0, 2, 4, 5, 8, 9, 11]);
const A4 = 440;

function pitchClassOf(frequency: number): { pitchClass: number; cents: number } {
  const midi = 69 + 12 * Math.log2(frequency / A4);
  const nearest = Math.round(midi);
  return {
    pitchClass: ((nearest % 12) + 12) % 12,
    cents: Math.abs(midi - nearest) * 100,
  };
}

function readWav(relativePath: string): {
  channels: number;
  bitsPerSample: number;
  sampleRate: number;
  frames: number;
  dataSize: number;
  bytes: Buffer;
} {
  const bytes = readFileSync(resolve(ROOT, relativePath));
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.toString('ascii', 8, 12)).toBe('WAVE');
  const channels = bytes.readUInt16LE(22);
  const sampleRate = bytes.readUInt32LE(24);
  const bitsPerSample = bytes.readUInt16LE(34);
  const dataSize = bytes.readUInt32LE(40);
  const frames = dataSize / (channels * (bitsPerSample / 8));
  return { channels, bitsPerSample, sampleRate, frames, dataSize, bytes };
}

function lastSamplesAllSilent(
  wav: { bytes: Buffer; dataSize: number },
  framesToCheck: number,
): boolean {
  const start = 44 + wav.dataSize - framesToCheck * 2;
  for (let i = start; i < 44 + wav.dataSize; i += 2) {
    if (wav.bytes.readInt16LE(i) !== 0) return false;
  }
  return true;
}

describe('boss and low-health stem manifest (AC1, AC2)', () => {
  it('declares the boss progression, extension and tension stems', () => {
    expect(BOSS_STEMS.map((stem) => stem.id)).toEqual([
      BOSS_PROGRESSION_STEM_ID,
      BOSS_EXTENSION_STEM_ID,
    ]);
    expect(BOSS_PROGRESSION_STEM.recipe).toBe('aihell-boss-progression');
    expect(BOSS_PROGRESSION_STEM.seed).toBe(32314);
    expect(BOSS_PROGRESSION_STEM.progression).toBe('boss');
    expect(BOSS_EXTENSION_STEM.recipe).toBe('aihell-boss-extension');
    expect(BOSS_EXTENSION_STEM.seed).toBe(32315);
    expect(BOSS_EXTENSION_STEM.progression).toBe('combat-boss-extension');
    expect(ESCALATION_TENSION_STEM.id).toBe(ESCALATION_TENSION_STEM_ID);
    expect(ESCALATION_TENSION_STEM.recipe).toBe('aihell-escalation-tension');
    expect(ESCALATION_TENSION_STEM.seed).toBe(32316);
    expect(ESCALATION_TENSION_STEM.motif).toBe('survival-pulse');
  });

  it('are 160 BPM E Phrygian Dominant loops of the documented lengths', () => {
    expect(BOSS_PROGRESSION_STEM).toMatchObject({
      loop: true,
      bpm: 160,
      bars: 10,
      beatsPerBar: 4,
      durationSeconds: 15,
      scale: 'phrygian-dominant',
    });
    for (const stem of [BOSS_EXTENSION_STEM, ESCALATION_TENSION_STEM]) {
      expect(stem).toMatchObject({
        loop: true,
        bpm: 160,
        bars: 16,
        beatsPerBar: 4,
        durationSeconds: 24,
        scale: 'phrygian-dominant',
      });
    }
  });

  it('are baked into public/, checksummed and silent at the loop seam', () => {
    const checksums = JSON.parse(read('public/audio/sfx/checksums.json')) as {
      assets: Record<string, string>;
    };
    for (const stem of [BOSS_PROGRESSION_STEM, BOSS_EXTENSION_STEM, ESCALATION_TENSION_STEM]) {
      const assetPath = `public/${stem.assetUrl}`;
      expect(existsSync(resolve(ROOT, assetPath)), `${assetPath} missing`).toBe(true);
      const recorded = checksums.assets[stem.assetUrl];
      expect(recorded, `${stem.assetUrl} not checksummed`).toBeDefined();
      const actual = createHash('sha256')
        .update(readFileSync(resolve(ROOT, assetPath)))
        .digest('hex');
      expect(actual).toBe(recorded);

      const wav = readWav(assetPath);
      expect(wav.channels).toBe(1);
      expect(wav.bitsPerSample).toBe(16);
      expect(wav.sampleRate).toBe(44100);
      expect(wav.frames).toBe(stem.durationSeconds * 44100);
      expect(Math.abs(wav.bytes.readInt16LE(44))).toBeLessThanOrEqual(8);
      expect(
        Math.abs(wav.bytes.readInt16LE(44 + wav.dataSize - 2)),
      ).toBeLessThanOrEqual(8);
    }
  });

  it('authors only E Phrygian Dominant pitches across the new music recipes', () => {
    for (const recipe of [
      'audio/toneforge/recipes/aihell-boss-progression.yaml',
      'audio/toneforge/recipes/aihell-boss-extension.yaml',
      'audio/toneforge/recipes/aihell-escalation-tension.yaml',
      'audio/toneforge/recipes/aihell-stinger-wave-incoming.yaml',
      'audio/toneforge/recipes/aihell-stinger-boss-arrival.yaml',
      'audio/toneforge/recipes/aihell-stinger-boss-phase-shift.yaml',
      'audio/toneforge/recipes/aihell-stinger-last-life.yaml',
      'audio/toneforge/recipes/aihell-stinger-victory.yaml',
      'audio/toneforge/recipes/aihell-stinger-defeat.yaml',
    ]) {
      const text = read(recipe);
      const frequencies = [
        ...text.matchAll(
          /^\s+(?:frequency|value):\s*([0-9]+(?:\.[0-9]+)?)\s*$/gm,
        ),
      ]
        .map((match) => Number(match[1]))
        .filter((value) => value >= 40);
      expect(frequencies.length).toBeGreaterThan(3);
      for (const frequency of frequencies) {
        const { pitchClass, cents } = pitchClassOf(frequency);
        expect(
          PHRYGIAN_DOMINANT_PITCH_CLASSES.has(pitchClass),
          `${recipe}: ${frequency} Hz is not an E Phrygian Dominant degree`,
        ).toBe(true);
        expect(cents).toBeLessThan(5);
      }
    }
  });

  it('boss progression carries the documented E-C-D-F-E chord roots', () => {
    const text = read('audio/toneforge/recipes/aihell-boss-progression.yaml');
    expect(text).toContain('E-C-D-F-E');
    const bassBlock = text.slice(
      text.indexOf('bass_osc:'),
      text.indexOf('bass_gain:'),
    );
    const bassValues = [
      ...bassBlock.matchAll(/^\s+value:\s*([0-9]+(?:\.[0-9]+)?)\s*$/gm),
    ].map((match) => Number(match[1]));
    // E2 (82.41), C2 (65.41), D2 (73.42), F2 (87.31), E2 (82.41).
    for (const root of [82.41, 65.41, 73.42, 87.31]) {
      expect(bassValues).toContain(root);
    }
    // The boss chromatic progression repeats the E root at the end.
    expect(bassValues[bassValues.length - 1]).toBe(82.41);
  });

  it('the boss extension stem carries the extended E-F-G#-F-E-D-C-D roots', () => {
    const text = read('audio/toneforge/recipes/aihell-boss-extension.yaml');
    expect(text).toContain('E-F-G#-F-E-D-C-D');
    for (const root of [82.41, 87.31, 103.83, 73.42, 65.41]) {
      expect(text).toContain(`value: ${root}`);
    }
  });

  it('the tension stem states the Survival Pulse fragment (AC2)', () => {
    const text = read('audio/toneforge/recipes/aihell-escalation-tension.yaml');
    expect(text).toContain('Survival Pulse');
    const subBlock = text.slice(
      text.indexOf('sub_osc:'),
      text.indexOf('sub_gain:'),
    );
    const values = [
      ...subBlock.matchAll(/^\s+value:\s*([0-9]+(?:\.[0-9]+)?)\s*$/gm),
    ].map((match) => Number(match[1]));
    // G#4 - A4 - G#4 - F4 - E4.
    expect(values.slice(0, 5)).toEqual([415.3, 440.0, 415.3, 349.23, 329.63]);
  });
});

describe('stinger one-shot manifest (AC3)', () => {
  it('declares the six baked §5.3 stingers in the manifest', () => {
    expect(STINGER_STEMS.map((stem) => stem.id)).toEqual([
      'music/stingers/wave-incoming',
      'music/stingers/boss-arrival',
      'music/stingers/boss-phase-shift',
      'music/stingers/last-life',
      'music/stingers/victory',
      'music/stingers/defeat',
    ]);
    for (const stem of STINGER_STEMS) {
      expect(stem.loop).toBe(false);
      expect(stem.beatsPerBar).toBe(4);
    }
    // Combat-phase stingers sit at the 160 BPM combat tempo; the run-end
    // resolution stingers (victory/defeat) are 80 BPM ambient-tempo one-shots.
    const combatStingers = [
      'wave-incoming',
      'boss-arrival',
      'boss-phase-shift',
      'last-life',
    ] as const;
    for (const id of combatStingers) {
      expect(stingerStemEntry(id)?.bpm).toBe(160);
    }
    expect(stingerStemEntry('victory')?.bpm).toBe(80);
    expect(stingerStemEntry('defeat')?.bpm).toBe(80);
    expect(stingerStemUrl('boss-arrival')).toBe(
      'audio/music/aihell-stinger-boss-arrival.32318.wav',
    );
    // Run-end coda (AH-0MVMH3MP20008CZ8): victory/defeat are baked too.
    expect(stingerStemUrl('victory')).toBe(
      'audio/music/aihell-stinger-victory.32321.wav',
    );
    expect(stingerStemUrl('defeat')).toBe(
      'audio/music/aihell-stinger-defeat.32322.wav',
    );
  });

  it('matches the §5.3 stinger duration table', () => {
    const durations: Record<string, number> = {
      'wave-incoming': 1.5,
      'boss-arrival': 3,
      'boss-phase-shift': 1.5,
      'last-life': 1.5,
      victory: 12,
      defeat: 6,
    };
    for (const stinger of MUSIC_STINGERS) {
      if (!(stinger.id in durations)) continue;
      const entry = stingerStemEntry(stinger.id);
      expect(entry, `${stinger.id} missing from manifest`).toBeDefined();
      expect(entry!.durationSeconds).toBe(durations[stinger.id]);
    }
  });

  it('bakes each stinger as 44.1 kHz mono 16-bit with a 250 ms silent tail', () => {
    const checksums = JSON.parse(read('public/audio/sfx/checksums.json')) as {
      assets: Record<string, string>;
    };
    for (const stem of STINGER_STEMS) {
      const assetPath = `public/${stem.assetUrl}`;
      expect(existsSync(resolve(ROOT, assetPath)), `${assetPath} missing`).toBe(true);
      const recorded = checksums.assets[stem.assetUrl];
      expect(recorded, `${stem.assetUrl} not checksummed`).toBeDefined();
      const actual = createHash('sha256')
        .update(readFileSync(resolve(ROOT, assetPath)))
        .digest('hex');
      expect(actual).toBe(recorded);

      const wav = readWav(assetPath);
      expect(wav.channels).toBe(1);
      expect(wav.bitsPerSample).toBe(16);
      expect(wav.sampleRate).toBe(44100);
      expect(wav.frames).toBe(stem.durationSeconds * 44100);
      // §6.4: 250 ms of silence appended to every stinger file.
      expect(
        lastSamplesAllSilent(wav, 0.25 * 44100),
        `${stem.id} is missing its 250 ms silent tail`,
      ).toBe(true);
    }
  });
});
