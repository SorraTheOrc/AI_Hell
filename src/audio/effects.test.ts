/**
 * Unit tests for the ToneForge playback layer in `src/audio/effects.ts`
 * (AH-0MUTYV92Y000WJ8Z).
 *
 * The playback-contract suite (`effects.contract.test.ts`) pins the
 * headless/single-context/volume behaviour of the *Web Audio provider*. This
 * suite pins the **cue→asset dispatch** logic that sits on top of it: every
 * retained cue resolves to the asset recorded in the manifest, advance cues
 * schedule their fire cue at the cue end, multi-seed cues vary, the thruster
 * delegates to the runtime shim, and the retired cues are gone.
 *
 * A recording {@link SfxSoundProvider} is injected so the assertions observe
 * the cue layer's decisions (asset URL, delay, volume) without touching Web
 * Audio internals.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as effects from './effects';
import { MAX_CONCURRENT_CUE_VOICES } from './cueVoiceLimiter';
import { HOLD_FULL_FIRE_VOLUME_SCALE } from '../core/rules';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  saveSettings,
} from '../core/settingsStore';
import {
  CUE_MANIFEST,
  RETIRED_CUES,
  assetUrlFor,
  cueAssetUrl,
  type CueManifestEntry,
} from './cueManifest';
import {
  SIXTEENTH_NOTE_SUBDIVISIONS,
  beatSubdivisionMs,
  createBeatClock,
} from '../utils/beat';
import { mineralChimeRate } from './mineralChime';
import {
  RecordingAudioContext,
  RecordingSfxProvider,
  lastSourceFrequency,
  resetRecordingAudioContext,
} from '../test/audioTestDouble';

/** Non-empty argument lists for the cues that take parameters. */
const CUE_ARGS: Record<string, unknown[]> = {
  playVolumeFeedback: [0.5],
  playPlayerDestructionSound: [0.5],
  updateThrusterSound: [0.5],
  playBossPhaseCue: [1],
};

function invokeCue(name: string): void {
  const fn = (effects as unknown as Record<string, unknown>)[name];
  if (typeof fn !== 'function') throw new Error(`${name} is not exported`);
  (fn as (...args: unknown[]) => void)(...(CUE_ARGS[name] ?? []));
}

/** The baked URL(s) a manifest entry may legitimately resolve to. */
function allowedUrls(entry: CueManifestEntry): string[] {
  return entry.seeds.length > 0
    ? entry.seeds.map((seed) => `audio/sfx/${entry.recipe}.${seed}.wav`)
    : [assetUrlFor(entry)];
}

// The shared recording `SfxSoundProvider` double (records asset URL, delay,
// volume and loop; exposes the master volume/mute/stop lifecycle).
let recording: RecordingSfxProvider;

beforeEach(() => {
  recording = new RecordingSfxProvider();
  effects.setSfxSoundProvider(recording);
});

afterEach(() => {
  effects._resetAudioContextForTests();
});

// ── 1. Cue → baked asset mapping ────────────────────────────────────

describe('cue → baked asset mapping', () => {
  it('every manifest cue plays its mapped baked asset', () => {
    for (const entry of CUE_MANIFEST) {
      if (entry.delivery === 'runtime-shim') continue;
      recording.plays.length = 0;
      invokeCue(entry.cue);
      expect(recording.plays.length, `${entry.cue} played nothing`).toBeGreaterThan(0);
      expect(allowedUrls(entry), `${entry.cue}`).toContain(recording.plays[0].url);
    }
  });

  it('a shared existing-recipe cue resolves to the sibling baked variant', () => {
    // playVolumeFeedback reuses the aihell-player-hull-breach recipe, which is
    // baked for playPlayerDestructionSound at seed 32120.
    effects.playVolumeFeedback(0.5);
    expect(recording.plays[0].url).toBe('audio/sfx/aihell-player-hull-breach.32120.wav');

    // A genuinely existing ToneForge recipe uses the default seed.
    effects.playPowerUpCollectSound();
    expect(recording.plays[1].url).toBe('audio/sfx/card-token-earn.1.wav');
  });

  it('playCountdownTickSound resolves to the baked countdown-tick asset (AH-0MV55OA93008OUL1)', () => {
    effects.playCountdownTickSound();
    expect(recording.plays).toHaveLength(1);
    // New recipe, single seed 32264 — resolves deterministically.
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-countdown-tick.32264.wav',
    );
  });

  it('playMineralCollectChimeSound resolves the baked chime at the ladder rate (AH-0MWNMRD6I002CCVT)', () => {
    effects.playMineralCollectChimeSound(0);
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-mineral-chime.32292.wav',
    );
    expect(recording.plays[0].rate).toBe(mineralChimeRate(0));

    // The chime climbs the A-minor ladder with the streak step.
    recording.plays.length = 0;
    effects.playMineralCollectChimeSound(3);
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-mineral-chime.32292.wav',
    );
    expect(recording.plays[0].rate).toBe(mineralChimeRate(3));
    expect(recording.plays[0].rate).toBeGreaterThan(mineralChimeRate(0));
  });

  it('playCannonImpactSound resolves to the baked cannon-impact asset (AH-0MV8228YW0050IXS)', () => {
    effects.playCannonImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-cannon-impact.32209.wav',
    );
  });

  it('playWeaponImpactCue dispatches a weapon’s baked impact cue (AH-0MV8228YW0050IXS)', () => {
    effects.playWeaponImpactCue('playCannonImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-cannon-impact.32209.wav',
    );
  });

  it('playWeaponImpactCue is a safe no-op for an unmapped cue name (impact flash still plays)', () => {
    expect(() => effects.playWeaponImpactCue('playNotARealCue')).not.toThrow();
    expect(recording.plays).toHaveLength(0);
  });

  it('playNovaImpactSound resolves to the baked nova-impact asset (AH-0MV822BPT002GF17)', () => {
    effects.playNovaImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-nova-impact.32273.wav',
    );
  });

  it('playMortarImpactSound resolves to the baked mortar-impact asset (AH-0MV822C250051OVN)', () => {
    effects.playMortarImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-mortar-impact.32274.wav',
    );
  });

  it('playArcImpactSound resolves to the baked arc-impact asset (AH-0MV822CE7004MQ14)', () => {
    effects.playArcImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-arc-impact.32275.wav',
    );
  });

  it('playWeaponImpactCue dispatches the arc impact cue (AH-0MV822CE7004MQ14)', () => {
    effects.playWeaponImpactCue('playArcImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-arc-impact.32275.wav',
    );
  });

  it('playRailgunImpactSound resolves to the baked railgun-impact asset (AH-0MVMIGVCE004VSNA)', () => {
    effects.playRailgunImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-railgun-impact.32278.wav',
    );
  });

  it('playWeaponImpactCue dispatches the railgun impact cue (AH-0MVMIGVCE004VSNA)', () => {
    effects.playWeaponImpactCue('playRailgunImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-railgun-impact.32278.wav',
    );
  });

  it('playShardSwarmImpactSound resolves to the baked shard-swarm-impact asset (AH-0MVV0WMTE0007NGS)', () => {
    effects.playShardSwarmImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-shard-swarm-impact.32280.wav',
    );
  });

  it('playWeaponImpactCue dispatches the shard swarm impact cue (AH-0MVV0WMTE0007NGS)', () => {
    effects.playWeaponImpactCue('playShardSwarmImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-shard-swarm-impact.32280.wav',
    );
  });

  it('playRearGuardImpactSound resolves to the baked rear-guard-impact asset (AH-0MVV0WN96007TU9J)', () => {
    effects.playRearGuardImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-rear-guard-impact.32282.wav',
    );
  });

  it('playWeaponImpactCue dispatches the rear guard impact cue (AH-0MVV0WN96007TU9J)', () => {
    effects.playWeaponImpactCue('playRearGuardImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-rear-guard-impact.32282.wav',
    );
  });

  it('playBroadsideImpactSound resolves to the baked broadside-impact asset (AH-0MVV0WNOX0078G9G)', () => {
    effects.playBroadsideImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-broadside-impact.32284.wav',
    );
  });

  it('playWeaponImpactCue dispatches the broadside impact cue (AH-0MVV0WNOX0078G9G)', () => {
    effects.playWeaponImpactCue('playBroadsideImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-broadside-impact.32284.wav',
    );
  });

  it('playHeavySlugImpactSound resolves to the baked heavy-slug-impact asset (AH-0MVV0WO4M001KEDG)', () => {
    effects.playHeavySlugImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-heavy-slug-impact.32286.wav',
    );
  });

  it('playWeaponImpactCue dispatches the heavy slug impact cue (AH-0MVV0WO4M001KEDG)', () => {
    effects.playWeaponImpactCue('playHeavySlugImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-heavy-slug-impact.32286.wav',
    );
  });

  it('playSpreadImpactSound resolves to the baked spread-impact asset (AH-0MV8229B9009DQGA)', () => {
    effects.playSpreadImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-spread-impact.32218.wav',
    );
  });

  it('playWeaponImpactCue dispatches the spread impact cue (AH-0MV8229B9009DQGA)', () => {
    effects.playWeaponImpactCue('playSpreadImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-spread-impact.32218.wav',
    );
  });

  it('playDualImpactSound resolves to the baked dual-impact asset (AH-0MV8229NM009CZOA)', () => {
    effects.playDualImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-dual-impact.32265.wav',
    );
  });

  it('playWeaponImpactCue dispatches the dual impact cue (AH-0MV8229NM009CZOA)', () => {
    effects.playWeaponImpactCue('playDualImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-dual-impact.32265.wav',
    );
  });

  it('playRapidImpactSound resolves to the baked rapid-impact asset (AH-0MV822A03006UT2P)', () => {
    effects.playRapidImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-rapid-impact.32266.wav',
    );
  });

  it('playWeaponImpactCue dispatches the rapid impact cue (AH-0MV822A03006UT2P)', () => {
    effects.playWeaponImpactCue('playRapidImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-rapid-impact.32266.wav',
    );
  });

  it('playWaveLaserFireSound resolves to the baked wave-laser fire asset (AH-0MV822ACO007CEZF)', () => {
    effects.playWaveLaserFireSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-wave-laser-fire.32219.wav',
    );
  });

  it('playWaveLaserImpactSound resolves to the baked wave-laser impact asset (AH-0MV822ACO007CEZF)', () => {
    effects.playWaveLaserImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-wave-laser-impact.32231.wav',
    );
  });

  it('playWeaponImpactCue dispatches the wave-laser impact cue (AH-0MV822ACO007CEZF)', () => {
    effects.playWeaponImpactCue('playWaveLaserImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-wave-laser-impact.32231.wav',
    );
  });

  it('playClusterImpactSound resolves to the baked cluster-impact asset (AH-0MV822B1B0048UZT)', () => {
    effects.playClusterImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-cluster-impact.32270.wav',
    );
  });

  it('playWeaponImpactCue dispatches the cluster impact cue (AH-0MV822B1B0048UZT)', () => {
    effects.playWeaponImpactCue('playClusterImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-cluster-impact.32270.wav',
    );
  });

  it('playOptionsImpactSound resolves to the baked options-impact asset (AH-0MV822BDN008IYL6)', () => {
    effects.playOptionsImpactSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-options-impact.32272.wav',
    );
  });

  it('playWeaponImpactCue dispatches the options impact cue (AH-0MV822BDN008IYL6)', () => {
    effects.playWeaponImpactCue('playOptionsImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-options-impact.32272.wav',
    );
  });

  it('playCountdownTickSound rises in pitch with each beat (AH-0MV722WJS0075UTZ)', () => {
    // Count 3 (step 0) is the base rate, 2 and 1 rise above it.
    effects.playCountdownTickSound(0);
    effects.playCountdownTickSound(1);
    effects.playCountdownTickSound(2);
    expect(recording.plays.map((p) => p.rate)).toEqual([
      1,
      effects.countdownTickRate(1),
      effects.countdownTickRate(2),
    ]);
    // Strictly rising: base < +major third < +perfect fifth.
    expect(recording.plays[1].rate).toBeGreaterThan(recording.plays[0].rate);
    expect(recording.plays[2].rate).toBeGreaterThan(recording.plays[1].rate);
    // Same baked asset for every beat — only the rate (pitch) changes.
    for (const play of recording.plays) {
      expect(play.url).toBe('audio/sfx/aihell-countdown-tick.32264.wav');
    }
  });

  it('countdownTickRate clamps bad steps to the base / highest baked step', () => {
    expect(effects.countdownTickRate(0)).toBe(1);
    expect(effects.countdownTickRate(-1)).toBe(1);
    expect(effects.countdownTickRate(99)).toBe(effects.countdownTickRate(2));
    expect(effects.countdownTickRate(Number.NaN)).toBe(1);
  });

  it('multi-seed cues vary across invocations', () => {
    const spy = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0.5)
      .mockReturnValueOnce(0.999);

    const urls = new Set<string>();
    for (let i = 0; i < 3; i += 1) {
      recording.plays.length = 0;
      effects.playDestructionSound();
      urls.add(recording.plays[0].url);
    }
    spy.mockRestore();

    expect(urls.size).toBe(3);
    for (const url of urls) {
      expect(allowedUrls(cueEntry('playDestructionSound'))).toContain(url);
    }
  });

  it('the Boss phase cue maps each phase to its own seeded variant', () => {
    const seeds = cueEntry('playBossPhaseCue').seeds;
    expect(seeds).toHaveLength(4);
    seeds.forEach((seed, i) => {
      recording.plays.length = 0;
      effects.playBossPhaseCue(i + 1);
      expect(recording.plays[0].url).toBe(
        `audio/sfx/aihell-boss-phase-cue.${seed}.wav`,
      );
    });
  });

  it('removed cues are no longer exported', () => {
    for (const name of [
      ...RETIRED_CUES,
      'blip',
      'explosionPitchFactor',
      'EXPLOSION_PITCH_JITTER',
    ]) {
      expect((effects as unknown as Record<string, unknown>)[name]).toBeUndefined();
    }
  });
});

function cueEntry(cue: string): CueManifestEntry {
  const entry = CUE_MANIFEST.find((e) => e.cue === cue);
  if (entry === undefined) throw new Error(`no manifest entry for ${cue}`);
  return entry;
}

// ── 2. Advance cues — gap-free cue → fire ───────────────────────────

describe('advance cues (parent AC8)', () => {
  it('every advance duration is at least 500 ms', () => {
    expect(effects.SCOUT_ADVANCE_CUE_DURATION).toBeGreaterThanOrEqual(0.5);
    expect(effects.PHASER_ADVANCE_CUE_DURATION).toBeGreaterThanOrEqual(0.5);
    expect(effects.TANK_ADVANCE_CUE_DURATION).toBeGreaterThanOrEqual(0.5);
  });

  const cases: Array<[string, string, number]> = [
    ['playTankAdvanceCue', 'playTankFireSound', effects.TANK_ADVANCE_CUE_DURATION],
    ['playPhaserAdvanceCue', 'playPhaserFireSound', effects.PHASER_ADVANCE_CUE_DURATION],
    ['playScoutAdvanceCue', 'playScoutFireSound', effects.SCOUT_ADVANCE_CUE_DURATION],
  ];

  it.each(cases)('%s → %s has no gap', (advance, fire, duration) => {
    invokeCue(advance);
    expect(recording.plays[0].delay).toBe(0);
    invokeCue(fire);
    expect(recording.plays[1].delay).toBe(duration);
  });
});

// ── 3. Volume scaling + master delegation ───────────────────────────

describe('volume and mute', () => {
  it('playPlayerDestructionSound scales its playback volume by the family trim', () => {
    effects.playPlayerDestructionSound(0.3);
    expect(recording.plays[0].volume).toBeCloseTo(
      0.3 * effects.EXPLOSION_VOLUME_SCALE,
      10,
    );
    effects.playPlayerDestructionSound();
    expect(recording.plays[1].volume).toBeCloseTo(
      effects.EXPLOSION_VOLUME_SCALE,
      10,
    );
  });

  it('playVolumeFeedback forwards the selected volume', () => {
    effects.playVolumeFeedback(0.5);
    expect(recording.plays[0].volume).toBe(0.5);
  });

  it('setSfxVolume and setSfxMuted delegate to the provider', () => {
    effects.setSfxVolume(0.4);
    effects.setSfxMuted(true);
    expect(recording.volumes).toEqual([0.4]);
    expect(recording.mutes).toEqual([true]);
  });
});

// ── 2b. Persisted audio settings applied at boot (AH-0MX59DO6L001HH5E) ──
//
// The defect: `SettingsScene.create()` was the only caller of the volume/mute
// setters, so a returning player who had muted the game still heard SFX until
// they opened Settings. These cases pin the boot apply (`installGameAudio`) and
// the shared helper as the one seam both entry points use.

describe('persisted audio settings applied at boot (AH-0MX59DO6L001HH5E)', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('applyPersistedAudioSettings applies the stored volume and mute', () => {
    saveSettings({ ...DEFAULT_SETTINGS, sfxVolume: 0.35, sfxMuted: true });

    effects.applyPersistedAudioSettings();

    expect(recording.volumes).toEqual([0.35]);
    expect(recording.mutes).toEqual([true]);
  });

  it('installGameAudio — the boot hook — applies the stored settings', () => {
    saveSettings({ ...DEFAULT_SETTINGS, sfxVolume: 0.3, sfxMuted: true });

    effects.installGameAudio(null);

    expect(recording.volumes).toEqual([0.3]);
    expect(recording.mutes).toEqual([true]);
  });

  it('defaults: with no stored settings the provider is left full and unmuted', () => {
    window.localStorage.clear();

    effects.applyPersistedAudioSettings();

    expect(recording.volumes).toEqual([1]);
    expect(recording.mutes).toEqual([false]);
  });

  it('corrupt storage falls back to the defaults and never throws', () => {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, '{not valid json');

    expect(() => effects.applyPersistedAudioSettings()).not.toThrow();
    expect(recording.volumes).toEqual([1]);
    expect(recording.mutes).toEqual([false]);
  });

  it('is a safe no-op without an AudioContext (headless)', () => {
    delete (window as unknown as { AudioContext?: unknown }).AudioContext;
    delete (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext;
    effects._resetAudioContextForTests();
    saveSettings({ ...DEFAULT_SETTINGS, sfxVolume: 0.2, sfxMuted: true });

    expect(() => effects.installGameAudio(null)).not.toThrow();
    expect(effects.getAudioContext()).toBeNull();
  });
});

// ── 3a. Tank/Scout fire-sequence volume (AH-0MV74ROYR009X8U3) ──────

describe('Tank/Scout fire-sequence volume (AH-0MV74ROYR009X8U3)', () => {
  // The per-sequence 0.5 precedent composed with the family trim
  // (AH-0MVZVMZOQ00076QF) — effective gain 0.30.
  const composed =
    effects.TANK_SCOUT_FIRE_VOLUME_SCALE *
    effects.ENEMY_WEAPON_FIRE_VOLUME_SCALE;

  it('TANK_SCOUT_FIRE_VOLUME_SCALE is a single named 0.5 tunable', () => {
    expect(effects.TANK_SCOUT_FIRE_VOLUME_SCALE).toBe(0.5);
  });

  it('playTankAdvanceCue plays the tank advance whine at the composed trim', () => {
    effects.playTankAdvanceCue();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe('audio/sfx/aihell-tank-advance.32140.wav');
    expect(recording.plays[0].volume).toBeCloseTo(composed, 10);
    // The no-gap advance cue is not delayed.
    expect(recording.plays[0].delay).toBe(0);
  });

  it('playTankFireSound plays the baked tank-fire asset at the composed trim', () => {
    effects.playTankFireSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe('audio/sfx/aihell-tank-fire.32141.wav');
    expect(recording.plays[0].volume).toBeCloseTo(composed, 10);
    // The advance-cue no-gap delay is preserved.
    expect(recording.plays[0].delay).toBe(effects.TANK_ADVANCE_CUE_DURATION);
  });

  it('playScoutAdvanceCue plays the scout advance blip at the composed trim', () => {
    effects.playScoutAdvanceCue();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe('audio/sfx/aihell-scout-advance.32180.wav');
    expect(recording.plays[0].volume).toBeCloseTo(composed, 10);
    // The no-gap advance cue is not delayed.
    expect(recording.plays[0].delay).toBe(0);
  });

  it('playScoutFireSound plays the baked scout laser asset at the composed trim', () => {
    effects.playScoutFireSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe('audio/sfx/aihell-scout-fire.32181.wav');
    expect(recording.plays[0].volume).toBeCloseTo(composed, 10);
    // The advance-cue no-gap delay is preserved.
    expect(recording.plays[0].delay).toBe(effects.SCOUT_ADVANCE_CUE_DURATION);
  });
});

// ── 3a-ii. Phaser fire-sequence volume (AH-0MVFHE6VP006GEX0) ─────────

describe('Phaser fire-sequence volume (AH-0MVFHE6VP006GEX0)', () => {
  // The per-sequence 0.5 precedent composed with the family trim
  // (AH-0MVZVMZOQ00076QF) — effective gain 0.30.
  const composed =
    effects.PHASER_FIRE_VOLUME_SCALE * effects.ENEMY_WEAPON_FIRE_VOLUME_SCALE;

  it('PHASER_FIRE_VOLUME_SCALE is a single named 0.5 tunable', () => {
    expect(effects.PHASER_FIRE_VOLUME_SCALE).toBe(0.5);
  });

  it('playPhaserAdvanceCue plays the phaser advance tell at the composed trim', () => {
    effects.playPhaserAdvanceCue();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      assetUrlFor(cueEntry('playPhaserAdvanceCue')),
    );
    expect(recording.plays[0].volume).toBeCloseTo(composed, 10);
    // The no-gap advance cue is not delayed.
    expect(recording.plays[0].delay).toBe(0);
  });

  it('playPhaserFireSound plays the baked phaser-fire asset at the composed trim', () => {
    effects.playPhaserFireSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      assetUrlFor(cueEntry('playPhaserFireSound')),
    );
    expect(recording.plays[0].volume).toBeCloseTo(composed, 10);
    // The advance-cue no-gap delay is preserved unchanged.
    expect(recording.plays[0].delay).toBe(effects.PHASER_ADVANCE_CUE_DURATION);
  });
});

// ── 3a-iii. SFX mix — explosion + enemy-weapon trim (AH-0MVZVMZOQ00076QF) ──
//
// The producer asked for enemy weapon fire and explosions to come down by
// around 40%. The trim is a runtime ×0.6 family scale expressed as two named
// constants; these tests assert the resulting **effective** playback gain
// through the recording provider, the single-application rule, the preserved
// caller trims, and that out-of-scope cues keep their previous gain.

describe('SFX mix — explosion + enemy-weapon trim (AH-0MVZVMZOQ00076QF)', () => {
  it('exports one named 0.6 tunable per family', () => {
    expect(effects.ENEMY_WEAPON_FIRE_VOLUME_SCALE).toBe(0.6);
    expect(effects.EXPLOSION_VOLUME_SCALE).toBe(0.6);
  });

  it('enemy weapon fire lands on the target effective gains (AC1)', () => {
    const cases: Array<[string, () => void, number]> = [
      ['playTankAdvanceCue', () => effects.playTankAdvanceCue(), 0.3],
      ['playTankFireSound', () => effects.playTankFireSound(), 0.3],
      ['playScoutAdvanceCue', () => effects.playScoutAdvanceCue(), 0.3],
      ['playScoutFireSound', () => effects.playScoutFireSound(), 0.3],
      ['playPhaserAdvanceCue', () => effects.playPhaserAdvanceCue(), 0.3],
      ['playPhaserFireSound', () => effects.playPhaserFireSound(), 0.3],
      ['playDiverFireSound', () => effects.playDiverFireSound(), 0.6],
      ['playBossFireSound', () => effects.playBossFireSound(), 0.6],
      ['playSwarmBurstSound', () => effects.playSwarmBurstSound(), 0.6],
    ];
    for (const [cue, play, gain] of cases) {
      recording.plays.length = 0;
      play();
      expect(recording.plays.length, cue).toBe(1);
      expect(recording.plays[0].volume, cue).toBeCloseTo(gain, 10);
    }
  });

  it('keeps the advance→fire no-gap scheduling unchanged (AC1)', () => {
    effects.playTankAdvanceCue();
    effects.playTankFireSound();
    effects.playScoutAdvanceCue();
    effects.playScoutFireSound();
    effects.playPhaserAdvanceCue();
    effects.playPhaserFireSound();
    expect(recording.plays.map((play) => play.delay)).toEqual([
      0,
      effects.TANK_ADVANCE_CUE_DURATION,
      0,
      effects.SCOUT_ADVANCE_CUE_DURATION,
      0,
      effects.PHASER_ADVANCE_CUE_DURATION,
    ]);
  });

  it('explosion cues land on the target effective gains (AC2)', () => {
    const cases: Array<[string, () => void]> = [
      ['playDestructionSound', () => effects.playDestructionSound()],
      ['playDiverDestructionSound', () => effects.playDiverDestructionSound()],
      ['playBossDestructionSound', () => effects.playBossDestructionSound()],
      ['playPlayerDestructionSound', () => effects.playPlayerDestructionSound()],
      ['playVictoryExplosionSound', () => effects.playVictoryExplosionSound()],
      ['playBulletDestructionSound', () => effects.playBulletDestructionSound()],
      [
        'playEnemyForceFieldBreakSound',
        () => effects.playEnemyForceFieldBreakSound(),
      ],
      ['playBossHitSound', () => effects.playBossHitSound()],
    ];
    for (const [cue, play] of cases) {
      recording.plays.length = 0;
      play();
      expect(recording.plays.length, cue).toBe(1);
      expect(recording.plays[0].volume, cue).toBeCloseTo(0.6, 10);
    }
  });

  it('the force-field-break alias plays the bullet tick at the same single trim (AC2)', () => {
    effects.playBulletDestructionSound();
    effects.playEnemyForceFieldBreakSound();
    expect(recording.plays).toHaveLength(2);
    expect(recording.plays[1].url).toBe(recording.plays[0].url);
    expect(recording.plays[1].volume).toBeCloseTo(recording.plays[0].volume, 10);
  });

  it('composes caller volumes multiplicatively instead of replacing them (AC2)', () => {
    effects.playDestructionSound({ volume: 0.3 });
    effects.playBossDestructionSound({ volume: 0.65 });
    effects.playPlayerDestructionSound(0.5);
    effects.playVictoryExplosionSound({ volume: 0.55 });
    expect(recording.plays.map((play) => play.volume)).toEqual([
      0.18, 0.39, 0.3, 0.33,
    ]);
  });

  it('applies the mini-boss sweep per-role trims on top of the family trim (AC2)', () => {
    const cases: Array<[number, number]> = [
      [0.55, 0.33],
      [0.3, 0.18],
      [0.4, 0.24],
      [0.65, 0.39],
    ];
    for (const [caller, expected] of cases) {
      recording.plays.length = 0;
      effects.playMiniBossSweepSound('playDestructionSound', {
        delay: 0.2,
        volume: caller,
      });
      expect(recording.plays[0].volume).toBeCloseTo(expected, 10);
    }
  });

  it('scales the shared swarm burst exactly once, never twice (AC2)', () => {
    effects.playSwarmBurstSound();
    expect(recording.plays).toHaveLength(1);
    // 0.6, not 0.6 × 0.6 = 0.36.
    expect(recording.plays[0].volume).toBeCloseTo(0.6, 10);
  });

  it('leaves out-of-scope cues at full gain (AC3)', () => {
    const cases = [
      'playSpawnSound',
      'playDiverDiveStartSound',
      'playBossSpawnSound',
      'playBossPhaseTransitionSound',
      'playBossPhaseCue',
      'playForceFieldReflectSound',
      'playPowerUpCollectSound',
      'playPowerUpBlockedSound',
      'playCannonFireSound',
      'playCannonImpactSound',
      'playNovaImpactSound',
      'playMortarDetonationSound',
      'playCountdownTickSound',
      'playMineralTinkleSound',
      'playVictoryFanfareSound',
      'playDefeatStingSound',
    ];
    for (const cue of cases) {
      recording.plays.length = 0;
      invokeCue(cue);
      expect(recording.plays.length, cue).toBe(1);
      expect(recording.plays[0].volume, cue).toBe(1);
    }
  });

  it('leaves the non-explosive victory firework accents at the caller volume (AC3)', () => {
    effects.playVictoryCrackSound({ delay: 0.1, volume: 0.55 });
    effects.playVictoryPopSound({ delay: 0.2, volume: 0.55 });
    effects.playVictorySparkleSound({ delay: 0.3, volume: 0.55 });
    expect(recording.plays.map((play) => play.volume)).toEqual([
      0.55, 0.55, 0.55,
    ]);
  });
});

// ── 3b. Shared player-weapon fire dispatcher (AH-0MV55O9R5005W6J0) ──

describe('playWeaponFireSound — shared player-fire path', () => {
  it('routes every active player weapon to its baked fire cue', () => {
    const cases: Array<[string, string]> = [
      ['cannon', 'playCannonFireSound'],
      ['spread', 'playSpreadFireSound'],
      ['dual', 'playDualFireSound'],
      ['rapid', 'playRapidFireSound'],
      ['nova', 'playNovaFireSound'],
      ['mortar', 'playMortarFireSound'],
      ['arc', 'playArcFireSound'],
      ['wave_laser', 'playWaveLaserFireSound'],
      ['ricochet', 'playRicochetFireSound'],
      ['cluster', 'playClusterFireSound'],
      ['options', 'playOptionsFireSound'],
      ['railgun', 'playRailgunFireSound'],
      ['shard_swarm', 'playShardSwarmFireSound'],
      ['rear_guard', 'playRearGuardFireSound'],
      ['broadside', 'playBroadsideFireSound'],
      ['heavy_slug', 'playHeavySlugFireSound'],
    ];
    for (const [weaponId, cue] of cases) {
      recording.plays.length = 0;
      effects.playWeaponFireSound(weaponId as never);
      expect(recording.plays.length, `${weaponId} should play`).toBe(1);
      expect(recording.plays[0].url, `${weaponId}`).toBe(
        assetUrlFor(cueEntry(cue)),
      );
    }
  });

  it('passes the metronome reduced-volume option through to playback', () => {
    effects.playWeaponFireSound('cannon', { volume: 0.3 });
    expect(recording.plays[0].volume).toBe(0.3);
  });

  it('defaults to full volume when the overlay omits the option', () => {
    effects.playWeaponFireSound('cannon');
    expect(recording.plays[0].volume).toBe(1);
  });

  it('is a no-op for a weapon id without a baked fire cue', () => {
    // Every catalogue weapon now has a baked fire cue; an unknown id
    // degrades to a silent no-op (matches the per-weapon `_playShootCue`
    // switch behaviour).
    expect(() =>
      effects.playWeaponFireSound('not-a-catalogue-weapon' as never),
    ).not.toThrow();
    expect(recording.plays).toHaveLength(0);
  });

  it('plays the baked ricochet fire cue', () => {
    effects.playWeaponFireSound('ricochet');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe('audio/sfx/aihell-ricochet-fire.32267.wav');
  });

  it('plays the baked cluster-missile fire cue (AH-0MV822B1B0048UZT)', () => {
    effects.playWeaponFireSound('cluster');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe('audio/sfx/aihell-cluster-fire.32269.wav');
  });

  it('plays the baked options fire cue (AH-0MV822BDN008IYL6)', () => {
    effects.playWeaponFireSound('options');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe('audio/sfx/aihell-options-fire.32271.wav');
  });

  it('plays the baked railgun fire cue (AH-0MVMIGVCE004VSNA)', () => {
    effects.playWeaponFireSound('railgun');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-railgun-fire.32277.wav',
    );
  });

  it('routes the railgun metronome ghost fire at the reduced volume', () => {
    effects.playWeaponFireSound('railgun', { volume: 0.3 });
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].volume).toBe(0.3);
  });

  it('plays the baked shard swarm fire cue (AH-0MVV0WMTE0007NGS)', () => {
    effects.playWeaponFireSound('shard_swarm');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-shard-swarm-fire.32279.wav',
    );
  });

  it('routes the shard swarm metronome ghost fire at the reduced volume (AH-0MVV0WMTE0007NGS)', () => {
    // The hold-full metronome resolves the identical asset as live fire and
    // only scales the volume, so a five-shard weapon cannot drift between the
    // two paths.
    effects.playWeaponFireSound('shard_swarm', { volume: 0.3 });
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-shard-swarm-fire.32279.wav',
    );
    expect(recording.plays[0].volume).toBe(0.3);
  });

  it('the shard swarm cues are distinct assets from the cannon\u2019s (AH-0MVV0WMTE0007NGS)', () => {
    // Distinctness is asserted through the public dispatch API: the Shard
    // Swarm cannot alias the Cannon's fire thump or impact smack.
    effects.playWeaponFireSound('cannon');
    effects.playWeaponFireSound('shard_swarm');
    effects.playWeaponImpactCue('playCannonImpactSound');
    effects.playWeaponImpactCue('playShardSwarmImpactSound');
    expect(recording.plays).toHaveLength(4);
    expect(recording.plays[1].url).not.toBe(recording.plays[0].url);
    expect(recording.plays[3].url).not.toBe(recording.plays[2].url);
  });

  it('plays the baked rear guard fire cue (AH-0MVV0WN96007TU9J)', () => {
    effects.playWeaponFireSound('rear_guard');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-rear-guard-fire.32281.wav',
    );
  });

  it('routes the rear guard metronome ghost fire at the reduced volume (AH-0MVV0WN96007TU9J)', () => {
    // The hold-full metronome resolves the identical asset as live fire and
    // only scales the volume, so the rearward cue cannot drift between the two
    // paths.
    effects.playWeaponFireSound('rear_guard', { volume: 0.3 });
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-rear-guard-fire.32281.wav',
    );
    expect(recording.plays[0].volume).toBe(0.3);
  });

  it('the rear guard cues are distinct assets from the cannon\u2019s (AH-0MVV0WN96007TU9J)', () => {
    // Distinctness is asserted through the public dispatch API: the Rear Guard
    // cannot alias the Cannon's forward fire thump or impact crack, so the
    // backward shot stays identifiable by ear.
    effects.playWeaponFireSound('cannon');
    effects.playWeaponFireSound('rear_guard');
    effects.playWeaponImpactCue('playCannonImpactSound');
    effects.playWeaponImpactCue('playRearGuardImpactSound');
    expect(recording.plays).toHaveLength(4);
    expect(recording.plays[1].url).not.toBe(recording.plays[0].url);
    expect(recording.plays[3].url).not.toBe(recording.plays[2].url);
  });

  it('plays the baked broadside fire cue (AH-0MVV0WNOX0078G9G)', () => {
    effects.playWeaponFireSound('broadside');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-broadside-fire.32283.wav',
    );
  });

  it('routes the broadside metronome ghost fire at the reduced volume (AH-0MVV0WNOX0078G9G)', () => {
    // The hold-full metronome resolves the identical asset as live fire and
    // only scales the volume, so the two-sided cue cannot drift between the two
    // paths.
    effects.playWeaponFireSound('broadside', { volume: 0.3 });
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-broadside-fire.32283.wav',
    );
    expect(recording.plays[0].volume).toBe(0.3);
  });

  it('a broadside shot plays the two-sided pair cue once, not once per dart (AH-0MVV0WNOX0078G9G)', () => {
    // One shot fires two perpendicular darts but dispatches a **single** baked
    // cue that already contains the pair — the seam must not double-dispatch
    // (which is what would make it sound like two Cannons).
    effects.playWeaponFireSound('broadside');
    expect(recording.plays).toHaveLength(1);
  });

  it('the broadside cues are distinct assets from the cannon\u2019s (AH-0MVV0WNOX0078G9G)', () => {
    effects.playWeaponFireSound('cannon');
    effects.playWeaponFireSound('broadside');
    effects.playWeaponImpactCue('playCannonImpactSound');
    effects.playWeaponImpactCue('playBroadsideImpactSound');
    expect(recording.plays).toHaveLength(4);
    expect(recording.plays[1].url).not.toBe(recording.plays[0].url);
    expect(recording.plays[3].url).not.toBe(recording.plays[2].url);
  });

  it('plays the baked heavy slug fire cue (AH-0MVV0WO4M001KEDG)', () => {
    effects.playWeaponFireSound('heavy_slug');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-heavy-slug-fire.32285.wav',
    );
  });

  it('routes the heavy slug metronome ghost fire at the reduced volume (AH-0MVV0WO4M001KEDG)', () => {
    // The hold-full metronome resolves the identical asset as live fire and
    // only scales the volume, so the heaviest cue cannot drift between the two
    // paths.
    effects.playWeaponFireSound('heavy_slug', { volume: 0.3 });
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-heavy-slug-fire.32285.wav',
    );
    expect(recording.plays[0].volume).toBe(0.3);
  });

  it('a heavy slug shot dispatches its single-shot cue exactly once (AH-0MVV0WO4M001KEDG)', () => {
    // One shot fires one huge shell — the seam must dispatch the baked cue
    // once per shot, never once per sub-projectile.
    effects.playWeaponFireSound('heavy_slug');
    expect(recording.plays).toHaveLength(1);
  });

  it('the heavy slug cues are distinct assets from the mortar\u2019s (AH-0MVV0WO4M001KEDG)', () => {
    // The heaviest launch must not alias the Mortar's detonation/impact: the
    // baked assets are separate, so a player hears which weapon fired. The
    // Mortar impact cue is compared through its direct export (it is an AOE
    // weapon and so deliberately absent from `PLAYER_WEAPON_IMPACT_CUES`).
    effects.playWeaponFireSound('heavy_slug');
    effects.playWeaponFireSound('mortar');
    effects.playHeavySlugImpactSound();
    effects.playMortarImpactSound();
    expect(recording.plays).toHaveLength(4);
    expect(recording.plays[1].url).not.toBe(recording.plays[0].url);
    expect(recording.plays[3].url).not.toBe(recording.plays[2].url);
  });
});

// ── 3c. Wave laser level (AH-0MW10K39E006CG0A) ──────────────────────
//
// The producer asked for the wave laser to sit 1.5× louder than before. The
// boost rides the same named-constant runtime mechanism as the family trims
// (`WAVE_LASER_VOLUME_SCALE`) so the baked WAVs, recipes and checksums stay
// untouched, and it composes multiplicatively with a caller volume so the
// hold-full metronome still composites rather than being replaced. Both entry
// points are pinned: the live fire path is the shared dispatcher (the direct
// export has no runtime caller), the live impact path is the shared impact
// seam, which dispatches through the direct export.

describe('wave laser level (AH-0MW10K39E006CG0A)', () => {
  it('exports a single named 1.5× scale', () => {
    expect(effects.WAVE_LASER_VOLUME_SCALE).toBe(1.5);
  });

  it('plays live fire 1.5× louder through the shared dispatcher', () => {
    effects.playWeaponFireSound('wave_laser');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-wave-laser-fire.32219.wav',
    );
    expect(recording.plays[0].volume).toBe(effects.WAVE_LASER_VOLUME_SCALE);
  });

  it('composes the boost with the hold-full metronome volume', () => {
    // The metronome ghost must stay quieter than live fire while still
    // carrying the boost — the scales multiply, neither replaces the other.
    effects.playWeaponFireSound('wave_laser', {
      volume: HOLD_FULL_FIRE_VOLUME_SCALE,
    });
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].volume).toBeCloseTo(
      HOLD_FULL_FIRE_VOLUME_SCALE * effects.WAVE_LASER_VOLUME_SCALE,
    );
  });

  it('the direct fire and impact exports carry the boost', () => {
    effects.playWaveLaserFireSound();
    effects.playWaveLaserImpactSound();
    expect(recording.plays.map((play) => play.url)).toEqual([
      'audio/sfx/aihell-wave-laser-fire.32219.wav',
      'audio/sfx/aihell-wave-laser-impact.32231.wav',
    ]);
    expect(recording.plays.map((play) => play.volume)).toEqual([
      effects.WAVE_LASER_VOLUME_SCALE,
      effects.WAVE_LASER_VOLUME_SCALE,
    ]);
  });

  it('carries the boost on the live impact path (weapon-catalogue cue)', () => {
    effects.playWeaponImpactCue('playWaveLaserImpactSound');
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-wave-laser-impact.32231.wav',
    );
    expect(recording.plays[0].volume).toBe(effects.WAVE_LASER_VOLUME_SCALE);
  });

  it('leaves every other player weapon at its existing level (scope guard)', () => {
    effects.playWeaponFireSound('cannon');
    effects.playWeaponImpactCue('playCannonImpactSound');
    effects.playWeaponFireSound('railgun');
    effects.playWeaponImpactCue('playRailgunImpactSound');
    effects.playWeaponFireSound('heavy_slug');
    expect(recording.plays.map((play) => play.volume)).toEqual([
      1, 1, 1, 1, 1,
    ]);
  });
});

// ── 3c. Weapon-evolution legibility cues (AH-0MWU7BC8E007SOI2) ────

describe('playEvolutionFusionCue / playEvolutionExpiryCue', () => {
  it('the fusion cue plays the cheerful collect chime through the shared funnel', () => {
    effects.playEvolutionFusionCue();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe('audio/sfx/card-token-earn.1.wav');
  });

  it('the expiry cue plays the descending despawn blip through the shared funnel', () => {
    effects.playEvolutionExpiryCue();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-pickup-despawn.32151.wav',
    );
  });

  it('the two cues resolve to different baked assets (distinct, never colour)', () => {
    effects.playEvolutionFusionCue();
    effects.playEvolutionExpiryCue();
    expect(recording.plays).toHaveLength(2);
    expect(recording.plays[0].url).not.toBe(recording.plays[1].url);
  });

  it('both cues respect the shared SFX settings (muted / zero / headless never throw)', () => {
    // Mute / volume 0: the cue still routes through the shared master gain
    // (which is silent), so the dispatchers must not throw or special-case it.
    effects.setSfxVolume(0);
    effects.setSfxMuted(true);
    expect(() => {
      effects.playEvolutionFusionCue();
      effects.playEvolutionExpiryCue();
    }).not.toThrow();
    // They still route through the provider (where mute/volume live).
    expect(recording.plays.length).toBeGreaterThan(0);

    // Headless (no AudioContext at all): a safe no-op, like every cue.
    effects._resetAudioContextForTests();
    effects.setSfxSoundProvider(null);
    expect(effects.getAudioContext()).toBeNull();
    expect(() => {
      effects.playEvolutionFusionCue();
      effects.playEvolutionExpiryCue();
    }).not.toThrow();
  });
});

// ── 4. Dive-sound lifecycle ─────────────────────────────────────────

describe('sustained dive sound', () => {
  it('shares one voice and stops cleanly', () => {
    effects.playDiveSound();
    effects.playDiveSound();
    expect(recording.plays).toHaveLength(1);
    expect(effects._getDiverDiveSoundStateForTests()).not.toBeNull();

    effects.stopDiveSound();
    expect(recording.stops).toBe(1);
    expect(effects._getDiverDiveSoundStateForTests()).toBeNull();
  });

  it('stopDiveSound is a safe no-op when nothing plays', () => {
    expect(() => effects.stopDiveSound()).not.toThrow();
    expect(recording.stops).toBe(0);
  });
});

// ── 4b. Mystery UFO feel cues (AH-0MVSAJMLL00835T8) ────────────────
//
// The UFO feel slices consume these four baked cues plus the warble's stop
// control companion. This slice only ships the wrappers, so the assertions
// pin the delivery contract: the warble is a single shared **looping** voice
// with a stop companion, and the three one-shots play their own asset
// immediately (they are fired in sync with VFX/spill, never beat-delayed).

describe('Mystery UFO feel cues', () => {
  it('the warble shares one looping voice and stops cleanly', () => {
    effects.playMysteryUfoWarbleSound();
    effects.playMysteryUfoWarbleSound();
    expect(recording.plays).toHaveLength(1);
    expect(recording.plays[0].url).toBe(
      cueAssetUrl('playMysteryUfoWarbleSound'),
    );
    expect(recording.plays[0].loop).toBe(true);
    expect(effects._getMysteryUfoWarbleSoundStateForTests()).not.toBeNull();

    effects.stopMysteryUfoWarbleSound();
    expect(recording.stops).toBe(1);
    expect(effects._getMysteryUfoWarbleSoundStateForTests()).toBeNull();
  });

  it('stopMysteryUfoWarbleSound is a safe no-op when nothing plays', () => {
    expect(() => effects.stopMysteryUfoWarbleSound()).not.toThrow();
    expect(recording.stops).toBe(0);
  });

  it('clearing the audio layer releases the active warble voice', () => {
    effects.playMysteryUfoWarbleSound();
    effects._resetAudioContextForTests();
    expect(effects._getMysteryUfoWarbleSoundStateForTests()).toBeNull();
  });

  it('the reward, destroy and tinkle cues play their own asset immediately', () => {
    effects.playMysteryUfoRewardSound();
    effects.playMysteryUfoDestroySound();
    effects.playMineralTinkleSound();

    expect(recording.plays.map((play) => play.url)).toEqual([
      cueAssetUrl('playMysteryUfoRewardSound'),
      cueAssetUrl('playMysteryUfoDestroySound'),
      cueAssetUrl('playMineralTinkleSound'),
    ]);
    expect(recording.plays.every((play) => play.delay === 0)).toBe(true);
    expect(recording.plays.every((play) => play.loop === false)).toBe(true);
  });
});

// ── 5. Thruster hum — runtime-shim delegation ───────────────────────

describe('thruster hum (runtime shim)', () => {
  beforeEach(() => {
    (window as unknown as { AudioContext?: unknown }).AudioContext =
      RecordingAudioContext as unknown as typeof AudioContext;
    effects._resetAudioContextForTests();
    resetRecordingAudioContext();
  });

  afterEach(() => {
    delete (window as unknown as { AudioContext?: unknown }).AudioContext;
    effects._resetAudioContextForTests();
  });

  it('tracks the requested level and stops cleanly', () => {
    effects.updateThrusterSound(0.8);
    const hum = effects._getThrusterHumStateForTests();
    expect(hum).not.toBeNull();
    expect(hum!.currentGain).toBeCloseTo(
      0.8 * effects.THRUSTER_HUM_MAX_VOLUME,
      6,
    );

    effects.stopThrusterSound();
    expect(effects._getThrusterHumStateForTests()).toBeNull();
  });

  it('forwards the shared beat clock so the hum pulses on the cannon grid', () => {
    const clock = createBeatClock();
    effects.setThrusterBeatClock(clock);
    clock.advance(
      beatSubdivisionMs(effects.THRUSTER_HUM_CANNON_SUBDIVISIONS) / 2,
    );

    effects.updateThrusterSound(1);
    const hum = effects._getThrusterHumStateForTests()!;
    expect(hum.currentGain).toBeCloseTo(
      effects.THRUSTER_HUM_MAX_VOLUME *
        (1 - effects.THRUSTER_HUM_AMPLITUDE_MODULATION_DEPTH),
      6,
    );

    // Detaching the clock restores the flat ceiling (no modulation).
    effects.setThrusterBeatClock(null);
    effects.updateThrusterSound(1);
    expect(hum.currentGain).toBeCloseTo(effects.THRUSTER_HUM_MAX_VOLUME, 6);
  });

  it('forwards the side profile (halved gain, one semitone up) through the seam', () => {
    effects.updateThrusterSound(0.8, 'side');
    const hum = effects._getThrusterHumStateForTests();
    expect(hum).not.toBeNull();
    expect(hum!.currentGain).toBeCloseTo(
      0.8 *
        effects.THRUSTER_HUM_MAX_VOLUME *
        effects.THRUSTER_HUM_SIDE_VOLUME_SCALE,
      6,
    );
    const ctx = RecordingAudioContext.instances[0];
    expect(lastSourceFrequency(ctx.oscillators[0])).toBeCloseTo(
      effects.THRUSTER_HUM_BASE_FREQ *
        (1 + 0.8 * 0.12) *
        effects.THRUSTER_HUM_SIDE_PITCH_SCALE,
      6,
    );
  });

  it('keeps the forward profile as the default for existing callers', () => {
    effects.updateThrusterSound(0.8);
    const hum = effects._getThrusterHumStateForTests();
    expect(hum!.currentGain).toBeCloseTo(
      0.8 * effects.THRUSTER_HUM_MAX_VOLUME,
      6,
    );
  });

  it('is a safe no-op without an AudioContext', () => {
    delete (window as unknown as { AudioContext?: unknown }).AudioContext;
    effects._resetAudioContextForTests();

    expect(() => effects.updateThrusterSound(0.5)).not.toThrow();
    expect(() => effects.stopThrusterSound()).not.toThrow();
    expect(effects._getThrusterHumStateForTests()).toBeNull();
  });
});

// ── 6. Beat-synchronised explosion accents (AC2–AC4, AC6) ─────────

describe('beat-synchronised explosion accents', () => {
  const SIXTEENTH_MS = beatSubdivisionMs(SIXTEENTH_NOTE_SUBDIVISIONS); // 187.5

  afterEach(() => {
    effects.setExplosionBeatClock(null);
  });

  it('schedules the enemy/Diver/player destruction cues on the next 16th note', () => {
    const clock = createBeatClock();
    effects.setExplosionBeatClock(clock);
    clock.advance(100); // 87.5 ms to the 187.5 ms tick

    effects.playDestructionSound();
    effects.playDiverDestructionSound();
    effects.playPlayerDestructionSound(0.5);

    expect(recording.plays).toHaveLength(3);
    for (const play of recording.plays) {
      expect(play.delay).toBeCloseTo((SIXTEENTH_MS - 100) / 1000, 6);
    }
    // Player destruction keeps its volume scaling alongside the delay.
    expect(recording.plays[2].volume).toBeCloseTo(
      0.5 * effects.EXPLOSION_VOLUME_SCALE,
      10,
    );
  });

  it('fires immediately when the request is already on a tick', () => {
    const clock = createBeatClock();
    effects.setExplosionBeatClock(clock);
    clock.advance(SIXTEENTH_MS);
    effects.playDestructionSound();
    expect(recording.plays[0].delay).toBe(0);
  });

  it('honours an explicit delay instead of quantising a scheduled cascade', () => {
    // A scripted display (the mini-boss death sweep) owns its own rhythm: an
    // explicit `delay` must be played as given, not moved onto the beat grid.
    const clock = createBeatClock();
    effects.setExplosionBeatClock(clock);
    clock.advance(100); // the accent grid would move this to 87.5 ms

    effects.playDestructionSound({ delay: 0.25, volume: 0.3 });
    effects.playBossDestructionSound({ delay: 0.5, volume: 0.65 });

    expect(recording.plays).toHaveLength(2);
    expect(recording.plays[0].delay).toBe(0.25);
    expect(recording.plays[0].volume).toBeCloseTo(
      0.3 * effects.EXPLOSION_VOLUME_SCALE,
      10,
    );
    expect(recording.plays[1].delay).toBe(0.5);
    expect(recording.plays[1].volume).toBeCloseTo(
      0.65 * effects.EXPLOSION_VOLUME_SCALE,
      10,
    );
  });

  it('does not spend the per-tick accent cap on explicitly scheduled bursts', () => {
    // The cascade schedules its own cues; it must not exhaust the mass-kill
    // accent budget that a real simultaneous kill still needs.
    const clock = createBeatClock();
    effects.setExplosionBeatClock(clock);
    clock.advance(100);

    for (let i = 0; i < effects.EXPLOSION_PER_TICK_CAP + 4; i += 1) {
      effects.playDestructionSound({ delay: i * 0.01 });
    }
    expect(recording.plays).toHaveLength(effects.EXPLOSION_PER_TICK_CAP + 4);

    effects.playDestructionSound();
    expect(recording.plays).toHaveLength(effects.EXPLOSION_PER_TICK_CAP + 5);
  });

  it('stacks several kills in one window onto the same tick (one accent)', () => {
    const clock = createBeatClock();
    effects.setExplosionBeatClock(clock);
    clock.advance(100);
    for (let i = 0; i < effects.EXPLOSION_PER_TICK_CAP; i += 1) {
      effects.playDestructionSound();
    }
    expect(recording.plays).toHaveLength(effects.EXPLOSION_PER_TICK_CAP);
    const delays = recording.plays.map((p) => p.delay);
    expect(new Set(delays).size).toBe(1);
    expect(delays[0]).toBeCloseTo((SIXTEENTH_MS - 100) / 1000, 6);
  });

  it('caps the per-tick accent so a mass kill cannot clip the mix', () => {
    const clock = createBeatClock();
    effects.setExplosionBeatClock(clock);
    clock.advance(100);
    for (let i = 0; i < effects.EXPLOSION_PER_TICK_CAP + 8; i += 1) {
      effects.playDestructionSound();
    }
    expect(recording.plays).toHaveLength(effects.EXPLOSION_PER_TICK_CAP);
  });

  it('opens a fresh accent window once the clock crosses the tick', () => {
    const clock = createBeatClock();
    effects.setExplosionBeatClock(clock);
    clock.advance(100);
    for (let i = 0; i < effects.EXPLOSION_PER_TICK_CAP; i += 1) {
      effects.playDestructionSound();
    }
    expect(recording.plays).toHaveLength(effects.EXPLOSION_PER_TICK_CAP);

    // Cross into the next 16th window: the cap resets.
    clock.advance(SIXTEENTH_MS - 100 + 1);
    effects.playDestructionSound();
    expect(recording.plays).toHaveLength(effects.EXPLOSION_PER_TICK_CAP + 1);
    expect(recording.plays[effects.EXPLOSION_PER_TICK_CAP].delay).toBeCloseTo(
      (2 * SIXTEENTH_MS - (SIXTEENTH_MS + 1)) / 1000,
      6,
    );
  });

  it('keeps weapon and interception cues immediate while a clock is registered', () => {
    const clock = createBeatClock();
    effects.setExplosionBeatClock(clock);
    clock.advance(100); // mid-window — the accent would be 87.5 ms

    effects.playMortarDetonationSound();
    effects.playNovaFireSound();
    effects.playMortarFireSound();
    effects.playArcFireSound();
    effects.playBulletDestructionSound();

    expect(recording.plays.length).toBeGreaterThan(0);
    for (const play of recording.plays) {
      expect(play.delay).toBe(0);
    }
  });

  it('re-derives the schedule after a scene restart (clock reset)', () => {
    const clock = createBeatClock();
    effects.setExplosionBeatClock(clock);
    clock.advance(100);
    for (let i = 0; i < effects.EXPLOSION_PER_TICK_CAP; i += 1) {
      effects.playDestructionSound();
    }
    expect(recording.plays).toHaveLength(effects.EXPLOSION_PER_TICK_CAP);

    // A run restart resets the grid to origin and re-registers the clock.
    clock.reset();
    effects.setExplosionBeatClock(clock);
    effects.playDestructionSound();

    // Back on the origin tick: immediate, with a fresh (not inherited) cap.
    expect(recording.plays).toHaveLength(effects.EXPLOSION_PER_TICK_CAP + 1);
    expect(recording.plays[effects.EXPLOSION_PER_TICK_CAP].delay).toBe(0);
  });

  it('does not queue audio into the future for a frozen clock', () => {
    const clock = createBeatClock();
    effects.setExplosionBeatClock(clock);
    clock.advance(100); // frozen mid-window; never advanced again
    for (let i = 0; i < effects.EXPLOSION_PER_TICK_CAP + 10; i += 1) {
      effects.playDestructionSound();
    }

    // Only the capped stack is queued, and every delay is bounded by one
    // 16th note so a paused scene leaks no open-ended scheduling.
    expect(recording.plays).toHaveLength(effects.EXPLOSION_PER_TICK_CAP);
    for (const play of recording.plays) {
      expect(play.delay).toBeGreaterThanOrEqual(0);
      expect(play.delay).toBeLessThanOrEqual(SIXTEENTH_MS / 1000);
    }
  });

  it('plays immediately when no beat clock is registered', () => {
    effects.setExplosionBeatClock(null);
    effects.playDestructionSound();
    expect(recording.plays[0].delay).toBe(0);
  });
});

// ── 7. Headless no-op (belt-and-suspenders with the contract suite) ─

describe('headless no-op', () => {
  it('every cue degrades safely without an AudioContext', () => {
    delete (window as unknown as { AudioContext?: unknown }).AudioContext;
    delete (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext;
    effects._resetAudioContextForTests();

    for (const entry of CUE_MANIFEST) {
      expect(() => invokeCue(entry.cue), entry.cue).not.toThrow();
    }
    expect(() => effects.stopDiveSound()).not.toThrow();
    expect(() => effects.stopThrusterSound()).not.toThrow();
    expect(() => effects.setSfxVolume(0.5)).not.toThrow();
    expect(() => effects.setSfxMuted(true)).not.toThrow();
    expect(effects.getAudioContext()).toBeNull();
  });
});

describe('per-cue concurrent-voice cap (AH-0MVH8RQR7007QG8E)', () => {
  it('a burst of one cue dispatches at most the cap to the provider', () => {
    // The suite's beforeEach installs the recording provider and the shared
    // limiter is cleared by _resetAudioContextForTests between cases.
    const bursts = MAX_CONCURRENT_CUE_VOICES + 12;
    for (let i = 0; i < bursts; i += 1) effects.playWeaponFireSound('cannon');
    expect(recording.plays.length).toBe(MAX_CONCURRENT_CUE_VOICES);

    // Another cue still has its own independent budget.
    effects.playWeaponFireSound('spread');
    expect(recording.plays.length).toBe(MAX_CONCURRENT_CUE_VOICES + 1);
  });
});

// ── Mini-boss death sweep dispatcher (AH-0MVVEI7FD004TR2M) ─────────
//
// The sweep reuses only already-baked cues (producer decision Q1 = a), so the
// dispatcher's job is narrow: resolve the cue name + baked variant, schedule
// it at the burst's own delay and apply the per-role mix trim. No new recipe
// and no manifest entry — pinned by `cueManifest.test.ts` /
// `effects.contract.test.ts` staying unchanged.

describe('playMiniBossSweepSound — reuse-only sweep dispatcher', () => {
  it('routes each sweep cue onto its existing baked asset family', () => {
    effects.playMiniBossSweepSound('playDestructionSound', { delay: 0.12 });
    expect(recording.plays[0].url).toBe(
      'audio/sfx/aihell-enemy-destruction.32113.wav',
    );

    effects.playMiniBossSweepSound('playVictoryExplosionSound', { delay: 0.34 });
    expect(recording.plays[1].url).toBe(
      'audio/sfx/aihell-victory-explosion.32250.wav',
    );

    effects.playMiniBossSweepSound('playBossDestructionSound', { delay: 0 });
    expect(recording.plays[2].url).toBe('audio/sfx/aihell-boss-destruction.32203.wav');
  });

  it('schedules each cue at its burst’s own delay (visual-timed, never the beat grid)', () => {
    // A registered beat clock would snap a non-explicit destruction cue to the
    // next 16th note; the sweep's explicit delay must bypass that entirely.
    const clock = createBeatClock();
    effects.setExplosionBeatClock(clock);
    try {
      effects.playMiniBossSweepSound('playDestructionSound', { delay: 0.125 });
      expect(recording.plays[0].delay).toBe(0.125);
    } finally {
      effects.setExplosionBeatClock(null);
    }
  });

  it('applies the per-role mix trim to the playback volume', () => {
    effects.playMiniBossSweepSound('playDestructionSound', {
      delay: 0.2,
      volume: 0.3,
    });
    expect(recording.plays[0].volume).toBeCloseTo(
      0.3 * effects.EXPLOSION_VOLUME_SCALE,
      10,
    );
  });

  it('picks a deterministic baked variant from the run-seeded draw', () => {
    for (const variantPick of [0, 0.4, 0.99]) {
      recording.plays.length = 0;
      effects.playMiniBossSweepSound('playVictoryExplosionSound', {
        delay: 0.5,
        variantPick,
      });
      const first = recording.plays[0].url;

      // Same draw ⇒ same variant, every time (no Math.random in this path).
      const random = vi.spyOn(Math, 'random');
      try {
        effects.playMiniBossSweepSound('playVictoryExplosionSound', {
          delay: 0.5,
          variantPick,
        });
        expect(recording.plays[1].url).toBe(first);
        expect(random).not.toHaveBeenCalled();
      } finally {
        random.mockRestore();
      }
      expect(allowedUrls(cueEntry('playVictoryExplosionSound'))).toContain(first);
    }
  });

  it('covers every baked variant of a multi-variant cue and clamps bad draws', () => {
    const seeds = cueEntry('playVictoryExplosionSound').seeds;
    const seen = new Set<string>();
    for (let i = 0; i < seeds.length; i += 1) {
      recording.plays.length = 0;
      effects.playMiniBossSweepSound('playVictoryExplosionSound', {
        // A non-zero delay keeps the request off the shared limiter (the sweep
        // always schedules ahead — see the dispatcher's contract).
        delay: 0.5,
        variantPick: i / seeds.length,
      });
      seen.add(recording.plays[0].url);
    }
    expect(seen.size).toBe(seeds.length);

    // Out-of-range / non-finite draws clamp instead of throwing.
    for (const variantPick of [-5, 42, Number.NaN, Number.POSITIVE_INFINITY]) {
      recording.plays.length = 0;
      expect(() =>
        effects.playMiniBossSweepSound('playDestructionSound', {
          delay: 0.5,
          variantPick,
        }),
      ).not.toThrow();
      expect(allowedUrls(cueEntry('playDestructionSound'))).toContain(
        recording.plays[0].url,
      );
    }
  });

  it('never throws with the mix muted, at zero volume, or headless', () => {
    // Mute / volume 0: the cue still routes through the shared master gain
    // (which is silent), so the dispatcher must not throw or special-case it.
    effects.setSfxVolume(0);
    effects.setSfxMuted(true);
    expect(() =>
      effects.playMiniBossSweepSound('playDestructionSound', { delay: 0.1 }),
    ).not.toThrow();
    expect(() =>
      effects.playMiniBossSweepSound('playVictoryExplosionSound', { delay: 0.2 }),
    ).not.toThrow();

    // Headless (no AudioContext at all): a safe no-op, like every cue.
    effects._resetAudioContextForTests();
    effects.setSfxSoundProvider(null);
    expect(effects.getAudioContext()).toBeNull();
    expect(() =>
      effects.playMiniBossSweepSound('playBossDestructionSound', { delay: 0 }),
    ).not.toThrow();
  });
});

// ── 9. Graze / danger multiplier cue (AH-0MWL7ORK8007LXJI) ─────────
//
// The per-cue voice limiter caps one cue at four voices per 150 ms window, so
// each tier is dispatched in its own case (a fresh limiter per test) rather
// than in a loop — the ladder itself is asserted from the exported constant.

describe('graze cue (AH-0MWL7ORK8007LXJI AC5)', () => {
  it('exposes a strictly rising per-tier rate ladder starting at unity', () => {
    expect(effects.GRAZE_CUE_RATES[0]).toBe(1);
    expect(effects.GRAZE_CUE_RATES.length).toBeGreaterThan(1);
    for (let i = 1; i < effects.GRAZE_CUE_RATES.length; i += 1) {
      expect(effects.GRAZE_CUE_RATES[i]).toBeGreaterThan(
        effects.GRAZE_CUE_RATES[i - 1],
      );
    }
  });

  it.each([0, 1, 2, 3, 4])('plays tier %i at its own pitch step', (tier) => {
    effects.playGrazeSound(tier);
    expect(recording.plays.length).toBe(1);
    expect(recording.plays[0].rate).toBe(effects.GRAZE_CUE_RATES[tier]);
    // An alias of an existing baked cue: no new WAV, no new recipe.
    expect(recording.plays[0].url).toBe(
      cueAssetUrl('playPowerUpCollectSound'),
    );
    expect(recording.plays[0].volume).toBe(effects.GRAZE_CUE_VOLUME_SCALE);
  });

  it.each([-3, 99, Number.NaN, Number.POSITIVE_INFINITY])(
    'clamps an out-of-range tier (%s) instead of throwing',
    (tier) => {
      expect(() => effects.playGrazeSound(tier)).not.toThrow();
      expect(recording.plays.length).toBe(1);
      expect(effects.GRAZE_CUE_RATES).toContain(recording.plays[0].rate);
    },
  );

  it('respects the shared master mute/volume', () => {
    expect(() => {
      effects.setSfxMuted(true);
      effects.setSfxVolume(0);
      effects.playGrazeSound(4);
    }).not.toThrow();
    expect(recording.mutes).toContain(true);
    expect(recording.volumes).toContain(0);
  });

  it('degrades to a safe no-op without an AudioContext', () => {
    delete (window as unknown as { AudioContext?: unknown }).AudioContext;
    delete (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext;
    effects._resetAudioContextForTests();
    expect(() => effects.playGrazeSound(3)).not.toThrow();
    expect(effects.getAudioContext()).toBeNull();
  });
});
