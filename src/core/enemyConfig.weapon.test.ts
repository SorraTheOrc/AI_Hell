/**
 * `weaponId` config seam contract — red-first specification
 * (AH-0MXCCKFYW0019RNK, parent AH-0MXBYUK0W004CJVD AC1).
 *
 * TEST-FIRST: the `weaponId` field does not exist in `EnemyConfig`, the CSV
 * codec or the seed defaults yet. Each spec is a Vitest `it(...)`
 * wrapper so the suite stays green today and the implementing sibling
 * (AH-0MXCCKGLV000DE22) flips each marker to a plain `it(...)` as the seam
 * lands. No production file is modified by this item.
 *
 * The contract pinned here:
 * - the CSV codec declares a `weaponId` column (`ENEMY_COLUMN_ORDER`);
 * - `coerceEnemyConfig` preserves an explicit `weaponId` verbatim and, when
 *   the cell is absent/blank, defaults it from `shotPattern`
 *   (`defaultWeaponIdForShotPattern`; unknown pattern → aimed);
 * - `validateEnemyConfig` accepts a registered `weaponId` (or blank) and
 *   rejects an unknown one with a `weaponId` error;
 * - every shipped CSV row carries an explicit registered `weaponId`, and the
 *   five core fire behaviours map to their weapon ids;
 * - `loadEnemyConfig` resolves an effective `weaponId` for seed keys and for
 *   custom/Save As keys (safe aimed fallback).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ENEMY_COLUMN_ORDER,
  coerceEnemyConfig,
  parseCsvRows,
  validateEnemyConfig,
} from './csv';
import { loadEnemyConfig } from './enemyConfig';
import { DEFAULT_ENEMY_CONFIGS } from './configDefaults';

/** Structural view of the weapon module's resolver helpers (does not exist yet). */
interface EnemyWeaponsModule {
  isValidEnemyWeaponId(weaponId: string): boolean;
  defaultWeaponIdForShotPattern(shotPattern: string): string;
  effectiveEnemyWeaponId(config: {
    readonly weaponId?: string;
    readonly shotPattern?: string;
  }): string;
}

// Non-literal specifier so `tsc --noEmit` stays clean before the module exists.
const ENEMY_WEAPONS_MODULE = '../entities/enemyWeapons';

async function loadEnemyWeapons(): Promise<EnemyWeaponsModule> {
  return (await import(ENEMY_WEAPONS_MODULE)) as unknown as EnemyWeaponsModule;
}

/** A complete, valid CSV row for the required fields. */
function baseRow(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    key: 'scout',
    displayName: 'Scout',
    formationKind: 'v',
    count: '6',
    spacingX: '26',
    spacingY: '22',
    driftSpeed: '40',
    startX: '240',
    startY: '270',
    size: '16',
    color: '0x00ff00',
    bulletColor: '0xff4444',
    bulletSize: '3',
    shotPattern: 'aimed',
    fireInterval: '1200',
    bulletSpeed: '90',
    bulletLifetime: '1.4',
    burstCount: '1',
    shotProbability: '0.45',
    ...overrides,
  };
}

/** The five shipped fire behaviours and the weapon id each must carry. */
const SHIPPED_ROW_WEAPON_IDS: Array<{ key: string; weaponId: string }> = [
  { key: 'scout', weaponId: 'aimed' },
  { key: 'march', weaponId: 'aimed' },
  { key: 'diver', weaponId: 'minefield' },
  { key: 'raider', weaponId: 'seeker' },
  { key: 'tank', weaponId: 'radial' },
  { key: 'phaser', weaponId: 'radial-bullets' },
  { key: 'swarm', weaponId: 'coordinated' },
];

function shippedEnemyRows(): Record<string, string>[] {
  const csv = readFileSync(
    resolve(process.cwd(), 'src/data/enemy-configs.csv'),
    'utf8',
  );
  return parseCsvRows(csv);
}

describe('enemy config — weaponId CSV codec seam', () => {
  it('declares a weaponId column in ENEMY_COLUMN_ORDER', () => {
    expect(ENEMY_COLUMN_ORDER as readonly string[]).toContain('weaponId');
  });

  it('coerces an absent weaponId from shotPattern and preserves an explicit one', () => {
    // Absent / blank cell → default from the effective shotPattern.
    const aimed = coerceEnemyConfig(
      baseRow({ shotPattern: 'aimed' }),
      DEFAULT_ENEMY_CONFIGS,
    );
    expect(aimed.weaponId).toBe('aimed');

    const spread = coerceEnemyConfig(
      baseRow({ key: 'diver', shotPattern: 'spread' }),
      DEFAULT_ENEMY_CONFIGS,
    );
    expect(spread.weaponId).toBe('spread');

    // Blank cell behaves exactly like an absent one.
    const blank = coerceEnemyConfig(
      baseRow({ shotPattern: 'radial', weaponId: '   ' }),
      DEFAULT_ENEMY_CONFIGS,
    );
    expect(blank.weaponId).toBe('radial');

    // An unknown shotPattern still defaults safely to the aimed behaviour.
    const unknownPattern = coerceEnemyConfig(
      baseRow({ shotPattern: 'custom-pattern' }),
      DEFAULT_ENEMY_CONFIGS,
    );
    expect(unknownPattern.weaponId).toBe('aimed');

    // Explicit weaponId is preserved verbatim (even one the validator will
    // reject, so validation reports it loudly instead of the codec hiding it).
    const explicit = coerceEnemyConfig(
      baseRow({ shotPattern: 'aimed', weaponId: 'minefield' }),
      DEFAULT_ENEMY_CONFIGS,
    );
    expect(explicit.weaponId).toBe('minefield');

    const custom = coerceEnemyConfig(
      baseRow({ key: 'save-as-enemy', shotPattern: 'aimed', weaponId: 'custom-key' }),
      DEFAULT_ENEMY_CONFIGS,
    );
    expect(custom.weaponId).toBe('custom-key');
  });

  it('validates weaponId: registered ids accepted, unknown ids rejected loudly', () => {
    const valid = validateEnemyConfig(
      baseRow({ weaponId: 'minefield' }),
      DEFAULT_ENEMY_CONFIGS,
    );
    expect(
      valid.errors.filter((error) => /weaponId/i.test(error)),
      'a registered weaponId is accepted',
    ).toEqual([]);

    // Blank is neutral: it defaults from shotPattern at coerce time.
    const blank = validateEnemyConfig(
      baseRow({ weaponId: '' }),
      DEFAULT_ENEMY_CONFIGS,
    );
    expect(
      blank.errors.filter((error) => /weaponId/i.test(error)),
      'a blank weaponId is neutral',
    ).toEqual([]);

    const invalid = validateEnemyConfig(
      baseRow({ weaponId: 'not-a-registered-weapon' }),
      DEFAULT_ENEMY_CONFIGS,
    );
    expect(
      invalid.errors.some((error) => /weaponId/i.test(error)),
      'an unknown weaponId fails validation with a weaponId error',
    ).toBe(true);
  });
});

describe('enemy config — shipped CSV migration and effective resolution', () => {
  it('gives every shipped CSV row an explicit, registered weaponId', async () => {
    const mod = await loadEnemyWeapons();
    const rows = shippedEnemyRows();
    expect(rows.length).toBeGreaterThan(0);

    for (const row of rows) {
      const weaponId = (row.weaponId ?? '').trim();
      expect(weaponId, `${row.key} has an explicit weaponId cell`).not.toBe('');
      expect(
        mod.isValidEnemyWeaponId(weaponId),
        `${row.key} weaponId "${weaponId}" is registered`,
      ).toBe(true);
      // A non-firing shot pattern must carry the non-firing weapon id.
      if (row.shotPattern === 'none') {
        expect(weaponId, `${row.key} (shotPattern none) is non-firing`).toBe(
          'none',
        );
      }
    }

    const byKey = new Map(rows.map((row) => [row.key, row.weaponId.trim()]));
    for (const { key, weaponId } of SHIPPED_ROW_WEAPON_IDS) {
      expect(byKey.get(key), `${key} weaponId`).toBe(weaponId);
    }
  });

  it('resolves an effective weaponId for seed keys and custom Save As keys', async () => {
    const mod = await loadEnemyWeapons();

    // Seed keys carry a resolved, registered weaponId.
    for (const key of ['scout', 'diver', 'tank', 'phaser', 'swarm', 'boss']) {
      const config = loadEnemyConfig(key);
      const effective = mod.effectiveEnemyWeaponId(config);
      expect(mod.isValidEnemyWeaponId(effective), `${key} effective weapon`).toBe(
        true,
      );
      expect(config.weaponId, `${key} resolved weaponId`).toBe(effective);
    }

    // A Save As/custom key with no stored row still resolves safely (aimed).
    const custom = loadEnemyConfig('custom-save-as-enemy-key');
    expect(custom.shotPattern).toBe('aimed');
    expect(mod.effectiveEnemyWeaponId(custom)).toBe('aimed');
    expect(custom.weaponId).toBe('aimed');
  });
});
