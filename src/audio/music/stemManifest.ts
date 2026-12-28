/**
 * Typed view of the baked music stems declared in
 * `audio/toneforge/manifest.json` (the single source of truth shared with
 * `scripts/build-audio.mjs`).
 *
 * The first vertical slice (AH-0MVMH34700084SGM) ships one stem: the
 * menu/attract "Star Drift" ambient loop. Later slices extend the same
 * manifest-driven pipeline with the combat/boss/resolve stem families.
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

function findMenuAmbientStem(): MusicStemManifestEntry {
  const stem = MUSIC_STEMS.find((entry) => entry.id === MENU_AMBIENT_STEM_ID);
  if (stem === undefined) {
    throw new Error(
      `audio/toneforge/manifest.json is missing the menu ambient stem "${MENU_AMBIENT_STEM_ID}"`,
    );
  }
  return stem;
}

/** The baked "Star Drift" Lydian ambient stem played by the menu/attract state. */
export const MENU_AMBIENT_STEM = findMenuAmbientStem();

/** Runtime URL of the menu/attract ambient stem. */
export const MENU_AMBIENT_STEM_URL = MENU_AMBIENT_STEM.assetUrl;
