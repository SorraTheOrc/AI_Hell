import { beforeEach, describe, expect, it } from 'vitest';

import {
  extraLifeDropChance,
  powerUpDropChance,
  POWER_UP_DROP_CHANCE,
} from './levelScaling';

import { POWER_UP_SPAWN_INTERVAL } from './constants';
import {
  DEFAULT_ASTEROID_EXTRA_LIFE_DROP_CHANCE,
  DEFAULT_BEAT_BPM,
  DEFAULT_EXTRA_LIFE_WEIGHT,
  DEFAULT_MYSTERY_UFO_WEIGHT,
  DEFAULT_SMART_BOMB_WEIGHT,
  DEFAULT_MINERAL_COLLECT_AMOUNT,
  DEFAULT_MINERAL_HOLD_CAPACITY,
  DEFAULT_MINERAL_HOLD_GROWTH_MULTIPLIER,
  DEFAULT_MINERAL_REDROP_BONUS_MAX,
  DEFAULT_MINERAL_REDROP_BONUS_MIN,
  DEFAULT_MINING_LASER_WEIGHT,
  DEFAULT_POWER_UP_DROP_CHANCE_AT_LEVEL_1,
  DEFAULT_POWER_UP_DROP_CHANCE_AT_MAX_LEVEL,
  DEFAULT_POWER_UP_SPAWN_INTERVAL,
  DEFAULT_PHASE_RECHARGE_OVERRIDE_SECONDS,
  DEFAULT_RULES,
  DEFAULT_SEQUENCED_WAVES_ENABLED,
  DEFAULT_STANDARD_POWER_UP_WEIGHT,
  DEFAULT_TELEPORT_RECHARGE_OVERRIDE_SECONDS,
  DEFAULT_WEAPON_WEIGHT,
  POWER_UP_WEIGHT_IDS,
  RULES_SCHEMA_VERSION,
  RULES_STORAGE_KEY,
  WEAPON_WEIGHT_IDS,
  defaultPowerUpWeights,
  defaultWeaponSubdivisions,
  loadRules,
  saveRules,
  type GameRules,
} from './rules';

describe('game rules configuration module', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  // ── AC1: defaults ────────────────────────────────────────────────

  describe('defaults (AC1)', () => {
    it('exposes the 12.5 s default spawn interval', () => {
      expect(DEFAULT_POWER_UP_SPAWN_INTERVAL).toBe(12.5);
      expect(DEFAULT_RULES.powerUpSpawnInterval).toBe(12.5);
    });

    it('contains weights for every power-up ID P3-P9', () => {
      expect(Object.keys(DEFAULT_RULES.powerUpWeights).sort()).toEqual(
        [...POWER_UP_WEIGHT_IDS].sort(),
      );
    });

    it('gives standard IDs equal weight and the Mining Laser a rare field-drop weight', () => {
      const weights = DEFAULT_RULES.powerUpWeights;
      for (const id of POWER_UP_WEIGHT_IDS) {
        if (
          id === 'extra_life' || id === 'smart_bomb' || id === 'mystery_ufo'
          || id === 'strike' || id === 'mining_laser'
        ) continue;
        expect(weights[id]).toBe(DEFAULT_STANDARD_POWER_UP_WEIGHT);
      }
      // AH-0MUNS3VAQ0023L1J: Extra Life raised from 1 to 3 (≈3× by weight) so Extra
      // Life spawns more often; it remains rarer than a standard drop (4).
      expect(DEFAULT_EXTRA_LIFE_WEIGHT).toBe(3);
      expect(weights.extra_life).toBe(3);
      expect(defaultPowerUpWeights().extra_life).toBe(3);
      expect(weights.extra_life).toBeLessThan(weights.shield);
      // The Power Pellet was removed entirely (AH-0MV5CB6KO0079N08): its
      // weight is no longer part of the shipped table.
      expect(POWER_UP_WEIGHT_IDS).not.toContain('power_pellet' as never);
      expect('power_pellet' in weights).toBe(false);
      // AH-0MV1BIWP9003EHRQ: the Smart Bomb is the rarest defensive pickup
      // (2 vs 4) because its screen-wide pulse is the strongest panic button.
      expect(DEFAULT_SMART_BOMB_WEIGHT).toBe(2);
      expect(weights.smart_bomb).toBe(2);
      expect(defaultPowerUpWeights().smart_bomb).toBe(2);
      expect(weights.smart_bomb).toBeLessThan(weights.shield);
      // AH-0MV1BIXFO006Z1I7: the Mystery UFO is a rare economic bonus (3 vs 4),
      // rarer than standard drops but not as rare as the Smart Bomb (2).
      expect(DEFAULT_MYSTERY_UFO_WEIGHT).toBe(3);
      expect(weights.mystery_ufo).toBe(3);
      expect(defaultPowerUpWeights().mystery_ufo).toBe(3);
      expect(weights.mystery_ufo).toBeLessThan(weights.shield);
      expect(weights.mystery_ufo).toBeGreaterThan(weights.smart_bomb);
      // The Mining Laser (AH-0MW9QMRC7007HVHQ) is a rare field drop: weight
      // 2, matching the Orbital Strike and Smart Bomb rarity — a passive
      // mineral economy should not flood the drop stream.
      expect(DEFAULT_MINING_LASER_WEIGHT).toBe(2);
      expect(weights.mining_laser).toBe(2);
      expect(defaultPowerUpWeights().mining_laser).toBe(2);
      expect(weights.mining_laser).toBe(weights.strike);
      expect(weights.mining_laser).toBe(weights.smart_bomb);
      expect(weights.mining_laser).toBeLessThan(weights.shield);
      // The standard and weapon weights are untouched by the Extra Life change.
      expect(DEFAULT_STANDARD_POWER_UP_WEIGHT).toBe(4);
      expect(DEFAULT_WEAPON_WEIGHT).toBe(2);
    });

    it('contains weights for every weapon drop (spread/dual/rapid/reset)', () => {
      expect(Object.keys(DEFAULT_RULES.weaponWeights).sort()).toEqual(
        [...WEAPON_WEIGHT_IDS].sort(),
      );
      for (const id of WEAPON_WEIGHT_IDS) {
        expect(DEFAULT_RULES.weaponWeights[id]).toBe(DEFAULT_WEAPON_WEIGHT);
      }
    });

    it('includes the AOE weapon drops in the weighted pool (F5 AC1/AC2)', () => {
      for (const id of ['nova', 'mortar', 'arc'] as const) {
        expect(WEAPON_WEIGHT_IDS).toContain(id);
        expect(DEFAULT_RULES.weaponWeights[id]).toBe(DEFAULT_WEAPON_WEIGHT);
        expect(DEFAULT_RULES.weaponWeights[id]).toBeGreaterThan(0);
      }
    });
  });

  // ── AC2: load/save persistence and partial merge ─────────────────

  describe('load/save (AC2)', () => {
    it('falls back to defaults when nothing has been saved', () => {
      expect(loadRules()).toEqual(DEFAULT_RULES);
    });

    it('round-trips a saved rules object exactly', () => {
      const custom: GameRules = {
        powerUpSpawnInterval: 5,
        beatBpm: 120,
        // Only positive integers survive the stored-table merge, so the custom
        // entries are integers and the fractional catalogue defaults (0.5/0.25
        // cadences) ride along from the defaults (AH-0MVWAVKS0005P9VN trim).
        weaponSubdivisions: {
          ...defaultWeaponSubdivisions(),
          cannon: 4,
          rapid: 8,
          rear_guard: 2,
          shard_swarm: 1,
        },
        powerUpWeights: { shield: 10, bomb: 9, speed_boost: 8, phase_shift: 7, teleport: 6, extra_life: 1, magnet: 5, mineral_scoop: 5, smart_bomb: 2, force_field: 4, mystery_ufo: 3, frenzy: 4, chrono: 4, thorns: 4, salvage: 4, strike: 2, mining_laser: 0 },
        weaponWeights: {
          spread: 3,
          dual: 4,
          rapid: 2,
          wave_laser: 1,
          ricochet: 1,
          cluster: 1,
          options: 1,
          nova: 1,
          mortar: 1,
          arc: 1,
          quake: 1,
          depth_charge: 1,
          reset: 1,
          rear_guard: 1,
          broadside: 1,
          railgun: 1,
          shard_swarm: 1,
          heavy_slug: 1,
        },
        mineralCollectAmount: 2,
        mineralHoldCapacity: 30,
        mineralHoldGrowthMultiplier: 3,
        mineralRedropBonusMin: 0.3,
        mineralRedropBonusMax: 1.5,
        asteroidExtraLifeDropChance: 0.25,
        sequencedWavesEnabled: true,
        // Level-scaling tunables (AH-0MVLJEE7O008RX9X) — tuned, non-default
        // values so the round-trip proves storage carried them.
        enemyCountMultiplierAtMaxLevel: 2.5,
        powerUpDropChanceAtLevel1: 0.2,
        powerUpDropChanceAtMaxLevel: 0.06,
        levelScalingMaxLevel: 12,
        enemyCountCap: 120,
        phaseRechargeOverrideSeconds: 9.5,
        teleportRechargeOverrideSeconds: 33,
        // Life-adaptive Extra Life tunables (AH-0MW8178ZR0090CNY).
        extraLifeAdaptiveBase: 3,
        runStartingLives: 4,
      };
      saveRules(custom);

      const loaded = loadRules();
      expect(loaded).toEqual(custom);
      // Prove the values came from storage, not from the defaults.
      expect(loaded.powerUpSpawnInterval).toBe(5);
      expect(loaded.beatBpm).toBe(120);
      expect(loaded.weaponSubdivisions.cannon).toBe(4);
      // The catalogue's fractional cadences ride along from the defaults
      // (only positive integers are accepted from storage).
      expect(loaded.weaponSubdivisions.spread).toBe(
        defaultWeaponSubdivisions().spread,
      );
      expect(loaded.powerUpWeights.shield).toBe(10);
      expect(loaded.weaponWeights.spread).toBe(3);
      expect(loaded.mineralCollectAmount).toBe(2);
      expect(loaded.mineralHoldCapacity).toBe(30);
      expect(loaded.mineralHoldGrowthMultiplier).toBe(3);
      expect(loaded.asteroidExtraLifeDropChance).toBe(0.25);
      expect(loaded.enemyCountMultiplierAtMaxLevel).toBe(2.5);
      expect(loaded.powerUpDropChanceAtLevel1).toBe(0.2);
      expect(loaded.powerUpDropChanceAtMaxLevel).toBe(0.06);
      expect(loaded.levelScalingMaxLevel).toBe(12);
      expect(loaded.enemyCountCap).toBe(120);
      expect(loaded.phaseRechargeOverrideSeconds).toBe(9.5);
      expect(loaded.teleportRechargeOverrideSeconds).toBe(33);
      expect(loaded.extraLifeAdaptiveBase).toBe(3);
      expect(loaded.runStartingLives).toBe(4);
    });

    it('merges a partial weapon weight table over the weapon defaults', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({ weaponWeights: { rapid: 9 } }),
      );

      const loaded = loadRules();
      expect(loaded.weaponWeights.rapid).toBe(9);
      expect(loaded.weaponWeights.spread).toBe(DEFAULT_WEAPON_WEIGHT);
      expect(loaded.weaponWeights.reset).toBe(DEFAULT_WEAPON_WEIGHT);
    });

    it('merges a partial stored config (interval only) over the weight defaults', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({ powerUpSpawnInterval: 3 }),
      );

      const loaded = loadRules();
      expect(loaded.powerUpSpawnInterval).toBe(3);
      expect(loaded.powerUpWeights).toEqual(DEFAULT_RULES.powerUpWeights);
    });

    it('merges a partial weight table over the weight defaults', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({ powerUpWeights: { extra_life: 7 } }),
      );

      const loaded = loadRules();
      expect(loaded.powerUpWeights.extra_life).toBe(7);
      expect(loaded.powerUpWeights.shield).toBe(DEFAULT_STANDARD_POWER_UP_WEIGHT);
      expect(loaded.powerUpSpawnInterval).toBe(DEFAULT_POWER_UP_SPAWN_INTERVAL);
    });

    it('returns a fresh object each call, so callers cannot mutate the defaults', () => {
      const first = loadRules();
      first.powerUpSpawnInterval = 999;
      first.powerUpWeights.shield = 999;

      expect(loadRules()).toEqual(DEFAULT_RULES);
    });
  });

  // ── AC3: corrupt input ───────────────────────────────────────────

  describe('corrupt input (AC3)', () => {
    it('falls back to defaults when the stored JSON is corrupt', () => {
      window.localStorage.setItem(RULES_STORAGE_KEY, '{not valid json');

      expect(loadRules()).toEqual(DEFAULT_RULES);
    });

    it('falls back to the default interval when the stored interval is invalid', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({ powerUpSpawnInterval: 'soon' }),
      );

      expect(loadRules().powerUpSpawnInterval).toBe(
        DEFAULT_POWER_UP_SPAWN_INTERVAL,
      );
    });

    it('ignores non-numeric and negative weight entries', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({ powerUpWeights: { shield: 'lots', extra_life: -2 } }),
      );

      const loaded = loadRules();
      expect(loaded.powerUpWeights.shield).toBe(DEFAULT_STANDARD_POWER_UP_WEIGHT);
      expect(loaded.powerUpWeights.extra_life).toBe(DEFAULT_EXTRA_LIFE_WEIGHT);
    });
  });

  // ── Beat grid config (AH-0MUAYB8EH005RJ8B AC1/AC2/AC5/AC6) ──────

  describe('beat grid config', () => {
    it('defaults to 80 BPM and the catalogue subdivisions', () => {
      expect(DEFAULT_BEAT_BPM).toBe(80);
      expect(DEFAULT_RULES.beatBpm).toBe(80);
      // The shipped catalogue table (trimmed cadences included).
      expect(DEFAULT_RULES.weaponSubdivisions).toEqual(
        defaultWeaponSubdivisions(),
      );
    });

    it('returns a fresh subdivision table each call', () => {
      const subdivisions = defaultWeaponSubdivisions();
      subdivisions.cannon = 99;
      expect(defaultWeaponSubdivisions().cannon).toBe(2);
    });

    it('loads a stored BPM and subdivision override', () => {
      saveRules({
        ...DEFAULT_RULES,
        beatBpm: 160,
        // Only positive integers survive the stored-table merge, so the custom
        // entries are integers and the fractional catalogue defaults (0.5/0.25
        // cadences) ride along from the defaults (AH-0MVWAVKS0005P9VN trim).
        weaponSubdivisions: {
          ...defaultWeaponSubdivisions(),
          cannon: 4,
          rapid: 8,
          rear_guard: 2,
          shard_swarm: 1,
        },
      });

      const loaded = loadRules();
      expect(loaded.beatBpm).toBe(160);
      expect(loaded.weaponSubdivisions).toEqual({
        ...defaultWeaponSubdivisions(),
        cannon: 4,
        rapid: 8,
        rear_guard: 2,
        shard_swarm: 1,
      });
    });

    it('merges a partial subdivision table over the defaults', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({ weaponSubdivisions: { cannon: 4 } }),
      );

      const loaded = loadRules();
      expect(loaded.weaponSubdivisions.cannon).toBe(4);
      // Non-overridden weapons keep the shipped catalogue defaults.
      const defaults = defaultWeaponSubdivisions();
      expect(loaded.weaponSubdivisions.spread).toBe(defaults.spread);
      expect(loaded.weaponSubdivisions.rapid).toBe(defaults.rapid);
    });

    it('falls back to the defaults for invalid BPM / non-integer subdivisions', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          beatBpm: 'fast',
          weaponSubdivisions: { cannon: 1.5, spread: 0, dual: -3, rapid: 'lots' },
        }),
      );

      const loaded = loadRules();
      expect(loaded.beatBpm).toBe(DEFAULT_BEAT_BPM);
      expect(loaded.weaponSubdivisions).toEqual(
        defaultWeaponSubdivisions(),
      );
    });

    it('returns a fresh object so callers cannot mutate the default subdivisions', () => {
      const first = loadRules();
      first.weaponSubdivisions.cannon = 999;
      expect(loadRules().weaponSubdivisions.cannon).toBe(2);
      expect(DEFAULT_RULES.weaponSubdivisions.cannon).toBe(2);
    });
  });

  // ── AC4: single source of truth ──────────────────────────────────

  describe('single source of truth (AC4)', () => {
    it('sources POWER_UP_SPAWN_INTERVAL from DEFAULT_RULES', () => {
      expect(POWER_UP_SPAWN_INTERVAL).toBe(
        DEFAULT_RULES.powerUpSpawnInterval,
      );
      expect(POWER_UP_SPAWN_INTERVAL).toBe(12.5);
    });
  });

  // ── defaultPowerUpWeights ────────────────────────────────────────

  describe('defaultPowerUpWeights', () => {
    it('returns a fresh table each call', () => {
      const weights = defaultPowerUpWeights();
      weights.extra_life = 99;

      expect(defaultPowerUpWeights().extra_life).toBe(DEFAULT_EXTRA_LIFE_WEIGHT);
    });
  });

  // ── Mineral rules (AH-0MUBVGI62004ED9Q) ──────────────────────────

  describe('mineral rules', () => {
    it('exposes the default mineral tunables (AC: sensible defaults)', () => {
      expect(DEFAULT_MINERAL_COLLECT_AMOUNT).toBe(1);
      expect(DEFAULT_MINERAL_HOLD_CAPACITY).toBe(5);
      expect(DEFAULT_MINERAL_HOLD_GROWTH_MULTIPLIER).toBe(2);
      expect(DEFAULT_MINERAL_REDROP_BONUS_MIN).toBe(0.25);
      expect(DEFAULT_MINERAL_REDROP_BONUS_MAX).toBe(1.25);
      expect(DEFAULT_RULES.mineralCollectAmount).toBe(1);
      expect(DEFAULT_RULES.mineralHoldCapacity).toBe(5);
      expect(DEFAULT_RULES.mineralHoldGrowthMultiplier).toBe(2);
      expect(DEFAULT_RULES.mineralRedropBonusMin).toBe(0.25);
      expect(DEFAULT_RULES.mineralRedropBonusMax).toBe(1.25);
    });

    it('loads mineral tunables from storage when present', () => {
      saveRules({
        ...DEFAULT_RULES,
        mineralCollectAmount: 3,
        mineralHoldCapacity: 50,
        mineralHoldGrowthMultiplier: 4,
        mineralRedropBonusMin: 0.1,
        mineralRedropBonusMax: 1.5,
      });

      const loaded = loadRules();
      expect(loaded.mineralCollectAmount).toBe(3);
      expect(loaded.mineralHoldCapacity).toBe(50);
      expect(loaded.mineralHoldGrowthMultiplier).toBe(4);
      expect(loaded.mineralRedropBonusMin).toBe(0.1);
      expect(loaded.mineralRedropBonusMax).toBe(1.5);
    });

    it('falls back to mineral defaults when the stored values are invalid', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: RULES_SCHEMA_VERSION,
          mineralCollectAmount: -4,
          mineralHoldCapacity: 'many',
          mineralHoldGrowthMultiplier: 0,
          mineralRedropBonusMin: -1,
          mineralRedropBonusMax: 'half',
        }),
      );

      const loaded = loadRules();
      expect(loaded.mineralCollectAmount).toBe(DEFAULT_MINERAL_COLLECT_AMOUNT);
      expect(loaded.mineralHoldCapacity).toBe(DEFAULT_MINERAL_HOLD_CAPACITY);
      expect(loaded.mineralHoldGrowthMultiplier).toBe(
        DEFAULT_MINERAL_HOLD_GROWTH_MULTIPLIER,
      );
      expect(loaded.mineralRedropBonusMin).toBe(
        DEFAULT_MINERAL_REDROP_BONUS_MIN,
      );
      expect(loaded.mineralRedropBonusMax).toBe(
        DEFAULT_MINERAL_REDROP_BONUS_MAX,
      );
    });

    it('accepts a zero bonus and a bonus above 1 (non-negative coercion)', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: RULES_SCHEMA_VERSION,
          mineralRedropBonusMin: 0,
          mineralRedropBonusMax: 2.5,
        }),
      );

      const loaded = loadRules();
      expect(loaded.mineralRedropBonusMin).toBe(0);
      expect(loaded.mineralRedropBonusMax).toBe(2.5);
    });

    it('falls back to the bonus defaults for a non-numeric stored value', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: RULES_SCHEMA_VERSION,
          mineralRedropBonusMin: null,
          mineralRedropBonusMax: 'many',
        }),
      );

      const loaded = loadRules();
      expect(loaded.mineralRedropBonusMin).toBe(
        DEFAULT_MINERAL_REDROP_BONUS_MIN,
      );
      expect(loaded.mineralRedropBonusMax).toBe(
        DEFAULT_MINERAL_REDROP_BONUS_MAX,
      );
    });

    it('resets the bonus tunables for legacy v1/v2 configs and drops stale fraction keys', () => {
      for (const version of [1, 2, undefined] as const) {
        window.localStorage.clear();
        window.localStorage.setItem(
          RULES_STORAGE_KEY,
          JSON.stringify({
            version,
            mineralRedropFractionMin: 0.1,
            mineralRedropFractionMax: 0.9,
            mineralRedropBonusMin: 0.05,
            mineralRedropBonusMax: 0.06,
          }),
        );

        const loaded = loadRules();
        expect(loaded.mineralRedropBonusMin).toBe(
          DEFAULT_MINERAL_REDROP_BONUS_MIN,
        );
        expect(loaded.mineralRedropBonusMax).toBe(
          DEFAULT_MINERAL_REDROP_BONUS_MAX,
        );
        // The renamed keys must not survive the migration.
        expect(
          'mineralRedropFractionMin' in loaded,
        ).toBe(false);
        expect(
          'mineralRedropFractionMax' in loaded,
        ).toBe(false);
      }
    });

    it('preserves customised hold tunables in a v2 config while resetting the bonus', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: 2,
          mineralHoldCapacity: 7,
          mineralHoldGrowthMultiplier: 3,
          mineralRedropFractionMin: 0.2,
          mineralRedropFractionMax: 0.7,
        }),
      );

      const loaded = loadRules();
      expect(loaded.mineralHoldCapacity).toBe(7);
      expect(loaded.mineralHoldGrowthMultiplier).toBe(3);
      expect(loaded.mineralRedropBonusMin).toBe(
        DEFAULT_MINERAL_REDROP_BONUS_MIN,
      );
      expect(loaded.mineralRedropBonusMax).toBe(
        DEFAULT_MINERAL_REDROP_BONUS_MAX,
      );
    });

    it('honours customised bonus tunables in a current-schema config', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: RULES_SCHEMA_VERSION,
          mineralRedropBonusMin: 0.5,
          mineralRedropBonusMax: 2.5,
        }),
      );

      const loaded = loadRules();
      expect(loaded.mineralRedropBonusMin).toBe(0.5);
      expect(loaded.mineralRedropBonusMax).toBe(2.5);
    });

    it('migrates a legacy (unversioned) config to the new hold progression', () => {
      // Version-1 configs stored a *fixed* capacity (20). Resetting it to
      // the first-hold default is the sensible migration: the semantic
      // changed from fixed capacity to first-hold capacity.
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          powerUpSpawnInterval: 7,
          mineralHoldCapacity: 20,
        }),
      );

      const loaded = loadRules();
      expect(loaded.mineralHoldCapacity).toBe(5);
      expect(loaded.mineralHoldGrowthMultiplier).toBe(2);
      // Other rules survive the migration untouched.
      expect(loaded.powerUpSpawnInterval).toBe(7);
    });

    it('honours a customised capacity in a current-schema config', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: RULES_SCHEMA_VERSION,
          mineralHoldCapacity: 7,
          mineralHoldGrowthMultiplier: 3,
        }),
      );

      const loaded = loadRules();
      expect(loaded.mineralHoldCapacity).toBe(7);
      expect(loaded.mineralHoldGrowthMultiplier).toBe(3);
    });

    it('falls back to mineral defaults when the stored JSON is corrupt', () => {
      window.localStorage.setItem(RULES_STORAGE_KEY, '{not valid json');

      const loaded = loadRules();
      expect(loaded.mineralCollectAmount).toBe(DEFAULT_MINERAL_COLLECT_AMOUNT);
      expect(loaded.mineralHoldCapacity).toBe(DEFAULT_MINERAL_HOLD_CAPACITY);
    });

    // ── Power-up ID rename migration (F4 AH-0MUY0GP4Q008LYO7) ──────

    it('migrates a version-3 P-keyed powerUpWeights table to the name keys', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: 3,
          powerUpSpawnInterval: 7,
          powerUpWeights: {
            P3: 4,
            P4: 4,
            P5: 4,
            P6: 4,
            P7: 4,
            P8: 9,
            P9: 4,
            P10: 4,
          },
        }),
      );

      const loaded = loadRules();

      // The customised Extra Life weight survives under its name key.
      expect(loaded.powerUpWeights.extra_life).toBe(9);
      // Every other code key maps to its name key with the stored value.
      expect(loaded.powerUpWeights.shield).toBe(4);
      expect(loaded.powerUpWeights.bomb).toBe(4);
      expect(loaded.powerUpWeights.speed_boost).toBe(4);
      expect(loaded.powerUpWeights.phase_shift).toBe(4);
      expect(loaded.powerUpWeights.teleport).toBe(4);
      expect(loaded.powerUpWeights.magnet).toBe(4);
      expect(loaded.powerUpWeights.mineral_scoop).toBe(4);
      // Other rules are preserved by the migration.
      expect(loaded.powerUpSpawnInterval).toBe(7);
      // No legacy code key leaks into the loaded table.
      expect(Object.keys(loaded.powerUpWeights).sort()).toEqual(
        [...POWER_UP_WEIGHT_IDS].sort(),
      );
    });

    it('keeps the canonical name key when a legacy code and its name are both present', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: 3,
          powerUpWeights: { P8: 1, extra_life: 9 },
        }),
      );

      const loaded = loadRules();
      expect(loaded.powerUpWeights.extra_life).toBe(9);
    });

    it('ignores unknown and non-numeric entries in a legacy P-keyed table', () => {
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: 3,
          powerUpWeights: { P8: 9, P11: 5, shield: 'lots' },
        }),
      );

      const loaded = loadRules();
      expect(loaded.powerUpWeights.extra_life).toBe(9);
      expect(loaded.powerUpWeights.shield).toBe(DEFAULT_STANDARD_POWER_UP_WEIGHT);
      expect('P11' in loaded.powerUpWeights).toBe(false);
    });

    it('round-trips a version-4 name-keyed config unchanged', () => {
      const custom: GameRules = {
        ...DEFAULT_RULES,
        powerUpWeights: {
          ...DEFAULT_RULES.powerUpWeights,
          extra_life: 9,
        },
      };

      saveRules(custom);
      const loaded = loadRules();

      expect(loaded.powerUpWeights).toEqual(custom.powerUpWeights);
      expect(loaded).toEqual(custom);
    });

    it('stamps saved rules with the current schema version (5)', () => {
      saveRules(DEFAULT_RULES);
      const raw = window.localStorage.getItem(RULES_STORAGE_KEY);
      expect(raw).not.toBeNull();
      expect(JSON.parse(raw as string).version).toBe(RULES_SCHEMA_VERSION);
      expect(RULES_SCHEMA_VERSION).toBe(5);
    });
  });
});

// ── Sequenced-waves opt-in toggle (AH-0MUITS1SM008GPR9) ─────────────

describe('sequenced-waves opt-in toggle (AH-0MUITS1SM008GPR9)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('defaults to enabled — the shipped campaign is sequenced (AH-0MUJSUTLA006Q8E1)', () => {
    expect(DEFAULT_SEQUENCED_WAVES_ENABLED).toBe(true);
    expect(DEFAULT_RULES.sequencedWavesEnabled).toBe(true);
    expect(loadRules().sequencedWavesEnabled).toBe(true);
  });

  it('loads a stored true value', () => {
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: true }),
    );
    expect(loadRules().sequencedWavesEnabled).toBe(true);
  });

  it('loads a stored false value', () => {
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: false }),
    );
    expect(loadRules().sequencedWavesEnabled).toBe(false);
  });

  it('coerces a non-boolean stored value to the enabled default', () => {
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: 'true' }),
    );
    expect(loadRules().sequencedWavesEnabled).toBe(true);
  });

  it('round-trips the toggle through saveRules', () => {
    saveRules({ ...DEFAULT_RULES, sequencedWavesEnabled: true });
    expect(loadRules().sequencedWavesEnabled).toBe(true);
  });

  it('returns a fresh copy so mutating it does not change the defaults', () => {
    const loaded = loadRules();
    loaded.sequencedWavesEnabled = false;
    expect(DEFAULT_RULES.sequencedWavesEnabled).toBe(true);
    expect(loadRules().sequencedWavesEnabled).toBe(true);
  });
});

// ── Asteroid Extra Life drop chance (AH-0MV6M2M9P0078N4S) ───────────
//
// The shipped default is now **0** (off), turned off by AH-0MW3MLRHL000DKPM
// (implemented by AH-0MW3MLTY3005MIXR): the rule, the `GameRules` key and its
// clamping/persistence all stay in place so a designer can re-enable the roll,
// but a fresh run (and any config older than schema version 5) no longer
// hands out lives for rocks. The clamping/fallback assertions run against
// blobs stamped with the current schema version so they keep testing coercion
// rather than the v5 reset.

describe('asteroid Extra Life drop chance (AH-0MV6M2M9P0078N4S)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('defaults to off (0), so asteroids no longer drop Extra Life', () => {
    expect(DEFAULT_ASTEROID_EXTRA_LIFE_DROP_CHANCE).toBe(0);
    expect(DEFAULT_RULES.asteroidExtraLifeDropChance).toBe(0);
    expect(loadRules().asteroidExtraLifeDropChance).toBe(0);
  });

  it('loads a persisted value', () => {
    saveRules({ ...DEFAULT_RULES, asteroidExtraLifeDropChance: 0.42 });
    expect(loadRules().asteroidExtraLifeDropChance).toBe(0.42);
  });

  it('loads the default from an older blob without the key (no migration)', () => {
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ version: RULES_SCHEMA_VERSION, powerUpSpawnInterval: 3 }),
    );
    expect(loadRules().asteroidExtraLifeDropChance).toBe(
      DEFAULT_ASTEROID_EXTRA_LIFE_DROP_CHANCE,
    );
  });

  it('clamps a stored value into [0, 1]', () => {
    for (const [stored, expected] of [
      [1.5, 1],
      [-0.5, 0],
      [0, 0],
      [1, 1],
    ] as const) {
      window.localStorage.clear();
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: RULES_SCHEMA_VERSION,
          asteroidExtraLifeDropChance: stored,
        }),
      );
      expect(loadRules().asteroidExtraLifeDropChance).toBe(expected);
    }
  });

  it('falls back to the default for a non-numeric or non-finite value', () => {
    for (const stored of ['often', null, NaN, Infinity]) {
      window.localStorage.clear();
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: RULES_SCHEMA_VERSION,
          asteroidExtraLifeDropChance: stored,
        }),
      );
      expect(loadRules().asteroidExtraLifeDropChance).toBe(
        DEFAULT_ASTEROID_EXTRA_LIFE_DROP_CHANCE,
      );
    }
  });

  it('returns a fresh copy so mutating it does not change the defaults', () => {
    const loaded = loadRules();
    loaded.asteroidExtraLifeDropChance = 1;
    expect(DEFAULT_RULES.asteroidExtraLifeDropChance).toBe(
      DEFAULT_ASTEROID_EXTRA_LIFE_DROP_CHANCE,
    );
    expect(loadRules().asteroidExtraLifeDropChance).toBe(
      DEFAULT_ASTEROID_EXTRA_LIFE_DROP_CHANCE,
    );
  });
});

// ── Level-scaling rules (AH-0MVLJCYGW001TRB3) ───────────────────────
//
// TEST-FIRST CONTRACT for the tunable level-scaling data that F1
// (AH-0MVLJEE7O008RX9X) adds to `GameRules`. The fields are accessed through
// a locally-declared shape so this file type-checks on pre-change HEAD;
// every test was originally wrapped in `it.fails` (repo
// red-before/green-after convention); **F1 (AH-0MVLJEE7O008RX9X) has
// flipped each `it.fails` back to `it`**, so this block now runs as normal
// green tests.
//
// Defaults pinned here; the curves themselves are pinned in
// `levelScaling.test.ts`:
//
// - `enemyCountMultiplierAtMaxLevel` — enemy-count multiplier at the
//   campaign maximum (default 2.00; level 1 is always 1). Loaded value is
//   clamped to `[1, 10]`; a non-finite/non-number falls back to 2.
// - `powerUpDropChanceAtLevel1` — per-kill drop chance at level 1 (default
//   `POWER_UP_DROP_CHANCE`, 0.09). Clamped to `[0, 1]`; invalid → 0.09.
// - `powerUpDropChanceAtMaxLevel` — per-kill drop chance at the campaign
//   maximum (default 0.025). Clamped to `[0, powerUpDropChanceAtLevel1]` so a
//   stored blob can never make the curve rise with level; invalid → 0.025.
// - `levelScalingMaxLevel` — the campaign level span (default 10). Integers
//   clamped to `[2, 100]`; non-integer/non-number → 10.
// - `enemyCountCap` — per-group safety cap for scaled counts (default 200).
//   Integers clamped to `[1, 1000]`; non-integer/non-number → 200.
//
// Backwards compatibility: a legacy persisted blob that predates these five
// keys must load with the defaults merged in — no schema-version bump for the
// *fields themselves*.
//
// **Supply-dial halving (AH-0MW3MLRHL000DKPM).** The halved defaults
// (`powerUpDropChanceAtLevel1` 0.09, `powerUpDropChanceAtMaxLevel` 0.025) and
// the now-off asteroid roll (0) do **need** a migration, because `saveRules`
// persists the whole blob: a stored `0.18`/`0.05` would silently defeat the
// change. Schema version 5 resets those three fields for any older config
// (same precedent as the v2/v3 migrations); a blob explicitly stamped
// version 5 keeps its tuned values. The assertions pinning the *new* values
// were flipped from `it.fails` back to `it` by the implementation item
// (AH-0MW3MLTY3005MIXR).

/** The level-scaling fields F1 adds to `GameRules` (test-first contract). */
interface LevelScalingRules {
  enemyCountMultiplierAtMaxLevel: number;
  powerUpDropChanceAtLevel1: number;
  powerUpDropChanceAtMaxLevel: number;
  levelScalingMaxLevel: number;
  enemyCountCap: number;
}

/** Reads the scaling fields from a (possibly pre-F1) rules object. */
function scalingRules(rules: GameRules): LevelScalingRules {
  return rules as unknown as LevelScalingRules;
}

/** Builds rules with scaling tunables overridden (test-first field names). */
function rulesWithScaling(overrides: Partial<LevelScalingRules>): GameRules {
  return { ...DEFAULT_RULES, ...overrides } as unknown as GameRules;
}

describe('level-scaling rules (AH-0MVLJCYGW001TRB3)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('exposes the documented scaling defaults on DEFAULT_RULES and loadRules', () => {
    const defaults = scalingRules(DEFAULT_RULES);
    expect(defaults.enemyCountMultiplierAtMaxLevel).toBe(2);
    expect(defaults.powerUpDropChanceAtLevel1).toBe(0.09);
    expect(defaults.powerUpDropChanceAtMaxLevel).toBe(0.025);
    expect(defaults.levelScalingMaxLevel).toBe(10);
    expect(defaults.enemyCountCap).toBe(200);

    const loaded = scalingRules(loadRules());
    expect(loaded.enemyCountMultiplierAtMaxLevel).toBe(2);
    expect(loaded.powerUpDropChanceAtLevel1).toBe(0.09);
    expect(loaded.powerUpDropChanceAtMaxLevel).toBe(0.025);
    expect(loaded.levelScalingMaxLevel).toBe(10);
    expect(loaded.enemyCountCap).toBe(200);
  });

  it('merges the scaling defaults into a legacy blob that predates the fields', () => {
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ version: RULES_SCHEMA_VERSION, powerUpSpawnInterval: 3 }),
    );

    const loaded = scalingRules(loadRules());
    expect(loaded.enemyCountMultiplierAtMaxLevel).toBe(2);
    expect(loaded.powerUpDropChanceAtLevel1).toBe(0.09);
    expect(loaded.powerUpDropChanceAtMaxLevel).toBe(0.025);
    expect(loaded.levelScalingMaxLevel).toBe(10);
    expect(loaded.enemyCountCap).toBe(200);
    // The pre-existing persisted rule survives the merge untouched.
    expect(loadRules().powerUpSpawnInterval).toBe(3);
  });

  it('clamps the max-level enemy-count multiplier into [1, 10]', () => {
    const cases: Array<[unknown, number]> = [
      [0.5, 1],
      [-4, 1],
      [99, 10],
      [2.5, 2.5],
      ['huge', 2],
      [null, 2],
    ];
    for (const [stored, expected] of cases) {
      window.localStorage.clear();
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: RULES_SCHEMA_VERSION,
          enemyCountMultiplierAtMaxLevel: stored,
        }),
      );
      expect(scalingRules(loadRules()).enemyCountMultiplierAtMaxLevel).toBe(
        expected,
      );
    }
    // JSON.stringify turns Infinity into null; exercise a truly non-finite
    // stored number through a raw blob.
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      '{"version":4,"enemyCountMultiplierAtMaxLevel":1e999}',
    );
    expect(scalingRules(loadRules()).enemyCountMultiplierAtMaxLevel).toBe(2);
  });

  it('clamps both drop-chance tunables into [0, 1] and never lets the curve rise', () => {
    for (const [stored, expected] of [
      [1.7, 1],
      [-0.2, 0],
    ] as const) {
      window.localStorage.clear();
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({
          version: RULES_SCHEMA_VERSION,
          powerUpDropChanceAtLevel1: stored,
        }),
      );
      expect(scalingRules(loadRules()).powerUpDropChanceAtLevel1).toBe(
        expected,
      );
    }

    // Non-numeric level-1 chance falls back to the 0.09 default.
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ version: RULES_SCHEMA_VERSION, powerUpDropChanceAtLevel1: 'often' }),
    );
    expect(scalingRules(loadRules()).powerUpDropChanceAtLevel1).toBe(0.09);

    // A max-level chance above the level-1 chance clamps down to it.
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({
        version: RULES_SCHEMA_VERSION,
        powerUpDropChanceAtLevel1: 0.2,
        powerUpDropChanceAtMaxLevel: 0.9,
      }),
    );
    expect(scalingRules(loadRules()).powerUpDropChanceAtMaxLevel).toBe(0.2);

    // Negative max-level chance clamps to 0.
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({
        version: RULES_SCHEMA_VERSION,
        powerUpDropChanceAtLevel1: 0.18,
        powerUpDropChanceAtMaxLevel: -1,
      }),
    );
    expect(scalingRules(loadRules()).powerUpDropChanceAtMaxLevel).toBe(0);

    // Non-numeric max-level chance falls back to the 0.025 default.
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ version: RULES_SCHEMA_VERSION, powerUpDropChanceAtMaxLevel: 'rare' }),
    );
    expect(scalingRules(loadRules()).powerUpDropChanceAtMaxLevel).toBe(0.025);
  });

  it('clamps the campaign level span to [2, 100] and the count cap to [1, 1000]', () => {
    const spanCases: Array<[unknown, number]> = [
      [1, 2],
      [1000, 100],
      [8, 8],
      [5.5, 10], // non-integer → default
      ['ten', 10],
    ];
    for (const [stored, expected] of spanCases) {
      window.localStorage.clear();
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({ version: RULES_SCHEMA_VERSION, levelScalingMaxLevel: stored }),
      );
      expect(scalingRules(loadRules()).levelScalingMaxLevel).toBe(expected);
    }

    const capCases: Array<[unknown, number]> = [
      [0, 1],
      [5000, 1000],
      [120, 120],
      [150.5, 200], // non-integer → default
      ['lots', 200],
    ];
    for (const [stored, expected] of capCases) {
      window.localStorage.clear();
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({ version: RULES_SCHEMA_VERSION, enemyCountCap: stored }),
      );
      expect(scalingRules(loadRules()).enemyCountCap).toBe(expected);
    }
  });

  it('round-trips tuned scaling fields through saveRules', () => {
    saveRules(
      rulesWithScaling({
        enemyCountMultiplierAtMaxLevel: 2.5,
        powerUpDropChanceAtLevel1: 0.2,
        powerUpDropChanceAtMaxLevel: 0.06,
        levelScalingMaxLevel: 12,
        enemyCountCap: 120,
      }),
    );

    const loaded = scalingRules(loadRules());
    expect(loaded.enemyCountMultiplierAtMaxLevel).toBe(2.5);
    expect(loaded.powerUpDropChanceAtLevel1).toBe(0.2);
    expect(loaded.powerUpDropChanceAtMaxLevel).toBe(0.06);
    expect(loaded.levelScalingMaxLevel).toBe(12);
    expect(loaded.enemyCountCap).toBe(120);
  });

  it('returns fresh scaling fields so a mutation cannot pollute the defaults', () => {
    const loaded = scalingRules(loadRules());
    loaded.enemyCountCap = 1;
    expect(scalingRules(DEFAULT_RULES).enemyCountCap).toBe(200);
    expect(scalingRules(loadRules()).enemyCountCap).toBe(200);
  });

  it('feeds the documented per-level curve from the loaded runtime rules (AH-0MVLJF4DI000BKMQ)', () => {
    // The runtime rules (defaults merged by loadRules) drive the shared
    // scaling module exactly as documented: level 1 is the exported
    // `POWER_UP_DROP_CHANCE` base, the level-10 chance is ≤ 30 % of it, and
    // the Extra Life roll follows the same ratio while staying unchanged at
    // level 1.
    const loaded = loadRules();
    expect(powerUpDropChance(1, loaded)).toBeCloseTo(POWER_UP_DROP_CHANCE, 10);
    expect(powerUpDropChance(10, loaded)).toBeLessThanOrEqual(
      0.3 * powerUpDropChance(1, loaded),
    );
    expect(extraLifeDropChance(1, loaded)).toBeCloseTo(
      loaded.asteroidExtraLifeDropChance,
      10,
    );
    // The shipped asteroid roll is off (0) by default, so the strictly-falling
    // proportionality property is asserted on a designer-tuned base instead of
    // the now-zero default — 0 is not strictly greater than 0.
    const tuned: GameRules = { ...loaded, asteroidExtraLifeDropChance: 0.4 };
    expect(extraLifeDropChance(1, tuned)).toBe(0.4);
    expect(extraLifeDropChance(10, tuned)).toBeLessThan(
      extraLifeDropChance(1, tuned),
    );
  });
});

// ── Life-adaptive Extra Life tunables (AH-0MW8178ZR0090CNY) ────────

describe('life-adaptive Extra Life rules (AH-0MW8178ZR0090CNY)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('exposes the documented defaults (base 2, starting lives 3)', () => {
    expect(DEFAULT_RULES.extraLifeAdaptiveBase).toBe(2);
    expect(DEFAULT_RULES.runStartingLives).toBe(3);
    const loaded = loadRules();
    expect(loaded.extraLifeAdaptiveBase).toBe(2);
    expect(loaded.runStartingLives).toBe(3);
  });

  it('loads an older rules blob unchanged and fills the new keys with defaults', () => {
    // A v5 blob that predates these keys must keep every existing rule and
    // simply gain the documented defaults (no schema bump, no reset).
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({
        version: 5,
        powerUpSpawnInterval: 3,
        powerUpDropChanceAtLevel1: 0.12,
        asteroidExtraLifeDropChance: 0.2,
      }),
    );
    const loaded = loadRules();
    expect(loaded.powerUpSpawnInterval).toBe(3);
    expect(loaded.powerUpDropChanceAtLevel1).toBe(0.12);
    expect(loaded.asteroidExtraLifeDropChance).toBe(0.2);
    expect(loaded.extraLifeAdaptiveBase).toBe(2);
    expect(loaded.runStartingLives).toBe(3);
  });

  it('clamps the exponential base into [1, 10]', () => {
    for (const [stored, expected] of [
      [0.5, 1],
      [-4, 1],
      [99, 10],
      [1.5, 1.5],
      ['huge', 2],
      [null, 2],
    ] as const) {
      window.localStorage.clear();
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({ version: RULES_SCHEMA_VERSION, extraLifeAdaptiveBase: stored }),
      );
      expect(loadRules().extraLifeAdaptiveBase).toBe(expected);
    }
  });

  it('clamps the run starting lives to an integer in [1, 20]', () => {
    for (const [stored, expected] of [
      [0, 1],
      [-3, 1],
      [99, 20],
      [4, 4],
      [3.7, 3],
      ['four', 3],
      [null, 3],
    ] as const) {
      window.localStorage.clear();
      window.localStorage.setItem(
        RULES_STORAGE_KEY,
        JSON.stringify({ version: RULES_SCHEMA_VERSION, runStartingLives: stored }),
      );
      expect(loadRules().runStartingLives).toBe(expected);
    }
  });

  it('round-trips tuned values through saveRules', () => {
    saveRules({ ...DEFAULT_RULES, extraLifeAdaptiveBase: 3, runStartingLives: 4 });
    const loaded = loadRules();
    expect(loaded.extraLifeAdaptiveBase).toBe(3);
    expect(loaded.runStartingLives).toBe(4);
  });
});

// ── Rules schema v5: halved supply dial (AH-0MW3MLRHL000DKPM) ───────
//
// `saveRules` persists the **whole** rules blob, so changing the drop-chance
// defaults is not enough on its own: an existing install carries a stored
// `0.18` / `0.05` that would silently keep the old supply rate at runtime.
// Schema version 5 therefore resets `powerUpDropChanceAtLevel1`,
// `powerUpDropChanceAtMaxLevel` and `asteroidExtraLifeDropChance` to the new
// defaults for any config stamped earlier than version 5 (the v2/v3 precedent),
// while a blob explicitly stamped version 5 keeps its tuned values.
//
// Red-before/green-after: the migration and default assertions were flipped
// from `it.fails` back to `it` by the implementation item
// (AH-0MW3MLTY3005MIXR). The opt-out assertions were plain `it` on purpose —
// they are green **both** before and after the change, proving the reset never
// over-reaches to a current-schema config.

describe('rules schema v5 — halved supply dial (AH-0MW3MLRHL000DKPM)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('defaults the supply dial to 0.09 / 0.025 and turns the asteroid roll off', () => {
    expect(DEFAULT_POWER_UP_DROP_CHANCE_AT_LEVEL_1).toBe(0.09);
    expect(DEFAULT_POWER_UP_DROP_CHANCE_AT_MAX_LEVEL).toBe(0.025);
    expect(DEFAULT_ASTEROID_EXTRA_LIFE_DROP_CHANCE).toBe(0);

    const loaded = scalingRules(loadRules());
    expect(loaded.powerUpDropChanceAtLevel1).toBe(0.09);
    expect(loaded.powerUpDropChanceAtMaxLevel).toBe(0.025);
    expect(loadRules().asteroidExtraLifeDropChance).toBe(0);
  });

  it('migrates a version-4 blob that stored the old 0.18 / 0.05 / 0.05 dial', () => {
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({
        version: 4,
        powerUpSpawnInterval: 3,
        powerUpDropChanceAtLevel1: 0.18,
        powerUpDropChanceAtMaxLevel: 0.05,
        asteroidExtraLifeDropChance: 0.05,
      }),
    );

    const loaded = loadRules();
    expect(scalingRules(loaded).powerUpDropChanceAtLevel1).toBe(0.09);
    expect(scalingRules(loaded).powerUpDropChanceAtMaxLevel).toBe(0.025);
    expect(loaded.asteroidExtraLifeDropChance).toBe(0);
    // The v5 reset is scoped to the supply dial: unrelated stored rules and
    // the untouched Extra Life *weight* survive the migration.
    expect(loaded.powerUpSpawnInterval).toBe(3);
    expect(loaded.powerUpWeights.extra_life).toBe(DEFAULT_EXTRA_LIFE_WEIGHT);
  });

  it('keeps the tuned supply dial of a blob stamped version 5 (migration opt-out)', () => {
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({
        version: 5,
        powerUpDropChanceAtLevel1: 0.2,
        powerUpDropChanceAtMaxLevel: 0.1,
        asteroidExtraLifeDropChance: 0.4,
      }),
    );

    const loaded = loadRules();
    expect(scalingRules(loaded).powerUpDropChanceAtLevel1).toBe(0.2);
    expect(scalingRules(loaded).powerUpDropChanceAtMaxLevel).toBe(0.1);
    expect(loaded.asteroidExtraLifeDropChance).toBe(0.4);
  });

  it('keeps a designer-tuned supply dial round-tripped through saveRules', () => {
    // `saveRules` stamps the current version, so a config written by this
    // build is a current-schema config on the next load and must never be
    // reset — the migration targets *older* blobs only.
    saveRules({
      ...DEFAULT_RULES,
      powerUpDropChanceAtLevel1: 0.2,
      powerUpDropChanceAtMaxLevel: 0.1,
      asteroidExtraLifeDropChance: 0.4,
    });

    const loaded = loadRules();
    expect(scalingRules(loaded).powerUpDropChanceAtLevel1).toBe(0.2);
    expect(scalingRules(loaded).powerUpDropChanceAtMaxLevel).toBe(0.1);
    expect(loaded.asteroidExtraLifeDropChance).toBe(0.4);
  });
});

describe('gym-only recharge overrides (AH-0MV82IAYG000WS8B)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('defaults both overrides to null, so gameplay stays level-derived', () => {
    expect(DEFAULT_PHASE_RECHARGE_OVERRIDE_SECONDS).toBeNull();
    expect(DEFAULT_TELEPORT_RECHARGE_OVERRIDE_SECONDS).toBeNull();
    expect(DEFAULT_RULES.phaseRechargeOverrideSeconds).toBeNull();
    expect(DEFAULT_RULES.teleportRechargeOverrideSeconds).toBeNull();
    expect(loadRules().phaseRechargeOverrideSeconds).toBeNull();
    expect(loadRules().teleportRechargeOverrideSeconds).toBeNull();
  });

  it('round-trips persisted override seconds through saveRules/loadRules', () => {
    saveRules({
      ...DEFAULT_RULES,
      phaseRechargeOverrideSeconds: 8.5,
      teleportRechargeOverrideSeconds: 42,
    });

    const loaded = loadRules();
    expect(loaded.phaseRechargeOverrideSeconds).toBe(8.5);
    expect(loaded.teleportRechargeOverrideSeconds).toBe(42);
  });

  it('keeps each override independent of the other', () => {
    saveRules({ ...DEFAULT_RULES, phaseRechargeOverrideSeconds: 12 });
    expect(loadRules().phaseRechargeOverrideSeconds).toBe(12);
    expect(loadRules().teleportRechargeOverrideSeconds).toBeNull();
  });

  it('coerces absent, null, non-numeric and non-positive values to null', () => {
    // Absent key (a pre-feature blob) → null, no migration needed.
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ version: RULES_SCHEMA_VERSION, powerUpSpawnInterval: 5 }),
    );
    let loaded = loadRules();
    expect(loaded.phaseRechargeOverrideSeconds).toBeNull();
    expect(loaded.teleportRechargeOverrideSeconds).toBeNull();

    // Explicit null → null.
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({
        version: RULES_SCHEMA_VERSION,
        phaseRechargeOverrideSeconds: null,
        teleportRechargeOverrideSeconds: null,
      }),
    );
    loaded = loadRules();
    expect(loaded.phaseRechargeOverrideSeconds).toBeNull();
    expect(loaded.teleportRechargeOverrideSeconds).toBeNull();

    // Corrupt values → null rather than a NaN/negative recharge time.
    window.localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({
        version: RULES_SCHEMA_VERSION,
        phaseRechargeOverrideSeconds: 'fast',
        teleportRechargeOverrideSeconds: -3,
      }),
    );
    loaded = loadRules();
    expect(loaded.phaseRechargeOverrideSeconds).toBeNull();
    expect(loaded.teleportRechargeOverrideSeconds).toBeNull();
  });
});
