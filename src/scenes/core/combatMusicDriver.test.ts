/**
 * Unit tests for the live music-sample publish seam on the shared combat-music
 * driver (AH-0MY90LR3S002N3FK, AC5).
 *
 * The driver is the consumer of the shared core's per-tick publication: it
 * stores the latest live sample (the test seam the music path and tests read)
 * and resets it for a fresh run. Publishing is passive — it never creates or
 * adopts a player, so a scene that only publishes keeps its lazy-player
 * contract.
 */

import { describe, expect, it } from 'vitest';

import { createBeatClock } from '../../utils/beat';
import { CombatMusicDriver } from './combatMusicDriver';
import type { CombatMusicLiveSample } from './musicParameters';

const sample = (lives: number, density: number): CombatMusicLiveSample => ({
  actionIntensity: null,
  parameters: {
    enemyDensity: density,
    waveProgress: 0.5,
    livesRemaining: lives,
  },
});

const makeDriver = (): CombatMusicDriver =>
  new CombatMusicDriver({
    clock: createBeatClock(),
    // Publishing must never reach the player factory: a scene that only
    // publishes intensity/parameters keeps its lazy-player contract.
    createPlayer: () => {
      throw new Error('publishSample must not create a player');
    },
    adoptActivePlayer: false,
  });

describe('CombatMusicDriver — live sample publish seam (AH-0MY90LR3S002N3FK, AC5)', () => {
  it('exposes null until the first per-tick publication', () => {
    expect(makeDriver().getLatestSample()).toBeNull();
  });

  it('updates the latest published sample on every tick', () => {
    const driver = makeDriver();
    driver.publishSample(sample(3, 0));
    expect(driver.getLatestSample()?.parameters.livesRemaining).toBe(3);
    driver.publishSample(sample(3, 0.4));
    expect(driver.getLatestSample()?.parameters.enemyDensity).toBe(0.4);
    driver.publishSample(sample(1, 0.9));
    expect(driver.getLatestSample()?.parameters).toEqual({
      enemyDensity: 0.9,
      waveProgress: 0.5,
      livesRemaining: 1,
    });
  });

  it('resets the published sample when the player is detached for a fresh run', () => {
    const driver = makeDriver();
    driver.publishSample(sample(2, 0.5));
    expect(driver.getLatestSample()).not.toBeNull();
    driver.detachPlayer();
    expect(driver.getLatestSample()).toBeNull();
  });

  it('resets the published sample on dispose', () => {
    const driver = makeDriver();
    driver.publishSample(sample(2, 0.5));
    driver.dispose();
    expect(driver.getLatestSample()).toBeNull();
  });
});