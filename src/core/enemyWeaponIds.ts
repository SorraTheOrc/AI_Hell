/**
 * Enemy-weapon id vocabulary and config resolution helpers
 * (AH-0MXCCKGLV000DE22, parent AH-0MXBYUK0W004CJVD AC1).
 *
 * Leaf module (no Phaser / visuals / audio imports) so the data-driven config
 * layer (`configStore`, `csv`, `configDefaults`) can validate and default a
 * `weaponId` without pulling the firing engine into boot. The full weapon
 * definitions live in `src/entities/enemyWeapons.ts`, which re-exports these
 * helpers as its public contract.
 *
 * The registered id set is fixed: the five shipped fire behaviours, the
 * non-firing weapon, the shipped mines (`minefield`) and seeking-missile
 * (`seeker`) weapons and the still-planned `laser` id whose behaviour slice
 * lands later in the epic. Any other id is unknown and resolves safely to the
 * aimed default.
 *
 * @module core/enemyWeaponIds
 */

/** Every registered enemy weapon id (shipped + net-new + non-firing). */
export const ENEMY_WEAPON_IDS: readonly string[] = [
  'none',
  'aimed',
  'spread',
  'radial',
  'radial-bullets',
  'coordinated',
  'minefield',
  'seeker',
  'laser',
];

/** Fallback weapon id for unknown/custom keys and absent `weaponId` values. */
export const DEFAULT_ENEMY_WEAPON_ID = 'aimed';

/** True when `weaponId` is a registered enemy weapon id. */
export function isValidEnemyWeaponId(weaponId: string): boolean {
  return (
    typeof weaponId === 'string' && ENEMY_WEAPON_IDS.includes(weaponId)
  );
}

/**
 * Default weapon id for a data-driven `shotPattern` when `weaponId` is
 * absent/blank. Unknown/unsupported patterns fall back to `aimed`.
 */
export function defaultWeaponIdForShotPattern(shotPattern: string): string {
  switch (shotPattern) {
    case 'none':
      return 'none';
    case 'aimed':
      return 'aimed';
    case 'spread':
      return 'spread';
    case 'radial':
      return 'radial';
    case 'coordinated':
      return 'coordinated';
    default:
      return DEFAULT_ENEMY_WEAPON_ID;
  }
}

/**
 * Resolves the effective weapon id for an enemy config: an explicit registered
 * `weaponId` wins; an absent or unknown/custom value (e.g. a stale Save As
 * key) falls back to the `shotPattern` default, then to `aimed`.
 */
export function effectiveEnemyWeaponId(config: {
  readonly weaponId?: string;
  readonly shotPattern?: string;
}): string {
  const explicit = (config.weaponId ?? '').trim();
  if (explicit !== '' && isValidEnemyWeaponId(explicit)) {
    return explicit;
  }
  return defaultWeaponIdForShotPattern((config.shotPattern ?? '').trim());
}
