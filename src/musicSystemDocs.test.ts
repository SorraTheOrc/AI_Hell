/**
 * Docs guard for the music contract traceability mapping
 * (AH-0MVMH2OPY001X6M3).
 *
 * The contract in `src/audio/music/contract.ts` is only trustworthy if every
 * entry traces to a named section of `docs/AUDIO_DESIGN_CHAPTER.md` and the
 * mapping table in `docs/dev/music-system.md` resolves against both. This
 * guard fails loudly when:
 *
 * - the chapter loses one of the sections the contract cites;
 * - a contract entry loses or misnames its chapter reference;
 * - the traceability mapping table drops a state row or stops matching the
 *   contract's GameState value, parameters, stem set or outgoing transitions;
 * - any contract entry (scale, motif, progression, tempo zone, state, mixing
 *   rule, transition, stinger, parameter) is missing a traceable table row;
 * - a table row cites a chapter section that does not exist or is misnamed;
 * - the musical-identity audit table (AH-0MVMH3ZIE000HPVZ) misses a
 *   delivered stem/stinger or states scale degrees that disagree with the
 *   contract motif;
 * - a shipped chapter section loses its implemented marker (AH-0MVMH3ZIE000HPVZ).
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { MUSIC_STEMS, VARIATION_STEMS } from './audio/music/stemManifest';
import {
  MUSIC_CONTRACT_ENTRIES,
  MUSIC_MOTIFS,
  MUSIC_PARAMETERS,
  MUSIC_PROGRESSIONS,
  MUSIC_STATES,
  MUSIC_STINGERS,
  MUSIC_TRANSITIONS,
  MUSICAL_SCALES,
  MIXING_RULES,
  TEMPO_ZONES,
  outgoingTransitions,
  traceabilityProblems,
  type ChapterSection,
} from './audio/music/contract';

const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');

const CHAPTER = 'docs/AUDIO_DESIGN_CHAPTER.md';
const MUSIC_DOC = 'docs/dev/music-system.md';

/** Heading of the intensity-driven variation section (AH-0MY90LU7O003E7O9). */
const VARIATION_SECTION = 'Intensity-driven variation (AH-0MY90LU7O003E7O9)';

/** Heading of the delivered-stem musical-identity audit table. */
const AUDIT_SECTION = 'Musical identity audit — delivered stems and cues';
const AUDIT_COLUMNS = [
  'Stem / cue',
  'Motif',
  'Scale',
  'Scale degrees',
  'Progression',
  'Usage state',
  'Chapter section',
];

/** Scale-degree labels from chapter §2.1 / Appendix A (key centre → degree). */
const DEGREE_LABELS: Record<string, Record<string, string>> = {
  'phrygian-dominant': {
    E: '1',
    F: '♭2',
    'G♯': '3',
    A: '4',
    B: '5',
    C: '♭6',
    D: '♭7',
  },
  lydian: {
    C: '1',
    D: '2',
    E: '3',
    'F♯': '♯4',
    G: '5',
    A: '6',
    B: '7',
  },
};

/** Sections of the chapter whose shipped implementation is marked. */
const IMPLEMENTED_SECTIONS = [
  '2.1',
  '2.2',
  '2.3',
  '3',
  '4',
  '5.1',
  '5.2',
  '5.3',
  '6.1',
  '6.2',
  '6.3',
  '6.4',
  '6.5',
  '8',
  '9',
];

/** Body of one numbered chapter section (heading to the next heading). */
function chapterSectionBody(markdown: string, number: string): string {
  const heading = new RegExp(
    `^#{2,3}\\s+${number.replace('.', '\\.')}\\.?\\s+.*$`,
    'm',
  );
  const match = heading.exec(markdown);
  if (!match || match.index === undefined) return '';
  const from = match.index + match[0].length;
  const rest = markdown.slice(from);
  const next = /^#{1,3} /m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

/** Parse numbered chapter headings (`## 4. Title`, `### 5.2 Title`). */
function parseChapterSections(markdown: string): ChapterSection[] {
  const sections: ChapterSection[] = [];
  const heading = /^#{2,3}\s+(\d+(?:\.\d+)?)\.?\s+(.+?)\s*$/gm;
  for (const match of markdown.matchAll(heading)) {
    sections.push({ number: match[1], title: match[2] });
  }
  return sections;
}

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

/** Parse every Markdown table row (header and data) into trimmed cells. */
function tableRows(body: string): string[][] {
  const rows: string[][] = [];
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) continue;
    if (/^\|[\s:|-]+\|$/.test(trimmed)) continue;
    const cells = trimmed
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim());
    rows.push(cells);
  }
  return rows;
}

const stripCode = (cell: string): string =>
  cell.trim().replace(/^`/, '').replace(/`$/, '');

const citation = (section: string, sectionTitle: string): string =>
  `§${section} ${sectionTitle}`;

describe('music system documentation guard (AH-0MVMH2OPY001X6M3)', () => {
  const chapter = read(CHAPTER);
  const musicDoc = read(MUSIC_DOC);
  const chapterSections = parseChapterSections(chapter);
  const chapterByNumber = new Map(
    chapterSections.map((section) => [section.number, section.title]),
  );
  const docSections = splitSections(musicDoc);
  const allTableRows = tableRows(musicDoc);

  it('records the chapter dependency and contract source in the music doc', () => {
    expect(musicDoc).toContain('AUDIO_DESIGN_CHAPTER.md');
    expect(musicDoc).toContain('AH-0MVAUUV1U005UM4W');
    expect(musicDoc).toContain('src/audio/music/contract.ts');
    expect(musicDoc).toMatch(/dependency/i);
  });

  it('the chapter carries every section the contract cites', () => {
    for (const entry of MUSIC_CONTRACT_ENTRIES) {
      expect(
        chapterByNumber.get(entry.section),
        `chapter is missing §${entry.section} "${entry.sectionTitle}"`,
      ).toBe(entry.sectionTitle);
    }
    for (const [number, title] of [
      ['2.1', 'Tonal Language'],
      ['2.2', 'Core Motifs'],
      ['2.3', 'Chord Progressions'],
      ['4', 'Dynamic Mixing Rules'],
      ['5.2', 'Transition Matrix'],
      ['5.3', 'Stinger System'],
      ['6.3', 'Parameter Mapping Table'],
    ]) {
      expect(chapterByNumber.get(number)).toBe(title);
    }
  });

  it('every contract entry traces to the named chapter section', () => {
    expect(traceabilityProblems(MUSIC_CONTRACT_ENTRIES, chapterSections)).toEqual(
      [],
    );
  });

  it('fails loudly if a contract entry loses its chapter reference', () => {
    const [first] = MUSIC_CONTRACT_ENTRIES;
    const broken = [
      { ...first, section: '', sectionTitle: '' },
      ...MUSIC_CONTRACT_ENTRIES.slice(1),
    ];
    const problems = traceabilityProblems(broken, chapterSections);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]).toContain(`${first.category}:${first.id}`);
  });

  it('the chapter carries the named entities the contract enumerates', () => {
    for (const scale of MUSICAL_SCALES) {
      expect(chapter).toContain(scale.name);
    }
    for (const motif of MUSIC_MOTIFS) {
      expect(chapter).toContain(motif.name);
    }
    for (const progression of MUSIC_PROGRESSIONS) {
      expect(chapter).toContain(progression.name);
    }
    for (const zone of TEMPO_ZONES) {
      expect(chapter).toContain(zone.name);
    }
    for (const state of MUSIC_STATES) {
      expect(chapter).toContain(state.name);
    }
    for (const stinger of MUSIC_STINGERS) {
      expect(chapter).toContain(stinger.name);
    }
    for (const parameter of MUSIC_PARAMETERS) {
      expect(chapter).toContain(parameter.id);
    }
  });

  it('records the traceability mapping table with the required columns', () => {
    const body = docSections.get('Traceability mapping table');
    expect(body, 'missing `## Traceability mapping table`').toBeDefined();
    const rows = tableRows(body ?? '');
    expect(rows[0]).toEqual([
      'State',
      'GameState',
      'Parameter',
      'Stem set',
      'Transitions',
      'Chapter section',
    ]);
  });

  it('every state row resolves against the contract and the chapter', () => {
    const body = docSections.get('Traceability mapping table') ?? '';
    const rows = tableRows(body).slice(1);

    for (const state of MUSIC_STATES) {
      const row = rows.find((cells) => stripCode(cells[0]) === state.name);
      expect(row, `no mapping-table row for ${state.name}`).toBeDefined();
      if (!row) continue;

      expect(Number(row[1])).toBe(state.gameStateValue);

      expect(row[2].split(',').map((cell) => cell.trim())).toEqual([
        ...state.parameters,
      ]);

      expect(row[3]).toBe(state.stems.map((stem) => stem.label).join('; '));

      expect(row[4]).toBe(
        outgoingTransitions(state.name)
          .map((transition) => `${transition.from} → ${transition.to}`)
          .join('; '),
      );

      const citations = row[5].split(';').map((cell) => cell.trim());
      for (const cite of citations) {
        const match = /^§(\d+(?:\.\d+)?)\s+(.+)$/.exec(cite);
        expect(match, `malformed citation "${cite}" for ${state.name}`).not.toBeNull();
        if (!match) continue;
        expect(
          chapterByNumber.get(match[1]),
          `citation "${cite}" does not resolve in the chapter`,
        ).toBe(match[2]);
      }
      expect(citations).toContain(
        citation(state.section, state.sectionTitle),
      );
    }
  });

  it('every contract entry has a traceable doc table row', () => {
    for (const entry of MUSIC_CONTRACT_ENTRIES) {
      const rows = allTableRows.filter((cells) =>
        cells.some((cell) => stripCode(cell) === entry.id),
      );
      expect(
        rows.length,
        `no docs table row carries the ${entry.category} "${entry.id}"`,
      ).toBeGreaterThan(0);

      const expected = citation(entry.section, entry.sectionTitle);
      expect(
        rows.some((cells) => cells.some((cell) => cell.includes(expected))),
        `no docs table row for ${entry.category}:${entry.id} cites "${expected}"`,
      ).toBe(true);
    }
  });

  it('the transition, stinger, mixing-rule and parameter tables are complete', () => {
    const transitions = tableRows(docSections.get('Transitions') ?? '');
    for (const transition of MUSIC_TRANSITIONS) {
      expect(
        transitions.some((cells) => stripCode(cells[0]) === transition.id),
        `transitions table is missing ${transition.id}`,
      ).toBe(true);
    }

    const stingers = tableRows(docSections.get('Stingers') ?? '');
    for (const stinger of MUSIC_STINGERS) {
      expect(
        stingers.some((cells) => stripCode(cells[0]) === stinger.id),
        `stingers table is missing ${stinger.id}`,
      ).toBe(true);
    }

    const rules = tableRows(docSections.get('Mixing rules') ?? '');
    for (const rule of MIXING_RULES) {
      expect(
        rules.some((cells) => stripCode(cells[0]) === rule.id),
        `mixing rules table is missing ${rule.id}`,
      ).toBe(true);
    }

    const parameters = tableRows(docSections.get('Parameters') ?? '');
    for (const parameter of MUSIC_PARAMETERS) {
      expect(
        parameters.some((cells) => stripCode(cells[0]) === parameter.id),
        `parameters table is missing ${parameter.id}`,
      ).toBe(true);
    }

    expect(musicDoc).toContain('2000 ms');
    expect(musicDoc.replace(/\s+/g, ' ')).toMatch(
      /Boss Arrival > Defeat > Victory > Boss Phase Shift > Last Life > Wave Incoming/,
    );
  });

  it('records the delivered-stem musical-identity audit table', () => {
    const body = docSections.get(AUDIT_SECTION);
    expect(
      body,
      `missing \`## ${AUDIT_SECTION}\` in the music doc`,
    ).toBeDefined();
    const rows = tableRows(body ?? '');
    expect(rows[0]).toEqual(AUDIT_COLUMNS);
  });

  it('the audit table covers every delivered stem and stinger exactly once', () => {
    const rows = tableRows(docSections.get(AUDIT_SECTION) ?? '').slice(1);
    const audited = rows.map((cells) => stripCode(cells[0]));
    const delivered = MUSIC_STEMS.map((stem) => stem.id);

    expect([...audited].sort()).toEqual([...delivered].sort());
  });

  it('every audit row matches the delivered manifest scale, motif and progression', () => {
    const rows = tableRows(docSections.get(AUDIT_SECTION) ?? '').slice(1);

    for (const stem of MUSIC_STEMS) {
      const row = rows.find((cells) => stripCode(cells[0]) === stem.id);
      expect(row, `no audit row for ${stem.id}`).toBeDefined();
      if (!row) continue;

      const motif = MUSIC_MOTIFS.find((entry) => entry.id === stem.motif);
      const scale = MUSICAL_SCALES.find((entry) => entry.id === stem.scale);
      const progression = MUSIC_PROGRESSIONS.find(
        (entry) => entry.id === stem.progression,
      );
      expect(motif, `${stem.id} cites an unknown motif`).toBeDefined();
      expect(scale, `${stem.id} cites an unknown scale`).toBeDefined();
      expect(progression, `${stem.id} cites an unknown progression`).toBeDefined();

      expect(row[1]).toContain(motif?.name ?? '');
      expect(row[2]).toContain(scale?.name ?? '');
      expect(row[4]).toContain(progression?.name ?? '');
      expect(row[3].length, `${stem.id} states no scale degrees`).toBeGreaterThan(0);
      expect(row[5].length, `${stem.id} states no usage`).toBeGreaterThan(0);
      expect(row[6]).toContain('§');
    }
  });

  it('every contract motif appears in the audit table with its chapter scale degrees', () => {
    const rows = tableRows(docSections.get(AUDIT_SECTION) ?? '').slice(1);

    for (const motif of MUSIC_MOTIFS) {
      const exact = rows.filter((cells) => cells[1] === motif.name);
      expect(
        exact.length,
        `audit table has no complete-statement row for ${motif.name}`,
      ).toBeGreaterThan(0);

      const degrees = DEGREE_LABELS[motif.scale];
      const expected = motif.notes
        .map((note) => {
          const degree = degrees[note];
          expect(degree, `no degree for ${note} in ${motif.scale}`).toBeDefined();
          return degree;
        })
        .join(' – ');
      for (const row of exact) {
        expect(row[3]).toBe(expected);
      }
    }
  });

  it('records the intensity-driven variation section (AH-0MY90LU7O003E7O9)', () => {
    const body = docSections.get(VARIATION_SECTION);
    expect(
      body,
      `missing \`## ${VARIATION_SECTION}\` in the music doc`,
    ).toBeDefined();
    if (!body) return;
    // Live signal → scheduler → player wiring.
    expect(body).toContain('combatMusicDriver.ts');
    expect(body).toContain('variationScheduler.ts');
    expect(body).toContain('musicPlayer.ts');
    expect(body).toContain('musicParameters.ts');
    // Seeded determinism.
    expect(body).toContain('DEFAULT_VARIATION_SEED');
    expect(body).toMatch(/seed/i);
    // The new stems with their manifest ids.
    for (const stem of VARIATION_STEMS) {
      expect(body, `variation section is missing stem ${stem.id}`).toContain(
        stem.id,
      );
    }
    // Traceability to this work item and the chapter sections.
    expect(body).toContain('AH-0MY90LU7O003E7O9');
    expect(body).toContain('§4');
    expect(body).toContain('§6.3');
    expect(body).toContain('AUDIO_DESIGN_CHAPTER.md');
  });

  it('the chapter §6.3 records the shipped variation parameter status (AH-0MY90LU7O003E7O9)', () => {
    const body = chapterSectionBody(chapter, '6.3');
    expect(body, 'chapter is missing section 6.3').not.toBe('');
    expect(body).toContain('AH-0MY90LU7O003E7O9');
    expect(body).toMatch(/variation/i);
    // The status must trace to the implementation doc, not stand alone.
    expect(body).toContain('dev/music-system.md');
    // The three live-mapping parameters are named in the status record.
    for (const id of ['EnemyDensity', 'WaveProgress', 'LivesRemaining']) {
      expect(body).toContain(id);
    }
  });

  it('marks every shipped chapter section as implemented and keeps the out-of-MVP stance', () => {
    for (const number of IMPLEMENTED_SECTIONS) {
      const body = chapterSectionBody(chapter, number);
      expect(body, `chapter is missing section ${number}`).not.toBe('');
      expect(
        body,
        `chapter section ${number} carries no implemented marker`,
      ).toContain('**Status: Implemented**');
      expect(
        body,
        `chapter section ${number} does not link the implementation docs`,
      ).toContain('dev/music-system.md');
    }
    expect(chapter).toMatch(/out of MVP scope/i);
  });
});
