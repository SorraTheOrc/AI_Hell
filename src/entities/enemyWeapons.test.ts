/**
 * Enemy-weapon registry contract — red-first specification
 * (AH-0MXCCKFYW0019RNK, parent AH-0MXBYUK0W004CJVD AC1).
 *
 * Originally authored red-first (`it.fails(...)`) by the contract-suite item
 * (AH-0MXCCKFYW0019RNK) and turned active here: the pluggable weapon layer
 * landed in `src/entities/enemyWeapons.ts` under AH-0MXCCKGLV000DE22, which
 * flipped every marker to a plain `it(...)`.
 *
 * The module is still resolved through a non-literal specifier (established
 * repo convention, see AH-0MX4YBFAA005BDBI); the structural interface below
 * keeps the contract independent of the module's concrete export types.
 *
 * The contract pinned here:
 * - a weapon id resolves to exactly one definition, carrying cadence,
 *   projectile/behaviour construction, telegraph, visual identity and SFX
 *   hooks (every SFX hook name must be a registered cue);
 * - unknown/custom keys fall back to the aimed definition;
 * - `weaponId` defaults from `shotPattern` when absent, and the resolver
 *   helpers (`isValidEnemyWeaponId`, `defaultWeaponIdForShotPattern`,
 *   `effectiveEnemyWeaponId`) agree with the registry;
 * - the three net-new weapons pin their per-frame behaviour
 *   (`minefield` → mine, `seeker` → homing, `laser` → beam) and a
 *   telegraph of at least the shared 500 ms minimum.
 */

import { describe, expect, it } from 'vitest';

import { CUE_MANIFEST } from '../audio/cueManifest';
import { resolveEnemyBulletVisual } from '../utils/bulletVisuals';

/** Every weapon id the registry must ship (shipped + net-new + non-firing). */
const REQUIRED_WEAPON_IDS = [
  'none',
  'aimed',
  'spread',
  'radial',
  'radial-bullets',
  'coordinated',
  'minefield',
  'seeker',
  'laser',
] as const;

/** The five shipped fire behaviours expressed as weapon ids. */
const SHIPPED_FIRE_WEAPON_IDS = [
  'aimed',
  'spread',
  'radial',
  'radial-bullets',
  'coordinated',
] as const;

/** The three net-new weapon ids and the per-frame behaviour each owns. */
const NEW_WEAPON_BEHAVIOURS = [
  { id: 'minefield', behaviour: 'mine' },
  { id: 'seeker', behaviour: 'homing' },
  { id: 'laser', behaviour: 'beam' },
] as const;

/** Non-firing archetypes must resolve to the non-firing weapon id. */
const NON_FIRING_WEAPON_ID = 'none';

/** Minimum fair telegraph for a telegraphed weapon (ms). */
const MIN_TELEGRAPH_MS = 500;

/** Valid data-driven shot patterns (src/core/configTypes). */
const VALID_SHOT_PATTERNS = [
  'none',
  'aimed',
  'spread',
  'radial',
  'orbital',
  'coordinated',
] as const;

/** Structural view of the module this spec pins (does not exist yet). */
interface EnemyWeaponSfxHooks {
  readonly fire: string | null;
  readonly advance: string | null;
}

interface EnemyWeaponDefinition {
  readonly id: string;
  readonly description: string;
  readonly shotPattern: string;
  readonly cadence: { readonly intervalMs: number };
  readonly telegraph: { readonly durationMs: number };
  readonly visual: string;
  readonly behaviour: string;
  readonly sfx: EnemyWeaponSfxHooks;
  readonly construct: (entity: unknown, now: number) => unknown[];
}

interface EnemyWeaponsModule {
  readonly ENEMY_WEAPON_IDS: readonly string[];
  readonly ENEMY_WEAPON_REGISTRY: Readonly<Record<string, EnemyWeaponDefinition>>;
  readonly RADIAL_RING_ROTATION_STEP_RAD: number;
  readonly COORDINATED_STAGGER_MS: number;
  readonly COORDINATED_STAGGER_FAN_RAD: number;
  readonly DEFAULT_ENEMY_WEAPON_ID: string;
  resolveEnemyWeapon(weaponId: string): EnemyWeaponDefinition;
  isValidEnemyWeaponId(weaponId: string): boolean;
  defaultWeaponIdForShotPattern(shotPattern: string): string;
  effectiveEnemyWeaponId(config: {
    readonly weaponId?: string;
    readonly shotPattern?: string;
  }): string;
}

const ENEMY_WEAPONS_MODULE = './enemyWeapons';

async function loadEnemyWeapons(): Promise<EnemyWeaponsModule> {
  // Non-literal specifier: TS cannot resolve the missing module, so the
  // type-check stays clean while the body fails red until the layer lands.
  return (await import(ENEMY_WEAPONS_MODULE)) as unknown as EnemyWeaponsModule;
}

const REGISTERED_CUES = new Set(CUE_MANIFEST.map((entry) => entry.cue));

describe('enemy-weapon registry — one definition per weapon id (AC1)', () => {
  it('registers exactly one definition for every shipped, net-new and non-firing weapon id', async () => {
    const mod = await loadEnemyWeapons();

    expect(Array.isArray(mod.ENEMY_WEAPON_IDS)).toBe(true);
    // No duplicate ids: each id appears exactly once.
    expect([...mod.ENEMY_WEAPON_IDS].sort()).toEqual(
      [...REQUIRED_WEAPON_IDS].sort(),
    );

    for (const id of REQUIRED_WEAPON_IDS) {
      const definition = mod.ENEMY_WEAPON_REGISTRY[id];
      expect(definition, `${id} is missing from ENEMY_WEAPON_REGISTRY`).toBeDefined();
      // The definition carries its own id, and is the one object the resolver
      // returns (exactly one definition per id).
      expect(definition!.id, `${id} definition id`).toBe(id);
      expect(mod.resolveEnemyWeapon(id), `${id} resolver identity`).toBe(definition);
      expect(mod.isValidEnemyWeaponId(id), `${id} is a valid id`).toBe(true);
    }
  });

  it('describes cadence, projectile construction, telegraph, visual identity and SFX hooks on every definition', async () => {
    const mod = await loadEnemyWeapons();

    for (const id of mod.ENEMY_WEAPON_IDS) {
      const definition = mod.ENEMY_WEAPON_REGISTRY[id];
      expect(definition, `${id} definition`).toBeDefined();
      const errorContext = `${id} definition`;

      // Cadence: a finite positive volley interval.
      expect(
        Number.isFinite(definition!.cadence.intervalMs) &&
          definition!.cadence.intervalMs > 0,
        `${errorContext} cadence.intervalMs`,
      ).toBe(true);

      // Projectile/behaviour construction: a callable that returns an array.
      expect(typeof definition!.construct, `${errorContext} construct`).toBe(
        'function',
      );
      expect(Array.isArray(definition!.construct({}, 0)), `${errorContext} construct result`).toBe(true);

      // Telegraph/muzzle: a finite non-negative lead.
      expect(
        Number.isFinite(definition!.telegraph.durationMs) &&
          definition!.telegraph.durationMs >= 0,
        `${errorContext} telegraph.durationMs`,
      ).toBe(true);

      // Visual identity resolves through the shared enemy-bullet visual registry.
      expect(
        () => resolveEnemyBulletVisual(definition!.visual as never),
        `${errorContext} visual ${definition!.visual}`,
      ).not.toThrow();

      // Shot pattern is a valid data-driven enum value.
      expect(
        (VALID_SHOT_PATTERNS as readonly string[]).includes(definition!.shotPattern),
        `${errorContext} shotPattern ${definition!.shotPattern}`,
      ).toBe(true);

      // Per-frame behaviour is one of the shared behaviour kinds.
      expect(
        ['straight', 'homing', 'mine', 'beam'].includes(definition!.behaviour),
        `${errorContext} behaviour ${definition!.behaviour}`,
      ).toBe(true);

      // SFX hooks: every declared hook is a registered cue name.
      expect(definition!.sfx, `${errorContext} sfx`).toBeDefined();
      for (const hook of ['fire', 'advance'] as const) {
        const cue = definition!.sfx[hook];
        if (cue !== null) {
          expect(
            REGISTERED_CUES.has(cue),
            `${errorContext} sfx.${hook} "${cue}" is not a registered cue`,
          ).toBe(true);
        }
      }
    }
  });

  it('keeps the shipped weapons on straight-line projectiles and their shipped fire cues', async () => {
    const mod = await loadEnemyWeapons();

    for (const id of SHIPPED_FIRE_WEAPON_IDS) {
      const definition = mod.ENEMY_WEAPON_REGISTRY[id];
      expect(definition, `${id} definition`).toBeDefined();
      expect(definition!.behaviour, `${id} behaviour`).toBe('straight');
    }

    // The shipped volley cues stay hooked (the refactor cannot drop SFX).
    expect(mod.ENEMY_WEAPON_REGISTRY.aimed.sfx.fire).toBe('playScoutFireSound');
    expect(mod.ENEMY_WEAPON_REGISTRY.aimed.sfx.advance).toBe(
      'playScoutAdvanceCue',
    );
    expect(mod.ENEMY_WEAPON_REGISTRY.spread.sfx.fire).toBe('playDiverFireSound');
    expect(mod.ENEMY_WEAPON_REGISTRY.radial.sfx.fire).toBe('playTankFireSound');
    expect(mod.ENEMY_WEAPON_REGISTRY['radial-bullets'].sfx.fire).toBe(
      'playPhaserFireSound',
    );
    expect(mod.ENEMY_WEAPON_REGISTRY['radial-bullets'].sfx.advance).toBe(
      'playPhaserAdvanceCue',
    );
    expect(mod.ENEMY_WEAPON_REGISTRY.coordinated.sfx.fire).toBe(
      'playSwarmBurstSound',
    );

    // The non-firing weapon is silent and produces nothing.
    const none = mod.ENEMY_WEAPON_REGISTRY[NON_FIRING_WEAPON_ID];
    expect(none.sfx.fire).toBeNull();
    expect(none.sfx.advance).toBeNull();
    expect(none.construct({}, 0)).toEqual([]);
  });

  it('pins the existing-weapon variety pass behaviours (AH-0MXCCKK16008EMUC)', async () => {
    const mod = await loadEnemyWeapons();

    // Scout: the aimed pellet accelerates over flight (bounded speed ramp).
    expect(mod.ENEMY_WEAPON_REGISTRY.aimed.description).toContain('accelerates');
    // Tank: successive radial volleys rotate the ring phase by a shared step.
    expect(mod.RADIAL_RING_ROTATION_STEP_RAD).toBeGreaterThan(0);
    expect(mod.ENEMY_WEAPON_REGISTRY.radial.description).toContain('spirals');
    // Swarm: the coordinated burst staggers its flecks on the 16th-note lattice.
    expect(mod.COORDINATED_STAGGER_MS).toBeGreaterThan(0);
    expect(mod.COORDINATED_STAGGER_MS % 187.5).toBeCloseTo(0, 6);
    expect(mod.COORDINATED_STAGGER_FAN_RAD).toBeGreaterThan(0);
  });

  it('pins the net-new weapons to their behaviour and a ≥ 500 ms telegraph', async () => {
    const mod = await loadEnemyWeapons();

    for (const { id, behaviour } of NEW_WEAPON_BEHAVIOURS) {
      const definition = mod.ENEMY_WEAPON_REGISTRY[id];
      expect(definition, `${id} definition`).toBeDefined();
      expect(definition!.behaviour, `${id} behaviour`).toBe(behaviour);
      expect(
        definition!.telegraph.durationMs,
        `${id} telegraph >= ${MIN_TELEGRAPH_MS} ms`,
      ).toBeGreaterThanOrEqual(MIN_TELEGRAPH_MS);
    }
  });
});

describe('enemy-weapon registry — fallback and shotPattern defaulting (AC1)', () => {
  it('falls back to the aimed definition for unknown/custom keys', async () => {
    const mod = await loadEnemyWeapons();
    const aimed = mod.resolveEnemyWeapon(mod.DEFAULT_ENEMY_WEAPON_ID);
    expect(mod.DEFAULT_ENEMY_WEAPON_ID).toBe('aimed');
    expect(aimed.id).toBe('aimed');

    for (const custom of [
      'custom-save-as-weapon',
      'not-a-weapon',
      '',
      'save-as:my-enemy',
    ]) {
      const resolved = mod.resolveEnemyWeapon(custom);
      expect(resolved.id, `${custom} falls back to aimed`).toBe('aimed');
      expect(resolved, `${custom} returns the aimed definition`).toBe(aimed);
      expect(mod.isValidEnemyWeaponId(custom), `${custom} is invalid`).toBe(false);
    }
  });

  it('defaults weaponId from shotPattern when absent', async () => {
    const mod = await loadEnemyWeapons();

    const expectedDefaults: Array<{ shotPattern: string; weaponId: string }> = [
      { shotPattern: 'aimed', weaponId: 'aimed' },
      { shotPattern: 'spread', weaponId: 'spread' },
      { shotPattern: 'radial', weaponId: 'radial' },
      { shotPattern: 'coordinated', weaponId: 'coordinated' },
      { shotPattern: 'none', weaponId: 'none' },
    ];
    for (const { shotPattern, weaponId } of expectedDefaults) {
      const id = mod.defaultWeaponIdForShotPattern(shotPattern);
      expect(id, `${shotPattern} default`).toBe(weaponId);
      // The default always resolves to a registered definition.
      expect(mod.resolveEnemyWeapon(id).id).toBe(id);
    }

    // Absent/unknown shotPattern falls back to the aimed behaviour.
    for (const unknown of ['', 'orbital', 'custom-pattern', 'nonsense']) {
      const id = mod.defaultWeaponIdForShotPattern(unknown);
      expect(id, `unknown shotPattern "${unknown}" falls back to aimed`).toBe(
        'aimed',
      );
    }
  });

  it('resolves the effective weapon id safely for explicit, absent and custom keys', async () => {
    const mod = await loadEnemyWeapons();

    // An explicit registered weaponId wins over the shotPattern default.
    expect(
      mod.effectiveEnemyWeaponId({ weaponId: 'minefield', shotPattern: 'aimed' }),
    ).toBe('minefield');

    // Absent weaponId defaults from shotPattern.
    expect(mod.effectiveEnemyWeaponId({ shotPattern: 'spread' })).toBe('spread');
    expect(mod.effectiveEnemyWeaponId({})).toBe('aimed');

    // An unknown/custom (e.g. stale Save As) weaponId falls back to the
    // shotPattern default, and an unknown shotPattern to aimed.
    expect(
      mod.effectiveEnemyWeaponId({
        weaponId: 'custom-save-as-weapon',
        shotPattern: 'radial',
      }),
    ).toBe('radial');
    expect(
      mod.effectiveEnemyWeaponId({
        weaponId: 'custom-save-as-weapon',
        shotPattern: 'custom-pattern',
      }),
    ).toBe('aimed');

    // Whatever the input, the effective id resolves to a registered weapon.
    for (const config of [
      {},
      { shotPattern: 'aimed' },
      { weaponId: 'laser', shotPattern: 'none' },
      { weaponId: 'custom', shotPattern: 'nonsense' },
    ]) {
      const id = mod.effectiveEnemyWeaponId(config);
      expect(mod.resolveEnemyWeapon(id).id, JSON.stringify(config)).toBe(id);
      expect(mod.isValidEnemyWeaponId(id), JSON.stringify(config)).toBe(true);
    }
  });
});
