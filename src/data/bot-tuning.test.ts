/**
 * Bundled bot-tuning baseline file tests (AH-0MV9LCWVI002TOK7 — subtask of
 * AH-0MV9GZD2C005IIU3).
 *
 * Verifies the Git-tracked `src/data/bot-tuning.json` baseline: it exists,
 * parses as valid JSON, matches the exported store shape
 * `{ version, current, configs }`, carries a `Default`-named entry with the
 * shipped tuning values, and round-trips through the Bot Tuning gym's Export
 * output (`serialiseBotTuningState()`) so the tune → Export → commit → build
 * refresh workflow preserves the shipped tuning.
 *
 * It also pins the **curated promo presets** added for the promo-video
 * catalogue (AH-0MVSDM5T1007KBB8): each preset is a sparse override map,
 * `coerceTuningValues` completes it deterministically, every preset differs
 * from `Default` in its documented tuning key, its values stay inside the
 * gym's slider bounds, and every `preset` a registered promo scenario names
 * actually exists in the bundled state.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { CAPTURE_SCENARIOS } from '../../scripts/capture-scenarios.mjs';
import {
  BOT_TUNING_NUMERIC_FIELDS,
  BOT_TUNING_TOGGLES,
  coerceTuningValues,
  defaultBotTuningValues,
  type BotTuningValues,
} from '../ai/tuningFields';
import {
  BOT_TUNING_SCHEMA_VERSION,
  DEFAULT_BOT_TUNING_NAME,
  resetBotTuningStore,
  serialiseBotTuningState,
} from '../core/botTuningStore';
import { COMPETENT_BOT_TUNABLES } from '../ai/framework/competent/tunables';
import { BOT_HUMAN_INPUT_TUNABLES } from '../ai/botHumanLike';
import { parseBotTuningStateBlob } from '../core/botTuningSchema';

/**
 * The curated promo presets and their documented intent.
 *
 * `distinguishingKey` is the tuning key each preset was authored to move away
 * from `Default`; the tests use it as the objective proof that the preset is
 * meaningfully distinct (AC2) rather than a renamed copy of `Default`.
 */
const CURATED_PRESETS = [
  {
    name: 'aggressive-hunter',
    intent: 'Close-range hunter: picks fights sooner, seeks enemies across the whole screen.',
    distinguishingKey: 'enemySeekRange',
  },
  {
    name: 'cautious-collector',
    intent: 'Collection-first: long mineral/life/power-up reach, wider danger margin.',
    distinguishingKey: 'mineralSeekRange',
  },
  {
    name: 'evasive',
    intent: 'Survival-first: high avoid priority, wide threat radius, more retreat space.',
    distinguishingKey: 'dangerMargin',
  },
  {
    name: 'glass-cannon',
    intent: 'All-out offence: tight engagement range and low clearance weight.',
    distinguishingKey: 'engagementRange',
  },
  {
    name: 'relentless-hunter',
    intent: 'Promo hook: hunts across the screen with a wide threat bubble and retreat room.',
    distinguishingKey: 'enemyBase',
  },
  {
    name: 'barrage-dodger',
    intent: 'Promo crossfire: survival above all against a wide orbital threat bubble.',
    distinguishingKey: 'threatRadius',
  },
  {
    name: 'cordon-breaker',
    intent: 'Promo cordon: kites the player-targeting duo at long standoff range.',
    distinguishingKey: 'reverseRetreatRange',
  },
  {
    name: 'gauntlet-runner',
    intent: 'Promo finale: outlasts the every-showcase gauntlet between dense waves.',
    distinguishingKey: 'survivalBase',
  },
] as const;

function readBotTuningFile(): string {
  return readFileSync(resolve(__dirname, 'bot-tuning.json'), 'utf8');
}

/** The store's fresh-state serialisation (no localStorage interference). */
function freshExportBlob(): string {
  resetBotTuningStore();
  window.localStorage.clear();
  return serialiseBotTuningState();
}

type RawConfig = { name: string; values: unknown };

/** The configs as authored in the committed file (sparse overrides preserved). */
function rawConfigs(): RawConfig[] {
  return (JSON.parse(readBotTuningFile()) as { configs: RawConfig[] }).configs;
}

/** The `Default` values the store serves, fully coerced. */
function defaultValues(): BotTuningValues {
  const raw = rawConfigs().find((config) => config.name === DEFAULT_BOT_TUNING_NAME);
  if (raw === undefined) throw new Error('bundled baseline has no Default config');
  return coerceTuningValues(raw.values);
}

/** Coerced values of one authored preset. */
function coercedPreset(name: string): BotTuningValues {
  const raw = rawConfigs().find((config) => config.name === name);
  if (raw === undefined) throw new Error(`bundled baseline has no "${name}" preset`);
  return coerceTuningValues(raw.values);
}

describe('bot-tuning.json bundled baseline (AH-0MV9LCWVI002TOK7)', () => {
  it('exists and parses as valid JSON', () => {
    const raw = readBotTuningFile();
    expect(() => JSON.parse(raw)).not.toThrow();
  });

  it('matches the exported store shape { version, current, configs }', () => {
    const parsed = JSON.parse(readBotTuningFile()) as {
      version: unknown;
      current: unknown;
      configs: unknown;
    };
    expect(parsed.version).toBe(BOT_TUNING_SCHEMA_VERSION);
    expect(parsed.current).toBe(DEFAULT_BOT_TUNING_NAME);
    expect(Array.isArray(parsed.configs)).toBe(true);
  });

  it('carries a Default-named entry with valid shipped tuning values', () => {
    const parsed = JSON.parse(readBotTuningFile()) as {
      configs: Array<{ name: string; values: unknown }>;
    };
    const def = parsed.configs.find((c) => c.name === DEFAULT_BOT_TUNING_NAME);
    expect(def).toBeDefined();
    // Deliberately NOT pinned to the factory defaults: the committed baseline
    // is meant to carry the *tuned* Bot definitions (AH-0MV9GZD2C005IIU3), and
    // pinning it here would reject the very Export → commit refresh workflow
    // AC4 requires. Assert instead that the values are a valid tuning map the
    // store accepts (coerceTuningValues is the store's validation surface).
    const groups = def!.values as Record<string, unknown>;
    expect(typeof groups['competent']).toBe('object');
    expect(typeof groups['human']).toBe('object');
    const coerced = coerceTuningValues(def!.values);
    expect(coerced.competent['mineralSeekRange']).toBeTypeOf('number');
    expect(coerced.human['skill']).toBeTypeOf('number');
  });

  it('round-trips through the store Export with identical coerced values', () => {
    // The committed file authors presets as sparse overrides, while the store
    // Export writes every configuration fully coerced; the two blobs must
    // still describe exactly the same tuning state.
    const exported = parseBotTuningStateBlob(freshExportBlob());
    const committed = parseBotTuningStateBlob(readBotTuningFile());
    expect(exported).not.toBeNull();
    expect(committed).not.toBeNull();
    expect(exported).toEqual(committed);
  });

  it('ends with a trailing newline', () => {
    expect(readBotTuningFile()).toMatch(/\n$/);
  });
});

describe('shipped Default preset turn-press cadence (AH-0MXLSTZFM0086W20 AC5)', () => {
  it('carries the human-plausible turn cadence and the wider travel deadband', () => {
    const human = defaultValues().human;
    expect(human['turnPressMinMs']).toBe(120);
    expect(human['turnPressMaxMs']).toBe(180);
    expect(human['turnCooldownMs']).toBe(100);
    expect(human['alignmentToleranceRad']).toBeCloseTo(0.26, 6);
    // The reversal hysteresis stays put so the acceptance band is 0.26 rad with
    // a 0.51 rad reversal margin.
    expect(human['turnHysteresisRad']).toBeCloseTo(0.25, 6);
  });

  it('authors the new knobs in the committed baseline (not only via coercion)', () => {
    const raw = rawConfigs().find(
      (config) => config.name === DEFAULT_BOT_TUNING_NAME,
    );
    const authored = (raw?.values as { human?: Record<string, unknown> })?.human ?? {};
    expect(authored['turnPressMinMs']).toBe(120);
    expect(authored['turnPressMaxMs']).toBe(180);
    expect(authored['turnCooldownMs']).toBe(100);
    expect(authored['alignmentToleranceRad']).toBeCloseTo(0.26, 6);
  });
});

describe('shipped Default preset retro release debounce (AH-0MY8QWOC5008EEMH)', () => {
  it('authors a human release window in the committed Default baseline', () => {
    const raw = rawConfigs().find(
      (config) => config.name === DEFAULT_BOT_TUNING_NAME,
    );
    const authored = (raw?.values as { human?: Record<string, unknown> })?.human ?? {};
    // The compiled defaults are 0 (inert); the shipped preset carries the two
    // human retro limits: the release window that keeps the retro key down
    // through a brief brake-request dropout, and the re-press gap that keeps a
    // release from reading as a one-frame blink.
    expect(authored['reverseReleaseHoldMs']).toBe(250);
    expect(authored['reverseCooldownMs']).toBe(150);
    expect(defaultValues().human['reverseReleaseHoldMs']).toBe(250);
    expect(defaultValues().human['reverseCooldownMs']).toBe(150);
  });
});

describe('shipped Default preset hazard kite burst (AH-0MY8QWVK20045ADQ)', () => {
  it('bounds the hazard-driven kite in the committed Default baseline', () => {
    const raw = rawConfigs().find(
      (config) => config.name === DEFAULT_BOT_TUNING_NAME,
    );
    const authored =
      (raw?.values as { competent?: Record<string, unknown> })?.competent ?? {};
    // The compiled default is 0 (the unlimited pre-change kite, so every
    // pinned pre-change fixture stays byte-identical); the shipped preset
    // bounds one hazard-driven kite correction to a deliberate half-second
    // burst.
    expect(authored['reverseKiteBurstMs']).toBe(500);
    expect(defaultValues().competent['reverseKiteBurstMs']).toBe(500);
  });
});

describe('store Export surface (AH-0MWW4UK5M009Q36R)', () => {
  /** The exported store state, parsed exactly as the store reads it back. */
  function exportedState() {
    const state = parseBotTuningStateBlob(freshExportBlob());
    if (state === null) throw new Error('the store Export blob did not parse');
    return state;
  }

  it('exports every registered numeric field and toggle for every config', () => {
    // The Export is what a designer commits back as the bundled baseline, so it
    // must always carry the **complete** registry surface. A field added to the
    // gym but missing from the store's coercion would silently disappear from
    // the exported file and the round-trip would drift from the committed one
    // (AH-0MWW4UK5M009Q36R: the holdFire* knobs vanished this way).
    const state = exportedState();
    for (const config of state.configs) {
      for (const field of BOT_TUNING_NUMERIC_FIELDS) {
        expect(
          typeof config.values[field.group][field.key],
          `${config.name}.${field.key} must survive the Export as a number`,
        ).toBe('number');
      }
      for (const toggle of BOT_TUNING_TOGGLES) {
        expect(
          typeof config.values[toggle.group][toggle.key],
          `${config.name}.${toggle.key} must survive the Export as a boolean`,
        ).toBe('boolean');
      }
    }
  });

  it('exports the hold-fire knobs the committed Default baseline authors', () => {
    // The three holdFire* keys (AH-0MWW2PFU8001J0PM) are authored in the
    // committed baseline; the Export must reproduce them with identical values
    // instead of dropping them from the coerced state.
    const state = exportedState();
    const def = state.configs.find((config) => config.name === DEFAULT_BOT_TUNING_NAME);
    expect(def).toBeDefined();
    const committed = rawConfigs().find(
      (config) => config.name === DEFAULT_BOT_TUNING_NAME,
    )!;
    const authored = (committed.values as { competent: Record<string, unknown> }).competent;
    for (const key of [
      'holdFireEnabled',
      'holdFireHorizonSeconds',
      'holdFireLineRadiusPx',
    ]) {
      expect(authored[key], `Default must author ${key}`).toBeDefined();
      expect(
        def!.values.competent[key],
        `the Export must carry ${key} with the authored value`,
      ).toBe(authored[key]);
    }
  });
});

describe('motion-model knobs in the bundled baseline (AH-0MWM0CCJE000AANE)', () => {
  const CLASSES = ['chaser', 'diver', 'patroller', 'formation', 'roamer'] as const;

  /** The authored (not coerced) competent map of the `Default` config. */
  function authoredDefaultCompetent(): Record<string, unknown> {
    const raw = rawConfigs().find((config) => config.name === DEFAULT_BOT_TUNING_NAME);
    if (raw === undefined) throw new Error('bundled baseline has no Default config');
    return (raw.values as { competent: Record<string, unknown> }).competent;
  }

  it('authors the motion-model toggle and every per-class horizon multiplier at their shipped defaults', () => {
    // Read the **authored** values, not the coerced ones: coerceTuningValues
    // fills missing keys from the code defaults, so only an explicit entry
    // proves the bundled file itself cannot drift from them.
    const competent = authoredDefaultCompetent();
    const scale = COMPETENT_BOT_TUNABLES.hazardClassHorizonScale;
    for (const movementClass of CLASSES) {
      const key = `hazardClassHorizonScale.${movementClass}`;
      expect(competent[key], `Default must author ${key}`).toBe(scale[movementClass]);
    }
    expect(competent['hazardMotionModelEnabled']).toBe(
      COMPETENT_BOT_TUNABLES.hazardMotionModelEnabled,
    );
  });

  it('keeps every authored motion-model value inside the gym slider bounds', () => {
    const competent = authoredDefaultCompetent();
    const keys = [
      ...CLASSES.map((movementClass) => `hazardClassHorizonScale.${movementClass}`),
    ];
    for (const key of keys) {
      const field = BOT_TUNING_NUMERIC_FIELDS.find((candidate) => candidate.key === key);
      expect(field, `${key} is not registered in the gym`).toBeDefined();
      const value = competent[key];
      expect(typeof value).toBe('number');
      expect(value as number).toBeGreaterThanOrEqual(field!.min);
      expect(value as number).toBeLessThanOrEqual(field!.max);
    }
    const toggle = BOT_TUNING_TOGGLES.find(
      (candidate) => candidate.key === 'hazardMotionModelEnabled',
    );
    expect(toggle).toBeDefined();
    expect(typeof competent['hazardMotionModelEnabled']).toBe('boolean');
  });
});

describe('adaptive aim error knobs in the bundled baseline (AH-0MWR057Q8004PBOD AC4)', () => {
  it('authors the three adaptive aim-error knobs in every shipped config', () => {
    // Every config is seeded explicitly, not left to the code defaults, so a
    // shipped preset cannot silently open with a different learn-to-aim feel.
    const defaults = defaultBotTuningValues();
    for (const config of rawConfigs()) {
      const human = (config.values as { human: Record<string, unknown> }).human;
      expect(human, `${config.name} has no human block`).toBeDefined();
      expect(typeof human['aimErrorRad'], `${config.name}.aimErrorRad`).toBe(
        'number',
      );
      expect(human['aimErrorDecay'], `${config.name}.aimErrorDecay`).toBe(
        BOT_HUMAN_INPUT_TUNABLES.aimErrorDecay,
      );
      expect(
        human['aimErrorResetDistance'],
        `${config.name}.aimErrorResetDistance`,
      ).toBe(BOT_HUMAN_INPUT_TUNABLES.aimErrorResetDistance);
      const rad = human['aimErrorRad'] as number;
      expect(rad).toBeGreaterThanOrEqual(0);
      expect(rad).toBeLessThanOrEqual(0.5);
      // The curated recording presets pin the adaptive error off so their
      // seed-tuned promo runs stay byte-identical to the pre-adaptive
      // behaviour (no draw at 0); only the shipped gameplay Default carries
      // the live error.
      if (config.name !== 'Default') {
        expect(rad, `${config.name} must pin aimErrorRad off`).toBe(0);
      }
    }
    // The shipped game config carries the live, deliberately imperfect error.
    const def = rawConfigs().find((config) => config.name === 'Default');
    const human = (def!.values as { human: Record<string, unknown> }).human;
    expect(human['aimErrorRad']).toBe(BOT_HUMAN_INPUT_TUNABLES.aimErrorRad);
    expect(defaults.human['aimErrorRad']).toBe(
      BOT_HUMAN_INPUT_TUNABLES.aimErrorRad,
    );
  });
});

describe('curated promo bot-tuning presets (AH-0MVSDM5T1007KBB8)', () => {
  it('ships Default plus at least four curated presets, all uniquely named and documented', () => {
    const names = rawConfigs().map((config) => config.name);
    expect(names).toContain(DEFAULT_BOT_TUNING_NAME);
    for (const preset of CURATED_PRESETS) expect(names).toContain(preset.name);
    expect(names.length).toBeGreaterThanOrEqual(CURATED_PRESETS.length + 1);
    expect(new Set(names).size).toBe(names.length);
    // Every shipped preset carries a documented one-liner here (and in
    // docs/BOT_FRAMEWORK.md), so an undocumented preset cannot slip in.
    const documented = new Set<string>(CURATED_PRESETS.map((preset) => preset.name));
    const shipped = names.filter((name) => name !== DEFAULT_BOT_TUNING_NAME);
    for (const name of shipped) {
      expect(documented.has(name), `preset "${name}" is not documented`).toBe(true);
    }
  });

  it('authors every preset as a sparse override map, not a copy of Default', () => {
    const fullKeyCount =
      BOT_TUNING_NUMERIC_FIELDS.length + BOT_TUNING_TOGGLES.length;
    for (const preset of CURATED_PRESETS) {
      const raw = rawConfigs().find((config) => config.name === preset.name)!;
      const groups = raw.values as Record<string, Record<string, unknown>>;
      const authoredKeys = Object.values(groups).reduce(
        (total, group) => total + Object.keys(group).length,
        0,
      );
      // Sparse by construction: only the keys that differ from Default are
      // authored, so the file stays small and readable. A dev-server
      // "Save to repo" rewrites every config fully coerced — re-sparsify the
      // presets (keep only the keys that differ from Default) before
      // committing so this authored-data contract holds.
      expect(authoredKeys).toBeGreaterThan(0);
      expect(authoredKeys).toBeLessThan(fullKeyCount);
      expect(coerceTuningValues(raw.values)).not.toEqual(defaultValues());
    }
  });

  it('coerces every preset deterministically to the complete tuning surface', () => {
    for (const preset of CURATED_PRESETS) {
      const first = coercedPreset(preset.name);
      const second = coerceTuningValues(
        rawConfigs().find((config) => config.name === preset.name)!.values,
      );
      expect(second).toEqual(first);
      for (const field of BOT_TUNING_NUMERIC_FIELDS) {
        expect(typeof first[field.group][field.key], `${preset.name}.${field.key}`).toBe(
          'number',
        );
      }
      for (const toggle of BOT_TUNING_TOGGLES) {
        expect(typeof first[toggle.group][toggle.key], `${preset.name}.${toggle.key}`).toBe(
          'boolean',
        );
      }
    }
  });

  it('differs from Default in its documented tuning key (and is not a duplicate)', () => {
    const defaults = defaultValues();
    for (const preset of CURATED_PRESETS) {
      const values = coercedPreset(preset.name);
      const field = BOT_TUNING_NUMERIC_FIELDS.find(
        (candidate) => candidate.key === preset.distinguishingKey,
      );
      expect(field, `${preset.name} names an undeclared tuning key`).toBeDefined();
      expect(
        values[field!.group][preset.distinguishingKey],
        `${preset.name} (${preset.intent}) should move ${preset.distinguishingKey} away from Default`,
      ).not.toBe(defaults[field!.group][preset.distinguishingKey]);
    }
  });

  it('keeps every preset value inside the gym slider bounds', () => {
    for (const preset of CURATED_PRESETS) {
      const values = coercedPreset(preset.name);
      for (const field of BOT_TUNING_NUMERIC_FIELDS) {
        const value = values[field.group][field.key];
        expect(typeof value).toBe('number');
        expect(value as number).toBeGreaterThanOrEqual(field.min);
        expect(value as number).toBeLessThanOrEqual(field.max);
      }
    }
  });

  it('defines every preset a registered promo scenario references (AC2)', () => {
    const names = new Set(rawConfigs().map((config) => config.name));
    const promoScenarios = CAPTURE_SCENARIOS.filter(
      (scenario) => scenario.kind === 'promo',
    );
    for (const scenario of promoScenarios) {
      expect(names.has(scenario.preset), `${scenario.name} -> ${scenario.preset}`).toBe(
        true,
      );
    }
    // Prove the lookup is a real gate rather than a vacuous loop while the
    // promo catalogue is still empty: an unknown preset name is rejected.
    expect(names.has('no-such-preset')).toBe(false);
  });
});

describe('oscillation-damping knobs in the bundled baseline (AH-0MWT4BBYO0085CN8)', () => {
  it('turns the aim damping on in the shipped Default preset, off elsewhere', () => {
    const configs = rawConfigs();
    const def = configs.find((config) => config.name === DEFAULT_BOT_TUNING_NAME);
    expect(def).toBeDefined();
    const defaults = defaultBotTuningValues();
    // The compiled factory defaults are off, so every harness that flies them
    // is byte-identical to its pre-change baseline.
    expect(defaults.human['aimDampingEnabled']).toBe(false);
    expect(defaults.competent['engagementRangeHysteresis']).toBe(0);
    // The shipped gameplay preset is the configuration the producer plays: it
    // carries the damping and the standoff hysteresis.
    const defHuman = (def!.values as { human: Record<string, unknown> }).human;
    const defCompetent = (
      def!.values as { competent: Record<string, unknown> }
    ).competent;
    expect(defHuman['aimDampingEnabled']).toBe(true);
    expect(defHuman['aimTurnHoldMs']).toBeTypeOf('number');
    expect(defHuman['aimTurnHoldMs'] as number).toBeGreaterThan(0);
    expect(defCompetent['engagementRangeHysteresis']).toBeTypeOf('number');
    expect(defCompetent['engagementRangeHysteresis'] as number).toBeGreaterThan(0);
    // The curated recording presets stay damping-off so their seed-tuned
    // recordings are unchanged.
    for (const config of configs) {
      if (config.name === DEFAULT_BOT_TUNING_NAME) continue;
      const human = (config.values as { human?: Record<string, unknown> }).human;
      if (!human) continue;
      expect(
        human['aimDampingEnabled'] ?? false,
        `${config.name} must not silently enable aim damping`,
      ).toBe(false);
    }
  });

  it('keeps the new knobs inside their gym bounds', () => {
    const bounds = [...BOT_TUNING_NUMERIC_FIELDS];
    const def = rawConfigs().find((c) => c.name === DEFAULT_BOT_TUNING_NAME)!;
    const coerced = coerceTuningValues(def.values);
    for (const field of bounds) {
      const value = coerced[field.group][field.key];
      if (value === undefined) continue;
      expect(typeof value).toBe('number');
      expect(value as number).toBeGreaterThanOrEqual(field.min);
      expect(value as number).toBeLessThanOrEqual(field.max);
    }
  });
});

describe('fire-discipline tuning field (AH-0MX5DHSYB004ZYXR)', () => {
  it('ships the discipline off in every preset (fire like a player)', () => {
    // The producer requires the demo bot to fire on the same beat a player
    // holding the trigger gets (AH-0MX5DHSYB004ZYXR), so the discipline stays
    // off everywhere — the hit-rate target was lowered instead.
    const exported = parseBotTuningStateBlob(freshExportBlob());
    expect(exported).not.toBeNull();
    for (const config of exported!.configs) {
      expect(
        config.values.competent.fireDisciplineEnabled,
        `${config.name} must ship the fire discipline off`,
      ).toBe(false);
    }

    // The committed Default baseline authors the field explicitly as false.
    const committedDefault = rawConfigs().find(
      (config) => config.name === DEFAULT_BOT_TUNING_NAME,
    )!;
    expect(
      (committedDefault.values as { competent: Record<string, unknown> }).competent[
        'fireDisciplineEnabled'
      ],
    ).toBe(false);
  });

  it('falls absent field back to off (corrupt-safe for older stores)', () => {
    // A blob written before the field existed: coerce fills the shipped
    // default, so a pre-change localStorage config keeps working and fires
    // like a player.
    const coerced = coerceTuningValues({
      competent: { mineralSeekRange: 250 },
      human: {},
    });
    expect(coerced.competent.fireDisciplineEnabled).toBe(false);
  });
});

describe('sweep/patrol knobs in the bundled baseline (AH-0MX8U1T4T006UYOG)', () => {
  it('authors the sweep knobs at the compiled defaults, so gym and game agree', () => {
    // The idle-time sweep replaced the old idle-at-centre fallback. The gym
    // seeds its sliders from `defaultBotTuningValues()` (the compiled
    // tunables) while the game flies the bundled `Default` preset, so the
    // authored preset must carry the same values — otherwise the two surfaces
    // would silently diverge on how wide/fast the patrol is (AC4).
    const def = rawConfigs().find(
      (config) => config.name === DEFAULT_BOT_TUNING_NAME,
    );
    expect(def).toBeDefined();
    const authored = (def!.values as { competent: Record<string, unknown> })
      .competent;
    for (const key of ['patrolRadius', 'patrolAngularSpeed'] as const) {
      expect(authored[key], `Default must author ${key}`).toBe(
        COMPETENT_BOT_TUNABLES[key],
      );
    }
    // The shipped sweep is real motion, not a disguised idle posture.
    expect(COMPETENT_BOT_TUNABLES.patrolRadius).toBeGreaterThan(0);
    expect(COMPETENT_BOT_TUNABLES.patrolAngularSpeed).toBeGreaterThan(0);
  });
});

describe('lifecycle patrol in the bundled baseline (AH-0MX8U1UHA008Y0OQ)', () => {
  it('ships the patrol off in the compiled defaults and on in Default', () => {
    // The compiled factory defaults stay off so every pre-change measurement
    // (activity, aim-accuracy, engagement, oscillation, gym parity) is
    // byte-identical; the shipped gameplay preset turns the posture on, so the
    // game and the gym fly the lifecycle patrol.
    const defaults = defaultBotTuningValues();
    expect(defaults.competent['lifecyclePatrolEnabled']).toBe(false);
    expect(COMPETENT_BOT_TUNABLES.lifecyclePatrolEnabled).toBe(false);

    const def = rawConfigs().find(
      (config) => config.name === DEFAULT_BOT_TUNING_NAME,
    );
    expect(def).toBeDefined();
    const authored = (def!.values as { competent: Record<string, unknown> })
      .competent;
    expect(authored['lifecyclePatrolEnabled']).toBe(true);
  });

  it('coerces the toggle for every preset and round-trips it through Export', () => {
    const exported = parseBotTuningStateBlob(freshExportBlob());
    expect(exported).not.toBeNull();
    for (const config of exported!.configs) {
      expect(
        typeof config.values.competent.lifecyclePatrolEnabled,
        `${config.name} must export the lifecycle toggle`,
      ).toBe('boolean');
    }
    const def = exported!.configs.find(
      (config) => config.name === DEFAULT_BOT_TUNING_NAME,
    )!;
    expect(def.values.competent.lifecyclePatrolEnabled).toBe(true);
  });
});

describe('committed-course bearing knob in the bundled baseline (AH-0MXROBEEW009EF79)', () => {
  it('authors the knob on in the shipped Default preset (compiled default off)', () => {
    const raw = rawConfigs().find(
      (config) => config.name === DEFAULT_BOT_TUNING_NAME,
    );
    const competent = (raw?.values as { competent?: Record<string, unknown> })
      ?.competent;
    // The compiled default is the 0 kill switch so pre-change harnesses stay
    // byte-identical; the shipped game preset turns the seam carry on.
    expect(COMPETENT_BOT_TUNABLES.committedBearingToleranceRad).toBe(0);
    expect(competent?.committedBearingToleranceRad).toBeGreaterThan(0);
  });

  it('loads a saved config that predates the knob at the compiled default', () => {
    // Simulate an older Save-to-repo file whose competent map lacks the knob.
    const raw = rawConfigs().find(
      (config) => config.name === DEFAULT_BOT_TUNING_NAME,
    )!;
    const values = { ...(raw.values as Record<string, Record<string, unknown>>) };
    const competent = { ...values.competent };
    delete competent.committedBearingToleranceRad;
    const coerced = coerceTuningValues({
      ...values,
      competent,
    } as BotTuningValues);
    expect(coerced.competent['committedBearingToleranceRad']).toBe(
      COMPETENT_BOT_TUNABLES.committedBearingToleranceRad,
    );
    expect(coerced.competent['committedBearingToleranceRad']).toBe(0);
  });
});
