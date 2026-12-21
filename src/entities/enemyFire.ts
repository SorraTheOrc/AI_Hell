/**
 * Shared enemy-fire dispatcher (parent AH-0MUII2FJ5007MDDA, gap 2;
 * weapon-layer refactor AH-0MXCCKGLV000DE22).
 *
 * This is the single seam every scene (`PlayScene` and every gym) resolves an
 * enemy's fire through. It now resolves an archetype to a **weapon id** in the
 * pluggable enemy-weapon registry (`src/entities/enemyWeapons.ts`) instead of
 * hard-coding an archetype → `tryFire*` method map:
 *
 * - the archetype's configured `weaponId` (data-driven from
 *   `src/data/enemy-configs.csv` → `EnemyConfig`) wins when the config exists;
 * - an unknown/custom (Save As) key, or a key whose config has not loaded
 *   yet, falls back to the legacy compatibility adapter
 *   (`LEGACY_ARCHETYPE_WEAPON_IDS`) and then to the aimed weapon.
 *
 * Entity classes no longer own firing bodies: their `tryFire*` methods are
 * thin delegations into the shared weapon layer. The dispatcher calls the
 * weapon's legacy method on the entity when it exists (preserving spies and
 * the historical `ENEMY_FIRE_METHODS` compatibility view), and otherwise fires
 * the weapon directly through the shared layer using the entity's weapon host
 * — so a designer can assign any registered weapon to any archetype by
 * editing one CSV row.
 *
 * The dispatcher takes `now` as an explicit parameter rather than reading a
 * clock itself, so the seam survives the beat-clock fire scheduling
 * (`AH-0MUAYB8EH005RJ8B`) and stays deterministic under test.
 *
 * @module entities/enemyFire
 */

import {
  DEFAULT_ENEMY_WEAPON_ID,
  effectiveEnemyWeaponId,
  resolveEnemyWeapon,
  type EnemyWeaponDefinition,
  type EnemyWeaponHost,
} from './enemyWeapons';
import { loadEnemyConfig } from '../core/enemyConfig';
import { configRegistryRevision, hasEnemyConfig } from '../core/configStore';

/** Legacy entity method names participating in the compatibility adapter. */
export type EnemyFireMethod =
  | 'tryFireAimedBullet'
  | 'tryFireSpreadBurst'
  | 'tryFireRadialBurst'
  | 'tryFireRadialBullets'
  | 'tryFireBurstBullet'
  | 'tryFireMinefield'
  | 'tryFireSeeker'
  | 'tryFireLaser'
  | 'tryFireNone';

/**
 * Compatibility adapter: the historical archetype keys and the weapon id each
 * one carries. Used for keys whose data-driven config has not loaded yet
 * (e.g. before boot / in unit tests) and for custom/unknown keys, which fall
 * back to the aimed weapon.
 */
const LEGACY_ARCHETYPE_WEAPON_IDS: Readonly<Record<string, string>> = {
  scout: 'aimed',
  march: 'aimed',
  diver: 'spread',
  tank: 'radial',
  phaser: 'radial-bullets',
  swarm: 'coordinated',
  // Non-firing archetypes: explicit entries keep them out of the aimed
  // fallback (their threat is body contact or a separate hazard seam).
  harvester: 'none',
  capturer: 'none',
  'ghost-chase': 'none',
  'ghost-ambush': 'none',
  'ghost-flank': 'none',
  'ghost-wander': 'none',
  centipede: 'none',
  grunt: 'none',
  raider: 'aimed',
  swooper: 'aimed',
  'sine-waver': 'aimed',
  looper: 'aimed',
  'orbital-strike': 'none',
  'lane-traffic': 'none',
};

/** The legacy archetype keys exposed by the compatibility view. */
const LEGACY_ARCHETYPE_KEYS = Object.keys(LEGACY_ARCHETYPE_WEAPON_IDS);

/** Resolved archetype cache, invalidated whenever the config registry changes. */
let cachedRevision = -1;
const archetypeWeaponCache = new Map<string, EnemyWeaponDefinition>();

/**
 * Compatibility adapter view: archetype key → legacy `tryFire*` method name,
 * derived from the weapon registry (the previous hard-coded map).
 */
export const ENEMY_FIRE_METHODS = Object.fromEntries(
  LEGACY_ARCHETYPE_KEYS.map((key) => [key, enemyFireMethod(key)]),
) as Readonly<Record<string, EnemyFireMethod>>;

/**
 * Fallback method for unknown/custom keys — the aimed weapon's legacy method,
 * so Save As enemies (custom keys) keep firing with the aimed-shot behaviour.
 */
export const DEFAULT_ENEMY_FIRE_METHOD: EnemyFireMethod = 'tryFireAimedBullet';

/**
 * Method name used for archetypes that deliberately never fire. It is not
 * implemented by any entity, so {@link fireForEnemy} always returns `[]` for
 * such an archetype — and, because it is an explicit mapping, the key can
 * never fall back to the aimed shot.
 */
export const NON_FIRING_FIRE_METHOD: EnemyFireMethod = 'tryFireNone';

/** Resolves the data-driven (or legacy-adapter) weapon id for an archetype key. */
function archetypeWeaponId(enemyKey: string): string {
  if (hasEnemyConfig(enemyKey)) {
    return effectiveEnemyWeaponId(loadEnemyConfig(enemyKey));
  }
  const legacy = LEGACY_ARCHETYPE_WEAPON_IDS[enemyKey];
  if (legacy !== undefined) return legacy;
  return DEFAULT_ENEMY_WEAPON_ID;
}

/**
 * Resolves the active, implemented weapon definition for a weapon id: an
 * unknown/custom id and a registered-but-unimplemented weapon (planned net-new
 * slice) fall back safely to `aimed` at dispatch time.
 */
function activeWeaponDefinition(weaponId: string): EnemyWeaponDefinition {
  const resolved = resolveEnemyWeapon(weaponId);
  return resolved.implemented
    ? resolved
    : resolveEnemyWeapon(DEFAULT_ENEMY_WEAPON_ID);
}

/**
 * Resolves the active weapon definition for an enemy archetype key. Unknown
 * keys default to the aimed weapon; registered-but-unimplemented weapons
 * (planned net-new slices) fall back safely to aimed at dispatch time.
 */
function resolveArchetypeWeapon(enemyKey: string): EnemyWeaponDefinition {
  const revision = configRegistryRevision();
  if (revision !== cachedRevision) {
    archetypeWeaponCache.clear();
    cachedRevision = revision;
  }
  const cached = archetypeWeaponCache.get(enemyKey);
  if (cached) return cached;
  const active = activeWeaponDefinition(archetypeWeaponId(enemyKey));
  archetypeWeaponCache.set(enemyKey, active);
  return active;
}

/**
 * Resolves the weapon definition the shared dispatcher will fire for
 * `enemyKey`, honouring an optional session-only `weaponIdOverride`.
 *
 * The game resolves through the archetype's configured `weaponId` (no
 * override); the fodder gym's weapon-mix selector passes a registered id
 * here so a designer can exercise any weapon on any archetype through the
 * **same** registry definition the game dispatches
 * (AH-0MXCCKLDJ005BXJE). An empty/absent override keeps the configured
 * weapon; an unknown override falls back to the aimed weapon exactly like an
 * unknown config id.
 */
export function resolveEnemyFireWeapon(
  enemyKey: string,
  weaponIdOverride?: string,
): EnemyWeaponDefinition {
  const override = (weaponIdOverride ?? '').trim();
  if (override === '') return resolveArchetypeWeapon(enemyKey);
  return activeWeaponDefinition(override);
}

/** Resolves the legacy `tryFire*` method name for an enemy archetype key. */
export function enemyFireMethod(enemyKey: string): EnemyFireMethod {
  return resolveArchetypeWeapon(enemyKey).legacyMethod as EnemyFireMethod;
}

/**
 * Fires an enemy once through the shared dispatcher, appending whatever it
 * fired to `out`.
 *
 * This is the allocation-free form of {@link fireForEnemy}: it never creates
 * the result array, so a scene that collects one frame of fire from every
 * enemy can push straight into its live bullet list (AH-0MVXV0F0Y004NENT).
 * The dispatch itself — the spawning gate, the weapon-id resolution and the
 * single-bullet-or-array normalisation — lives **only** here, so the two
 * entry points cannot drift (gym↔game parity, AH-0MUGZDTFX004RBD1):
 * `fireForEnemy` is a thin wrapper that allocates `out` and delegates.
 *
 * @param entity — the enemy entity (a weapon host exposing its legacy
 *   `tryFire*(now)` method); typed `unknown` so every scene's entity type can
 *   be passed without a cast.
 * @param enemyKey — the archetype key (e.g. `scout`, `diver`); its configured
 *   `weaponId` selects the weapon, unknown keys fall back to the aimed shot.
 * @param now — the caller's scene clock in milliseconds.
 * @param out — the caller-owned array the fired bullets are appended to, in
 *   fire order. Never reallocated or replaced by this helper.
 * @param weaponIdOverride — optional session-only registered weapon id that
 *   wins over the archetype's configured `weaponId` (the fodder gym's
 *   weapon-mix selector, AH-0MXCCKLDJ005BXJE). Absent/empty keeps the
 *   configured weapon, so the game path is unchanged.
 */
export function collectEnemyFire<TBullet>(
  entity: unknown,
  enemyKey: string,
  now: number,
  out: TBullet[],
  weaponIdOverride?: string,
): void {
  if (entity === null || entity === undefined) return;
  // Spawning enemies are still growing — they cannot fire yet.
  if ((entity as { isSpawning?: boolean }).isSpawning) return;

  const definition = resolveEnemyFireWeapon(enemyKey, weaponIdOverride);

  // Compatibility path: call the weapon's legacy method on the entity when it
  // exists (entities delegate it to the shared layer; test spies observe it).
  const method = definition.legacyMethod;
  const fn = (entity as Record<string, unknown>)[method];
  if (typeof fn === 'function') {
    const result = (fn as (n: number) => unknown).call(entity, now);
    if (Array.isArray(result)) {
      for (const bullet of result as TBullet[]) out.push(bullet);
      return;
    }
    if (result !== null && result !== undefined) out.push(result as TBullet);
    return;
  }

  // Any-weapon assignment: the entity does not carry the legacy method for
  // its configured weapon, so fire the weapon directly through the shared
  // layer using the entity's weapon host.
  if (definition.pattern === 'none') return;
  const hostBuilder = (entity as { enemyWeaponHost?: () => EnemyWeaponHost })
    .enemyWeaponHost;
  if (typeof hostBuilder !== 'function') return;
  const bullets = definition.construct(hostBuilder.call(entity), now);
  for (const bullet of bullets) out.push(bullet as TBullet);
}

/**
 * Fires an enemy once through the shared dispatcher.
 *
 * The allocating form: it owns the returned array. A per-frame hot loop that
 * only needs to append the fire to an existing list should call
 * {@link collectEnemyFire} instead (AH-0MVXV0F0Y004NENT).
 *
 * @param entity — the enemy entity (a weapon host exposing its legacy
 *   `tryFire*(now)` method); typed `unknown` so every scene's entity type can
 *   be passed without a cast.
 * @param enemyKey — the archetype key (e.g. `scout`, `diver`); its configured
 *   `weaponId` selects the weapon, unknown keys fall back to the aimed shot.
 * @param now — the caller's scene clock in milliseconds.
 * @param weaponIdOverride — optional session-only registered weapon id that
 *   wins over the archetype's configured `weaponId` (see
 *   {@link collectEnemyFire}).
 * @returns the bullets fired this call, always as a new array (the mapping's
 *   methods return either a single bullet or an array).
 */
export function fireForEnemy<TBullet>(
  entity: unknown,
  enemyKey: string,
  now: number,
  weaponIdOverride?: string,
): TBullet[] {
  const fired: TBullet[] = [];
  collectEnemyFire<TBullet>(entity, enemyKey, now, fired, weaponIdOverride);
  return fired;
}
