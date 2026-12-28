/**
 * Audio budget contract (AH-0MVMH3SSN008NKZ2; parent AH-0MVKXT7O70061FXU).
 *
 * A typed encoding of Audio Design Chapter §6.5 "Audio Budget Table": the
 * per-platform ceilings on simultaneous voices, music stems, ambience layers
 * and compressed asset size, plus the pure measurement helpers that prove the
 * shipped music stays inside them.
 *
 * Everything here is pure data and pure functions — no `AudioContext`, no
 * timing, no DOM — so the budget is unit-testable headlessly and can be
 * consumed by the docs guard in `src/musicSystemDocs.test.ts`'s sibling
 * `budget.test.ts`. Baked-asset byte sizes are an *input* (the caller measures
 * the shipped build and passes the map in), never a dependency, which keeps
 * this module importable from the pure music contract tests.
 *
 * @module audio/music/budget
 */

import {
  MUSIC_STATES,
  type ChapterTrace,
  type MusicStemId,
  type MusicStateName,
} from './contract';
import { MUSIC_STEMS, type MusicStemManifestEntry } from './stemManifest';

/** The chapter section this budget is derived from. */
export const AUDIO_BUDGET_SECTION: ChapterTrace = {
  section: '6.5',
  sectionTitle: 'Audio Budget Table',
};

/** One of the three platforms the chapter budgets for. */
export type AudioBudgetTargetId =
  | 'windows-desktop'
  | 'desktop-browser'
  | 'low-power-laptop';

/** An inclusive compressed-asset size allowance, in megabytes (10^6 bytes). */
export interface CompressedAssetBudget {
  /** Lower bound of the chapter's `≈ 6–10 MB` allowance, in MB. */
  readonly minMb: number;
  /** Upper bound of the chapter's allowance, in MB — the enforced ceiling. */
  readonly maxMb: number;
}

/** A §6.5 collapse policy: the reduced stem set an ensemble state plays. */
export interface MusicCollapsePolicy {
  /** The §4 layers that survive the collapse, in stem order. */
  readonly stems: readonly MusicStemId[];
  /** The chapter's own wording of the collapse, recorded for traceability. */
  readonly summary: string;
}

/** One platform row of the §6.5 Audio Budget Table. */
export interface AudioBudgetTarget extends ChapterTrace {
  readonly id: AudioBudgetTargetId;
  /** The platform label exactly as written in the chapter table. */
  readonly platform: string;
  /** Max simultaneous audio voices the platform may carry. */
  readonly maxSimultaneousVoices: number;
  /** Max music stems sounding at once ("Up to 8 stems", "Up to 5 stems"). */
  readonly maxMusicStems: number;
  /** Max ambience layers (Menu Drone, Shimmer Arpeggio) sounding at once. */
  readonly maxAmbienceLayers: number;
  /** Compressed asset allowance per mix-state family, in MB. */
  readonly compressedAssetBudget: CompressedAssetBudget;
  /** Whether the chapter requires the assets to be streamed on demand. */
  readonly streamsOnDemand: boolean;
  /** Ambience layers the platform suppresses (§6.5 low-power row). */
  readonly suppressedAmbienceLayers: readonly MusicStemId[];
  /** Ensemble collapse policy, or `null` when the platform plays the full ensemble. */
  readonly collapse: MusicCollapsePolicy | null;
}

const TARGET_6_5 = AUDIO_BUDGET_SECTION;

/** The three supported platforms, in chapter table order. */
export const AUDIO_BUDGET_TARGETS: readonly AudioBudgetTarget[] = [
  {
    id: 'windows-desktop',
    platform: 'Windows desktop (primary target)',
    maxSimultaneousVoices: 32,
    maxMusicStems: 8,
    maxAmbienceLayers: 2,
    compressedAssetBudget: { minMb: 6, maxMb: 10 },
    streamsOnDemand: false,
    suppressedAmbienceLayers: [],
    collapse: null,
    ...TARGET_6_5,
  },
  {
    id: 'desktop-browser',
    platform: 'Desktop browser (Chrome/Edge)',
    maxSimultaneousVoices: 24,
    maxMusicStems: 8,
    maxAmbienceLayers: 2,
    compressedAssetBudget: { minMb: 6, maxMb: 10 },
    streamsOnDemand: true,
    suppressedAmbienceLayers: [],
    collapse: null,
    ...TARGET_6_5,
  },
  {
    id: 'low-power-laptop',
    platform: 'Low-power laptop / integrated GPU',
    maxSimultaneousVoices: 16,
    maxMusicStems: 5,
    maxAmbienceLayers: 1,
    compressedAssetBudget: { minMb: 4, maxMb: 6 },
    // The chapter only marks the desktop-browser row as streamed on demand.
    streamsOnDemand: false,
    suppressedAmbienceLayers: ['shimmer'],
    collapse: {
      stems: ['bass', 'lead', 'arp', 'perc', 'subLead'],
      summary:
        'BOSS collapses to bass, lead, arp, percussion and one intensity stem',
    },
    ...TARGET_6_5,
  },
];

/** The platform the chapter marks as the primary target. */
export const PRIMARY_AUDIO_TARGET_ID: AudioBudgetTargetId = 'windows-desktop';

/** Every supported platform id, in chapter table order. */
export const SUPPORTED_AUDIO_TARGET_IDS: readonly AudioBudgetTargetId[] =
  AUDIO_BUDGET_TARGETS.map((target) => target.id);

/** Resolves a platform row, throwing loudly on an unknown id. */
export function audioBudgetTarget(
  id: AudioBudgetTargetId,
): AudioBudgetTarget {
  const target = AUDIO_BUDGET_TARGETS.find((entry) => entry.id === id);
  if (target === undefined) {
    throw new Error(`unknown audio budget target "${id}"`);
  }
  return target;
}

/**
 * The §6.5 ambience layers — the two named layers the budget table counts
 * separately from the music stems (Menu Drone, Shimmer Arpeggio).
 */
export const AMBIENCE_LAYER_IDS: readonly MusicStemId[] = ['drone', 'shimmer'];

/** True when a §4 layer is one of the chapter's ambience layers. */
export function isAmbienceLayer(stem: MusicStemId): boolean {
  return AMBIENCE_LAYER_IDS.includes(stem);
}

/**
 * The mix states the chapter counts as "all layers" — the states whose stem
 * ceiling is quoted in §6.5 and therefore the states a reduced platform
 * collapses.
 */
export const ENSEMBLE_STATE_NAMES: readonly MusicStateName[] = [
  'ESCALATION',
  'BOSS',
];

/** True when a mix state is one of the chapter's full-ensemble states. */
export function isEnsembleState(state: MusicStateName): boolean {
  return ENSEMBLE_STATE_NAMES.includes(state);
}

/**
 * A music stem's §6.5 mix-state family — the unit the compressed asset budget
 * is quoted against ("≈ 6–10 MB per mix-state family"). Families follow the
 * baked stem ids in `audio/toneforge/manifest.json`.
 */
export type MusicStemFamilyId =
  | 'ambient'
  | 'combat'
  | 'boss'
  | 'stingers';

/** The stem-id prefix that places a baked stem in a family. */
const FAMILY_PREFIXES: readonly (readonly [
  MusicStemFamilyId,
  string,
])[] = [
  ['ambient', 'music/menu/'],
  ['combat', 'music/combat/'],
  ['combat', 'music/escalation/'],
  ['boss', 'music/boss/'],
  ['stingers', 'music/stingers/'],
];

/** Human-readable family labels, for the docs table. */
export const MUSIC_STEM_FAMILY_LABELS: Readonly<
  Record<MusicStemFamilyId, string>
> = {
  ambient: 'Ambient (menu / attract)',
  combat: 'Combat (wave + escalation)',
  boss: 'Boss',
  stingers: 'Stingers',
};

/**
 * The family a baked stem belongs to. An unrecognised stem id fails loudly:
 * a new stem that no family claims would silently escape the asset budget.
 */
export function stemFamily(stemId: string): MusicStemFamilyId {
  for (const [family, prefix] of FAMILY_PREFIXES) {
    if (stemId.startsWith(prefix)) return family;
  }
  throw new Error(
    `baked music stem "${stemId}" belongs to no §6.5 mix-state family; ` +
      'extend FAMILY_PREFIXES in src/audio/music/budget.ts',
  );
}

/** The compressed bitrate the chapter's asset budget is quoted at. */
export const COMPRESSED_BITRATE_KBPS = 128;

/**
 * Music voices a stinger one-shot occupies while it sounds. §5.3 forbids
 * stacking (a 2000 ms suppression window follows any fire), so exactly one
 * stinger voice is live at a time.
 */
export const STINGER_VOICES = 1;

/** Megabytes (10^6 bytes) occupied by a duration at the budget bitrate. */
export function compressedSizeMb(
  durationSeconds: number,
  bitrateKbps: number = COMPRESSED_BITRATE_KBPS,
): number {
  return (durationSeconds * bitrateKbps * 1000) / 8 / 1_000_000;
}

/** The §4 layers a mix state sounds on a platform, after suppression and collapse. */
export function activeLayersForState(
  state: MusicStateName,
  target: AudioBudgetTarget,
): readonly MusicStemId[] {
  const mixState = MUSIC_STATES.find((entry) => entry.name === state);
  if (mixState === undefined) return [];
  const collapseEnsemble =
    target.collapse !== null && isEnsembleState(state);
  return mixState.stems
    .map((layer) => layer.stem)
    .filter((stem) => {
      if (isAmbienceLayer(stem) && target.suppressedAmbienceLayers.includes(stem)) {
        return false;
      }
      if (collapseEnsemble && target.collapse !== null) {
        return (
          isAmbienceLayer(stem) || target.collapse.stems.includes(stem)
        );
      }
      return true;
    });
}

/** One baked stem family's measured asset load. */
export interface StemFamilyMeasurement {
  readonly id: MusicStemFamilyId;
  readonly label: string;
  /** Number of baked stems in the family. */
  readonly stemCount: number;
  /** Total baked duration of the family, in seconds. */
  readonly durationSeconds: number;
  /** Estimated compressed size of the family at 128 kbps, in MB. */
  readonly compressedMb: number;
  /** Baked WAV bytes measured on disk, or `null` when not supplied. */
  readonly bakedBytes: number | null;
}

/** The measured audio load of the shipped music on one platform. */
export interface MusicBudgetMeasurement {
  readonly targetId: AudioBudgetTargetId;
  readonly platform: string;
  /** The mix state that sounds the most layers on this platform. */
  readonly widestState: MusicStateName;
  /** Non-ambience §4 layers sounding in {@link widestState}. */
  readonly musicStemLayers: readonly MusicStemId[];
  readonly musicStemCount: number;
  /** Ambience layers sounding in {@link widestState}. */
  readonly ambienceLayers: readonly MusicStemId[];
  readonly ambienceLayerCount: number;
  /** Simultaneous music voices: {@link musicStemCount} + {@link ambienceLayerCount} + {@link stingerVoices}. */
  readonly musicVoiceCount: number;
  readonly stingerVoices: number;
  readonly families: readonly StemFamilyMeasurement[];
  /** Largest single family's compressed size, in MB. */
  readonly largestFamilyMb: number;
  /** Id of {@link largestFamilyMb}'s family. */
  readonly largestFamilyId: MusicStemFamilyId | null;
}

/**
 * Baked-asset byte sizes keyed by stem id (from `public/audio/music`). Supply
 * them to record the on-disk measurement alongside the pure estimate.
 */
export type BakedAssetBytes = Readonly<Record<string, number>>;

/** Options for {@link measureMusicBudget}. */
export interface MeasureOptions {
  /** Measured baked WAV sizes per stem id (optional; recorded when given). */
  readonly bakedBytes?: BakedAssetBytes;
}

/** Every baked stem family present in the manifest, in family order. */
const FAMILY_ORDER: readonly MusicStemFamilyId[] = [
  'ambient',
  'combat',
  'boss',
  'stingers',
];

/**
 * Measures the shipped music's audio load on one platform: the widest mix
 * state's layer counts, the resulting music polyphony and the compressed size
 * of every baked stem family. Pure — the only measurement input is the
 * optional baked-asset byte map.
 */
export function measureMusicBudget(
  target: AudioBudgetTarget,
  options: MeasureOptions = {},
): MusicBudgetMeasurement {
  let widestState: MusicStateName = MUSIC_STATES[0].name;
  let widestLayers = activeLayersForState(widestState, target);
  for (const state of MUSIC_STATES) {
    const layers = activeLayersForState(state.name, target);
    if (layers.length > widestLayers.length) {
      widestState = state.name;
      widestLayers = layers;
    }
  }

  const ambienceLayers = widestLayers.filter((stem) => isAmbienceLayer(stem));
  const musicStemLayers = widestLayers.filter((stem) => !isAmbienceLayer(stem));

  const bakedBytes = options.bakedBytes;
  const families: StemFamilyMeasurement[] = FAMILY_ORDER.map((id) => {
    const stems = MUSIC_STEMS.filter((stem) => stemFamily(stem.id) === id);
    const durationSeconds = stems.reduce(
      (total, stem) => total + stem.durationSeconds,
      0,
    );
    const bytes =
      bakedBytes === undefined
        ? null
        : stems.reduce(
            (total, stem) =>
              total + (bakedBytes[stem.assetUrl.split('/').pop() ?? ''] ?? 0),
            0,
          );
    return {
      id,
      label: MUSIC_STEM_FAMILY_LABELS[id],
      stemCount: stems.length,
      durationSeconds,
      compressedMb: compressedSizeMb(durationSeconds),
      bakedBytes: bytes,
    };
  }).filter((family) => family.stemCount > 0);

  let largest: StemFamilyMeasurement | null = null;
  for (const family of families) {
    if (largest === null || family.compressedMb > largest.compressedMb) {
      largest = family;
    }
  }

  return {
    targetId: target.id,
    platform: target.platform,
    widestState,
    musicStemLayers,
    musicStemCount: musicStemLayers.length,
    ambienceLayers,
    ambienceLayerCount: ambienceLayers.length,
    stingerVoices: STINGER_VOICES,
    musicVoiceCount:
      musicStemLayers.length + ambienceLayers.length + STINGER_VOICES,
    families,
    largestFamilyMb: largest?.compressedMb ?? 0,
    largestFamilyId: largest?.id ?? null,
  };
}

/**
 * Every §6.5 limit a measurement breaks, as human-readable problems. An empty
 * array means the shipped music is inside the platform's budget. The target is
 * passed explicitly so a caller can evaluate a candidate budget without
 * registering it in {@link AUDIO_BUDGET_TARGETS}.
 */
export function budgetViolations(
  target: AudioBudgetTarget,
  measurement: MusicBudgetMeasurement,
): readonly string[] {
  const problems: string[] = [];
  if (measurement.musicStemCount > target.maxMusicStems) {
    problems.push(
      `${target.platform}: ${measurement.musicStemCount} music stems in ${measurement.widestState} exceeds the ${target.maxMusicStems}-stem budget`,
    );
  }
  if (measurement.ambienceLayerCount > target.maxAmbienceLayers) {
    problems.push(
      `${target.platform}: ${measurement.ambienceLayerCount} ambience layers exceeds the ${target.maxAmbienceLayers}-layer budget`,
    );
  }
  if (measurement.musicVoiceCount > target.maxSimultaneousVoices) {
    problems.push(
      `${target.platform}: ${measurement.musicVoiceCount} simultaneous music voices exceeds the ${target.maxSimultaneousVoices}-voice budget`,
    );
  }
  for (const family of measurement.families) {
    if (family.compressedMb > target.compressedAssetBudget.maxMb) {
      problems.push(
        `${target.platform}: ${family.label} family is ${family.compressedMb.toFixed(2)} MB compressed, over the ${target.compressedAssetBudget.maxMb} MB budget`,
      );
    }
  }
  return problems;
}

/** Convenience wrapper: measures a platform and returns its violations. */
export function budgetProblems(
  targetId: AudioBudgetTargetId,
  options: MeasureOptions = {},
): readonly string[] {
  const target = audioBudgetTarget(targetId);
  return budgetViolations(target, measureMusicBudget(target, options));
}

/** A baked stem's measured asset row (used by the docs table). */
export interface BakedStemMeasurement {
  readonly stem: MusicStemManifestEntry;
  readonly family: MusicStemFamilyId;
  readonly compressedMb: number;
  readonly bakedBytes: number | null;
}

/** Measures every baked stem, optionally recording its on-disk byte size. */
export function measureBakedStems(
  bakedBytes: BakedAssetBytes = {},
): readonly BakedStemMeasurement[] {
  return MUSIC_STEMS.map((stem) => {
    const fileName = stem.assetUrl.split('/').pop() ?? '';
    return {
      stem,
      family: stemFamily(stem.id),
      compressedMb: compressedSizeMb(stem.durationSeconds),
      bakedBytes: fileName in bakedBytes ? bakedBytes[fileName] : null,
    };
  });
}
