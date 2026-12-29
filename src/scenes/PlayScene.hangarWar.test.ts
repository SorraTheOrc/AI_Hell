/**
 * Hangar-war deployment integration tests (AH-0MVUXC2DD003HN0I).
 *
 * A hex deployment runs the **same** `PlayScene`/shared core as Play Game —
 * only its launch data differs (hangar-resolved loadout + hex-aggression
 * difficulty). These tests pin the mode separation that keeps the shipped game
 * safe:
 *
 * - the deployment applies the hull lives/speed, the starting weapons and the
 *   aggression-selected campaign level;
 * - a deployment writes **no** arcade checkpoint and never clears or rewrites
 *   an existing one, so Continue is only ever offered for the arcade run;
 * - the checkpoint moment still banks salvage (the shared hangar economy);
 * - the arcade run's checkpoint behaviour is unchanged.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { loadShipConfig } from '../core/config';
import {
  CHECKPOINT_STORAGE_KEY,
  CHECKPOINT_VERSION,
  hasCheckpoint,
  loadCheckpoint,
  saveCheckpoint,
  type Checkpoint,
} from '../core/checkpointStore';
import {
  HANGAR_WAR_STORAGE_KEY,
  buyHangarUpgrade,
  loadHangarWarPayload,
  saveHangarWarPayload,
} from '../core/hangarWar/hangarWarStore';
import { VALID_HANGAR_WAR_PAYLOAD } from '../core/hangarWar/fixtures';
import type { HangarWarPayload, HexState } from '../core/hangarWar/types';
import { resolveDeploymentDefeat } from '../core/hangarWar/captureCycle';
import {
  frontierClockFor,
  runFrontierTick,
  type FrontierTickOptions,
} from '../core/hangarWar/hexDefence';
import { aggressionScenario } from '../core/hangarWar/__fixtures__/aggressionScenarios';
import { RING_1_HEX_FIXTURES } from '../core/hangarWar/__fixtures__/ringFixtures';
import { areNeighbours } from '../core/hangarWar/hexRing';
import { RULES_STORAGE_KEY } from '../core/rules';
import { advanceGame, bootScene, type BootedGame } from '../test/gameHarness';
import { grantPermanentWeapon } from '../powerups/choiceReward';
import {
  resolvePlayerSlotState,
  slotCountedHeldIds,
} from '../powerups/slots';
import { POWER_UP_SLOT_CAP } from '../core/constants';
import type { WeaponId } from '../utils/weapons';
import { createDefaultPayload } from '../core/hangarWar/hangarWarStore';
import { GameOverScene } from './GameOverScene';
import { MenuScene } from './MenuScene';
import { PauseScene } from './PauseScene';
import {
  PlayScene,
  VICTORY_TRANSITION_HOLD_MS,
} from './PlayScene';
import { HEX_MAP_SCENE_KEY, HexMapScene } from './HexMapScene';
import { HexCombatResultScene } from './HexCombatResultScene';
import {
  buildHangarDeployment,
  type HangarWarDeployment,
} from './hangarWar/hangarDeployment';
import { winLiveDeployment } from '../test/hangarWarWinHarness';
import { LEVELS } from '../waves/Formations';

/** A minimal but complete arcade checkpoint (the pre-existing save). */
const ARCADE_CHECKPOINT: Checkpoint = {
  version: CHECKPOINT_VERSION,
  level: 4,
  wave: 1,
  lives: 2,
  score: 9876,
  minerals: 3,
  mineralHoldCapacity: 5,
  weaponLevels: [],
  powerUpLevels: [],
  runSeed: 4242,
  savedAt: '2026-10-30T00:00:00.000Z',
};

/** Deep, detached copy of the fixture payload. */
function clone(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
}

/** A fielded fleet: Bulwark Hull, two starting weapons, Hardened Plating. */
function fieldedPayload(): HangarWarPayload {
  const payload = clone(VALID_HANGAR_WAR_PAYLOAD);
  return {
    ...payload,
    hangar: {
      ...payload.hangar,
      unlockedHulls: ['hull-1', 'hull-2'],
      unlockedWeapons: ['spread', 'wave_laser'],
      // The bought wave laser's plan (parent AH-0MX6S3ZQ1009CRMS).
      ownedPlans: { weapons: ['wave_laser'], powerUps: [] },
      ownedModifiers: ['hardened_plating'],
      activeHull: 'hull-2',
      activeLoadout: {
        startingWeapons: ['spread', 'wave_laser'],
        modifiers: ['hardened_plating'],
      },
    },
    ring: {
      ringIndex: 1,
      hexes: [
        {
          id: 'hex-1',
          q: 1,
          r: 0,
          held: false,
          aggression: 3,
          defender: null,
          bossDefeated: false,
          grantedWeapon: 'waveLaser',
        },
      ],
    },
  };
}

/** The deployment every integration test launches. */
const DEPLOYMENT: HangarWarDeployment = buildHangarDeployment(fieldedPayload(), {
  seed: 24680,
});

/** The private checkpoint seam the mini-boss defeat calls (test access hat). */
interface CheckpointSeam {
  _saveCheckpoint(context: { level: number }): void;
}

describe('PlayScene — hangar-war deployment (AH-0MVUXC2DD003HN0I)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    // Deterministic static campaign: the deployment's start-level assertions
    // must not depend on the runtime-sequenced campaign's composition.
    localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: false }),
    );
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
  });

  async function bootPlay(data?: {
    demo?: boolean;
    resume?: boolean;
    hangarWar?: HangarWarDeployment | null;
  }): Promise<PlayScene> {
    booted = await bootScene([
      PlayScene,
      GameOverScene,
      MenuScene,
      PauseScene,
      HexMapScene,
      // The landing's post-battle results dialog (AH-0MWMGPV420013MGB).
      HexCombatResultScene,
    ]);
    const scene = booted.scene as PlayScene;
    scene.setAsteroidSpawnerEnabled(false);
    if (data) {
      scene.scene.restart({ demo: false, ...data });
      await advanceGame(scene.game, 200);
    }
    return scene;
  }

  /** Text of every HUD text object, in render order. */
  function hudTexts(scene: PlayScene): string[] {
    return (scene.getHUD()!.list as Phaser.GameObjects.GameObject[])
      .filter((child): child is Phaser.GameObjects.Text =>
        child instanceof Phaser.GameObjects.Text,
      )
      .map((child) => child.text);
  }

  /**
   * The HUD's rendered weapon rows as `{ id, label, value }`.
   *
   * `HUD.getRows()` carries power-up entries only; a weapon row's label and
   * value live in the render plan (`_weaponRowPlan`) and appear as adjacent
   * name/value text children, so they are read back from the rendered list.
   */
  function weaponRowModels(
    scene: PlayScene,
  ): Array<{ id: string; label: string; value: string }> {
    const texts = hudTexts(scene);
    const rows: Array<{ id: string; label: string; value: string }> = [];
    for (let i = 0; i < texts.length; i += 1) {
      const label = texts[i];
      if (!label.startsWith('Weapon: ')) continue;
      rows.push({
        id: label.slice('Weapon: '.length).split(' ')[0],
        label,
        value: texts[i + 1] ?? '',
      });
    }
    return rows;
  }

  it('launches the hangar-resolved loadout and the aggression-selected difficulty', async () => {
    const scene = await bootPlay({ hangarWar: DEPLOYMENT });

    expect(scene.isHangarWarRun()).toBe(true);
    expect(scene.getHangarWarDeployment()).toEqual(DEPLOYMENT);
    // Aggression 3 selects campaign level 4 through the shipped curves.
    expect(DEPLOYMENT.startLevel).toBe(4);
    expect(scene.getWaveManager().level).toBe(4);
    expect(scene.getWaveManager().waveNumber).toBe(1);
    expect(scene.getRunSeed()).toBe(DEPLOYMENT.seed);

    // Bulwark Hull (4 lives) + Hardened Plating (1) = 5 starting lives.
    expect(scene.getGameState().lives).toBe(5);

    // The starting weapons are equipped through the shipped player seam.
    const weapons = scene.getPlayer()!.getWeaponLevels();
    expect(weapons.some((entry) => entry.id === 'spread')).toBe(true);
    expect(weapons.some((entry) => entry.id === 'wave_laser')).toBe(true);

    // The hull's 0.85× speed multiplier is applied to the shared ship config.
    const moved = scene.getPlayer()!.getThrusterConfig();
    expect(moved.maxSpeed / loadShipConfig().maxSpeed).toBeCloseTo(0.85, 5);
  });

  it('AC1 — a deployment loadout renders HUD upgrade rows that agree with the slot budget', async () => {
    const scene = await bootPlay({ hangarWar: DEPLOYMENT });
    const hud = scene.getHUD()!;
    const deploymentWeapons = [...DEPLOYMENT.startingWeapons];

    // One slot-counted `loadout` row per capped starting weapon, each rendered
    // with its permanent (`∞`) value exactly as a hold-full reward does.
    const loadoutRows = hud
      .getLoadoutRows()
      .filter((row) => row.group === 'loadout');
    expect(loadoutRows.map((row) => row.id)).toEqual(deploymentWeapons);
    expect(loadoutRows.every((row) => row.slotCounted)).toBe(true);
    expect(weaponRowModels(scene)).toEqual(
      deploymentWeapons.map((id) => ({
        id,
        label: `Weapon: ${id} Lvl 1`,
        value: '∞',
      })),
    );

    // The HUD list and the slot model agree: every slot-counted row is held by
    // the player and every counted held weapon has a row, so the budget equals
    // the number of visible slot-counted rows.
    const state = resolvePlayerSlotState(scene.getPlayer());
    const countedIds = slotCountedHeldIds(state);
    expect(loadoutRows.map((row) => row.id).sort()).toEqual(
      [...countedIds].sort(),
    );
    expect(hud.getSlotBudget()).toEqual({
      used: loadoutRows.length,
      cap: POWER_UP_SLOT_CAP,
    });
  });

  it('AC3 — a deployment renders the same upgrade rows as a plain permanent grant', async () => {
    // The reference run is a fresh arcade run granted the identical permanent
    // weapons through the one shared `grantPermanentWeapon` seam — the parity
    // pattern of AH-0MVSHI07B003BZIP AC1.
    const deployed = await bootPlay({ hangarWar: DEPLOYMENT });
    const deployedRows = weaponRowModels(deployed);

    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();

    const plain = await bootPlay();
    for (const id of DEPLOYMENT.startingWeapons) {
      grantPermanentWeapon(id, plain.getEffectsRegistry(), plain.getPlayer());
    }
    plain.getHUD()!.refresh();

    expect(weaponRowModels(plain)).toEqual(deployedRows);
  });

  it('AC4 — a fresh run and an empty deployment render no weapon rows and Loadout 0/6', async () => {
    const arcade = await bootPlay();
    expect(weaponRowModels(arcade)).toEqual([]);
    expect(arcade.getHUD()!.getLoadoutRows()).toEqual([]);
    expect(arcade.getHUD()!.getSlotBudget()).toEqual({
      used: 0,
      cap: POWER_UP_SLOT_CAP,
    });

    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();

    const emptyPayload = createDefaultPayload(7);
    // Model the legacy / post-battle-reset empty loadout, which remains a legal
    // deployment (AH-0MVZJ6V1J001DA9D); a fresh war otherwise auto-equips its
    // drawn starter (parent AH-0MWW69GDL002OQV6).
    emptyPayload.hangar.activeLoadout = {
      startingWeapons: [],
      modifiers: [],
    };
    const emptyDeployment = buildHangarDeployment(emptyPayload, {
      seed: 1,
    });
    const deployment = await bootPlay({ hangarWar: emptyDeployment });
    expect(weaponRowModels(deployment)).toEqual([]);
    expect(deployment.getHUD()!.getSlotBudget()).toEqual({
      used: 0,
      cap: POWER_UP_SLOT_CAP,
    });
  });

  it('AC4 — the six-slot cap still trims an over-equipped deployment in the HUD', async () => {
    // A hangar can own more weapons than a run holds: the applier trims to the
    // shared pool before granting, and the HUD must show exactly the admitted
    // kinds (the pre-cap behaviour, AH-0MVVF0POV001JNKX).
    const overEquipped: HangarWarDeployment = {
      ...DEPLOYMENT,
      startingWeapons: [
        'spread',
        'dual',
        'rapid',
        'wave_laser',
        'ricochet',
        'cluster',
        'options',
      ] as WeaponId[],
    };
    const scene = await bootPlay({ hangarWar: overEquipped });
    const cappedIds = [
      'spread',
      'dual',
      'rapid',
      'wave_laser',
      'ricochet',
      'cluster',
    ];
    expect(weaponRowModels(scene).map((row) => row.id)).toEqual(cappedIds);
    expect(scene.getHUD()!.getSlotBudget()).toEqual({
      used: POWER_UP_SLOT_CAP,
      cap: POWER_UP_SLOT_CAP,
    });
  });

  // ── The bay equipment cap (AH-0MY7ZD3S5007H4HE) ────────────────────
  //
  // A deployment's resolved cap travels through the shipped seams: the HUD
  // budget, the drop draw / collection gate (the shared `_resolveDropSlotState`
  // seam) and the pre-grant trim all read the deployed number, and an arcade
  // run without a deployment flies exactly at the base cap.

  it("AC — a bay hull's run carries the deployed cap through the seams", async () => {
    const payload = fieldedPayload();
    payload.hangar.unlockedHulls = ['hull-1', 'hull-2', 'hull-5'];
    payload.hangar.activeHull = 'hull-5';
    const bay = buildHangarDeployment(payload, { seed: 24680 });
    expect(bay.equipmentCap).toBe(POWER_UP_SLOT_CAP + 1);

    const scene = await bootPlay({ hangarWar: bay });

    // The HUD budget read-out carries the deployed cap …
    expect(scene.getHUD()!.getSlotBudget().cap).toBe(POWER_UP_SLOT_CAP + 1);
    // … and so does the shared drop-draw / collection-gate seam.
    const slotState = (
      scene as unknown as {
        _resolveDropSlotState(): { cap: number };
      }
    )._resolveDropSlotState();
    expect(slotState.cap).toBe(POWER_UP_SLOT_CAP + 1);
  });

  it('AC — a bay hull admits a seventh kind the base cap would trim', async () => {
    // The same over-equipped loadout the base-cap test above trims at six,
    // flown by the bay hull: every one of the seven kinds is admitted.
    const bayOverEquipped: HangarWarDeployment = {
      ...DEPLOYMENT,
      equipmentCap: POWER_UP_SLOT_CAP + 1,
      startingWeapons: [
        'spread',
        'dual',
        'rapid',
        'wave_laser',
        'ricochet',
        'cluster',
        'options',
      ] as WeaponId[],
    };
    const scene = await bootPlay({ hangarWar: bayOverEquipped });

    expect(weaponRowModels(scene).map((row) => row.id)).toEqual([
      'spread',
      'dual',
      'rapid',
      'wave_laser',
      'ricochet',
      'cluster',
      'options',
    ]);
    expect(scene.getHUD()!.getSlotBudget()).toEqual({
      used: POWER_UP_SLOT_CAP + 1,
      cap: POWER_UP_SLOT_CAP + 1,
    });
  });

  it('AC — an arcade run flies exactly at the base cap', async () => {
    const scene = await bootPlay({ demo: false, hangarWar: null });

    expect(scene.getHUD()!.getSlotBudget().cap).toBe(POWER_UP_SLOT_CAP);
    expect(
      (
        scene as unknown as {
          _resolveDropSlotState(): { cap: number };
        }
      )._resolveDropSlotState().cap,
    ).toBe(POWER_UP_SLOT_CAP);
  });

  it('writes no arcade checkpoint at a checkpoint moment (Continue is never offered for it)', async () => {
    const scene = await bootPlay({ hangarWar: DEPLOYMENT });
    localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
    expect(hasCheckpoint()).toBe(false);

    (scene as unknown as CheckpointSeam)._saveCheckpoint({ level: 1 });

    // The deployment's session state is separate: no arcade checkpoint exists,
    // so a menu shown now has no Continue control for this run.
    expect(loadCheckpoint()).toBeNull();
    expect(hasCheckpoint()).toBe(false);

    scene.scene.start('MenuScene');
    await advanceGame(scene.game, 200);
    const menu = booted!.game.scene.getScene('MenuScene') as MenuScene;
    const labels = menu.children.list.map((child) =>
      child instanceof Object && 'text' in child
        ? String((child as { text: unknown }).text)
        : '',
    );
    expect(labels.some((label) => label.startsWith('⏵  Continue'))).toBe(false);
  });

  it('neither clears nor overwrites an existing arcade checkpoint', async () => {
    saveCheckpoint(ARCADE_CHECKPOINT);
    const scene = await bootPlay({ hangarWar: DEPLOYMENT });
    scene.getGameState().score = 11111;
    scene.getGameState().minerals = 4;

    (scene as unknown as CheckpointSeam)._saveCheckpoint({ level: 2 });

    // The arcade save is byte-for-byte the pre-existing run, so Continue still
    // resumes the arcade run — never the hex deployment.
    expect(loadCheckpoint()).toEqual(ARCADE_CHECKPOINT);

    // The checkpoint moment still banks the deployment's salvage: the hangar
    // economy is the one seam both modes share. The bank is the fleet's
    // existing balance plus this run's minerals, not the run's minerals alone.
    expect(loadHangarWarPayload()!.hangar.bankedMinerals).toBe(
      VALID_HANGAR_WAR_PAYLOAD.hangar.bankedMinerals + 4,
    );

    scene.scene.start('MenuScene');
    await advanceGame(scene.game, 200);
    const menu = booted!.game.scene.getScene('MenuScene') as MenuScene;
    const labels = menu.children.list.map((child) =>
      child instanceof Object && 'text' in child
        ? String((child as { text: unknown }).text)
        : '',
    );
    expect(labels).toContain('⏵  Continue Skirmish — Level 4');
  });

  it('keeps the arcade run writing its checkpoint (no mode-separation regression)', async () => {
    const scene = await bootPlay({ demo: false, hangarWar: null });
    expect(scene.isHangarWarRun()).toBe(false);
    expect(scene.getHangarWarDeployment()).toBeNull();
    localStorage.removeItem(CHECKPOINT_STORAGE_KEY);

    (scene as unknown as CheckpointSeam)._saveCheckpoint({ level: 1 });

    const saved = loadCheckpoint();
    expect(saved).not.toBeNull();
    expect(saved!.level).toBe(2);
    expect(saved!.runSeed).toBe(scene.getRunSeed());
  });

  it('ignores malformed launch data and runs the arcade path unchanged', async () => {
    const scene = await bootPlay({
      // A corrupt deployment payload must degrade to the shipped run, not
      // half-apply a mode.
      hangarWar: { kind: 'hangar-war' } as unknown as HangarWarDeployment,
    });

    expect(scene.isHangarWarRun()).toBe(false);
    expect(scene.getWaveManager().level).toBe(1);
    expect(scene.getGameState().lives).toBe(3);

    localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
    (scene as unknown as CheckpointSeam)._saveCheckpoint({ level: 1 });
    expect(loadCheckpoint()!.level).toBe(2);
  });

  it('a fresh Play Game start after a deployment is not a hangar run', async () => {
    const scene = await bootPlay({ hangarWar: DEPLOYMENT });
    expect(scene.isHangarWarRun()).toBe(true);

    // Play Game's explicit non-demo payload carries no outer-loop data.
    scene.scene.restart({ demo: false });
    await advanceGame(scene.game, 200);

    expect(scene.isHangarWarRun()).toBe(false);
    expect(scene.getWaveManager().level).toBe(1);
    expect(scene.getGameState().lives).toBe(3);
  });

  it('a fresh deployment does not clear the persisted hangar payload', async () => {
    localStorage.setItem(
      HANGAR_WAR_STORAGE_KEY,
      JSON.stringify(fieldedPayload()),
    );
    await bootPlay({ hangarWar: DEPLOYMENT });
    expect(loadHangarWarPayload()).not.toBeNull();
    expect(loadHangarWarPayload()!.hangar.activeHull).toBe('hull-2');
  });

  it('AC — a deployment truncates the resolved campaign to five waves, wave 5 as the mini-boss (AH-0MWDCBVQ700579WS)', async () => {
    const scene = await bootPlay({ hangarWar: DEPLOYMENT });
    const wm = scene.getWaveManager();
    expect(scene.isHangarWarRun()).toBe(true);
    // Aggression 3 selects campaign level 4; that level now plays five waves.
    expect(DEPLOYMENT.startLevel).toBe(4);
    expect(wm.level).toBe(4);
    expect(wm.waveNumber).toBe(1);
    expect(wm.waveCount).toBe(5);
    // The whole resolved campaign is truncated, not just the start level.
    expect(wm.levelCount).toBe(LEVELS.length);
    // The arcade campaign stays byte-for-byte: ten waves, wave 10 mini-boss.
    expect(LEVELS[0].waves).toHaveLength(10);
    expect(
      LEVELS[0].waves.every((wave, index) =>
        (wave.miniBoss === true) === (index === 9),
      ),
    ).toBe(true);
  });

  // The run ends on the hex map; the retired report screen is gone
  // (AH-0MWEXHODJ0067PSJ).
  it(
    'AC — a deployment run ends on its wave-5 mini-boss and the capture cycle resolves (AH-0MWDCBVQ700579WS)',
    async () => {
      // The capture cycle resolves against the stored war, like a shipped run.
      // `hex-1` is the ring's final unheld hex; its neighbour is already held
      // with a strong stored defender so the ring-end hangar assault
      // (AH-0MWEZZ9TE001577J) is repelled by the stored numbers and the
      // capture still lands — the lose path is pinned in `captureCycle.test.ts`.
      const payload = fieldedPayload();
      payload.ring.hexes.unshift({
        id: 'hex-0',
        q: 1,
        r: -1,
        held: true,
        aggression: 3,
        defender: { hullId: 'hull-2', defenceRating: 60, bankedMinerals: 0 },
        bossDefeated: true,
        grantedWeapon: null,
      });
      const deployment = buildHangarDeployment(payload, { seed: 24680 });
      saveHangarWarPayload(payload);
      const scene = await bootPlay({ hangarWar: deployment });
    const wm = scene.getWaveManager();
    const level = wm.level;
    expect(level).toBe(deployment.startLevel);
    expect(wm.waveCount).toBe(5);

    // Clear the level's four regular waves and defeat the wave-5 mini-boss
    // through the shipped defeat path (the shared win harness).
    winLiveDeployment(scene);

    // The run ended on the level's 5th wave — the mini-boss encounter — with
    // no wave/level advance and no final-boss trigger.
    expect(wm.waveNumber).toBe(5);
    expect(wm.waveCount).toBe(5);
    expect(wm.level).toBe(level);
    expect(wm.bossTriggered).toBe(false);
    expect(scene.getMiniBoss()).toBeNull();

    // The capture cycle resolved exactly as before (salvage banked, hex held,
    // defender left behind) — only the sortie length changed.
    const capture = scene.getLastCapture();
    expect(capture).not.toBeNull();
    expect(capture!.ok).toBe(true);
    expect(capture!.reason).toBeNull();
    // Securing the ring ran the assault gate, and the stored defence holds.
    expect(capture!.assault?.outcome).toBe('repelled');
    expect(capture!.campaignReset).toBe(false);
    const stored = loadHangarWarPayload();
    expect(stored).not.toBeNull();
    const hex = stored!.ring.hexes.find((state) => state.id === 'hex-1')!;
    expect(hex.held).toBe(true);
    expect(hex.bossDefeated).toBe(true);
    expect(hex.defender).not.toBeNull();

    // The run ends as a **victory on the hex map** (the between-sortie report
    // screen is gone, AH-0MWEXHODJ0067PSJ).
    await advanceGame(scene.game, VICTORY_TRANSITION_HOLD_MS + 500);
    const map = scene.game.scene.getScene(
      HEX_MAP_SCENE_KEY,
    ) as HexMapScene | null;
    expect(map, 'the deployment must land on the hex map').not.toBeNull();
    expect(
      scene.game.scene.isActive(HEX_MAP_SCENE_KEY) ||
        scene.game.scene.isPaused(HEX_MAP_SCENE_KEY),
    ).toBe(true);
    // The map announces the ring win from the capture's **own** assault record
    // (AH-0MWEZZA4E0081NJ5) — no assault figure is re-derived on the map.
    const landedAssault = map!.getAssault();
    expect(landedAssault).not.toBeNull();
    expect(landedAssault).toEqual(capture!.assault);
    expect(map!.isAssaultVisible()).toBe(true);
    expect(map!.getAssaultText()).toContain('RING WON');
    // The landing carries the tick's own report and — over the paused map —
    // the post-battle results dialog naming the outcome, the score and the paid
    // rewards (AH-0MWMGPV420013MGB). The thin run line is folded into it.
    expect(map!.getRecord()).not.toBeNull();
    expect(map!.getSortieResult()).not.toBeNull();
    expect(map!.isResultsVisible()).toBe(true);
    expect(map!.getResultsText()).toContain('Victory');
    // A reward this sortie actually paid — never a zero line, so the banked
    // salvage appears only when the run earned some.
    expect(map!.getResultsText()).toContain('Win bonus banked');
    expect(map!.getRunLine()).toBeNull();
    expect(wm.waveNumber).toBe(5);
    expect(scene.getAliveCount()).toBe(0);
  }, 30_000);

  // Parent AC2/AC4 (AH-0MWI5AG1X0007XZH): bought permanent levels survive the
  // store, deploy onto the run player and land on the captured defender with
  // no capture-side change — the victory-time snapshot reads the same
  // `getWeaponLevels()`/`getPowerUpLevels()` accessors the deploy granted into.
  it(
    'AC — bought permanent levels deploy onto the run and land on the captured defender',
    async () => {
      const payload = fieldedPayload();
      payload.hangar.bankedMinerals = 5_000;
      payload.hangar.bankedCores = 20;
      // Two purchases through the store's real purchase path: the first step
      // is the first effective one (base 1 → 2), the second 2 → 3
      // (AH-0MWKV6F26008X1T3)…
      const first = buyHangarUpgrade(payload, 'wave_laser', { ringIndex: 1 });
      const second = buyHangarUpgrade(first.payload, 'wave_laser', {
        ringIndex: 1,
      });
      expect(second.ok).toBe(true);
      // …plus persisted power-up levels (a power-up's level row is its owned
      // record). The ring's final unheld hex is `hex-1`, so the same repelled
      // ring-end assault setup as the capture test above is used.
      const upgraded: HangarWarPayload = {
        ...second.payload,
        hangar: {
          ...second.payload.hangar,
          powerUpLevels: [{ id: 'bomb', level: 2 }],
        },
        ring: {
          ...second.payload.ring,
          hexes: [
            {
              id: 'hex-0',
              q: 1,
              r: -1,
              held: true,
              aggression: 3,
              defender: { hullId: 'hull-2', defenceRating: 60, bankedMinerals: 0 },
              bossDefeated: true,
              grantedWeapon: null,
            },
            ...second.payload.ring.hexes,
          ],
        },
      };
      const deployment = buildHangarDeployment(upgraded, { seed: 97531 });
      saveHangarWarPayload(upgraded);

      const scene = await bootPlay({ hangarWar: deployment });
      const player = scene.getPlayer()!;

      // The run starts with the bought permanent levels (one grant per level),
      // and no temporary/timed stack is ever created by a purchase or a grant.
      expect(player.getWeaponLevels()).toEqual(
        expect.arrayContaining([
          { id: 'spread', level: 1 },
          { id: 'wave_laser', level: 3 },
        ]),
      );
      expect(
        player.getPowerUpLevels().find((row) => row.id === 'bomb')?.level,
      ).toBe(2);
      expect(player.getTempWeaponIds()).toEqual([]);
      expect(player.getTempPowerUpIds()).toEqual([]);

      // Win the sortie; the capture snapshot reads those same accessors.
      winLiveDeployment(scene);
      const capture = scene.getLastCapture();
      expect(capture).not.toBeNull();
      expect(capture!.ok).toBe(true);
      expect(capture!.defender).not.toBeNull();
      expect(capture!.defender!.upgradeSnapshot?.weaponLevels).toEqual(
        expect.arrayContaining([{ id: 'wave_laser', level: 3 }]),
      );
      expect(capture!.defender!.upgradeSnapshot?.powerUpLevels).toEqual(
        expect.arrayContaining([{ id: 'bomb', level: 2 }]),
      );
      // Armour/systems come from the levels too, so the stored rating is the
      // upgraded one rather than the hull-only baseline.
      expect(capture!.defender!.defenceRating).toBeGreaterThan(0);
    },
    30_000,
  );

  // ── The sortie result handoff ────────────────────────────────
  /**
   * The deployment→map **sortie result** handoff (TEST-FIRST,
   * AH-0MWMGPPIR009DOKR, parent AH-0MWMFGXD6005WTMN).
   *
   * **TEST-FIRST.** `PlayScene` must hand the finished deployment's record to
   * `HEX_MAP_SCENE_KEY` in its launch data as `sortieResult`: the target hex id
   * plus the capture cycle's own reward fields on a win, or the loss path's
   * forfeited salvage on a loss. The assertions are authored under Vitest's
   * `it.fails` (the repo's red-before/green-after convention — see
   * `src/core/levelScaling.test.ts`) so this suite stays green on pre-change
   * HEAD; the handoff item flips them back to `it`, and a leftover `it.fails`
   * then fails loudly. The map's seam is read structurally because it lands in
   * a later child.
   */
  interface SalvageAmountsLike {
    minerals: number;
    cores: number;
  }

  interface SortieRecordLike {
    hexId: string | null;
    won: boolean;
    score: number;
    winBonusMinerals: number;
    capture: {
      bankedDelta: SalvageAmountsLike;
      grant: unknown;
      specialReward: unknown;
      contractBonus: SalvageAmountsLike | null;
      cachePayout: SalvageAmountsLike | null;
      ringSecured: boolean;
      ringAdvanced: boolean;
    } | null;
    forfeited: SalvageAmountsLike | null;
  }

  /** Reads the landed map's carried sortie result, or `null` pre-change. */
  function sortieResultOf(map: HexMapScene): SortieRecordLike | null {
    const seam = map as unknown as {
      getSortieResult?(): SortieRecordLike | null;
    };
    return typeof seam.getSortieResult === 'function'
      ? seam.getSortieResult()
      : null;
  }

  it(
    'AC — a winning deployment hands the capture record to the hex map',
    async () => {
      // The same ring-end setup as the capture test above: `hex-1` is the ring's
      // final unheld hex, so the victory runs the whole capture cycle.
      const payload = fieldedPayload();
      payload.ring.hexes.unshift({
        id: 'hex-0',
        q: 1,
        r: -1,
        held: true,
        aggression: 3,
        defender: { hullId: 'hull-2', defenceRating: 60, bankedMinerals: 0 },
        bossDefeated: true,
        grantedWeapon: null,
      });
      const deployment = buildHangarDeployment(payload, { seed: 24680 });
      saveHangarWarPayload(payload);
      const scene = await bootPlay({ hangarWar: deployment });
      winLiveDeployment(scene);
      const capture = scene.getLastCapture();
      expect(capture).not.toBeNull();

      await advanceGame(scene.game, VICTORY_TRANSITION_HOLD_MS + 500);
      const map = scene.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as HexMapScene | null;
      expect(map, 'the deployment must land on the hex map').not.toBeNull();

      const result = sortieResultOf(map!);
      expect(result, 'the landing carries the sortie result').not.toBeNull();
      expect(result!.hexId).toBe(deployment.hexId);
      expect(result!.won).toBe(true);
      expect(result!.score).toBe(scene.getGameState().score);
      expect(result!.winBonusMinerals).toBe(scene.getWinBonusBanked());
      expect(result!.forfeited).toBeNull();

      // The capture cycle's **own** record, not a hand-copied subset.
      expect(result!.capture).not.toBeNull();
      expect(result!.capture!.bankedDelta).toEqual(capture!.bankedDelta);
      expect(result!.capture!.grant).toEqual(capture!.grant);
      expect(result!.capture!.specialReward).toEqual(capture!.specialReward);
      expect(result!.capture!.contractBonus).toEqual(capture!.contractBonus);
      expect(result!.capture!.cachePayout).toEqual(capture!.cachePayout);
      expect(result!.capture!.ringSecured).toBe(capture!.ringSecured);
      expect(result!.capture!.ringAdvanced).toBe(capture!.ringAdvanced);
    },
    30_000,
  );

  it(
    'AC — a losing deployment hands the forfeited salvage to the hex map',
    async () => {
      const scene = await bootPlay({ hangarWar: DEPLOYMENT });
      // Salvage earned since the last bank is forfeited by the loss.
      scene.getGameState().minerals = 7;
      (scene as unknown as { _finishRun(won: boolean): void })._finishRun(false);
      await advanceGame(scene.game, 200);

      const map = scene.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as HexMapScene | null;
      expect(map, 'the loss must land on the hex map').not.toBeNull();

      const forfeited = scene.getForfeitedSalvage();
      expect(forfeited.minerals).toBeGreaterThan(0);

      const result = sortieResultOf(map!);
      expect(result, 'the landing carries the sortie result').not.toBeNull();
      expect(result).toEqual({
        hexId: DEPLOYMENT.hexId,
        won: false,
        score: scene.getGameState().score,
        winBonusMinerals: 0,
        // A loss resolves no capture: the forfeit is the loss path's record.
        capture: null,
        forfeited,
      });
    },
  );

  /**
   * The post-defeat payload the loss tick sees: the flown ship is spent, so
   * the tick runs against the minimum-strength starter fleet.
   */
  function postDefeatPayload(
    payload: HangarWarPayload,
    deployment: HangarWarDeployment,
  ): HangarWarPayload {
    return resolveDeploymentDefeat(payload, {
      salvage: {
        runId: 'test-run',
        checkpointId: 'test-checkpoint',
        minerals: 0,
        cores: 0,
      },
      ship: {
        hullId: deployment.hullId,
        startingWeapons: deployment.startingWeapons,
        modifiers: deployment.modifiers,
      },
    }).payload;
  }

  /**
   * The shipped loss tick for a given attacked hex, run against the exact
   * post-defeat payload the scene will tick. The options mirror
   * `PlayScene._resolveBetweenSortieTick(won = false)` so the expected record
   * is the game's own result, not a hand-copied expectation.
   */
  function lossTick(
    payload: HangarWarPayload,
    deployment: HangarWarDeployment,
    hexId: string,
  ): ReturnType<typeof runFrontierTick> {
    const postDefeat = postDefeatPayload(payload, deployment);
    return runFrontierTick(postDefeat, {
      clock: frontierClockFor(postDefeat),
      playerAttackingHexId: hexId,
      failedAttackHexId: hexId,
      deploymentWon: false,
    });
  }

  /**
   * A ring hex the post-defeat tick's failed-attack cap actually lowers: the
   * redistribution must leave it above `attack-time aggression − 1`, or the
   * cap is a no-op and nothing is published.
   */
  function weakenableHexId(
    payload: HangarWarPayload,
    deployment: HangarWarDeployment,
  ): string | null {
    const postDefeat = postDefeatPayload(payload, deployment);
    for (const hex of postDefeat.ring.hexes) {
      if (lossTick(payload, deployment, hex.id).record.weakenedHex !== undefined)
        return hex.id;
    }
    return null;
  }

  it(
    'AC — a losing deployment weakens its target hex in the persisted war',
    async () => {
      const payload = aggressionScenario(1);
      // Probe the deployment's ship so the post-defeat payload is exact, then
      // pick a hex the cap can lower.
      const probe = buildHangarDeployment(payload, {
        hexId: payload.ring.hexes[0].id,
        seed: 24680,
      });
      const targetHexId = weakenableHexId(payload, probe);
      expect(
        targetHexId,
        'the fixture must carry a hex the cap can lower',
      ).not.toBeNull();
      const deployment = buildHangarDeployment(payload, {
        hexId: targetHexId!,
        seed: 24680,
      });
      saveHangarWarPayload(payload);
      const scene = await bootPlay({ hangarWar: deployment });

      (scene as unknown as { _finishRun(won: boolean): void })._finishRun(
        false,
      );
      await advanceGame(scene.game, 200);

      const map = scene.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as HexMapScene | null;
      expect(map, 'the loss must land on the hex map').not.toBeNull();

      // The tick names the weakened hex and the map announces it.
      const record = map!.getRecord();
      expect(record).not.toBeNull();
      expect(
        record!.weakenedHex,
        'the loss tick must publish the weakening',
      ).toBeDefined();
      expect(record!.weakenedHex!.hexId).toBe(targetHexId);
      expect(record!.weakenedHex!.aggression).toBeLessThan(
        record!.weakenedHex!.attackTimeAggression,
      );
      const weakenedHex = payload.ring.hexes.find(
        (hex) => hex.id === targetHexId,
      )!;
      expect(map!.getWeakenedLine()).toBe(
        `HEX WEAKENED: (${weakenedHex.q}, ${weakenedHex.r}) AGG ${record!.weakenedHex!.attackTimeAggression} → ${record!.weakenedHex!.aggression}`,
      );

      // The loss is a trade-off, not a one-way weakening: the point the cap
      // removed is moved onto the enemy hex that most borders the player's
      // holdings (AH-0MXCHFD8W008IS7A). This pins that the shipped
      // `resolveDeploymentDefeat` path supplies `failedAttackHexId`, so the
      // transfer fires from the real game path and not only from the gym.
      const expectedReinforced = lossTick(payload, deployment, targetHexId!)
        .record.reinforcedHex;
      expect(
        record!.reinforcedHex,
        'the loss tick must publish the reinforcement',
      ).toBeDefined();
      expect(record!.reinforcedHex).toEqual(expectedReinforced);
      expect(record!.reinforcedHex!.hexId).not.toBe(targetHexId);
      expect(record!.reinforcedHex!.to).toBe(record!.reinforcedHex!.from + 1);
      const receiverHex = payload.ring.hexes.find(
        (hex) => hex.id === record!.reinforcedHex!.hexId,
      )!;
      expect(map!.getReinforcedLine()).toBe(
        `HEX REINFORCED: (${receiverHex.q}, ${receiverHex.r}) AGG ${record!.reinforcedHex!.from} → ${record!.reinforcedHex!.to}`,
      );

      // The persisted war carries the weakened hex the map shows.
      const stored = loadHangarWarPayload();
      expect(stored).not.toBeNull();
      const storedHex = stored!.ring.hexes.find(
        (hex) => hex.id === targetHexId,
      )!;
      expect(storedHex.aggression).toBe(record!.weakenedHex!.aggression);

      // …and the receiver really gained the point the tick published.
      const storedReceiver = stored!.ring.hexes.find(
        (hex) => hex.id === record!.reinforcedHex!.hexId,
      );
      expect(storedReceiver, 'the receiver is a ring hex').toBeDefined();
      expect(storedReceiver!.held, 'the receiver is unheld').toBe(false);
      expect(storedReceiver!.aggression).toBe(record!.reinforcedHex!.to);
    },
    30_000,
  );

  it(
    'AC — a winning deployment does not weaken any hex',
    async () => {
      const payload = fieldedPayload();
      // The same ring-end setup the winning-capture test uses, so the win
      // actually runs the capture cycle and its between-sortie tick.
      payload.ring.hexes.unshift({
        id: 'hex-0',
        q: 1,
        r: -1,
        held: true,
        aggression: 3,
        defender: { hullId: 'hull-2', defenceRating: 60, bankedMinerals: 0 },
        bossDefeated: true,
        grantedWeapon: null,
      });
      const deployment = buildHangarDeployment(payload, { seed: 24680 });
      saveHangarWarPayload(payload);
      const scene = await bootPlay({ hangarWar: deployment });

      winLiveDeployment(scene);
      await advanceGame(scene.game, VICTORY_TRANSITION_HOLD_MS + 500);

      const map = scene.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as HexMapScene | null;
      expect(map, 'the win must land on the hex map').not.toBeNull();

      // The win path passes nothing, so the shared tick publishes no weakening.
      const record = map!.getRecord();
      expect(record).not.toBeNull();
      expect(record!.weakenedHex).toBeUndefined();
      expect(map!.getWeakenedLine()).toBeNull();
    },
    30_000,
  );

  it(
    'AC — the arcade run leaves the war payload byte-identical',
    async () => {
      const payload = fieldedPayload();
      saveHangarWarPayload(payload);
      const scene = await bootPlay({ hangarWar: null });

      expect(scene.isHangarWarRun()).toBe(false);
      (scene as unknown as { _finishRun(won: boolean): void })._finishRun(
        false,
      );
      await advanceGame(scene.game, 200);

      // The arcade run resolves no frontier tick, so no hex's aggression moves.
      expect(loadHangarWarPayload()).toEqual(payload);
    },
    30_000,
  );

  it(
    'AC — quitting a deployment leaves every hex’s aggression byte-identical',
    async () => {
      const payload = fieldedPayload();
      saveHangarWarPayload(payload);
      const scene = await bootPlay({ hangarWar: DEPLOYMENT });

      // Quit-to-menu stops the run without `_finishRun`, so no between-sortie
      // tick runs and no hex is weakened: only a settled loss qualifies.
      scene.scene.launch('PauseScene', { origin: 'PlayScene' });
      await advanceGame(scene.game, 200);
      const pause = scene.game.scene.getScene('PauseScene') as PauseScene;
      pause.quitToMenu();
      await advanceGame(scene.game, 200);

      expect(scene.game.scene.isActive('PlayScene')).toBe(false);
      expect(loadHangarWarPayload()).toEqual(payload);
    },
    30_000,
  );

  // ── The pre-emptive counter-push tick inputs ────────────────────
  /**
   * The pre-emptive counter-push's integration half
   * (AH-0MWR34LQH007M5HR, parent AH-0MWL7P5T50030229).
   *
   * **TEST-FIRST.** A winning deployment at a queued attack's natural origin
   * must **defuse** that attack: the scene hands the pure tick the two existing
   * inputs (the deployment's `hexId` and the sortie outcome) and the tick
   * cancels the queue. A losing deployment hands the same hex id with a losing
   * outcome, so the attack resolves exactly as today — the shipped fair-origin
   * rule re-originates it away from the hex the player attacked. The scene owns
   * no part of the rule: no origin derivation, no defence arithmetic.
   *
   * The new-contract assertions landed red-first under Vitest's `it.fails` (the
   * repo's red-before/green-after convention) and are now plain `it` guards,
   * flipped by the threading child (AH-0MWR34TO90042KLR) once the scene forwards
   * the outcome; a regression that drops `deploymentWon` now fails loudly. The
   * unchanged-behaviour checks are plain `it` guards: they must pass before
   * *and* after, so they can never be red.
   *
   * ## Pinned contract
   *
   * - `FrontierTickOptions.deploymentWon?: boolean` (default `false`), handed
   *   `true` by the mini-boss victory tick and `false` by the run-end handoff.
   * - `FrontierTickRecord.defusals?: readonly { hexId, originId, force }[]`
   *   (absent when empty, the `weakenedHex` precedent) carries each cancellation
   *   for the map's report to announce.
   * - A win reuses `pendingBetweenSortieTick`, so exactly one tick runs per
   *   sortie (`payload.frontierTick` advances by one).
   */
  interface DefusalRecordLike {
    readonly hexId: string;
    readonly originId: string;
    readonly force: number;
  }

  /** The record's defusal entries through the pinned optional field. */
  function defusalsOf(record: unknown): readonly DefusalRecordLike[] {
    return (
      record as { defusals?: readonly DefusalRecordLike[] }
    ).defusals ?? [];
  }

  interface CounterPushScenario {
    readonly payload: HangarWarPayload;
    readonly deployment: HangarWarDeployment;
    readonly targetId: string;
    readonly originId: string;
    readonly alternateId: string;
    readonly force: number;
  }

  /** The tick options this item pins (the shipped options plus one). */
  type DeploymentAwareOptions = FrontierTickOptions & {
    readonly deploymentWon?: boolean;
  };

  /**
   * Runs the shipped tick through a seam that accepts the pinned outcome
   * option, so the literal is type-checked against this item's contract rather
   * than the shipped options type.
   */
  function runDeploymentTick(
    payload: HangarWarPayload,
    options: DeploymentAwareOptions,
  ): ReturnType<typeof runFrontierTick> {
    return runFrontierTick(payload, options);
  }

  /**
   * A ring-1 payload with a queued attack on a held `target` whose natural
   * origin (the highest-aggression unheld neighbour, read from the **stored**
   * payload) is `origin` — the hex this sortie deploys at. A second unheld
   * neighbour gives a loss a resolvable origin once the shipped fair-origin
   * rule excludes `origin`.
   */
  function counterPushScenario(): CounterPushScenario {
    const payload = fieldedPayload();
    const hexes: HexState[] = RING_1_HEX_FIXTURES.map((fixture) => ({
      id: fixture.id,
      q: fixture.q,
      r: fixture.r,
      held: false,
      aggression: 0,
      defender: null,
      bossDefeated: false,
      grantedWeapon: null,
    }));
    const target = hexes[0];
    const neighbours = hexes.filter(
      (hex) => hex.id !== target.id && areNeighbours(target, hex),
    );
    const origin = neighbours[0];
    const alternate = neighbours[1];
    expect(
      alternate,
      'the fixture ring must give the target two unheld neighbours',
    ).toBeDefined();
    target.held = true;
    target.bossDefeated = true;
    target.defender = { hullId: 'hull-1', defenceRating: 0, bankedMinerals: 0 };
    // The natural origin is the stored highest-aggression unheld neighbour.
    origin.aggression = 2;
    alternate.aggression = 0;
    const force = 400;
    payload.ring = { ringIndex: 1, hexes };
    payload.pendingAttacks = [{ hexId: target.id, force }];
    // Pin the clock to a tick whose seeded 70 % frontier draw does **not** open a
    // new attack (tick 4 draws 71). Otherwise the shipped draw would launch a
    // border attack on the same target and mask the defusal under test — the
    // pure-tick defusal suite disables the draw with `DEFUSAL_TUNING`, but the
    // scene always runs the shipped tuning, so the scenario chooses a quiet
    // tick instead.
    payload.frontierTick = 4;
    return {
      payload,
      deployment: buildHangarDeployment(payload, {
        hexId: origin.id,
        seed: 24680,
      }),
      targetId: target.id,
      originId: origin.id,
      alternateId: alternate.id,
      force,
    };
  }

  it(
    'AC — a winning deployment defuses the queued attack at its origin',
    async () => {
      const { payload, deployment, targetId, originId, force } =
        counterPushScenario();
      saveHangarWarPayload(payload);
      const before = loadHangarWarPayload()!;
      const scene = await bootPlay({ hangarWar: deployment });

      winLiveDeployment(scene);
      await advanceGame(scene.game, VICTORY_TRANSITION_HOLD_MS + 500);

      const map = scene.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as HexMapScene | null;
      expect(map, 'the win must land on the hex map').not.toBeNull();
      const record = map!.getRecord();
      expect(record).not.toBeNull();

      // The winning tick cancelled the queued attack and recorded it — the
      // deployment hex **is** the natural origin, and the outcome won.
      expect(record!.attacks).toEqual([]);
      expect(defusalsOf(record)).toEqual([
        { hexId: targetId, originId, force },
      ]);

      // The queue is consumed — the defused attack is never re-queued — and
      // the target keeps its defender untouched. The same tick may telegraph a
      // fresh wave (the frontier opens a new front on every passing tick), so
      // the pure tick's payload is the reference for what remains queued.
      const stored = loadHangarWarPayload();
      expect(stored).not.toBeNull();
      const expectedResult = runDeploymentTick(before, {
        clock: frontierClockFor(before),
        playerAttackingHexId: originId,
        deploymentWon: true,
      });
      expect(stored!.pendingAttacks).toEqual(
        expectedResult.payload.pendingAttacks,
      );
      const target = stored!.ring.hexes.find((hex) => hex.id === targetId)!;
      expect(target.held).toBe(true);
      expect(target.defender).not.toBeNull();

      // The map's record is **exactly** the pure tick's own output for the two
      // inputs the scene supplies — the deployment's hex id and a won outcome.
      // Nothing else is forwarded and no part of the rule is decided here.
      const expected = expectedResult.record;
      expect(record).toEqual(expected);
      expect(defusalsOf(expected)).toHaveLength(1);

      // Exactly one tick ran: the victory's `pendingBetweenSortieTick` is
      // reused by the run-end handoff, never re-resolved.
      expect(stored!.frontierTick ?? 0).toBe((before.frontierTick ?? 0) + 1);
    },
    30_000,
  );

  it(
    'AC — a losing deployment resolves the queued attack from the next origin',
    async () => {
      const { payload, deployment, targetId, originId, alternateId } =
        counterPushScenario();
      saveHangarWarPayload(payload);
      const scene = await bootPlay({ hangarWar: deployment });

      // The run-end handoff is the losing tick path (existing suites drive it
      // through this same private seam).
      (scene as unknown as { _finishRun(won: boolean): void })._finishRun(
        false,
      );
      await advanceGame(scene.game, 200);

      const map = scene.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as HexMapScene | null;
      expect(map, 'the loss must land on the hex map').not.toBeNull();
      const record = map!.getRecord();
      expect(record).not.toBeNull();

      // Nothing is defused on a loss …
      expect(defusalsOf(record)).toEqual([]);
      // … and the queued attack resolves from the shipped fair-origin answer:
      // the deployment's hex is excluded, so the alternate neighbour launches
      // it. That exclusion is the proof the tick received the deployment's
      // hex id with a **losing** outcome.
      expect(record!.attacks).toHaveLength(1);
      const attack = record!.attacks[0];
      expect(attack.hexId).toBe(targetId);
      expect(attack.source).toBe('pending');
      expect(attack.attackerOriginId).toBe(alternateId);
      expect(attack.attackerOriginId).not.toBe(originId);

      // The stored war carries the resolved attack exactly as today.
      const stored = loadHangarWarPayload();
      expect(stored).not.toBeNull();
      expect(stored!.pendingAttacks).toEqual([]);
      expect(
        stored!.ring.hexes.find((hex) => hex.id === targetId)!.held,
      ).toBe(false);
    },
    30_000,
  );

  it(
    'AC — a landing renders the resolved red PAST arrow alongside the newly queued green INCOMING arrow',
    async () => {
      const { payload, deployment, targetId, alternateId } =
        counterPushScenario();
      const landingHexId = deployment.hexId;
      // A second held hex that survives the loss, so the tick's fresh
      // telegraph opens a wave against it (a green INCOMING arrow) while the
      // resolved attack on the fallen target draws the red PAST arrow.
      const survivor = payload.ring.hexes.find(
        (hex) =>
          hex.id !== targetId &&
          hex.id !== alternateId &&
          hex.id !== payload.ring.hexes[0].id &&
          hex.held === false &&
          hex.aggression === 0,
      );
      expect(survivor, 'the fixture ring must give a second held hex').toBeDefined();
      survivor!.held = true;
      survivor!.bossDefeated = true;
      survivor!.defender = {
        hullId: 'hull-1',
        defenceRating: 0,
        bankedMinerals: 0,
      };
      // Rebuild the deployment from the modified payload, so the run carries
      // the survivor exactly as the map's handoff to the hangar would.
      const landingDeployment = buildHangarDeployment(payload, {
        hexId: landingHexId,
        seed: 24680,
      });
      saveHangarWarPayload(payload);
      const scene = await bootPlay({ hangarWar: landingDeployment });

      (scene as unknown as { _finishRun(won: boolean): void })._finishRun(
        false,
      );
      await advanceGame(scene.game, 200);

      const map = scene.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as HexMapScene | null;
      expect(map, 'the loss must land on the hex map').not.toBeNull();
      const record = map!.getRecord();
      expect(record).not.toBeNull();
      expect(record!.attacks).toHaveLength(1);

      // The model publishes the resolved arrow from the record.
      const model = map!.getModel();
      expect(model.arrows.map((arrow) => [arrow.hexId, arrow.attackerOriginId])).toEqual([
        [targetId, alternateId],
      ]);
      const drawn = map!.getArrows();
      expect(
        drawn.some(
          (arrow) =>
            arrow.kind === 'resolved' &&
            arrow.hexId === targetId &&
            arrow.discriminator === 'PAST',
        ),
        'the landing must draw the resolved red PAST arrow',
      ).toBe(true);
      expect(
        drawn.some((arrow) => arrow.kind === 'incoming'),
        'the landing must also draw the newly queued green INCOMING arrow',
      ).toBe(true);
      // The LAST SORTIE section lists the resolved attack from the same report
      // model the arrows come from.
      const target = payload.ring.hexes.find((hex) => hex.id === targetId)!;
      const alternate = payload.ring.hexes.find(
        (hex) => hex.id === alternateId,
      )!;
      const resultLines = map!.getAttackResultLines();
      expect(resultLines).toHaveLength(1);
      expect(resultLines[0]).toMatch(
        new RegExp(
          `^\\(${target.q}, ${target.r}\\) FELL ← \\(${alternate.q}, ${alternate.r}\\) force 400 margin -\\d+$`,
        ),
      );
    },
    30_000,
  );

  it(
    'AC — a WINNING landing away from the queued origin resolves the attack and draws the red PAST arrow',
    async () => {
      const { payload, targetId, originId, alternateId } = counterPushScenario();
      // Hold a second hex that survives, so the fresh telegraph still queues.
      const survivor = payload.ring.hexes.find(
        (hex) =>
          hex.id !== targetId &&
          hex.id !== alternateId &&
          hex.id !== payload.ring.hexes[0].id &&
          hex.held === false &&
          hex.aggression === 0,
      );
      expect(survivor).toBeDefined();
      survivor!.held = true;
      survivor!.bossDefeated = true;
      survivor!.defender = {
        hullId: 'hull-1',
        defenceRating: 0,
        bankedMinerals: 0,
      };
      // Deploy at a hex that is NOT the queued attack's natural origin, so the
      // tick resolves it instead of defusing it.
      const deployment = buildHangarDeployment(payload, {
        hexId: alternateId,
        seed: 24680,
      });
      saveHangarWarPayload(payload);
      const scene = await bootPlay({ hangarWar: deployment });

      winLiveDeployment(scene);
      await advanceGame(scene.game, VICTORY_TRANSITION_HOLD_MS + 500);

      const map = scene.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as HexMapScene | null;
      expect(map, 'the win must land on the hex map').not.toBeNull();
      const record = map!.getRecord();
      expect(record).not.toBeNull();
      expect(record!.attacks).toHaveLength(1);
      expect(record!.attacks[0].hexId).toBe(targetId);
      expect(record!.attacks[0].attackerOriginId).toBe(originId);

      const model = map!.getModel();
      expect(
        model.arrows.map((arrow) => [arrow.hexId, arrow.attackerOriginId]),
      ).toEqual([[targetId, originId]]);
      expect(
        map!.getArrows().some(
          (arrow) => arrow.kind === 'resolved' && arrow.hexId === targetId,
        ),
        'the winning landing must draw the resolved red PAST arrow',
      ).toBe(true);
      // …and the resolved attack is listed in LAST SORTIE from the report model.
      const resultLines = map!.getAttackResultLines();
      expect(resultLines).toHaveLength(1);
      expect(resultLines[0]).toContain('force 400');
    },
    30_000,
  );
});
