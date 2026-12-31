/**
 * Combat stem manifest + baked-asset guards (AH-0MVMH3B84007LT7Q AC1, AC2).
 *
 * Proves the three combat stems (Combat Motif A "Incoming Wave", Combat Motif B
 * "Survival Pulse" and the combat progression bed) are declared in the shared
 * manifest, baked and checksummed by the deterministic pipeline, are 16-bar
 * 160 BPM loops (24 s) in E Phrygian Dominant, open with their stated motifs
 * and have a silent loop seam.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  COMBAT_MOTIF_A_STEM,
  COMBAT_MOTIF_A_STEM_ID,
  COMBAT_MOTIF_B_STEM,
  COMBAT_MOTIF_B_STEM_ID,
  COMBAT_PROGRESSION_STEM,
  COMBAT_PROGRESSION_STEM_ID,
  COMBAT_STEMS,
  MUSIC_STEMS,
} from './stemManifest';
import { MUSIC_MOTIFS, MUSIC_PROGRESSIONS, MUSICAL_SCALES } from './contract';
import { DEFAULT_BPM, beatPeriodMs } from '../../utils/beat';
import { barPeriodMs } from './musicStateMachine';

const ROOT = process.cwd();
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

// E Phrygian Dominant: E F G# A B C D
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

const freqOfMidi = (midi: number): number =>
  Number((A4 * 2 ** ((midi - 69) / 12)).toFixed(2));

describe('wave-combat stem manifest (AH-0MVMH3B84007LT7Q AC1, AC2)', () => {
  it('declares the three combat stems in the shared manifest', () => {
    expect(MUSIC_STEMS.length).toBeGreaterThanOrEqual(4);
    expect(COMBAT_STEMS.map((stem) => stem.id)).toEqual([
      COMBAT_MOTIF_A_STEM_ID,
      COMBAT_MOTIF_B_STEM_ID,
      COMBAT_PROGRESSION_STEM_ID,
    ]);

    expect(COMBAT_MOTIF_A_STEM.recipe).toBe('aihell-combat-motif-a');
    expect(COMBAT_MOTIF_A_STEM.seed).toBe(32311);
    expect(COMBAT_MOTIF_A_STEM.motif).toBe('incoming-wave');
    expect(COMBAT_MOTIF_A_STEM.assetUrl).toBe(
      'audio/music/aihell-combat-motif-a.32311.wav',
    );

    expect(COMBAT_MOTIF_B_STEM.recipe).toBe('aihell-combat-motif-b');
    expect(COMBAT_MOTIF_B_STEM.seed).toBe(32312);
    expect(COMBAT_MOTIF_B_STEM.motif).toBe('survival-pulse');
    expect(COMBAT_MOTIF_B_STEM.assetUrl).toBe(
      'audio/music/aihell-combat-motif-b.32312.wav',
    );

    expect(COMBAT_PROGRESSION_STEM.recipe).toBe('aihell-combat-progression');
    expect(COMBAT_PROGRESSION_STEM.seed).toBe(32313);
    expect(COMBAT_PROGRESSION_STEM.progression).toBe('combat');
    expect(COMBAT_PROGRESSION_STEM.assetUrl).toBe(
      'audio/music/aihell-combat-progression.32313.wav',
    );
  });

  it('is 16 bars at 160 BPM (24 s), Phrygian Dominant, over the combat progression', () => {
    for (const stem of COMBAT_STEMS) {
      expect(stem.loop).toBe(true);
      expect(stem.bpm).toBe(160);
      expect(stem.bars).toBe(16);
      expect(stem.beatsPerBar).toBe(4);
      expect(stem.durationSeconds).toBe(24);
      expect(stem.scale).toBe('phrygian-dominant');
      expect(stem.progression).toBe('combat');
    }
    // Musical identity exists in the typed contract.
    expect(MUSICAL_SCALES.some((scale) => scale.id === 'phrygian-dominant')).toBe(
      true,
    );
    expect(MUSIC_MOTIFS.some((motif) => motif.id === 'incoming-wave')).toBe(true);
    expect(MUSIC_MOTIFS.some((motif) => motif.id === 'survival-pulse')).toBe(true);
    expect(MUSIC_PROGRESSIONS.some((p) => p.id === 'combat')).toBe(true);
  });

  it('is coherent with the shared default beatBpm / player-fire grid (AC2)', () => {
    for (const stem of COMBAT_STEMS) {
      // 160 BPM combat = 2 × the default 80 BPM beatBpm, so a combat bar is
      // exactly two shared beats and every combat bar boundary lands on the
      // player-fire beat grid.
      expect(stem.bpm).toBe(DEFAULT_BPM * 2);
      const combatBarMs = (stem.beatsPerBar * 60_000) / stem.bpm;
      expect(combatBarMs).toBe(barPeriodMs(stem.bpm));
      expect(combatBarMs).toBe(beatPeriodMs(DEFAULT_BPM) * 2);
    }
  });

  it('is baked into public/ and checksummed by the audio pipeline', () => {
    const checksums = JSON.parse(read('public/audio/sfx/checksums.json')) as {
      assets: Record<string, string>;
    };
    for (const stem of COMBAT_STEMS) {
      const assetPath = `public/${stem.assetUrl}`;
      expect(existsSync(resolve(ROOT, assetPath)), `${assetPath} missing`).toBe(
        true,
      );
      const recorded = checksums.assets[stem.assetUrl];
      expect(recorded, `${stem.assetUrl} not checksummed`).toBeDefined();
      const actual = createHash('sha256')
        .update(readFileSync(resolve(ROOT, assetPath)))
        .digest('hex');
      expect(actual).toBe(recorded);
    }
  });

  it('bakes exactly 24 s at 44.1 kHz mono 16-bit with a silent loop seam', () => {
    for (const stem of COMBAT_STEMS) {
      const wav = readWav(`public/${stem.assetUrl}`);
      expect(wav.channels).toBe(1);
      expect(wav.bitsPerSample).toBe(16);
      expect(wav.sampleRate).toBe(44100);
      expect(wav.frames).toBe(24 * 44100);
      expect(Math.abs(wav.firstSample)).toBeLessThanOrEqual(8);
      expect(Math.abs(wav.lastSample)).toBeLessThanOrEqual(8);
    }
  });

  it('authors only E Phrygian Dominant pitches across all combat recipes', () => {
    for (const recipe of [
      'audio/toneforge/recipes/aihell-combat-motif-a.yaml',
      'audio/toneforge/recipes/aihell-combat-motif-b.yaml',
      'audio/toneforge/recipes/aihell-combat-progression.yaml',
    ]) {
      const text = read(recipe);
      expect(text).toContain('duration: 24');
      const frequencies = [
        ...text.matchAll(/^\s+(?:frequency|value):\s*([0-9]+(?:\.[0-9]+)?)\s*$/gm),
      ]
        .map((match) => Number(match[1]))
        .filter((value) => value >= 40);
      expect(frequencies.length).toBeGreaterThan(10);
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

  it('Motif A opens the combat state with the Incoming Wave contour (AC1)', () => {
    const text = read('audio/toneforge/recipes/aihell-combat-motif-a.yaml');
    expect(text).toContain('Incoming Wave');
    // The lead_osc automation opens with E5 - F5 - G#5 - F5 - E5 - D5.
    const leadBlock = text.slice(
      text.indexOf('lead_osc:'),
      text.indexOf('lead_gain:'),
    );
    const values = [
      ...leadBlock.matchAll(/^\s+value:\s*([0-9]+(?:\.[0-9]+)?)\s*$/gm),
    ].map((match) => Number(match[1]));
    expect(values.slice(0, 6)).toEqual(
      [76, 77, 80, 77, 76, 74].map(freqOfMidi),
    );
  });

  it('Motif B states the Survival Pulse contour', () => {
    const text = read('audio/toneforge/recipes/aihell-combat-motif-b.yaml');
    expect(text).toContain('Survival Pulse');
    const leadBlock = text.slice(
      text.indexOf('lead_osc:'),
      text.indexOf('lead_gain:'),
    );
    const values = [
      ...leadBlock.matchAll(/^\s+value:\s*([0-9]+(?:\.[0-9]+)?)\s*$/gm),
    ].map((match) => Number(match[1]));
    // G#5 - A5 - G#5 - F5 - E5.
    expect(values.slice(0, 5)).toEqual([80, 81, 80, 77, 76].map(freqOfMidi));
  });

  it('the progression stem carries the E-F-E-D combat progression root and chord tones', () => {
    const text = read('audio/toneforge/recipes/aihell-combat-progression.yaml');
    expect(text).toContain('E-F-E-D');
    // Chord roots E2 (40), F2 (41), D2 (38) in the bass automation.
    const bassBlock = text.slice(
      text.indexOf('bass_osc:'),
      text.indexOf('bass_gain:'),
    );
    const bassValues = [
      ...bassBlock.matchAll(/^\s+value:\s*([0-9]+(?:\.[0-9]+)?)\s*$/gm),
    ].map((match) => Number(match[1]));
    for (const midi of [40, 41, 38]) {
      expect(bassValues).toContain(freqOfMidi(midi));
    }
    // Chord-tone arpeggio notes across E, F and D.
    for (const midi of [64, 68, 71, 65, 69, 72, 62]) {
      expect(text).toContain(`value: ${freqOfMidi(midi)}`);
    }
  });
});
