/**
 * GymHexWar tests (AH-0MVUXC94N008MV63).
 *
 * `GymHexWar` is the verification harness's ring-war parity surface: it boots a
 * real scene, renders an **injected** hangar-war ring payload read-only, and
 * exposes the `take hex → leave bot → tick → holds or falls` control surface
 * that later phase-B items (ring model B2, resolver B3, map B4) exercise
 * without a browser boot. This suite pins:
 *
 * - the scene boots and renders the documented ring payload summary;
 * - the payload is injected through launch data and is never mutated by
 *   rendering (the scene holds a detached copy);
 * - with nothing injected it renders the deterministic sample built from the
 *   ring fixtures, and a capture `setup` seed drives that sample;
 * - the control surface takes a hex, leaves a bot and runs deterministic
 *   frontier ticks that hold or fall by the harness rule;
 * - the index discovers it as "HexWar".
 *
 * ## Hangar Map UX renderer contract (AH-0MWEWYT79001D3A1)
 *
 * **TEST-FIRST.** The gym renders the game's map through the one shared
 * renderer, so it inherits the Hangar Map UX contract (parent
 * AH-0MWDBI33V003QQ3U): only `displayed` hexes are drawn (a hidden hex gets no
 * tile), and tile text uses the CVD-safe pair (blue-dominant held /
 * orange-dominant unheld) plus the non-colour ownership marker. New assertions
 * are authored under Vitest's `it.fails` (the repo's red-before/green-after
 * convention — see `src/core/levelScaling.test.ts`) so this suite stays green
 * on pre-change HEAD; the renderer item (AH-0MWEWYUAS002P7P9) flips them back
 * to `it`, and a leftover `it.fails` then fails loudly.
 */

import { afterAll, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import {
  advanceGame,
  createReusableBoot,
  stepGameUntil,
  type BootedGame,
} from '../../test/gameHarness';
import { discoverGymScenes } from '../../utils/gymDiscovery';
import type {
  DefenderUpgradeSnapshot,
  HangarWarPayload,
  HexState,
} from '../../core/hangarWar/types';
import {
  RING_1_HEX_FIXTURES,
  RING_2_HEX_FIXTURES,
  RING_FIXTURE_SEED,
  VARIETY_RING_DEFINITIONS,
  createSampleHexWarPayload,
} from '../../core/hangarWar/__fixtures__/ringFixtures';
import {
  loadHangarWarPayload,
  saveHangarWarPayload,
} from '../../core/hangarWar/hangarWarStore';
import { createInMemoryHangarWarStorage } from '../../core/hangarWar/storage';
import { GENERATED_RING_DEFINITIONS } from '../../core/hangarWar/__fixtures__/generatedRings';
import {
  DEFAULT_FRONTIER_TUNING,
  attackingNeighbour,
  frontierClockFor,
  resolveHangarAssault,
  runFrontierTick,
  weakenedAggression,
  type HangarAssaultResolution,
} from '../../core/hangarWar/hexDefence';
import { resolveHexCapture, resolveRingAssault } from '../../core/hangarWar/captureCycle';
import {
  areNeighbours,
  findRingDefinition,
  ringDefinitionsFor,
} from '../../core/hangarWar/hexRing';
import {
  defenderUpgradeBreakdown,
  deriveDefenderRating,
} from '../../core/hangarWar/hangarEconomy';
import {
  bankedSalvageFromHangar,
  runSalvageFromRun,
} from '../../core/hangarWar/salvageBanking';
import { decideMapAction } from '../../ai/hangarWarTraversal';
import { DEFENCE_REPORT_TITLE } from '../../core/hangarWar/defenceReport';
import {
  CONTROLS_HEADING,
  HELD_TILE_MARKER,
  HEX_MAP_HANGAR_ROW_KEY,
  HIGHLIGHT_HEX_HEADING,
  UNHELD_TILE_MARKER,
  WAR_STATUS_HEADING,
  type HexMapModel,
  type HexPendingAttackIntel,
} from '../../core/hangarWar/hexIntel';
import {
  HANGAR_SIZE,
  HEX_MAP_SECTION_RECTS,
  HEX_SIZE,
  axialToPixel,
  drawnHexSize,
  hexCorners,
} from '../hangarWar/hexMap';
import {
  GymHexWar,
  GYM_HEX_WAR_DEFAULT_SEED,
  GYM_HEX_WAR_HINT,
  GYM_HEX_WAR_SCENE_KEY,
  GYM_HEX_WAR_TITLE,
  type GymTickResult,
} from './GymHexWar';
import { HEX_MAP_SCENE_KEY, HexMapScene } from '../HexMapScene';

/** Finds an on-screen text whose content starts with `prefix`. */
function findTextStartingWith(
  scene: Phaser.Scene,
  prefix: string,
): Phaser.GameObjects.Text {
  const found = scene.children.list.find(
    (child): child is Phaser.GameObjects.Text =>
      child instanceof Phaser.GameObjects.Text && child.text.startsWith(prefix),
  );
  expect(found, `no text starting with "${prefix}"`).toBeDefined();
  return found!;
}

/** A single-hex payload, so a tick's attacks target exactly the hex under test. */
function oneHexPayload(hex: HexState): HangarWarPayload {
  return {
    version: 1,
    seed: 1234,
    hangar: {
      bankedMinerals: 0,
      bankedCores: 0,
      unlockedHulls: ['hull-1'],
      unlockedWeapons: ['spread'],
      ownedModifiers: [],
      activeHull: 'hull-1',
      activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
    },
    ring: { ringIndex: 1, hexes: [hex] },
    pendingAttacks: [],
    bestScore: 0,
  };
}

/** An unheld hex the control surface can take. */
const UNHELD_HEX: HexState = {
  id: 'target',
  q: 1,
  r: 0,
  held: false,
  aggression: 0,
  defender: null,
  bossDefeated: false,
  grantedWeapon: null,
};

const reuse = createReusableBoot();
afterAll(() => reuse.dispose());

/**
 * Integrated map view — attack arrows (AH-0MWEXI5460080WEI).
 *
 * The rolled-in report means the gym's map view renders the same shared
 * `renderHexMap` arrows as the game when it is given the same tick record
 * (AGENTS.md gym↔game parity; parent AH-0MWDC3L9I008INDP). The gym parity item
 * (AH-0MWEXJ21W003M7RR) removed the gym's separate `report` view, so the map
 * view is the only surface and every assertion below runs against it.
 *
 * ## Pinned contract
 *
 * The gym's map model (`getMapModel()`) carries the attack arrows derived from
 * the shipped tick record the integrated view is built from
 * (`runFrontierTick(this.payload, { clock: frontierClockFor(this.payload) })`):
 * one arrow per `record.attacks[]` entry, in the record's order, with the
 * record's attacker-origin coordinates — so the gym and the game draw the same
 * arrows from the same record, never a divergent copy. Every displayed hex is
 * focusable even in a handler-less render, so `focusMapRow(key)` (the
 * renderer's own `focusRow`) lets the gym read the same left-hand attack panel
 * the game shows for its focused hex.
 */

/**
 * The gym map model with the attack fields this test-first item pins. They now
 * live on the shipped `HexMapModel` (AH-0MWEXIAEQ004IT0R), so this is an alias.
 */
type AttackAwareMapModel = HexMapModel;

function sixHexPayload(
  hangarOverrides: Partial<HangarWarPayload['hangar']> = {},
): HangarWarPayload {
  const hexes: HexState[] = RING_1_HEX_FIXTURES.map((fixture) => ({
    id: fixture.id,
    q: fixture.q,
    r: fixture.r,
    held: false,
    aggression: fixture.baseAggression,
    defender: null,
    bossDefeated: false,
    grantedWeapon: null,
  }));
  const template = oneHexPayload(hexes[0]);
  return {
    ...template,
    seed: GYM_HEX_WAR_DEFAULT_SEED,
    ring: { ringIndex: 1, hexes },
    hangar: { ...template.hangar, ...hangarOverrides },
  };
}

/** Every ring-2 fixture as an unheld payload hex (nothing is revealed yet). */
function ringTwoPayload(): HangarWarPayload {
  const hexes: HexState[] = RING_2_HEX_FIXTURES.map((fixture) => ({
    id: fixture.id,
    q: fixture.q,
    r: fixture.r,
    held: false,
    aggression: fixture.baseAggression,
    defender: null,
    bossDefeated: false,
    grantedWeapon: null,
  }));
  const template = oneHexPayload(hexes[0]);
  return {
    ...template,
    seed: GYM_HEX_WAR_DEFAULT_SEED,
    ring: { ringIndex: 2, hexes },
  };
}

/**
 * A fully held ring-1 payload — the ring-end state the hangar assault fires
 * on. Every hex carries a defending bot of `defenceRating` and
 * `aggression`, so the shared `resolveRingAssault` gate sees a complete ring.
 */
function heldRingPayload(
  defenceRating: number,
  aggression: number,
): HangarWarPayload {
  const hexes: HexState[] = RING_1_HEX_FIXTURES.map((fixture) => ({
    id: fixture.id,
    q: fixture.q,
    r: fixture.r,
    held: true,
    aggression,
    defender: { hullId: 'hull-1', defenceRating, bankedMinerals: 0 },
    bossDefeated: true,
    grantedWeapon: fixture.grants,
  }));
  const template = oneHexPayload(hexes[0]);
  return { ...template, ring: { ringIndex: 1, hexes } };
}

/** The RGB channels of a rendered text colour (`#rrggbb`). */
function colourOf(text: Phaser.GameObjects.Text): {
  r: number;
  g: number;
  b: number;
} {
  const css = text.style.color;
  if (typeof css !== 'string') {
    throw new Error('tile text colour is not a CSS colour string');
  }
  const packed = Phaser.Display.Color.HexStringToColor(css).color;
  return {
    r: (packed >> 16) & 0xff,
    g: (packed >> 8) & 0xff,
    b: packed & 0xff,
  };
}

describe('GymHexWar', () => {
  let booted: BootedGame | null = null;

  /** Boots the scene and re-starts it with `data` (Phaser launch data). */
  async function bootHexWar(data?: object): Promise<GymHexWar> {
    booted = await reuse.boot([GymHexWar]);
    booted.game.scene.start(GYM_HEX_WAR_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar;
  }

  /** Ticks one at a time until the AI attacks `hexId`, returning that result. */
  async function tickUntilAttacked(
    scene: GymHexWar,
    hexId: string,
    maxTicks = 300,
  ): Promise<GymTickResult> {
    for (let i = 0; i < maxTicks; i += 1) {
      const [result] = scene.tick(1);
      if (result.attackedHexId === hexId) return result;
    }
    throw new Error(`the frontier never attacked ${hexId} in ${maxTicks} ticks`);
  }

  it('boots, shows its title and renders the ring payload summary', async () => {
    const scene = await bootHexWar();

    expect(scene.sys.isActive()).toBe(true);
    findTextStartingWith(scene, GYM_HEX_WAR_TITLE);
    findTextStartingWith(scene, GYM_HEX_WAR_HINT);

    const lines = scene.getSummaryLines();
    const held = scene
      .getPayload()
      .ring.hexes.filter((hex) => hex.held).length;
    expect(lines[0]).toContain('Ring 1');
    expect(lines[0]).toContain(
      `${held}/${RING_1_HEX_FIXTURES.length} hexes held`,
    );
    // One line per hex, each naming the hex id it describes.
    for (const hex of scene.getPayload().ring.hexes) {
      expect(lines.some((line) => line.includes(hex.id))).toBe(true);
    }
    // The fixture ring, not an empty placeholder, is what the gym renders.
    expect(scene.getFixtures()).toEqual([...RING_1_HEX_FIXTURES]);
  });

  it('renders the deterministic sample fixture when nothing is injected', async () => {
    const first = await bootHexWar();
    const firstPayload = JSON.parse(
      JSON.stringify(first.getPayload()),
    ) as HangarWarPayload;

    const second = await bootHexWar();
    expect(second.getPayload()).toEqual(firstPayload);
    expect(firstPayload.seed).toBe(GYM_HEX_WAR_DEFAULT_SEED);
    expect(firstPayload.ring.hexes).toHaveLength(RING_1_HEX_FIXTURES.length);
  });

  it('consumes a scripted-scene setup seed instead of dropping it', async () => {
    const configured = await bootHexWar({ seed: 4242 });
    expect(configured.getPayload().seed).toBe(4242);

    const firstPayload = configured.getPayload();
    const again = await bootHexWar({ seed: 4242 });
    expect(again.getPayload()).toEqual(firstPayload);
  });

  it('a payload injection wins over the setup seed', async () => {
    const injected = oneHexPayload({ ...UNHELD_HEX });
    const scene = await bootHexWar({ seed: 4242, payload: injected });
    expect(scene.getPayload()).toEqual(injected);
  });

  it('renders the injected payload read-only (detached, never mutated)', async () => {
    const injected = oneHexPayload({ ...UNHELD_HEX, held: true, bossDefeated: true });
    const scene = await bootHexWar({ payload: injected });
    await advanceGame(booted!.game, 200);

    expect(scene.getPayload()).toEqual(injected);
    expect(scene.getPayload()).not.toBe(injected);
    scene.getPayload().ring.hexes[0].aggression = 99;
    expect(injected.ring.hexes[0].aggression).toBe(UNHELD_HEX.aggression);
  });

  it('takes a hex and leaves a bot through the control surface', async () => {
    const scene = await bootHexWar({ payload: oneHexPayload({ ...UNHELD_HEX }) });

    scene.takeHex('target');
    expect(scene.getPayload().ring.hexes[0].held).toBe(true);

    scene.leaveBot('target', 'hull-2', 12);
    expect(scene.getPayload().ring.hexes[0].defender).toEqual({
      hullId: 'hull-2',
      defenceRating: 12,
      bankedMinerals: 0,
    });
  });

  it('does nothing when the control surface targets an unknown hex', async () => {
    const scene = await bootHexWar({ payload: oneHexPayload({ ...UNHELD_HEX }) });
    const before = scene.getPayload();

    scene.takeHex('no-such-hex');
    scene.leaveBot('no-such-hex', 'hull-2', 12);
    expect(scene.getPayload()).toEqual(before);
  });

  it('leaves a bot with its special skills and persists them (AH-0MVWZYJ740037EZ1)', async () => {
    const scene = await bootHexWar({ payload: oneHexPayload({ ...UNHELD_HEX }) });
    scene.takeHex('target');

    scene.leaveBot('target', 'hull-2', 14, [
      { id: 'bulwark-line-breaker', name: 'Line-breaker', bossType: 'the-dawnbreaker', bonus: 4 },
    ]);

    expect(scene.getPayload().ring.hexes[0].defender).toEqual({
      hullId: 'hull-2',
      defenceRating: 14,
      bankedMinerals: 0,
      skills: [
        { id: 'bulwark-line-breaker', name: 'Line-breaker', bossType: 'the-dawnbreaker', bonus: 4 },
      ],
    });
  });

  it('omits the skill field for a bot with no skills (additive data)', async () => {
    const scene = await bootHexWar({ payload: oneHexPayload({ ...UNHELD_HEX }) });
    scene.takeHex('target');

    scene.leaveBot('target', 'hull-1', 2);

    expect('skills' in scene.getPayload().ring.hexes[0].defender!).toBe(false);
  });

  it('shows a left bot’s skill in the shared map intel and summary lines', async () => {
    const scene = await bootHexWar({ payload: oneHexPayload({ ...UNHELD_HEX }) });
    scene.takeHex('target');
    scene.leaveBot('target', 'hull-2', 14, [
      { id: 'maw-warded', name: 'Maw-warded', bossType: 'maw-of-ashes', bonus: 5 },
    ]);

    const hex = scene.getMapModel()!.hexes.find((row) => row.id === 'target')!;
    expect(hex.skills).toEqual([
      { id: 'maw-warded', name: 'Maw-warded', bossType: 'maw-of-ashes', bonus: 5 },
    ]);
    expect(hex.label).toContain('SKILL: Maw-warded +5 vs maw-of-ashes');
    expect(
      scene.getSummaryLines().some((line) => line.includes('skill Maw-warded +5')),
    ).toBe(true);
  });

  it('shows an upgraded left bot’s breakdown in the shared map panel (C6 parity)', async () => {
    // Inject a held hex whose defender already carries the run's
    // permanent-upgrade snapshot (the same stored shape the capture cycle
    // writes — C7 owns the leave-bot control surface's snapshot input).
    const payload = oneHexPayload({
      ...UNHELD_HEX,
      held: true,
      bossDefeated: true,
      defender: {
        hullId: 'hull-1',
        defenceRating: 14,
        bankedMinerals: 0,
        upgradeSnapshot: {
          weaponLevels: [{ id: 'spread', level: 1 }],
          powerUpLevels: [{ id: 'shield', level: 1 }],
          consumablePools: [{ id: 'shield', charges: 1 }],
        },
      },
    });
    const scene = await bootHexWar({ payload });

    // The shared map model publishes the breakdown next to the bot line…
    const hex = scene.getMapModel()!.hexes.find((row) => row.id === 'target')!;
    expect(hex.upgradeBreakdown).toEqual({
      armour: 2,
      firepower: 1,
      systems: 0,
      ratingContribution: 8,
    });
    expect(hex.label).toContain('upgrade armour 2 · firepower 1 · systems 0 (+8)');
    // …and the shared renderer draws it into the detail panel (the gym and
    // the game render the same `hex.label` through `renderHexMap`).
    expect(scene.focusMapRow('hex:target')).toBe(true);
    expect(scene.getMapPanelText()).toContain('upgrade armour 2 · firepower 1 · systems 0 (+8)');
  });

  it('captures with a run snapshot: the gym defender deep-equals the game’s (AH-0MWHF7488009RTBS)', async () => {
    // The same stored shape the game's boss-victory path reads at the victory
    // moment (the permanent accessors' rows — see PlayScene).
    const snapshot: DefenderUpgradeSnapshot = {
      weaponLevels: [{ id: 'spread', level: 1 }],
      powerUpLevels: [{ id: 'shield', level: 1 }],
      consumablePools: [{ id: 'shield', charges: 1 }],
    };
    const salvage = runSalvageFromRun({
      runId: 'gym-parity',
      checkpointId: 'boss-victory',
      minerals: 40,
      cores: 1,
    });
    const payload = oneHexPayload({ ...UNHELD_HEX });
    const scene = await bootHexWar({ payload });

    // A gym capture through the scene's control surface…
    const gym = scene.captureHex('target', 'hull-1', salvage, snapshot);
    // …and a game capture through the same shared call PlayScene makes, with
    // the identical hull, salvage and snapshot.
    const game = resolveHexCapture(payload, {
      hexId: 'target',
      defenderHullId: 'hull-1',
      salvage,
      snapshot,
      definitions: [],
      banked: bankedSalvageFromHangar(payload.hangar),
    });

    expect(gym.ok).toBe(true);
    expect(game.ok).toBe(true);
    // Deep equality including the rating: the gym threads the snapshot into
    // the shipped capture cycle and owns no second conversion.
    expect(gym.defender).toEqual(game.defender);
    expect(scene.getPayload().ring.hexes[0].defender).toEqual(game.defender);

    // The stored bot carries the normalised snapshot, and the rating is the
    // hull rating plus the snapshot contribution — the one shared formula.
    const breakdown = defenderUpgradeBreakdown(snapshot)!;
    expect(breakdown).toEqual({
      armour: 2,
      firepower: 1,
      systems: 0,
      ratingContribution: 8,
    });
    expect(gym.defender!.upgradeSnapshot).toEqual(snapshot);
    expect(gym.defender!.defenceRating).toBe(
      deriveDefenderRating('hull-1') + breakdown.ratingContribution,
    );
  });

  it('shows the captured bot’s stored upgrade numbers in the summary and the shared map panel (AH-0MWHF7488009RTBS)', async () => {
    const scene = await bootHexWar({ payload: oneHexPayload({ ...UNHELD_HEX }) });
    const snapshot: DefenderUpgradeSnapshot = {
      weaponLevels: [{ id: 'spread', level: 1 }],
      powerUpLevels: [{ id: 'shield', level: 1 }],
      consumablePools: [{ id: 'shield', charges: 1 }],
    };

    scene.captureHex('target', 'hull-1', undefined, snapshot);

    // The harness summary reads the same reducer the shared map model
    // publishes, so the stored armour/firepower/systems, upgrade contribution
    // and total rating are the game's own numbers.
    const line = scene
      .getSummaryLines()
      .find((entry) => entry.includes('bot hull-1'));
    expect(line).toBeDefined();
    expect(line).toContain('upgrade armour 2 · firepower 1 · systems 0 (+8)');

    // …and the shared map panel shows the same breakdown for the held hex.
    const hex = scene.getMapModel()!.hexes.find((row) => row.id === 'target')!;
    expect(hex.upgradeBreakdown).toEqual({
      armour: 2,
      firepower: 1,
      systems: 0,
      ratingContribution: 8,
    });
    expect(scene.focusMapRow('hex:target')).toBe(true);
    expect(scene.getMapPanelText()).toContain(
      'upgrade armour 2 · firepower 1 · systems 0 (+8)',
    );
  });

  it('resolves a trained bot through the shipped resolver (the skill decides the hold)', async () => {
    // Two **authored** hexes, so the attacker type resolves from ring data: the
    // target `hex-r1-1` (1,0) is pressed from its only unheld neighbour
    // `hex-r1-6` (0,1) — the maw-of-ashes hex — so a bot trained against that
    // boss gets the bonus and an untrained one does not.
    const target = RING_1_HEX_FIXTURES.find((hex) => hex.id === 'hex-r1-1')!;
    const origin = RING_1_HEX_FIXTURES.find((hex) => hex.id === 'hex-r1-6')!;
    const originBoss =
      findRingDefinition(1234, 1, origin.id)?.boss ?? 'maw-of-ashes';
    const payload = (): HangarWarPayload => ({
      ...oneHexPayload({
        id: target.id,
        q: target.q,
        r: target.r,
        held: true,
        aggression: 0,
        defender: null,
        bossDefeated: true,
        grantedWeapon: null,
      }),
      ring: {
        ringIndex: 1,
        hexes: [
          {
            id: target.id,
            q: target.q,
            r: target.r,
            held: true,
            aggression: 0,
            defender: null,
            bossDefeated: true,
            grantedWeapon: null,
          },
          {
            id: origin.id,
            q: origin.q,
            r: origin.r,
            held: false,
            aggression: origin.baseAggression,
            defender: null,
            bossDefeated: false,
            grantedWeapon: null,
          },
        ],
      },
      // The frontier tick resolves its queued attacks: seed the queue so the
      // shipped record carries the attack whose skill check this test pins.
      pendingAttacks: [{ hexId: target.id, force: 10 }],
    });

    // Boot (and read) the untrained run first: the reusable boot hands back the
    // same scene instance per boot, so each run's report is captured at once.
    const plain = await bootHexWar({ payload: payload() });
    plain.leaveBot(target.id, 'hull-1', 0);
    const plainReport = plain.getDefenceReport();

    const trained = await bootHexWar({ payload: payload() });
    trained.leaveBot(target.id, 'hull-1', 0, [
      { id: 'maw-warded', name: 'Maw-warded', bossType: originBoss, bonus: 99 },
    ]);
    const trainedReport = trained.getDefenceReport();

    expect(plainReport.rows).toHaveLength(1);
    expect(trainedReport.rows).toHaveLength(1);
    const plainRow = plainReport.rows[0];
    const trainedRow = trainedReport.rows[0];

    // Same attack, same jitter, same stored rating — only the skill differs.
    expect(trainedRow.attackerType).toBe(originBoss);
    expect(trainedRow.attackStrength).toBe(plainRow.attackStrength);
    expect(trainedRow.defenderRating).toBe(0);
    expect(plainRow.skillBonusTotal).toBe(0);
    expect(plainRow.outcome).toBe('fell');
    expect(trainedRow.skillBonusTotal).toBe(99);
    expect(trainedRow.effectiveDefenderRating).toBe(99);
    expect(trainedRow.outcome).toBe('held');
    expect(trainedRow.label).toContain(
      `skill Maw-warded +99 vs ${originBoss}`,
    );

    // The report is the shipped tick's own record over the same payload.
    const direct = runFrontierTick(trained.getPayload(), {
      clock: frontierClockFor(trained.getPayload()),
    });
    expect(trainedRow.skillBonusTotal).toBe(
      direct.record.attacks[0].skillBonusTotal,
    );
    expect(trainedRow.effectiveDefenderRating).toBe(
      direct.record.attacks[0].effectiveDefenderRating,
    );
  });

  it('runs deterministic frontier ticks that raise aggression and advance the clock', async () => {
    const payload = oneHexPayload({ ...UNHELD_HEX });
    const first = await bootHexWar({ payload });
    first.takeHex('target');
    first.leaveBot('target', 'hull-1', 99);
    const firstResults = first.tick(5);
    const firstPayload = first.getPayload();
    const firstClock = first.getClock();

    const second = await bootHexWar({ payload });
    second.takeHex('target');
    second.leaveBot('target', 'hull-1', 99);
    const secondResults = second.tick(5);
    const secondPayload = second.getPayload();

    expect(secondResults).toEqual(firstResults);
    expect(secondPayload).toEqual(firstPayload);
    expect(firstClock.tick).toBe(5);
    expect(firstResults.map((result) => result.tick)).toEqual([0, 1, 2, 3, 4]);
    // Every tick raised aggression on the taken hex.
    expect(firstPayload.ring.hexes[0].aggression).toBeGreaterThanOrEqual(0);
  });

  it('holds the line when the staying bot beats the attack', async () => {
    const scene = await bootHexWar({ payload: oneHexPayload({ ...UNHELD_HEX }) });
    scene.takeHex('target');
    scene.leaveBot('target', 'hull-1', 99);

    const attacked = await tickUntilAttacked(scene, 'target');
    expect(attacked.fell).toBe(false);
    expect(scene.getPayload().ring.hexes[0].held).toBe(true);
  });

  it('falls when the staying bot is outmatched (take hex → leave bot → tick → falls)', async () => {
    const scene = await bootHexWar({ payload: oneHexPayload({ ...UNHELD_HEX }) });
    scene.takeHex('target');
    scene.leaveBot('target', 'hull-1', 0);

    const attacked = await tickUntilAttacked(scene, 'target');
    expect(attacked.fell).toBe(true);
    expect(scene.getPayload().ring.hexes[0].held).toBe(false);
    expect(scene.getPayload().ring.hexes[0].defender).toBeNull();
  });

  it('declares the attacked hex and bars it as an origin in the shipped record (AH-0MWH3A87Z005LLOX)', async () => {
    const base = sixHexPayload();
    const target = base.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!;
    target.held = true;
    target.bossDefeated = true;
    target.defender = { hullId: 'hull-1', defenceRating: 0, bankedMinerals: 0 };
    // The frontier tick resolves its queue: seed a queued attack so the shipped
    // record carries a resolved attack whose origin the declaration must bar.
    const origin = attackingNeighbour(target, base.ring.hexes);
    expect(origin).not.toBeNull();
    const originId = origin!.id;
    base.pendingAttacks = [{ hexId: target.id, force: 100 }];

    const scene = await bootHexWar({ payload: base });
    // Before the declaration the rendered shipped record names that origin …
    expect(
      scene
        .getTickRecord()!
        .attacks.some((attack) => attack.attackerOriginId === originId),
    ).toBe(true);
    expect(
      scene
        .getMapArrows()
        .some(
          (arrow) =>
            arrow.kind === 'resolved' &&
            arrow.attackerOriginId === originId,
        ),
    ).toBe(true);

    // … and declaring it as the attacked hex excludes it from the shipped
    // record and the resolved arrows the shared renderer draws — no gym-local
    // rule. (The green incoming arrow is a preview of the pending attack's
    // natural origin from the stored payload, which the transient declaration
    // does not rewrite.)
    scene.setPlayerAttackingHex(originId);
    expect(scene.getPlayerAttackingHex()).toBe(originId);
    const record = scene.getTickRecord()!;
    expect(record.attacks.length).toBeGreaterThan(0);
    expect(
      record.attacks.every((attack) => attack.attackerOriginId !== originId),
    ).toBe(true);
    expect(
      scene
        .getMapArrows()
        .filter((arrow) => arrow.kind === 'resolved')
        .every((arrow) => arrow.attackerOriginId !== originId),
    ).toBe(true);
  });

  it('bars the attacked hex as an origin on the tick() control surface (AH-0MWH3A87Z005LLOX)', async () => {
    // Two adjacent hexes: the held target and the only hex an attack could be
    // launched from. Declaring that origin bars the attack entirely.
    const target: HexState = {
      id: 'target',
      q: 1,
      r: 0,
      held: true,
      aggression: 0,
      defender: { hullId: 'hull-1', defenceRating: 0, bankedMinerals: 0 },
      bossDefeated: true,
      grantedWeapon: null,
    };
    const origin: HexState = {
      id: 'origin',
      q: 0,
      r: 1,
      held: false,
      aggression: 0,
      defender: null,
      bossDefeated: false,
      grantedWeapon: null,
    };
    const payload = oneHexPayload(target);
    payload.ring.hexes = [target, origin];

    const excluded = await bootHexWar({ payload });
    excluded.setPlayerAttackingHex('origin');
    const results = excluded.tick(30);
    expect(results.every((result) => result.attackedHexId === null)).toBe(true);
    expect(
      excluded.getPayload().ring.hexes.find((hex) => hex.id === 'target')!
        .held,
    ).toBe(true);

    // Without the declaration the same harness tick does attack the target, so
    // the exclusion — not an inert scenario — is what stops it.
    const control = await bootHexWar({ payload });
    const attacked = await tickUntilAttacked(control, 'target');
    expect(attacked.attackedHexId).toBe('target');
  });

  it('accepts the failed-attack hex as launch data and through the control surface (AH-0MX2J41Z6007R2HR)', async () => {
    const fromLaunch = await bootHexWar({ failedAttackHexId: 'hex-r1-1' });
    expect(fromLaunch.getFailedAttackHex()).toBe('hex-r1-1');

    fromLaunch.setFailedAttackHex('hex-r1-2');
    expect(fromLaunch.getFailedAttackHex()).toBe('hex-r1-2');

    // `null` and an empty id clear the declaration, exactly like the
    // player-attacking seam.
    fromLaunch.setFailedAttackHex(null);
    expect(fromLaunch.getFailedAttackHex()).toBeNull();
    fromLaunch.setFailedAttackHex('');
    expect(fromLaunch.getFailedAttackHex()).toBeNull();
  });

  it('renders the shipped HEX WEAKENED line for the declared failed attack (AH-0MX2J41Z6007R2HR)', async () => {
    // One held hex at aggression 1: the conserving clock leaves it at 1, so the
    // shipped cap costs exactly one point and publishes the line.
    const payload = oneHexPayload({
      ...UNHELD_HEX,
      held: true,
      bossDefeated: true,
      aggression: 1,
      defender: { hullId: 'hull-1', defenceRating: 99, bankedMinerals: 0 },
    });
    const scene = await bootHexWar({ payload });
    scene.setFailedAttackHex('target');

    // The rendered record is the shipped tick's own record for the declaration.
    const direct = runFrontierTick(scene.getPayload(), {
      clock: frontierClockFor(scene.getPayload()),
      failedAttackHexId: 'target',
    });
    expect(direct.record.weakenedHex).toEqual({
      hexId: 'target',
      attackTimeAggression: 1,
      aggression: 0,
    });
    expect(scene.getTickRecord()).toEqual(direct.record);
    expect(scene.getMapModel()!.weakenedLine).toBe(
      'HEX WEAKENED: (1, 0) AGG 1 → 0',
    );
    expect(scene.getDefenceReport().weakenedLine).toBe(
      'HEX WEAKENED: (1, 0) AGG 1 → 0',
    );
    // … and the shared renderer draws the copied line in LAST SORTIE.
    expect(
      scene.children.list.some(
        (child) =>
          child instanceof Phaser.GameObjects.Text &&
          child.text === 'HEX WEAKENED: (1, 0) AGG 1 → 0',
      ),
    ).toBe(true);

    // Clearing the declaration removes the line (previous behaviour).
    scene.setFailedAttackHex(null);
    expect(scene.getMapModel()!.weakenedLine).toBeNull();
  });

  it('renders the shipped HEX REINFORCED line and reports the reinforced hex (AH-0MXCHFD8W008IS7A)', async () => {
    // A budget-matched two-hex ring: the attacked hex loses one point and the
    // unheld neighbour gains it, so the reinforcement line is the shipped one.
    const target: HexState = {
      ...UNHELD_HEX,
      id: 'hex-r1-1',
      q: 1,
      r: 0,
      aggression: 1,
    };
    const neighbour: HexState = {
      ...UNHELD_HEX,
      id: 'hex-r1-2',
      q: 1,
      r: -1,
      aggression: 0,
    };
    const payload = oneHexPayload(target);
    payload.ring.hexes = [target, neighbour];
    const scene = await bootHexWar({ payload });
    scene.setFailedAttackHex('hex-r1-1');

    // The rendered record is the shipped tick's own record for the declaration.
    const direct = runFrontierTick(scene.getPayload(), {
      clock: frontierClockFor(scene.getPayload()),
      failedAttackHexId: 'hex-r1-1',
    });
    const reinforced = direct.record.reinforcedHex;
    expect(reinforced).toBeDefined();
    expect(scene.getTickRecord()).toEqual(direct.record);

    const receiver = scene
      .getPayload()
      .ring.hexes.find((hex) => hex.id === reinforced!.hexId)!;
    const line = `HEX REINFORCED: (${receiver.q}, ${receiver.r}) AGG ${reinforced!.from} → ${reinforced!.to}`;
    expect(scene.getReinforcedLine()).toBe(line);
    expect(scene.getMapModel()!.reinforcedLine).toBe(line);
    expect(scene.getDefenceReport().reinforcedLine).toBe(line);
    // … and the shared renderer draws the copied line in LAST SORTIE.
    expect(
      scene.children.list.some(
        (child) =>
          child instanceof Phaser.GameObjects.Text && child.text === line,
      ),
    ).toBe(true);

    // Clearing the declaration removes the line (previous behaviour).
    scene.setFailedAttackHex(null);
    expect(scene.getMapModel()!.reinforcedLine).toBeNull();
  });

  it('selects the same receiver and draws the same HEX REINFORCED line through runFrontierTick and the tick() double (AH-0MXCK2VGY008EQIF)', async () => {
    // A zero-budget, rise-0 ring: this four-hex synthetic ring does not match
    // ring 1's six authored definitions, so `authoredRingBaseMass` falls back to
    // the current total (`0`), and the minimum-strength starter hangar adds no
    // gain — the shipped tick's redistribution is the identity. Seed 7 draws
    // `aggressionRise = 0` at tick 0, so the harness's own rise shares that
    // baseline and the two records are directly comparable.
    const hexes: HexState[] = [
      { ...UNHELD_HEX, id: 'a' },
      { ...UNHELD_HEX, id: 'b' },
      { ...UNHELD_HEX, id: 'c' },
      { ...UNHELD_HEX, id: 'd' },
    ];
    const payload = { ...oneHexPayload(hexes[0]), seed: 7 };
    payload.ring.hexes = hexes;

    // The shipped tick the gym renders names the receiver and the line …
    const rendered = await bootHexWar({ payload });
    rendered.setFailedAttackHex('a');
    const shipped = runFrontierTick(rendered.getPayload(), {
      clock: frontierClockFor(rendered.getPayload()),
      failedAttackHexId: 'a',
    });
    expect(shipped.record.reinforcedHex).toEqual({
      hexId: 'b',
      from: 0,
      to: 1,
    });
    expect(rendered.getReinforcedLine()).toBe(
      'HEX REINFORCED: (1, 0) AGG 0 → 1',
    );

    // … and the tick() harness double publishes the same receiver record, so
    // the gym owns no divergent copy of the selection or announcement rule.
    const declared = await bootHexWar({ payload });
    declared.setFailedAttackHex('a');
    const [result] = declared.tick(1);
    expect(result.reinforcedHex).toEqual(shipped.record.reinforcedHex);
    expect(result.reinforcedHex!.hexId).toBe(
      shipped.record.reinforcedHex!.hexId,
    );
  });

  it('attacks the same strategic target through runFrontierTick and the tick() double (AH-0MXCHFD8W008IS7A)', async () => {
    // Three held hexes: hex-r1-1 and hex-r1-2 border each other (1 held border
    // each); hex-r1-4 is isolated (0 held borders) and therefore the strategic
    // target even though its defender is the strongest. Among the bordered
    // pair, hex-r1-2 is the weaker garrison (rating 1 vs 9).
    const payload = sixHexPayload();
    const holdHex = (id: string, defenceRating: number): void => {
      const hex = payload.ring.hexes.find((candidate) => candidate.id === id)!;
      hex.held = true;
      hex.bossDefeated = true;
      hex.defender = {
        hullId: 'hull-1',
        defenceRating,
        bankedMinerals: 0,
      };
    };
    holdHex('hex-r1-1', 9);
    holdHex('hex-r1-2', 1);
    holdHex('hex-r1-4', 99);

    // The shipped tick the gym renders queues the top-ranked target first …
    const shipped = runFrontierTick(payload, {
      clock: frontierClockFor(payload),
      tuning: {
        ...DEFAULT_FRONTIER_TUNING,
        attackChancePercent: 100,
        aggressionRiseMin: 0,
        aggressionRiseMax: 0,
      },
    });
    expect(shipped.payload.pendingAttacks[0]?.hexId).toBe('hex-r1-4');

    // … and the tick() harness double attacks that same ranked target, so the
    // gym owns no divergent copy of the strategic target-selection rule.
    const scene = await bootHexWar({ payload });
    const results = scene.tick(50);
    const attackedIds = results
      .map((result) => result.attackedHexId)
      .filter((id): id is string => id !== null);
    expect(attackedIds.length).toBeGreaterThan(0);
    expect(attackedIds.every((id) => id === 'hex-r1-4')).toBe(true);
  });

  it('caps the declared hex on the tick() double through the shipped rule (AH-0MX2J41Z6007R2HR)', async () => {
    const payload = oneHexPayload({
      ...UNHELD_HEX,
      held: true,
      bossDefeated: true,
      aggression: 5,
      defender: { hullId: 'hull-1', defenceRating: 99, bankedMinerals: 0 },
    });

    // Without the declaration the double keeps today's behaviour: the rise
    // raises the hex and nothing is weakened.
    const scene = await bootHexWar({ payload });
    const [unweakened] = scene.tick(1);
    expect(scene.getPayload().ring.hexes[0].aggression).toBeGreaterThanOrEqual(5);
    expect(unweakened.weakenedHex).toBeUndefined();

    // Declare the failed attack on a clean payload: the double applies the
    // shipped `weakenedAggression` helper — the same cap the game's
    // `runFrontierTick` applies — so the harness and the game cannot drift.
    const declared = await bootHexWar({ payload });
    declared.setFailedAttackHex('target');
    const [result] = declared.tick(1);

    expect(declared.getPayload().ring.hexes[0].aggression).toBe(
      weakenedAggression(5),
    );
    expect(result.weakenedHex).toEqual({
      hexId: 'target',
      attackTimeAggression: 5,
      aggression: weakenedAggression(5),
    });
  });

  it('renders the shipped hex-map intel through the shared map renderer', async () => {
    const scene = await bootHexWar();
    const model = scene.getMapModel();

    expect(model).not.toBeNull();
    expect(model!.hexes.map((hex) => hex.id)).toEqual(
      RING_1_HEX_FIXTURES.map((entry) => entry.id),
    );
    // Every tile carries the aggression badge + ownership marker with the
    // coordinates on a separate line below; the full intel block lives on the
    // detail panel (AC1/AC2).
    for (const intel of model!.hexes) {
      const row = scene.getMapRows().find((entry) => entry.key === `hex:${intel.id}`);
      expect(row, `no map tile for ${intel.id}`).toBeDefined();
      expect(row!.label).toBe(intel.tileLabel);
      // The badge + coordinates lead; authored variety tags may follow.
      expect(row!.label.split('\n').slice(0, 2)).toEqual([
        `AGG ${intel.aggression} ${
          intel.held ? HELD_TILE_MARKER : UNHELD_TILE_MARKER
        }`,
        `(${intel.q},${intel.r})`,
      ]);
    }
    // The gym's render is read-only by construction.
    expect(scene.getMapRows().every((row) => !row.actionable)).toBe(true);

    // The read-only render defaults the detail panel to the model's default
    // hex and shows its full known-ahead intel.
    expect(scene.getMapPanelKey()).toBe(model!.defaultFocusKey);
    const panel = scene.getMapPanelText();
    const defaultHex = model!.hexes.find(
      (hex) => hex.key === model!.defaultFocusKey,
    )!;
    expect(panel).toContain(defaultHex.id);
    expect(panel).toContain(defaultHex.boss!);
    expect(panel).toContain(`WEAKNESSES: ${defaultHex.weaknesses.join(',')}`);
    expect(panel).toContain(`GRANT: ${defaultHex.grants}`);
    expect(panel).toContain(`AGGRESSION: ${defaultHex.aggression}`);
    expect(
      scene.children.list.some(
        (child) =>
          child instanceof Phaser.GameObjects.Text &&
          child.text.includes(defaultHex.boss!) &&
          child.text.includes(`GRANT: ${defaultHex.grants}`),
      ),
    ).toBe(true);

    // The control surface re-renders the same shared model.
    scene.takeHex('hex-r1-2');
    expect(
      scene.getMapModel()!.hexes.find((hex) => hex.id === 'hex-r1-2')!.held,
    ).toBe(true);
    expect(scene.getMapPanelKey()).not.toBeNull();
  });

  it('defaults the read-only detail panel to the model\u2019s default hex', async () => {
    const scene = await bootHexWar();
    const model = scene.getMapModel()!;

    // Read-only by construction: nothing is focusable, yet the panel still
    // shows detail for the model's default/first hex (AC3).
    expect(scene.getMapRows().every((row) => !row.actionable)).toBe(true);
    expect(scene.getMapPanelKey()).not.toBeNull();
    const hex = model.hexes.find(
      (candidate) => candidate.key === scene.getMapPanelKey(),
    );
    expect(hex).toBeDefined();
    expect(scene.getMapPanelText()).toContain(hex!.id);
    expect(scene.getMapPanelText()).toContain(`AGGRESSION: ${hex!.aggression}`);
  });

  // ── Hangar Map UX renderer contract (AH-0MWEWYT79001D3A1) ──────────

  it(
    'renders only the revealed hexes (a hidden hex gets no tile)',
    async () => {
      const scene = await bootHexWar({ payload: ringTwoPayload() });
      const model = scene.getMapModel()!;

      // The full ring-2 fixture ring is fed to the model…
      expect(model.hexes).toHaveLength(RING_2_HEX_FIXTURES.length);
      // …but with nothing held no ring-2 hex is adjacent to the hangar, so the
      // gym draws the hangar row alone — same reveal rule as the game.
      expect(model.hexes.every((hex) => !hex.displayed)).toBe(true);
      expect(scene.getMapRows().map((row) => row.key)).toEqual([
        HEX_MAP_HANGAR_ROW_KEY,
      ]);
    },
  );

  it(
    'renders the shared CVD-safe ownership encoding (blue held / orange unheld)',
    async () => {
      const payload = sixHexPayload();
      const heldId = RING_1_HEX_FIXTURES[1].id;
      const held = payload.ring.hexes.find((hex) => hex.id === heldId)!;
      held.held = true;
      held.defender = { hullId: 'hull-1', defenceRating: 7, bankedMinerals: 0 };
      const scene = await bootHexWar({ payload });
      const rows = scene.getMapRows();
      const heldRow = rows.find((row) => row.key === `hex:${heldId}`)!;
      const unheldRow = rows.find(
        (row) => row.key === `hex:${RING_1_HEX_FIXTURES[2].id}`,
      )!;

      // The non-colour discriminator distinguishes ownership on its own.
      expect(heldRow.label).toContain(HELD_TILE_MARKER);
      expect(heldRow.label).not.toContain(UNHELD_TILE_MARKER);
      expect(unheldRow.label).toContain(UNHELD_TILE_MARKER);

      // The CVD-safe pair: held text is blue-dominant, unheld orange-dominant.
      const heldColour = colourOf(heldRow.text);
      const unheldColour = colourOf(unheldRow.text);
      expect(heldColour.b).toBeGreaterThan(heldColour.r);
      expect(heldColour.b).toBeGreaterThan(heldColour.g);
      expect(unheldColour.r).toBeGreaterThan(unheldColour.b);
      expect(unheldColour.r).toBeGreaterThanOrEqual(unheldColour.g);
      expect(heldRow.text.style.color).not.toBe(unheldRow.text.style.color);

      // The gym is still read-only by construction.
      expect(rows.every((row) => !row.actionable)).toBe(true);
    },
  );

  it('renders the rolled-in report on its integrated map view', async () => {
    // A held hex with an unheld neighbour: a real attack is possible, so the
    // integrated view exercises the shipped resolver rather than only the quiet
    // path.
    const ring = RING_1_HEX_FIXTURES;
    const held = ring[0];
    const neighbour = ring[1];
    const payload: HangarWarPayload = {
      ...oneHexPayload({
        ...UNHELD_HEX,
        id: held.id,
        q: held.q,
        r: held.r,
        held: true,
        aggression: 0,
        defender: { hullId: 'hull-1', defenceRating: 1, bankedMinerals: 0 },
      }),
      ring: {
        ringIndex: 1,
        hexes: [
          {
            ...UNHELD_HEX,
            id: held.id,
            q: held.q,
            r: held.r,
            held: true,
            aggression: 0,
            defender: { hullId: 'hull-1', defenceRating: 1, bankedMinerals: 0 },
          },
          {
            ...UNHELD_HEX,
            id: neighbour.id,
            q: neighbour.q,
            r: neighbour.r,
            held: false,
            aggression: 3,
          },
        ],
      },
      // The frontier tick resolves its queue: seed a queued attack so the
      // shipped record (and so the rolled-in report) carries a resolved attack.
      pendingAttacks: [{ hexId: held.id, force: 100 }],
    };
    const scene = await bootHexWar({ payload });

    // The report model the game derives is what the gym's map view is built
    // from - there is no separate report screen to switch to.
    const tick = runFrontierTick(payload, { clock: frontierClockFor(payload) });
    const model = scene.getDefenceReport();
    expect(model.rows.map((row) => row.hexId)).toEqual(
      tick.record.attacks.map((attack) => attack.hexId),
    );
    for (const row of model.rows) {
      const resolved = tick.record.attacks.find(
        (attack) => attack.hexId === row.hexId,
      )!;
      expect(row.attackingForce).toBe(resolved.attackingForce);
      expect(row.aggression).toBe(resolved.aggression);
      expect(row.defenderRating).toBe(resolved.defenderRating);
      expect(row.attackStrength).toBe(resolved.attackStrength);
      expect(row.margin).toBe(resolved.margin);
      expect(row.outcome).toBe(resolved.outcome);
    }
    expect(model.noBattleLine).toContain('no battle was simulated');

    // The rolled-in report renders on the map itself, not as its own screen.
    expect(
      scene.children.list.some(
        (child) =>
          child instanceof Phaser.GameObjects.Text &&
          child.text.includes(DEFENCE_REPORT_TITLE),
      ),
    ).toBe(false);
    // Read-only by construction: the gym has no handlers, so nothing activates.
    expect(scene.getMapRows().every((row) => !row.actionable)).toBe(true);

    // The record the gym's map view carries is the shipped tick's own record.
    expect(scene.getTickRecord()).toEqual(tick.record);
    // One drawn resolved arrow per recorded attack, from the attacker-origin
    // tile to the attacked tile (both positioned by the map's own axial
    // layout). The seeded queued attack also draws its green incoming preview,
    // so the resolved kind is selected.
    const arrows = scene
      .getMapArrows()
      .filter((arrow) => arrow.kind === 'resolved');
    expect(
      arrows.map((arrow) => [arrow.hexId, arrow.attackerOriginId]),
    ).toEqual(
      tick.record.attacks.map((attack) => [
        attack.hexId,
        attack.attackerOriginId,
      ]),
    );
    const rows = scene.getMapRows();
    const modelHexes = scene.getMapModel()!.hexes;
    const tilePixels = (hexId: string): { readonly x: number; readonly y: number } => {
      // The tile's label is a vertically centred fitted block
      // (AH-0MY1JEXUE00392DT), so the head text is offset from the tile
      // centre; the arrows join the model's own axial tile centres.
      const hex = modelHexes.find((entry) => entry.id === hexId);
      expect(hex, `no model hex for ${hexId}`).toBeDefined();
      return axialToPixel(hex!.q, hex!.r);
    };
    for (const arrow of arrows) {
      expect(rows.some((row) => row.key === `hex:${arrow.hexId}`)).toBe(true);
      expect(arrow.to).toEqual(tilePixels(arrow.hexId));
      expect(rows.some((row) => row.key === `hex:${arrow.attackerOriginId}`)).toBe(true);
      expect(arrow.from).toEqual(tilePixels(arrow.attackerOriginId));
    }

    // The left-hand attack panel shows the report model's own row for the
    // attacked hex and for its attacker origin (either endpoint resolves it).
    const [attack] = tick.record.attacks;
    const detail = scene.getMapModel()!.attackDetails.get(attack.hexId)!;
    expect(scene.focusMapRow(`hex:${attack.hexId}`)).toBe(true);
    expect(scene.isLeftPanelVisible()).toBe(true);
    expect(scene.getLeftPanelText()).toBe(detail.label);
    expect(scene.focusMapRow(`hex:${attack.attackerOriginId}`)).toBe(true);
    expect(scene.isLeftPanelVisible()).toBe(true);
    expect(scene.getLeftPanelText()).toBe(detail.label);
    // An unknown key is refused, so a mis-targeted inspection cannot blank the
    // panels.
    expect(scene.focusMapRow('hex:no-such-hex')).toBe(false);
    expect(scene.getLeftPanelText()).toBe(detail.label);
  });

  it('shows no arrows and no attack panel when the shipped tick attacks nothing', async () => {
    const scene = await bootHexWar({ payload: oneHexPayload({ ...UNHELD_HEX }) });

    expect(scene.getDefenceReport().rows).toEqual([]);
    expect(scene.getMapArrows()).toEqual([]);
    // The gym can inspect any rendered hex, but a record with no attacks has
    // no arrow endpoint, so the renderer's own rolled-in report rule hides the
    // panel (no gym-local copy).
    expect(scene.focusMapRow('hex:target')).toBe(true);
    expect(scene.isLeftPanelVisible()).toBe(false);
    expect(scene.getLeftPanelText()).toBe('');
  });

  it('refreshes the integrated view from the shipped tick after a harness tick', async () => {
    const ring = RING_1_HEX_FIXTURES;
    const payload: HangarWarPayload = {
      ...oneHexPayload({
        ...UNHELD_HEX,
        id: ring[0].id,
        q: ring[0].q,
        r: ring[0].r,
        held: true,
        aggression: 0,
        defender: { hullId: 'hull-1', defenceRating: 1, bankedMinerals: 0 },
      }),
      ring: {
        ringIndex: 1,
        hexes: ring.slice(0, 3).map((fixture, index) => ({
          ...UNHELD_HEX,
          id: fixture.id,
          q: fixture.q,
          r: fixture.r,
          held: index === 0,
          aggression: fixture.baseAggression,
          defender:
            index === 0
              ? { hullId: 'hull-1', defenceRating: 1, bankedMinerals: 0 }
              : null,
        })),
      },
    };
    const scene = await bootHexWar({ payload });
    scene.tick(2);

    // The map re-renders from the shipped resolver over the payload the harness
    // left behind, so a watcher sees the arrows and panel for the record the
    // game would now carry.
    const current = scene.getPayload();
    const direct = runFrontierTick(current, {
      clock: frontierClockFor(current),
    });
    expect(scene.getTickRecord()).toEqual(direct.record);
    expect(scene.getMapModel()!.arrows.map((arrow) => arrow.hexId)).toEqual(
      direct.record.attacks.map((attack) => attack.hexId),
    );
  });

  it('renders the tick record\'s attack arrows on its integrated map view', async () => {
    // The same held-hex / unheld-neighbour payload the rolled-in report test
    // uses: the shipped tick resolves at least one attack, so the arrows are
    // real.
    const ring = RING_1_HEX_FIXTURES;
    const held = ring[0];
    const neighbour = ring[1];
    const payload: HangarWarPayload = {
      ...oneHexPayload({
        ...UNHELD_HEX,
        id: held.id,
        q: held.q,
        r: held.r,
        held: true,
        aggression: 0,
        defender: { hullId: 'hull-1', defenceRating: 1, bankedMinerals: 0 },
      }),
      ring: {
        ringIndex: 1,
        hexes: [
          {
            ...UNHELD_HEX,
            id: held.id,
            q: held.q,
            r: held.r,
            held: true,
            aggression: 0,
            defender: { hullId: 'hull-1', defenceRating: 1, bankedMinerals: 0 },
          },
          {
            ...UNHELD_HEX,
            id: neighbour.id,
            q: neighbour.q,
            r: neighbour.r,
            held: false,
            aggression: 3,
          },
        ],
      },
      // The frontier tick resolves its queue: seed a queued attack so the
      // shipped record (and so the drawn arrows) carries a resolved attack.
      pendingAttacks: [{ hexId: held.id, force: 100 }],
    };

    const scene = await bootHexWar({ payload });
    const report = scene.getDefenceReport();
    const model = scene.getMapModel() as AttackAwareMapModel | null;

    // The shipped tick resolved attacks…
    expect(report.rows.length).toBeGreaterThan(0);
    // …and the integrated map view draws exactly those arrows from it.
    expect(
      model?.arrows?.map((arrow) => [
        arrow.hexId,
        arrow.attackerOriginId,
        arrow.attackerOrigin,
      ]),
    ).toEqual(
      report.rows.map((row) => [
        row.hexId,
        row.attackerOriginId,
        row.retake.origin,
      ]),
    );
    // The same report rows drive the LAST SORTIE resolved-attack lines: the
    // gym renders the game's own `resultLine`s, never a gym-local summary
    // (AH-0MXNVH216005CG5W).
    expect(model?.attackResultLines).toEqual(
      report.rows.map((row) => row.resultLine),
    );
    expect(model?.attackResultLines.length).toBeGreaterThan(0);
    const firstLine = model!.attackResultLines[0];
    const rendered = findTextStartingWith(scene, firstLine.slice(0, 10));
    expect(rendered.text).toBe(firstLine);
  });

  it('is discovered by the gym index as "HexWar"', () => {
    const entries = discoverGymScenes({
      '/src/scenes/gym/GymHexWar.ts': { GymHexWar },
    });
    expect(entries.map((entry) => entry.key)).toEqual([GYM_HEX_WAR_SCENE_KEY]);
    expect(entries.map((entry) => entry.label)).toEqual(['HexWar']);
  });

  it('reports the same strength, budget, ceiling and deltas as a direct resolver call', async () => {
    const payload = sixHexPayload();
    const scene = await bootHexWar({ payload });

    const model = scene.getDefenceReport();
    const tick = runFrontierTick(payload, { clock: frontierClockFor(payload) });

    expect(model.playerStrength).toBe(tick.record.playerStrength);
    expect(model.aggressionBudget).toBe(tick.record.aggressionBudget);
    expect(model.beatableCeiling).toBe(tick.record.beatableCeiling);
    expect(model.deltas).toEqual(tick.record.deltas);
    expect(model.rose).toBe(tick.record.rose);
    expect(model.fell).toBe(tick.record.fell);
  });

  it('reports a strictly higher budget and ring total for an upgraded fleet', async () => {
    const starter = sixHexPayload();
    const starterScene = await bootHexWar({ payload: starter });
    const starterModel = starterScene.getDefenceReport();

    const upgraded = sixHexPayload({
      unlockedHulls: ['hull-1', 'hull-2'],
      activeHull: 'hull-2',
    });
    const upgradedScene = await bootHexWar({ payload: upgraded });
    const upgradedModel = upgradedScene.getDefenceReport();

    expect(upgradedModel.playerStrength).toBeGreaterThan(
      starterModel.playerStrength,
    );
    expect(upgradedModel.aggressionBudget).toBeGreaterThan(
      starterModel.aggressionBudget,
    );

    // The budget the gym reports is the ring total the shipped tick produced.
    const upgradedTick = runFrontierTick(upgraded, {
      clock: frontierClockFor(upgraded),
    });
    const total = upgradedTick.payload.ring.hexes.reduce(
      (sum, hex) => sum + hex.aggression,
      0,
    );
    expect(total).toBe(upgradedModel.aggressionBudget);
  });

  // ── The ring-end hangar assault (AH-0MWEZZDJC009FEU7) ─────────────

  it('resolves the ring-end hangar assault through the shipped capture-cycle gate', async () => {
    // A fully held ring whose defenders outclass the frontier's massed force.
    const payload = heldRingPayload(40, 1);
    const scene = await bootHexWar({ payload });

    // An ordinary ring landing carries no assault banner.
    expect(scene.getAssault()).toBeNull();
    expect(scene.isAssaultVisible()).toBe(false);
    expect(scene.getAssaultText()).toBe('');

    const resolved = scene.resolveAssault();

    // The gym's record is the shared gate's record — no gym-local arithmetic.
    expect(resolved).toEqual(resolveRingAssault(scene.getPayload()));
    expect(scene.getAssault()).toEqual(resolveRingAssault(scene.getPayload()));
    // A strongly defended ring repels the massed frontier.
    expect(resolved.outcome).toBe('repelled');

    // The banner is the renderer's own assault section, from the record.
    expect(scene.isAssaultVisible()).toBe(true);
    expect(scene.getAssaultText()).toContain('RING WON');
    expect(scene.getAssaultText()).toContain(
      `defender sum ${resolved.defenderSum}`,
    );
    expect(scene.getMapModel()!.assaultLine).toBe(scene.getAssaultText());
    expect(scene.getMapModel()!.ringWon).toBe(true);
    expect(scene.getMapModel()!.campaignReset).toBe(false);

    // The report model carries the same assault section (the shared pair).
    const report = scene.getDefenceReport();
    expect(report.assault).not.toBeNull();
    expect(report.assault!.outcome).toBe('repelled');
    expect(report.assault!.defenderSum).toBe(resolved.defenderSum);
    expect(report.assault!.attackStrength).toBe(resolved.attackStrength);
    expect(report.assault!.margin).toBe(resolved.margin);
    expect(report.ringWon).toBe(true);
    expect(report.campaignReset).toBe(false);
  });

  it('announces the hangar-falls campaign reset when the massed assault beats the ring', async () => {
    // Undefended, hot ring: the frontier's massed force breaks the hangar.
    const payload = heldRingPayload(0, 20);
    const scene = await bootHexWar({ payload });

    const resolved = scene.resolveAssault();
    expect(resolved.outcome).toBe('fell');
    expect(resolved.margin).toBeLessThan(0);

    expect(scene.isAssaultVisible()).toBe(true);
    expect(scene.getAssaultText()).toContain('HANGAR FALLS');
    expect(scene.getAssaultText()).toContain('FULL CAMPAIGN RESET');
    expect(scene.getAssaultText()).not.toContain('RING WON');
    expect(scene.getMapModel()!.campaignReset).toBe(true);
    expect(scene.getMapModel()!.ringWon).toBe(false);
    expect(scene.getDefenceReport().campaignReset).toBe(true);
  });

  it('renders an injected assault the game launch data carries', async () => {
    // Mirror `HexMapScene`'s transient launch data: a resolved record injected
    // by the caller (a capture or a test) renders verbatim, never re-derived.
    const payload = heldRingPayload(40, 1);
    const assault: HangarAssaultResolution = resolveHangarAssault(
      { defenderSum: 12, attackerBase: 5, aggression: 0, seed: 1 },
      { ...DEFAULT_FRONTIER_TUNING, jitterPercent: 0 },
    );
    const scene = await bootHexWar({ payload, assault });

    expect(scene.getAssault()).toEqual(assault);
    // A detached copy: the caller's record is never mutated.
    expect(scene.getAssault()).not.toBe(assault);
    expect(scene.isAssaultVisible()).toBe(true);
    expect(scene.getAssaultText()).toContain('RING WON');
    expect(scene.getMapModel()!.assaultLine).toBe(scene.getAssaultText());
  });

  it('adds no action to the read-only map and never stalls the capture traversal', async () => {
    const payload = heldRingPayload(0, 20);
    const scene = await bootHexWar({ payload });
    scene.resolveAssault();

    // The banner is part of the handler-less map: every row stays
    // non-actionable, so nothing new can block a traversal.
    expect(scene.getMapRows().every((row) => !row.actionable)).toBe(true);
    // The shared pure map decision still yields a total next step (the same
    // rule the game's attract traversal runs), so the banner cannot stall it.
    const action = decideMapAction(scene.getPayload());
    expect(['deploy', 'openHangar']).toContain(action.kind);
  });

});

/**
 * The special mission in the gym (`AH-0MWF0CSSI007P414`, post-MVP Hangar War
 * AH-0MVWZYIWX0008C55 AC5).
 *
 * Gym↔game parity means the special mission cannot be exercised by a gym-local
 * copy: the gym renders the shipped map model (so the reward is visible in the
 * detail panel *before* the player commits) and resolves the capture through
 * the shipped capture cycle (so the reward lands in the hangar's owned sets
 * exactly as it does in the game). The rotation is the shared seeded resolver,
 * so a gym run replays the sequence the game would for the same save.
 */
describe('GymHexWar — the special mission (AH-0MWF0CSSI007P414)', () => {
  let booted: BootedGame | null = null;

  async function bootHexWar(data?: object): Promise<GymHexWar> {
    booted = await reuse.boot([GymHexWar]);
    booted.game.scene.start(GYM_HEX_WAR_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar;
  }

  /** The ring-2 fixture payload at a fixed seed (the special mission lives here). */
  function specialRingTwoPayload(seed = GYM_HEX_WAR_DEFAULT_SEED): HangarWarPayload {
    return { ...ringTwoPayload(), seed };
  }

  it('publishes the authored ring-2 special mission and its reward', async () => {
    const scene = await bootHexWar({ payload: specialRingTwoPayload() });

    const model = scene.getMapModel()!;
    expect(model.specialOffer?.hexId).toBe('hex-r2-3');
    expect(scene.getSpecialOffer()?.reward.hull.name).toBe('Juggernaut Hull');
    expect(scene.getSpecialOffer()?.reward.bonusStartingLives).toBeGreaterThan(0);
    // The reward is known ahead: the hex is not held and nothing was captured.
    expect(scene.getPayload().hangar.unlockedHulls).not.toContain('hull-3');
  });

  it('shows ring 1\'s reward in the detail panel before any capture', async () => {
    // Ring 1 authors its own special mission (`hex-r1-5`), so the shipped
    // payload needs no harness override: focusing the hex shows the game's own
    // known-ahead reward block.
    const scene = await bootHexWar({ payload: sixHexPayload() });
    const specialHexId = 'hex-r1-5';

    expect(scene.getSpecialOffer()?.hexId).toBe(specialHexId);
    expect(scene.getSpecialOffer()?.reward.hull.name).toBe('Vanguard Hull');
    expect(scene.getSpecialOffer()?.reward.bonusStartingLives).toBe(1);
    // Focusing the special hex shows its full offer in the shipped panel.
    expect(scene.focusMapRow(`hex:${specialHexId}`)).toBe(true);
    const panel = scene.getMapPanelText();
    expect(panel).toContain('SPECIAL MISSION');
    expect(panel).toContain('Vanguard Hull');
    expect(panel).toContain('+1 LIVES');
    expect(panel).toContain('DEF 3');
    expect(panel).toContain('OFFERED THIS SORTIE');
    // Nothing was captured: the reward is published, not owned.
    expect(scene.getPayload().hangar.unlockedHulls).not.toContain('hull-4');
  });

  it('grants the ring-1 reward hull when the special mission is secured', async () => {
    const scene = await bootHexWar({ payload: sixHexPayload() });

    const result = scene.captureHex('hex-r1-5', 'hull-1');

    expect(result.ok).toBe(true);
    expect(result.specialReward?.hullId).toBe('hull-4');
    // The ship lands in the hangar the gym renders (same owned set as the game).
    expect(scene.getPayload().hangar.unlockedHulls).toContain('hull-4');
    expect(scene.getLastCapture()?.specialReward?.hullId).toBe('hull-4');
    // ... and the map stops offering it, because it is now captured.
    expect(scene.getSpecialOffer()).toBeNull();
    expect(scene.getMapModel()!.specialOffer).toBeNull();
  });

  it('persists the ring-1 reward through the store for the hangar gym', async () => {
    const scene = await bootHexWar({ payload: sixHexPayload() });
    scene.captureHex('hex-r1-5', 'hull-1');
    scene.captureHex('hex-r1-5', 'hull-1');

    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(scene.getPayload(), storage);
    const loaded = loadHangarWarPayload(storage);

    expect(loaded?.hangar.unlockedHulls).toContain('hull-4');
  });

  it('grants the extra-hit-points hull when the special mission is captured', async () => {
    const scene = await bootHexWar({ payload: specialRingTwoPayload() });

    const result = scene.captureHex('hex-r2-3', 'hull-1');

    expect(result.ok).toBe(true);
    expect(result.specialReward?.hullId).toBe('hull-3');
    // The ship lands in the hangar the gym renders (same owned set as the game).
    expect(scene.getPayload().hangar.unlockedHulls).toContain('hull-3');
    expect(scene.getLastCapture()?.specialReward?.hullId).toBe('hull-3');
    // ... and the map stops offering it, because it is now captured.
    expect(scene.getSpecialOffer()).toBeNull();
    expect(scene.getMapModel()!.specialOffer).toBeNull();
  });

  it('rotates the offer deterministically as the gym ticks', async () => {
    // Two authored special missions: the shipped rings author one, and a
    // rotation over a single candidate is unobservable.
    const definitions = GENERATED_RING_DEFINITIONS.filter(
      (definition) => definition.ringIndex === 1,
    ).map((definition, index) => ({
      ...definition,
      isSpecialMission: index < 2,
      grants: index === 0 ? 'hull-2' : index === 1 ? 'hull-3' : definition.grants,
    }));

    const sequence = async (seed: number): Promise<(string | null)[]> => {
      const scene = await bootHexWar({
        payload: { ...sixHexPayload(), seed },
        definitions,
      });
      const offers = [scene.getSpecialOffer()?.hexId ?? null];
      for (let i = 0; i < 4; i += 1) {
        scene.tick(1);
        offers.push(scene.getSpecialOffer()?.hexId ?? null);
      }
      return offers;
    };

    const first = await sequence(4242);
    const replay = await sequence(4242);

    // Same gym seed → the same rotation, tick for tick.
    expect(replay).toEqual(first);
    // ... and the offer really does move between sorties.
    expect(new Set(first).size).toBeGreaterThan(1);
    // Every offered hex is an authored special mission.
    const specialIds: string[] = definitions
      .filter((definition) => definition.isSpecialMission)
      .map((definition) => definition.id);
    expect(first.every((id) => id === null || specialIds.includes(id))).toBe(true);
  });

  it('persists the granted hull through the store for the hangar gym', async () => {
    const scene = await bootHexWar({ payload: specialRingTwoPayload() });
    scene.captureHex('hex-r2-3', 'hull-1');

    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(scene.getPayload(), storage);
    const loaded = loadHangarWarPayload(storage);

    expect(loaded?.hangar.unlockedHulls).toContain('hull-3');
  });
});

describe('GymHexWar — hex variety surfaces (AH-0MWEW58WD003NFXS, AH-0MWEW5I1F006CLCH)', () => {
  let booted: BootedGame | null = null;

  async function bootHexWar(data?: object): Promise<GymHexWar> {
    booted = await reuse.boot([GymHexWar]);
    booted.game.scene.start(GYM_HEX_WAR_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar;
  }

  /** An unheld ring-3 payload built from the authored variety sample. */
  function varietyPayload(): HangarWarPayload {
    const hexes: HexState[] = VARIETY_RING_DEFINITIONS.map((definition) => ({
      id: definition.id,
      q: definition.q,
      r: definition.r,
      held: false,
      aggression: definition.baseAggression,
      defender: null,
      bossDefeated: false,
      grantedWeapon: null,
    }));
    const template = oneHexPayload(hexes[0]);
    return { ...template, ring: { ringIndex: 3, hexes } };
  }

  afterAll(async () => {
    // The file-level `reuse.dispose()` owns the shared game shell. Destroying
    // it here left the pool holding a dead canvas (null 2D context) for the
    // next describe, whose reboot then crashed in `CanvasRenderer.preRender`.
    booted = null;
  });

  const VARIETY_CONTRACT = VARIETY_RING_DEFINITIONS.find(
    (definition) => definition.contract !== undefined,
  )!;
  const VARIETY_CACHE = VARIETY_RING_DEFINITIONS.find(
    (definition) => definition.landmark === 'cache',
  )!;
  const VARIETY_ORDINARY = VARIETY_RING_DEFINITIONS.find(
    (definition) =>
      definition.landmark === undefined &&
      definition.contract === undefined &&
      definition.isSpecialMission !== true &&
      definition.weaponHex !== true,
  )!;

  it('publishes a contracted hex objective, bonus and status through the map model', async () => {
    const scene = await bootHexWar({
      payload: varietyPayload(),
      definitions: VARIETY_RING_DEFINITIONS,
    });

    const intel = scene.getMapModel()!.hexes.find(
      (hex) => hex.id === VARIETY_CONTRACT.id,
    );
    expect(intel, 'the contracted hex is published').toBeDefined();
    expect(intel!.contract).not.toBeNull();
    expect(intel!.contract!.objective).not.toBe('');
    expect(intel!.contract!.bonusSalvage).toBe(
      VARIETY_CONTRACT.contract!.bonusSalvage,
    );
    expect(intel!.contract!.bonusCores).toBe(
      VARIETY_CONTRACT.contract!.bonusCores,
    );
    expect(intel!.contract!.status).toBe('open');
    expect(intel!.label).toContain(intel!.contract!.objective);

    // The harness summary surfaces the same authored contract (no second rule).
    const lines = scene.getSummaryLines();
    const line = lines.find((entry) => entry.includes(VARIETY_CONTRACT.id));
    expect(line).toBeDefined();
    expect(line).toContain('contract: ');
    expect(line).toContain('contract OPEN');
  });

  it('publishes no fortress landmark, progress or summary line (AC7)', async () => {
    const scene = await bootHexWar({
      payload: varietyPayload(),
      definitions: VARIETY_RING_DEFINITIONS,
    });

    // The two-pass `fortress` landmark was retired (AH-0MY058T11009BCYE): the
    // gym reads the same generated fields as the game, so neither the intel nor
    // the harness summary can advertise one.
    for (const intel of scene.getMapModel()!.hexes) {
      expect(intel.landmark, `${intel.id} landmark`).not.toBe('fortress');
      expect(intel).not.toHaveProperty('landmarkProgress');
      expect(intel.tileLabel.toLowerCase()).not.toContain('fortress');
      expect(intel.label.toLowerCase()).not.toContain('fortress');
      expect(intel.label.toLowerCase()).not.toContain('captures to hold');
    }
    for (const line of scene.getSummaryLines()) {
      expect(line.toLowerCase(), `${line} names no fortress`).not.toContain(
        'fortress',
      );
      expect(line).not.toContain('passes');
    }
  });

  it('publishes a cache landmark and its no-grant payout', async () => {
    const scene = await bootHexWar({
      payload: varietyPayload(),
      definitions: VARIETY_RING_DEFINITIONS,
    });

    const intel = scene.getMapModel()!.hexes.find(
      (hex) => hex.id === VARIETY_CACHE.id,
    );
    expect(intel, 'the cache hex is published').toBeDefined();
    expect(intel!.landmark).toBe('cache');
    expect(intel!.label.toLowerCase()).toContain('cache');
    expect(intel!.tileLabel).toContain('CACHE');

    const line = scene
      .getSummaryLines()
      .find((entry) => entry.includes(VARIETY_CACHE.id));
    expect(line).toContain('landmark: cache');
  });

  // ── Capture resolutions through the shipped capture cycle (parity) ──
  it('banks a contracted hex’s bonus through the shipped capture cycle', async () => {
    const scene = await bootHexWar({
      payload: varietyPayload(),
      definitions: VARIETY_RING_DEFINITIONS,
    });
    const before = scene.getPayload().hangar.bankedMinerals;

    const result = scene.captureHex(VARIETY_CONTRACT.id, 'hull-1');

    expect(result.ok).toBe(true);
    expect(result.contractBonus).toEqual({
      minerals: VARIETY_CONTRACT.contract!.bonusSalvage,
      cores: VARIETY_CONTRACT.contract!.bonusCores,
    });
    expect(scene.getPayload().hangar.bankedMinerals).toBe(
      before + VARIETY_CONTRACT.contract!.bonusSalvage,
    );
  });

  it('holds a hex on the first capture with no pass count (AC3 parity)', async () => {
    const scene = await bootHexWar({
      payload: varietyPayload(),
      definitions: VARIETY_RING_DEFINITIONS,
    });

    const only = scene.captureHex(VARIETY_ORDINARY.id, 'hull-1');
    expect(only.ok).toBe(true);
    expect(only.reason).toBeNull();
    const captured = scene
      .getPayload()
      .ring.hexes.find((hex) => hex.id === VARIETY_ORDINARY.id)!;
    expect(captured.held).toBe(true);
    expect(captured).not.toHaveProperty('capturePasses');
  });

  it('pays a cache payout instead of granting, leaving the fleet unchanged', async () => {
    const scene = await bootHexWar({
      payload: varietyPayload(),
      definitions: VARIETY_RING_DEFINITIONS,
    });
    const before = scene.getPayload();
    const fleetBefore = {
      hulls: [...before.hangar.unlockedHulls],
      weapons: [...before.hangar.unlockedWeapons],
      modifiers: [...before.hangar.ownedModifiers],
    };

    const result = scene.captureHex(VARIETY_CACHE.id, 'hull-1');

    expect(result.ok).toBe(true);
    expect(result.grant).toBeNull();
    expect(result.cachePayout).toEqual({ minerals: 140, cores: 0 });
    const after = scene.getPayload();
    expect(after.hangar.unlockedHulls).toEqual(fleetBefore.hulls);
    expect(after.hangar.unlockedWeapons).toEqual(fleetBefore.weapons);
    expect(after.hangar.ownedModifiers).toEqual(fleetBefore.modifiers);
    expect(after.hangar.bankedMinerals).toBe(before.hangar.bankedMinerals + 140);
  });

  /**
   * Sectioned layout parity (AH-0MWL4QCVD007WOAM).
   *
   * The gym renders the game's map through the one shared `renderHexMap` call,
   * so it must report exactly the same section registry — keys, headings and
   * rects — as the game, and every row stays read-only.
   */
  it('reports the same section registry as the game, read-only', async () => {
    // A landing with no news (nothing held → no income, no assault), so the
    // registry is the base four content sections plus the controls footer. A
    // held-hex income landing adds the `last-sortie` section, which the shared
    // renderer adds for the game and the gym alike (AH-0MWL8CDGN005878A).
    const scene = await bootHexWar({ payload: ringTwoPayload() });

    expect(scene.getMapSections().map((section) => section.key)).toEqual([
      'war-status',
      'map',
      'highlight-hex',
      'controls',
    ]);
    expect(scene.getMapSections().map((section) => section.heading)).toEqual([
      WAR_STATUS_HEADING,
      scene.getMapModel()!.title,
      HIGHLIGHT_HEX_HEADING,
      CONTROLS_HEADING,
    ]);
    // The rects come from the shared layout table, not a gym-local copy.
    for (const section of scene.getMapSections()) {
      expect(section.rect).toBe(HEX_MAP_SECTION_RECTS[section.key]);
    }
    // Read-only: the gym never makes a row actionable.
    expect(scene.getMapRows().every((row) => !row.actionable)).toBe(true);
  });

  /**
   * Owned-hex income parity (AH-0MWL8CDGN005878A, AC5).
   *
   * `GymHexWar` runs the **shipped** `runFrontierTick` for its map record, so a
   * held ring banks the same income the game would and publishes it on the same
   * record field and map line — no gym-local re-derivation, so the two can never
   * drift.
   */
  it('publishes the same held-hex income as the game for the same payload (AC5)', async () => {
    const payload = heldRingPayload(99, 2); // fully held: 6 hexes × AGG 2
    const scene = await bootHexWar({ payload });

    // The game's own record for the same payload/clock.
    const direct = runFrontierTick(payload, {
      clock: frontierClockFor(payload),
    });

    // A secured ring draws no attack, so every held hex pays.
    expect(direct.record.attacks).toEqual([]);
    expect(direct.record.hexIncome).toBeGreaterThan(0);
    // The gym's record is that record — income included.
    expect(scene.getTickRecord()!.hexIncome).toBe(direct.record.hexIncome);
    // And the shared map model renders the same announcement.
    expect(scene.getMapModel()!.hexIncomeLine).toBe(
      `HEX INCOME BANKED: +${direct.record.hexIncome} MINERALS`,
    );
  });

  /**
   * The ~1px hex gap (AH-0MWPO52IE008DDO2), parity side.
   *
   * The gym renders the game's map through the one shared `renderHexMap` →
   * `drawHexagon`, so it must draw the same inset hexagons — at
   * `drawnHexSize`, never at the full cell size — leaving the same visual gap
   * between neighbouring borders (AGENTS.md gym↔game parity). The command
   * buffer of each drawn graphics is inspected, like the game-side suite's
   * render check and the entity body-style tests (Scout.test.ts).
   */
  it('draws the same inset hexagons as the game (hex gap parity, AH-0MWPO52IE008DDO2)', async () => {
    // The deterministic sample payload mixes held (green) and unheld (red)
    // hexes, so the gym shows the frontier case the gap fixes.
    const scene = await bootHexWar();
    const model = scene.getMapModel();
    expect(model).not.toBeNull();

    /** Phaser Graphics command ids (src/gameobjects/graphics/Commands.js). */
    const LINE_TO = 4;
    const MOVE_TO = 5;
    const LINE_STYLE = 6;
    const FILL_STYLE = 7;
    const ARC = 0;
    const FILL_RECT = 3;
    const FILL_TRIANGLE = 10;
    const STROKE_TRIANGLE = 11;
    const GRADIENT_FILL_STYLE = 21;
    const GRADIENT_LINE_STYLE = 22;

    /** Every (x, y) a graphics command buffer moves/lines to, in order. */
    function drawnPoints(
      graphics: Phaser.GameObjects.Graphics,
    ): Array<{ x: number; y: number }> {
      const buf = graphics.commandBuffer as number[];
      const points: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < buf.length; ) {
        const command = buf[i];
        if (command === MOVE_TO || command === LINE_TO) {
          points.push({ x: buf[i + 1], y: buf[i + 2] });
          i += 3;
        } else if (
          command === LINE_STYLE ||
          command === GRADIENT_LINE_STYLE
        ) {
          i += 4;
        } else if (command === FILL_STYLE || command === GRADIENT_FILL_STYLE) {
          i += 3;
        } else if (command === ARC) {
          i += 8;
        } else if (command === FILL_RECT) {
          i += 5;
        } else if (
          command === FILL_TRIANGLE ||
          command === STROKE_TRIANGLE
        ) {
          i += 7;
        } else {
          i += 1;
        }
      }
      return points;
    }

    /** Whether `points` draws the six corners of the inset hexagon at `centre`. */
    function hasInsetHexagon(
      points: Array<{ x: number; y: number }>,
      centre: { x: number; y: number },
      size: number,
    ): boolean {
      const corners = hexCorners(centre.x, centre.y, drawnHexSize(size));
      return corners.every((corner) =>
        points.some(
          (point) =>
            Math.abs(point.x - corner.x) < 1e-6 &&
            Math.abs(point.y - corner.y) < 1e-6,
        ),
      );
    }

    const drawn = (child: Phaser.GameObjects.Graphics) => drawnPoints(child);
    const seen = new Set<string>();
    for (const child of scene.children.list) {
      if (!(child instanceof Phaser.GameObjects.Graphics)) continue;
      const points = drawn(child);
      for (const hex of model!.hexes) {
        if (!hex.displayed) continue;
        if (hasInsetHexagon(points, axialToPixel(hex.q, hex.r), HEX_SIZE)) {
          seen.add(hex.id);
        }
      }
      if (hasInsetHexagon(points, axialToPixel(0, 0), HANGAR_SIZE)) {
        seen.add('hangar');
      }
    }

    const displayed = model!.hexes.filter((hex) => hex.displayed);
    expect(displayed.length).toBeGreaterThan(0);
    for (const hex of displayed) {
      expect(seen.has(hex.id), `no inset hexagon for ${hex.id}`).toBe(true);
    }
    expect(seen.has('hangar'), 'no inset hangar marker').toBe(true);
  });
});

/**
 * The pre-emptive counter-push's gym parity surface
 * (AH-0MWR34LQH007M5HR, parent AH-0MWL7P5T50030229).
 *
 * **TEST-FIRST.** The gym is the canonical parity reference, so it must show
 * the player's new choice with the **shipped** code and no gym-local copy: a
 * queued attack's natural origin and the strike-or-hold trade come from
 * `buildHexMapModel`, and declaring the origin (`setPlayerAttackingHex`) plus a
 * **win** (`setDeploymentWon(true)`) defuses the attack through
 * `runFrontierTick` — the defusal entry and the announcement line are the
 * shipped record's and report's own. A declared loss resolves the queue exactly
 * as the game does (the shipped fair-origin rule re-originates it).
 *
 * The assertions were authored under Vitest's `it.fails` (the repo's
 * red-before/green-after convention) so this suite stayed green on pre-change
 * HEAD while pinning the exact post-change contract. The intel child
 * (AH-0MWR34OO7008ES8N) flipped the threat-panel/trade case once the origin
 * landed; the gym parity child (AH-0MWR34UFM00518F9) has now flipped the
 * remaining defusal cases to ordinary `it` blocks, so a regression fails loudly
 * rather than being absorbed by an expected-failure marker.
 *
 * ## Pinned contract (the gym parity child must match exactly)
 *
 * - Launch data gains `deploymentWon?: boolean` and the control surface gains
 *   `setDeploymentWon(won)` / `getDeploymentWon()`, mirroring the existing
 *   `playerAttackingHexId` seams; both feed the shipped `runFrontierTick`
 *   options, so `null`/omitted keeps today's behaviour byte-for-byte.
 * - `runFrontierTick` gains `FrontierTickOptions.deploymentWon?: boolean`
 *   (default `false`) and records each cancellation on
 *   `FrontierTickRecord.defusals` as `{ hexId, originId, force }`.
 * - `buildDefenceReport` publishes one `defusalLine`
 *   (`DEFUSED: struck first at <originId> — the attack on <hexId> never launched`)
 *   and the shared renderer draws it; the gym renders it unchanged.
 */
describe('GymHexWar — the counter-push parity surface (AH-0MWR34LQH007M5HR)', () => {
  let booted: BootedGame | null = null;

  afterAll(() => {
    // The file-level `reuse.dispose()` owns the shared game shell.
    booted = null;
  });

  async function bootHexWar(data?: object): Promise<GymHexWar> {
    booted = await reuse.boot([GymHexWar]);
    booted.game.scene.start(GYM_HEX_WAR_SCENE_KEY, data);
    // Wait for the scene to actually build its map model rather than assuming
    // a fixed time slice suffices: this threat-panel case is now a normal test
    // (no longer an expected failure), so a slow boot under full-suite load
    // must retry rather than surface as a null model.
    stepGameUntil(
      booted.game,
      'GymHexWar renders its map model',
      () =>
        (
          booted!.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar
        ).getMapModel() !== null,
    );
    await advanceGame(booted.game, 50);
    return booted.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar;
  }

  /** The outcome control surface this item pins (absent on pre-change HEAD). */
  interface CounterPushGymSurface {
    setDeploymentWon(won: boolean): void;
    getDeploymentWon(): boolean;
  }

  /** The record's defusal entries through the pinned optional field. */
  function defusalsOf(record: unknown): readonly unknown[] {
    return (record as { defusals?: readonly unknown[] }).defusals ?? [];
  }

  interface CounterPushScene {
    readonly payload: HangarWarPayload;
    readonly targetId: string;
    readonly originId: string;
    readonly alternateId: string;
    readonly originAggression: number;
    readonly force: number;
  }

  /**
   * A ring-1 payload with a queued attack on a held target. The stored natural
   * origin is the highest-aggression unheld neighbour `origin`; a second unheld
   * neighbour gives a declared loss a resolvable origin after the shipped
   * fair-origin exclusion.
   */
  function counterPushScene(): CounterPushScene {
    const payload = sixHexPayload();
    const hexes = payload.ring.hexes;
    for (const hex of hexes) hex.aggression = 0;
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
    const originAggression = 2;
    origin.aggression = originAggression;
    const force = 400;
    payload.pendingAttacks = [{ hexId: target.id, force }];
    return {
      payload,
      targetId: target.id,
      originId: origin.id,
      alternateId: alternate.id,
      originAggression,
      force,
    };
  }

  it(
    'AC — renders the pre-deployment threat panel and the strike-or-hold trade',
    async () => {
      const { payload, targetId, originId, originAggression, force } =
        counterPushScene();
      const scene = await bootHexWar({ payload });

      const intel = scene
        .getMapModel()!
        .hexes.find((hex) => hex.id === targetId)!;
      const pending = intel.pendingAttack as
        | (HexPendingAttackIntel & {
            readonly originId?: string | null;
            readonly originAggression?: number | null;
          })
        | null;
      expect(pending, 'the queued attack must be published').not.toBeNull();
      expect(pending!.originId).toBe(originId);
      expect(pending!.originAggression).toBe(originAggression);

      // The information the old text block carried now rides the green
      // incoming arrow and its tooltip (AH-0MXCHSUB60010V8J): the model
      // publishes the queued attack's force, origin and preview verbatim.
      const incoming = scene
        .getMapModel()!
        .incomingArrows.find((arrow) => arrow.hexId === targetId);
      expect(
        incoming,
        'the green incoming arrow must carry the queued attack',
      ).toBeDefined();
      expect(incoming!.attackerOriginId).toBe(originId);
      expect(incoming!.originAggression).toBe(originAggression);
      expect(incoming!.force).toBe(force);
      expect(incoming!.margin).toBe(pending!.resolution!.margin);

      // The `PENDING ATTACK:` / `STRIKE FIRST AT …` text block is gone from the
      // detail panel; the green arrow is the queued attack's map surface now.
      const lines = intel.label.split('\n');
      expect(
        lines.some((line) => line.startsWith('PENDING ATTACK: ')),
      ).toBe(false);
      expect(intel.label).not.toContain('STRIKE FIRST AT');
    },
  );

  it(
    'AC — declaring the origin and a win defuses the queued attack and announces it',
    async () => {
      const { payload, targetId, originId, force } = counterPushScene();
      const scene = await bootHexWar({ payload });
      const surface = scene as unknown as Partial<CounterPushGymSurface>;
      expect(
        typeof surface.setDeploymentWon,
        'the gym must accept a declared deployment outcome',
      ).toBe('function');

      scene.setPlayerAttackingHex(originId);
      surface.setDeploymentWon!(true);
      expect(scene.getPlayerAttackingHex()).toBe(originId);
      expect(surface.getDeploymentWon!()).toBe(true);

      // The shipped tick's own record carries the cancellation …
      const record = scene.getTickRecord()!;
      // The defusal cancels the *queued* attack: it produces no
      // `source: 'pending'` defence record. The shipped tick's 70 % frontier
      // draw is deliberately unchanged by a defusal (it consumes no seeded
      // draw), so a fresh `source: 'frontier'` attack may still open on the
      // same tick — that is the shipped contract, not a gym concern.
      expect(
        record.attacks.filter((attack) => attack.source === 'pending'),
      ).toEqual([]);
      expect(defusalsOf(record)).toEqual([{ hexId: targetId, originId, force }]);

      // … the report announces it …
      const originHex = payload.ring.hexes.find((hex) => hex.id === originId)!;
      const targetHex = payload.ring.hexes.find((hex) => hex.id === targetId)!;
      const line = `DEFUSED: struck first at (${originHex.q}, ${originHex.r}) — the attack on (${targetHex.q}, ${targetHex.r}) never launched`;
      expect(
        (scene.getDefenceReport() as { defusalLine?: string | null })
          .defusalLine,
      ).toBe(line);
      // … and the shared renderer draws that line unchanged.
      expect(
        scene.children.list.some(
          (child) =>
            child instanceof Phaser.GameObjects.Text && child.text === line,
        ),
      ).toBe(true);

      // The defused attack left the held target and its defender untouched.
      const stored = scene.getPayload().ring.hexes.find(
        (hex) => hex.id === targetId,
      )!;
      expect(stored.held).toBe(true);
      expect(stored.defender).not.toBeNull();
    },
  );

  it(
    'AC — a declared loss resolves the queued attack as today (no defusal)',
    async () => {
      const { payload, targetId, originId, alternateId } =
        counterPushScene();
      const scene = await bootHexWar({ payload });
      const surface = scene as unknown as Partial<CounterPushGymSurface>;
      expect(
        typeof surface.setDeploymentWon,
        'the gym must accept a declared deployment outcome',
      ).toBe('function');

      scene.setPlayerAttackingHex(originId);
      surface.setDeploymentWon!(false);
      expect(surface.getDeploymentWon!()).toBe(false);

      const record = scene.getTickRecord()!;
      expect(defusalsOf(record)).toEqual([]);
      expect(record.attacks).toHaveLength(1);
      expect(record.attacks[0].hexId).toBe(targetId);
      expect(record.attacks[0].source).toBe('pending');
      // The shipped fair-origin rule re-originates the queue away from the hex
      // the player attacked.
      expect(record.attacks[0].attackerOriginId).toBe(alternateId);
      expect(
        (scene.getDefenceReport() as { defusalLine?: string | null })
          .defusalLine ?? null,
      ).toBeNull();
    },
  );

  it(
    'AC — accepts the declared outcome as launch data (parity with the attacking hex)',
    async () => {
      const { payload, originId } = counterPushScene();
      const scene = await bootHexWar({
        payload,
        playerAttackingHexId: originId,
        deploymentWon: true,
      });
      const surface = scene as unknown as Partial<CounterPushGymSurface>;

      expect(scene.getPlayerAttackingHex()).toBe(originId);
      expect(surface.getDeploymentWon!()).toBe(true);
      expect(defusalsOf(scene.getTickRecord())).toHaveLength(1);
    },
  );
});

/**
 * Two-tone attack arrows on the gym's shared map
 * (AH-0MXCJEU90001Z95C, parent AH-0MXCHSUB60010V8J).
 *
 * **TEST-FIRST.** The gym renders the game's map through the one shared
 * `renderHexMap`, so it must draw the same red resolved / green incoming
 * arrows, the same `PAST` / `INCOMING` discriminators and the same `CONTROLS`
 * key the game shows (AGENTS.md gym↔game parity). Authored under `it.fails`;
 * the two-tone renderer child (AH-0MXCJEX7T0055XDN) flips it back to `it`.
 *
 * ## Pinned contract
 *
 * - `HexMapArrow` carries `kind: 'resolved' | 'incoming'` and
 *   `discriminator: 'PAST' | 'INCOMING'`; the gym's `getMapArrows()` (the
 *   shared view's `arrows`) reports both kinds for the same payload.
 * - The renderer exports `ATTACK_RESOLVED_COLOR` / `ATTACK_INCOMING_COLOR` and
 *   strokes each kind's shaft in its own colour.
 * - The `CONTROLS` footer carries the same two-tone key lines as the game and
 *   the section registry is unchanged. The read-only render still passes no
 *   handler, so no row is actionable and `isUpgradeVisible()` stays `false`.
 */
describe('GymHexWar — two-tone attack arrows and legend key (AH-0MXCJEU90001Z95C)', () => {
  let booted: BootedGame | null = null;

  async function bootHexWar(data?: object): Promise<GymHexWar> {
    booted = await reuse.boot([GymHexWar]);
    booted.game.scene.start(GYM_HEX_WAR_SCENE_KEY, data);
    stepGameUntil(
      booted.game,
      'GymHexWar renders its map model',
      () =>
        (booted!.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar)
          .getMapModel() !== null,
    );
    await advanceGame(booted.game, 50);
    return booted.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar;
  }

  afterAll(() => {
    // The file-level `reuse.dispose()` owns the shared game shell.
    booted = null;
  });

  /** The renderer exports this suite pins (not shipped on pre-change HEAD). */
  interface TwoToneRendererContract {
    readonly ATTACK_RESOLVED_COLOR: number;
    readonly ATTACK_INCOMING_COLOR: number;
  }

  /**
   * Non-literal specifier so TypeScript does not resolve the renderer's (not
   * yet exported) names at type-check time; Vitest still resolves it at
   * runtime (the `src/core/enemyForceField.test.ts` technique).
   */
  const TWO_TONE_RENDERER_MODULE = '../hangarWar/hexMap';

  async function twoToneRenderer(): Promise<TwoToneRendererContract> {
    return (await import(
      TWO_TONE_RENDERER_MODULE
    )) as TwoToneRendererContract;
  }

  /** One drawn arrow, as the two-tone view contract publishes it. */
  interface TwoToneArrow {
    readonly from: { readonly x: number; readonly y: number };
    readonly to: { readonly x: number; readonly y: number };
    readonly kind: 'resolved' | 'incoming';
    readonly discriminator: 'PAST' | 'INCOMING';
  }

  /** Phaser Graphics command ids (src/gameobjects/graphics/Commands.js). */
  const LINE_STYLE = 6;
  const MOVE_TO = 5;
  const LINE_TO = 4;
  const FILL_STYLE = 7;
  const ARC = 0;
  const FILL_RECT = 3;
  const FILL_TRIANGLE = 10;
  const STROKE_TRIANGLE = 11;
  const GRADIENT_FILL_STYLE = 21;
  const GRADIENT_LINE_STYLE = 22;

  /** A drawn point with the line colour active when it was drawn. */
  interface ColouredPoint {
    readonly x: number;
    readonly y: number;
    readonly colour: number | null;
  }

  /** Every point a graphics command buffer moves/lines to, with its colour. */
  function colouredPoints(
    graphics: Phaser.GameObjects.Graphics,
  ): ColouredPoint[] {
    const buf = graphics.commandBuffer as number[];
    const points: ColouredPoint[] = [];
    let colour: number | null = null;
    for (let i = 0; i < buf.length; ) {
      const command = buf[i];
      if (command === LINE_STYLE) {
        colour = buf[i + 2];
        i += 4;
      } else if (command === GRADIENT_LINE_STYLE) {
        colour = null;
        i += 4;
      } else if (command === MOVE_TO || command === LINE_TO) {
        points.push({ x: buf[i + 1], y: buf[i + 2], colour });
        i += 3;
      } else if (command === FILL_STYLE || command === GRADIENT_FILL_STYLE) {
        i += 3;
      } else if (command === ARC) {
        i += 8;
      } else if (command === FILL_RECT) {
        i += 5;
      } else if (
        command === FILL_TRIANGLE ||
        command === STROKE_TRIANGLE
      ) {
        i += 7;
      } else {
        i += 1;
      }
    }
    return points;
  }

  /** Perpendicular distance from `p` to the `a → b` segment (∞ off it). */
  function distanceToSegment(
    p: { readonly x: number; readonly y: number },
    a: { readonly x: number; readonly y: number },
    b: { readonly x: number; readonly y: number },
  ): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0) return Infinity;
    const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared;
    if (t <= 0.05 || t >= 0.95) return Infinity;
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  /** The line colours drawn on the `from → to` shaft. */
  function lineColoursOnSegment(
    scene: Phaser.Scene,
    from: { readonly x: number; readonly y: number },
    to: { readonly x: number; readonly y: number },
  ): number[] {
    const colours = new Set<number>();
    for (const child of scene.children.list) {
      if (!(child instanceof Phaser.GameObjects.Graphics)) continue;
      for (const point of colouredPoints(child)) {
        if (
          point.colour !== null &&
          distanceToSegment(point, from, to) < 1.5
        ) {
          colours.add(point.colour);
        }
      }
    }
    return [...colours];
  }

  /** Whether `text` is wholly inside a section rect. */
  function insideRect(
    text: Phaser.GameObjects.Text,
    rect: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    },
  ): boolean {
    const bounds = text.getBounds();
    return (
      bounds.x >= rect.x &&
      bounds.y >= rect.y &&
      bounds.right <= rect.x + rect.width &&
      bounds.bottom <= rect.y + rect.height
    );
  }

  /** Every text object inside `rect`. */
  function textsInside(
    scene: Phaser.Scene,
    rect: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    },
  ): Phaser.GameObjects.Text[] {
    return scene.children.list.filter(
      (child): child is Phaser.GameObjects.Text =>
        child instanceof Phaser.GameObjects.Text &&
        insideRect(child, rect),
    );
  }

  /**
   * A ring-1 payload with a held hex under a queued attack: the target's
   * natural unheld neighbour carries the queue's origin aggression, so the
   * shipped tick resolves an attack while the queue itself stays published.
   */
  function twoTonePayload(): HangarWarPayload {
    const payload = sixHexPayload();
    for (const hex of payload.ring.hexes) hex.aggression = 0;
    const target = payload.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!;
    target.held = true;
    target.bossDefeated = true;
    target.aggression = 3;
    target.defender = {
      hullId: 'hull-1',
      defenceRating: 20,
      bankedMinerals: 0,
    };
    const origin = attackingNeighbour(target, payload.ring.hexes);
    if (!origin) throw new Error('no unheld neighbour for the queue');
    origin.aggression = 9;
    payload.pendingAttacks = [{ hexId: target.id, force: 9 }];
    return payload;
  }

  it(
    'draws both arrow kinds with distinct colour-blind-safe discriminators',
    async () => {
      const { ATTACK_RESOLVED_COLOR, ATTACK_INCOMING_COLOR } =
        await twoToneRenderer();
      const scene = await bootHexWar({ payload: twoTonePayload() });
      const arrows = scene.getMapArrows() as unknown as readonly TwoToneArrow[];

      const resolved = arrows.filter((arrow) => arrow.kind === 'resolved');
      const incoming = arrows.filter((arrow) => arrow.kind === 'incoming');
      // The shipped tick resolves the queued attack, and the same queue is the
      // incoming descriptor: the shared view publishes both kinds.
      expect(resolved.length).toBeGreaterThan(0);
      expect(incoming.length).toBeGreaterThan(0);

      // Colour is never the only encoding: the discriminator differs even if a
      // viewer cannot tell red from green.
      expect(
        resolved.every((arrow) => arrow.discriminator === 'PAST'),
      ).toBe(true);
      expect(
        incoming.every((arrow) => arrow.discriminator === 'INCOMING'),
      ).toBe(true);
      expect(
        new Set([resolved[0].discriminator, incoming[0].discriminator]),
      ).toEqual(new Set(['PAST', 'INCOMING']));

      // The shared renderer strokes each kind in its own exported colour.
      expect(ATTACK_RESOLVED_COLOR).not.toBe(ATTACK_INCOMING_COLOR);
      for (const arrow of resolved) {
        expect(
          lineColoursOnSegment(scene, arrow.from, arrow.to),
        ).toContain(ATTACK_RESOLVED_COLOR);
      }
      for (const arrow of incoming) {
        expect(
          lineColoursOnSegment(scene, arrow.from, arrow.to),
        ).toContain(ATTACK_INCOMING_COLOR);
      }

      // Read-only by construction: no handler, so no upgrade action.
      expect(scene.getMapRows().every((row) => !row.actionable)).toBe(true);
      expect(scene.isUpgradeVisible()).toBe(false);
    },
  );

  it(
    'renders the same two-tone legend key and section registry as the game',
    async () => {
      const scene = await bootHexWar({ payload: ringTwoPayload() });
      const controlsRect = HEX_MAP_SECTION_RECTS.controls;
      const controlsTexts = textsInside(scene, controlsRect);

      const keyLines = controlsTexts.filter(
        (text) =>
          /attack arrows/i.test(text.text) ||
          (/PAST/.test(text.text) && /INCOMING/.test(text.text)),
      );
      expect(keyLines).toHaveLength(2);
      const colourKey = keyLines.find((text) => /red/i.test(text.text));
      const glyphKey = keyLines.find(
        (text) => /PAST/.test(text.text) && /INCOMING/.test(text.text),
      );
      expect(colourKey).toBeDefined();
      expect(glyphKey).toBeDefined();
      expect(colourKey!.text).toMatch(/red/i);
      expect(colourKey!.text).toMatch(/green/i);
      expect(colourKey!.text).toMatch(/last sortie|past/i);
      expect(glyphKey!.text).toMatch(/PAST/);
      expect(glyphKey!.text).toMatch(/INCOMING/);
      expect(glyphKey!.text).toMatch(/queued/i);
      // AC6: the key names the incoming arrow's meaning — an attack queued on
      // a held hex — not just the tense.
      expect(glyphKey!.text).toMatch(/held hex/i);

      const keyboard = controlsTexts.find(
        (text) => /spatial/i.test(text.text) && /linear/i.test(text.text),
      );
      expect(keyboard).toBeDefined();
      expect(keyboard!.text).toMatch(/keys?/i);
      expect(keyboard!.text).not.toMatch(/\barrows\b/i);

      for (const text of [...keyLines, keyboard!]) {
        expect(insideRect(text, controlsRect)).toBe(true);
      }

      // The key adds no section: the shared registry is unchanged.
      expect(scene.getMapSections().map((section) => section.key)).toEqual([
        'war-status',
        'map',
        'highlight-hex',
        'controls',
      ]);
    },
  );
});

describe('GymHexWar — arrow tooltips (AH-0MXCJEV0H001R2GA)', () => {
  let booted: BootedGame | null = null;

  async function bootHexWar(data?: object): Promise<GymHexWar> {
    booted = await reuse.boot([GymHexWar]);
    booted.game.scene.start(GYM_HEX_WAR_SCENE_KEY, data);
    stepGameUntil(
      booted.game,
      'GymHexWar renders its map model',
      () =>
        (booted!.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar)
          .getMapModel() !== null,
    );
    await advanceGame(booted.game, 50);
    return booted.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar;
  }

  afterAll(() => {
    // The file-level `reuse.dispose()` owns the shared game shell.
    booted = null;
  });

  /** The interactive hover-only object a drawn arrow exposes. */
  interface TooltipHitArea {
    emit(event: string, ...args: unknown[]): unknown;
  }

  /** One drawn arrow, as the tooltip view contract publishes it. */
  interface TooltipArrow {
    readonly key: string;
    readonly hexId: string;
    readonly hitArea: TooltipHitArea;
  }

  /** The gym's read-only tooltip seams (not shipped on pre-change HEAD). */
  interface TooltipGym {
    getTooltipText(): string;
    isTooltipVisible(): boolean;
  }

  const drawnArrows = (scene: GymHexWar): readonly TooltipArrow[] =>
    scene.getMapArrows() as unknown as readonly TooltipArrow[];

  const tooltipGym = (scene: GymHexWar): TooltipGym =>
    scene as unknown as TooltipGym;

  /**
   * A ring-1 payload with a held, defended hex under a queued attack: the
   * shipped tick resolves the queued attack, so the gym draws the red arrow the
   * shared renderer's tooltip describes.
   */
  function tooltipPayload(): HangarWarPayload {
    const payload = sixHexPayload();
    for (const hex of payload.ring.hexes) hex.aggression = 0;
    const target = payload.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!;
    target.held = true;
    target.bossDefeated = true;
    target.aggression = 3;
    target.defender = {
      hullId: 'hull-1',
      defenceRating: 20,
      bankedMinerals: 0,
    };
    const origin = attackingNeighbour(target, payload.ring.hexes);
    if (!origin) throw new Error('no unheld neighbour for the queue');
    origin.aggression = 9;
    payload.pendingAttacks = [{ hexId: target.id, force: 5 }];
    return payload;
  }

  it(
    'shows the same resolved arrow tooltip figures on the read-only gym render',
    async () => {
      const scene = await bootHexWar({ payload: tooltipPayload() });
      const model = scene.getMapModel()!;
      expect(model.attackDetails.size).toBeGreaterThan(0);

      const arrows = drawnArrows(scene);
      // The shipped tick draws the resolved (red) arrow on the shared renderer.
      const resolved = arrows.find((arrow) => arrow.key.startsWith('arrow:'));
      expect(resolved, 'the gym draws no resolved arrow').toBeDefined();
      const detail = model.attackDetails.get(resolved!.hexId);
      expect(detail, 'no report row for the gym arrow').toBeDefined();

      resolved!.hitArea.emit('pointerover');
      const gym = tooltipGym(scene);
      expect(gym.isTooltipVisible()).toBe(true);
      const text = gym.getTooltipText();

      // The same publisher figures the game's tooltip shows — no gym copy.
      expect(text).toContain(`atk ${detail!.attackingForce}`);
      expect(text).toContain(`AGG ${detail!.aggression}`);
      expect(text).toContain(`${detail!.aggressionMultiplierPercent}%`);
      expect(text).toContain(`bot ${detail!.defenderRating}`);
      expect(text).toContain(`margin ${detail!.margin}`);
      expect(text).toContain(detail!.outcome === 'held' ? 'HELD' : 'FELL');

      // Pointer-out hides it, and the render is read-only by construction.
      resolved!.hitArea.emit('pointerout');
      expect(gym.isTooltipVisible()).toBe(false);
      expect(scene.getMapRows().every((row) => !row.actionable)).toBe(true);
      expect(scene.isUpgradeVisible()).toBe(false);
    },
  );
});

/**
 * Arrow accessors and the two-tone legend on the gym's read-only render
 * (AH-0MXCJEVRJ0049KFB, parent AH-0MXCHSUB60010V8J).
 *
 * The gym draws the game's map through the one shared `renderHexMap`, so it
 * must expose both arrow kinds and the same `CONTROLS` key, and stay
 * handler-free (`isUpgradeVisible()` false, no actionable row). The war's tick
 * stays byte-identical for an identical payload (this is a presentation
 * change only).
 */
describe('GymHexWar — arrow accessors and legend parity (AH-0MXCJEVRJ0049KFB)', () => {
  let booted: BootedGame | null = null;

  async function bootHexWar(data?: object): Promise<GymHexWar> {
    booted = await reuse.boot([GymHexWar]);
    booted.game.scene.start(GYM_HEX_WAR_SCENE_KEY, data);
    stepGameUntil(
      booted.game,
      'GymHexWar renders its map model',
      () =>
        (booted!.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar)
          .getMapModel() !== null,
    );
    await advanceGame(booted.game, 50);
    return booted.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar;
  }

  afterAll(() => {
    booted = null;
  });

  /** A ring-1 payload with a held, defended hex under a queued attack. */
  function queuedPayload(): HangarWarPayload {
    const payload = sixHexPayload();
    for (const hex of payload.ring.hexes) hex.aggression = 0;
    const target = payload.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!;
    target.held = true;
    target.bossDefeated = true;
    target.aggression = 3;
    target.defender = {
      hullId: 'hull-1',
      defenceRating: 20,
      bankedMinerals: 0,
    };
    const origin = attackingNeighbour(target, payload.ring.hexes);
    if (!origin) throw new Error('no unheld neighbour for the queue');
    origin.aggression = 9;
    payload.pendingAttacks = [{ hexId: target.id, force: 5 }];
    return payload;
  }

  /** The distinct legend lines whose content matches `pattern`. */
  function legendLines(
    scene: Phaser.Scene,
    rect: { x: number; y: number; width: number; height: number },
    pattern: RegExp,
  ): string[] {
    return scene.children.list
      .filter(
        (child): child is Phaser.GameObjects.Text =>
          child instanceof Phaser.GameObjects.Text &&
          child.visible &&
          pattern.test(child.text) &&
          child.getBounds().x >= rect.x &&
          child.getBounds().right <= rect.x + rect.width,
      )
      .map((text) => text.text);
  }

  it('exposes both arrow kinds through the shared renderer', async () => {
    const scene = await bootHexWar({ payload: queuedPayload() });
    const arrows = scene.getMapArrows();

    // Both kinds are drawn from the shared view: the resolved (red) arrow the
    // shipped tick records and the incoming (green) arrow from the persisted
    // queue.
    expect(arrows.some((arrow) => arrow.kind === 'resolved')).toBe(true);
    expect(arrows.some((arrow) => arrow.kind === 'incoming')).toBe(true);
    expect(
      arrows
        .filter((arrow) => arrow.kind === 'resolved')
        .every((arrow) => arrow.discriminator === 'PAST'),
    ).toBe(true);
    expect(
      arrows
        .filter((arrow) => arrow.kind === 'incoming')
        .every((arrow) => arrow.discriminator === 'INCOMING'),
    ).toBe(true);

    // The sibling accessor resolves the green kind only.
    const incoming = scene.getMapIncomingArrows();
    expect(incoming.length).toBeGreaterThan(0);
    expect(incoming.every((arrow) => arrow.kind === 'incoming')).toBe(true);
  });

  it('renders the green incoming arrows a telegraphed frontier tick produces (AH-0MXCHSUB60010V8J)', async () => {
    // One held hex: the shipped frontier tick telegraphs its opened wave into
    // `pendingAttacks` (nothing resolves this tick), so the gym's shared map
    // must publish the green INCOMING arrow for that queued attack.
    const payload = sixHexPayload();
    for (const hex of payload.ring.hexes) hex.aggression = 0;
    const held = payload.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!;
    held.held = true;
    held.bossDefeated = true;
    held.defender = { hullId: 'hull-1', defenceRating: 0, bankedMinerals: 0 };
    const tick = runFrontierTick(payload, {
      tuning: { ...DEFAULT_FRONTIER_TUNING, attackChancePercent: 100 },
    });
    expect(tick.record.attacks).toEqual([]);
    expect(tick.payload.pendingAttacks).toHaveLength(1);

    const scene = await bootHexWar({ payload: tick.payload });
    const incoming = scene.getMapIncomingArrows();
    expect(incoming.length).toBeGreaterThan(0);
    expect(incoming[0].hexId).toBe('hex-r1-1');
    expect(incoming[0].discriminator).toBe('INCOMING');
  });

  it('carries the same two-tone key in the controls footer as the game', async () => {
    const scene = await bootHexWar({ payload: queuedPayload() });
    const controls = HEX_MAP_SECTION_RECTS.controls;

    // The colour key names red/green and their tense…
    const colourKey = legendLines(scene, controls, /attack arrows/i);
    expect(colourKey.some((line) => /red/i.test(line) && /green/i.test(line))).toBe(
      true,
    );
    expect(colourKey.some((line) => /last sortie|past/i.test(line))).toBe(true);
    // …and the glyph key names both non-colour discriminators.
    const glyphKey = legendLines(scene, controls, /PAST/);
    expect(glyphKey.some((line) => /INCOMING/.test(line))).toBe(true);
  });

  it('keeps the read-only render handler-free (no actionable row, no upgrade)', async () => {
    const scene = await bootHexWar({ payload: queuedPayload() });
    expect(scene.getMapRows().every((row) => !row.actionable)).toBe(true);
    expect(scene.isUpgradeVisible()).toBe(false);
    // The tooltip is a pointer affordance the read-only render still shares.
    expect(scene.isTooltipVisible()).toBe(false);
    expect(scene.getTooltipText()).toBe('');
  });

  it('leaves the war tick byte-identical for an identical payload', async () => {
    const payload = queuedPayload();
    const first = await bootHexWar({ payload });
    const firstRecord = first.getTickRecord();
    const second = await bootHexWar({ payload: queuedPayload() });
    expect(second.getTickRecord()).toEqual(firstRecord);
  });
});

/**
 * Gym↔game parity for **generated rings** (AH-0MWLE79AF0014AHJ).
 *
 * `GymHexWar` is the headless evidence surface for a seed-derived map, so what
 * it renders must be the game's read model: for any seed and ring index it
 * resolves its ring definitions from the same seed-aware source
 * (`ringDefinitionsFor(payload.seed, payload.ring.ringIndex)`) and builds the
 * same `buildHexMapModel` the game's `HexMapScene` renders. These cases boot
 * both scenes over one generated payload per `(seed, ring)` and assert the
 * read models are deep-equal — a gym-only authored fixture or divergent intel
 * would fail loudly here.
 */
describe('GymHexWar — generated-ring gym↔game parity (AH-0MWLE79AF0014AHJ)', () => {
  const PARITY_SEEDS = [1, 4242, RING_FIXTURE_SEED] as const;
  const PARITY_RING_INDICES = [1, 2, 3] as const;

  type TickRecord = NonNullable<ReturnType<GymHexWar['getTickRecord']>>;

  /** Boots the gym over `payload` and returns its read model + tick record. */
  async function gymViewFor(payload: HangarWarPayload): Promise<{
    model: HexMapModel;
    record: TickRecord;
  }> {
    const booted = await reuse.boot([GymHexWar]);
    booted.game.scene.start(GYM_HEX_WAR_SCENE_KEY, { payload });
    await advanceGame(booted.game, 200);
    const gym = booted.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar;
    const model = gym.getMapModel();
    expect(model, 'the gym rendered no map model').not.toBeNull();
    const record = gym.getTickRecord();
    expect(record, 'the gym carried no tick record').not.toBeNull();
    return {
      model: JSON.parse(JSON.stringify(model)) as HexMapModel,
      record: record as TickRecord,
    };
  }

  /** Boots the game's map over the same payload and tick record. */
  async function gameViewFor(
    payload: HangarWarPayload,
    record: TickRecord,
  ): Promise<HexMapModel> {
    const booted = await reuse.boot([HexMapScene]);
    booted.game.scene.start(HEX_MAP_SCENE_KEY, {
      payload,
      storage: null,
      record,
    });
    await advanceGame(booted.game, 200);
    const game = booted.game.scene.getScene(HEX_MAP_SCENE_KEY) as HexMapScene;
    return JSON.parse(JSON.stringify(game.getModel())) as HexMapModel;
  }

  it('AC — gym and game read models are deep-equal for three seeds × rings 1, 2 and 3', async () => {
    for (const seed of PARITY_SEEDS) {
      for (const ringIndex of PARITY_RING_INDICES) {
        const payload = createSampleHexWarPayload(seed, ringIndex);
        const gym = await gymViewFor(payload);
        const game = await gameViewFor(payload, gym.record);
        expect(
          game,
          `seed ${seed} ring ${ringIndex}: the gym and the game disagree`,
        ).toEqual(gym.model);
      }
    }
  });

  it('AC — the read model publishes the generated intel and weapon-hex/special-mission flags', async () => {
    for (const seed of PARITY_SEEDS) {
      for (const ringIndex of PARITY_RING_INDICES) {
        const payload = createSampleHexWarPayload(seed, ringIndex);
        const { model } = await gymViewFor(payload);
        const definitions = ringDefinitionsFor(
          payload.seed,
          payload.ring.ringIndex,
        );
        const definitionById = new Map(
          definitions.map((definition) => [definition.id, definition] as const),
        );
        const stateById = new Map(
          payload.ring.hexes.map((hex) => [hex.id, hex] as const),
        );

        // The gym drives the generator's ring for this seed/ring — not the
        // pinned fixture ring.
        expect(
          model.hexes.map((hex) => hex.id),
          `seed ${seed} ring ${ringIndex}: hex ids`,
        ).toEqual(definitions.map((definition) => definition.id));

        for (const hex of model.hexes) {
          const definition = definitionById.get(hex.id)!;
          const state = stateById.get(hex.id)!;
          expect(hex.boss, `seed ${seed} ring ${ringIndex} ${hex.id}`).toBe(
            definition.boss,
          );
          expect(hex.strengths).toEqual([...definition.strengths]);
          expect(hex.weaknesses).toEqual([...definition.weaknesses]);
          expect(hex.grants).toBe(definition.grants);
          expect(hex.aggression).toBe(state.aggression);
          expect(hex.weaponHex).toBe(definition.weaponHex);
          expect(hex.isSpecialMission).toBe(
            definition.isSpecialMission === true,
          );
        }

        const weaponHexes = model.hexes.filter((hex) => hex.weaponHex);
        expect(weaponHexes, `seed ${seed} ring ${ringIndex}`).toHaveLength(1);
        expect(weaponHexes[0].id).toBe(
          definitions.find((definition) => definition.weaponHex)!.id,
        );
      }
    }
  });
});

/**
 * Hover preview of the `HIGHLIGHT HEX` section (AH-0MXB2UT43003DP7D).
 *
 * The gym renders the game's map through the one shared `renderHexMap`, so it
 * inherits the same pointer-over preview (intel body, attack row) without
 * gaining a deploy or upgrade action — every row stays non-actionable and
 * `isUpgradeVisible()` stays `false`. The section heading is the shared
 * `HIGHLIGHT HEX` constant.
 */
describe('GymHexWar — HIGHLIGHT HEX hover preview (AH-0MXB2UT43003DP7D)', () => {
  let booted: BootedGame | null = null;

  async function bootHexWar(data?: object): Promise<GymHexWar> {
    booted = await reuse.boot([GymHexWar]);
    booted.game.scene.start(GYM_HEX_WAR_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(GYM_HEX_WAR_SCENE_KEY) as GymHexWar;
  }

  it(
    'previews the hovered hex in the section and reverts on pointerout, staying read-only',
    async () => {
      const scene = await bootHexWar({ payload: sixHexPayload() });
      const model = scene.getMapModel()!;
      const defaultKey = model.defaultFocusKey!;
      expect(scene.getMapPanelKey()).toBe(defaultKey);

      const hovered = model.hexes.find((hex) => hex.key !== defaultKey)!;
      const row = scene
        .getMapRows()
        .find((entry) => entry.key === hovered.key)!;

      // Headline hover previews the hovered hex.
      row.text.emit('pointerover');
      expect(scene.getMapHoveredKey()).toBe(hovered.key);
      expect(scene.getMapPanelKey()).toBe(hovered.key);
      expect(scene.getMapPanelText()).toContain(hovered.id.toUpperCase());
      // Still read-only: no row becomes actionable, no upgrade action appears.
      expect(scene.getMapRows().every((entry) => !entry.actionable)).toBe(
        true,
      );
      expect(scene.isUpgradeVisible()).toBe(false);

      // Pointer leave reverts to the model's default hex.
      row.text.emit('pointerout');
      expect(scene.getMapHoveredKey()).toBeNull();
      expect(scene.getMapPanelKey()).toBe(defaultKey);

      // The coordinate line and the whole tile zone trigger the same preview.
      const { x, y } = axialToPixel(hovered.q, hovered.r);
      const zone = scene.children.list.find(
        (child) =>
          child.type === 'Zone' &&
          (child as unknown as { x: number; y: number }).x === x &&
          (child as unknown as { x: number; y: number }).y === y,
      );
      expect(zone, `no tile zone at (${hovered.q},${hovered.r})`).toBeDefined();
      zone!.emit('pointerover');
      expect(scene.getMapPanelKey()).toBe(hovered.key);
      zone!.emit('pointerout');
      expect(scene.getMapPanelKey()).toBe(defaultKey);
    },
  );

  it('names the section HIGHLIGHT HEX from the shared constant', async () => {
    const scene = await bootHexWar({ payload: sixHexPayload() });

    expect(HIGHLIGHT_HEX_HEADING).toBe('HIGHLIGHT HEX');
    const section = scene
      .getMapSections()
      .find((entry) => entry.key === 'highlight-hex')!;
    expect(section.heading).toBe('HIGHLIGHT HEX');
    const headingText = scene.children.list.find(
      (child): child is Phaser.GameObjects.Text =>
        child instanceof Phaser.GameObjects.Text &&
        child.text === HIGHLIGHT_HEX_HEADING,
    );
    expect(headingText?.text).toBe('HIGHLIGHT HEX');
  });
});
