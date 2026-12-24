/**
 * Enemy destruction audio mapping (AH-0MXCCKKOS005GRWU, parent
 * AH-0MXBYUK0W004CJVD AC4).
 *
 * The single, centralised, data-driven table that turns an enemy's
 * **weapon identity** (or, when it has no mapped weapon, its **archetype**)
 * into one of the destruction SFX families. Every consumer — `PlayScene` and
 * every gym — reaches it through the shared `playDestructionAudio?()` seam on
 * the enemy entity (`BaseEnemy.playDestructionAudio`), so there is no
 * per-scene cue branch:
 *
 * - **weapon family** (new in AH-0MXCCKKOS005GRWU): `minefield` →
 *   `playMineDestructionSound`, `seeker` → `playSeekerDestructionSound`,
 *   `laser` → `playLaserDestructionSound`. A designer assigning one of the
 *   net-new weapons to any archetype in the CSV gets that weapon's destruction
 *   family for free.
 * - **archetype family** (existing cues): `diver` → `playDiverDestructionSound`,
 *   `boss` → `playBossDestructionSound`. When a Diver carries the legacy
 *   `spread` weapon (the built-in defaults) it keeps its Diver cue; with the
 *   shipped CSV `minefield` weapon the weapon family wins.
 * - **generic fallback**: `playDestructionSound` (the shared descending saw).
 *
 * The family cue names are the manifest cue keys, so the contract suite
 * (`src/audio/effects.contract.test.ts`) and the cue-manifest tests keep the
 * table, the exports and `audio/toneforge/manifest.json` in lockstep.
 *
 * @module audio/enemyDestructionAudio
 */

import type { SfxPlayOptions } from './sfxPlayback';
import {
  playBossDestructionSound,
  playDestructionSound,
  playDiverDestructionSound,
  playLaserDestructionSound,
  playMineDestructionSound,
  playSeekerDestructionSound,
} from './effects';

/** The destruction SFX families an enemy kill can resolve to. */
export type EnemyDestructionFamily =
  | 'mine'
  | 'seeker'
  | 'laser'
  | 'diver'
  | 'boss'
  | 'generic';

/**
 * The cue export name for each destruction family. Data-driven so the contract
 * tests and docs can assert the mapping without duplicating the cue list.
 */
export const ENEMY_DESTRUCTION_FAMILY_CUES: Readonly<
  Record<EnemyDestructionFamily, string>
> = {
  mine: 'playMineDestructionSound',
  seeker: 'playSeekerDestructionSound',
  laser: 'playLaserDestructionSound',
  diver: 'playDiverDestructionSound',
  boss: 'playBossDestructionSound',
  generic: 'playDestructionSound',
};

/**
 * Pure mapping: enemy weapon id → destruction family. These are the net-new
 * weapon families added by AH-0MXCCKKOS005GRWU; the weapon wins over the
 * archetype mapping because it is the enemy's live weapon identity.
 */
export const ENEMY_DESTRUCTION_FAMILY_BY_WEAPON: Readonly<
  Record<string, EnemyDestructionFamily>
> = {
  minefield: 'mine',
  seeker: 'seeker',
  laser: 'laser',
};

/**
 * Pure mapping: enemy archetype → destruction family for the existing
 * archetype-owned cues. Used when the enemy's weapon id has no family of its
 * own (e.g. a Diver on the legacy `spread` default).
 */
export const ENEMY_DESTRUCTION_FAMILY_BY_ARCHETYPE: Readonly<
  Record<string, EnemyDestructionFamily>
> = {
  diver: 'diver',
  boss: 'boss',
};

/** Context the shared `playDestructionAudio?()` seam accepts. */
export interface EnemyDestructionAudioContext {
  /** The enemy's archetype key (e.g. `'diver'`, `'raider'`). */
  readonly archetype?: string | null;
  /** The enemy's resolved weapon id (e.g. `'minefield'`, `'seeker'`). */
  readonly weaponId?: string | null;
}

/**
 * Dispatches the cue function for a resolved family. Calls the imported cue
 * bindings directly (not a table of captured references) so module-level test
 * spies on `./effects` observe the dispatch like every other call site.
 */
function dispatchDestructionFamily(
  family: EnemyDestructionFamily,
  options: SfxPlayOptions,
): void {
  switch (family) {
    case 'mine':
      playMineDestructionSound(options);
      return;
    case 'seeker':
      playSeekerDestructionSound(options);
      return;
    case 'laser':
      playLaserDestructionSound(options);
      return;
    case 'diver':
      playDiverDestructionSound();
      return;
    case 'boss':
      playBossDestructionSound(options);
      return;
    case 'generic':
      playDestructionSound(options);
      return;
  }
}

/**
 * Resolves the destruction family for an enemy kill. Precedence: the mapped
 * weapon identity wins, then the archetype mapping, then the generic family.
 */
export function resolveEnemyDestructionFamily(
  context: EnemyDestructionAudioContext = {},
): EnemyDestructionFamily {
  const weaponId = (context.weaponId ?? '').trim();
  const byWeapon = ENEMY_DESTRUCTION_FAMILY_BY_WEAPON[weaponId];
  if (byWeapon !== undefined) return byWeapon;
  const archetype = (context.archetype ?? '').trim();
  const byArchetype = ENEMY_DESTRUCTION_FAMILY_BY_ARCHETYPE[archetype];
  if (byArchetype !== undefined) return byArchetype;
  return 'generic';
}

/** Resolves the cue export name for an enemy kill (see {@link resolveEnemyDestructionFamily}). */
export function resolveEnemyDestructionCue(
  context: EnemyDestructionAudioContext = {},
): string {
  return ENEMY_DESTRUCTION_FAMILY_CUES[resolveEnemyDestructionFamily(context)];
}

/**
 * Plays the destruction cue for an enemy kill. Single dispatch point for the
 * shared `playDestructionAudio?()` seam, so the game and every gym play the
 * identical family with no per-scene branch.
 */
export function playEnemyDestructionSound(
  context: EnemyDestructionAudioContext = {},
  options: SfxPlayOptions = {},
): void {
  dispatchDestructionFamily(resolveEnemyDestructionFamily(context), options);
}
