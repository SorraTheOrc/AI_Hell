/**
 * Typed view of the baked music stems declared in
 * `audio/toneforge/manifest.json` (the single source of truth shared with
 * `scripts/build-audio.mjs`).
 *
 * The first vertical slice (AH-0MVMH34700084SGM) shipped the menu/attract
 * "Star Drift" ambient loop. The wave-combat slice (AH-0MVMH3B84007LT7Q)
 * extends the same manifest-driven pipeline with the Phrygian Dominant combat
 * stems (Motif A "Incoming Wave", Motif B "Survival Pulse" and the combat
 * progression bed). Later slices add the boss/resolve families.
 *
 * Pure data (no `AudioContext`, no timing), so it is unit-testable in
 * headless environments and can be consumed by the docs guards.
 */

import manifest from '../../../audio/toneforge/manifest.json';
import type {
  MotifId,
  MusicalScaleId,
  ProgressionId,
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
