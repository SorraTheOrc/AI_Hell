/**
 * Pure derivation of the §6.3 combat-music parameters (AH-0MY90LR3S002N3FK).
 *
 * The shared combat core reads live combat state into a
 * {@link CombatMusicParameterSource} and publishes the derived
 * {@link CombatMusicParameters} to the shared `CombatMusicDriver` — no scene
 * derives them itself (gym↔game parity is structural).
 *
 * The three parameters:
 *
 * - `enemyDensity` — `clamp(live enemy count ÷ wave enemy budget, 0, 1)`;
 * - `waveProgress` — `clamp(elapsed ÷ wave duration, 0, 1)`;
 * - `livesRemaining` — the player's lives, floored to a non-negative integer.
 *
 * Documented fallbacks: a scene that supplies no wave budget reports a calm
 * `enemyDensity` of 0, and a scene that supplies no wave duration (gyms
 * without a wave clock, boss encounters, transitions) reports `waveProgress`
 * of 0 — never a divide-by-zero and never a fabricated full wave.
 *
 * @module scenes/core/musicParameters
 */

import type { ActionIntensitySample } from './actionIntensity';

/** Live combat state the §6.3 derivation reads (nulls for absent signals). */
export interface CombatMusicParameterSource {
  /** Live (alive) enemy count in the field. */
  readonly liveEnemyCount: number;
  /** Enemy budget of the active wave, or null when the scene tracks none. */
  readonly waveEnemyBudget: number | null;
  /** Seconds elapsed in the active wave, or null when no wave clock runs. */
  readonly waveElapsedSeconds: number | null;
  /** Seconds the active wave lasts, or null when the scene supplies none. */
  readonly waveDurationSeconds: number | null;
  /** Current player lives. */
  readonly lives: number;
}

/** The three §6.3 combat-music parameters. */
export interface CombatMusicParameters {
  readonly enemyDensity: number;
  readonly waveProgress: number;
  readonly livesRemaining: number;
}

/** One live sample published to the combat-music driver per sample tick. */
export interface CombatMusicLiveSample {
  /** The live action-intensity sample (§7.1), or null before the first sample. */
  readonly actionIntensity: ActionIntensitySample | null;
  /** The §6.3 parameters derived for the same tick. */
  readonly parameters: CombatMusicParameters;
}

/** Clamps `value` to `[0, 1]`; a non-finite value falls back to 0. */
const clamp01 = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
};

/**
 * Derives the §6.3 parameters from the live combat state. Pure: no scene,
 * driver or clock — the fallbacks are the documented calm/absent values.
 */
export function deriveCombatMusicParameters(
  source: CombatMusicParameterSource,
): CombatMusicParameters {
  const budget = source.waveEnemyBudget;
  const enemyDensity =
    budget !== null && Number.isFinite(budget) && budget > 0
      ? clamp01(source.liveEnemyCount / budget)
      : 0;

  const duration = source.waveDurationSeconds;
  const elapsed = source.waveElapsedSeconds;
  const waveProgress =
    duration !== null &&
    Number.isFinite(duration) &&
    duration > 0 &&
    elapsed !== null &&
    Number.isFinite(elapsed)
      ? clamp01(elapsed / duration)
      : 0;

  const livesRemaining = Number.isFinite(source.lives)
    ? Math.max(0, Math.floor(source.lives))
    : 0;

  return { enemyDensity, waveProgress, livesRemaining };
}
