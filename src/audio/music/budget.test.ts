/**
 * Audio budget guards (AH-0MVMH3SSN008NKZ2; parent AH-0MVKXT7O70061FXU AC6).
 *
 * Three things are proven here:
 *
 * 1. **The budget is the chapter's budget.** `src/audio/music/budget.ts` is
 *    diffed against the §6.5 Audio Budget Table it claims to encode, so a
 *    chapter revision that is not mirrored in the module fails loudly;
 * 2. **The shipped music fits.** Every supported platform's measurement
 *    (widest mix state's layer counts, music polyphony and per-family
 *    compressed size) is inside its ceilings, measured from the shipped stem
 *    manifest and the baked WAVs on disk;
 * 3. **The measurements are recorded.** The budget tables in
 *    `docs/dev/music-system.md` match the module's own output, so the recorded
 *    numbers cannot drift from the code.
 *
 * The module under test is pure (no `AudioContext`, no DOM, no filesystem),
 * which the source guards below assert alongside the behavioural checks.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ARPEGGIO_RATE_STEMS,
  MUSIC_STEMS,
  PERCUSSION_DENSITY_STEMS,
  VARIATION_STEMS,
} from './stemManifest';
import {
  AUDIO_BUDGET_SECTION,
  AUDIO_BUDGET_TARGETS,
  COMPRESSED_BITRATE_KBPS,
  ENSEMBLE_STATE_NAMES,
  MUSIC_STEM_FAMILY_LABELS,
  PRIMARY_AUDIO_TARGET_ID,
  SUPPORTED_AUDIO_TARGET_IDS,
  activeLayersForState,
  audioBudgetTarget,
  budgetProblems,
  budgetViolations,
  compressedSizeMb,
  isAmbienceLayer,
  isEnsembleState,
  measureBakedStems,
  measureMusicBudget,
  stemFamily,
  type AudioBudgetTarget,
  type AudioBudgetTargetId,
  type BakedAssetBytes,
  type MusicBudgetMeasurement,
} from './budget';

const ROOT = process.cwd();
const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(ROOT, relativePath), 'utf8');

const CHAPTER = 'docs/AUDIO_DESIGN_CHAPTER.md';
const BUDGET_MODULE = 'src/audio/music/budget.ts';
const MUSIC_DOC = 'docs/dev/music-system.md';
const STEMS_DIR = 'public/audio/music';

/** Split a Markdown document into top-level `## ` sections. */
function splitSections(markdown: string): Map<string, string> {
  const sections = new Map<string, string>();
  let heading = '';
  let lines: string[] = [];
  const flush = (): void => {
    if (heading !== '') sections.set(heading, lines.join('\n'));
  };
  for (const line of markdown.split('\n')) {
    if (line.startsWith('## ')) {
      flush();
      heading = line.slice(3).trim();
      lines = [];
    } else {
      lines.push(line);
    }
  }
  flush();
  return sections;
}

/** Parse Markdown table rows (headers and data) into trimmed cells. */
function tableRows(body: string): string[][] {
  const rows: string[][] = [];
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) continue;
    if (/^\|[\s:|-]+\|$/.test(trimmed)) continue;
    rows.push(
      trimmed
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim()),
    );
  }
  return rows;
}

const stripBold = (cell: string): string => cell.trim().replace(/\*\*/g, '');

/** Measured baked WAV sizes keyed by file name, from the shipped build. */
function measuredBakedBytes(): BakedAssetBytes {
  const dir = path.resolve(ROOT, STEMS_DIR);
  const bytes: Record<string, number> = {};
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith('.wav')) continue;
    bytes[entry] = fs.statSync(path.join(dir, entry)).size;
  }
  return bytes;
}

/** The chapter's §6.5 table rows, with bold markers and code ticks removed. */
function chapterBudgetRows(): string[][] {
  const chapter = read(CHAPTER);
  const start = chapter.indexOf('### 6.5 Audio Budget Table');
  expect(start, 'chapter is missing the §6.5 Audio Budget Table').toBeGreaterThan(0);
  const rest = chapter.slice(start);
  const end = rest.slice(1).search(/\n#{2,3} /);
  const body = end === -1 ? rest : rest.slice(0, end + 1);
  return tableRows(body)
    .map((row) => row.map(stripBold))
    .filter((row) => row[0] !== 'Platform');
}

/** Parses "Up to 8 stems (…)" / "2 (Menu Drone, …)" style cells. */
const leadingNumber = (cell: string): number =>
  Number(/^(\d+)/.exec(cell.trim())?.[1] ?? NaN);

/** Extracts a `### <heading>` subsection of a top-level `## ` section body. */
function subSection(body: string, heading: string): string | undefined {
  const marker = `### ${heading}`;
  const start = body.indexOf(marker);
  if (start === -1) return undefined;
  const rest = body.slice(start + marker.length);
  const end = rest.search(/\n#{2,3} /);
  return end === -1 ? rest : rest.slice(0, end);
}

const measurementOf = (
  targetId: AudioBudgetTargetId,
  bakedBytes: BakedAssetBytes,
): MusicBudgetMeasurement =>
  measureMusicBudget(audioBudgetTarget(targetId), { bakedBytes });

describe('audio budget module purity (AH-0MVMH3SSN008NKZ2 AC4)', () => {
  const source = read(BUDGET_MODULE);

  it('carries no AudioContext, DOM or timing dependency', () => {
    // Prose may name the APIs the module refuses to use; only code counts.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^[ \t]*\/\/.*$/gm, '');
    for (const forbidden of [
      'AudioContext',
      'BaseAudioContext',
      'decodeAudioData',
      'HTMLAudioElement',
      'document.',
      'window.',
      'performance.now',
      'Date.now',
      'node:fs',
      'node:path',
    ]) {
      expect(
        code.includes(forbidden),
        `budget.ts must stay pure — found "${forbidden}"`,
      ).toBe(false);
    }
  });

  it('imports only the pure music contract and stem manifest', () => {
    const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map(
      (match) => match[1],
    );
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(specifier.startsWith('./')).toBe(true);
      expect(['./contract', './stemManifest']).toContain(specifier);
    }
  });

  it('cites the chapter section it encodes', () => {
    expect(AUDIO_BUDGET_SECTION).toEqual({
      section: '6.5',
      sectionTitle: 'Audio Budget Table',
    });
    for (const target of AUDIO_BUDGET_TARGETS) {
      expect(target.section).toBe('6.5');
      expect(target.sectionTitle).toBe('Audio Budget Table');
    }
  });
});

describe('the budget module encodes the chapter §6.5 table', () => {
  const rows = chapterBudgetRows().filter((row) => row.length === 5);

  it('covers every platform row the chapter budgets for', () => {
    expect(SUPPORTED_AUDIO_TARGET_IDS).toEqual([
      'windows-desktop',
      'desktop-browser',
      'low-power-laptop',
    ]);
    expect(PRIMARY_AUDIO_TARGET_ID).toBe('windows-desktop');
    expect(rows).toHaveLength(AUDIO_BUDGET_TARGETS.length);
    expect(AUDIO_BUDGET_TARGETS.map((target) => target.platform)).toEqual(
      rows.map((row) => row[0]),
    );
  });

  it('matches every limit in the chapter table', () => {
    for (const [index, row] of rows.entries()) {
      const target = AUDIO_BUDGET_TARGETS[index];
      expect(target.platform).toBe(row[0]);
      expect(
        target.maxSimultaneousVoices,
        `${target.platform}: voice ceiling`,
      ).toBe(Number(row[1]));
      expect(
        target.maxMusicStems,
        `${target.platform}: music stem ceiling`,
      ).toBe(leadingNumber(/Up to (\d+) stems/.exec(row[2])?.[1] ?? ''));
      expect(
        target.maxAmbienceLayers,
        `${target.platform}: ambience layer ceiling`,
      ).toBe(leadingNumber(row[3]));

      const allowance = /≈\s*(\d+)\s*[–-]\s*(\d+)\s*MB/.exec(row[4]);
      expect(
        allowance,
        `${target.platform}: compressed allowance "${row[4]}"`,
      ).not.toBeNull();
      expect(target.compressedAssetBudget.minMb).toBe(Number(allowance?.[1]));
      expect(target.compressedAssetBudget.maxMb).toBe(Number(allowance?.[2]));
      expect(target.streamsOnDemand).toBe(
        /streamed on demand/i.test(row[4]),
      );
    }
  });

  it('encodes the low-power collapse and ambience suppression', () => {
    const lowPower = audioBudgetTarget('low-power-laptop');
    const row = rows[2];
    expect(lowPower.maxMusicStems).toBe(5);
    expect(row[2]).toContain('BOSS collapses');
    expect(lowPower.collapse).not.toBeNull();
    expect(lowPower.collapse?.stems).toEqual([
      'bass',
      'lead',
      'arp',
      'perc',
      'subLead',
    ]);
    expect(row[2]).toContain(lowPower.collapse?.summary);
    // The chapter names the suppressed ambience layer explicitly.
    expect(row[3]).toContain('Shimmer Arpeggio suppressed');
    expect(lowPower.suppressedAmbienceLayers).toEqual(['shimmer']);
    expect(isAmbienceLayer('shimmer')).toBe(true);
    expect(isAmbienceLayer('brass')).toBe(false);

    const fullEnsemble = audioBudgetTarget(PRIMARY_AUDIO_TARGET_ID);
    expect(fullEnsemble.collapse).toBeNull();
    expect(fullEnsemble.suppressedAmbienceLayers).toEqual([]);
  });

  it('resolves an unknown target loudly', () => {
    expect(() =>
      audioBudgetTarget('handheld' as AudioBudgetTargetId),
    ).toThrow(/unknown audio budget target/);
  });
});

describe('the shipped music stays inside every budget (AC2, AC5)', () => {
  const bakedBytes = measuredBakedBytes();

  it('measures every baked stem and files it in a family', () => {
    const measured = measureBakedStems(bakedBytes);
    expect(measured).toHaveLength(MUSIC_STEMS.length);
    expect(measured.every((row) => row.bakedBytes !== null)).toBe(true);
    const families = new Set(measured.map((row) => row.family));
    expect([...families].sort()).toEqual([
      'ambient',
      'boss',
      'combat',
      'stingers',
    ]);
  });

  it('estimates compressed size at the chapter bitrate', () => {
    expect(COMPRESSED_BITRATE_KBPS).toBe(128);
    // 24 s at 128 kbps is 384 kB = 0.384 MB.
    expect(compressedSizeMb(24)).toBeCloseTo(0.384, 6);
    expect(compressedSizeMb(0)).toBe(0);
  });

  it('rejects a baked stem no family claims', () => {
    expect(() => stemFamily('music/unknown/stem')).toThrow(
      /belongs to no .* mix-state family/,
    );
  });

  for (const targetId of SUPPORTED_AUDIO_TARGET_IDS) {
    it(`keeps ${targetId} within its voice, stem and layer ceilings`, () => {
      const measurement = measurementOf(targetId, bakedBytes);
      const target = audioBudgetTarget(targetId);
      expect(budgetViolations(target, measurement)).toEqual([]);
      expect(budgetProblems(targetId, { bakedBytes })).toEqual([]);

      expect(measurement.musicStemCount).toBeLessThanOrEqual(
        target.maxMusicStems,
      );
      expect(measurement.ambienceLayerCount).toBeLessThanOrEqual(
        target.maxAmbienceLayers,
      );
      expect(measurement.musicVoiceCount).toBeLessThanOrEqual(
        target.maxSimultaneousVoices,
      );
      // Music voices are the layers actually sounding plus one stinger voice
      // (§5.3 forbids stacking).
      expect(measurement.stingerVoices).toBe(1);
      expect(measurement.musicVoiceCount).toBe(
        measurement.musicStemCount + measurement.ambienceLayerCount + 1,
      );
      for (const family of measurement.families) {
        expect(
          family.compressedMb,
          `${family.label} compressed size`,
        ).toBeLessThanOrEqual(target.compressedAssetBudget.maxMb);
      }
    });
  }

  it('widest state is a full-ensemble state on the full platforms', () => {
    for (const targetId of [
      'windows-desktop',
      'desktop-browser',
    ] as const) {
      const measurement = measurementOf(targetId, bakedBytes);
      expect(ENSEMBLE_STATE_NAMES).toContain(measurement.widestState);
      expect(measurement.widestState).toBe('ESCALATION');
      expect(measurement.musicStemCount).toBe(6);
      expect(measurement.ambienceLayers).toEqual(['drone']);
    }
  });

  it('collapses the ensemble to the chapter stem set on low power', () => {
    const lowPower = audioBudgetTarget('low-power-laptop');
    for (const state of ENSEMBLE_STATE_NAMES) {
      const layers = activeLayersForState(state, lowPower);
      expect(layers).toEqual([
        'bass',
        'lead',
        'arp',
        'perc',
        'subLead',
        'drone',
      ]);
      expect(isEnsembleState(state)).toBe(true);
    }
    // The collapse is what keeps the low-power stem ceiling honest.
    const full = audioBudgetTarget('windows-desktop');
    expect(activeLayersForState('BOSS', full)).toHaveLength(7);
    expect(activeLayersForState('BOSS', lowPower)).toHaveLength(6);
    // Shimmer is suppressed everywhere on low power, so no state exceeds one
    // ambience layer.
    expect(
      measurementOf('low-power-laptop', bakedBytes).ambienceLayerCount,
    ).toBe(1);
  });

  it('keeps the four density-variant stems in the combat family inside the §6.5 budget', () => {
    expect(VARIATION_STEMS).toHaveLength(4);
    expect(
      [
        PERCUSSION_DENSITY_STEMS.sparse,
        PERCUSSION_DENSITY_STEMS.dense,
        ARPEGGIO_RATE_STEMS.slow,
        ARPEGGIO_RATE_STEMS.fast,
      ].map((stem) => stem.id),
    ).toEqual(VARIATION_STEMS.map((stem) => stem.id));
    for (const stem of VARIATION_STEMS) {
      expect(stemFamily(stem.id)).toBe('combat');
      // Each variation stem is an 8-bar 160 BPM loop = 12 s of audio.
      expect(stem.durationSeconds).toBe(12);
    }

    for (const targetId of SUPPORTED_AUDIO_TARGET_IDS) {
      const target = audioBudgetTarget(targetId);
      const measurement = measurementOf(targetId, bakedBytes);
      expect(budgetViolations(target, measurement)).toEqual([]);
      expect(measurement.musicStemCount).toBeLessThanOrEqual(
        target.maxMusicStems,
      );
      const combat = measurement.families.find(
        (family) => family.id === 'combat',
      );
      expect(combat, 'missing combat family measurement').toBeDefined();
      // Three original combat stems + escalation tension + 4 variations.
      expect(combat?.stemCount).toBe(8);
      expect(combat?.durationSeconds).toBe(144);
      expect(combat?.compressedMb ?? Infinity).toBeLessThanOrEqual(
        target.compressedAssetBudget.maxMb,
      );
    }
  });

  it('reports every limit a measurement breaks', () => {
    const target: AudioBudgetTarget = {
      ...audioBudgetTarget('windows-desktop'),
      maxMusicStems: 1,
      maxAmbienceLayers: 0,
      maxSimultaneousVoices: 2,
      compressedAssetBudget: { minMb: 0, maxMb: 0.01 },
    };
    const measured = measureMusicBudget(target);
    const problems = budgetViolations(target, measured);
    expect(problems.slice(0, 3)).toEqual([
      expect.stringContaining('music stems'),
      expect.stringContaining('ambience layers'),
      expect.stringContaining('simultaneous music voices'),
    ]);
    expect(problems).toHaveLength(3 + measured.families.length);
    for (const problem of problems.slice(3)) {
      expect(problem).toContain('MB compressed');
    }
  });
});

describe('the recorded measurements in docs/dev/music-system.md (AC3)', () => {
  const musicDoc = read(MUSIC_DOC);
  const docSections = splitSections(musicDoc);
  const bakedBytes = measuredBakedBytes();

  it('records the budget section and its module/test traceability', () => {
    expect(docSections.has('Audio budget (§6.5)')).toBe(true);
    expect(musicDoc).toContain('src/audio/music/budget.ts');
    expect(musicDoc).toContain('src/audio/music/budget.test.ts');
    expect(musicDoc).toContain('§6.5 Audio Budget Table');
    expect(musicDoc).toContain(`${COMPRESSED_BITRATE_KBPS} kbps`);
  });

  it('the limits table matches the encoded budget', () => {
    const body = subSection(
      docSections.get('Audio budget (§6.5)') ?? '',
      'Budget limits (§6.5)',
    );
    expect(body, 'missing `### Budget limits (§6.5)`').toBeDefined();
    const rows = tableRows(body ?? '');
    expect(rows[0]).toEqual([
      'Target',
      'Platform',
      'Max simultaneous voices',
      'Music stems',
      'Ambience layers',
      'Compressed asset budget (MB)',
      'Streamed on demand',
    ]);

    const expected = AUDIO_BUDGET_TARGETS.map((target) => [
      `\`${target.id}\``,
      target.platform,
      String(target.maxSimultaneousVoices),
      String(target.maxMusicStems),
      String(target.maxAmbienceLayers),
      `${target.compressedAssetBudget.minMb}–${target.compressedAssetBudget.maxMb}`,
      target.streamsOnDemand ? 'yes' : 'no',
    ]);
    expect(rows.slice(1)).toEqual(expected);
  });

  it('the measurements table matches the shipped build on every target', () => {
    const body = subSection(
      docSections.get('Audio budget (§6.5)') ?? '',
      'Measurements — shipped build',
    );
    expect(body, 'missing `### Measurements — shipped build`').toBeDefined();
    const rows = tableRows(body ?? '');
    expect(rows[0]).toEqual([
      'Target',
      'Widest mix state',
      'Music stems',
      'Music stem layers',
      'Ambience layers',
      'Music voices',
      'Largest family',
      'Largest family (MB)',
      'Verdict',
    ]);

    const expected = SUPPORTED_AUDIO_TARGET_IDS.map((targetId) => {
      const measurement = measurementOf(targetId, bakedBytes);
      const problems = budgetViolations(
        audioBudgetTarget(targetId),
        measurement,
      );
      return [
        `\`${targetId}\``,
        measurement.widestState,
        String(measurement.musicStemCount),
        measurement.musicStemLayers.join('; '),
        measurement.ambienceLayers.join('; '),
        String(measurement.musicVoiceCount),
        measurement.largestFamilyId === null
          ? '—'
          : MUSIC_STEM_FAMILY_LABELS[measurement.largestFamilyId],
        measurement.largestFamilyMb.toFixed(2),
        problems.length === 0 ? 'within budget' : problems.join('; '),
      ];
    });
    expect(rows.slice(1)).toEqual(expected);
  });

  it('the baked stem table records the measured build', () => {
    const body = subSection(
      docSections.get('Audio budget (§6.5)') ?? '',
      'Baked stem measurements',
    );
    expect(body, 'missing `### Baked stem measurements`').toBeDefined();
    const rows = tableRows(body ?? '');
    expect(rows[0]).toEqual([
      'Stem',
      'Family',
      'Bars',
      'BPM',
      'Loop',
      'Duration (s)',
      'Baked WAV (bytes)',
      `${COMPRESSED_BITRATE_KBPS} kbps Vorbis (MB)`,
    ]);

    const expected = measureBakedStems(bakedBytes).map((row) => [
      `\`${row.stem.id}\``,
      MUSIC_STEM_FAMILY_LABELS[row.family],
      String(row.stem.bars),
      String(row.stem.bpm),
      row.stem.loop ? 'loop' : 'one-shot',
      String(row.stem.durationSeconds),
      String(row.bakedBytes),
      row.compressedMb.toFixed(3),
    ]);
    expect(rows.slice(1)).toEqual(expected);
  });
});
