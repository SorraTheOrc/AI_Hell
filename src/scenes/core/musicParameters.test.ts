/**
 * Unit tests for the pure §6.3 combat-music parameter derivation
 * (AH-0MY90LR3S002N3FK, AC3).
 *
 * The derivation is pure: live combat state in, the three §6.3 parameters
 * (`EnemyDensity`, `WaveProgress`, `LivesRemaining`) out. No scene and no
 * driver logic lives here — the shared core consumes it once and publishes
 * the result (AC4).
 */

import { describe, expect, it } from 'vitest';

import {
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