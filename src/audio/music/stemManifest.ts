/**
 * Typed view of the baked music stems declared in
 * `audio/toneforge/manifest.json` (the single source of truth shared with
 * `scripts/build-audio.mjs`).
 *
 * The first vertical slice (AH-0MVMH34700084SGM) shipped the menu/attract
 * "Star Drift" ambient loop. The wave-combat slice (AH-0MVMH3B84007LT7Q)
 * extends the same manifest-driven pipeline with the Phrygian Dominant combat
 * stems (Motif A "Incoming Wave", Motif B "Survival Pulse" and the combat
 * progression bed). The boss and low-health tension slice
 * (AH-0MVMH3H0D0083NQT) adds the boss progression/extension stems, the
 * ESCALATION tension stem and the four stinger one-shots (wave incoming, boss
 * arrival, boss phase shift, last life). The run-end coda slice
 * (AH-0MVMH3MP20008CZ8) adds the baked victory and defeat stingers.
 *
 * Pure data (no `AudioContext`, no timing), so it is unit-testable in
 * headless environments and can be consumed by the docs guards.
 */

import manifest from '../../../audio/toneforge/manifest.json';
import type {
  MotifId,
  MusicalScaleId,
  ProgressionId,
  StingerId,
} from './contract';

/** Shape of one stem entry as recorded in the build manifest. */
interface RawStemEntry {
  readonly id: string;
  readonly recipe: string;
  readonly seed: number;
  readonly loop: boolean;
  readonly bpm: number;
  readonly bars: number;
  readonly beatsPerBar: number;
  readonly scale: MusicalScaleId;
  readonly motif: MotifId;
  readonly progression: ProgressionId;
}

/** A baked music stem with its resolved runtime asset URL and loop length. */
export interface MusicStemManifestEntry extends RawStemEntry {
  /** URL relative to `public/`, matching the Web Audio asset convention. */
  readonly assetUrl: string;
  /** Loop length in seconds derived from the manifest tempo and bar count. */
  readonly durationSeconds: number;
}

/** Directory the build pipeline bakes stems into (relative to `public/`). */
const STEMS_ASSET_DIR = (
  (manifest as { stemsOutputDirectory?: string }).stemsOutputDirectory ??
  'public/audio/music'
).replace(/^public\//, '');

/** Every baked music stem from the manifest. */
export const MUSIC_STEMS: readonly MusicStemManifestEntry[] = (
  (manifest as { stems?: readonly RawStemEntry[] }).stems ?? []
).map((stem) => ({
  ...stem,
  assetUrl: `${STEMS_ASSET_DIR}/${stem.recipe}.${stem.seed}.wav`,
  durationSeconds: (stem.bars * stem.beatsPerBar * 60) / stem.bpm,
}));

/** Identifier of the menu/attract ambient stem. */
export const MENU_AMBIENT_STEM_ID = 'music/menu/star-drift';

/** Identifier of the Combat Motif A ("Incoming Wave") lead stem. */
export const COMBAT_MOTIF_A_STEM_ID = 'music/combat/motif-a';

/** Identifier of the Combat Motif B ("Survival Pulse") lead stem. */
export const COMBAT_MOTIF_B_STEM_ID = 'music/combat/motif-b';

/** Identifier of the combat progression bed stem (E-F-E-D). */
export const COMBAT_PROGRESSION_STEM_ID = 'music/combat/progression';

/** Identifier of the boss progression stem (E-C-D-F-E, phase 2+). */
export const BOSS_PROGRESSION_STEM_ID = 'music/boss/progression';

/** Identifier of the extended combat boss progression (E-F-G#-F-E-D-C-D). */
export const BOSS_EXTENSION_STEM_ID = 'music/boss/extension';

/** Identifier of the low-health ESCALATION tension stem. */
export const ESCALATION_TENSION_STEM_ID = 'music/escalation/tension';

/** Identifier of each baked §5.3 stinger one-shot. */
export const STINGER_STEM_IDS = {
  'wave-incoming': 'music/stingers/wave-incoming',
  'boss-arrival': 'music/stingers/boss-arrival',
  'boss-phase-shift': 'music/stingers/boss-phase-shift',
  'last-life': 'music/stingers/last-life',
  victory: 'music/stingers/victory',
  defeat: 'music/stingers/defeat',
} as const satisfies Partial<Record<StingerId, string>>;

function findStem(id: string): MusicStemManifestEntry {
  const stem = MUSIC_STEMS.find((entry) => entry.id === id);
  if (stem === undefined) {
    throw new Error(
      `audio/toneforge/manifest.json is missing the music stem "${id}"`,
    );
  }
  return stem;
}

/** The baked "Star Drift" Lydian ambient stem played by the menu/attract state. */
export const MENU_AMBIENT_STEM = findStem(MENU_AMBIENT_STEM_ID);

/** Runtime URL of the menu/attract ambient stem. */
export const MENU_AMBIENT_STEM_URL = MENU_AMBIENT_STEM.assetUrl;

/** The baked Combat Motif A ("Incoming Wave") stem. */
export const COMBAT_MOTIF_A_STEM = findStem(COMBAT_MOTIF_A_STEM_ID);

/** Runtime URL of the Combat Motif A ("Incoming Wave") stem. */
export const COMBAT_MOTIF_A_STEM_URL = COMBAT_MOTIF_A_STEM.assetUrl;

/** The baked Combat Motif B ("Survival Pulse") stem. */
export const COMBAT_MOTIF_B_STEM = findStem(COMBAT_MOTIF_B_STEM_ID);

/** Runtime URL of the Combat Motif B ("Survival Pulse") stem. */
export const COMBAT_MOTIF_B_STEM_URL = COMBAT_MOTIF_B_STEM.assetUrl;

/** The baked combat progression bed stem (E-F-E-D). */
export const COMBAT_PROGRESSION_STEM = findStem(COMBAT_PROGRESSION_STEM_ID);

/** Runtime URL of the combat progression bed stem. */
export const COMBAT_PROGRESSION_STEM_URL = COMBAT_PROGRESSION_STEM.assetUrl;

/** Every combat stem in start order: Motif A introduces combat, then B, then the bed. */
export const COMBAT_STEMS: readonly MusicStemManifestEntry[] = [
  COMBAT_MOTIF_A_STEM,
  COMBAT_MOTIF_B_STEM,
  COMBAT_PROGRESSION_STEM,
];

/** The baked boss progression stem (E-C-D-F-E). */
export const BOSS_PROGRESSION_STEM = findStem(BOSS_PROGRESSION_STEM_ID);

/** Runtime URL of the boss progression stem. */
export const BOSS_PROGRESSION_STEM_URL = BOSS_PROGRESSION_STEM.assetUrl;

/** The baked extended combat boss progression stem. */
export const BOSS_EXTENSION_STEM = findStem(BOSS_EXTENSION_STEM_ID);

/** Runtime URL of the extended combat boss progression stem. */
export const BOSS_EXTENSION_STEM_URL = BOSS_EXTENSION_STEM.assetUrl;

/** The baked low-health tension stem (ESCALATION state). */
export const ESCALATION_TENSION_STEM = findStem(ESCALATION_TENSION_STEM_ID);

/** Runtime URL of the low-health tension stem. */
export const ESCALATION_TENSION_STEM_URL = ESCALATION_TENSION_STEM.assetUrl;

/** Every baked boss stem in start order (documented E-C-D-F-E first). */
export const BOSS_STEMS: readonly MusicStemManifestEntry[] = [
  BOSS_PROGRESSION_STEM,
  BOSS_EXTENSION_STEM,
];

/** The baked stinger one-shots, in contract §5.3 declaration order. */
export const STINGER_STEMS: readonly MusicStemManifestEntry[] =
  Object.values(STINGER_STEM_IDS).map((id) => findStem(id));

/** The baked stinger manifest entry for `id`, or undefined when not baked yet. */
export function stingerStemEntry(
  id: StingerId,
): MusicStemManifestEntry | undefined {
  const stemId = (STINGER_STEM_IDS as Record<string, string>)[id];
  if (stemId === undefined) return undefined;
  return STINGER_STEMS.find((entry) => entry.id === stemId);
}

/** Runtime URL of the baked stinger one-shot, or null when not baked yet. */
export function stingerStemUrl(id: StingerId): string | null {
  return stingerStemEntry(id)?.assetUrl ?? null;
}
