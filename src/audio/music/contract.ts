/**
 * Typed music contract (single source of truth).
 *
 * Derived from `docs/AUDIO_DESIGN_CHAPTER.md`, verified against the chapter
 * produced by AH-0MVAUUV1U005UM4W:
 *
 * - §2.1 Tonal Language — the two scales and registered flags;
 * - §2.2 Core Motifs — the three atomic motif objects;
 * - §2.3 Chord Progressions — progressions and tempo zones;
 * - §4 Dynamic Mixing Rules — the five mix states, stem sets/levels and rules;
 * - §5.2 Transition Matrix — every state transition;
 * - §5.3 Stinger System — the six stingers, priority order and suppression;
 * - §6.3 Parameter Mapping Table — the seven music parameters.
 *
 * This module is pure data (no AudioContext, no timing) so it is fully
 * unit-testable in headless environments, mirroring `src/audio/cueManifest.ts`.
 * Every entry carries its chapter `section` and `sectionTitle`;
 * `src/musicSystemDocs.test.ts` fails loudly if an entry loses or misnames its
 * chapter reference and `docs/dev/music-system.md` records the mapping table.
 */

/** A reference to a named section of `docs/AUDIO_DESIGN_CHAPTER.md`. */
export interface ChapterTrace {
  /** Section number as written in the chapter heading (e.g. `4` or `5.2`). */
  readonly section: string;
  /** Section heading text after the number (e.g. `Dynamic Mixing Rules`). */
  readonly sectionTitle: string;
}

const SECTION_2_1 = { section: '2.1', sectionTitle: 'Tonal Language' } as const;
const SECTION_2_2 = { section: '2.2', sectionTitle: 'Core Motifs' } as const;
const SECTION_2_3 = { section: '2.3', sectionTitle: 'Chord Progressions' } as const;
const SECTION_4 = { section: '4', sectionTitle: 'Dynamic Mixing Rules' } as const;
const SECTION_5_2 = { section: '5.2', sectionTitle: 'Transition Matrix' } as const;
const SECTION_5_3 = { section: '5.3', sectionTitle: 'Stinger System' } as const;
const SECTION_6_3 = { section: '6.3', sectionTitle: 'Parameter Mapping Table' } as const;

/** The exact chapter sections this contract is derived from. */
export const CHAPTER_SECTIONS: readonly ChapterTrace[] = [
  SECTION_2_1,
  SECTION_2_2,
  SECTION_2_3,
  SECTION_4,
  SECTION_5_2,
  SECTION_5_3,
  SECTION_6_3,
];

// ---------------------------------------------------------------------------
// §2 Musical identity
// ---------------------------------------------------------------------------

export type MusicalScaleId = 'phrygian-dominant' | 'lydian';

/** A tonal scale from §2.1. */
export interface MusicalScale extends ChapterTrace {
  readonly id: MusicalScaleId;
  readonly name: string;
  readonly keyCentre: string;
  readonly pitches: readonly string[];
  readonly registeredFlag: string;
}

/** Scales from §2.1 Tonal Language. */
export const MUSICAL_SCALES: readonly MusicalScale[] = [
  {
    id: 'phrygian-dominant',
    name: 'Phrygian Dominant',
    keyCentre: 'E',
    pitches: ['E', 'F', 'G♯', 'A', 'B', 'C', 'D'],
    registeredFlag: 'music/state/engaged',
    ...SECTION_2_1,
  },
  {
    id: 'lydian',
    name: 'Lydian',
    keyCentre: 'C',
    pitches: ['C', 'D', 'E', 'F♯', 'G', 'A', 'B'],
    registeredFlag: 'music/state/ambient',
    ...SECTION_2_1,
  },
];

export type MotifId = 'incoming-wave' | 'survival-pulse' | 'star-drift';

/** An atomic motif object from §2.2. */
export interface MusicMotif extends ChapterTrace {
  readonly id: MotifId;
  readonly name: string;
  readonly scale: MusicalScaleId;
  readonly notes: readonly string[];
  readonly usage: string;
}

/** Motifs from §2.2 Core Motifs. */
export const MUSIC_MOTIFS: readonly MusicMotif[] = [
  {
    id: 'incoming-wave',
    name: 'Incoming Wave',
    scale: 'phrygian-dominant',
    notes: ['E', 'F', 'G♯', 'F', 'E', 'D'],
    usage: 'Wave-start stinger; ENGAGED loop statement; ESCALATION fragmentation',
    ...SECTION_2_2,
  },
  {
    id: 'survival-pulse',
    name: 'Survival Pulse',
    scale: 'phrygian-dominant',
    notes: ['G♯', 'A', 'G♯', 'F', 'E'],
    usage: 'Mid-combat loop; ESCALATION crescendo; boss-phase bed',
    ...SECTION_2_2,
  },
  {
    id: 'star-drift',
    name: 'Star Drift',
    scale: 'lydian',
    notes: ['C', 'E', 'F♯', 'E', 'D', 'C'],
    usage: 'Menu and attract mode; upgrade and mineral-choice screens; post-wave lull',
    ...SECTION_2_2,
  },
];

export type MusicStateName =
  | 'AMBIENT'
  | 'ENGAGED'
  | 'ESCALATION'
  | 'BOSS'
  | 'RESOLVE';

export type MusicParameterId =
  | 'GameState'
  | 'WaveProgress'
  | 'LivesRemaining'
  | 'EnemyDensity'
  | 'BossPhase'
  | 'BeatPhase'
  | 'MusicDuck';

export type MusicStemId =
  | 'pad'
  | 'shimmer'
  | 'bass'
  | 'drone'
  | 'lead'
  | 'arp'
  | 'perc'
  | 'subLead'
  | 'brass';

export type ProgressionId =
  | 'combat'
  | 'combat-boss-extension'
  | 'boss'
  | 'ambient';

/** A chord progression from §2.3. */
export interface ChordProgression extends ChapterTrace {
  readonly id: ProgressionId;
  readonly name: string;
  readonly chords: readonly string[];
  readonly states: readonly MusicStateName[];
  readonly tempoBpm: number;
}

/** Progressions from §2.3 Chord Progressions. */
export const MUSIC_PROGRESSIONS: readonly ChordProgression[] = [
  {
    id: 'combat',
    name: 'Combat',
    chords: ['E', 'F', 'E', 'D'],
    states: ['ENGAGED', 'ESCALATION'],
    tempoBpm: 160,
    ...SECTION_2_3,
  },
  {
    id: 'combat-boss-extension',
    name: 'Combat (boss extension)',
    chords: ['E', 'F', 'G♯', 'F', 'E', 'D', 'C', 'D'],
    states: ['BOSS'],
    tempoBpm: 160,
    ...SECTION_2_3,
  },
  {
    id: 'boss',
    name: 'Boss',
    chords: ['E', 'C', 'D', 'F', 'E'],
    states: ['BOSS'],
    tempoBpm: 160,
    ...SECTION_2_3,
  },
  {
    id: 'ambient',
    name: 'Ambient',
    chords: ['C', 'D', 'E', 'F♯'],
    states: ['AMBIENT', 'RESOLVE'],
    tempoBpm: 80,
    ...SECTION_2_3,
  },
];

export type TempoZoneId = 'ambient' | 'combat';

/** A tempo zone from §2.3 "Tempo Zones and the Fire Grid". */
export interface TempoZone extends ChapterTrace {
  readonly id: TempoZoneId;
  readonly name: string;
  readonly bpm: 80 | 160;
  readonly states: readonly MusicStateName[];
}

/** Tempo zones from §2.3. */
export const TEMPO_ZONES: readonly TempoZone[] = [
  {
    id: 'ambient',
    name: 'Ambient',
    bpm: 80,
    states: ['AMBIENT', 'RESOLVE'],
    ...SECTION_2_3,
  },
  {
    id: 'combat',
    name: 'Combat',
    bpm: 160,
    states: ['ENGAGED', 'ESCALATION', 'BOSS'],
    ...SECTION_2_3,
  },
];

// ---------------------------------------------------------------------------
// §4 Dynamic Mixing Rules
// ---------------------------------------------------------------------------

/** One active stem in a mix state, with its level from the §4 state table. */
export interface MusicStemMix {
  readonly stem: MusicStemId;
  /** Chapter label for the stem (e.g. `FM Bass (C)` in AMBIENT). */
  readonly label: string;
  /** Level in dB, or `null` when the table marks the stem silent. */
  readonly levelDb: number | null;
}

/** A named mix state from §4. */
export interface MusicState extends ChapterTrace {
  readonly name: MusicStateName;
  /** `GameState` parameter value from §6.3 (AMBIENT 0 → RESOLVE 4). */
  readonly gameStateValue: number;
  readonly stems: readonly MusicStemMix[];
  readonly triggerConditions: readonly string[];
  readonly maxDwell: string;
  /** The §6.3 parameters that drive or affect this state. */
  readonly parameters: readonly MusicParameterId[];
}

/** The five mix states from §4 Dynamic Mixing Rules. */
export const MUSIC_STATES: readonly MusicState[] = [
  {
    name: 'AMBIENT',
    gameStateValue: 0,
    stems: [
      { stem: 'pad', label: 'Lydian Pad', levelDb: -8 },
      { stem: 'shimmer', label: 'Star Drift shimmer arpeggio', levelDb: -18 },
      { stem: 'bass', label: 'FM Bass (C)', levelDb: -14 },
      { stem: 'drone', label: 'Menu Drone', levelDb: -32 },
    ],
    triggerConditions: [
      'Main menu',
      'attract/demo mode',
      'between-run screens',
      'no active wave',
    ],
    maxDwell: 'Unlimited (loop indefinitely)',
    parameters: ['GameState', 'BeatPhase', 'MusicDuck'],
    ...SECTION_4,
  },
  {
    name: 'ENGAGED',
    gameStateValue: 1,
    stems: [
      { stem: 'bass', label: 'FM Bass (E)', levelDb: -3 },
      { stem: 'lead', label: 'Square Lead', levelDb: -6 },
      { stem: 'arp', label: 'Triangle Arp (16ths)', levelDb: -9 },
      { stem: 'perc', label: 'Noise Percussion', levelDb: -10 },
      { stem: 'drone', label: 'Menu Drone', levelDb: -32 },
    ],
    triggerConditions: ['A wave is active and the player is alive'],
    maxDwell: 'Duration of the wave; no ceiling',
    parameters: ['GameState', 'WaveProgress', 'BeatPhase', 'MusicDuck'],
    ...SECTION_4,
  },
  {
    name: 'ESCALATION',
    gameStateValue: 2,
    stems: [
      { stem: 'bass', label: 'FM Bass (E)', levelDb: -1 },
      { stem: 'lead', label: 'Square Lead', levelDb: -4 },
      { stem: 'arp', label: 'Triangle Arp (16ths)', levelDb: -7 },
      { stem: 'perc', label: 'Noise Percussion', levelDb: -8 },
      { stem: 'subLead', label: 'Distorted Square Sub-Lead', levelDb: -10 },
      { stem: 'brass', label: 'FM Brass (stabs)', levelDb: -9 },
      { stem: 'drone', label: 'Menu Drone', levelDb: -34 },
    ],
    triggerConditions: [
      'Lives ≤ 1',
      "live enemy count ≥ the level's escalationEnemyThreshold",
      "wave elapsed ≥ 75 % with ≥ 25 % of the wave's enemies alive",
      'boss health ≤ 25 %',
    ],
    maxDwell:
      'While the escalation trigger holds; reverts to ENGAGED after a 4-bar hold once the trigger clears (see §5.2)',
    parameters: [
      'GameState',
      'WaveProgress',
      'LivesRemaining',
      'EnemyDensity',
      'BeatPhase',
      'MusicDuck',
    ],
    ...SECTION_4,
  },
  {
    name: 'BOSS',
    gameStateValue: 3,
    stems: [
      { stem: 'bass', label: 'FM Bass (E)', levelDb: 0 },
      { stem: 'lead', label: 'Square Lead', levelDb: -3 },
      { stem: 'arp', label: 'Triangle Arp (16ths)', levelDb: -6 },
      { stem: 'perc', label: 'Noise Percussion', levelDb: -7 },
      { stem: 'subLead', label: 'Distorted Square Sub-Lead', levelDb: -8 },
      { stem: 'brass', label: 'FM Brass (stabs)', levelDb: -4 },
      { stem: 'drone', label: 'Menu Drone', levelDb: -34 },
    ],
    triggerConditions: ['Boss encounter active'],
    maxDwell: 'The boss encounter; no ceiling while a phase is live',
    parameters: ['GameState', 'BossPhase', 'BeatPhase', 'MusicDuck'],
    ...SECTION_4,
  },
  {
    name: 'RESOLVE',
    gameStateValue: 4,
    stems: [
      { stem: 'pad', label: 'Lydian Pad', levelDb: -10 },
      { stem: 'bass', label: 'Bass', levelDb: -16 },
      { stem: 'drone', label: 'Menu Drone', levelDb: -32 },
    ],
    triggerConditions: [
      'Run ended (victory or defeat) and the game-over screen is showing',
    ],
    maxDwell: 'The game-over screen; returns to AMBIENT when the player leaves it',
    parameters: ['GameState', 'BeatPhase', 'MusicDuck'],
    ...SECTION_4,
  },
];

export type MixingRuleId =
  | 'bar-boundary-commits'
  | 'no-direct-escalation-ambient'
  | 'choice-overlay-duck'
  | 'death-duck'
  | 'pause-duck'
  | 'never-mask-telegraph'
  | 'no-new-sfx';

/** A numbered mixing rule from §4 "Mixing Rules". */
export interface MixingRule extends ChapterTrace {
  readonly id: MixingRuleId;
  readonly summary: string;
}

/** The seven mixing rules from §4. */
export const MIXING_RULES: readonly MixingRule[] = [
  {
    id: 'bar-boundary-commits',
    summary:
      'Every stem-level change commits on the next bar boundary of the current tempo zone, except the boss-arrival cut-in (§5.1).',
    ...SECTION_4,
  },
  {
    id: 'no-direct-escalation-ambient',
    summary:
      'No direct ESCALATION → AMBIENT; step down through ENGAGED and hold for at least four bars.',
    ...SECTION_4,
  },
  {
    id: 'choice-overlay-duck',
    summary:
      'Choice overlay ducks the music bus by −12 dB over one bar until gameplay resumes.',
    ...SECTION_4,
  },
  {
    id: 'death-duck',
    summary:
      'Player death ducks to −18 dB over 0.5 s and holds while the death sequence plays; RESOLVE then fades in.',
    ...SECTION_4,
  },
  {
    id: 'pause-duck',
    summary:
      'Pause, blur or loss of focus ducks to −12 dB over one bar; resume restores the previous state over two bars.',
    ...SECTION_4,
  },
  {
    id: 'never-mask-telegraph',
    summary:
      'Music stays at least 6 dB below any in-flight advance cue (≥ 500 ms telegraph).',
    ...SECTION_4,
  },
  {
    id: 'no-new-sfx',
    summary:
      'The mixer adds no sound effects; SFX remain the baked ToneForge assets of GDD §7.3.',
    ...SECTION_4,
  },
];

// ---------------------------------------------------------------------------
// §5.2 Transition Matrix
// ---------------------------------------------------------------------------

export type TransitionNode = MusicStateName | 'ANY' | 'DUCKED';

export type TransitionId =
  | 'ambient-engaged'
  | 'engaged-escalation'
  | 'escalation-boss'
  | 'escalation-engaged'
  | 'boss-escalation'
  | 'boss-resolve'
  | 'any-resolve'
  | 'resolve-ambient'
  | 'any-ducked-choice'
  | 'ducked-any'
  | 'any-ducked-pause';

/** One row of the §5.2 transition matrix. */
export interface MusicTransition extends ChapterTrace {
  readonly id: TransitionId;
  readonly from: TransitionNode;
  readonly to: TransitionNode;
  readonly trigger: string;
  readonly method: string;
  readonly duration: string;
}

/** Every transition in §5.2 Transition Matrix. */
export const MUSIC_TRANSITIONS: readonly MusicTransition[] = [
  {
    id: 'ambient-engaged',
    from: 'AMBIENT',
    to: 'ENGAGED',
    trigger: 'Wave 1 spawns; player gains control of the ship',
    method:
      'Crossfade: bass moves C → E, arp and noise percussion fade in, pad fades out, shimmer arpeggio fades out over two bars',
    duration: '2 bars',
    ...SECTION_5_2,
  },
  {
    id: 'engaged-escalation',
    from: 'ENGAGED',
    to: 'ESCALATION',
    trigger: 'Any ESCALATION trigger in §4 becomes true on a bar boundary',
    method:
      'Crossfade: sub-lead and brass stabs fade in; arp rate may double; bass and lead levels step up',
    duration: '1–2 bars (minimum one full bar)',
    ...SECTION_5_2,
  },
  {
    id: 'escalation-boss',
    from: 'ESCALATION',
    to: 'BOSS',
    trigger: 'Boss encounter starts',
    method:
      'Boss cut-in stinger fires immediately; stems crossfade from the combat progression to the boss progression on the next bar',
    duration: 'Immediate (stinger); 2 bars (stems)',
    ...SECTION_5_2,
  },
  {
    id: 'escalation-engaged',
    from: 'ESCALATION',
    to: 'ENGAGED',
    trigger: 'Escalation trigger clears (life restored, wave thinned)',
    method:
      'Crossfade out sub-lead and brass over two bars; arp rate returns; 4-bar ENGAGED hold before any further downward transition',
    duration: '2 bars + 4-bar hold',
    ...SECTION_5_2,
  },
  {
    id: 'boss-escalation',
    from: 'BOSS',
    to: 'ESCALATION',
    trigger:
      'Boss phase ends but the encounter continues at reduced pressure',
    method: 'Crossfade: boss brass steps back, combat progression returns',
    duration: '2 bars',
    ...SECTION_5_2,
  },
  {
    id: 'boss-resolve',
    from: 'BOSS',
    to: 'RESOLVE',
    trigger: 'Boss destroyed (victory)',
    method:
      'Combat stems fade over two bars; the victory resolution stinger fires on the bar after the boss death frame; ambient bed fades in',
    duration: '2 bars (stems); stinger immediate',
    ...SECTION_5_2,
  },
  {
    id: 'any-resolve',
    from: 'ANY',
    to: 'RESOLVE',
    trigger: 'Player death',
    method:
      'Duck to −18 dB over 0.5 s, then crossfade to ambient bed; the defeat resolution stinger fires on entry',
    duration: '0.5 s (duck); 2 bars (bed)',
    ...SECTION_5_2,
  },
  {
    id: 'resolve-ambient',
    from: 'RESOLVE',
    to: 'AMBIENT',
    trigger:
      'Player leaves the game-over screen (menu, replay, attract)',
    method:
      'Pad and drone continue; combat stems remain silent; no restatement needed',
    duration: '2 bars',
    ...SECTION_5_2,
  },
  {
    id: 'any-ducked-choice',
    from: 'ANY',
    to: 'DUCKED',
    trigger:
      'Choice overlay opens (mineral/upgrade, including 3-2-1 countdown)',
    method: 'Music bus ducks to −12 dB over one bar',
    duration: '1 bar',
    ...SECTION_5_2,
  },
  {
    id: 'ducked-any',
    from: 'DUCKED',
    to: 'ANY',
    trigger: 'Choice overlay closes and gameplay resumes',
    method:
      'Music bus restores over one bar; any state change is queued to the next bar boundary',
    duration: '1 bar',
    ...SECTION_5_2,
  },
  {
    id: 'any-ducked-pause',
    from: 'ANY',
    to: 'DUCKED',
    trigger: 'Pause, blur or loss of focus',
    method: 'Music bus ducks to −12 dB over one bar; state is held',
    duration: '1 bar',
    ...SECTION_5_2,
  },
];

// ---------------------------------------------------------------------------
// §5.3 Stinger System
// ---------------------------------------------------------------------------

export type StingerId =
  | 'wave-incoming'
  | 'boss-arrival'
  | 'boss-phase-shift'
  | 'last-life'
  | 'victory'
  | 'defeat';

/** One stinger from §5.3. */
export interface MusicStinger extends ChapterTrace {
  readonly id: StingerId;
  readonly name: string;
  readonly duration: string;
  readonly trigger: string;
  /** Priority rank from §5.3 (1 = highest). */
  readonly priority: number;
}

/** Every stinger in §5.3 Stinger System. */
export const MUSIC_STINGERS: readonly MusicStinger[] = [
  {
    id: 'wave-incoming',
    name: 'Wave Incoming',
    duration: '1 bar (≈ 1.5 s at 160 BPM)',
    trigger:
      'Wave spawn, once per wave, aligned to the wave-spawn advance cue in GDD §7.3',
    priority: 6,
    ...SECTION_5_3,
  },
  {
    id: 'boss-arrival',
    name: 'Boss Arrival',
    duration: '2 bars (≈ 3 s at 160 BPM)',
    trigger: 'Boss spawn; fires as an immediate cut-in (no bar wait)',
    priority: 1,
    ...SECTION_5_3,
  },
  {
    id: 'boss-phase-shift',
    name: 'Boss Phase Shift',
    duration: '1 bar (≈ 1.5 s)',
    trigger:
      'Boss phase transition, aligned to the shipped rising-tone advance cue',
    priority: 4,
    ...SECTION_5_3,
  },
  {
    id: 'last-life',
    name: 'Last Life',
    duration: '1.5 s',
    trigger: "First frame on which the player's lives drop to 1",
    priority: 5,
    ...SECTION_5_3,
  },
  {
    id: 'victory',
    name: 'Victory',
    duration: '4 bars (≈ 6 s at 80 BPM)',
    trigger: 'Boss destroyed',
    priority: 3,
    ...SECTION_5_3,
  },
  {
    id: 'defeat',
    name: 'Defeat',
    duration: '2 bars (≈ 6 s at 80 BPM)',
    trigger: 'Player death, fires on entry into RESOLVE',
    priority: 2,
    ...SECTION_5_3,
  },
];

/** No stacking: a 2-second suppression window follows any stinger fire. */
export const STINGER_SUPPRESSION_WINDOW_MS = 2000;

/** Priority order from §5.3, highest first. */
export const STINGER_PRIORITY_ORDER: readonly StingerId[] = [
  'boss-arrival',
  'defeat',
  'victory',
  'boss-phase-shift',
  'last-life',
  'wave-incoming',
];

// ---------------------------------------------------------------------------
// §6.3 Parameter Mapping Table
// ---------------------------------------------------------------------------

/** One parameter from §6.3. */
export interface MusicParameter extends ChapterTrace {
  readonly id: MusicParameterId;
  readonly range: string;
  readonly drivenBy: string;
  readonly affects: string;
}

/** Every parameter in §6.3 Parameter Mapping Table. */
/**
 * Every parameter in §6.3 Parameter Mapping Table.
 *
 * Traceability status (AH-0MY90LU7O003E7O9): the `EnemyDensity`,
 * `WaveProgress` and `LivesRemaining` mappings are shipped playback
 * behaviour, not contract data alone — the seeded variation path
 * (`src/audio/music/variationScheduler.ts`, driven by the shared
 * `src/scenes/core/combatMusicDriver.ts`) turns them, with the live
 * action-intensity sample, into bar-boundary arrangement decisions. The
 * chapter §6.3 status note and `docs/dev/music-system.md` record the wiring.
 */
export const MUSIC_PARAMETERS: readonly MusicParameter[] = [
  {
    id: 'GameState',
    range: '0 (AMBIENT) → 4 (RESOLVE), integer',
    drivenBy: 'The game-state machine, updated on every state change',
    affects:
      'Primary stem levels on music/main_adaptive; tempo zone selection (80 or 160 BPM); which stinger family is legal',
    ...SECTION_6_3,
  },
  {
    id: 'WaveProgress',
    range: '0.0 → 1.0, continuous',
    drivenBy: 'Wave logic: elapsed wave time ÷ wave duration',
    affects:
      'ESCALATION trigger evaluation; triangle-arpeggio octave span within ENGAGED (wider as the wave progresses)',
    ...SECTION_6_3,
  },
  {
    id: 'LivesRemaining',
    range: '0 → 3, integer',
    drivenBy: 'Player state',
    affects:
      'Last Life stinger trigger (first frame at 1); ESCALATION trigger; lead/brass level trim',
    ...SECTION_6_3,
  },
  {
    id: 'EnemyDensity',
    range: '0.0 → 1.0, continuous',
    drivenBy:
      "Live enemy count ÷ the level's escalationEnemyThreshold, clamped",
    affects:
      'ESCALATION trigger; noise-percussion density; arpeggio note rate',
    ...SECTION_6_3,
  },
  {
    id: 'BossPhase',
    range: '0 (no boss) → 4',
    drivenBy: 'Boss state machine',
    affects:
      'Boss progression selection (combat extension vs boss chromatic); Boss Phase Shift stinger; brass level',
    ...SECTION_6_3,
  },
  {
    id: 'BeatPhase',
    range:
      '0.0 → 1.0, continuous, from the shared 80 BPM beat clock',
    drivenBy: 'The shared beat clock (src/utils/beat.ts)',
    affects:
      'Transition and stinger quantisation (next bar boundary, next 16th-note tick) — the single clock shared with player fire and explosion accents',
    ...SECTION_6_3,
  },
  {
    id: 'MusicDuck',
    range: '0.0 (full level) → 1.0 (ducked), continuous',
    drivenBy: 'Choice overlay, pause/blur, death sequence',
    affects:
      'Music-bus gain offset (0 dB → −12 dB choice/pause, 0 dB → −18 dB death)',
    ...SECTION_6_3,
  },
];

// ---------------------------------------------------------------------------
// Traceability
// ---------------------------------------------------------------------------

export type MusicContractCategory =
  | 'scale'
  | 'motif'
  | 'progression'
  | 'tempo-zone'
  | 'state'
  | 'mixing-rule'
  | 'transition'
  | 'stinger'
  | 'parameter';

/** One flattened contract entry, for docs/guard traceability. */
export interface TraceableMusicEntry extends ChapterTrace {
  readonly category: MusicContractCategory;
  readonly id: string;
}

/** A parsed section heading of the audio design chapter. */
export interface ChapterSection {
  readonly number: string;
  readonly title: string;
}

/** Every contract entry flattened with its chapter reference. */
export const MUSIC_CONTRACT_ENTRIES: readonly TraceableMusicEntry[] = [
  ...MUSICAL_SCALES.map(
    (entry): TraceableMusicEntry => ({
      category: 'scale',
      id: entry.id,
      section: entry.section,
      sectionTitle: entry.sectionTitle,
    }),
  ),
  ...MUSIC_MOTIFS.map(
    (entry): TraceableMusicEntry => ({
      category: 'motif',
      id: entry.id,
      section: entry.section,
      sectionTitle: entry.sectionTitle,
    }),
  ),
  ...MUSIC_PROGRESSIONS.map(
    (entry): TraceableMusicEntry => ({
      category: 'progression',
      id: entry.id,
      section: entry.section,
      sectionTitle: entry.sectionTitle,
    }),
  ),
  ...TEMPO_ZONES.map(
    (entry): TraceableMusicEntry => ({
      category: 'tempo-zone',
      id: entry.id,
      section: entry.section,
      sectionTitle: entry.sectionTitle,
    }),
  ),
  ...MUSIC_STATES.map(
    (entry): TraceableMusicEntry => ({
      category: 'state',
      id: entry.name,
      section: entry.section,
      sectionTitle: entry.sectionTitle,
    }),
  ),
  ...MIXING_RULES.map(
    (entry): TraceableMusicEntry => ({
      category: 'mixing-rule',
      id: entry.id,
      section: entry.section,
      sectionTitle: entry.sectionTitle,
    }),
  ),
  ...MUSIC_TRANSITIONS.map(
    (entry): TraceableMusicEntry => ({
      category: 'transition',
      id: entry.id,
      section: entry.section,
      sectionTitle: entry.sectionTitle,
    }),
  ),
  ...MUSIC_STINGERS.map(
    (entry): TraceableMusicEntry => ({
      category: 'stinger',
      id: entry.id,
      section: entry.section,
      sectionTitle: entry.sectionTitle,
    }),
  ),
  ...MUSIC_PARAMETERS.map(
    (entry): TraceableMusicEntry => ({
      category: 'parameter',
      id: entry.id,
      section: entry.section,
      sectionTitle: entry.sectionTitle,
    }),
  ),
];

/** Outgoing transitions from a named state (excludes `ANY`/`DUCKED` rows). */
export function outgoingTransitions(
  state: MusicStateName,
): readonly MusicTransition[] {
  return MUSIC_TRANSITIONS.filter((transition) => transition.from === state);
}

/**
 * Returns a list of human-readable problems when a contract entry has lost or
 * misnamed its chapter reference. Empty means every entry resolves to the
 * chapter section it claims.
 */
export function traceabilityProblems(
  entries: readonly TraceableMusicEntry[],
  chapterSections: readonly ChapterSection[],
): string[] {
  const byNumber = new Map(
    chapterSections.map((section) => [section.number, section.title]),
  );
  const problems: string[] = [];
  for (const entry of entries) {
    const label = `${entry.category}:${entry.id}`;
    if (entry.section.trim() === '') {
      problems.push(`${label} has no chapter section reference`);
      continue;
    }
    if (entry.sectionTitle.trim() === '') {
      problems.push(`${label} has no chapter section title`);
      continue;
    }
    const title = byNumber.get(entry.section);
    if (title === undefined) {
      problems.push(
        `${label} references unknown chapter section §${entry.section}`,
      );
      continue;
    }
    if (title !== entry.sectionTitle) {
      problems.push(
        `${label} claims §${entry.section} "${entry.sectionTitle}" but the chapter titles it "${title}"`,
      );
    }
  }
  return problems;
}
