/**
 * Weapon category rhythm & SFX register guard
 * (F5, child AH-0MXF0K6AM006CZ2D of epic AH-0MXEIDMD40018VSV).
 *
 * The producer confirmed three drawn weapon categories and one register each:
 * `rapid` = high (dense high-subdivision rhythms, bright hi-hat/cowbell/triangle
 * cues), `long` = mid (sparse mid-subdivision rhythms, neutral snare/tom cues)
 * and `area` = low (spaced onsets, bass-drum cues).
 *
 * This suite makes "each category has a distinct rhythm and SFX register" a
 * build failure instead of a listening-only intention:
 *
 * 1. **Cadence register** — the level-0 authored ladders in
 *    `src/data/weapon-levels.json` resolve to a strictly ordered per-category
 *    mean onset density: `rapid > long > area`. Every member's level-0 pattern
 *    also stays on the shared 16th-note lattice (the on-grid invariant).
 * 2. **SFX register** — every drawn-category weapon's manifest-mapped fire cue
 *    (`WEAPON_FIRE_CUES`) carries its category's `register` in
 *    `audio/toneforge/manifest.json`, and `playWeaponFireSound` applies the
 *    matching category family playback-rate trim. The manifest register set is
 *    exactly the drawn-category fire cues — no exempt weapon claims one.
 * 3. **Non-regression** — the register trim composes with caller volume/rate
 *    rather than replacing them (so the hold-full metronome stays quieter and
 *    the wave laser's own volume level is preserved), and the register rates
 *    are themselves ordered high > mid > low.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import * as effects from './effects';
import {
  WEAPON_FIRE_CUES,
  WEAPON_REGISTER_PLAYBACK_RATES,
  weaponFireRegister,
  weaponFireRegisterPlaybackRate,
} from './effects';
import { CUE_MANIFEST, cueAssetUrl, cueRegister } from './cueManifest';
import { RecordingSfxProvider } from '../test/audioTestDouble';
import {
  WEAPON_CATALOGUE,
  WEAPON_CATEGORY_REGISTERS,
  WEAPON_CATEGORY_WEAPONS,
  WEAPON_IDS,
  weaponCategoryRegister,
  type WeaponCategory,
  type WeaponCategoryRegister,
} from '../utils/weapons';
import {
  SIXTEENTH_NOTE_STEP_MS,
  euclideanOnsetsPerBeat,
  resolveWeaponPattern,
} from '../utils/weaponLevels';

const DRAWN_CATEGORIES: readonly Exclude<WeaponCategory, 'exempt'>[] = [
  'rapid',
  'long',
  'area',
];

/** The register each drawn category must speak in (F5 / parent AC5). */
const EXPECTED_REGISTER: Readonly<
  Record<Exclude<WeaponCategory, 'exempt'>, WeaponCategoryRegister>
> = {
  rapid: 'high',
  long: 'mid',
  area: 'low',
};

/** Mean level-0 onset density (onsets per beat) across a category's members. */
function meanLevel0OnsetsPerBeat(
  category: Exclude<WeaponCategory, 'exempt'>,
): number {
  const members = WEAPON_CATEGORY_WEAPONS[category];
  const total = members.reduce(
    (sum, id) => sum + euclideanOnsetsPerBeat(resolveWeaponPattern(id, 0)),
    0,
  );
  return total / members.length;
}

describe('weapon category cadence registers (F5 AC1/AC3)', () => {
  it('orders the level-0 cadence means rapid > long > area', () => {
    const means = Object.fromEntries(
      DRAWN_CATEGORIES.map((category) => [
        category,
        meanLevel0OnsetsPerBeat(category),
      ]),
    ) as Record<Exclude<WeaponCategory, 'exempt'>, number>;

    const report = DRAWN_CATEGORIES.map(
      (category) => `${category}=${means[category].toFixed(3)} onsets/beat`,
    ).join(', ');

    expect(means.rapid, report).toBeGreaterThan(means.long);
    expect(means.long, report).toBeGreaterThan(means.area);
  });

  it('maps every drawn weapon’s category cadence to its register by rank', () => {
    // The register rank order mirrors the high/mid/low hierarchy; sorting the
    // categories by their cadence mean must reproduce the declared mapping.
    const ordered = [...DRAWN_CATEGORIES].sort(
      (a, b) => meanLevel0OnsetsPerBeat(b) - meanLevel0OnsetsPerBeat(a),
    );
    expect(ordered.map((category) => WEAPON_CATEGORY_REGISTERS[category])).toEqual([
      'high',
      'mid',
      'low',
    ]);
    for (const category of DRAWN_CATEGORIES) {
      expect(WEAPON_CATEGORY_REGISTERS[category], category).toBe(
        EXPECTED_REGISTER[category],
      );
      for (const id of WEAPON_CATEGORY_WEAPONS[category]) {
        expect(WEAPON_CATALOGUE[id].category, id).toBe(category);
        expect(weaponCategoryRegister(id), id).toBe(EXPECTED_REGISTER[category]);
      }
    }
    expect(WEAPON_CATEGORY_REGISTERS.exempt).toBeNull();
  });

  it('keeps every drawn weapon’s level-0 rhythm on the shared 16th-note lattice', () => {
    for (const category of DRAWN_CATEGORIES) {
      for (const id of WEAPON_CATEGORY_WEAPONS[category]) {
        const pattern = resolveWeaponPattern(id, 0);
        expect(pattern.stepMs, id).toBe(SIXTEENTH_NOTE_STEP_MS);
        expect(pattern.k, id).toBeGreaterThan(0);
        expect(pattern.k, id).toBeLessThanOrEqual(pattern.n);
      }
    }
  });

  it('keeps every drawn ladder on the shared lattice and monotonic in onsets', () => {
    // Non-regression of the on-grid invariant beyond the level-0 register:
    // no level changes the step or lowers the onset count.
    for (const category of DRAWN_CATEGORIES) {
      for (const id of WEAPON_CATEGORY_WEAPONS[category]) {
        let previous = 0;
        for (let level = 0; level <= 16; level++) {
          const pattern = resolveWeaponPattern(id, level);
          const onsets = euclideanOnsetsPerBeat(pattern);
          expect(pattern.stepMs, `${id} @ ${level}`).toBe(
            SIXTEENTH_NOTE_STEP_MS,
          );
          expect(onsets, `${id} @ ${level}`).toBeGreaterThanOrEqual(previous);
          previous = onsets;
        }
      }
    }
  });
});

describe('weapon category SFX registers (F5 AC2/AC3)', () => {
  let recording: RecordingSfxProvider;

  beforeEach(() => {
    recording = new RecordingSfxProvider();
    effects.setSfxSoundProvider(recording);
  });

  afterEach(() => {
    effects._resetAudioContextForTests();
  });

  it('declares the category register on every drawn weapon’s manifest fire cue', () => {
    for (const category of DRAWN_CATEGORIES) {
      for (const id of WEAPON_CATEGORY_WEAPONS[category]) {
        const cue = WEAPON_FIRE_CUES[id];
        expect(cue, `${id} has no fire cue`).toBeTypeOf('string');
        expect(cueRegister(cue), `${id} (${cue}) manifest register`).toBe(
          EXPECTED_REGISTER[category],
        );
        expect(weaponFireRegister(id), `${id} category register`).toBe(
          EXPECTED_REGISTER[category],
        );
        expect(
          cueAssetUrl(cue),
          `${cue} must resolve to a baked asset`,
        ).toBeTypeOf('string');
      }
    }
  });

  it('marks exactly the drawn-category fire cues with a register — no exempt cue claims one', () => {
    const expectedCues = new Set(
      DRAWN_CATEGORIES.flatMap((category) =>
        WEAPON_CATEGORY_WEAPONS[category].map((id) => WEAPON_FIRE_CUES[id]),
      ),
    );
    const manifested = new Set(
      CUE_MANIFEST.filter((entry) => entry.register !== undefined).map(
        (entry) => entry.cue,
      ),
    );
    expect([...manifested].sort()).toEqual([...expectedCues].sort());

    for (const id of WEAPON_CATEGORY_WEAPONS.exempt) {
      expect(cueRegister(WEAPON_FIRE_CUES[id]), `${id} exempt cue`).toBeUndefined();
      expect(weaponFireRegister(id), `${id} exempt register`).toBeNull();
      expect(weaponFireRegisterPlaybackRate(id), `${id} exempt rate`).toBe(1);
    }
  });

  it('plays every drawn weapon fire cue at its category register rate trim', () => {
    for (const category of DRAWN_CATEGORIES) {
      const register = EXPECTED_REGISTER[category];
      for (const id of WEAPON_CATEGORY_WEAPONS[category]) {
        recording.plays.length = 0;
        effects.playWeaponFireSound(id);

        expect(recording.plays, `${id} should play once`).toHaveLength(1);
        expect(recording.plays[0].url, id).toBe(cueAssetUrl(WEAPON_FIRE_CUES[id]));
        expect(recording.plays[0].rate, `${id} register rate`).toBeCloseTo(
          WEAPON_REGISTER_PLAYBACK_RATES[register],
          10,
        );
      }
    }
  });

  it('orders the register playback rates high > mid > low', () => {
    expect(WEAPON_REGISTER_PLAYBACK_RATES.high).toBeGreaterThan(
      WEAPON_REGISTER_PLAYBACK_RATES.mid,
    );
    expect(WEAPON_REGISTER_PLAYBACK_RATES.mid).toBeGreaterThan(
      WEAPON_REGISTER_PLAYBACK_RATES.low,
    );
  });

  it('leaves exempt weapon fire cues untrimmed', () => {
    for (const id of WEAPON_CATEGORY_WEAPONS.exempt) {
      recording.plays.length = 0;
      effects.playWeaponFireSound(id);
      expect(recording.plays, id).toHaveLength(1);
      expect(recording.plays[0].rate, id).toBe(1);
    }
  });

  it('composes the register trim multiplicatively with caller rate and volume', () => {
    effects.playWeaponFireSound('rapid', { rate: 0.5, volume: 0.3 });
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].rate).toBeCloseTo(
      0.5 * WEAPON_REGISTER_PLAYBACK_RATES.high,
      10,
    );
    expect(recording.plays[0].volume).toBeCloseTo(0.3, 10);

    // The wave laser keeps its producer-approved 1.5× volume boost and its
    // metronome composition while carrying the long (mid) register trim.
    recording.plays.length = 0;
    effects.playWeaponFireSound('wave_laser', { volume: 0.3 });
    expect(recording.plays[0].volume).toBeCloseTo(
      0.3 * effects.WAVE_LASER_VOLUME_SCALE,
      10,
    );
    expect(recording.plays[0].rate).toBeCloseTo(
      WEAPON_REGISTER_PLAYBACK_RATES.mid,
      10,
    );
  });

  it('keeps every catalogue weapon id mapped to a manifest fire cue', () => {
    expect(Object.keys(WEAPON_FIRE_CUES).sort()).toEqual([...WEAPON_IDS].sort());
    for (const id of WEAPON_IDS) {
      const drawn = WEAPON_CATALOGUE[id].category !== 'exempt';
      expect(Boolean(cueRegister(WEAPON_FIRE_CUES[id])), id).toBe(drawn);
    }
  });
});
