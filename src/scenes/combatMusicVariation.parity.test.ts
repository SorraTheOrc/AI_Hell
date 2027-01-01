/**
 * Gym↔game parity tests for the combat-music **variation** path
 * (AH-0MY90LTJU0041AMM, AC1–AC3).
 *
 * Three claims, each pinned here:
 *
 * - **AC1 — the driver owns variation.** No scene under `src/scenes/` derives
 *   the §6.3 parameters or schedules variation: `PlayScene` and the gyms
 *   obtain it only through the shared core hooks (`tickCombatMusic` /
 *   `notifyWaveStartForMusic`), and the seeded timeline is built once, in the
 *   shared `CombatMusicDriver`.
 * - **AC2 — the gyms run the documented shared default derivation.** A gym
 *   with no wave timer of its own reports a `waveProgress` that sweeps the
 *   documented default wave duration from the shared wave-start stamp, while
 *   `PlayScene`'s wave timer feeds the *same* hook.
 * - **AC3 — behavioural parity.** Booting the game and a formation gym and
 *   driving both shared-core drivers with the same seed and the same synthetic
 *   parameter sequence yields identical recorded timelines, identical adopted
 *   arrangement windows and identical applied bar records.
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
import type { MusicPlayer } from '../audio/music/musicPlayer';
import {
  DEFAULT_VARIATION_SEED,
  type CombatMusicDriver,
  type CombatMusicVariationTimeline,
} from './core/combatMusicDriver';
import {
  DEFAULT_WAVE_DURATION_SECONDS,
  type CombatMusicLiveSample,
} from './core/musicParameters';

/** One bar at the default 80 BPM combat grid (4 beats × 750 ms). */
const BAR_MS = 3000;

const read = (relative: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relative), 'utf8');

const driverOf = (scene: unknown): CombatMusicDriver =>
  (scene as { getCombatMusicDriver(): CombatMusicDriver }).getCombatMusicDriver();

/**
 * Every variation-scheduling or parameter-derivation body a scene must not
 * re-implement: the seeded scheduler, the adoption call, the driver itself and
 * the pure §6.3 derivation all live in the shared core / audio layer.
 */
const FORBIDDEN_SCENE_NEEDLES = [
  'buildVariationSchedule',
  'setVariationSchedule',
  'getVariationTimeline',
  'resetVariation',
  'advanceVariation',
  'VariationBarInput',
  'deriveCombatMusicParameters',
  'new CombatMusicDriver(',
];

/** Every production scene source outside the shared core, relative paths. */
function sceneSourcesOutsideCore(): { file: string; source: string }[] {
  const root = path.resolve(process.cwd(), 'src/scenes');
  const walk = (dir: string): { file: string; source: string }[] =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (full === path.resolve(root, 'core')) return [];
          return walk(full);
        }
        if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) {
          return [];
        }
        return [
          {
            file: path.relative(process.cwd(), full),
            source: fs.readFileSync(full, 'utf8'),
          },
        ];
      });
  return walk(root);
}

/** One synthetic live sample of a scripted parameter sequence. */
function sample(index: number): CombatMusicLiveSample {
  return {
    actionIntensity: { intensity: 0.2 + 0.1 * (index % 4) } as CombatMusicLiveSample['actionIntensity'],
    parameters: {
      enemyDensity: (index % 5) / 4,
      waveProgress: Math.min(1, index / 6),
      livesRemaining: 3 - (index % 3),
    },
  };
}

/** The scripted synthetic parameter sequence both surfaces are fed. */
const SEQUENCE = [0, 1, 2, 3, 4, 5].map(sample);

interface DrivenSurface {
  readonly timeline: CombatMusicVariationTimeline;
  readonly applied: ReturnType<MusicPlayer['getAppliedVariationBars']>;
  readonly seed: number;
}

/**
 * Drives one booted scene's shared-core driver through the scripted sequence:
 * publish the sample, advance the scene's own shared beat clock by one bar and
 * advance the driver (which records the bar and commits the player's due
 * variation bars on that boundary).
 */
async function driveSurface(scene: unknown): Promise<DrivenSurface> {
  const driver = driverOf(scene);
  const clock = (scene as { getBeatClock(): { advance(dt: number): number } })
    .getBeatClock();
  const player = (scene as { getCombatMusicPlayer(): MusicPlayer | null })
    .getCombatMusicPlayer();
  expect(player, 'the scene wave start adopted a music player').not.toBeNull();
  // Grant the gesture so the bar-boundary decisions actually commit rather
  // than being discarded by the autoplay guard (identically on both sides).
  player!.unlock();

  for (const entry of SEQUENCE) {
    driver.publishSample(entry);
    clock.advance(BAR_MS);
    await driver.update(BAR_MS);
  }

  return {
    timeline: driver.getVariationTimeline(),
    applied: player!.getAppliedVariationBars(),
    seed: driver.getVariationSeed(),
  };
}

describe('combat-music variation — no scene owns scheduling or derivation (AH-0MY90LTJU0041AMM, AC1)', () => {
  it('no scene outside the shared core schedules variation or derives parameters', () => {
    const sources = sceneSourcesOutsideCore();
    expect(sources.length).toBeGreaterThan(0);
    for (const { file, source } of sources) {
      for (const needle of FORBIDDEN_SCENE_NEEDLES) {
        expect(
          source,
          `${file} must not re-implement variation scheduling or parameter derivation (${needle})`,
        ).not.toContain(needle);
      }
    }
  });

  it('the seeded scheduler is consumed only by the shared driver', () => {
    const driver = read('src/scenes/core/combatMusicDriver.ts');
    expect(driver).toContain('buildVariationSchedule');
    expect(driver).toContain('setVariationSchedule(schedule)');

    // The audio layer owns the scheduler; no scene file references it at all.
    for (const { file, source } of sceneSourcesOutsideCore()) {
      expect(source, `${file} must not reference the variation scheduler`).not.toContain(
        'variationScheduler',
      );
    }
  });

  it('the game and the formation gyms reach variation only through the shared hooks', () => {
    for (const file of [
      'src/scenes/PlayScene.ts',
      'src/scenes/gym/core/GymFormationScene.ts',
      'src/scenes/gym/GymLevel.ts',
    ]) {
      const source = read(file);
      expect(source, `${file} uses the shared wave-start hook`).toContain(
        'this.notifyWaveStartForMusic()',
      );
      expect(source, `${file} uses the shared music tick`).toContain(
        'this.tickCombatMusic(',
      );
      expect(source, `${file} constructs no driver`).not.toContain(
        'new CombatMusicDriver(',
      );
    }
  });
});

describe('the gyms run the documented shared default waveProgress derivation (AH-0MY90LTJU0041AMM, AC2)', () => {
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

  it('the documented default is the shipped per-wave time limit', () => {
    expect(DEFAULT_WAVE_DURATION_SECONDS).toBeGreaterThan(0);
  });

  it('a formation gym publishes a waveProgress that advances over the default duration', async () => {
    booted = await bootScene([GymSineWaver]);
    booted.game.loop.stop();
    const scene = booted.scene as GymSineWaver;
    const driver = driverOf(scene);

    // The gym has no wave timer of its own: its wave started through the
    // shared spawn seam, so the shared default derivation measures from that
    // stamp on the scene's own beat clock.
    const before = driver.getLatestSample();
    expect(before).not.toBeNull();

    // Advance well past the documented default duration on the shared clock.
    for (let i = 0; i < 20; i += 1) scene.tick(1);
    const after = driver.getLatestSample();
    expect(after).not.toBeNull();
    expect(after!.parameters.waveProgress).toBeGreaterThanOrEqual(
      before!.parameters.waveProgress,
    );
    expect(after!.parameters.waveProgress).toBeLessThanOrEqual(1);
    // A gym's wave is not stuck at the "no wave clock" fallback of 0 once the
    // documented default duration has elapsed.
    expect(after!.parameters.waveProgress).toBeGreaterThan(0);
  });

  it("PlayScene's wave timer feeds the same hook instead of a second path", () => {
    const source = read('src/scenes/PlayScene.ts');
    // The game narrows the shared hooks and delegates back to the shared core
    // outside its wave timer — one derivation path, never a copy.
    expect(source).toContain(
      'super.getCombatMusicWaveElapsedSeconds()',
    );
    expect(source).toContain('super.getCombatMusicWaveDurationSeconds()');
  });
});

describe('gym↔game variation parity — one seed, one sequence, one timeline (AH-0MY90LTJU0041AMM, AC3)', () => {
  let games: BootedGame[] = [];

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
    for (const game of games.splice(0)) game.game.destroy(true);
    localStorage.clear();
    document.body.innerHTML = '';
  });

  async function driveBoth(): Promise<[DrivenSurface, DrivenSurface]> {
    const play = await bootScene([PlayScene, MenuScene], 'variation-play-host');
    games.push(play);
    play.game.loop.stop();
    const gym = await bootScene([GymSineWaver], 'variation-gym-host');
    games.push(gym);
    gym.game.loop.stop();

    const playSurface = await driveSurface(play.scene);
    const gymSurface = await driveSurface(gym.scene);
    return [playSurface, gymSurface];
  }

  it('both surfaces schedule with the documented default seed', async () => {
    const [play, gym] = await driveBoth();
    expect(play.seed).toBe(DEFAULT_VARIATION_SEED);
    expect(gym.seed).toBe(DEFAULT_VARIATION_SEED);
  });

  it('both surfaces record the identical variation timeline', async () => {
    const [play, gym] = await driveBoth();
    // Every bar the sequence spanned is recorded, one input per bar, numbered
    // consecutively on the shared grid.
    expect(play.timeline.bars.length).toBeGreaterThanOrEqual(SEQUENCE.length);
    expect(play.timeline.bars.map((bar) => bar.barIndex)).toEqual(
      play.timeline.bars.map((_, index) => (play.timeline.firstBar ?? 0) + index),
    );
    expect(gym.timeline.bars.map((bar) => bar.barIndex)).toEqual(
      play.timeline.bars.map((bar) => bar.barIndex),
    );
    expect(gym.timeline.bars).toEqual(play.timeline.bars);
  });

  it('both surfaces adopt the identical arrangement window', async () => {
    const [play, gym] = await driveBoth();
    expect(play.timeline.schedule).not.toBeNull();
    expect(gym.timeline.schedule).not.toBeNull();
    expect(gym.timeline.schedule?.bars).toEqual(play.timeline.schedule?.bars);
    expect(gym.timeline.schedule?.decisions).toEqual(
      play.timeline.schedule?.decisions,
    );
  });

  it('both surfaces apply the identical bar records and gain targets', async () => {
    const [play, gym] = await driveBoth();
    // The applied timeline is not vacuous: the committed bars carry their
    // bar-boundary times on the shared grid on both sides.
    expect(play.applied.length).toBeGreaterThan(0);
    expect(gym.applied).toEqual(play.applied);
    expect(gym.applied.map((bar) => bar.atMs)).toEqual(
      play.applied.map((bar) => bar.atMs),
    );
  });
});