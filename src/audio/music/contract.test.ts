/**
 * Contract completeness and internal-consistency tests for the typed music
 * contract (AH-0MVMH2OPY001X6M3).
 *
 * The contract is pure data derived from `docs/AUDIO_DESIGN_CHAPTER.md`
 * sections 2, 4, 5 and 6.3. These tests prove the enumerations are complete,
 * that cross-references between entries resolve, and that a lost chapter
 * reference is reported loudly. The chapter-file guard lives in
 * `src/musicSystemDocs.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import {
  CHAPTER_SECTIONS,
  MUSIC_CONTRACT_ENTRIES,
  MUSIC_MOTIFS,
  MUSIC_PARAMETERS,
  MUSIC_PROGRESSIONS,
  MUSIC_STATES,
  MUSIC_STINGERS,
  MUSIC_TRANSITIONS,
  MUSICAL_SCALES,
  MIXING_RULES,
  STINGER_PRIORITY_ORDER,
  STINGER_SUPPRESSION_WINDOW_MS,
  TEMPO_ZONES,
  outgoingTransitions,
  traceabilityProblems,
  type ChapterSection,
  type MusicContractCategory,
} from './contract';

const STATE_NAMES = [
  'AMBIENT',
  'ENGAGED',
  'ESCALATION',
  'BOSS',
  'RESOLVE',
] as const;

const PARAMETER_IDS = [
  'GameState',
  'WaveProgress',
  'LivesRemaining',
  'EnemyDensity',
  'BossPhase',
  'BeatPhase',
  'MusicDuck',
] as const;

const asSections = (): ChapterSection[] =>
  CHAPTER_SECTIONS.map(({ section, sectionTitle }) => ({
    number: section,
    title: sectionTitle,
  }));

describe('music contract — traceability', () => {
  it('every contract entry carries a chapter section and title', () => {
    for (const entry of MUSIC_CONTRACT_ENTRIES) {
      expect(entry.section, `${entry.category}:${entry.id} section`).not.toBe(
        '',
      );
      expect(
        entry.sectionTitle,
        `${entry.category}:${entry.id} sectionTitle`,
      ).not.toBe('');
    }
  });

  it('every contract entry resolves to the verified chapter sections', () => {
    expect(traceabilityProblems(MUSIC_CONTRACT_ENTRIES, asSections())).toEqual(
      [],
    );
  });

  it('covers the expected number of entries per category', () => {
    const counts = MUSIC_CONTRACT_ENTRIES.reduce<Record<string, number>>(
      (acc, entry) => {
        acc[entry.category] = (acc[entry.category] ?? 0) + 1;
        return acc;
      },
      {},
    );
    const expected: Record<MusicContractCategory, number> = {
      scale: 2,
      motif: 3,
      progression: 4,
      'tempo-zone': 2,
      state: 5,
      'mixing-rule': 7,
      transition: 11,
      stinger: 6,
      parameter: 7,
    };
    expect(counts).toEqual(expected);
  });

  it('keeps category/id pairs unique', () => {
    const keys = MUSIC_CONTRACT_ENTRIES.map(
      (entry) => `${entry.category}:${entry.id}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('fails loudly when an entry loses its chapter reference', () => {
    const [entry] = MUSIC_CONTRACT_ENTRIES;
    const missing = traceabilityProblems(
      [{ ...entry, section: '', sectionTitle: '' }],
      asSections(),
    );
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain(`${entry.category}:${entry.id}`);
    expect(missing[0]).toMatch(/no chapter section/);

    const unknown = traceabilityProblems(
      [{ ...entry, section: '99.9' }],
      asSections(),
    );
    expect(unknown).toHaveLength(1);
    expect(unknown[0]).toMatch(/unknown chapter section §99\.9/);

    const misnamed = traceabilityProblems(
      [{ ...entry, sectionTitle: 'Wrong Title' }],
      asSections(),
    );
    expect(misnamed).toHaveLength(1);
    expect(misnamed[0]).toContain('Wrong Title');
    expect(misnamed[0]).toContain(entry.sectionTitle);
  });
});

describe('music contract — musical identity (§2)', () => {
  it('enumerates both scales with seven pitches and their registered flags', () => {
    expect(MUSICAL_SCALES.map((scale) => scale.id)).toEqual([
      'phrygian-dominant',
      'lydian',
    ]);
    for (const scale of MUSICAL_SCALES) {
      expect(scale.pitches).toHaveLength(7);
      expect(scale.registeredFlag).toMatch(/^music\/state\//);
    }
    expect(
      MUSICAL_SCALES.find((scale) => scale.id === 'phrygian-dominant'),
    ).toMatchObject({
      name: 'Phrygian Dominant',
      keyCentre: 'E',
      registeredFlag: 'music/state/engaged',
    });
    expect(
      MUSICAL_SCALES.find((scale) => scale.id === 'lydian'),
    ).toMatchObject({
      name: 'Lydian',
      keyCentre: 'C',
      registeredFlag: 'music/state/ambient',
    });
  });

  it('enumerates the three motifs and points each at a declared scale', () => {
    const scaleIds = new Set(MUSICAL_SCALES.map((scale) => scale.id));
    expect(MUSIC_MOTIFS.map((motif) => motif.id)).toEqual([
      'incoming-wave',
      'survival-pulse',
      'star-drift',
    ]);
    for (const motif of MUSIC_MOTIFS) {
      expect(scaleIds.has(motif.scale)).toBe(true);
      expect(motif.notes.length).toBeGreaterThanOrEqual(2);
      expect(motif.notes.length).toBeLessThanOrEqual(6);
      expect(motif.usage).not.toBe('');
    }
  });

  it('tempo zones partition every mix state and agree with progression tempos', () => {
    const zoneBpmByState = new Map<string, number>();
    for (const zone of TEMPO_ZONES) {
      for (const state of zone.states) {
        expect(zoneBpmByState.has(state)).toBe(false);
        zoneBpmByState.set(state, zone.bpm);
      }
    }
    expect([...zoneBpmByState.keys()].sort()).toEqual([...STATE_NAMES].sort());
    expect(TEMPO_ZONES.map((zone) => [zone.id, zone.bpm])).toEqual([
      ['ambient', 80],
      ['combat', 160],
    ]);

    for (const progression of MUSIC_PROGRESSIONS) {
      expect(progression.chords.length).toBeGreaterThanOrEqual(4);
      expect(progression.states.length).toBeGreaterThan(0);
      for (const state of progression.states) {
        expect(progression.tempoBpm).toBe(zoneBpmByState.get(state));
      }
    }
  });
});

describe('music contract — mix states and rules (§4)', () => {
  it('enumerates the five states in GameState order 0..4', () => {
    expect(MUSIC_STATES.map((state) => state.name)).toEqual(STATE_NAMES);
    expect(MUSIC_STATES.map((state) => state.gameStateValue)).toEqual([
      0, 1, 2, 3, 4,
    ]);
  });

  it('gives every state a non-empty stem set, triggers and max dwell', () => {
    const parameterIds = new Set<string>(PARAMETER_IDS);
    for (const state of MUSIC_STATES) {
      expect(state.stems.length).toBeGreaterThan(0);
      expect(new Set(state.stems.map((stem) => stem.stem)).size).toBe(
        state.stems.length,
      );
      for (const stem of state.stems) {
        expect(stem.label).not.toBe('');
        if (stem.levelDb !== null) {
          expect(stem.levelDb).toBeLessThanOrEqual(0);
        }
      }
      expect(state.triggerConditions.length).toBeGreaterThan(0);
      expect(state.maxDwell).not.toBe('');
      expect(state.parameters.length).toBeGreaterThan(0);
      for (const parameter of state.parameters) {
        expect(parameterIds.has(parameter)).toBe(true);
      }
    }
  });

  it('declares the seven mixing rules', () => {
    expect(MIXING_RULES).toHaveLength(7);
    expect(new Set(MIXING_RULES.map((rule) => rule.id)).size).toBe(7);
    expect(MIXING_RULES.map((rule) => rule.id)).toContain(
      'no-direct-escalation-ambient',
    );
  });
});

describe('music contract — transitions (§5.2)', () => {
  it('gives every transition a distinct id and resolvable endpoints', () => {
    const nodes = new Set<string>([...STATE_NAMES, 'ANY', 'DUCKED']);
    expect(new Set(MUSIC_TRANSITIONS.map((entry) => entry.id)).size).toBe(
      MUSIC_TRANSITIONS.length,
    );
    for (const transition of MUSIC_TRANSITIONS) {
      expect(nodes.has(transition.from)).toBe(true);
      expect(nodes.has(transition.to)).toBe(true);
      expect(transition.from).not.toBe(transition.to);
      expect(transition.trigger).not.toBe('');
      expect(transition.method).not.toBe('');
      expect(transition.duration).not.toBe('');
    }
  });

  it('forbids a direct ESCALATION → AMBIENT transition (§4 rule 2)', () => {
    expect(
      MUSIC_TRANSITIONS.some(
        (transition) =>
          transition.from === 'ESCALATION' && transition.to === 'AMBIENT',
      ),
    ).toBe(false);
  });

  it('gives every mix state at least one outgoing transition', () => {
    for (const state of STATE_NAMES) {
      expect(outgoingTransitions(state).length).toBeGreaterThan(0);
    }
  });
});

describe('music contract — stingers (§5.3)', () => {
  it('enumerates the six stingers', () => {
    expect(MUSIC_STINGERS.map((stinger) => stinger.name)).toEqual([
      'Wave Incoming',
      'Boss Arrival',
      'Boss Phase Shift',
      'Last Life',
      'Victory',
      'Defeat',
    ]);
  });

  it('assigns unique priorities matching the §5.3 priority order', () => {
    expect(STINGER_PRIORITY_ORDER).toEqual([
      'boss-arrival',
      'defeat',
      'victory',
      'boss-phase-shift',
      'last-life',
      'wave-incoming',
    ]);
    for (const stinger of MUSIC_STINGERS) {
      expect(stinger.priority).toBe(
        STINGER_PRIORITY_ORDER.indexOf(stinger.id) + 1,
      );
    }
    expect(
      new Set(MUSIC_STINGERS.map((stinger) => stinger.priority)).size,
    ).toBe(MUSIC_STINGERS.length);
  });

  it('records the two-second no-stacking suppression window', () => {
    expect(STINGER_SUPPRESSION_WINDOW_MS).toBe(2000);
  });
});

describe('music contract — parameters (§6.3)', () => {
  it('enumerates all seven parameters', () => {
    expect(MUSIC_PARAMETERS.map((parameter) => parameter.id)).toEqual(
      PARAMETER_IDS,
    );
  });

  it('gives every parameter a range, driver and effect', () => {
    for (const parameter of MUSIC_PARAMETERS) {
      expect(parameter.range).not.toBe('');
      expect(parameter.drivenBy).not.toBe('');
      expect(parameter.affects).not.toBe('');
    }
  });
});
