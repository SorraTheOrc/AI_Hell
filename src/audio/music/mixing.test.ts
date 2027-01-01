/**
 * Pure mixing-layer tests (AH-0MVMH3B84007LT7Q AC3/AC6; parent AC4).
 *
 * Proves the per-layer volume targets come straight from the chapter §4
 * contract, that SFX cue priority tiers duck deterministically (never weakened
 * by a lower-priority cue) and that duck holds expire in game time.
 */

import { describe, expect, it } from 'vitest';

import { MUSIC_STATES } from './contract';
import {
  MUSIC_DUCK_DB,
  SFX_DUCK_TIERS,
  advanceSfxDuck,
  applySfxCueDuck,
  clampLayerTargetDb,
  dbToGain,
  gainToDb,
  layerGain,
  layerTargetDb,
  musicBusGain,
  tierForSfxCue,
} from './mixing';

describe('mixing — per-layer volume targets from the contract (AC3, AC6)', () => {
  it('resolves the ENGAGED combat layer targets from §4', () => {
    const engaged = MUSIC_STATES.find((state) => state.name === 'ENGAGED')!;
    for (const stem of engaged.stems) {
      expect(layerTargetDb('ENGAGED', stem.stem)).toBe(stem.levelDb);
    }
    expect(layerTargetDb('ENGAGED', 'bass')).toBe(-3);
    expect(layerTargetDb('ENGAGED', 'lead')).toBe(-6);
    expect(layerTargetDb('ENGAGED', 'arp')).toBe(-9);
    expect(layerTargetDb('ENGAGED', 'perc')).toBe(-10);
    expect(layerTargetDb('ENGAGED', 'drone')).toBe(-32);
  });

  it('returns null for a stem silent in that state (lead silent in AMBIENT)', () => {
    expect(layerTargetDb('AMBIENT', 'lead')).toBeNull();
    expect(layerGain('AMBIENT', 'lead', 0.7)).toBe(0);
  });

  it('scales the dB target by the independent music volume', () => {
    expect(layerGain('ENGAGED', 'lead', 1)).toBeCloseTo(dbToGain(-6), 8);
    expect(layerGain('ENGAGED', 'lead', 0.5)).toBeCloseTo(
      dbToGain(-6) * 0.5,
      8,
    );
  });

  it('converts between dB and linear gain', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6)).toBeCloseTo(0.501187, 5);
    expect(dbToGain(-12)).toBeCloseTo(0.251189, 5);
    expect(gainToDb(1)).toBe(0);
    expect(gainToDb(dbToGain(-18))).toBeCloseTo(-18, 8);
    expect(gainToDb(0)).toBe(-Infinity);
  });

  it("clamps a variation target to the state's §4 levelDb ceiling (gain and ceiling mapping)", () => {
    // A target at or below the ceiling passes through untouched.
    expect(clampLayerTargetDb('ENGAGED', 'lead', -9)).toBe(-9);
    expect(clampLayerTargetDb('ENGAGED', 'lead', -6)).toBe(-6);
    // A target above the ceiling is clamped down to it.
    expect(clampLayerTargetDb('ENGAGED', 'lead', -1)).toBe(-6);
    expect(clampLayerTargetDb('ENGAGED', 'bass', 0)).toBe(-3);
    // A non-finite target falls back to the ceiling.
    expect(clampLayerTargetDb('ENGAGED', 'arp', Number.NaN)).toBe(-9);
    // A stem silent in the state has no legal gain at all.
    expect(clampLayerTargetDb('AMBIENT', 'lead', -6)).toBeNull();
  });

  it('computes the music-bus gain from volume, mute and duck offset', () => {
    expect(musicBusGain(0.7, false, 0)).toBeCloseTo(0.7, 8);
    expect(musicBusGain(0.7, false, MUSIC_DUCK_DB.telegraph)).toBeCloseTo(
      0.7 * dbToGain(-6),
      8,
    );
    expect(musicBusGain(0.7, false, MUSIC_DUCK_DB.choice)).toBeCloseTo(
      0.7 * dbToGain(-12),
      8,
    );
    expect(musicBusGain(0.7, true, 0)).toBe(0);
    expect(musicBusGain(0, false, -12)).toBe(0);
  });
});

describe('mixing — SFX priority tiers (AC3, AC6)', () => {
  it('classifies telegraph advance cues and critical cues into tiers', () => {
    expect(tierForSfxCue('playTankAdvanceCue')).toBe('telegraph');
    expect(tierForSfxCue('playPhaserAdvanceCue')).toBe('telegraph');
    expect(tierForSfxCue('playScoutAdvanceCue')).toBe('telegraph');
    expect(tierForSfxCue('playCountdownTickSound')).toBe('critical');
    expect(tierForSfxCue('playBossSpawnSound')).toBe('critical');
    expect(tierForSfxCue('playDefeatStingSound')).toBe('critical');
    // Routine weapon fire/impact cues do not duck the music.
    expect(tierForSfxCue('playCannonFireSound')).toBe('routine');
    expect(tierForSfxCue('playEnemyHitSound')).toBe('routine');
  });

  it('orders priority critical > telegraph > routine and ducks by the tier offset', () => {
    expect(SFX_DUCK_TIERS.critical.priority).toBeGreaterThan(
      SFX_DUCK_TIERS.telegraph.priority,
    );
    expect(SFX_DUCK_TIERS.telegraph.priority).toBeGreaterThan(
      SFX_DUCK_TIERS.routine.priority,
    );
    // Telegraph duck keeps music at least 6 dB below the advance cue (§4 rule 6).
    expect(SFX_DUCK_TIERS.telegraph.duckDb).toBeLessThanOrEqual(-6);
    expect(SFX_DUCK_TIERS.critical.duckDb).toBe(MUSIC_DUCK_DB.choice);
    expect(SFX_DUCK_TIERS.routine.duckDb).toBe(0);
  });

  it('does not duck for routine cues', () => {
    expect(applySfxCueDuck(null, 'playCannonFireSound')).toBeNull();
    expect(applySfxCueDuck(null, 'playEnemyHitSound')).toBeNull();
  });

  it('applies a telegraph duck and expires it after the hold', () => {
    const ducked = applySfxCueDuck(null, 'playScoutAdvanceCue')!;
    expect(ducked.tier).toBe('telegraph');
    expect(ducked.duckDb).toBe(MUSIC_DUCK_DB.telegraph);
    expect(ducked.remainingMs).toBe(SFX_DUCK_TIERS.telegraph.holdMs);

    const stillDucked = advanceSfxDuck(ducked, 100)!;
    expect(stillDucked.remainingMs).toBe(ducked.remainingMs - 100);
    expect(advanceSfxDuck(stillDucked, 10_000)).toBeNull();
    expect(advanceSfxDuck(null, 100)).toBeNull();
  });

  it('a lower-priority cue never weakens or shortens an active higher-priority duck', () => {
    const critical = applySfxCueDuck(null, 'playCountdownTickSound')!;
    expect(critical.tier).toBe('critical');
    expect(critical.duckDb).toBe(MUSIC_DUCK_DB.choice);
    // A telegraph cue arriving mid-duck is ignored.
    expect(applySfxCueDuck(critical, 'playScoutAdvanceCue')).toBe(critical);
    // A routine cue is ignored.
    expect(applySfxCueDuck(critical, 'playCannonFireSound')).toBe(critical);
  });

  it('a higher-priority cue overrides an active lower-priority duck', () => {
    const telegraph = applySfxCueDuck(null, 'playScoutAdvanceCue')!;
    const overridden = applySfxCueDuck(telegraph, 'playCountdownTickSound')!;
    expect(overridden.tier).toBe('critical');
    expect(overridden.duckDb).toBe(MUSIC_DUCK_DB.choice);
    // Override restarts the full critical hold (not the telegraph remainder).
    expect(overridden.remainingMs).toBe(SFX_DUCK_TIERS.critical.holdMs);
  });
});
