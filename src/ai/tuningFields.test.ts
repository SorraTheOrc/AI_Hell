/**
 * AH-0MV4D7LAD009XYR0 — bot-tuning field registry.
 *
 * The registry is the gym's designer-facing surface: every slider/toggle maps
 * to one entry here, and it must faithfully read the shipped defaults from the
 * competent tunables / human-input tunables (including the nested
 * `commitment.*` and `world.*` overrides) and reconstruct them for the brain.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BOT_TUNING_NUMERIC_FIELDS,
  BOT_TUNING_TOGGLES,
  coerceTuningValues,
  defaultBotTuningValues,
  readTuningBoolean,
  readTuningNumber,
  toCompetentOverrides,
  toHumanOverrides,
  writeTuningBoolean,
  writeTuningNumber,
} from './tuningFields';
import { COMPETENT_BOT_TUNABLES, resolveCompetentTunables } from './framework/competent/tunables';
import { createCompetentBotBrain } from './framework/competent';
import { makeSnapshot } from './framework/testFixtures';
import { BOT_HUMAN_INPUT_TUNABLES } from './botHumanLike';
import { BOT_WORLD_TUNABLES } from './framework/worldModel';
import { PLAYER_BULLET_SPEED } from '../core/constants';

/** The compiled-default lifecycle-patrol toggle (AH-0MX8U1UHA008Y0OQ). */
const COMPILED_DEFAULT_LIFECYCLE = COMPETENT_BOT_TUNABLES.lifecyclePatrolEnabled;

/** Looks a spec up by its flat key. */
function numericField(key: string) {
  const field = BOT_TUNING_NUMERIC_FIELDS.find((entry) => entry.key === key);
  if (!field) throw new Error(`missing numeric field ${key}`);
  return field;
}

describe('bot tuning fields (AH-0MV4D7LAD009XYR0)', () => {
  it('exposes at least one control per tunable group', () => {
    const competent = BOT_TUNING_NUMERIC_FIELDS.filter((f) => f.group === 'competent');
    const human = BOT_TUNING_NUMERIC_FIELDS.filter((f) => f.group === 'human');
    expect(competent.length).toBeGreaterThan(20);
    expect(human.length).toBeGreaterThan(5);
    expect(BOT_TUNING_TOGGLES.length).toBeGreaterThan(0);
  });

  it('seeds sliders from the shipped tunable defaults (including nested overrides)', () => {
    const values = defaultBotTuningValues();
    expect(readTuningNumber(values, numericField('mineralSeekRange'))).toBe(
      COMPETENT_BOT_TUNABLES.mineralSeekRange,
    );
    expect(readTuningNumber(values, numericField('engagementRange'))).toBe(
      COMPETENT_BOT_TUNABLES.engagementRange,
    );
    // Nested commitment override owned by the competent tunables.
    expect(readTuningNumber(values, numericField('commitment.minCommitSeconds'))).toBe(
      COMPETENT_BOT_TUNABLES.commitment.minCommitSeconds,
    );
    // Nested world override falls back to the world-model defaults.
    expect(readTuningNumber(values, numericField('world.horizon'))).toBe(
      BOT_WORLD_TUNABLES.horizon,
    );
    // Human-input cadence.
    expect(readTuningNumber(values, numericField('reactionTimeMs'))).toBe(
      BOT_HUMAN_INPUT_TUNABLES.reactionTimeMs,
    );
    expect(readTuningBoolean(values, BOT_TUNING_TOGGLES[0])).toBe(true);
  });

  it('round-trips writes, including nested and clamped values', () => {
    const values = defaultBotTuningValues();
    const field = numericField('commitment.switchMargin');
    writeTuningNumber(values, field, 1.25);
    expect(readTuningNumber(values, field)).toBe(1.25);
    // Out-of-range values clamp to the declared bounds.
    writeTuningNumber(values, field, 999);
    expect(readTuningNumber(values, field)).toBe(field.max);
    const toggle = BOT_TUNING_TOGGLES.find((t) => t.key === 'allowDown')!;
    writeTuningBoolean(values, toggle, true);
    expect(readTuningBoolean(values, toggle)).toBe(true);
  });

  it('reconstructs nested competent overrides for the brain', () => {
    const values = defaultBotTuningValues();
    values.competent['mineralSeekRange'] = 123;
    values.competent['commitment.switchMargin'] = 0.42;
    values.competent['world.horizon'] = 1.5;
    const overrides = toCompetentOverrides(values);
    expect(overrides.mineralSeekRange).toBe(123);
    expect(overrides.commitment?.switchMargin).toBe(0.42);
    expect(overrides.world?.horizon).toBe(1.5);
  });

  it('reconstructs flat human overrides for the governor', () => {
    const values = defaultBotTuningValues();
    values.human['reactionTimeMs'] = 500;
    const overrides = toHumanOverrides(values);
    expect(overrides.reactionTimeMs).toBe(500);
  });

  it('coerces partial/corrupt values onto the defaults', () => {
    const values = coerceTuningValues({
      competent: { mineralSeekRange: 250, bogus: 'nope', commitment: null },
      human: { reactionTimeMs: 999 },
    });
    expect(values.competent['mineralSeekRange']).toBe(250);
    expect(values.competent['bogus']).toBeUndefined();
    expect(values.human['reactionTimeMs']).toBe(999);
    // Missing fields keep their defaults.
    expect(values.competent['engagementRange']).toBe(COMPETENT_BOT_TUNABLES.engagementRange);
  });
});

describe('aim solve live physics fields (AH-0MWR04ZDU0005O8J AC2)', () => {
  it('exposes the ship shot-speed knob seeded at the compiled shot speed', () => {
    const values = defaultBotTuningValues();
    expect(readTuningNumber(values, numericField('shotSpeed'))).toBe(
      COMPETENT_BOT_TUNABLES.shotSpeed,
    );
    // The compiled default is the ship's own travelling-shot speed, not the
    // enemy-bullet tell constant.
    expect(COMPETENT_BOT_TUNABLES.shotSpeed).toBe(PLAYER_BULLET_SPEED);
    expect(COMPETENT_BOT_TUNABLES.shotSpeed).not.toBe(
      COMPETENT_BOT_TUNABLES.assumedBulletSpeed,
    );
  });

  it('describes assumedBulletSpeed as the enemy-bullet tell constant only', () => {
    const description = numericField('assumedBulletSpeed').description.toLowerCase();
    expect(description).toContain('enemy');
    expect(description).toContain('tell');
    // It is described as the enemy-fire tell constant, pointing the aim solve
    // at the ship's own live shot speed instead.
    expect(description).toContain('enemy-fire tell constant');
    expect(description).toContain('shotspeed');
  });

  it('documents the alignment term as live-derived with the constant as fallback', () => {
    const description = numericField('aimLeadAlignSeconds').description;
    expect(description).toContain('rotation model');
    expect(description).toContain('fallback');
    expect(description).toContain('AH-0MWR04ZDU0005O8J');
  });
});

describe('turn-press cadence knobs (AH-0MXLSTZFM0086W20 AC5)', () => {
  it('exposes turnPressMaxMs and turnCooldownMs in the human group', () => {
    const values = defaultBotTuningValues();
    const max = numericField('turnPressMaxMs');
    const cooldown = numericField('turnCooldownMs');
    expect(max.group).toBe('human');
    expect(cooldown.group).toBe('human');
    expect(readTuningNumber(values, max)).toBe(
      BOT_HUMAN_INPUT_TUNABLES.turnPressMaxMs,
    );
    expect(readTuningNumber(values, cooldown)).toBe(
      BOT_HUMAN_INPUT_TUNABLES.turnCooldownMs,
    );
  });

  it('keeps the knobs able to turn the band and the gap off', () => {
    const max = numericField('turnPressMaxMs');
    const cooldown = numericField('turnCooldownMs');
    // 0 is the documented "flat minimum" / "no gap" legacy setting, and the
    // upper bound must reach a human-plausible value.
    expect(max.min).toBe(0);
    expect(max.max).toBeGreaterThanOrEqual(180);
    expect(cooldown.min).toBe(0);
    expect(cooldown.max).toBeGreaterThanOrEqual(200);
  });

  it('round-trips both knobs into the governor overrides', () => {
    const values = defaultBotTuningValues();
    values.human['turnPressMaxMs'] = 240;
    values.human['turnCooldownMs'] = 140;
    const human = toHumanOverrides(values);
    expect(human.turnPressMaxMs).toBe(240);
    expect(human.turnCooldownMs).toBe(140);
  });
});

describe('retro release debounce knobs (AH-0MY8QWOC5008EEMH AC4)', () => {
  it('exposes both human retro limits in the human group at the compiled defaults', () => {
    const values = defaultBotTuningValues();
    for (const key of ['reverseReleaseHoldMs', 'reverseCooldownMs']) {
      const field = numericField(key);
      expect(field.group, key).toBe('human');
      // The compiled factory defaults are 0 (inert) so every harness that
      // flies the compiled defaults stays byte-identical; the shipped Default
      // preset carries the human limits.
      expect(readTuningNumber(values, field), key).toBe(0);
      expect(
        BOT_HUMAN_INPUT_TUNABLES[key as 'reverseReleaseHoldMs' | 'reverseCooldownMs'],
        key,
      ).toBe(0);
      // 0 stays available and the slider reaches a human-plausible value.
      expect(field.min, key).toBe(0);
      expect(field.max, key).toBeGreaterThanOrEqual(180);
      expect(field.description.toLowerCase(), key).toContain('cadence');
    }
  });

  it('round-trips both knobs into the governor overrides', () => {
    const values = defaultBotTuningValues();
    values.human['reverseReleaseHoldMs'] = 220;
    values.human['reverseCooldownMs'] = 140;
    const human = toHumanOverrides(values);
    expect(human.reverseReleaseHoldMs).toBe(220);
    expect(human.reverseCooldownMs).toBe(140);
  });
});

describe('hazard kite burst knob (AH-0MY8QWVK20045ADQ AC5)', () => {
  it('exposes the hazard-kite burst window at the compiled default', () => {
    const field = numericField('reverseKiteBurstMs');
    expect(field.group).toBe('competent');
    // 0 (inert) in the compiled factory defaults so every pinned pre-change
    // fixture stays byte-identical; the shipped Default preset sets the window.
    expect(COMPETENT_BOT_TUNABLES.reverseKiteBurstMs).toBe(0);
    expect(readTuningNumber(defaultBotTuningValues(), field)).toBe(0);
    expect(field.min).toBe(0);
    expect(field.max).toBeGreaterThanOrEqual(1000);
    expect(field.description.toLowerCase()).toContain('retro');
  });

  it('round-trips the burst window into the competent overrides', () => {
    const values = defaultBotTuningValues();
    writeTuningNumber(values, numericField('reverseKiteBurstMs'), 400);
    expect(toCompetentOverrides(values).reverseKiteBurstMs).toBe(400);
  });
});

describe('bot rotation skills knobs (AH-0MV1DUSM2005HL98 AC4)', () => {
  it('exposes the skill and aim-lead controls with shipped defaults', () => {
    const values = defaultBotTuningValues();
    expect(readTuningNumber(values, numericField('skill'))).toBe(
      BOT_HUMAN_INPUT_TUNABLES.skill,
    );
    expect(readTuningNumber(values, numericField('maxAimErrorRad'))).toBe(
      BOT_HUMAN_INPUT_TUNABLES.maxAimErrorRad,
    );
    expect(readTuningNumber(values, numericField('aimLeadAlignSeconds'))).toBe(
      COMPETENT_BOT_TUNABLES.aimLeadAlignSeconds,
    );
    expect(readTuningNumber(values, numericField('aimLeadIterations'))).toBe(
      COMPETENT_BOT_TUNABLES.aimLeadIterations,
    );
    const toggle = BOT_TUNING_TOGGLES.find((t) => t.key === 'aimLeadEnabled');
    expect(toggle).toBeDefined();
    expect(readTuningBoolean(values, toggle!)).toBe(true);
  });

  it('round-trips the new knobs into the brain and governor overrides', () => {
    const values = defaultBotTuningValues();
    values.competent['aimLeadEnabled'] = false;
    values.competent['aimLeadIterations'] = 5;
    values.human['skill'] = 0.25;
    values.human['maxAimErrorRad'] = 0.6;

    const competent = toCompetentOverrides(values);
    expect(competent.aimLeadEnabled).toBe(false);
    expect(competent.aimLeadIterations).toBe(5);
    const human = toHumanOverrides(values);
    expect(human.skill).toBe(0.25);
    expect(human.maxAimErrorRad).toBe(0.6);
  });

  it('keeps the new sliders inside sensible declared bounds', () => {
    // A designer must be able to dial skill to 0 and 1, and the aim error cap
    // must be able to reach zero (no error) and a meaningful maximum.
    const skill = numericField('skill');
    expect(skill.min).toBe(0);
    expect(skill.max).toBe(1);
    const maxError = numericField('maxAimErrorRad');
    expect(maxError.min).toBe(0);
    expect(maxError.max).toBeGreaterThan(0);
    const iterations = numericField('aimLeadIterations');
    expect(iterations.min).toBeGreaterThanOrEqual(1);
  });
});

describe('adaptive aim error knobs (AH-0MWR057Q8004PBOD AC4)', () => {
  it('exposes the three knobs with shipped defaults', () => {
    const values = defaultBotTuningValues();
    expect(readTuningNumber(values, numericField('aimErrorRad'))).toBe(
      BOT_HUMAN_INPUT_TUNABLES.aimErrorRad,
    );
    expect(readTuningNumber(values, numericField('aimErrorDecay'))).toBe(
      BOT_HUMAN_INPUT_TUNABLES.aimErrorDecay,
    );
    expect(readTuningNumber(values, numericField('aimErrorResetDistance'))).toBe(
      BOT_HUMAN_INPUT_TUNABLES.aimErrorResetDistance,
    );
    // The shipped error is small and positive: deliberately imperfect, not
    // accidentally wrong.
    expect(BOT_HUMAN_INPUT_TUNABLES.aimErrorRad).toBeGreaterThan(0);
    expect(BOT_HUMAN_INPUT_TUNABLES.aimErrorRad).toBeLessThanOrEqual(0.05);
  });

  it('round-trips the knobs into the governor overrides', () => {
    const values = defaultBotTuningValues();
    values.human['aimErrorRad'] = 0.12;
    values.human['aimErrorDecay'] = 0.25;
    values.human['aimErrorResetDistance'] = 140;

    const human = toHumanOverrides(values);
    expect(human.aimErrorRad).toBe(0.12);
    expect(human.aimErrorDecay).toBe(0.25);
    expect(human.aimErrorResetDistance).toBe(140);
  });

  it('keeps the knobs inside sensible declared bounds', () => {
    const values = defaultBotTuningValues();
    // The error can be disabled (0) or dialled to a meaningful maximum.
    const error = numericField('aimErrorRad');
    expect(error.min).toBe(0);
    expect(error.max).toBeGreaterThanOrEqual(0.2);
    expect(error.step).toBeGreaterThan(0);
    // The decay spans no-improvement (1) to instant-zero (0).
    const decay = numericField('aimErrorDecay');
    expect(decay.min).toBe(0);
    expect(decay.max).toBe(1);
    // A reposition can be immediate or a long repositioning leg.
    const reset = numericField('aimErrorResetDistance');
    expect(reset.min).toBe(0);
    expect(reset.max).toBeGreaterThanOrEqual(60);

    for (const field of [error, decay, reset]) {
      const shipped = BOT_HUMAN_INPUT_TUNABLES[
        field.key as 'aimErrorRad' | 'aimErrorDecay' | 'aimErrorResetDistance'
      ];
      expect(shipped).toBeGreaterThanOrEqual(field.min);
      expect(shipped).toBeLessThanOrEqual(field.max);
      writeTuningNumber(values, field, field.max + 10);
      expect(readTuningNumber(values, field)).toBe(field.max);
      writeTuningNumber(values, field, field.min - 10);
      expect(readTuningNumber(values, field)).toBe(field.min);
    }
  });

  it('describes all three knobs, including the disabled-at-0 semantics', () => {
    for (const key of ['aimErrorRad', 'aimErrorDecay', 'aimErrorResetDistance']) {
      const description = numericField(key).description;
      expect(description.length).toBeGreaterThan(0);
    }
    expect(numericField('aimErrorRad').description).toMatch(/0 disables/i);
    expect(numericField('aimErrorDecay').description).toMatch(/hit/i);
    expect(numericField('aimErrorResetDistance').description).toMatch(/torus/i);
  });
});

describe('bot tuning tooltip descriptions (AH-0MV4XGXVL001GSB2)', () => {
  it('gives every declared numeric field a non-empty description', () => {
    const missing = BOT_TUNING_NUMERIC_FIELDS.filter(
      (field) =>
        typeof field.description !== 'string' ||
        field.description.trim().length === 0,
    ).map((field) => field.key);
    expect(missing).toEqual([]);
  });

  it('gives every declared toggle a non-empty description', () => {
    const missing = BOT_TUNING_TOGGLES.filter(
      (toggle) =>
        typeof toggle.description !== 'string' ||
        toggle.description.trim().length === 0,
    ).map((toggle) => toggle.key);
    expect(missing).toEqual([]);
  });
});

describe('retired wallMargin tolerance (AH-0MVT2W3RS009ZB2X)', () => {
  it('exposes no wallMargin control', () => {
    expect(
      BOT_TUNING_NUMERIC_FIELDS.some((field) => field.key === 'wallMargin'),
    ).toBe(false);
  });

  it('still loads a legacy config that carries wallMargin, applying the rest', () => {
    // A config saved before the retirement still contains the field. Loading
    // must tolerate it (forward compatibility) and apply the remaining values.
    const legacy = {
      competent: {
        wallMargin: 120,
        dangerMargin: 88,
        engagementRange: 150,
      },
      human: {},
    };
    const values = coerceTuningValues(legacy);
    const overrides = toCompetentOverrides(values);

    expect(overrides.dangerMargin).toBe(88);
    expect(overrides.engagementRange).toBe(150);

    // The brain starts and decides without a fatal error or warning.
    const brain = createCompetentBotBrain({ tunables: overrides });
    expect(() =>
      brain.decide(
        makeSnapshot({ player: { x: 480, y: 270, vx: 0, vy: 0 } }),
        0.1,
      ),
    ).not.toThrow();
  });
});

describe('motion-model knobs (AH-0MWM0CCJE000AANE)', () => {
  const CLASSES = ['chaser', 'diver', 'patroller', 'formation', 'roamer'] as const;
  const scaleKey = (movementClass: string) => `hazardClassHorizonScale.${movementClass}`;

  function modelToggle() {
    const toggle = BOT_TUNING_TOGGLES.find(
      (candidate) => candidate.key === 'hazardMotionModelEnabled',
    );
    if (!toggle) throw new Error('missing toggle hazardMotionModelEnabled');
    return toggle;
  }

  it('exposes one horizon-scale slider per movement class and the model toggle', () => {
    for (const movementClass of CLASSES) {
      const field = numericField(scaleKey(movementClass));
      expect(field.group).toBe('competent');
    }
    expect(modelToggle().group).toBe('competent');
    // No per-class multiplier can be missed: every shipped class scale must be
    // designer-tunable, so the registry cannot drift from the tunables.
    expect(Object.keys(COMPETENT_BOT_TUNABLES.hazardClassHorizonScale).sort()).toEqual(
      [...CLASSES].sort(),
    );
  });

  it('seeds every motion-model knob from the shipped tunables defaults', () => {
    const values = defaultBotTuningValues();
    for (const movementClass of CLASSES) {
      expect(readTuningNumber(values, numericField(scaleKey(movementClass)))).toBe(
        COMPETENT_BOT_TUNABLES.hazardClassHorizonScale[movementClass],
      );
    }
    expect(readTuningBoolean(values, modelToggle())).toBe(
      COMPETENT_BOT_TUNABLES.hazardMotionModelEnabled,
    );
    // The shipped model is on, so the gym opens on the live motion model.
    expect(readTuningBoolean(values, modelToggle())).toBe(true);
  });

  it('round-trips every motion-model knob into the brain overrides', () => {
    const values = defaultBotTuningValues();
    writeTuningBoolean(values, modelToggle(), false);
    writeTuningNumber(values, numericField(scaleKey('diver')), 2.1);

    const overrides = toCompetentOverrides(values);
    expect(overrides.hazardMotionModelEnabled).toBe(false);
    expect(overrides.hazardClassHorizonScale?.diver).toBe(2.1);

    // The brain resolves the nested override and keeps every untouched class
    // at its shipped default (no partial-object hole).
    const resolved = resolveCompetentTunables(overrides);
    expect(resolved.hazardMotionModelEnabled).toBe(false);
    expect(resolved.hazardClassHorizonScale.diver).toBe(2.1);
    expect(resolved.hazardClassHorizonScale.patroller).toBe(
      COMPETENT_BOT_TUNABLES.hazardClassHorizonScale.patroller,
    );
  });

  it('round-trips every motion-model knob through coerceTuningValues', () => {
    const coerced = coerceTuningValues({
      competent: {
        'hazardMotionModelEnabled': false,
        'hazardClassHorizonScale.chaser': 1.2,
        'hazardClassHorizonScale.diver': 1.9,
        'hazardClassHorizonScale.patroller': 1.6,
        'hazardClassHorizonScale.formation': 1.4,
        'hazardClassHorizonScale.roamer': 1.35,
      },
      human: {},
    });

    expect(coerced.competent['hazardMotionModelEnabled']).toBe(false);
    expect(coerced.competent['hazardClassHorizonScale.chaser']).toBe(1.2);
    expect(coerced.competent['hazardClassHorizonScale.diver']).toBe(1.9);
    expect(coerced.competent['hazardClassHorizonScale.patroller']).toBe(1.6);
    expect(coerced.competent['hazardClassHorizonScale.formation']).toBe(1.4);
    expect(coerced.competent['hazardClassHorizonScale.roamer']).toBe(1.35);
    // The coerced map reconstructs the very same nested tunables.
    expect(toCompetentOverrides(coerced).hazardClassHorizonScale?.diver).toBe(1.9);
  });

  it('enforces the documented bounds for every horizon-scale slider', () => {
    const values = defaultBotTuningValues();
    for (const movementClass of CLASSES) {
      const field = numericField(scaleKey(movementClass));
      // Invariants that make the bounds safe rather than arbitrary: a
      // non-positive scale would silently fall back to the configured horizon
      // (hazardHorizonScale returns 1), so it is not offered; the upper bound
      // keeps the sampled window bounded (HAZARD_MOTION_MAX_SAMPLES).
      expect(field.min).toBeGreaterThan(0);
      expect(field.max).toBeLessThanOrEqual(3);
      expect(field.step).toBeGreaterThan(0);

      const shipped = COMPETENT_BOT_TUNABLES.hazardClassHorizonScale[movementClass];
      expect(shipped).toBeGreaterThanOrEqual(field.min);
      expect(shipped).toBeLessThanOrEqual(field.max);

      writeTuningNumber(values, field, field.max + 10);
      expect(readTuningNumber(values, field)).toBe(field.max);
      writeTuningNumber(values, field, field.min - 10);
      expect(readTuningNumber(values, field)).toBe(field.min);
      writeTuningNumber(values, field, 1.5);
      expect(readTuningNumber(values, field)).toBe(1.5);
    }
  });

  it('documents what each motion-model knob does and what disabled/default means', () => {
    const toggle = modelToggle();
    // The toggle must say what it does and what off reproduces.
    expect(toggle.description).toMatch(/curvature/i);
    expect(toggle.description).toMatch(/disabled/i);
    expect(toggle.description).toMatch(/constant-velocity/i);

    for (const movementClass of CLASSES) {
      const description = numericField(scaleKey(movementClass)).description;
      // What it multiplies, that it only applies with the model on, and what
      // the shipped/default value means.
      expect(description).toMatch(/hazardPredictionHorizon/);
      expect(description).toMatch(/hazardMotionModelEnabled/);
      expect(description).toMatch(/defaults? to/i);
    }
  });
});

/**
 * The idle-time sweep knobs (AH-0MX8U1T4T006UYOG · AC4).
 *
 * The reposition fallback patrols instead of idling, so the sweep radius and
 * speed are designer-facing: they must be on the gym surface, seeded from the
 * shipped tunables (the same default the game flies), inside sensible bounds,
 * and say what 0 does.
 */
describe('sweep/patrol knobs (AH-0MX8U1T4T006UYOG AC4)', () => {
  it('exposes the sweep radius and speed with the shipped defaults', () => {
    const values = defaultBotTuningValues();
    expect(readTuningNumber(values, numericField('patrolRadius'))).toBe(
      COMPETENT_BOT_TUNABLES.patrolRadius,
    );
    expect(readTuningNumber(values, numericField('patrolAngularSpeed'))).toBe(
      COMPETENT_BOT_TUNABLES.patrolAngularSpeed,
    );
    // The shipped sweep is real motion: a non-empty orbit that advances.
    expect(COMPETENT_BOT_TUNABLES.patrolRadius).toBeGreaterThan(0);
    expect(COMPETENT_BOT_TUNABLES.patrolAngularSpeed).toBeGreaterThan(0);
  });

  it('round-trips the sweep knobs into the competent overrides', () => {
    const values = defaultBotTuningValues();
    values.competent['patrolRadius'] = 240;
    values.competent['patrolAngularSpeed'] = 1.2;
    const overrides = toCompetentOverrides(values);
    expect(overrides.patrolRadius).toBe(240);
    expect(overrides.patrolAngularSpeed).toBe(1.2);
  });

  it('keeps the sweep knobs inside declared bounds and documents the kill switches', () => {
    const radius = numericField('patrolRadius');
    const speed = numericField('patrolAngularSpeed');
    for (const [field, shipped] of [
      [radius, COMPETENT_BOT_TUNABLES.patrolRadius],
      [speed, COMPETENT_BOT_TUNABLES.patrolAngularSpeed],
    ] as const) {
      expect(field.min).toBe(0);
      expect(field.step).toBeGreaterThan(0);
      expect(shipped).toBeGreaterThanOrEqual(field.min);
      expect(shipped).toBeLessThanOrEqual(field.max);
    }
    // Both say what 0 means: the sweep's kill switch / a fixed station.
    expect(radius.description).toMatch(/0 .*(kill switch|idle-at-centre)/i);
    expect(speed.description).toMatch(/0 /i);
  });
});

/**
 * The lifecycle-patrol toggle (AH-0MX8U1UHA008Y0OQ · AC4).
 *
 * The empty-screen posture is designer-facing: the toggle must be on the gym
 * surface, seeded from the shipped tunable (off in the compiled defaults, on
 * in the shipped preset), round-trip into the brain overrides, and say what
 * off restores.
 */
describe('lifecycle patrol toggle (AH-0MX8U1UHA008Y0OQ)', () => {
  const toggle = () =>
    BOT_TUNING_TOGGLES.find((entry) => entry.key === 'lifecyclePatrolEnabled');

  it('exposes the toggle with the compiled default off', () => {
    const values = defaultBotTuningValues();
    expect(toggle()).toBeDefined();
    expect(toggle()!.group).toBe('competent');
    expect(COMPILED_DEFAULT_LIFECYCLE).toBe(false);
    expect(readTuningBoolean(values, toggle()!)).toBe(
      COMPILED_DEFAULT_LIFECYCLE,
    );
  });

  it('round-trips the toggle into the competent overrides', () => {
    const values = defaultBotTuningValues();
    writeTuningBoolean(values, toggle()!, true);
    expect(toCompetentOverrides(values).lifecyclePatrolEnabled).toBe(true);
    // The resolved brain arms the patrol from that override.
    const resolved = resolveCompetentTunables(
      toCompetentOverrides(values),
    );
    expect(resolved.lifecyclePatrolEnabled).toBe(true);
  });

  it('documents what off restores (the pre-change centre drift)', () => {
    const description = toggle()!.description;
    expect(description).toMatch(/centre/i);
    expect(description).toMatch(/spawn/i);
    expect(description).toMatch(/byte-identical/i);
  });
});

/**
 * Committed-course bearing hysteresis knob (AH-0MXROBEEW009EF79).
 *
 * The carry across a seam is designer-facing: it must be on the gym surface,
 * seeded from the compiled tunable, round-trip into the brain overrides, and
 * old saved configs that predate the field must still load it at the compiled
 * default.
 */
describe('committed-course bearing hysteresis knob (AH-0MXROBEEW009EF79)', () => {
  it('exposes the bearing tolerance slider with the compiled default', () => {
    const field = numericField('committedBearingToleranceRad');
    expect(field.group).toBe('competent');
    expect(field.min).toBe(0);
    expect(field.step).toBeGreaterThan(0);
    // Off in the compiled defaults (pre-change fixtures byte-identical); the
    // shipped Default preset turns it on.
    expect(COMPETENT_BOT_TUNABLES.committedBearingToleranceRad).toBe(0);
    expect(COMPETENT_BOT_TUNABLES.committedBearingToleranceRad).toBeGreaterThanOrEqual(
      field.min,
    );
    expect(COMPETENT_BOT_TUNABLES.committedBearingToleranceRad).toBeLessThanOrEqual(
      field.max,
    );
    const values = defaultBotTuningValues();
    expect(readTuningNumber(values, field)).toBe(
      COMPETENT_BOT_TUNABLES.committedBearingToleranceRad,
    );
    // Says what 0 does and what bounds the carry.
    expect(field.description).toMatch(/0 /);
    expect(field.description).toMatch(/kill switch/i);
    expect(field.description).toMatch(/Seam|seam|crossing/i);
  });

  it('round-trips the bearing tolerance into the competent overrides', () => {
    const values = defaultBotTuningValues();
    values.competent['committedBearingToleranceRad'] = 0.42;
    const overrides = toCompetentOverrides(values);
    expect(overrides.committedBearingToleranceRad).toBeCloseTo(0.42, 9);
    expect(
      resolveCompetentTunables(overrides).committedBearingToleranceRad,
    ).toBeCloseTo(0.42, 9);
  });

  it('loads a config that predates the field at the compiled default', () => {
    // An older saved tuning file has no `committedBearingToleranceRad` key.
    const predating = coerceTuningValues({
      competent: { mineralSeekRange: 250 },
      human: { reactionTimeMs: 240 },
    });
    expect(predating.competent['committedBearingToleranceRad']).toBe(
      COMPETENT_BOT_TUNABLES.committedBearingToleranceRad,
    );
    expect(predating.competent['mineralSeekRange']).toBe(250);
    expect(predating.human['reactionTimeMs']).toBe(240);
  });
});


/**
 * Thin-screen collection licence knobs (AH-0MY6201HX008YXIR).
 *
 * All four controls are declared once on the gym surface, neutral/factory-off
 * in the compiled defaults, and enabled in the shipped `Default` preset so the
 * compiled defaults stay byte-identical.
 */
describe('thin-screen collection licence knobs (AH-0MY6201HX008YXIR)', () => {
  it('declares the four knobs with the compiled defaults neutral', () => {
    for (const key of [
      'collectionLicenceBodyThreshold',
      'collectionLicenceMinPlentyTime',
      'collectionLicenceRelaxation',
      'collectionLicenceMinHoldSeconds',
    ] as const) {
      expect(numericField(key).group).toBe('competent');
    }
    expect(COMPETENT_BOT_TUNABLES.collectionLicenceBodyThreshold).toBe(0);
    expect(COMPETENT_BOT_TUNABLES.collectionLicenceRelaxation).toBe(0);
    expect(COMPETENT_BOT_TUNABLES.collectionLicenceMinHoldSeconds).toBe(0);
    expect(numericField('collectionLicenceBodyThreshold').description).toMatch(
      /kill switch/i,
    );
  });

  it('ships the licence enabled in the Default preset and round-trips into the brain', () => {
    const raw = JSON.parse(
      readFileSync(resolve(__dirname, '../data/bot-tuning.json'), 'utf8'),
    ) as { configs?: { name?: string; values?: unknown }[] };
    const config = raw.configs?.find((entry) => entry.name === 'Default');
    if (!config) throw new Error('missing Default preset');
    const values = coerceTuningValues(config.values);
    expect(
      values.competent['collectionLicenceBodyThreshold'],
    ).toBe(8);
    expect(values.competent['collectionLicenceMinPlentyTime']).toBe(0.5);
    expect(values.competent['collectionLicenceRelaxation']).toBe(0.4);
    expect(values.competent['collectionLicenceMinHoldSeconds']).toBe(9);
    const resolved = resolveCompetentTunables(toCompetentOverrides(values));
    expect(resolved.collectionLicenceBodyThreshold).toBe(8);
    expect(resolved.collectionLicenceMinHoldSeconds).toBe(9);
    // A config that predates the knobs loads them at the neutral compiled
    // defaults (the licence stays off, reproducing pre-change behaviour).
    const predating = coerceTuningValues({
      competent: { mineralSeekRange: 250 },
      human: { reactionTimeMs: 240 },
    });
    expect(predating.competent['collectionLicenceBodyThreshold']).toBe(0);
  });
});
