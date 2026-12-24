/**
 * Hangar War hex deployment — the mini-boss ending
 * (AH-0MWCOW3Z90015FJM, parent AH-0MWBW1B1Z0059CC2; producer Q1 = a, Q2 = b,
 * Q3 = a).
 *
 * Red-first suite for the parent's behavioural claims: a deployment ends on
 * its level's wave-5 **mini-boss** (which resolves the capture cycle and ends
 * the run as a victory), plays only its aggression-selected level (no
 * wave/level advance, so the final boss is unreachable from the hex map), and
 * leaves the shipped arcade run byte-identical.
 *
 * Every case drives the **real** defeat path — the flagged mini-boss wave
 * through the `WaveManager`, `_spawnMiniBossIfDue()` creating the encounter,
 * player bullets landing through the shipped `_damageMiniBoss()` seam and the
 * death sweep's own `onComplete` finalising it (`stepGameUntil` / `advanceGame`
 * steps, never an injected finalise event).
 *
 * **TEST-FIRST — the repo's red-before/green-after convention.** The three
 * deployment expectations were originally wrapped in Vitest's `it.fails` (see
 * `src/vfx/orbitalStrike.test.ts`) so the suite was green on pre-change HEAD
 * while pinning exactly how that code failed them. The mini-boss
 * implementation item (AH-0MWCOW4IQ003XST5) **flipped every `it.fails` back to
 * a plain `it`** once the behaviour landed, so a leftover `it.fails` would now
 * fail the suite: this is a real target rather than a permanent exemption. The
 * two arcade cases were plain `it` all along and pass today: the arcade run is
 * untouched.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LEVEL_TRANSITION_SECONDS, GAME_HEIGHT, GAME_WIDTH } from '../core/constants';
import { MAX_LEVEL } from '../core/GameState';
import { loadCheckpoint } from '../core/checkpointStore';
import { RULES_STORAGE_KEY } from '../core/rules';
import {
  defenderRatingFromSnapshot,
  deriveDefenderRating,
} from '../core/hangarWar/hangarEconomy';
import { HEX_INCOME_MINERALS_PER_AGGRESSION } from '../core/hangarWar/hexDefence';
import { createRingState } from '../core/hangarWar/hexRing';
import {
  HANGAR_WAR_STORAGE_KEY,
  createDefaultPayload,
  loadHangarWarPayload,
  saveHangarWarPayload,
} from '../core/hangarWar/hangarWarStore';
import type { HangarWarPayload } from '../core/hangarWar/types';
import { GENERATED_RING_DEFINITIONS,
  GENERATED_RINGS_SEED,
} from '../core/hangarWar/__fixtures__/generatedRings';
import * as effectsModule from '../audio/effects';
import * as endOfRunModule from '../vfx/endOfRunJuice';
import { Boss } from '../entities/Boss';
import {
  advanceGame,
  bootScene,
  stepGameUntil,
  type BootedGame,
} from '../test/gameHarness';
import { winBonusMinerals } from '../test/hangarWinBonusContract';
import type { LevelDefinition } from '../waves/Formations';
import { GameOverScene } from './GameOverScene';
import { HEX_MAP_SCENE_KEY, HexMapScene } from './HexMapScene';
import {
  HEX_COMBAT_RESULT_SCENE_KEY,
  HexCombatResultScene,
} from './HexCombatResultScene';
import { MenuScene } from './MenuScene';
import { MineralChoiceScene } from './MineralChoiceScene';
import {
  MINI_BOSS_WHEEL_SCENE_KEY,
  MiniBossWheelScene,
} from './MiniBossWheelScene';
import { PlayScene, VICTORY_TRANSITION_HOLD_MS } from './PlayScene';
import {
  buildHangarDeployment,
  type HangarWarDeployment,
} from './hangarWar/hangarDeployment';

/** The hex every deployment targets (authored aggression 3 → level 4). */
const TARGET_HEX = 'hex-r1-4';

/** The shared hold-full/mini-boss choice overlay (`HexMapScene`'s own key). */
const MINERAL_CHOICE_SCENE_KEY = 'MineralChoiceScene';

/** Aggression that selects the final campaign level (`aggression + 1`). */
const FINAL_LEVEL_AGGRESSION = MAX_LEVEL - 1;

/**
 * A compact campaign with the **shipped shape**: {@link MAX_LEVEL} levels, each
 * ending on a flagged wave-10 mini-boss wave. Tiny formations keep the
 * deterministic walks fast while exercising the same shared wave/mini-boss
 * code paths as the shipped ten-wave levels (the same fixture pattern the
 * mini-boss integration suite uses in `PlayScene.test.ts`).
 *
 * Injected through `WaveManager.setLevels()` (the same seam tests and future
 * callers use), so `PlayScene.create()` leaves it untouched and the
 * deployment's aggression-selected start level still drives `beginGame()`.
 */
function miniBossCampaign(levelCount = MAX_LEVEL): LevelDefinition[] {
  const scouts = (count: number) => ({
    enemyKey: 'scout',
    formation: 'v' as const,
    count,
    spacingX: 30,
    spacingY: 26,
    startX: GAME_WIDTH * 0.2,
    startY: GAME_HEIGHT * 0.38,
  });
  const levels: LevelDefinition[] = [];
  for (let i = 0; i < levelCount; i += 1) {
    levels.push({
      level: i + 1,
      name: `Tier ${i + 1}`,
      waves: [
        { groups: [scouts(2)], shootEnabled: false },
        { groups: [scouts(1)], shootEnabled: false, miniBoss: true },
      ],
    });
  }
  return levels;
}

/**
 * A fresh war with ring 1 materialised from the authored data; an optional
 * aggression overrides the target hex so a test can reach the final level
 * (ring 1's authored maximum is aggression 6 → level 7).
 */
function warPayload(aggression?: number): HangarWarPayload {
  const payload: HangarWarPayload = {
    ...createDefaultPayload(GENERATED_RINGS_SEED),
    ring: createRingState(1, GENERATED_RING_DEFINITIONS),
  };
  // This suite drives bare deployments and explicitly owns the weapon it wants
  // in each test (`ownAWeapon`), so clear the fresh war's auto-equipped drawn
  // starter (an empty loadout stays legal, AH-0MVZJ6V1J001DA9D).
  payload.hangar.activeLoadout = { startingWeapons: [], modifiers: [] };
  if (aggression !== undefined) {
    const hex = payload.ring.hexes.find((state) => state.id === TARGET_HEX);
    if (!hex) throw new Error(`fixture hex ${TARGET_HEX} missing from ring 1`);
    hex.aggression = aggression;
  }
  return payload;
}

/** A deployment at the target hex with the supplied aggression. */
function deploymentFor(aggression: number): HangarWarDeployment {
  return buildHangarDeployment(warPayload(aggression), {
    hexId: TARGET_HEX,
    seed: 7,
  });
}

/**
 * A winning deployment with **no** target hex: a fresh war's empty ring, which
 * `selectDeploymentHex()` cannot resolve (AH-0MWNGYDIZ0037HGW). The defect's
 * fallback path — the hangar now materialises the ring on load, so this only
 * happens for an unauthored/ungeneratable ring, but the win must still pay.
 */
function hexlessDeployment(): HangarWarDeployment {
  return buildHangarDeployment(createDefaultPayload(4242), {
    hexId: null,
    seed: 7,
  });
}

/**
 * Private scene seams this suite drives. `_clearWaveForScenario` and the
 * damage isolation hooks are the same test seams the capture-cycle and
 * mini-boss suites already use.
 */
interface SceneSeams {
  _clearWaveForScenario(): void;
  getEnemyEntities(): readonly unknown[];
  autoFireEnabled(): boolean;
}

describe('PlayScene — a hex deployment ends on its mini-boss (AH-0MWCOW3Z90015FJM)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    // The static campaign keeps the deterministic walks independent of the
    // sequenced-wave setting (injected campaigns are never re-resolved anyway).
    localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: false }),
    );
    saveHangarWarPayload(warPayload());
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
  });

  /**
   * Boots `PlayScene` with the compact campaign and an optional deployment.
   *
   * `withRewardOverlays` registers the two shipped reward overlays
   * (`MiniBossWheelScene`, `MineralChoiceScene`), which the win-path reward
   * tests need: with them registered, a carried reward **pauses the map under
   * an overlay**, so "the map is live" proves nothing was presented.
   */
  async function bootPlay(
    hangarWar: HangarWarDeployment | null,
    withRewardOverlays = false,
  ): Promise<PlayScene> {
    booted = await bootScene([
      PlayScene,
      HexMapScene,
      GameOverScene,
      MenuScene,
      // The landing's post-battle results dialog ships in the boot config, so
      // every landing boots with it (AH-0MWMGPV420013MGB).
      HexCombatResultScene,
      ...(withRewardOverlays
        ? [MiniBossWheelScene, MineralChoiceScene]
        : []),
    ]);
    const scene = booted.scene as PlayScene;
    scene.setAsteroidSpawnerEnabled(false);
    // Injected before the restart so `create()` honours the campaign and the
    // deployment's aggression-selected `startLevel`.
    scene.getWaveManager().setLevels(miniBossCampaign());
    scene.scene.restart({ demo: false, hangarWar });
    await advanceGame(scene.game, 200);
    return scene;
  }

  /** Starts a (re-started) arcade run at `level` wave 1, as a checkpoint resume would. */
  function jumpToLevel(scene: PlayScene, level: number): void {
    (scene as unknown as SceneSeams)._clearWaveForScenario();
    scene.getWaveManager().beginGame(level, 1);
    scene.spawnWave();
  }

  /** Destroys the live regular-wave enemies through player bullets. */
  function clearRegularWave(scene: PlayScene): void {
    for (let guard = 0; guard < 500; guard += 1) {
      scene.finishSpawnAnimations();
      const enemy = scene.getEnemies().find((candidate) => candidate.alive);
      if (!enemy) return;
      scene.spawnPlayerBullet(enemy.x, enemy.y, 0, 0);
      scene.tick(0.016);
    }
    throw new Error('clearRegularWave: the regular wave never cleared');
  }

  /** Wipes the level's regular wave(s) until the flagged mini-boss wave is current. */
  function enterMiniBossWave(scene: PlayScene): void {
    const wm = scene.getWaveManager();
    scene.getGameState().lives = 99; // absorb incidental fire while walking
    for (let guard = 0; guard < 12 && !wm.miniBossActive; guard += 1) {
      clearRegularWave(scene);
      if (scene.isTransitioning()) {
        scene.tick(LEVEL_TRANSITION_SECONDS + 0.01);
      }
      scene.finishSpawnAnimations();
    }
    expect(wm.miniBossActive).toBe(true);
    expect(scene.getMiniBoss()).not.toBeNull();
  }

  /**
   * Gives the ship one owned permanent kind, so the mini-boss reward takes the
   * wheel path. The wheel overlay is deliberately **not** registered in this
   * suite: the scene then pays the outcome immediately instead of pausing, and
   * the encounter's own accounting (or, for a deployment, its run end) is what
   * the test observes — no injected finalise event.
   */
  function ownAWeapon(scene: PlayScene): void {
    scene.getPlayer()!.equipWeapon('spread', true);
  }

  /**
   * Lands the lethal blow on the live mini-boss through the shipped damage
   * path: a player bullet per tick, with the enemy hit list and auto-fire
   * isolated so only the encounter takes the damage.
   */
  function defeatMiniBoss(scene: PlayScene): void {
    const miniBoss = scene.getMiniBoss();
    if (!miniBoss) throw new Error('defeatMiniBoss: no live mini-boss encounter');
    const seams = scene as unknown as SceneSeams;
    const originalGetEnemyEntities = seams.getEnemyEntities;
    const originalAutoFireEnabled = seams.autoFireEnabled;
    seams.getEnemyEntities = () => [];
    seams.autoFireEnabled = () => false;
    try {
      // The pool is scaled by the run's power score, so the bound is generous
      // rather than derived from the authored per-phase value.
      for (let guard = 0; guard < 500 && miniBoss.alive; guard += 1) {
        scene.spawnPlayerBullet(miniBoss.x, miniBoss.y, 0, 0);
        scene.tick(0);
      }
    } finally {
      seams.getEnemyEntities = originalGetEnemyEntities;
      seams.autoFireEnabled = originalAutoFireEnabled;
    }
    expect(miniBoss.alive).toBe(false);
  }

  /**
   * Drives the encounter's death sweep to completion — real animation time on
   * the scene's Clock, so a deterministic fixed-delta game-step walk is used.
   * Completion is what triggers `_finaliseMiniBossDefeat()` (the sweep's own
   * `onComplete`), never a test-injected event.
   */
  function finishMiniBossSweep(scene: PlayScene): void {
    stepGameUntil(
      scene.game,
      'mini-boss death sweep completion',
      () => !scene.isMiniBossSweepActive(),
      400,
    );
  }

  it(
    'captures the hex and banks the run salvage exactly once on the mini-boss defeat',
    async () => {
      const deployment = deploymentFor(3);
      expect(deployment.startLevel).toBe(4);
      const scene = await bootPlay(deployment);

      expect(scene.isHangarWarRun()).toBe(true);
      expect(scene.getWaveManager().level).toBe(4);
      expect(scene.getLastCapture()).toBeNull();

      // 25 minerals earned during the run: banked at the mini-boss checkpoint
      // moment and resolved once by the capture cycle.
      scene.getGameState().minerals = 25;
      ownAWeapon(scene);
      enterMiniBossWave(scene);
      expect(scene.getWaveManager().level).toBe(4);

      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);

      const capture = scene.getLastCapture();
      expect(capture).not.toBeNull();
      expect(capture!.ok).toBe(true);
      expect(capture!.reason).toBeNull();
      // Rule 2: the hex's authored entry is granted only after the boss fell.
      expect(capture!.grant?.grantId).toBe('spread');
      expect(capture!.defender).not.toBeNull();
      // A single hex of a six-hex ring is not secured.
      expect(capture!.ringSecured).toBe(false);
      expect(capture!.ringAdvanced).toBe(false);

      const stored = loadHangarWarPayload();
      expect(stored).not.toBeNull();
      // Salvage banked exactly once: the checkpoint moment and the capture
      // cycle resolve to one watermark/balance (a replay cannot double-count,
      // which would double the banked 25 minerals and 1 core).
      //
      // The persistent balance additionally carries the fixed post-win bonus
      // (parent AH-0MWEVNBMM000QFO2, AC2: minerals only, banked once by the win
      // resolution), so it is the captured amount **plus** that bonus — while
      // the capture cycle's own result stays exactly the run's salvage, which
      // is what proves the bonus is applied on top and never re-derived.
      expect(stored!.hangar.bankedMinerals).toBe(25 + winBonusMinerals());
      expect(stored!.hangar.bankedCores).toBe(1);
      expect(capture!.banked.minerals).toBe(25);
      expect(capture!.banked.cores).toBe(1);

      const hex = stored!.ring.hexes.find((state) => state.id === TARGET_HEX)!;
      expect(hex.held).toBe(true);
      expect(hex.bossDefeated).toBe(true);
      expect(hex.grantedWeapon).toBe('spread');
      expect(stored!.hangar.unlockedWeapons).toContain('spread');
      // The deployment hull is left behind as the defending bot, rated through
      // the single hangar-economy formula. The ship permanently owned the
      // spread cannon at victory (ownAWeapon above), so the run's
      // permanent-upgrade snapshot is carried onto the defender and its
      // rating reflects the firepower contribution (parent
      // AH-0MWH42DWQ004SAOJ).
      const hullRating = deriveDefenderRating(deployment.hullId);
      const snapshot = {
        weaponLevels: [{ id: 'spread', level: 1 } as const],
        powerUpLevels: [],
        consumablePools: [],
      };
      expect(hex.defender).toEqual({
        hullId: deployment.hullId,
        defenceRating: defenderRatingFromSnapshot(hullRating, snapshot),
        bankedMinerals: capture!.bankedDelta.minerals,
        upgradeSnapshot: snapshot,
      });
    },
    30_000,
  );

  // A won deployment lands on the hex map (paused under its reward); the
  // separate report scene is gone (AH-0MWEXHODJ0067PSJ).
  it.each([
    ['a non-final level (aggression 3 → level 4)', 3],
    ['the final level (aggression 9 → level 10)', FINAL_LEVEL_AGGRESSION],
  ])(
    'plays only one level and ends as a victory on the mini-boss — %s',
    async (_label, aggression) => {
      const deployment = deploymentFor(aggression);
      expect(deployment.startLevel).toBe(aggression + 1);
      const scene = await bootPlay(deployment);
      const wm = scene.getWaveManager();
      const level = wm.level;
      expect(level).toBe(deployment.startLevel);

      ownAWeapon(scene);
      enterMiniBossWave(scene);
      // The level's flag-driven mini-boss wave is current (wave 5 of a
      // deployment sortie, AH-0MWDCBVQ700579WS).
      expect(wm.waveNumber).toBe(wm.waveCount);

      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);

      // No wave/level advance and no final-boss encounter: the hex map can
      // never reach the campaign's final boss.
      expect(wm.level).toBe(level);
      expect(wm.waveNumber).toBe(wm.waveCount);
      expect(wm.bossTriggered).toBe(false);
      expect(wm.bossActive).toBe(false);
      expect(scene.getBoss()).toBeNull();
      expect(scene.getMiniBoss()).toBeNull();
      // A deployment never writes the arcade checkpoint.
      expect(loadCheckpoint()).toBeNull();

      // The defeat ends the run as a **victory** on the hex map (the run-end
      // hold is a real Clock timer, so the game is stepped past it); the
      // separate report scene is gone (AH-0MWEXHODJ0067PSJ).
      await advanceGame(scene.game, VICTORY_TRANSITION_HOLD_MS + 500);
      const map = scene.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as HexMapScene | null;
      expect(map, 'the deployment must land on the hex map').not.toBeNull();
      // The map is up — running, or paused under the won reward overlay.
      expect(
        scene.game.scene.isActive(HEX_MAP_SCENE_KEY) ||
          scene.game.scene.isPaused(HEX_MAP_SCENE_KEY),
      ).toBe(true);
      // No next-level wave spawned behind the ended run.
      expect(wm.level).toBe(level);
      expect(scene.getAliveCount()).toBe(0);
    },
    30_000,
  );

  it(
    'plays no victory celebration on a hex win and lands on the map immediately after the death sweep',
    async () => {
      const deployment = deploymentFor(3);
      const scene = await bootPlay(deployment);
      ownAWeapon(scene);
      enterMiniBossWave(scene);

      const fanfareSpy = vi.spyOn(effectsModule, 'playVictoryFanfareSound');
      const victorySpy = vi.spyOn(endOfRunModule, 'spawnVictoryJuice');

      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);

      // No fanfare, no flash/rings/confetti, no fireworks (AH-0MX5EBPGL0027CMH):
      // a hex mini-boss kill matches a skirmish mini-boss kill.
      expect(fanfareSpy).not.toHaveBeenCalled();
      expect(victorySpy).not.toHaveBeenCalled();
      expect(scene.getVictoryEffects()).toHaveLength(0);
      // The firework feature itself is deleted from the module, so no caller
      // could re-trigger it even by accident (AH-0MX7O5C7T0065M67 AC2).
      expect('spawnVictoryFireworks' in endOfRunModule).toBe(false);

      // The map is active after a single frame — no hold is applied on the hex
      // path (well below the 250 ms Skirmish celebration beat).
      await advanceGame(scene.game, 50);
      expect(
        scene.game.scene.isActive(HEX_MAP_SCENE_KEY) ||
          scene.game.scene.isPaused(HEX_MAP_SCENE_KEY),
      ).toBe(true);

      // The landing presents the sortie-results dialog — the map's own
      // post-battle surface — with no celebration in between
      // (AH-0MX7O5C7T0065M67 AC1).
      stepGameUntil(
        scene.game,
        'the sortie-results dialog opens over the landed map',
        () => scene.game.scene.isActive(HEX_COMBAT_RESULT_SCENE_KEY),
        20,
      );
      const dialog = scene.game.scene.getScene(
        HEX_COMBAT_RESULT_SCENE_KEY,
      ) as HexCombatResultScene;
      expect(dialog.getTitle()).toContain('Sortie results');
      expect(dialog.getRows()[0]).toMatch(/^Victory · score \d+$/);

      victorySpy.mockRestore();
      fanfareSpy.mockRestore();
    },
    30_000,
  );

  it(
    'still plays the shared mini-boss death-sweep explosion on a hex win',
    async () => {
      const deployment = deploymentFor(3);
      const scene = await bootPlay(deployment);
      ownAWeapon(scene);
      enterMiniBossWave(scene);

      const sweepSoundSpy = vi.spyOn(effectsModule, 'playMiniBossSweepSound');

      defeatMiniBoss(scene);

      // The shared death sweep takes over on the death frame itself: the
      // cascade is animating and has captured its burst targets. Removing the
      // victory celebration never touched the sweep (AH-0MX7O5C7T0065M67
      // AC3): the explosion is still the hex win's only display.
      expect(scene.isMiniBossSweepActive()).toBe(true);
      expect(scene.getMiniBossSweepTargets().length).toBeGreaterThan(0);

      // The cascade is voiced through the shared dispatcher — the explosion
      // is not a silent display (the same shared wiring PlayScene.test.ts
      // pins for the arcade path).
      expect(sweepSoundSpy).toHaveBeenCalled();

      // The sweep runs to completion and its `onComplete` lands the run on
      // the hex map — the explosion finishes before the landing, never after.
      finishMiniBossSweep(scene);
      expect(scene.isMiniBossSweepActive()).toBe(false);
      stepGameUntil(
        scene.game,
        'the deployment lands on the hex map',
        () =>
          scene.game.scene.isActive(HEX_MAP_SCENE_KEY) ||
          scene.game.scene.isPaused(HEX_MAP_SCENE_KEY),
        20,
      );

      sweepSoundSpy.mockRestore();
    },
    30_000,
  );

  it(
    'keeps the arcade mini-boss advance on a non-final level and resolves no capture',
    async () => {
      const scene = await bootPlay(null);
      expect(scene.isHangarWarRun()).toBe(false);
      expect(scene.getLastCapture()).toBeNull();

      jumpToLevel(scene, 2);
      expect(scene.getWaveManager().levelCount).toBe(MAX_LEVEL);
      ownAWeapon(scene);
      enterMiniBossWave(scene);
      expect(scene.getWaveManager().level).toBe(2);

      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);

      // The arcade run still advances to the next level, wave 1 …
      const wm = scene.getWaveManager();
      expect(wm.level).toBe(3);
      expect(wm.waveNumber).toBe(1);
      // … and resolves no hangar-war capture state.
      expect(scene.getLastCapture()).toBeNull();
    },
    30_000,
  );

  it(
    'keeps the final level’s arcade mini-boss triggering the final boss',
    async () => {
      const scene = await bootPlay(null);
      jumpToLevel(scene, MAX_LEVEL);
      ownAWeapon(scene);
      enterMiniBossWave(scene);

      const wm = scene.getWaveManager();
      expect(wm.isFinalLevel).toBe(true);
      expect(wm.level).toBe(MAX_LEVEL);

      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);

      // The defeated encounter queues the shipped final boss …
      expect(wm.bossTriggered).toBe(true);
      expect(scene.getMiniBoss()).toBeNull();
      // … and the arcade run resolves no capture.
      expect(scene.getLastCapture()).toBeNull();

      if (scene.isTransitioning()) {
        scene.tick(LEVEL_TRANSITION_SECONDS + 0.01);
      }
      expect(scene.getBoss()).toBeInstanceOf(Boss);
      // An arcade run never routes through the deployment's hex map landing.
      expect(scene.game.scene.isActive(HEX_MAP_SCENE_KEY)).toBe(false);
    },
    30_000,
  );

  // ── Win-path reward suppression + fixed mineral bonus ────────────────
  //
  // Parent AH-0MWEVNBMM000QFO2, producer Q1 = c / Q2 = a / Q3 = b (recorded
  // 2026-11-13): a winning hex deployment presents **no** reward overlay —
  // neither the wheel nor the empty-owned three-option fallback — and banks a
  // fixed mineral bonus into the hangar war instead.
  //
  // **LANDED.** These cases were authored red under Vitest's `it.fails` by the
  // test-first child (AH-0MWF2PA5H008XCXW) and flipped to plain `it` by the
  // PlayScene wiring (AH-0MWF2Q0O0008NGKL) once the win path stopped resolving
  // and carrying the reward. The arcade and lost-deployment cases were plain
  // `it` throughout: those surfaces did not move (parent AC3).

  /**
   * Waits until the deployment has landed on the hex map.
   *
   * A carried reward pauses the map instead of leaving it active, so the wait
   * accepts either state: the reward assertions (not a timeout) are what the
   * red witness reports.
   */
  async function landOnMap(scene: PlayScene): Promise<HexMapScene> {
    const manager = scene.game.scene;
    stepGameUntil(
      scene.game,
      'the deployment lands on the hex map',
      () =>
        manager.isActive(HEX_MAP_SCENE_KEY) ||
        manager.isPaused(HEX_MAP_SCENE_KEY),
      600,
    );
    const map = manager.getScene(HEX_MAP_SCENE_KEY) as HexMapScene | null;
    expect(map, 'the deployment must land on the hex map').not.toBeNull();
    return map!;
  }

  /**
   * Dismisses the landing's post-battle results dialog with its single confirm
   * input (AH-0MWMGPV420013MGB), then waits for the map to be live again. A
   * landing that carries no results dialog (the hexless/arcade paths) is left
   * untouched, so the helper reads the same on every landing shape.
   */
  function dismissResults(): void {
    const manager = booted!.game.scene;
    const dialog = manager.getScene(HEX_COMBAT_RESULT_SCENE_KEY);
    if (dialog && dialog.sys.isActive()) {
      (dialog as HexCombatResultScene).confirm();
    }
    stepGameUntil(
      booted!.game,
      'the map resumes after the results dialog',
      () => manager.isActive(HEX_MAP_SCENE_KEY),
      600,
    );
  }

  /**
   * Every presentable reward surface the win path must leave untouched: no
   * reward payload, no launched reward overlay and — once the post-battle
   * results dialog is confirmed — a live (never paused) map.
   */
  function expectNoWinRewardOverlay(map: HexMapScene): void {
    const manager = map.game.scene;
    expect(map.getReward()).toBeNull();
    expect(manager.isActive(MINI_BOSS_WHEEL_SCENE_KEY)).toBe(false);
    expect(manager.isActive(MINERAL_CHOICE_SCENE_KEY)).toBe(false);
    dismissResults();
    expect(manager.isPaused(HEX_MAP_SCENE_KEY)).toBe(false);
    expect(manager.isActive(HEX_MAP_SCENE_KEY)).toBe(true);
  }

  it(
    'presents no mini-boss wheel on a winning hangar deployment (Q1 = c)',
    async () => {
      const scene = await bootPlay(deploymentFor(3), true);
      ownAWeapon(scene);
      enterMiniBossWave(scene);

      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);
      const map = await landOnMap(scene);

      expectNoWinRewardOverlay(map);
    },
    30_000,
  );

  it(
    'presents no empty-owned fallback choice on a winning hangar deployment',
    async () => {
      // Nothing owned: pre-change HEAD carries the three-option fallback here,
      // which grants run-scoped value to a finished run (Q1 = c, 2026-11-13).
      const scene = await bootPlay(deploymentFor(3), true);
      enterMiniBossWave(scene);

      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);
      const map = await landOnMap(scene);

      expectNoWinRewardOverlay(map);
    },
    30_000,
  );

  it(
    'banks the fixed win bonus as minerals only, once, through the one payload write (Q2 = a)',
    async () => {
      const bonus = winBonusMinerals();
      const scene = await bootPlay(deploymentFor(3), true);
      // 25 minerals earned during the run, banked at the mini-boss checkpoint
      // moment and resolved once by the capture cycle.
      scene.getGameState().minerals = 25;
      ownAWeapon(scene);
      enterMiniBossWave(scene);

      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);

      const capture = scene.getLastCapture();
      expect(capture).not.toBeNull();
      expect(capture!.ok).toBe(true);

      // The bonus is banked exactly once, in minerals only: the capture's own
      // core is banked by the capture cycle and is never topped up by the win
      // bonus (a bonus core would double-count).
      expect(scene.getBankedSalvage()).toEqual({
        minerals: 25 + bonus,
        cores: 1,
      });

      // Persisted through the shipped `ai_hell_hangar_war` payload — the same
      // single write the capture cycle already makes, never a forked store.
      const stored = loadHangarWarPayload();
      expect(stored).not.toBeNull();
      expect(stored!.hangar.bankedMinerals).toBe(25 + bonus);
      expect(stored!.hangar.bankedCores).toBe(1);
      expect(
        Object.keys(localStorage).filter((key) => key.includes('hangar')),
      ).toEqual([HANGAR_WAR_STORAGE_KEY]);
    },
    30_000,
  );

  it(
    'banks the fixed bonus and announces exactly it on a winning hexless deployment (Q1 = a)',
    async () => {
      // AH-0MWNGYDIZ0037HGW: a winning deployment with no target hex cannot run
      // the capture cycle, but it is still a won hangar battle. It banks the
      // fixed bonus through `bankWinBonus` (minerals only, no capture
      // watermark, no hex state change) and the map announces exactly that.
      const bonus = winBonusMinerals();
      const deployment = hexlessDeployment();
      expect(deployment.hexId).toBeNull();
      const scene = await bootPlay(deployment);

      // 25 minerals earned during the run, banked at the mini-boss checkpoint
      // moment through the shared salvage seam (unchanged).
      scene.getGameState().minerals = 25;
      ownAWeapon(scene);
      enterMiniBossWave(scene);

      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);

      // No capture cycle ran (no target hex), so no capture record is invented.
      expect(scene.getLastCapture()).toBeNull();
      // The win still banked the fixed bonus, exactly once.
      expect(scene.getWinBonusBanked()).toBe(bonus);

      // The checkpoint-banked salvage plus the bonus is the persisted balance;
      // no hex was captured and no core was awarded by the bonus.
      const stored = loadHangarWarPayload();
      expect(stored).not.toBeNull();
      expect(stored!.hangar.bankedMinerals).toBe(25 + bonus);
      expect(stored!.hangar.bankedCores).toBe(1);
      expect(stored!.ring.hexes).toEqual([]);

      // The results dialog announces exactly the number the resolution
      // banked — never a constant that could over-claim (Q3 = a) — and the
      // map's separate win-bonus line is folded into it.
      const map = await landOnMap(scene);
      expect(map.getWinBonusLine()).toBeNull();
      expect(map.getResultsText()).toContain(
        `Win bonus banked: +${bonus} minerals`,
      );
    },
    30_000,
  );

  it(
    'banks a real-hex win’s bonus exactly once (the fallback never runs too)',
    async () => {
      // AH-0MWNGYDIZ0037HGW, "exactly once": the capture path already pays the
      // bonus, so the hexless fallback must not also run. The recorded bonus,
      // the persisted balance and the announcement all agree on one payment.
      const bonus = winBonusMinerals();
      const scene = await bootPlay(deploymentFor(3), true);
      scene.getGameState().minerals = 25;
      ownAWeapon(scene);
      enterMiniBossWave(scene);

      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);

      const capture = scene.getLastCapture();
      expect(capture).not.toBeNull();
      expect(capture!.ok).toBe(true);
      // The capture path paid the bonus once; the fallback did not add a
      // second one.
      expect(scene.getWinBonusBanked()).toBe(bonus);

      const stored = loadHangarWarPayload();
      expect(stored).not.toBeNull();
      expect(stored!.hangar.bankedMinerals).toBe(25 + bonus);
      expect(stored!.hangar.bankedCores).toBe(1);

      const map = await landOnMap(scene);
      expect(map.getWinBonusLine()).toBeNull();
      expect(map.getResultsText()).toContain(
        `Win bonus banked: +${bonus} minerals`,
      );
    },
    30_000,
  );

  it(
    'keeps the arcade mini-boss defeat presenting the wheel (unchanged surface)',
    async () => {
      const scene = await bootPlay(null, true);
      jumpToLevel(scene, 2);
      ownAWeapon(scene);
      enterMiniBossWave(scene);

      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);

      // The arcade reward is untouched: the shared wheel overlay is open and
      // its outcome has not been applied behind the player's back.
      expect(scene.isMiniBossRewardOpen()).toBe(true);
      // The launched overlay runs on the next game step (the scene manager
      // boots it then), so step until it is the running overlay.
      stepGameUntil(
        scene.game,
        'the arcade wheel overlay is running',
        () => scene.game.scene.isActive(MINI_BOSS_WHEEL_SCENE_KEY),
        120,
      );
      expect(scene.getMiniBossWheelWedges().length).toBeGreaterThan(0);
      expect(scene.getMiniBossWheelOutcome()).not.toBeNull();
    },
    30_000,
  );

  it(
    'banks no bonus and presents no wheel on a lost hangar deployment',
    async () => {
      const scene = await bootPlay(deploymentFor(3), true);
      // Salvage earned in a lost run is forfeit; the hangar balance survives.
      scene.getGameState().minerals = 25;
      scene.getGameState().lives = 1;
      (scene as unknown as { onPlayerHit(): void }).onPlayerHit();

      const map = await landOnMap(scene);

      expectNoWinRewardOverlay(map);
      expect(scene.getLastCapture()).toBeNull();
      // A loss pays no win bonus: nothing is banked, nothing is written.
      expect(scene.getBankedSalvage()).toEqual({ minerals: 0, cores: 0 });
      expect(loadHangarWarPayload()!.hangar.bankedMinerals).toBe(0);
      expect(loadHangarWarPayload()!.hangar.bankedCores).toBe(0);
    },
    30_000,
  );

  /**
   * Owned-hex income on a winning sortie (AH-0MWL8CDGN005878A).
   *
   * A winning deployment resolves **one** between-sortie tick — the win path
   * caches it in `pendingBetweenSortieTick` and `_finishRun` reuses it — so the
   * held-hex income is banked exactly once. The income must survive the
   * capture, which derives from the run's in-memory bank; a pre-held hex keeps
   * the amount non-zero.
   */
  it(
    'banks one held-hex income amount on a winning sortie (no double-bank)',
    async () => {
      const payload = warPayload(3);
      const heldHex = payload.ring.hexes.find(
        (hex) => hex.id !== TARGET_HEX && hex.aggression > 0,
      )!;
      heldHex.held = true;
      heldHex.bossDefeated = true;
      // A strong defender guarantees the pre-held hex survives this tick.
      heldHex.defender = {
        hullId: 'hull-1',
        defenceRating: 99,
        bankedMinerals: 0,
      };
      const scene = await bootPlay(
        buildHangarDeployment(payload, { hexId: TARGET_HEX, seed: 7 }),
      );
      scene.getGameState().minerals = 25;
      ownAWeapon(scene);
      enterMiniBossWave(scene);
      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);
      const map = await landOnMap(scene);

      // A win passes nothing to the failed-attack rule, so the tick publishes
      // no weakening (AH-0MX2J3XXQ006ZTSC).
      const tickRecord = map.getRecord();
      expect(tickRecord).not.toBeNull();
      expect(tickRecord!.weakenedHex).toBeUndefined();
      expect(map.getWeakenedLine()).toBeNull();

      const stored = loadHangarWarPayload()!;
      // Exactly one tick resolved for the whole sortie (win path reused).
      expect(stored.frontierTick).toBe(1);
      const heldAfter = stored.ring.hexes.find(
        (hex) => hex.id === heldHex.id,
      )!;
      expect(heldAfter.held).toBe(true);
      const income =
        HEX_INCOME_MINERALS_PER_AGGRESSION * heldAfter.aggression;
      expect(income).toBeGreaterThan(0);
      // Salvage (25) + one win bonus + exactly ONE tick's income (double-banking
      // would add `income` twice).
      expect(stored.hangar.bankedMinerals).toBe(
        25 + winBonusMinerals() + income,
      );
      expect(stored.hangar.bankedCores).toBe(1);
    },
    30_000,
  );

  /**
   * A demo sortie never persists its income (AH-0MWL8CDGN005878A, AC2).
   *
   * `_saveHangarWarPayload` returns before writing the versioned store in demo
   * mode, so the tick's banked income reaches the in-memory run and the map but
   * never the player's saved war — the same guard that keeps a demo off the
   * leaderboard.
   */
  it(
    'never persists a demo sortie\'s held-hex income',
    async () => {
      // The player's saved war: a clean balance, nothing held, never ticked.
      saveHangarWarPayload(warPayload());

      const payload = warPayload(3);
      const heldHex = payload.ring.hexes.find(
        (hex) => hex.id !== TARGET_HEX && hex.aggression > 0,
      )!;
      heldHex.held = true;
      heldHex.bossDefeated = true;
      heldHex.defender = {
        hullId: 'hull-1',
        defenceRating: 99,
        bankedMinerals: 0,
      };
      const scene = await bootPlay(
        buildHangarDeployment(payload, { hexId: TARGET_HEX, seed: 7 }),
      );
      scene.setDemoMode(true);
      ownAWeapon(scene);
      enterMiniBossWave(scene);
      defeatMiniBoss(scene);
      finishMiniBossSweep(scene);
      await landOnMap(scene);

      // The demo banked income in memory but wrote nothing to the store.
      const saved = loadHangarWarPayload()!;
      expect(saved.hangar.bankedMinerals).toBe(0);
      expect(saved.frontierTick).toBe(0);
    },
    30_000,
  );
});
