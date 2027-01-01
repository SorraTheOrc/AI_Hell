/**
 * Unit tests for the pure §6.3 combat-music parameter derivation
 * (AH-0MY90LR3S002N3FK, AC3) and the shared default `waveProgress`
 * derivation a surface with no wave timer of its own runs
 * (AH-0MY90LTJU0041AMM, AC2).
 *
 * The derivation is pure: live combat state in, the three §6.3 parameters
 * (`EnemyDensity`, `WaveProgress`, `LivesRemaining`) out. No scene and no
 * driver logic lives here — the shared core consumes it once and publishes
 * the result (AC4).
 */

import { describe, expect, it } from 'vitest';

import { WAVE_TIME_LIMIT_SECONDS } from './waveTimeout';
import {
  DEFAULT_WAVE_DURATION_SECONDS,
  defaultWaveElapsedSeconds,
  deriveCombatMusicParameters,
  type CombatMusicParameterSource,
} from './musicParameters';

const source = (
  overrides: Partial<CombatMusicParameterSource> = {},
): CombatMusicParameterSource => ({
  liveEnemyCount: 0,
  waveEnemyBudget: null,
  waveElapsedSeconds: null,
  waveDurationSeconds: null,
  lives: 3,
  ...overrides,
});

describe('deriveCombatMusicParameters — EnemyDensity (AC3)', () => {
  it('maps the live enemy count over the wave budget', () => {
    const result = deriveCombatMusicParameters(
      source({ liveEnemyCount: 5, waveEnemyBudget: 10 }),
    );
    expect(result.enemyDensity).toBeCloseTo(0.5, 10);
  });

  it('clamps at 1.0 when the field overflows the budget', () => {
    const result = deriveCombatMusicParameters(
      source({ liveEnemyCount: 25, waveEnemyBudget: 10 }),
    );
    expect(result.enemyDensity).toBe(1);
  });

  it('reports a calm field (zero enemies) as density 0', () => {
    const result = deriveCombatMusicParameters(
      source({ liveEnemyCount: 0, waveEnemyBudget: 10 }),
    );
    expect(result.enemyDensity).toBe(0);
  });

  it('falls back to 0 when the scene supplies no wave budget', () => {
    // A budget of null/0/NaN cannot normalise a density; the documented
    // fallback is a calm 0 rather than a divide-by-zero or a fabricated 1.
    for (const budget of [null, 0, Number.NaN, -4]) {
      const result = deriveCombatMusicParameters(
        source({ liveEnemyCount: 7, waveEnemyBudget: budget }),
      );
      expect(result.enemyDensity).toBe(0);
    }
  });
});

describe('deriveCombatMusicParameters — WaveProgress (AC3)', () => {
  it('maps elapsed wave time over the wave duration', () => {
    const result = deriveCombatMusicParameters(
      source({ waveElapsedSeconds: 15, waveDurationSeconds: 60 }),
    );
    expect(result.waveProgress).toBeCloseTo(0.25, 10);
  });

  it('clamps to [0, 1] at both ends', () => {
    expect(
      deriveCombatMusicParameters(
        source({ waveElapsedSeconds: -5, waveDurationSeconds: 60 }),
      ).waveProgress,
    ).toBe(0);
    expect(
      deriveCombatMusicParameters(
        source({ waveElapsedSeconds: 90, waveDurationSeconds: 60 }),
      ).waveProgress,
    ).toBe(1);
  });

  it('falls back to 0 when the scene supplies no wave duration', () => {
    // The documented fallback: with no wave clock (gyms, boss encounters,
    // transitions) the progress signal is absent, so it reports 0 — never a
    // divide-by-zero and never a fabricated full wave.
    for (const duration of [null, 0, Number.NaN, -10]) {
      const result = deriveCombatMusicParameters(
        source({ waveElapsedSeconds: 30, waveDurationSeconds: duration }),
      );
      expect(result.waveProgress).toBe(0);
    }
  });

  it('falls back to 0 when the elapsed time is absent', () => {
    const result = deriveCombatMusicParameters(
      source({ waveElapsedSeconds: null, waveDurationSeconds: 60 }),
    );
    expect(result.waveProgress).toBe(0);
  });
});

describe('deriveCombatMusicParameters — LivesRemaining (AC3)', () => {
  it('passes the player lives through', () => {
    expect(deriveCombatMusicParameters(source({ lives: 2 })).livesRemaining).toBe(2);
  });

  it('never reports a negative or fractional life count', () => {
    expect(
      deriveCombatMusicParameters(source({ lives: -1 })).livesRemaining,
    ).toBe(0);
    expect(
      deriveCombatMusicParameters(source({ lives: 2.7 })).livesRemaining,
    ).toBe(2);
  });

  it('treats a non-finite life count as 0', () => {
    expect(
      deriveCombatMusicParameters(source({ lives: Number.NaN })).livesRemaining,
    ).toBe(0);
  });
});
describe('the shared default waveProgress derivation (AH-0MY90LTJU0041AMM, AC2)', () => {
  /** A wave-start stamp on the shared beat clock, in ms. */
  const waveStart = (seconds: number): number => seconds * 1000;

  it('documents the default wave duration as the shipped per-wave time limit', () => {
    expect(DEFAULT_WAVE_DURATION_SECONDS).toBe(WAVE_TIME_LIMIT_SECONDS);
    expect(DEFAULT_WAVE_DURATION_SECONDS).toBeGreaterThan(0);
  });

  it('reports no elapsed time before the first wave start', () => {
    expect(defaultWaveElapsedSeconds(null, 12_000)).toBeNull();
    expect(defaultWaveElapsedSeconds(Number.NaN, 12_000)).toBeNull();
    expect(defaultWaveElapsedSeconds(0, Number.NaN)).toBeNull();
  });

  it('never reports a negative elapsed time', () => {
    // A clock rewound (or a stamp recorded after the sample) clamps to 0.
    expect(defaultWaveElapsedSeconds(waveStart(5), waveStart(2))).toBe(0);
  });

  it('measures elapsed seconds from the wave start', () => {
    expect(defaultWaveElapsedSeconds(waveStart(1), waveStart(4))).toBe(3);
  });

  it('sweeps waveProgress 0 → 1 over the documented default duration', () => {
    const progressAt = (elapsedSeconds: number): number =>
      deriveCombatMusicParameters(
        source({
          waveElapsedSeconds: defaultWaveElapsedSeconds(
            waveStart(0),
            waveStart(elapsedSeconds),
          ),
          waveDurationSeconds: DEFAULT_WAVE_DURATION_SECONDS,
        }),
      ).waveProgress;

    expect(progressAt(0)).toBe(0);
    expect(progressAt(DEFAULT_WAVE_DURATION_SECONDS / 2)).toBeCloseTo(0.5, 10);
    expect(progressAt(DEFAULT_WAVE_DURATION_SECONDS)).toBeCloseTo(1, 10);
    // Past the default duration the parameter clamps rather than overshooting.
    expect(progressAt(DEFAULT_WAVE_DURATION_SECONDS * 3)).toBe(1);
  });

  it('leaves waveProgress at 0 when a surface supplies no wave clock at all', () => {
    expect(
      deriveCombatMusicParameters(
        source({
          waveElapsedSeconds: defaultWaveElapsedSeconds(null, 30_000),
          waveDurationSeconds: DEFAULT_WAVE_DURATION_SECONDS,
        }),
      ).waveProgress,
    ).toBe(0);
  });
});
