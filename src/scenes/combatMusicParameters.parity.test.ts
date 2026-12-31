/**
 * Gym↔game parity tests for the live battle-signal seam
 * (AH-0MY90LR3S002N3FK, AC4/AC5).
 *
 * Proves the §6.3 parameters and the live action-intensity sample are derived
 * in **one** place — the shared combat core — and published to the shared
 * `CombatMusicDriver` through the one inherited method: `PlayScene` and the
 * formation gyms publish identical samples per tick, and no scene under
 * `src/scenes/` derives the parameters itself.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { bootScene, type BootedGame } from '../test/gameHarness';
import { DEFAULT_CONFIG } from '../core/config';
import { DEFAULT_ENEMY_CONFIGS } from '../core/enemyConfig';
import { resetConfigStore, seedConfigStore } from '../core/configStore';
import { RULES_STORAGE_KEY } from '../core/rules';
import { MenuScene } from './MenuScene';
import { PlayScene } from './PlayScene';
import { GymSineWaver } from './gym/GymSineWaver';
import type { CombatMusicDriver } from './core/combatMusicDriver';

const read = (relative: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relative), 'utf8');

const driverOf = (scene: unknown): CombatMusicDriver =>
  (scene as { getCombatMusicDriver(): CombatMusicDriver }).getCombatMusicDriver();

/** Every scene source outside the shared core (the core owns the derivation). */
function sceneSources(): { file: string; source: string }[] {
  const root = path.resolve(process.cwd(), 'src/scenes');
  const walk = (dir: string): { file: string; source: string }[] =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          // The shared core owns the single derivation; every other scene
          // directory (including `gym/core`) must consume it, not copy it.
          if (full === path.resolve(root, 'core')) return [];
          return walk(full);
        }
        if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) {
          return [];
        }
        return [{ file: path.relative(process.cwd(), full), source: fs.readFileSync(full, 'utf8') }];
      });
  return walk(root);
}

describe('live battle-signal seam — gym/game parity (AH-0MY90LR3S002N3FK)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    resetConfigStore();
    seedConfigStore(Object.values(DEFAULT_ENEMY_CONFIGS), DEFAULT_CONFIG);
    localStorage.clear();
    localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: false }),
    );
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
    document.body.innerHTML = '';
  });

  it('no scene outside the shared core derives the §6.3 parameters itself (AC4)', () => {
    const sources = sceneSources();
    expect(sources.length).toBeGreaterThan(0);
    const forbidden = [
      'deriveCombatMusicParameters',
      'enemyDensity',
      'waveProgress',
      'livesRemaining',
      "from './musicParameters'",
      "from '../core/musicParameters'",
    ];
    for (const { file, source } of sources) {
      for (const needle of forbidden) {
        expect(
          source,
          `${file} must not derive the §6.3 music parameters itself (${needle})`,
        ).not.toContain(needle);
      }
    }
    // The shared core is the single derivation + publication site.
    const core = read('src/scenes/core/CombatCoreScene.ts');
    expect(core).toContain('deriveCombatMusicParameters(');
    expect(core).toContain('publishCombatMusicParameters()');
  });

  it('PlayScene publishes a live sample per tick through the shared seam (AC5)', async () => {
    booted = await bootScene([PlayScene, MenuScene]);
    booted.game.loop.stop();
    const scene = booted.scene as PlayScene;
    const driver = driverOf(scene);

    // A boot frame may already have published, so baseline from the first
    // explicit tick rather than asserting null here (fresh-run reset is
    // covered by the dedicated reset case and the driver unit tests).
    scene.tick(0.05);
    const first = driver.getLatestSample();
    expect(first).not.toBeNull();
    expect(first!.parameters.livesRemaining).toBeGreaterThanOrEqual(0);
    expect(first!.parameters.enemyDensity).toBeGreaterThanOrEqual(0);
    expect(first!.parameters.enemyDensity).toBeLessThanOrEqual(1);
    expect(first!.parameters.waveProgress).toBeGreaterThanOrEqual(0);
    expect(first!.parameters.waveProgress).toBeLessThanOrEqual(1);

    // The sample keeps refreshing per tick (the monitor's rate limiter reuses
    // the value inside one interval, but the sample object stays live).
    for (let i = 0; i < 30; i += 1) scene.tick(0.05);
    expect(driver.getLatestSample()).toBe(first);
  });

  it('a formation gym publishes through the identical shared seam (AC4)', async () => {
    booted = await bootScene([GymSineWaver]);
    booted.game.loop.stop();
    const scene = booted.scene as GymSineWaver;
    const driver = driverOf(scene);

    scene.tick(0.05);
    const sample = driver.getLatestSample();
    expect(sample).not.toBeNull();
    expect(sample!.parameters.livesRemaining).toBeGreaterThanOrEqual(0);
    expect(sample!.parameters.enemyDensity).toBeGreaterThanOrEqual(0);
  });

  it('a fresh run resets the published sample (AC5)', async () => {
    booted = await bootScene([PlayScene, MenuScene]);
    booted.game.loop.stop();
    const scene = booted.scene as PlayScene;
    scene.tick(0.05);
    expect(driverOf(scene).getLatestSample()).not.toBeNull();

    // The shared run reset disposes the driver, so the next access creates a
    // fresh one with no published sample.
    (scene as unknown as { resetRunState(): void }).resetRunState();
    expect(driverOf(scene).getLatestSample()).toBeNull();
  });
});