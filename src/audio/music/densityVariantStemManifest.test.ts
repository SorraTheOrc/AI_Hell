/**
 * Density-variant stem manifest, recipe and baked-asset guards
 * (AH-0MY90LRQC001SUCP; parent AH-0MY8V8FZ7008YN1G).
 *
 * The §6.3 `EnemyDensity` mapping swaps between baked variation material:
 * noise percussion at a sparse (quarter-note) and a dense (16th-note) hit
 * rate, and the combat triangle arpeggio at a slow (8th) and a fast (16th)
 * note rate. Every stem is an 8-bar 160 BPM loop (12 s) in E Phrygian
 * Dominant over the combat progression E–F–E–D, authored through ToneForge
 * recipes, baked and checksummed by the deterministic pipeline, and exported
 * from the typed stem manifest with a stable id and asset URL.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ARP_FAST_STEM,
  ARP_FAST_STEM_ID,
  ARP_FAST_STEM_URL,
  ARP_SLOW_STEM,
  ARP_SLOW_STEM_ID,
  ARP_SLOW_STEM_URL,
  ARPEGGIO_RATE_STEMS,
  PERC_DENSE_STEM,
  PERC_DENSE_STEM_ID,
  PERC_DENSE_STEM_URL,
  PERC_SPARSE_STEM,
  PERC_SPARSE_STEM_ID,
  PERC_SPARSE_STEM_URL,
  PERCUSSION_DENSITY_STEMS,
  VARIATION_STEMS,
} from './stemManifest';
import {
  MUSIC_MOTIFS,
  MUSIC_PROGRESSIONS,
  MUSICAL_SCALES,
} from './contract';

const ROOT = process.cwd();
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

// E Phrygian Dominant: E F G# A B C D.
const PHRYGIAN_DOMINANT_PITCH_CLASSES = new Set([0, 2, 4, 5, 8, 9, 11]);
const A4 = 440;

/** Frequency of a MIDI note rounded to the two decimals recipes author. */
const freqOfMidi = (midi: number): number =>
  Number((A4 * 2 ** ((midi - 69) / 12)).toFixed(2));

/**
 * The combat progression E–F–E–D (two bars / 3 s per chord) as chord-tone
 * arpeggio notes: root, third, fifth, third (midi). This is the same contour
 * the shipped `music/combat/progression` bed uses.
 */
const COMBAT_ARP_PATTERN = [
  ...[64, 68, 71, 68], // E  (E–G#–B–G#)
  ...[65, 69, 72, 69], // F  (F–A–C–A)
  ...[64, 68, 71, 68], // E
  ...[62, 65, 69, 65], // D  (D–F–A–F)
];

/** Expand the 4-note per-chord pattern to `notesPerChord` arpeggio notes. */
function expectedArpNotes(notesPerChord: number): number[] {
  const notes: number[] = [];
  for (const sectionStart of [0, 4, 8, 12]) {
    const chordPattern = COMBAT_ARP_PATTERN.slice(sectionStart, sectionStart + 4);
    for (let i = 0; i < notesPerChord; i += 1) {
      notes.push(chordPattern[i % 4]);
    }
  }
  return notes;
}

function pitchClassOf(frequency: number): { pitchClass: number; cents: number } {
  const midi = 69 + 12 * Math.log2(frequency / A4);
  const nearest = Math.round(midi);
  return {
    pitchClass: ((nearest % 12) + 12) % 12,
    cents: Math.abs(midi - nearest) * 100,
  };
}

interface AutomationEvent {
  readonly kind: string;
  readonly time: number;
  readonly value: number;
}

/** Parses the `set`/`linearRamp` events of one node's automation block. */
function parseAutomation(recipeText: string, from: string, to: string): AutomationEvent[] {
  const start = recipeText.indexOf(from);
  const end = recipeText.indexOf(to, start);
  expect(start, `missing ${from} in recipe`).toBeGreaterThanOrEqual(0);
  expect(end, `missing ${to} after ${from}`).toBeGreaterThan(start);
  const block = recipeText.slice(start, end);
  return [
    ...block.matchAll(
      /-\s+kind:\s*(set|linearRamp)\s*\n\s+time:\s*([0-9.]+)\s*\n\s+value:\s*([0-9.]+)/g,
    ),
  ].map((match) => ({
    kind: match[1],
    time: Number(match[2]),
    value: Number(match[3]),
  }));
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

describe('density-variant stem manifest (AH-0MY90LRQC001SUCP)', () => {
  it('declares the four density-variant stems in the shared manifest', () => {
    expect(VARIATION_STEMS.map((stem) => stem.id)).toEqual([
      PERC_SPARSE_STEM_ID,
      PERC_DENSE_STEM_ID,
      ARP_SLOW_STEM_ID,
      ARP_FAST_STEM_ID,
    ]);
    expect(PERCUSSION_DENSITY_STEMS.sparse).toBe(PERC_SPARSE_STEM);
    expect(PERCUSSION_DENSITY_STEMS.dense).toBe(PERC_DENSE_STEM);
    expect(ARPEGGIO_RATE_STEMS.slow).toBe(ARP_SLOW_STEM);
    expect(ARPEGGIO_RATE_STEMS.fast).toBe(ARP_FAST_STEM);
  });

  it('exports a stable id and asset URL for every variation stem', () => {
    expect(PERC_SPARSE_STEM_ID).toBe('music/combat/perc-sparse');
    expect(PERC_DENSE_STEM_ID).toBe('music/combat/perc-dense');
    expect(ARP_SLOW_STEM_ID).toBe('music/combat/arp-slow');
    expect(ARP_FAST_STEM_ID).toBe('music/combat/arp-fast');

    expect(PERC_SPARSE_STEM).toMatchObject({
      recipe: 'aihell-combat-perc-sparse',
      seed: 32323,
      assetUrl: 'audio/music/aihell-combat-perc-sparse.32323.wav',
    });
    expect(PERC_DENSE_STEM).toMatchObject({
      recipe: 'aihell-combat-perc-dense',
      seed: 32324,
      assetUrl: 'audio/music/aihell-combat-perc-dense.32324.wav',
    });
    expect(ARP_SLOW_STEM).toMatchObject({
      recipe: 'aihell-combat-arp-slow',
      seed: 32325,
      assetUrl: 'audio/music/aihell-combat-arp-slow.32325.wav',
    });
    expect(ARP_FAST_STEM).toMatchObject({
      recipe: 'aihell-combat-arp-fast',
      seed: 32326,
      assetUrl: 'audio/music/aihell-combat-arp-fast.32326.wav',
    });

    expect(PERC_SPARSE_STEM_URL).toBe(PERC_SPARSE_STEM.assetUrl);
    expect(PERC_DENSE_STEM_URL).toBe(PERC_DENSE_STEM.assetUrl);
    expect(ARP_SLOW_STEM_URL).toBe(ARP_SLOW_STEM.assetUrl);
    expect(ARP_FAST_STEM_URL).toBe(ARP_FAST_STEM.assetUrl);
  });

  it('is 8 bars at 160 BPM (12 s) in E Phrygian Dominant over the combat progression', () => {
    for (const stem of VARIATION_STEMS) {
      expect(stem).toMatchObject({
        loop: true,
        bpm: 160,
        bars: 8,
        beatsPerBar: 4,
        durationSeconds: 12,
        scale: 'phrygian-dominant',
        progression: 'combat',
      });
      // No new motif, scale or tempo: every declared identity exists in the
      // documented contract.
      expect(MUSIC_MOTIFS.some((motif) => motif.id === stem.motif)).toBe(true);
      expect(MUSICAL_SCALES.some((scale) => scale.id === stem.scale)).toBe(
        true,
      );
      expect(
        MUSIC_PROGRESSIONS.some(
          (progression) => progression.id === stem.progression,
        ),
      ).toBe(true);
    }
  });

  it('is baked into public/ and checksummed by the audio pipeline', () => {
    const checksums = JSON.parse(read('public/audio/sfx/checksums.json')) as {
      assets: Record<string, string>;
    };
    for (const stem of VARIATION_STEMS) {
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

  it('bakes exactly 12 s at 44.1 kHz mono 16-bit with a silent loop seam', () => {
    for (const stem of VARIATION_STEMS) {
      const wav = readWav(`public/${stem.assetUrl}`);
      expect(wav.channels).toBe(1);
      expect(wav.bitsPerSample).toBe(16);
      expect(wav.sampleRate).toBe(44100);
      expect(wav.frames).toBe(12 * 44100);
      expect(Math.abs(wav.firstSample)).toBeLessThanOrEqual(8);
      expect(Math.abs(wav.lastSample)).toBeLessThanOrEqual(8);
    }
  });

  it('authors every variation recipe as an 8-bar 12 s stem with no new scale or tempo', () => {
    for (const stem of VARIATION_STEMS) {
      const recipe = read(`audio/toneforge/recipes/${stem.recipe}.yaml`);
      expect(recipe).toContain('duration: 12');
      expect(recipe).toContain('phrygian-dominant');
      expect(recipe).toContain('E-F-E-D');
      // No new scale: only E Phrygian Dominant tags/pitches are authored.
      expect(recipe).not.toContain('lydian');
    }
  });
});

describe('density-variant noise percussion recipes (AH-0MY90LRQC001SUCP)', () => {
  const SPARSE_RECIPE = read(
    'audio/toneforge/recipes/aihell-combat-perc-sparse.yaml',
  );
  const DENSE_RECIPE = read(
    'audio/toneforge/recipes/aihell-combat-perc-dense.yaml',
  );

  /** The hit `set` events of the percussion gain envelope. */
  const hitsOf = (recipe: string): AutomationEvent[] =>
    parseAutomation(recipe, 'perc_gain:', 'mix:').filter(
      (event) => event.kind === 'set',
    );

  it('uses a noise source rather than a pitched oscillator', () => {
    for (const recipe of [SPARSE_RECIPE, DENSE_RECIPE]) {
      expect(recipe).toContain('kind: noise');
      expect(recipe).not.toContain('kind: oscillator');
    }
  });

  it('hits the sparse stem on the quarter-note grid and the dense stem on the 16th grid', () => {
    const sparseHits = hitsOf(SPARSE_RECIPE);
    const denseHits = hitsOf(DENSE_RECIPE);

    // 12 s at 160 BPM: quarter = 0.375 s (32 hits), 16th = 0.09375 s (128).
    expect(sparseHits).toHaveLength(32);
    expect(denseHits).toHaveLength(128);
    sparseHits.forEach((hit, index) => {
      expect(hit.time).toBeCloseTo(index * 0.375, 9);
    });
    denseHits.forEach((hit, index) => {
      expect(hit.time).toBeCloseTo(index * 0.09375, 9);
    });
    // Dense is strictly a higher hit rate than sparse.
    expect(denseHits.length).toBeGreaterThan(sparseHits.length * 2);
  });

  it('accentuates the beat within each hit-rate tier', () => {
    const sparseHits = hitsOf(SPARSE_RECIPE);
    const denseHits = hitsOf(DENSE_RECIPE);
    // Sparse hits are quarter notes: every bar downbeat is louder than the
    // remaining beats.
    const isDownbeat = (time: number): boolean =>
      Math.abs((time / 1.5) % 1) < 1e-9;
    const sparseDownbeats = sparseHits.filter((hit) => isDownbeat(hit.time));
    const sparseBeats = sparseHits.filter((hit) => !isDownbeat(hit.time));
    expect(sparseDownbeats).toHaveLength(8);
    expect(sparseBeats).toHaveLength(24);
    for (const hit of sparseHits) expect(hit.value).toBeGreaterThan(0);
    expect(Math.min(...sparseDownbeats.map((hit) => hit.value))).toBeGreaterThan(
      Math.max(...sparseBeats.map((hit) => hit.value)),
    );
    // Dense stems carry beat, 8th and 16th accents within one bar.
    expect(new Set(denseHits.map((hit) => hit.value)).size).toBeGreaterThan(1);
  });
});

describe('density-variant triangle arpeggio recipes (AH-0MY90LRQC001SUCP)', () => {
  const SLOW_RECIPE = read(
    'audio/toneforge/recipes/aihell-combat-arp-slow.yaml',
  );
  const FAST_RECIPE = read(
    'audio/toneforge/recipes/aihell-combat-arp-fast.yaml',
  );

  const notesOf = (recipe: string): AutomationEvent[] =>
    parseAutomation(recipe, 'arp_osc:', 'arp_gain:').filter(
      (event) => event.kind === 'set',
    );

  it('is a triangle arpeggio in each recipe', () => {
    for (const recipe of [SLOW_RECIPE, FAST_RECIPE]) {
      expect(recipe).toContain('type: triangle');
      expect(recipe).toContain('kind: oscillator');
    }
  });

  it('plays the slow stem at 8th notes and the fast stem at 16th notes', () => {
    const slowNotes = notesOf(SLOW_RECIPE);
    const fastNotes = notesOf(FAST_RECIPE);

    // 12 s at 160 BPM: 8th = 0.1875 s (64 notes), 16th = 0.09375 s (128).
    expect(slowNotes).toHaveLength(64);
    expect(fastNotes).toHaveLength(128);
    slowNotes.forEach((note, index) => {
      expect(note.time).toBeCloseTo(index * 0.1875, 9);
    });
    fastNotes.forEach((note, index) => {
      expect(note.time).toBeCloseTo(index * 0.09375, 9);
    });
  });

  it('states the E–F–E–D combat progression chord tones in order', () => {
    for (const [recipe, notesPerChord] of [
      [SLOW_RECIPE, 16],
      [FAST_RECIPE, 32],
    ] as const) {
      const notes = notesOf(recipe);
      const expected = expectedArpNotes(notesPerChord);
      expect(notes).toHaveLength(expected.length);
      notes.forEach((note, index) => {
        expect(note.value).toBeCloseTo(freqOfMidi(expected[index]), 2);
      });
    }
  });

  it('stays within the E Phrygian Dominant scale', () => {
    for (const recipe of [SLOW_RECIPE, FAST_RECIPE]) {
      for (const note of notesOf(recipe)) {
        const { pitchClass, cents } = pitchClassOf(note.value);
        expect(
          PHRYGIAN_DOMINANT_PITCH_CLASSES.has(pitchClass),
          `${note.value} Hz is not an E Phrygian Dominant degree`,
        ).toBe(true);
        expect(cents).toBeLessThan(5);
      }
    }
  });
});
