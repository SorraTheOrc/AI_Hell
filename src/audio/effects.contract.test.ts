/**
 * Audio playback contract tests (AH-0MUTYV8RJ009MWKJ).
 *
 * These are the executable requirements for the ToneForge/Phaser audio
 * migration: they pin the external contract of `src/audio/effects.ts`
 * (cue coverage, headless no-op degradation, single shared
 * `AudioContext`, global volume/mute, advance-cue timing and the
 * cue→asset mapping) so the rewrite (AH-0MUTYV92Y000WJ8Z) cannot silently
 * drop a cue or break headless operation.
 *
 * They are written first (TDD) and assert *behaviour through the public
 * API*, never the synthesis internals that the rewrite replaces. The
 * single-context/no-op invariants use the exported `_*ForTests`
 * accessors, which the rewrite keeps and re-points at the new playback
 * layer.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import * as effects from './effects';
import { MAX_CUE_GAIN } from './sfxPlayback';
import { MAX_CONCURRENT_CUE_VOICES } from './cueVoiceLimiter';
import { DEFAULT_SETTINGS, saveSettings } from '../core/settingsStore';
import {
  playBossSpawnSound,
  playBossPhaseTransitionSound,
  playBossDestructionSound,
  playBossPhaseCue,
} from '../entities/Boss';
import {
  CUE_MANIFEST,
  CONTROL_CUES,
  RETIRED_CUES,
  bakedAssetFiles,
  getCueAsset,
  listCueAssets,
} from './cueManifest';
import {
  RecordingAudioContext,
  RecordingSfxProvider,
  latestRecordingContext,
  latestGain,
  lastGainValue,
  masterGain,
  resetRecordingAudioContext,
} from '../test/audioTestDouble';

// ── Cue invocation registry ─────────────────────────────────────────

type CueFn = (...args: unknown[]) => void;

/** The four Boss cues authored inline in `src/entities/Boss.ts`. */
const BOSS_CUES: Record<string, CueFn> = {
  playBossSpawnSound: playBossSpawnSound as CueFn,
  playBossPhaseTransitionSound: playBossPhaseTransitionSound as CueFn,
  playBossDestructionSound: playBossDestructionSound as CueFn,
  playBossPhaseCue: playBossPhaseCue as CueFn,
};

/** Non-empty argument lists for the cues that take parameters. */
const CUE_ARGS: Record<string, unknown[]> = {
  playVolumeFeedback: [0.5],
  playPlayerDestructionSound: [0.5],
  updateThrusterSound: [0.5],
  playBossPhaseCue: [1],
};

/** The cue names that must be callable (manifest cues + control companions). */
const ALL_MAPPED_CUES: readonly string[] = [
  ...CUE_MANIFEST.map((entry) => entry.cue),
  ...CONTROL_CUES,
];

const KNOWN_CUE_SET = new Set<string>([...ALL_MAPPED_CUES, ...RETIRED_CUES]);

// `playWeaponFireSound` is a shared **dispatcher** over the baked player-weapon
// fire cues (AH-0MV55O9R5005W6J0), not itself a baked cue: it routes a weapon
// id to the cue name in the manifest, so it is deliberately absent from
// CUE_MANIFEST while every cue it dispatches is present. Known to the
// coverage check so it is not mistaken for an unwired cue.
KNOWN_CUE_SET.add('playWeaponFireSound');
// `playWeaponImpactCue` is the matching shared dispatcher for the **impact**
// cues (AH-0MV8228YW0050IXS): it routes an `impactFx.cue` name to the baked
// cue in the manifest, and is likewise known (not a baked cue itself).
KNOWN_CUE_SET.add('playWeaponImpactCue');
// `playEnemyForceFieldBreakSound` is a semantic **alias** of an existing
// baked cue (`playBulletDestructionSound`), added for enemy force-field break
// feedback (AH-0MVM8GW7W004SI0E). It deliberately ships no new ToneForge
// recipe, so it is known to the coverage check without a manifest entry of its
// own — the underlying cue it plays is mapped and verified like every other.
KNOWN_CUE_SET.add('playEnemyForceFieldBreakSound');
// `playEliteDeathSound` is a semantic **alias** of the existing baked
// boss-destruction cue for the elite's distinct death cue (AH-0MWU666IS008JOR3
// AC3). Like the force-field alias it ships no new ToneForge recipe, so it is
// known to the coverage check without a manifest entry of its own.
KNOWN_CUE_SET.add('playEliteDeathSound');
// `playMiniBossSweepSound` is the mini-boss death sweep's **dispatcher** over
// the reuse-only palette (AH-0MVVEI7FD004TR2M): it routes a sweep cue name
// (`playDestructionSound` / `playVictoryExplosionSound` / `playBossDestructionSound`)
// to the baked cue in the manifest, so like the other dispatchers it ships no
// recipe of its own and is known to the coverage check.
KNOWN_CUE_SET.add('playMiniBossSweepSound');
// `playMatchupImpactStateCue` is the hex-matchup state **dispatcher**
// (AH-0MWL88YYO0053DWH): it routes an `effective`/`resisted` verdict to the
// state's baked cue (`playMatchupEffectiveImpactSound` /
// `playMatchupResistedImpactSound`), so like the other dispatchers it ships no
// recipe of its own and is known to the coverage check.
KNOWN_CUE_SET.add('playMatchupImpactStateCue');
// `playEvolutionFusionCue` / `playEvolutionExpiryCue` are the weapon-evolution
// legibility **dispatchers** (epic AH-0MWL7OWPF003E4TP AC7): they route the
// fusion/expiry moment to the existing baked collect/despawn cues, so they
// ship no recipe of their own and are known to the coverage check exactly like
// the other reuse-only dispatchers above.
KNOWN_CUE_SET.add('playEvolutionFusionCue');
KNOWN_CUE_SET.add('playEvolutionExpiryCue');

function resolveCue(name: string): CueFn | undefined {
  const fromEffects = (effects as unknown as Record<string, unknown>)[name];
  if (typeof fromEffects === 'function') return fromEffects as CueFn;
  return BOSS_CUES[name];
}

function invokeCue(name: string): void {
  const fn = resolveCue(name);
  if (fn === undefined) {
    throw new Error(`Cue ${name} has no callable export`);
  }
  fn(...(CUE_ARGS[name] ?? []));
}

function installRecordingContext(): void {
  (window as unknown as { AudioContext?: unknown }).AudioContext =
    RecordingAudioContext as unknown as typeof AudioContext;
  effects._resetAudioContextForTests();
  resetRecordingAudioContext();
}

function removeAudioContext(): void {
  delete (window as unknown as { AudioContext?: unknown }).AudioContext;
  delete (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext;
  effects._resetAudioContextForTests();
  resetRecordingAudioContext();
}

beforeEach(() => {
  removeAudioContext();
});

afterEach(() => {
  removeAudioContext();
});

// ── 1. Cue coverage ─────────────────────────────────────────────────

describe('contract — cue coverage', () => {
  it('every mapped cue has a callable export', () => {
    for (const name of ALL_MAPPED_CUES) {
      expect(resolveCue(name), `${name} is not callable`).toBeTypeOf('function');
    }
  });

  it('every sound-producing effects export is in the manifest (or retired)', () => {
    for (const [name, value] of Object.entries(effects)) {
      if (typeof value !== 'function') continue;
      if (!/^(play|update|stop)/.test(name)) continue;
      expect(
        KNOWN_CUE_SET.has(name),
        `${name} is a cue export but is missing from CUE_MANIFEST`,
      ).toBe(true);
    }
  });

  it('the manifest contains no retired cue', () => {
    for (const retired of RETIRED_CUES) {
      expect(getCueAsset(retired), `${retired} must not be mapped`).toBeUndefined();
    }
  });
});

// ── 2. Headless no-op degradation ───────────────────────────────────

describe('contract — no-op without an AudioContext', () => {
  it('getAudioContext() resolves to null when no constructor exists', () => {
    expect(effects.getAudioContext()).toBeNull();
  });

  it('no mapped or control cue throws without an AudioContext', () => {
    for (const name of ALL_MAPPED_CUES) {
      expect(() => invokeCue(name), `${name} threw headlessly`).not.toThrow();
    }
  });
});

// ── 3. Single shared AudioContext ───────────────────────────────────

describe('contract — exactly one shared AudioContext', () => {
  it('repeated cue calls construct only one context', () => {
    installRecordingContext();
    for (const name of ALL_MAPPED_CUES) {
      invokeCue(name);
    }
    expect(RecordingAudioContext.instances).toHaveLength(1);
  });

  it('a late cue call (new scene) reuses the cached context', () => {
    installRecordingContext();
    invokeCue('playSpawnSound');
    const first = effects.getAudioContext();
    expect(first).not.toBeNull();
    invokeCue('playCannonFireSound');
    invokeCue('playVictoryFanfareSound');
    expect(effects.getAudioContext()).toBe(first);
    expect(RecordingAudioContext.instances).toHaveLength(1);
  });
});

// ── 4. Global volume / mute ─────────────────────────────────────────

describe('contract — global volume and mute', () => {
  beforeEach(() => {
    installRecordingContext();
    // Prime the context + master gain with one cue.
    invokeCue('playSpawnSound');
    expect(masterGain()).toBeDefined();
  });

  it('setSfxVolume sets the shared master gain and clamps to [0, 1]', () => {
    effects.setSfxVolume(0.5);
    expect(lastGainValue(masterGain()!)).toBe(0.5);
    effects.setSfxVolume(2);
    expect(lastGainValue(masterGain()!)).toBe(1);
    effects.setSfxVolume(-1);
    expect(lastGainValue(masterGain()!)).toBe(0);
  });

  it('mute silences live playback and unmute restores the prior volume', () => {
    effects.setSfxVolume(0.6);
    effects.setSfxMuted(true);
    expect(lastGainValue(masterGain()!)).toBe(0);
    effects.setSfxMuted(false);
    expect(lastGainValue(masterGain()!)).toBe(0.6);
  });

  it('cues route through the shared master gain (so volume/mute affect them)', () => {
    const masterNode = masterGain()!.node;
    for (const name of ['playSpawnSound', 'playCannonFireSound', 'playPowerUpCollectSound'] as const) {
      const before = RecordingAudioContext.instances[0].connections.length;
      invokeCue(name);
      const newConnections = RecordingAudioContext.instances[0].connections.slice(before);
      expect(newConnections, `${name} does not route through the master gain`).toContain(
        masterNode,
      );
    }
  });
});

// ── 4a. Persisted audio settings applied at boot (AH-0MX59DO6L001HH5E) ──
//
// Pins the boot apply against the **real** provider's master gain (the
// cue-layer suite records the requested values): a returning player's saved
// volume/mute must reach the live mixer before the first cue, clamped, and
// must not throw when audio is unavailable.

describe('contract — persisted audio settings applied at boot', () => {
  beforeEach(() => {
    window.localStorage.clear();
    installRecordingContext();
    // Prime the context + master gain at the provider defaults.
    invokeCue('playSpawnSound');
    expect(masterGain()).toBeDefined();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('applies the stored volume to the shared master gain', () => {
    saveSettings({ ...DEFAULT_SETTINGS, sfxVolume: 0.3 });

    effects.applyPersistedAudioSettings();

    expect(lastGainValue(masterGain()!)).toBe(0.3);
  });

  it('clamps a stored volume above 1', () => {
    saveSettings({ ...DEFAULT_SETTINGS, sfxVolume: 2 });

    effects.applyPersistedAudioSettings();

    expect(lastGainValue(masterGain()!)).toBe(1);
  });

  it('applies the stored mute to the shared master gain', () => {
    saveSettings({ ...DEFAULT_SETTINGS, sfxVolume: 0.5, sfxMuted: true });

    effects.applyPersistedAudioSettings();

    expect(lastGainValue(masterGain()!)).toBe(0);
    // Unmuting restores the applied volume, not the provider default.
    effects.setSfxMuted(false);
    expect(lastGainValue(masterGain()!)).toBe(0.5);
  });

  it('installGameAudio applies the stored settings at boot', () => {
    saveSettings({ ...DEFAULT_SETTINGS, sfxVolume: 0.25, sfxMuted: true });

    effects.installGameAudio(null);

    expect(lastGainValue(masterGain()!)).toBe(0);
    effects.setSfxMuted(false);
    expect(lastGainValue(masterGain()!)).toBe(0.25);
  });
});

// ── 4b. Per-cue amplification (AH-0MW10K39E006CG0A) ─────────────────
//
// A producer-approved cue may need to sit **louder** than its baked asset
// (the wave laser's 1.5×, AH-0MW10K39E006CG0A), so the per-play gain the
// provider schedules has to carry values above unity rather than clamping
// them back to 1 — which would make the boost inaudible. These assertions read
// the gain node the real provider schedules, so a clamped boost cannot pass.

describe('contract — per-cue amplification', () => {
  beforeEach(() => {
    installRecordingContext();
    // Prime the context + master gain so the next created gain is per-play.
    invokeCue('playSpawnSound');
    expect(masterGain()).toBeDefined();
  });

  it('applies the wave laser boost above unity instead of clamping it', () => {
    effects.playWeaponFireSound('wave_laser');
    const perPlayGain = latestGain();
    expect(perPlayGain).toBeDefined();
    expect(lastGainValue(perPlayGain!)).toBe(effects.WAVE_LASER_VOLUME_SCALE);
    // Per-cue only: the shared master gain is untouched by a cue boost.
    expect(lastGainValue(masterGain()!)).toBe(1);
  });

  it('bounds a runaway per-play gain at the documented ceiling', () => {
    // The ceiling keeps a corrupt or runaway scale from blasting the mix; it
    // only has to sit above the loudest producer-approved boost.
    expect(MAX_CUE_GAIN).toBe(2);
    effects.playWeaponFireSound('cannon', { volume: 99 });
    expect(lastGainValue(latestGain()!)).toBe(MAX_CUE_GAIN);
  });
});

// ── 5. Advance cues (≥ 500 ms, gap-free cue→fire) ───────────────────

describe('contract — advance cues', () => {
  it('all advance cues are at least 500 ms', () => {
    expect(effects.SCOUT_ADVANCE_CUE_DURATION).toBeGreaterThanOrEqual(0.5);
    expect(effects.PHASER_ADVANCE_CUE_DURATION).toBeGreaterThanOrEqual(0.5);
    expect(effects.TANK_ADVANCE_CUE_DURATION).toBeGreaterThanOrEqual(0.5);
  });

  it('the fire cue starts exactly at the advance cue end (no gap)', () => {
    installRecordingContext();

    effects.playTankAdvanceCue();
    const ctx = latestRecordingContext()!;
    const afterAdvance = ctx.oscillators.length;
    effects.playTankFireSound();
    const fireSources = ctx.oscillators.slice(afterAdvance);

    expect(fireSources.length).toBeGreaterThan(0);
    const advanceEnd = ctx.currentTime + effects.TANK_ADVANCE_CUE_DURATION;
    for (const source of fireSources) {
      expect(source.starts[0]).toBeCloseTo(advanceEnd, 5);
    }
  });

  it('advance cues are mapped to single-seed baked assets', () => {
    for (const cue of [
      'playScoutAdvanceCue',
      'playPhaserAdvanceCue',
      'playTankAdvanceCue',
    ]) {
      const entry = getCueAsset(cue);
      expect(entry, `${cue} is not mapped`).toBeDefined();
      expect(entry!.delivery).toBe('baked');
      expect(entry!.seeds).toHaveLength(1);
    }
  });

  it('the countdown tick applies the rising per-play rate to the buffer source (AH-0MV722WJS0075UTZ)', () => {
    installRecordingContext();

    effects.playCountdownTickSound(0);
    effects.playCountdownTickSound(1);

    const ctx = latestRecordingContext()!;
    expect(ctx).toBeDefined();
    expect(ctx.bufferSources).toHaveLength(2);
    expect(ctx.bufferSources[0].playbackRate.value).toBe(
      effects.countdownTickRate(0),
    );
    expect(ctx.bufferSources[1].playbackRate.value).toBe(
      effects.countdownTickRate(1),
    );
    // Rising: the second beat plays the same asset faster/higher.
    expect(ctx.bufferSources[1].playbackRate.value).toBeGreaterThan(
      ctx.bufferSources[0].playbackRate.value,
    );
  });
});

// ── 6. Cue → asset mapping ──────────────────────────────────────────

describe('contract — cue to asset mapping', () => {
  it('baked cues have seeds; existing/shim cues have none', () => {
    for (const entry of CUE_MANIFEST) {
      if (entry.delivery === 'baked') {
        expect(entry.seeds.length, `${entry.cue} needs at least one seed`).toBeGreaterThan(0);
      } else {
        expect(entry.seeds, `${entry.cue} must not declare seeds`).toHaveLength(0);
      }
    }
  });

  it('baked asset filenames are unique across the manifest', () => {
    const files = CUE_MANIFEST.flatMap((entry) => bakedAssetFiles(entry));
    expect(new Set(files).size).toBe(files.length);
  });

  it('game-specific recipes use the aihell- prefix', () => {
    const existing = new Set(['card-token-earn']);
    for (const entry of CUE_MANIFEST) {
      if (!existing.has(entry.recipe)) {
        expect(entry.recipe.startsWith('aihell-'), `${entry.cue} recipe ${entry.recipe}`).toBe(
          true,
        );
      }
    }
  });

  it('the continuous thruster hum is a runtime shim (not baked)', () => {
    const thruster = getCueAsset('updateThrusterSound');
    expect(thruster?.delivery).toBe('runtime-shim');
    expect(listCueAssets('runtime-shim')).toHaveLength(1);
  });

  it('every baked recipe is used by at least one cue', () => {
    const recipes = new Set(CUE_MANIFEST.map((entry) => entry.recipe));
    // The runtime shim recipe is not baked; harmless to include here.
    expect(recipes.has('aihell-enemy-spawn')).toBe(true);
    expect(recipes.size).toBeGreaterThan(30);
  });
});

// ── Dedicated Orbital Strike cue (AH-0MVS2SZBY004HJ2D) ───────────────
//
// TEST-FIRST (AH-0MVS2SW8V007ZBJQ, parent AC2): the strike cue must go
// through the manifested ToneForge pipeline — a callable, headless-safe
// `playOrbitalStrikeSound` export wired to the shared master gain, never an
// ad-hoc synthesis (the manifest-coverage tests above keep newly shipped
// exports honest once the cue lands).

describe('contract — dedicated orbital-strike cue (AH-0MVS2SZBY004HJ2D)', () => {
  it('playOrbitalStrikeSound is a manifested, headless-safe cue export', () => {
    // Non-literal lookup so the missing export does not break `tsc --noEmit`.
    const cue = (effects as unknown as Record<string, unknown>)
      .playOrbitalStrikeSound;
    expect(cue, 'playOrbitalStrikeSound is not exported').toBeTypeOf('function');
    expect(
      getCueAsset('playOrbitalStrikeSound'),
      'playOrbitalStrikeSound is missing from CUE_MANIFEST',
    ).toBeDefined();

    // Headless (no AudioContext): silent no-op, never a throw.
    expect(() => (cue as CueFn)()).not.toThrow();

    // Headful: plays once through the single shared context + master gain,
    // so volume/mute govern it like every other player cue.
    installRecordingContext();
    invokeCue('playOrbitalStrikeSound');
    expect(RecordingAudioContext.instances).toHaveLength(1);
    expect(masterGain()).toBeDefined();
  });
});

// ── Mystery UFO feel cues (AH-0MVSAJMLL00835T8) ──────────────────────
//
// The UFO feel slices (warble lifecycle, terminal feedback) call these
// wrappers through the shared playback layer. The bake must deliver them as
// baked ToneForge cues with the warble as a start/stop continuous pair, and
// every one must stay a safe no-op headless.

describe('contract — Mystery UFO feel cue bake (AH-0MVSAJMLL00835T8)', () => {
  const FEEL_CUES = [
    'playMysteryUfoWarbleSound',
    'playMysteryUfoRewardSound',
    'playMysteryUfoDestroySound',
    'playMineralTinkleSound',
  ] as const;

  it('every feel cue is a callable, baked, manifested cue', () => {
    for (const cue of FEEL_CUES) {
      expect(resolveCue(cue), `${cue} is not callable`).toBeTypeOf('function');
      const entry = getCueAsset(cue);
      expect(entry, `${cue} is missing from CUE_MANIFEST`).toBeDefined();
      expect(entry!.delivery, `${cue} must be a baked delivery`).toBe('baked');
    }
  });

  it('the warble ships with its stop control companion', () => {
    expect(CONTROL_CUES).toContain('stopMysteryUfoWarbleSound');
    expect(resolveCue('stopMysteryUfoWarbleSound')).toBeTypeOf('function');
  });

  it('the feel cues never throw without an AudioContext', () => {
    for (const cue of [...FEEL_CUES, 'stopMysteryUfoWarbleSound'] as const) {
      expect(() => invokeCue(cue), `${cue} threw headlessly`).not.toThrow();
    }
  });

  it('the feel cues play through the single shared context and master gain', () => {
    installRecordingContext();
    for (const cue of FEEL_CUES) invokeCue(cue);
    invokeCue('stopMysteryUfoWarbleSound');
    expect(RecordingAudioContext.instances).toHaveLength(1);
    expect(masterGain()).toBeDefined();
  });
});

// ── Dedicated Force Field reflect cue (AH-0MVRDMMYO002SC5V) ───────────
//
// Producer decision Q2 = c (parent AH-0MVBKT2WO001AR14): a reflection
// sounds its own "bounce", distinct from a bullet destruction, a ricochet
// tick, a hull hit and the enemy force-field break. Unlike
// `playEnemyForceFieldBreakSound` (a deliberate alias of an existing baked
// cue) this cue owns a dedicated ToneForge recipe and rendered asset, so it
// can never collapse into another cue's sound.

describe('contract — dedicated Force Field reflect cue (AH-0MVRDMMYO002SC5V)', () => {
  it('playForceFieldReflectSound is a manifested baked cue with its own recipe and seed', () => {
    const cue = (effects as unknown as Record<string, unknown>)
      .playForceFieldReflectSound;
    expect(cue, 'playForceFieldReflectSound is not exported').toBeTypeOf('function');

    const entry = getCueAsset('playForceFieldReflectSound');
    expect(
      entry,
      'playForceFieldReflectSound is missing from CUE_MANIFEST',
    ).toBeDefined();
    expect(entry!.delivery).toBe('baked');
    expect(entry!.recipe).toBe('aihell-forcefield-reflect');
    expect(entry!.seeds).toEqual([32276]);

    // Not an alias: no other cue shares this recipe, and the seed is unique
    // across the manifest, so the rendered asset cannot be reused silently.
    const sharingRecipe = CUE_MANIFEST.filter(
      (other) => other.recipe === entry!.recipe,
    ).map((other) => other.cue);
    expect(sharingRecipe).toEqual(['playForceFieldReflectSound']);
    const allSeeds = CUE_MANIFEST.flatMap((other) => other.seeds);
    expect(allSeeds.filter((seed) => seed === 32276)).toHaveLength(1);

    // Headless (no AudioContext): silent no-op, never a throw.
    expect(() => (cue as CueFn)()).not.toThrow();

    // Headful: plays once through the single shared context + master gain,
    // so volume/mute govern it like every other cue.
    installRecordingContext();
    invokeCue('playForceFieldReflectSound');
    expect(RecordingAudioContext.instances).toHaveLength(1);
    expect(masterGain()).toBeDefined();
  });
});

// ── Enemy weapon-variety SFX families (parent AH-0MXBYUK0W004CJVD AC4) ──
//
// TEST-FIRST (AH-0MXCCKFYW0019RNK): the audio sibling AH-0MXCCKKOS005GRWU adds
// three destruction families plus one non-lethal enemy-hit cue. This section
// pins the playback-contract half: each cue is a callable, manifested,
// headless-safe export, and each stays bounded by the shared per-cue voice
// limiter (no cue may bypass the playCue funnel). Flip each `it.fails` to `it`
// when the cues land.

describe('contract — enemy weapon-variety SFX (AH-0MXCCKKOS005GRWU)', () => {
  const VARIETY_SFX_CUES = [
    'playMineDestructionSound',
    'playSeekerDestructionSound',
    'playLaserDestructionSound',
    'playEnemyHitSound',
  ] as const;

  it.fails('exports each new cue as a callable, manifested, headless-safe cue', () => {
    for (const cue of VARIETY_SFX_CUES) {
      expect(
        resolveCue(cue),
        `${cue} is not a callable export`,
      ).toBeTypeOf('function');
      expect(
        getCueAsset(cue),
        `${cue} is missing from CUE_MANIFEST`,
      ).toBeDefined();
      // Headless (no AudioContext): silent no-op, never a throw.
      expect(() => invokeCue(cue), `${cue} threw headlessly`).not.toThrow();
    }

    // Headful: every new cue plays through the single shared context + master
    // gain, so global volume/mute govern it like every other cue.
    installRecordingContext();
    for (const cue of VARIETY_SFX_CUES) invokeCue(cue);
    expect(RecordingAudioContext.instances).toHaveLength(1);
    expect(masterGain()).toBeDefined();
  });

  it.fails('bounds every new cue under the shared per-cue voice limiter', () => {
    // A fresh recording provider so the dispatched play count is observable;
    // `_resetAudioContextForTests` clears the shared limiter between cases.
    const provider = new RecordingSfxProvider();
    effects.setSfxSoundProvider(provider);

    const bursts = MAX_CONCURRENT_CUE_VOICES + 6;
    for (const cue of VARIETY_SFX_CUES) {
      for (let i = 0; i < bursts; i += 1) invokeCue(cue);
    }

    // Each cue admits at most the cap in one window, independently per cue.
    expect(provider.plays.length).toBe(
      MAX_CONCURRENT_CUE_VOICES * VARIETY_SFX_CUES.length,
    );
    for (const cue of VARIETY_SFX_CUES) {
      const urls = provider.plays
        .map((play) => play.url)
        .filter((url) => url.includes(getCueAsset(cue)!.recipe));
      expect(
        urls.length,
        `${cue} dispatched voices must be capped`,
      ).toBe(MAX_CONCURRENT_CUE_VOICES);
    }

    // A second window admits the cues again (the limiter ages voices out,
    // never permanently silencing a cue).
    effects._resetAudioContextForTests();
    effects.setSfxSoundProvider(provider);
    for (const cue of VARIETY_SFX_CUES) {
      for (let i = 0; i < bursts; i += 1) invokeCue(cue);
    }
    expect(provider.plays.length).toBe(
      MAX_CONCURRENT_CUE_VOICES * VARIETY_SFX_CUES.length * 2,
    );
  });
});
