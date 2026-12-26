/**
 * Hex map scene tests (AH-0MVUXCAG90086LH2).
 *
 * The scene is a pure view: the known-ahead intel (boss, strengths,
 * weaknesses, grant, aggression, pending attack) comes from the pure model
 * (`src/core/hangarWar/hexIntel.ts`) over the stored payload and the authored
 * hex definitions, and the deployment reuses the shipped hangar deployment
 * path. This suite pins:
 *
 * - the map renders the hangar at the centre, a readable tile label on every
 *   tile and the full intel of the focused hex in the detail panel before the
 *   player commits;
 * - the reveal is adjacency-only: ring 1 renders with zero held hexes and
 *   ring 2 appears progressively as its neighbours are held (hidden hexes are
 *   neither focusable nor deployable);
 * - focusing/activating an unheld hex opens the ship-config (hangar) screen
 *   pre-targeted at it, whose `▶ DEPLOY` launches the shipped `PlayScene`;
 * - the hangar is one click away;
 * - an injected payload is never mutated, and a fresh war renders the
 *   generated ring.
 *
 * ## Hangar Map UX renderer + navigation contract
 * (AH-0MWEWYT79001D3A1, parent AH-0MWDBI33V003QQ3U)
 *
 * **TEST-FIRST.** This item replaces the shipped renderer expectations with
 * the Hangar Map UX contract **before** the renderer (AH-0MWEWYUAS002P7P9) and
 * navigation (AH-0MWEWYVD7008PPQT) items land. New/re-written assertions are
 * authored under Vitest's `it.fails` (the repo's red-before/green-after
 * convention — see `src/core/levelScaling.test.ts`) so this suite stays green
 * on pre-change HEAD while pinning the post-change contract; those
 * implementation items flip them back to `it`, and a leftover `it.fails` then
 * fails loudly. The renderer item (AH-0MWEWYUAS002P7P9) flipped the
 * reveal/selection assertions; the navigation item (AH-0MWEWYVD7008PPQT) flipped
 * the grid-arrow assertion when it wired `FocusManager` grid mode.
 *
 * ## Pinned contract (the implementation items must match exactly)
 *
 * - **Reveal-filtered drawing.** Only `displayed` hexes are drawn: a hidden
 *   hex gets no tile, no click zone and no focusable row. A payload whose
 *   ring-2 hexes share no edge with the hangar or a held hex renders the
 *   hangar row alone; holding a ring-1 hex reveals exactly its ring-2
 *   neighbours (progressive reveal — ring-2 content is never removed).
 * - **CVD-safe ownership encoding.** Tile text is blue-dominant for a held hex
 *   and orange-dominant for an unheld hex, and every tile label carries the
 *   non-colour ownership marker (`●` held / `○` unheld) so ownership is
 *   readable without colour. The legend spells out the coordinates and the
 *   CVD-safe pair. The focus highlight must not clobber the ownership colour
 *   (highlight with a stroke, not a colour swap), so the encoding holds whether
 *   or not a tile is focused.
 * - **Coordinates.** Every rendered row's label is `AGG n <marker>` with the
 *   axial coordinates `(q,r)` on a separate line **below** the aggression
 *   badge, in a smaller font than the badge (they are secondary, glanceable
 *   information — producer review AH-0MWDBI33V003QQ3U, 2026-11-15).
 * - **Owned-hex selection.** Every displayed hex is selectable (focusable), a
 *   held hex included: focusing it shows its full intel in the detail panel
 *   and activating it performs **no** deployment. An unheld displayed hex
 *   still opens the config screen pre-targeted at it (whose `▶ DEPLOY` then
 *   launches the shipped `PlayScene` path).
 * - **Grid navigation.** Arrow keys move focus spatially through the model's
 *   `gridColumns` (left/right across columns with wrapping, up/down within a
 *   column with wrapping) and reach the `◀ HANGAR` row from every column,
 *   because the hangar is folded in as each column's bottom row. Tab/Shift+Tab
 *   keep their linear reading-order cycling, and the attract bot never targets
 *   a hidden hex.
 */

import { afterAll, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import {
  advanceGame,
  createReusableBoot,
  stepGameUntil,
  type BootedGame,
} from '../test/gameHarness';
import {
  createDefaultPayload,
  HANGAR_WAR_STORAGE_KEY,
  loadHangarWarPayload,
} from '../core/hangarWar/hangarWarStore';
import { areNeighbours, createRingState } from '../core/hangarWar/hexRing';
import { hexAggressionLevel } from '../core/hangarWar/hexDifficulty';
import {
  CONTROLS_HEADING,
  HELD_TILE_MARKER,
  HEX_MAP_HANGAR_ROW_KEY,
  HEX_MAP_TITLE,
  LAST_SORTIE_HEADING,
  HIGHLIGHT_HEX_HEADING,
  UNHELD_TILE_MARKER,
  WAR_STATUS_HEADING,
  buildHexMapModel,
  pickAttractHex,
  type HexMapModel,
} from '../core/hangarWar/hexIntel';
import { buildDefenceReport } from '../core/hangarWar/defenceReport';
import type {
  FrontierTickRecord,
  HangarAssaultResolution,
  HexDefenceRecord,
} from '../core/hangarWar/hexDefence';
import {
  DEFAULT_FRONTIER_TUNING,
  attackingNeighbour,
  resolveHangarAssault,
  runFrontierTick,
} from '../core/hangarWar/hexDefence';
import type {
  HangarWarPayload,
  HangarWarStorage,
} from '../core/hangarWar/types';
import type { SortieResultRecord } from '../core/hangarWar/sortieResult';
import {
  GENERATED_RING_1,
  GENERATED_RING_DEFINITIONS,
  GENERATED_RINGS_SEED,
  findGeneratedRingDefinition,
} from '../core/hangarWar/__fixtures__/generatedRings';
import { buildLevelUpOption } from '../powerups/choice';
import {
  buildWheelWedges,
  drawWheelOutcome,
  type MiniBossWinReward,
} from '../powerups/miniBossWheel';
import { HANGAR_SCENE_KEY, HangarScene } from './HangarScene';
import { HEX_MAP_SCENE_KEY, HexMapScene } from './HexMapScene';
import { BOT_UPGRADE_SCENE_KEY, BotUpgradeScene } from './BotUpgradeScene';
import { GAME_HEIGHT, GAME_WIDTH } from '../core/constants';
import {
  HANGAR_SIZE,
  HEX_BORDER_WIDTH,
  HEX_GAP,
  HEX_MAP_HINT,
  HEX_MAP_SECTION_RECTS,
  HEX_SIZE,
  HEX_TILE_USABLE_HEIGHT,
  HEX_TILE_USABLE_WIDTH,
  LAST_SORTIE_HEIGHT,
  TILE_LABEL_MAX_LINES,
  TILE_LABEL_MIN_FONT_PX,
  UPGRADE_DEFENCES_LABEL,
  LAST_SORTIE_LINE_BUDGET,
  axialToPixel,
  drawnHexSize,
  estimatedMonospaceWidth,
  fitHexTileLabel,
  hexCorners,
  sectionBodyHeight,
  sectionBodyWidth,
  sectionBudgetHeight,
  wrappedLineCount,
} from './hangarWar/hexMap';
import { SECTION_LINE_HEIGHT_EM } from './hangarWar/sectionPanel';
import { MineralChoiceScene } from './MineralChoiceScene';
import {
  MINI_BOSS_WHEEL_SCENE_KEY,
  MiniBossWheelScene,
} from './MiniBossWheelScene';
import { PlayScene } from './PlayScene';

/** A payload whose ring is the generated state of `ringIndex`. */
function ringPayload(ringIndex: 1 | 2): HangarWarPayload {
  return {
    ...createDefaultPayload(GENERATED_RINGS_SEED),
    ring: createRingState(ringIndex, GENERATED_RING_DEFINITIONS),
  };
}

/** A payload with one held hex whose defender carries run upgrades (C6). */
function upgradedHeldPayload(): HangarWarPayload {
  const payload = ringPayload(1);
  const hex = payload.ring.hexes.find(
    (candidate) => candidate.id === 'hex-r1-1',
  )!;
  hex.held = true;
  hex.bossDefeated = true;
  hex.defender = {
    hullId: 'hull-2',
    defenceRating: 14,
    bankedMinerals: 0,
    upgradeSnapshot: {
      weaponLevels: [{ id: 'spread', level: 1 }],
      powerUpLevels: [{ id: 'shield', level: 1 }],
      consumablePools: [{ id: 'shield', charges: 1 }],
    },
  };
  return payload;
}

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

const reuse = createReusableBoot();
afterAll(() => reuse.dispose());

/** A ring-1 payload with `hexId` held (and defended by a bot). */
function heldPayload(hexId: string): HangarWarPayload {
  const payload = ringPayload(1);
  const hex = payload.ring.hexes.find((entry) => entry.id === hexId);
  if (!hex) throw new Error(`no ring-1 hex ${hexId}`);
  hex.held = true;
  hex.defender = { hullId: 'hull-1', defenceRating: 7, bankedMinerals: 0 };
  return payload;
}

/** Dispatches a keydown through the scene keyboard plugin (as a user would). */
function press(scene: Phaser.Scene, key: string, shiftKey = false): void {
  scene.input.keyboard!.emit('keydown', {
    key,
    shiftKey,
    repeat: false,
    preventDefault: () => {},
  } as KeyboardEvent);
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

/** Every on-screen text joined together (legend/hint/tile assertions). */
function screenText(scene: Phaser.Scene): string {
  return scene.children.list
    .filter(
      (child): child is Phaser.GameObjects.Text =>
        child instanceof Phaser.GameObjects.Text,
    )
    .map((child) => child.text)
    .join('\n');
}

/**
 * Attack arrows and the left-hand attack-details panel
 * (AH-0MWEXI5460080WEI, parent AH-0MWDC3L9I008INDP).
 *
 * **TEST-FIRST.** The rolled-in report means the map draws one arrow per attack
 * in the carried between-sortie tick record and a LEFT-hand panel showing that
 * attack's numbers whenever the focused hex is either arrow endpoint. The
 * assertions were authored under Vitest's `it.fails` (the repo's
 * red-before/green-after convention, see `src/core/levelScaling.test.ts`) so
 * this suite stayed green on pre-change HEAD while pinning the post-change
 * contract; the renderer item (AH-0MWEXIHHK007H32A) drew the arrows and the
 * left panel and flipped them back to `it`. A leftover `it.fails` here would
 * fail loudly now that the change has landed.
 *
 * ## Pinned contract (the implementation items must match exactly)
 *
 * - `HexMapSceneData` gains `record?: FrontierTickRecord`; the model accepts
 *   it as `buildHexMapModel(payload, { record })` and publishes `arrows` plus
 *   `attackDetails` (see `src/core/hangarWar/hexIntel.test.ts`).
 * - `HexMapScene` gains `getArrows()` (the drawn arrows with their axial pixel
 *   endpoints), `getLeftPanelText()` and `isLeftPanelVisible()` test seams
 *   which pass the renderer's view straight through.
 * - The shared `renderHexMap` view gains `arrows: readonly HexMapArrow[]`
 *   (`{ key, hexId, attackerOriginId, from: {x,y}, to: {x,y} }`) and the left
 *   panel seams `getLeftPanelText()` / `isLeftPanelVisible()`. Arrows run from
 *   the attacker-origin hex's `axialToPixel` position to the attacked hex's.
 * - The left panel is keyed off the shared `FocusManager` like the right
 *   panel: it shows an attack's details for the attacked hex **and** for its
 *   attacker-origin hex, and hides for any hex involved in no attack. The
 *   right-hand intel panel is untouched.
 * - The record is transient launch data: re-entering the map without one
 *   draws no arrows and keeps the left panel hidden.
 */

/**
 * The scene seams this item pins. They now live on the shipped `HexMapScene`
 * (AH-0MWEXIHHK007H32A), so this is an alias — the seams must stay.
 */
type AttackAwareScene = HexMapScene;

/**
 * The model with the attack fields this test-first item pins. They now live on
 * the shipped `HexMapModel` (AH-0MWEXIAEQ004IT0R), so this is an alias.
 */
type AttackAwareModel = HexMapModel;

/**
 * A five-hex payload: two attacked hexes (both lost) with their unheld
 * attacker-origin neighbours, plus one hex involved in no attack.
 */
function attackPayload(): HangarWarPayload {
  const template = createDefaultPayload(424242);
  return {
    ...template,
    ring: {
      ringIndex: 1,
      hexes: [
        {
          id: 'hex-held',
          q: 1,
          r: 0,
          held: false,
          aggression: 3,
          defender: null,
          bossDefeated: true,
          grantedWeapon: null,
        },
        {
          id: 'hex-frontier',
          q: 0,
          r: 1,
          held: false,
          aggression: 3,
          defender: null,
          bossDefeated: false,
          grantedWeapon: null,
        },
        {
          id: 'hex-held-2',
          q: -1,
          r: 0,
          held: false,
          aggression: 2,
          defender: null,
          bossDefeated: false,
          grantedWeapon: null,
        },
        {
          id: 'hex-frontier-2',
          q: 0,
          r: -1,
          held: false,
          aggression: 2,
          defender: null,
          bossDefeated: false,
          grantedWeapon: null,
        },
        {
          id: 'hex-idle',
          q: 1,
          r: -1,
          held: false,
          aggression: 1,
          defender: null,
          bossDefeated: false,
          grantedWeapon: null,
        },
      ],
    },
  };
}

/** One resolved attack, as the frontier tick's record carries it. */
function recordAttack(
  overrides: Partial<HexDefenceRecord> = {},
): HexDefenceRecord {
  return {
    outcome: 'fell',
    defenderRating: 2,
    effectiveDefenderRating: 2,
    skillBonusTotal: 0,
    appliedSkills: [],
    attackingForce: 4,
    aggression: 3,
    aggressionMultiplierPercent: 145,
    jitterPercent: 6,
    attackStrength: 6,
    margin: -4,
    hexId: 'hex-held',
    attackerOriginId: 'hex-frontier',
    attackerOrigin: { q: 0, r: 1 },
    attackerType: null,
    source: 'frontier',
    ...overrides,
  };
}

/** The tick record carried onto the map: two resolved attacks. */
function attackRecord(
  overrides: Partial<FrontierTickRecord> = {},
): FrontierTickRecord {
  return {
    tick: 7,
    playerStrength: 2,
    aggressionBudget: 20,
    beatableCeiling: 2,
    deltas: [],
    rose: 0,
    fell: 0,
    hexIncome: 0,
    attacks: [
      recordAttack(),
      recordAttack({
        hexId: 'hex-held-2',
        attackerOriginId: 'hex-frontier-2',
        attackerOrigin: { q: 0, r: -1 },
      }),
    ],
    ...overrides,
  };
}

describe('HexMapScene', () => {
  let booted: BootedGame | null = null;

  /** Boots the scene and re-starts it with `data` (Phaser launch data). */
  async function bootMap(data?: object): Promise<HexMapScene> {
    booted = await reuse.boot([
      HexMapScene,
      PlayScene,
      HangarScene,
      BotUpgradeScene,
    ]);
    booted.game.scene.start(HEX_MAP_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(HEX_MAP_SCENE_KEY) as HexMapScene;
  }

  /**
   * Activates the config screen's `▶ DEPLOY` row — the step the map now hands
   * off to instead of starting `PlayScene` itself (AH-0MWMT4S5U001EGDF).
   */
  function deployFromConfig(): void {
    const hangar = booted!.game.scene.getScene(
      HANGAR_SCENE_KEY,
    ) as HangarScene;
    const row = hangar.getRows().find((entry) => entry.key === 'deploy');
    expect(row, 'the config screen has no ▶ DEPLOY row').toBeDefined();
    row!.text.emit('pointerdown');
  }

  it('boots with the hangar at the centre and the ring around it', async () => {
    const scene = await bootMap({ payload: ringPayload(1), storage: null });

    expect(scene.sys.isActive()).toBe(true);
    findTextStartingWith(scene, HEX_MAP_TITLE);
    findTextStartingWith(scene, HEX_MAP_HINT);
    // The hangar marker sits at the map's centre, naming the current ring.
    findTextStartingWith(scene, 'HANGAR\nR1');

    expect(scene.getModel().ringLine).toBe('RING 1 — 0/6 HEXES HELD');
    expect(scene.getModel().hangarLine).toContain('HANGAR');
  });

  it('renders the known-ahead intel for every hex before deployment', async () => {
    const scene = await bootMap({ payload: ringPayload(1), storage: null });
    const model = scene.getModel();

    expect(model.hexes).toHaveLength(6);
    expect(scene.getRows().map((row) => row.key)).toEqual([
      ...model.hexes.map((hex) => hex.key),
      HEX_MAP_HANGAR_ROW_KEY,
    ]);

    for (const intel of model.hexes) {
      const row = scene.getRows().find((entry) => entry.key === intel.key)!;
      // The tile carries aggression + ownership marker first, coordinates on
      // their own second line; ownership is also readable without colour.
      // Authored variety tags (`✦ CONTRACT`, `▣ CACHE`) may follow below.
      expect(row.label.split('\n').slice(0, 2)).toEqual([
        `AGG ${intel.aggression} ${UNHELD_TILE_MARKER}`,
        `(${intel.q},${intel.r})`,
      ]);
      // The rendered text object is the label's first line (the aggression
      // badge); the coordinates render as the smaller line below it.
      expect(row.text.text).toBe(row.label.split('\n')[0]);
      expect(scene.children.list).toContain(row.text);
    }

    // The full intel block moved off the tiles into the detail panel, which
    // follows focus: the default focus is the attract bot's weakest hex.
    expect(scene.getPanelKey()).toBe(model.defaultFocusKey);
    const panelHex = model.hexes.find(
      (hex) => hex.key === model.defaultFocusKey,
    )!;
    const panel = scene.getPanelText();
    expect(panel).toContain(panelHex.id);
    expect(panel).toContain(panelHex.boss!);
    // Every authored weapon carries its combat glyph (AH-0MWL8965R008K588), so
    // the joined list is asserted by title plus each weapon name.
    expect(panel).toContain('WEAKNESSES:');
    for (const weakness of panelHex.weaknesses) {
      expect(panel).toContain(weakness);
    }
    expect(panel).toContain(`GRANT: ${panelHex.grants}`);
    expect(panel).toContain(`AGGRESSION: ${panelHex.aggression}`);

    // A concrete generated hex: ring 1's easiest (the default focus), its
    // boss and its grant all reachable through the panel.
    const weakestDefinition = [...GENERATED_RING_DEFINITIONS]
      .filter((definition) => definition.ringIndex === 1)
      .sort(
        (a, b) => a.baseAggression - b.baseAggression || (a.id < b.id ? -1 : 1),
      )[0];
    const easiest = scene
      .getRows()
      .find((row) => row.key === `hex:${weakestDefinition.id}`)!;
    expect(easiest.label.split('\n').slice(0, 2)).toEqual([
      `AGG ${weakestDefinition.baseAggression} ${UNHELD_TILE_MARKER}`,
      `(${weakestDefinition.q},${weakestDefinition.r})`,
    ]);
    expect(panel).toContain(weakestDefinition.boss);
    expect(panel).toContain(
      `WEAKNESSES: ${weakestDefinition.weaknesses.join(', ')}`,
    );
    expect(panel).toContain(`GRANT: ${weakestDefinition.grants}`);
  });

  it(
    'renders no tile for a hidden hex (the reveal is adjacency-only)',
    async () => {
      const payload = ringPayload(2);
      const scene = await bootMap({ payload, storage: null });
      const model = scene.getModel();

      // The full stored ring is still published (reveal is progressive, not
      // removal — epic AC6)…
      expect(model.hexes).toHaveLength(12);
      expect(model.hexes.map((hex) => hex.id)).toEqual(
        payload.ring.hexes.map((hex) => hex.id),
      );
      // …but with no held ring-1 hex, no ring-2 hex shares an edge with the
      // hangar, so no hex tile is drawn: only the hangar row remains.
      expect(model.hexes.every((hex) => !hex.displayed)).toBe(true);
      expect(scene.getRows().map((row) => row.key)).toEqual([
        HEX_MAP_HANGAR_ROW_KEY,
      ]);
      const rendered = screenText(scene);
      for (const hex of model.hexes) {
        // No stored hex renders a tile, so its axial coordinates never appear
        // (the legend's generic `(q,r)` line is not a specific pair).
        expect(rendered).not.toContain(`(${hex.q},${hex.r})`);
      }

      // A hidden hex is unreachable by focus and by the attract bot.
      expect(scene.focusRow('hex:hex-r2-12')).toBe(false);
      expect(scene.getFocusedKey()).toBe(HEX_MAP_HANGAR_ROW_KEY);
      expect(model.attractHexId).toBeNull();
    },
  );

  it(
    'reveals ring-2 neighbours progressively once a ring-1 neighbour is held',
    async () => {
      // Hold ring-1 hex-r1-2; its generated ring-2 neighbours become displayed
      // and deployable while the other nine ring-2 hexes stay hidden.
      const heldDefinition = findGeneratedRingDefinition('hex-r1-2')!;
      const neighbourIds = GENERATED_RING_DEFINITIONS.filter(
        (definition) =>
          definition.ringIndex === 2 && areNeighbours(definition, heldDefinition),
      ).map((definition) => definition.id);
      const ring1 = createRingState(1, GENERATED_RING_DEFINITIONS);
      const held = ring1.hexes.find((hex) => hex.id === 'hex-r1-2')!;
      const payload: HangarWarPayload = {
        ...ringPayload(2),
        ring: {
          ringIndex: 2,
          hexes: [
            {
              ...held,
              held: true,
              defender: {
                hullId: 'hull-1',
                defenceRating: 7,
                bankedMinerals: 0,
              },
            },
            ...ringPayload(2).ring.hexes,
          ],
        },
      };
      const scene = await bootMap({ payload, storage: null });
      const model = scene.getModel();
      const hexRows = scene
        .getRows()
        .filter((row) => row.key.startsWith('hex:'));

      // Exactly the held ring-1 hex and its revealed ring-2 neighbours are
      // drawn; a hidden ring-2 hex has no tile and no focusable row.
      expect(new Set(hexRows.map((row) => row.key))).toEqual(
        new Set(['hex:hex-r1-2', ...neighbourIds.map((id) => `hex:${id}`)]),
      );
      expect(model.hexes).toHaveLength(13);
      expect(model.ringLine).toBe('RING 2 — 1/13 HEXES HELD');
      const hidden = model.hexes.filter((hex) => !hex.displayed);
      expect(hidden).toHaveLength(9);
      const hiddenDefinition = GENERATED_RING_DEFINITIONS.find(
        (definition) =>
          definition.ringIndex === 2 && !neighbourIds.includes(definition.id),
      )!;
      expect(hidden.map((hex) => hex.id)).toContain(hiddenDefinition.id);

      // Owned-hex selection: the held ring-1 hex is selectable (focusable).
      expect(scene.focusRow('hex:hex-r1-2')).toBe(true);
      // A hidden ring-2 hex is not focusable even though it is still stored.
      expect(scene.focusRow('hex:hex-r2-1')).toBe(false);
    },
  );

  it('opens the config screen pre-targeted at the focused hex, then deploys there', async () => {
    const payload = ringPayload(1);
    const scene = await bootMap({ payload, storage: null });
    const weakest = pickAttractHex(payload)!;

    expect(scene.focusRow(`hex:${weakest}`)).toBe(true);
    scene.activateFocused();
    await advanceGame(booted!.game, 350);

    // The map starts no battle: it opens the ship-config (hangar) screen for
    // the chosen hex (AH-0MWMT4S5U001EGDF, parent AH-0MWMRWCY2001HWGR AC1).
    expect(booted!.game.scene.isActive('PlayScene')).toBe(false);
    expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(true);
    const hangar = booted!.game.scene.getScene(
      HANGAR_SCENE_KEY,
    ) as HangarScene;
    expect(hangar.getModel().deployRow.hexId).toBe(weakest);

    // The config screen's ▶ DEPLOY launches the shipped deployment at the
    // carried target.
    deployFromConfig();
    await advanceGame(booted!.game, 350);

    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isHangarWarRun()).toBe(true);
    const deployment = play.getHangarWarDeployment()!;
    const weakestDefinition = findGeneratedRingDefinition(weakest)!;
    expect(deployment.hexId).toBe(weakest);
    // The deployment's aggression and level come from the generated target.
    expect(deployment.aggression).toBe(weakestDefinition.baseAggression);
    expect(deployment.startLevel).toBe(
      hexAggressionLevel(weakestDefinition.baseAggression),
    );
  });

  it('opens the config screen from a pointer click on a hex tile', async () => {
    const scene = await bootMap({ payload: ringPayload(1), storage: null });
    const row = scene.getRows().find((entry) => entry.key === 'hex:hex-r1-3')!;

    row.text.emit('pointerdown');
    await advanceGame(booted!.game, 350);

    // A hex activation is a target choice, not a launch: the config screen
    // opens for that hex and carries it into its ▶ DEPLOY row.
    expect(booted!.game.scene.isActive('PlayScene')).toBe(false);
    expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(true);
    const hangar = booted!.game.scene.getScene(
      HANGAR_SCENE_KEY,
    ) as HangarScene;
    expect(hangar.getModel().deployRow.hexId).toBe('hex-r1-3');

    deployFromConfig();
    await advanceGame(booted!.game, 350);
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.getHangarWarDeployment()!.hexId).toBe('hex-r1-3');
  });

  it('keeps the hangar one click away with no carried target', async () => {
    const payload = ringPayload(1);
    // A hand-picked loadout keeps the hangar's open-time auto-fit
    // (AH-0MWOWEPO2004B0MR) from rewriting the payload, so the hand-off can be
    // asserted byte-for-byte.
    payload.hangar.activeLoadout.startingWeapons = ['spread'];
    const scene = await bootMap({ payload, storage: null });

    expect(scene.focusRow(HEX_MAP_HANGAR_ROW_KEY)).toBe(true);
    scene.activateFocused();
    await advanceGame(booted!.game, 250);

    expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(true);
    const hangar = booted!.game.scene.getScene(HANGAR_SCENE_KEY) as HangarScene;
    // The same war state the map showed is handed to the hangar.
    expect(hangar.getPayload()).toEqual(payload);
    // The ◀ HANGAR row carries no target, so ▶ DEPLOY keeps the shipped
    // default: the weakest unheld hex (AH-0MWMT4S5U001EGDF AC3).
    expect(hangar.getModel().deployRow.hexId).toBe(pickAttractHex(payload));
  });

  it(
    'keeps owned hexes selectable and opens the bot-upgrade screen on activation',
    async () => {
      const payload = ringPayload(1);
      for (const hex of payload.ring.hexes) {
        hex.held = true;
        hex.defender = {
          hullId: 'hull-1',
          defenceRating: 9,
          bankedMinerals: 0,
        };
      }
      const scene = await bootMap({ payload, storage: null });
      const rows = scene.getRows();

      expect(scene.getModel().ringLine).toContain('SECURED');
      // A secured ring has nothing to deploy at…
      expect(
        rows
          .filter((row) => row.key.startsWith('hex:'))
          .every((row) => !row.actionable),
      ).toBe(true);

      // …yet owned-hex selection still works: a held hex is focusable and the
      // detail panel shows its full intel (contract AC5).
      expect(scene.focusRow('hex:hex-r1-1')).toBe(true);
      expect(scene.getFocusedKey()).toBe('hex:hex-r1-1');
      expect(scene.getPanelKey()).toBe('hex:hex-r1-1');
      const panel = scene.getPanelText();
      expect(panel).toContain('hex-r1-1');
      expect(panel).toContain('HELD');
      expect(panel).toContain(findGeneratedRingDefinition('hex-r1-1')!.boss);

      // Activating an owned hex never deploys. Now that a held defender can be
      // strengthened (AH-0MWH48IEG00929GQ), it opens the bot-upgrade screen.
      scene.activateFocused();
      await advanceGame(booted!.game, 350);
      expect(booted!.game.scene.isActive('PlayScene')).toBe(false);
      expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(false);
      expect(booted!.game.scene.isActive(BOT_UPGRADE_SCENE_KEY)).toBe(true);
    },
  );

  it('shows a defender’s stored upgrade breakdown in the detail panel (C6)', async () => {
    const scene = await bootMap({ payload: upgradedHeldPayload(), storage: null });

    expect(scene.focusRow('hex:hex-r1-1')).toBe(true);
    const panel = scene.getPanelText();
    // Beside the existing hull line, the panel shows the derived
    // armour/firepower/systems and the upgrade rating contribution — the same
    // numbers the report and the gym render through the shared model.
    expect(panel).toContain('DEFENDER: hull-2 (14)');
    expect(panel).toContain('upgrade armour 2 · firepower 1 · systems 0 (+8)');
  });

  it('renders the generated ring for a fresh war and loads an injected store', async () => {
    const fresh = await bootMap({ payload: createDefaultPayload(0), storage: null });
    expect(fresh.getModel().hexes).toHaveLength(6);
    expect(fresh.getModel().hexes.every((hex) => !hex.held)).toBe(true);

    const stored = ringPayload(2);
    const storage: HangarWarStorage & { entries: Map<string, string> } = {
      entries: new Map([[HANGAR_WAR_STORAGE_KEY, JSON.stringify(stored)]]),
      getItem(key) {
        return this.entries.get(key) ?? null;
      },
      setItem(key, value) {
        this.entries.set(key, value);
      },
      removeItem(key) {
        this.entries.delete(key);
      },
    };
    const loaded = await bootMap({ storage });
    expect(loaded.getModel().hexes).toHaveLength(12);
    expect(loaded.getModel().ringIndex).toBe(2);
    expect(loadHangarWarPayload(storage)?.ring.ringIndex).toBe(2);
  });

  it('never mutates the injected payload and matches the pure model', async () => {
    const payload = ringPayload(1);
    const before = JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
    const scene = await bootMap({ payload, storage: null });

    expect(scene.getPayload()).toEqual(before);
    expect(scene.getModel()).toEqual(
      buildHexMapModel(payload, { definitions: GENERATED_RING_DEFINITIONS }),
    );
    scene.getPayload().ring.hexes[0].held = true;
    expect(scene.getPayload().ring.hexes[0].held).toBe(false);
  });

  // ── Hangar Map UX: CVD-safe encoding, owned-hex selection, grid arrows ──
  // (AH-0MWEWYT79001D3A1 — see the pinned contract in this file's header.)

  it(
    'encodes ownership with the CVD-safe pair plus a non-colour discriminator',
    async () => {
      const scene = await bootMap({
        payload: heldPayload('hex-r1-2'),
        storage: null,
      });
      const rows = scene.getRows();
      const heldRow = rows.find((row) => row.key === 'hex:hex-r1-2')!;
      const unheldRow = rows.find((row) => row.key === 'hex:hex-r1-3')!;

      // Non-colour discriminator: filled marker = held, hollow = unheld. The
      // aggression badge + marker lead the label; coordinates sit below.
      expect(heldRow.label.split('\n').slice(0, 2)).toEqual([
        expect.stringMatching(/^AGG \d+ ●$/),
        `(${findGeneratedRingDefinition('hex-r1-2')!.q},${findGeneratedRingDefinition('hex-r1-2')!.r})`,
      ]);
      expect(heldRow.label).toContain(HELD_TILE_MARKER);
      expect(heldRow.label).not.toContain(UNHELD_TILE_MARKER);
      expect(unheldRow.label).toContain(UNHELD_TILE_MARKER);
      // The rendered text object is the aggression badge line; the coordinates
      // are the smaller second line (pinned by the layout test below).
      expect(heldRow.text.text).toBe(heldRow.label.split('\n')[0]);
      expect(unheldRow.text.text).toBe(unheldRow.label.split('\n')[0]);

      // CVD-safe pair (producer Q2 = b): held text is blue-dominant and unheld
      // text orange-dominant — ownership never relies on red/green.
      const held = colourOf(heldRow.text);
      const unheld = colourOf(unheldRow.text);
      expect(held.b).toBeGreaterThan(held.r);
      expect(held.b).toBeGreaterThan(held.g);
      expect(unheld.r).toBeGreaterThan(unheld.b);
      expect(unheld.r).toBeGreaterThanOrEqual(unheld.g);
      expect(heldRow.text.style.color).not.toBe(unheldRow.text.style.color);

      // The legend spells out the coordinates and the CVD-safe encoding, so a
      // player can read the map without relying on colour.
      const legend = screenText(scene);
      expect(legend).toContain('(q,r)');
      expect(legend.toLowerCase()).toContain('blue');
      expect(legend.toLowerCase()).toContain('orange');
    },
  );

  it(
    'renders coordinates below the aggression badge at a smaller size',
    async () => {
      const scene = await bootMap({ payload: ringPayload(1), storage: null });
      const definition = findGeneratedRingDefinition('hex-r1-2')!;
      const row = scene
        .getRows()
        .find((entry) => entry.key === 'hex:hex-r1-2')!;

      // The aggression badge + ownership marker lead the tile label (the
      // readable tile size)…
      expect(row.label.split('\n').slice(0, 2)).toEqual([
        `AGG ${definition.baseAggression} ${UNHELD_TILE_MARKER}`,
        `(${definition.q},${definition.r})`,
      ]);
      expect(row.text.text).toBe(
        `AGG ${definition.baseAggression} ${UNHELD_TILE_MARKER}`,
      );
      expect(row.text.style.fontSize).toBe('14px');

      // …and the axial coordinates render below it on their own line in a
      // smaller font (producer review AH-0MWDBI33V003QQ3U, 2026-11-15).
      const coords = scene.children.list.find(
        (child): child is Phaser.GameObjects.Text =>
          child instanceof Phaser.GameObjects.Text &&
          child.text.split('\n')[0] === `(${definition.q},${definition.r})` &&
          child !== row.text,
      );
      expect(
        coords,
        'no coordinates text below the aggression badge',
      ).toBeDefined();
      expect(coords!.style.fontSize).toBe('10px');
      expect(coords!.y).toBeGreaterThan(row.text.y);

      // The coordinates keep the same CVD-safe ownership colour as the badge —
      // unheld is the orange pair (r > b), never red/green.
      expect(colourOf(coords!)).toEqual(colourOf(row.text));
      const body = colourOf(coords!);
      expect(body.r).toBeGreaterThan(body.b);
    },
  );

  /** The rendered tile-label Text objects around a tile centre, top to bottom. */
  function tileLabelTexts(
    scene: Phaser.Scene,
    center: { readonly x: number; readonly y: number },
  ): Phaser.GameObjects.Text[] {
    return scene.children.list
      .filter(
        (child): child is Phaser.GameObjects.Text =>
          child instanceof Phaser.GameObjects.Text &&
          Math.abs(child.x - center.x) < 0.01 &&
          Math.abs(child.y - center.y) < 40,
      )
      .sort((a, b) => a.y - b.y);
  }

  it(
    'fits every ring-2 tile label inside its hex and never overlaps a line',
    async () => {
      // Hold all of ring 1 so the whole generated ring-2 payload is displayed.
      const ring1 = createRingState(1, GENERATED_RING_DEFINITIONS);
      const heldRing1 = ring1.hexes.map((hex) => ({
        ...hex,
        held: true,
        defender: { hullId: 'hull-1', defenceRating: 7, bankedMinerals: 0 },
      }));
      const payload: HangarWarPayload = {
        ...ringPayload(2),
        ring: {
          ringIndex: 2,
          hexes: [...heldRing1, ...ringPayload(2).ring.hexes],
        },
      };
      const scene = await bootMap({ payload, storage: null });
      const model = scene.getModel();
      const displayed = model.hexes.filter((hex) => hex.displayed);
      expect(displayed.length).toBe(18);
      // The longest ring-2 label (`★ SPECIAL NOW` + `↻ SUMMONER`) is displayed.
      expect(displayed.some((hex) => hex.tileLabel.includes('★ SPECIAL NOW'))).toBe(
        true,
      );

      for (const hex of displayed) {
        const row = scene.getRows().find((entry) => entry.key === hex.key)!;
        const center = axialToPixel(hex.q, hex.r);
        const texts = tileLabelTexts(scene, center);
        const expected = fitHexTileLabel(hex.tileLabel);

        // The rendered lines are the fitted layout: same text/size/offset.
        expect(texts).toHaveLength(expected.lines.length);
        expect(texts.length).toBeLessThanOrEqual(TILE_LABEL_MAX_LINES);
        expected.lines.forEach((line, index) => {
          expect(texts[index].text).toBe(line.text);
          expect(texts[index].style.fontSize).toBe(`${line.fontSizePx}px`);
          expect(texts[index].y).toBeCloseTo(center.y + line.y, 6);
        });
        // The row's head is still the first rendered line.
        expect(row.text).toBe(texts[0]);
        expect(row.label).toBe(hex.tileLabel);

        // Each rendered line fits the usable width at its rendered font size.
        for (const text of texts) {
          const fontSizePx = Number.parseInt(String(text.style.fontSize), 10);
          expect(fontSizePx).toBeGreaterThanOrEqual(TILE_LABEL_MIN_FONT_PX);
          expect(
            estimatedMonospaceWidth(text.text, fontSizePx),
            text.text,
          ).toBeLessThanOrEqual(HEX_TILE_USABLE_WIDTH);
        }

        // Consecutive bands are disjoint with ≥ 1 px separation, and the
        // whole block is vertically centred inside the hexagon's usable box.
        const half = (text: Phaser.GameObjects.Text): number =>
          (Number.parseInt(String(text.style.fontSize), 10) *
            SECTION_LINE_HEIGHT_EM) /
          2;
        for (let index = 1; index < texts.length; index += 1) {
          expect(
            texts[index].y - half(texts[index]) -
              (texts[index - 1].y + half(texts[index - 1])),
          ).toBeGreaterThanOrEqual(1 - 1e-6);
        }
        const top = texts[0].y - half(texts[0]);
        const bottom = texts[texts.length - 1].y + half(texts[texts.length - 1]);
        expect((top + bottom) / 2).toBeCloseTo(center.y, 6);
        expect(bottom - top).toBeLessThanOrEqual(HEX_TILE_USABLE_HEIGHT);
      }
    },
  );

  it(
    'caps a worst-case tile label and keeps the dropped tags in the detail panel',
    async () => {
      // The model's worst case: head + coordinates + all four tag kinds
      // (special mission, contract, personality and cache landmark) on one
      // ring-1 hex.
      const definitions = GENERATED_RING_1.map((definition) =>
        definition.id === 'hex-r1-2'
          ? {
              ...definition,
              isSpecialMission: true,
              grants: 'hull-3',
              contract: {
                objective: 'Crack the ember nest and hold the hex',
                bonusSalvage: 80,
                bonusCores: 1,
              },
              personality: 'summoner' as const,
              landmark: 'cache' as const,
            }
          : definition,
      );
      const scene = await bootMap({
        payload: ringPayload(1),
        definitions,
        storage: null,
      });
      const hex = scene.getModel().hexes.find((entry) => entry.id === 'hex-r1-2')!;
      const rawLines = hex.tileLabel.split('\n');
      // Head, coordinates and four tag lines = the model's six-line worst case.
      expect(rawLines).toHaveLength(6);
      expect(rawLines.some((line) => line.startsWith('★ SPECIAL'))).toBe(true);
      expect(rawLines).toContain('✦ CONTRACT');
      expect(rawLines).toContain('↻ SUMMONER');
      expect(rawLines).toContain('▣ CACHE');

      const row = scene.getRows().find((entry) => entry.key === hex.key)!;
      // The row seam still exposes the full label for tooltips/tests.
      expect(row.label).toBe(hex.tileLabel);
      const center = axialToPixel(hex.q, hex.r);
      const texts = tileLabelTexts(scene, center);
      expect(texts).toHaveLength(TILE_LABEL_MAX_LINES);
      // The last kept line carries the ellipsis marker for the dropped tags.
      expect(texts[TILE_LABEL_MAX_LINES - 1].text.endsWith('…')).toBe(true);
      expect(texts.map((text) => text.text).join('\n')).not.toContain(
        '↻ SUMMONER',
      );
      expect(texts.map((text) => text.text).join('\n')).not.toContain(
        '▣ CACHE',
      );

      // The focused hex's detail panel still carries the full tag list.
      expect(scene.focusRow(hex.key)).toBe(true);
      const panel = scene.getPanelText();
      expect(panel).toContain('SPECIAL MISSION');
      expect(panel).toContain('CONTRACT');
      expect(panel).toContain('PERSONALITY: summoner');
      expect(panel).toContain('LANDMARK: CACHE');
    },
  );

  it(
    "shows a held hex's full intel when focused and never deploys from it",
    async () => {
      const scene = await bootMap({
        payload: heldPayload('hex-r1-2'),
        storage: null,
      });

      // Owned-hex selection: focusing the held hex shows its full intel.
      expect(scene.focusRow('hex:hex-r1-2')).toBe(true);
      expect(scene.getFocusedKey()).toBe('hex:hex-r1-2');
      expect(scene.getPanelKey()).toBe('hex:hex-r1-2');
      const panel = scene.getPanelText();
      const definition = findGeneratedRingDefinition('hex-r1-2')!;
      expect(panel).toContain('hex-r1-2');
      expect(panel).toContain('HELD');
      expect(panel).toContain(definition.boss);
      expect(panel).toContain(
        `WEAKNESSES: ${definition.weaknesses.join(', ')}`,
      );
      expect(panel).toContain(`GRANT: ${definition.grants}`);
      expect(panel).toContain('DEFENDER: hull-1');

      // Activating an owned hex never deploys: it opens the bot-upgrade screen
      // for the defender (AH-0MWH48IEG00929GQ).
      scene.activateFocused();
      await advanceGame(booted!.game, 350);
      expect(booted!.game.scene.isActive('PlayScene')).toBe(false);
      expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(false);
      expect(booted!.game.scene.isActive(BOT_UPGRADE_SCENE_KEY)).toBe(true);

      // Back to the map (the bot-upgrade screen's back row), then an unheld
      // displayed hex opens the config screen for it; its ▶ DEPLOY then
      // launches the deployment at that hex.
      (booted!.game.scene.getScene(BOT_UPGRADE_SCENE_KEY) as BotUpgradeScene).openMap();
      await advanceGame(booted!.game, 350);
      const backOnMap = booted!.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as HexMapScene;
      expect(backOnMap.focusRow('hex:hex-r1-3')).toBe(true);
      backOnMap.activateFocused();
      await advanceGame(booted!.game, 350);
      expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(true);
      const hangar = booted!.game.scene.getScene(
        HANGAR_SCENE_KEY,
      ) as HangarScene;
      expect(hangar.getModel().deployRow.hexId).toBe('hex-r1-3');
      deployFromConfig();
      await advanceGame(booted!.game, 350);
      expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
      const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
      expect(play.getHangarWarDeployment()!.hexId).toBe('hex-r1-3');
    },
  );

  it(
    'moves focus spatially with the arrow keys and reaches the hangar row',
    async () => {
      const scene = await bootMap({ payload: ringPayload(1), storage: null });
      const model = scene.getModel();

      // Ring 1's spatial columns (pointy-top layout, the hangar folded in as
      // the bottom row of every column) come from the pure model.
      expect(model.gridColumns).toEqual([
        ['hex:hex-r1-4', HEX_MAP_HANGAR_ROW_KEY],
        ['hex:hex-r1-3', 'hex:hex-r1-5', HEX_MAP_HANGAR_ROW_KEY],
        ['hex:hex-r1-2', 'hex:hex-r1-6', HEX_MAP_HANGAR_ROW_KEY],
        ['hex:hex-r1-1', HEX_MAP_HANGAR_ROW_KEY],
      ]);

      // ArrowLeft/ArrowRight move across columns, not through reading order.
      expect(scene.focusRow('hex:hex-r1-3')).toBe(true);
      press(scene, 'ArrowRight');
      expect(scene.getFocusedKey()).toBe('hex:hex-r1-2');
      press(scene, 'ArrowLeft');
      expect(scene.getFocusedKey()).toBe('hex:hex-r1-3');

      // ArrowDown/ArrowUp move within the current column (wrapping).
      press(scene, 'ArrowDown');
      expect(scene.getFocusedKey()).toBe('hex:hex-r1-5');
      press(scene, 'ArrowDown');
      expect(scene.getFocusedKey()).toBe(HEX_MAP_HANGAR_ROW_KEY);
      press(scene, 'ArrowUp');
      expect(scene.getFocusedKey()).toBe('hex:hex-r1-5');

      // Horizontal navigation wraps at the outer columns (clamping the row).
      expect(scene.focusRow('hex:hex-r1-1')).toBe(true); // last column
      press(scene, 'ArrowRight');
      expect(scene.getFocusedKey()).toBe('hex:hex-r1-4'); // first column

      // The hangar row is arrow-reachable from every column: it is the bottom
      // row, so ArrowUp from a column's top row wraps onto it.
      for (const column of model.gridColumns) {
        expect(scene.focusRow(column[0])).toBe(true);
        press(scene, 'ArrowUp');
        expect(scene.getFocusedKey()).toBe(HEX_MAP_HANGAR_ROW_KEY);
      }

      // The bottom hint line describes both navigation models (AC5): arrows
      // move spatially and Tab keeps its linear cycling.
      const hint = HEX_MAP_HINT.toLowerCase();
      expect(hint).toContain('spatial');
      expect(hint).toContain('tab');
      expect(hint).toContain('linear');
      expect(findTextStartingWith(scene, HEX_MAP_HINT)).toBeDefined();
    },
  );

  it('keeps Tab and Shift+Tab on the linear reading order', async () => {
    const scene = await bootMap({ payload: ringPayload(1), storage: null });
    const order = scene.getRows().map((row) => row.key);

    expect(scene.focusRow(order[0])).toBe(true);
    press(scene, 'Tab');
    expect(scene.getFocusedKey()).toBe(order[1]);
    press(scene, 'Tab', true);
    expect(scene.getFocusedKey()).toBe(order[0]);
    // Shift+Tab from the first row wraps to the last (the hangar row).
    press(scene, 'Tab', true);
    expect(scene.getFocusedKey()).toBe(order.at(-1));
  });

  // ── Attack arrows and the left-hand attack panel (AH-0MWEXI5460080WEI) ──

  it(
    'draws one arrow per attack from the origin hex to the attacked hex',
    async () => {
      const payload = attackPayload();
      const scene = (await bootMap({
        payload,
        record: attackRecord(),
        storage: null,
      })) as AttackAwareScene;
      const arrows = scene.getArrows?.();

      // One arrow per `record.attacks[]` entry, in the record's order.
      expect(arrows).toHaveLength(2);
      expect(
        arrows!.map((arrow) => [arrow.hexId, arrow.attackerOriginId]),
      ).toEqual([
        ['hex-held', 'hex-frontier'],
        ['hex-held-2', 'hex-frontier-2'],
      ]);

      // Each arrow runs from the attacker-origin hex's axial pixel to the
      // attacked hex's — the arrows join the axial tile centres
      // (`axialToPixel(q, r)`). The head text is no longer the tile centre
      // since the block is vertically centred (AH-0MY1JEXUE00392DT), so the
      // tile centre is read from the model's own axial coordinates.
      const tilePixels = (
        hexId: string,
      ): { readonly x: number; readonly y: number } => {
        const row = scene.getRows().find((entry) => entry.key === `hex:${hexId}`);
        expect(row, `no rendered tile for ${hexId}`).toBeDefined();
        const hex = scene.getModel().hexes.find((entry) => entry.id === hexId);
        expect(hex, `no model hex for ${hexId}`).toBeDefined();
        return axialToPixel(hex!.q, hex!.r);
      };
      for (const arrow of arrows!) {
        expect({ x: arrow.from.x, y: arrow.from.y }).toEqual(
          tilePixels(arrow.attackerOriginId),
        );
        expect({ x: arrow.to.x, y: arrow.to.y }).toEqual(
          tilePixels(arrow.hexId),
        );
      }

      // The fed pure model is the arrow source — never a scene-local rule.
      expect(
        (scene.getModel() as AttackAwareModel).arrows?.map(
          (arrow) => arrow.attackerOriginId,
        ),
      ).toEqual(['hex-frontier', 'hex-frontier-2']);
    },
  );

  it(
    'shows the attack\'s details in the highlight-hex section for both arrow endpoints',
    async () => {
      const payload = attackPayload();
      const record = attackRecord();
      const scene = (await bootMap({
        payload,
        record,
        storage: null,
      })) as AttackAwareScene;
      const row = buildDefenceReport(payload, record).rows[0];

      // The attacked hex: the panel shows the tick's own numbers.
      expect(scene.focusRow('hex:hex-held')).toBe(true);
      expect(scene.isLeftPanelVisible?.()).toBe(true);
      const attackedText = scene.getLeftPanelText?.() ?? '';
      expect(attackedText).toContain(row.label);
      expect(attackedText).toContain('(1, 0) — FELL');
      expect(attackedText).toContain('atk 4 × AGG 3');
      expect(attackedText).toContain('= 6 vs bot 2');
      expect(attackedText).toContain('margin -4');
      expect(attackedText).toContain('retake: strike (0, 1)');

      // The attacker-origin hex: the SAME attack's details (one attack, two
      // endpoints), not a second, re-derived view.
      expect(scene.focusRow('hex:hex-frontier')).toBe(true);
      expect(scene.isLeftPanelVisible?.()).toBe(true);
      expect(scene.getLeftPanelText?.() ?? '').toBe(attackedText);

      // The right-hand intel panel stays the focused hex's own intel.
      expect(scene.getPanelKey()).toBe('hex:hex-frontier');
      expect(scene.getPanelText()).toContain('hex-frontier');
    },
  );

  it(
    'shows a defending bot\'s skill line in the rolled-in attack panel (AH-0MVWZYJ740037EZ1)',
    async () => {
      const payload = attackPayload();
      const record = attackRecord({
        attacks: [
          recordAttack({
            outcome: 'held',
            defenderRating: 2,
            effectiveDefenderRating: 7,
            skillBonusTotal: 5,
            appliedSkills: [
              {
                id: 'maw-warded',
                name: 'Maw-warded',
                bossType: 'maw-of-ashes',
                bonus: 5,
              },
            ],
            attackerType: 'maw-of-ashes',
            margin: 1,
          }),
        ],
      });
      const scene = (await bootMap({
        payload,
        record,
        storage: null,
      })) as AttackAwareScene;

      expect(scene.focusRow('hex:hex-held')).toBe(true);
      expect(scene.isLeftPanelVisible?.()).toBe(true);
      const text = scene.getLeftPanelText?.() ?? '';

      // The rolled-in report is the row label, so the skill line — the numbers
      // that decided the hold — reach the screen, not just the model.
      expect(text).toContain('skill Maw-warded +5 vs maw-of-ashes');
      expect(text).toContain('bot 7');
      expect(text).toContain('vs bot 2');
      expect(text).toBe(buildDefenceReport(payload, record).rows[0].label);
    },
  );

  it(
    'hides the left panel for an uninvolved hex and leaves the right panel unchanged',
    async () => {
      const payload = attackPayload();
      const withRecord = (await bootMap({
        payload,
        record: attackRecord(),
        storage: null,
      })) as AttackAwareScene;

      expect(withRecord.focusRow('hex:hex-idle')).toBe(true);
      expect(withRecord.isLeftPanelVisible?.()).toBe(false);
      expect(withRecord.getLeftPanelText?.() ?? '').toBe('');

      const rightWith = withRecord.getPanelText();
      expect(withRecord.getPanelKey()).toBe('hex:hex-idle');
      expect(rightWith).toContain('hex-idle');
      expect(rightWith).toContain('AGGRESSION: 1');

      // The right-hand intel panel is not a function of the record: entering
      // the map without one shows exactly the same intel for the same hex.
      const withoutRecord = (await bootMap({
        payload,
        storage: null,
      })) as AttackAwareScene;
      expect(withoutRecord.focusRow('hex:hex-idle')).toBe(true);
      expect(withoutRecord.getPanelKey()).toBe('hex:hex-idle');
      expect(withoutRecord.getPanelText()).toBe(rightWith);
      expect(withoutRecord.isLeftPanelVisible?.()).toBe(false);
    },
  );

  it('draws no arrows and no left panel for a quiet tick', async () => {
    const scene = (await bootMap({
      payload: attackPayload(),
      record: attackRecord({ attacks: [] }),
      storage: null,
    })) as AttackAwareScene;

    expect(scene.getArrows?.()).toEqual([]);
    expect(scene.focusRow('hex:hex-held')).toBe(true);
    expect(scene.isLeftPanelVisible?.()).toBe(false);
    expect(scene.getLeftPanelText?.() ?? '').toBe('');
  });

  it(
    're-entering the map without a record draws no arrows and keeps the left panel hidden',
    async () => {
      const payload = attackPayload();
      const scene = (await bootMap({
        payload,
        record: attackRecord(),
        storage: null,
      })) as AttackAwareScene;
      expect(scene.getArrows?.()).toHaveLength(2);
      expect(scene.focusRow('hex:hex-held')).toBe(true);
      expect(scene.isLeftPanelVisible?.()).toBe(true);

      // The arrows are transient launch data: re-entering the map later (from
      // the menu/hangar) carries no record, so nothing persists.
      booted!.game.scene.start(HEX_MAP_SCENE_KEY, { payload, storage: null });
      await advanceGame(booted!.game, 200);
      const reentered = booted!.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as AttackAwareScene;

      expect(reentered.getArrows?.()).toEqual([]);
      expect((reentered.getModel() as AttackAwareModel).arrows).toEqual([]);
      expect(reentered.focusRow('hex:hex-held')).toBe(true);
      expect(reentered.isLeftPanelVisible?.()).toBe(false);
      expect(reentered.getLeftPanelText?.() ?? '').toBe('');
    },
  );

  // ── Run line, record and reward over the paused map ─────────────
  // (AH-0MWEXIOZZ009UX14, parent AH-0MWDC3L9I008INDP)

  /** A resolved wheel reward for `spread` (slot 0 = the bonus outcome). */
  function spreadWheelReward(): MiniBossWinReward {
    return {
      kind: 'wheel',
      wedges: buildWheelWedges(['spread']),
      outcome: drawWheelOutcome(0, ['spread']),
    };
  }

  /** Boots the map with the shipped reward overlays registered. */
  async function bootMapWithOverlays(data?: object): Promise<HexMapScene> {
    booted = await reuse.boot([
      HexMapScene,
      PlayScene,
      HangarScene,
      MiniBossWheelScene,
      MineralChoiceScene,
    ]);
    booted.game.scene.start(HEX_MAP_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(HEX_MAP_SCENE_KEY) as HexMapScene;
  }

  it('renders the run result line carried from the deployment', async () => {
    const won = await bootMap({
      payload: ringPayload(1),
      record: attackRecord(),
      won: true,
      score: 1200,
      storage: null,
    });
    expect(won.getRunLine()).toBe('RUN: VICTORY · score 1200');
    findTextStartingWith(won, 'RUN: VICTORY · score 1200');

    const lost = await bootMap({
      payload: ringPayload(1),
      record: attackRecord(),
      won: false,
      score: 42,
      storage: null,
    });
    expect(lost.getRunLine()).toBe('RUN: DEFEAT · score 42');
    findTextStartingWith(lost, 'RUN: DEFEAT · score 42');
  });

  it('shows no run line and carries no record on a plain landing', async () => {
    const scene = await bootMap({ payload: ringPayload(1), storage: null });

    expect(scene.getRunLine()).toBeNull();
    expect(scene.getRecord()).toBeNull();
    expect(
      scene.children.list.some(
        (child) =>
          child instanceof Phaser.GameObjects.Text &&
          child.text.startsWith('RUN:'),
      ),
    ).toBe(false);
  });

  it('exposes the carried tick record but never persists it', async () => {
    const payload = ringPayload(1);
    const record = attackRecord();
    const scene = await bootMap({ payload, record, storage: null });

    expect(scene.getRecord()).toEqual(record);
    // A detached copy: callers cannot mutate what the map rendered.
    const copy = scene.getRecord() as unknown as { attacks: unknown[] };
    copy.attacks.push({});
    expect(scene.getRecord()).toEqual(record);

    // Re-entering the map later (menu/hangar) carries no record.
    booted!.game.scene.start(HEX_MAP_SCENE_KEY, { payload, storage: null });
    await advanceGame(booted!.game, 200);
    const reentered = booted!.game.scene.getScene(
      HEX_MAP_SCENE_KEY,
    ) as HexMapScene;
    expect(reentered.getRecord()).toBeNull();
    expect(reentered.getRunLine()).toBeNull();
  });

  it('presents the carried wheel reward over the paused map, then map interaction resumes', async () => {
    const reward = spreadWheelReward();
    const payload = ringPayload(1);
    const scene = await bootMapWithOverlays({
      payload,
      record: attackRecord(),
      won: true,
      score: 1200,
      reward,
      storage: null,
    });

    // The map is paused under the shipped overlay and the reward is consumed.
    expect(booted!.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(true);
    expect(booted!.game.scene.isActive(HEX_MAP_SCENE_KEY)).toBe(false);
    expect(booted!.game.scene.isActive(MINI_BOSS_WHEEL_SCENE_KEY)).toBe(true);
    expect(scene.getReward()).toBeNull();

    const wheel = booted!.game.scene.getScene(
      MINI_BOSS_WHEEL_SCENE_KEY,
    ) as MiniBossWheelScene;
    expect(wheel.getOutcome()).toEqual(
      reward.kind === 'wheel' ? reward.outcome : null,
    );
    expect(wheel.spin()).toBe(true);
    await advanceGame(booted!.game, 3000);

    // The map resumes normal interaction: it is live and deploys again.
    expect(booted!.game.scene.isActive(HEX_MAP_SCENE_KEY)).toBe(true);
    expect(booted!.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(false);
    expect(scene.getRunLine()).toBe('RUN: VICTORY · score 1200');
    const row = scene.getRows().find((entry) => entry.key.startsWith('hex:'));
    expect(row, 'the resumed map has deployable hex rows').toBeDefined();
    row!.text.emit('pointerdown');
    await advanceGame(booted!.game, 350);
    // The resumed map still routes through the config screen before the run.
    expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(true);
    deployFromConfig();
    await advanceGame(booted!.game, 350);
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
  });

  it('presents the empty-owned choice fallback over the paused map', async () => {
    const option = buildLevelUpOption('spread', 1);
    expect(option).toBeDefined();
    await bootMapWithOverlays({
      payload: ringPayload(1),
      record: attackRecord(),
      won: true,
      score: 700,
      reward: { kind: 'choice', options: [option!] },
      storage: null,
    });

    expect(booted!.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(true);
    expect(booted!.game.scene.isActive('MineralChoiceScene')).toBe(true);

    const choice = booted!.game.scene.getScene(
      'MineralChoiceScene',
    ) as MineralChoiceScene;
    expect(choice.select(0)).not.toBeNull();
    stepGameUntil(
      booted!.game,
      'the map resumes after the choice reward',
      () =>
        booted!.game.scene.isActive(HEX_MAP_SCENE_KEY) &&
        !booted!.game.scene.isPaused(HEX_MAP_SCENE_KEY),
      600,
    );
  });

  it('consumes the reward exactly once', async () => {
    const scene = await bootMapWithOverlays({
      payload: ringPayload(1),
      record: attackRecord(),
      won: true,
      score: 500,
      reward: spreadWheelReward(),
      storage: null,
    });

    // A second presentation path cannot re-present the consumed reward.
    expect(scene.presentReward()).toBe(false);
    expect(scene.getReward()).toBeNull();
    const wheel = booted!.game.scene.getScene(
      MINI_BOSS_WHEEL_SCENE_KEY,
    ) as MiniBossWheelScene;
    wheel.spin();
    await advanceGame(booted!.game, 3000);

    expect(scene.presentReward()).toBe(false);
    expect(booted!.game.scene.isActive(MINI_BOSS_WHEEL_SCENE_KEY)).toBe(false);
    expect(booted!.game.scene.isActive(HEX_MAP_SCENE_KEY)).toBe(true);
    expect(booted!.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(false);
  });

  it('goes straight to the map when the reward overlay is not registered', async () => {
    booted = await reuse.boot([HexMapScene, PlayScene, HangarScene]);
    booted.game.scene.start(HEX_MAP_SCENE_KEY, {
      payload: ringPayload(1),
      record: attackRecord(),
      won: true,
      score: 500,
      reward: spreadWheelReward(),
      storage: null,
    });
    await advanceGame(booted.game, 200);
    const scene = booted.game.scene.getScene(HEX_MAP_SCENE_KEY) as HexMapScene;

    // A headless boot without the overlay must not stall on it.
    expect(booted.game.scene.isActive(HEX_MAP_SCENE_KEY)).toBe(true);
    expect(booted.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(false);
    expect(scene.getReward()).toBeNull();
    expect(
      scene.getRows().some((row) => row.key.startsWith('hex:')),
    ).toBe(true);
  });

  it('auto-resolves the carried reward in demo mode without stalling', async () => {
    await bootMapWithOverlays({
      payload: ringPayload(1),
      record: attackRecord(),
      won: true,
      score: 500,
      reward: spreadWheelReward(),
      demo: true,
      demoDwellMs: 400,
      storage: null,
    });

    // The overlay auto-spins itself past the dwell, then the map resumes and
    // the traversal continues (the demo never stalls on the reward or map).
    stepGameUntil(
      booted!.game,
      'the demo traverses past the reward and the map',
      () => booted!.game.scene.isActive('PlayScene'),
      900,
    );
  });

  // ── The hangar assault announcement (AH-0MWEZZA4E0081NJ5) ───────

  /** A jitter-free assault resolution, so the banner's arithmetic is exact. */
  function assaultResolution(
    defenderSum: number,
    attackerBase: number,
  ): HangarAssaultResolution {
    return resolveHangarAssault(
      { defenderSum, attackerBase, aggression: 0, seed: 1 },
      { ...DEFAULT_FRONTIER_TUNING, jitterPercent: 0 },
    );
  }

  it('announces a repelled hangar assault on the map', async () => {
    const scene = await bootMap({
      payload: attackPayload(),
      record: attackRecord(),
      won: true,
      score: 900,
      assault: assaultResolution(12, 5),
      storage: null,
    });

    expect(scene.getAssault()!.outcome).toBe('repelled');
    expect(scene.isAssaultVisible()).toBe(true);
    expect(scene.getAssaultText()).toContain('RING WON');
    expect(scene.getAssaultText()).toContain('defender sum 12');
    expect(scene.getAssaultText()).toContain('margin +');
    findTextStartingWith(scene, 'HANGAR ASSAULT');
    findTextStartingWith(scene, 'RING WON');
    // The tick's own report is still there: the assault is an added section.
    expect(scene.getArrows()).toHaveLength(2);
  });

  it('announces the hangar-falls campaign reset on the map', async () => {
    const scene = await bootMap({
      payload: ringPayload(1),
      won: true,
      score: 900,
      assault: assaultResolution(3, 5),
      storage: null,
    });

    const text = scene.getAssaultText();
    expect(scene.getModel().campaignReset).toBe(true);
    expect(text).toContain('HANGAR FALLS');
    expect(text).toContain('FULL CAMPAIGN RESET');
    expect(text).not.toContain('RING WON');
    findTextStartingWith(scene, 'HANGAR FALLS');
  });

  it('shows no assault banner on a plain landing or on a later re-entry', async () => {
    const payload = ringPayload(1);
    const scene = await bootMap({
      payload,
      assault: assaultResolution(12, 5),
      storage: null,
    });
    expect(scene.isAssaultVisible()).toBe(true);

    // The assault is transient launch data: a later menu/hangar landing carries
    // none, so nothing persists.
    booted!.game.scene.start(HEX_MAP_SCENE_KEY, { payload, storage: null });
    await advanceGame(booted!.game, 200);
    const reentered = booted!.game.scene.getScene(
      HEX_MAP_SCENE_KEY,
    ) as HexMapScene;

    expect(reentered.getAssault()).toBeNull();
    expect(reentered.isAssaultVisible()).toBe(false);
    expect(reentered.getAssaultText()).toBe('');
    expect(screenText(reentered)).not.toContain('RING WON');
    expect(screenText(reentered)).not.toContain('HANGAR ASSAULT');
  });

  it('never stalls the attract traversal on a hangar-falls announcement', async () => {
    await bootMap({
      payload: ringPayload(1),
      won: true,
      score: 900,
      assault: assaultResolution(3, 5),
      demo: true,
      demoDwellMs: 300,
      storage: null,
    });

    // The banner adds no action, so the demo's one total map step (deploy at
    // the attract hex) still fires: the traversal cannot stall on it.
    stepGameUntil(
      booted!.game,
      'the demo traverses past the hangar-falls announcement',
      () => booted!.game.scene.isActive('PlayScene'),
      900,
    );
  });

  // ── The post-battle sortie results dialog ────────────────────────
  // **TEST-FIRST** (AH-0MWMGPPIR009DOKR, parent AH-0MWMFGXD6005WTMN)

  /**
   * The post-battle results dialog contract.
   *
   * **TEST-FIRST, now landed.** This block pinned the landing surface **before**
   * the results-view builder (`src/core/hangarWar/sortieResult.ts`, child 2),
   * the overlay scene (`src/scenes/HexCombatResultScene.ts`, child 4) and the
   * map wiring (child 5) existed; the assertions were authored under Vitest's
   * `it.fails` (the repo's red-before/green-after convention — see
   * `src/core/levelScaling.test.ts`). The map-wiring item
   * (AH-0MWMGPV420013MGB) flipped them back to `it`, so a regression now fails
   * the suite rather than a leftover `it.fails`.
   *
   * The dialog scene module is loaded through a **non-literal** dynamic import
   * on purpose: a static import would have failed `tsc --noEmit` (and therefore
   * the build) while the module did not exist yet. It is left lazy so the
   * contract keeps asserting on the module's own exports rather than on a
   * fixture.
   *
   * ## Pinned contract (the implementation items must match exactly)
   *
   * - `HexMapSceneData` gains `sortieResult?: SortieResultRecord | null` — the
   *   finished deployment's record (target hex id, `won`, `score`,
   *   `winBonusMinerals`, the win path's capture fields, the loss path's
   *   `forfeited`). Transient launch data: never persisted, and a later
   *   menu/hangar entry carries none.
   * - `HexMapScene` gains the test seams `getSortieResult()` (a detached copy,
   *   or `null`), `isResultsVisible()` and `getResultsText()` (the dialog's
   *   rendered text, or `''`).
   * - `create()` presents the results dialog over the **paused** map before
   *   the reward overlay and before the demo dwell starts. It launches
   *   `HEX_COMBAT_RESULT_SCENE_KEY` (`'HexCombatResultScene'`) with
   *   `{ view, onDismiss, autoDismissMs }`, where `view` is the pure builder's
   *   output and `autoDismissMs` is the demo dwell only.
   * - One confirm input dismisses it: the `Enter`/`Space` keys and a pointer
   *   press on the `▶ Continue` row. Dismissal resumes the map, which then
   *   presents any carried reward and restarts the demo dwell.
   * - In demo/attract mode the dialog auto-dismisses after the shared dwell
   *   (`demoDwellMs`, else `HANGAR_WAR_TRAVERSAL_DWELL_MS`) and the traversal
   *   still deploys, so the demo cannot stall on the new surface.
   */
  describe('sortie results dialog (test-first contract)', () => {
    const RESULT_SCENE_MODULE = './HexCombatResultScene';

    /** The overlay scene module this block pins. */
    interface HexCombatResultSceneModule {
      readonly HEX_COMBAT_RESULT_SCENE_KEY: string;
      readonly HexCombatResultScene: typeof Phaser.Scene;
    }

    /** Loads the overlay module; throws (⇒ expected red) on pre-change HEAD. */
    async function resultScene(): Promise<HexCombatResultSceneModule> {
      return (await import(
        RESULT_SCENE_MODULE
      )) as unknown as HexCombatResultSceneModule;
    }

    /** The sortie-result query seams this item pins on the map. */
    interface SortieResultSeams {
      getSortieResult?(): SortieRecordLike | null;
      isResultsVisible?(): boolean;
      getResultsText?(): string;
    }

    /** Structural views of the pinned record (the real types are child 2's). */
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
        grant: {
          grantId: string;
          entryId: string;
          kind: string;
          weaponId: string | null;
        } | null;
        specialReward: null;
        contractBonus: SalvageAmountsLike | null;
        cachePayout: SalvageAmountsLike | null;
        ringSecured: boolean;
        ringAdvanced: boolean;
      } | null;
      forfeited: SalvageAmountsLike | null;
    }

    function seams(scene: HexMapScene): SortieResultSeams {
      return scene as unknown as SortieResultSeams;
    }

    /** A winning sortie record that paid salvage, a grant and the win bonus. */
    function winningRecord(
      overrides: Partial<SortieRecordLike> = {},
    ): SortieRecordLike {
      return {
        hexId: 'hex-r1-1',
        won: true,
        score: 1200,
        winBonusMinerals: 250,
        capture: {
          bankedDelta: { minerals: 120, cores: 1 },
          grant: {
            grantId: 'hull-2',
            entryId: 'hull-2',
            kind: 'hull',
            weaponId: null,
          },
          specialReward: null,
          contractBonus: null,
          cachePayout: null,
          ringSecured: false,
          ringAdvanced: false,
        },
        forfeited: null,
        ...overrides,
      };
    }

    /** A losing sortie record with the loss path's forfeited salvage. */
    function losingRecord(
      overrides: Partial<SortieRecordLike> = {},
    ): SortieRecordLike {
      return {
        hexId: 'hex-r1-3',
        won: false,
        score: 42,
        winBonusMinerals: 0,
        capture: null,
        forfeited: { minerals: 30, cores: 2 },
        ...overrides,
      };
    }

    /** Boots the map with the results overlay registered and `data`. */
    async function bootResultsMap(data: object): Promise<{
      map: HexMapScene;
      dialogKey: string;
      dialog: Phaser.Scene;
    }> {
      const { HexCombatResultScene, HEX_COMBAT_RESULT_SCENE_KEY } =
        await resultScene();
      booted = await reuse.boot([
        HexMapScene,
        PlayScene,
        HangarScene,
        BotUpgradeScene,
        HexCombatResultScene,
      ]);
      booted.game.scene.start(HEX_MAP_SCENE_KEY, data);
      await advanceGame(booted.game, 200);
      const map = booted.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as HexMapScene;
      const dialog = booted.game.scene.getScene(HEX_COMBAT_RESULT_SCENE_KEY);
      expect(dialog, 'the results dialog scene').not.toBeNull();
      return {
        map,
        dialogKey: HEX_COMBAT_RESULT_SCENE_KEY,
        dialog: dialog as Phaser.Scene,
      };
    }

    /** Emits one confirm keydown on an overlay scene (as a player would). */
    function confirmWithKey(scene: Phaser.Scene, key: string): void {
      scene.input.keyboard!.emit('keydown', {
        key,
        repeat: false,
        preventDefault: () => {},
      } as KeyboardEvent);
    }

    it(
      'presents the victory results over the paused map and one confirm resumes it',
      async () => {
        const record = winningRecord();
        const { map, dialog, dialogKey } = await bootResultsMap({
          payload: ringPayload(1),
          record: attackRecord(),
          won: true,
          score: 1200,
          sortieResult: record,
          storage: null,
        });

        // The record is carried for this landing only, as a detached copy.
        expect(seams(map).getSortieResult?.()).toEqual(record);
        expect(seams(map).isResultsVisible?.()).toBe(true);

        // The dialog runs over the paused map, exactly like the shipped
        // reward overlays.
        expect(booted!.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(true);
        expect(booted!.game.scene.isActive(dialogKey)).toBe(true);

        // Its text names the outcome, the score and every paid reward.
        const text = screenText(dialog);
        expect(text).toContain('Sortie results');
        expect(text).toContain('Victory');
        expect(text).toContain('score 1200');
        expect(text).toContain('Salvage banked: +120 minerals, +1 core');
        expect(text).toContain('Technology recovered: hull-2');
        expect(text).toContain('Win bonus banked: +250 minerals');
        expect(seams(map).getResultsText?.()).toContain('Victory');

        // The thin run line and the banked win-bonus line are folded into the
        // dialog (parent assumption A1): the landing shows each fact once.
        expect(map.getRunLine()).toBeNull();
        expect(map.getWinBonusLine()).toBeNull();
        expect(screenText(map)).not.toContain('RUN: VICTORY');
        expect(screenText(map)).not.toContain('WIN BONUS BANKED');

        // One confirm dismisses it and the map resumes normal interaction.
        confirmWithKey(dialog, 'Enter');
        await advanceGame(booted!.game, 200);

        expect(booted!.game.scene.isActive(dialogKey)).toBe(false);
        expect(booted!.game.scene.isActive(HEX_MAP_SCENE_KEY)).toBe(true);
        expect(booted!.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(false);
        expect(
          map.getRows().some((row) => row.key.startsWith('hex:')),
        ).toBe(true);
      },
    );

    it(
      'dismisses the results dialog from a pointer press on its confirm row',
      async () => {
        const { dialog, dialogKey } = await bootResultsMap({
          payload: ringPayload(1),
          won: true,
          score: 700,
          sortieResult: winningRecord({ score: 700 }),
          storage: null,
        });

        const confirm = dialog.children.list.find(
          (child): child is Phaser.GameObjects.Text =>
            child instanceof Phaser.GameObjects.Text &&
            child.text.startsWith('▶ Continue'),
        );
        expect(confirm, 'the dialog has a ▶ Continue row').toBeDefined();
        confirm!.emit('pointerdown');
        await advanceGame(booted!.game, 200);

        expect(booted!.game.scene.isActive(dialogKey)).toBe(false);
        expect(booted!.game.scene.isActive(HEX_MAP_SCENE_KEY)).toBe(true);
        expect(booted!.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(false);
      },
    );

    it(
      'presents the defeat results with the boss intel and the forfeited salvage',
      async () => {
        const { dialog } = await bootResultsMap({
          payload: ringPayload(1),
          won: false,
          score: 42,
          sortieResult: losingRecord(),
          storage: null,
        });

        const text = screenText(dialog);
        expect(text).toContain('Defeat');
        expect(text).toContain('score 42');
        // The generated definition row for the target hex.
        const targetDefinition = findGeneratedRingDefinition('hex-r1-3')!;
        expect(text).toContain(
          `Strong against: ${targetDefinition.strengths.join(', ')}`,
        );
        expect(text).toContain(
          `Weak against: ${targetDefinition.weaknesses.join(', ')}`,
        );
        // The unclaimed grant and forfeited salvage rows are gone.
        expect(text).not.toContain('GRANT NOT CLAIMED');
        expect(text).not.toContain('SALVAGE FORFEITED');
      },
    );

    it(
      'carries the sortie result as transient launch data and never persists it',
      async () => {
        const record = winningRecord();
        const { map, dialog } = await bootResultsMap({
          payload: ringPayload(1),
          won: true,
          score: 1200,
          sortieResult: record,
          storage: null,
        });

        // A detached copy: callers cannot mutate what the dialog rendered.
        const copy = seams(map).getSortieResult?.() as SortieRecordLike;
        copy.score = 1;
        expect(seams(map).getSortieResult?.()).toEqual(record);

        // Dismiss, then re-enter from a menu/hangar path: nothing carried.
        confirmWithKey(dialog, 'Enter');
        await advanceGame(booted!.game, 200);
        booted!.game.scene.start(HEX_MAP_SCENE_KEY, {
          payload: ringPayload(1),
          storage: null,
        });
        await advanceGame(booted!.game, 200);
        const reentered = booted!.game.scene.getScene(
          HEX_MAP_SCENE_KEY,
        ) as HexMapScene;

        expect(seams(reentered).getSortieResult?.()).toBeNull();
        expect(seams(reentered).isResultsVisible?.()).toBe(false);
        expect(seams(reentered).getResultsText?.()).toBe('');
        expect(booted!.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(false);
      },
    );

    it(
      'auto-dismisses in demo mode so the traversal still deploys',
      async () => {
        await bootResultsMap({
          payload: ringPayload(1),
          won: true,
          score: 500,
          sortieResult: winningRecord({ score: 500 }),
          demo: true,
          demoDwellMs: 300,
          storage: null,
        });

        // The demo dwell is paused while the dialog waits…
        expect(booted!.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(true);

        // …then the dialog auto-dismisses after the shared dwell and the
        // traversal walks map → config → deployment without stalling.
        stepGameUntil(
          booted!.game,
          'the demo traverses past the results dialog',
          () => booted!.game.scene.isActive('PlayScene'),
          1200,
        );
      },
    );

    it('shows no results dialog on a landing without a sortie result', async () => {
      // Green on both sides of the change: a plain landing (a menu/hangar
      // entry, or a landing pinned before this surface existed) presents no
      // dialog and never pauses the map.
      const scene = await bootMap({
        payload: ringPayload(1),
        won: true,
        score: 1200,
        storage: null,
      });

      expect(seams(scene).getSortieResult?.() ?? null).toBeNull();
      expect(seams(scene).isResultsVisible?.() ?? false).toBe(false);
      expect(booted!.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(false);
      expect(screenText(scene)).not.toContain('Sortie results');
    });

    it('goes straight to the map when the results overlay is not registered', async () => {
      // A headless boot (or a misconfiguration) without the dialog scene must
      // not stall on a surface it can never show: the map stays live and the
      // attract traversal still advances (the `presentReward()` no-stall rule).
      booted = await reuse.boot([HexMapScene, PlayScene, HangarScene]);
      booted.game.scene.start(HEX_MAP_SCENE_KEY, {
        payload: ringPayload(1),
        won: true,
        score: 700,
        sortieResult: winningRecord({ score: 700 }),
        demo: true,
        demoDwellMs: 300,
        storage: null,
      });
      await advanceGame(booted.game, 200);
      const scene = booted.game.scene.getScene(HEX_MAP_SCENE_KEY) as HexMapScene;

      expect(booted.game.scene.isActive(HEX_MAP_SCENE_KEY)).toBe(true);
      expect(booted.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(false);
      expect(scene.isResultsVisible()).toBe(false);
      // The traversal is not stalled: the map deploys (via the config screen)
      // on its own dwell.
      stepGameUntil(
        booted!.game,
        'the demo traverses past the missing results overlay',
        () => booted!.game.scene.isActive('PlayScene'),
        900,
      );
    });

    it('presents the results dialog before a carried mini-boss reward', async () => {
      // The order is deterministic (documented on `HexMapScene.presentResults`):
      // the sortie dialog first, then any carried reward, then the map.
      const reward = spreadWheelReward();
      const record = winningRecord();
      const { HexCombatResultScene, HEX_COMBAT_RESULT_SCENE_KEY } =
        await resultScene();
      booted = await reuse.boot([
        HexMapScene,
        PlayScene,
        HangarScene,
        MiniBossWheelScene,
        MineralChoiceScene,
        HexCombatResultScene,
      ]);
      booted.game.scene.start(HEX_MAP_SCENE_KEY, {
        payload: ringPayload(1),
        won: true,
        score: 1200,
        reward,
        sortieResult: record,
        storage: null,
      });
      await advanceGame(booted.game, 200);
      const map = booted.game.scene.getScene(HEX_MAP_SCENE_KEY) as HexMapScene;

      // The dialog owns the paused map; the reward has not been presented yet.
      expect(booted.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(true);
      expect(booted.game.scene.isActive(HEX_COMBAT_RESULT_SCENE_KEY)).toBe(true);
      expect(booted.game.scene.isActive(MINI_BOSS_WHEEL_SCENE_KEY)).toBe(false);
      expect(map.getReward()).toEqual(reward);

      // One confirm hands over to the reward overlay over the still-paused map.
      const dialog = booted.game.scene.getScene(
        HEX_COMBAT_RESULT_SCENE_KEY,
      ) as Phaser.Scene;
      confirmWithKey(dialog, 'Enter');
      await advanceGame(booted.game, 200);
      expect(booted.game.scene.isActive(HEX_COMBAT_RESULT_SCENE_KEY)).toBe(false);
      expect(booted.game.scene.isActive(MINI_BOSS_WHEEL_SCENE_KEY)).toBe(true);
      expect(booted.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(true);

      // Resolving the reward finally makes the map interactive again.
      const wheel = booted.game.scene.getScene(
        MINI_BOSS_WHEEL_SCENE_KEY,
      ) as MiniBossWheelScene;
      expect(wheel.spin()).toBe(true);
      await advanceGame(booted.game, 3000);
      expect(booted.game.scene.isActive(HEX_MAP_SCENE_KEY)).toBe(true);
      expect(booted.game.scene.isPaused(HEX_MAP_SCENE_KEY)).toBe(false);
    });
  });

  /**
   * The deployment→map **sortie result** handoff (AH-0MWMGPS9R008SMEG).
   *
   * The finished deployment's record is transient launch data: the map holds
   * it for this landing only, exposes it through a detached-copy seam, and
   * never persists it, so a later menu/hangar re-entry shows no result. The
   * dialog presentation itself is a later child (AH-0MWMGPV420013MGB); these
   * assertions pin the carry, the detached copy and the launch-data-only rule
   * without depending on it.
   */
  describe('sortie result handoff (AH-0MWMGPS9R008SMEG)', () => {
    /** A winning sortie record carrying the capture cycle's own fields. */
    function winningRecord(): SortieResultRecord {
      return {
        hexId: 'hex-r1-1',
        won: true,
        score: 1200,
        winBonusMinerals: 250,
        capture: {
          bankedDelta: { minerals: 120, cores: 1 },
          grant: null,
          specialReward: null,
          contractBonus: null,
          cachePayout: null,
          ringSecured: false,
          ringAdvanced: false,
        },
        forfeited: null,
      };
    }

    it('holds the carried sortie result and returns a detached copy', async () => {
      const record = winningRecord();
      const scene = await bootMap({
        payload: ringPayload(1),
        sortieResult: record,
        storage: null,
      });

      expect(scene.getSortieResult()).toEqual(record);

      // A detached copy: mutating what a caller reads cannot change the map's
      // own carried record.
      const copy = scene.getSortieResult() as unknown as {
        score: number;
        capture: { bankedDelta: { minerals: number } } | null;
      };
      copy.score = 1;
      copy.capture!.bankedDelta.minerals = 0;
      expect(scene.getSortieResult()).toEqual(record);
    });

    it('carries a defeat landing with the forfeited salvage and no capture', async () => {
      const scene = await bootMap({
        payload: ringPayload(1),
        sortieResult: {
          hexId: 'hex-r1-3',
          won: false,
          score: 42,
          winBonusMinerals: 0,
          capture: null,
          forfeited: { minerals: 30, cores: 2 },
        },
        storage: null,
      });

      expect(scene.getSortieResult()).toEqual({
        hexId: 'hex-r1-3',
        won: false,
        score: 42,
        winBonusMinerals: 0,
        capture: null,
        forfeited: { minerals: 30, cores: 2 },
      });
    });

    it('never persists the sortie result, so a re-entry shows none', async () => {
      // A landing that carries a sortie result…
      const carried = await bootMap({
        payload: ringPayload(1),
        sortieResult: winningRecord(),
        storage: null,
      });
      expect(carried.getSortieResult()).not.toBeNull();

      // …then a later re-entry with no `sortieResult` carries none, because
      // the record is transient launch data and was never persisted into the
      // payload.
      const reentered = await bootMap({
        payload: ringPayload(1),
        storage: null,
      });
      expect(reentered.getSortieResult()).toBeNull();
      expect(JSON.stringify(reentered.getPayload())).not.toContain(
        'sortieResult',
      );
    });
  });

  /**
   * Sectioned layout (AH-0MWL4QCVD007WOAM).
   *
   * The screen is four content sections plus a controls footer, each drawn as
   * a bordered panel headed from a shared constant. This block pins the
   * `war-status` / `map` / `controls` slices: every heading renders, every
   * string still renders inside its own panel, the legend has left the intel
   * column, and nothing shrinks below the map's existing type floor.
   */
  describe('sectioned layout (war-status, map, controls)', () => {
    /** Every rendered text object, in draw order. */
    function allTexts(scene: Phaser.Scene): Phaser.GameObjects.Text[] {
      return scene.children.list.filter(
        (child): child is Phaser.GameObjects.Text =>
          child instanceof Phaser.GameObjects.Text,
      );
    }

    /** Whether `text` is wholly inside the section rect `key`. */
    function insideSection(
      text: Phaser.GameObjects.Text,
      key: keyof typeof HEX_MAP_SECTION_RECTS,
    ): boolean {
      const rect = HEX_MAP_SECTION_RECTS[key];
      const bounds = text.getBounds();
      return (
        bounds.x >= rect.x &&
        bounds.y >= rect.y &&
        bounds.right <= rect.x + rect.width &&
        bounds.bottom <= rect.y + rect.height
      );
    }

    it('heads war-status, map and controls from shared constants', async () => {
      const scene = await bootMap({ payload: ringPayload(1), storage: null });

      const warHeading = findTextStartingWith(scene, WAR_STATUS_HEADING);
      const mapHeading = findTextStartingWith(scene, HEX_MAP_TITLE);
      const controlsHeading = findTextStartingWith(scene, CONTROLS_HEADING);

      // Every heading sits inside its section's rect (frame + heading
      // convention), so the section is identifiable without colour.
      expect(insideSection(warHeading, 'war-status')).toBe(true);
      expect(insideSection(mapHeading, 'map')).toBe(true);
      expect(insideSection(controlsHeading, 'controls')).toBe(true);
      // Headings are at least 10px (the map's own title keeps its 20px).
      expect(warHeading.style.fontSize).toBe('10px');
      expect(controlsHeading.style.fontSize).toBe('10px');
    });

    it('keeps every war-status line inside the war-status panel', async () => {
      const scene = await bootMap({ payload: ringPayload(1), storage: null });
      const model = scene.getModel();

      for (const line of [
        model.ringLine,
        model.frontierLine,
        model.hangarLine,
      ]) {
        const text = findTextStartingWith(scene, line.slice(0, 12));
        expect(text.text).toBe(line);
        expect(insideSection(text, 'war-status')).toBe(true);
      }
      // The war status is no longer loose header text in the left column.
      expect(insideSection(findTextStartingWith(scene, model.ringLine), 'map'))
        .toBe(false);
    });

    it('moves the READ THE MAP legend into the controls footer', async () => {
      const scene = await bootMap({ payload: ringPayload(1), storage: null });
      // The keyboard-navigation line is deliberately not pinned here: the
      // two-tone key (AH-0MXCJEU90001Z95C) rewords it, and the dedicated
      // legend-key assertions below own that wording.
      const legendPrefixes = [
        'READ THE MAP',
        'blue ● — held',
        '(q,r) — coordinates',
        'enter/space — inspect or deploy',
        'detail panel — full intel',
      ];

      for (const prefix of legendPrefixes) {
        const text = findTextStartingWith(scene, prefix);
        expect(insideSection(text, 'controls')).toBe(true);
        // ...and out of the intel column it used to share.
        expect(insideSection(text, 'highlight-hex')).toBe(false);
      }
    });

    it('keeps the hint line and the hangar row in the controls footer', async () => {
      const scene = await bootMap({ payload: ringPayload(1), storage: null });
      const hint = findTextStartingWith(scene, HEX_MAP_HINT);
      const hangarRow = findTextStartingWith(
        scene,
        scene.getModel().hangarRow.label,
      );

      expect(insideSection(hint, 'controls')).toBe(true);
      expect(insideSection(hangarRow, 'controls')).toBe(true);
      expect(hangarRow.style.fontSize).toBe('12px');
    });

    it('renders no text smaller than 9px', async () => {
      const scene = await bootMap({ payload: ringPayload(1), storage: null });

      for (const text of allTexts(scene)) {
        const size = Number.parseInt(String(text.style.fontSize), 10);
        expect(size, `text "${text.text.slice(0, 24)}" is ${size}px`).
          toBeGreaterThanOrEqual(9);
      }
    });

    it('wraps section body text instead of letting it leave its panel', async () => {
      // A long frontier line is the widest war-status string; it must word-wrap
      // inside the panel rather than run into the ring (no text overdraws a
      // tile).
      const scene = await bootMap({ payload: ringPayload(2), storage: null });
      const frontier = findTextStartingWith(
        scene,
        scene.getModel().frontierLine.slice(0, 12),
      );

      expect(insideSection(frontier, 'war-status')).toBe(true);
      expect(frontier.style.wordWrapWidth).toBe(
        HEX_MAP_SECTION_RECTS['war-status'].width - 16,
      );
    });

    it('puts the focused hex intel and its attack row in one section', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord(),
        storage: null,
      });

      expect(scene.focusRow('hex:hex-held')).toBe(true);
      const heading = findTextStartingWith(scene, HIGHLIGHT_HEX_HEADING);
      const intel = findTextStartingWith(scene, 'FULL INTEL — HEX-HELD');
      const attackRow = findTextStartingWith(
        scene,
        scene.getLeftPanelText().slice(0, 24),
      );

      // Heading, intel and the attack row are all inside the one
      // `highlight-hex` rect...
      expect(insideSection(heading, 'highlight-hex')).toBe(true);
      expect(insideSection(intel, 'highlight-hex')).toBe(true);
      expect(insideSection(attackRow, 'highlight-hex')).toBe(true);
      // ...the attack row directly below the intel it belongs to...
      expect(attackRow.y).toBeGreaterThan(intel.y + intel.height);
      // ...and nowhere near the map or the old left-hand band.
      expect(insideSection(attackRow, 'map')).toBe(false);
      expect(attackRow.x).toBeGreaterThanOrEqual(
        HEX_MAP_SECTION_RECTS['highlight-hex'].x,
      );

      // The intel itself is unchanged in content, only re-homed.
      expect(scene.getPanelText()).toContain('STATE:');
      expect(scene.getPanelText()).toContain('STRENGTHS:');
      expect(scene.getLeftPanelText()).toContain('(1, 0) — FELL');
    });

    it('hides the attack row inside the section when the hex is in no attack', async () => {
      const scene = await bootMap({ payload: ringPayload(1), storage: null });

      expect(scene.focusRow('hex:hex-r1-1')).toBe(true);
      // The section (and its intel) stays; the attack row is hidden, not moved.
      expect(
        insideSection(
          findTextStartingWith(scene, 'FULL INTEL — HEX-R1-1'),
          'highlight-hex',
        ),
      ).toBe(true);
      expect(scene.isLeftPanelVisible()).toBe(false);
      expect(scene.getLeftPanelText()).toBe('');
      expect(
        scene.children.list.some(
          (child) =>
            child instanceof Phaser.GameObjects.Text &&
            child.text.startsWith('ATTACK — HIGHLIGHTED HEX') &&
            child.visible,
        ),
      ).toBe(false);
      // No attack row was smuggled into another section.
      expect(screenText(scene)).not.toContain('retake: strike');
    });

    it('gathers the run result and the assault outcome into last-sortie', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord(),
        won: true,
        score: 900,
        assault: assaultResolution(12, 5),
        storage: null,
      });

      const heading = findTextStartingWith(scene, LAST_SORTIE_HEADING);
      const runLine = findTextStartingWith(scene, 'RUN: VICTORY');
      const assaultHeading = findTextStartingWith(scene, 'HANGAR ASSAULT');
      const assaultText = findTextStartingWith(scene, 'RING WON');

      for (const text of [heading, runLine, assaultHeading, assaultText]) {
        expect(insideSection(text, 'last-sortie')).toBe(true);
      }
      // One place for "what just happened": nothing is left over the map or in
      // the highlight-hex/intel column.
      expect(insideSection(runLine, 'map')).toBe(false);
      expect(insideSection(assaultText, 'highlight-hex')).toBe(false);
      // The seams still report the same content.
      expect(scene.getAssaultText()).toContain('defender sum 12');
      expect(scene.isAssaultVisible()).toBe(true);
    });

    it('draws the banked win bonus inside last-sortie (Q3 = a)', async () => {
      const scene = await bootMap({
        payload: ringPayload(1),
        winBonusMinerals: 250,
        storage: null,
      });

      const winBonus = findTextStartingWith(scene, 'WIN BONUS BANKED');
      expect(winBonus.text).toBe('WIN BONUS BANKED: +250 MINERALS');
      expect(insideSection(winBonus, 'last-sortie')).toBe(true);
      expect(
        insideSection(
          findTextStartingWith(scene, LAST_SORTIE_HEADING),
          'last-sortie',
        ),
      ).toBe(true);
    });

    it('draws the failed-attack weakened line inside last-sortie', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord({
          weakenedHex: {
            hexId: 'hex-held',
            attackTimeAggression: 3,
            aggression: 2,
          },
        }),
        storage: null,
      });

      const weakened = findTextStartingWith(scene, 'HEX WEAKENED');
      // Copied verbatim from the record through the report and the map model,
      // never recomputed by the renderer.
      expect(weakened.text).toBe('HEX WEAKENED: (1, 0) AGG 3 → 2');
      expect(scene.getWeakenedLine()).toBe(weakened.text);
      expect(insideSection(weakened, 'last-sortie')).toBe(true);
    });

    it('shows last-sortie when the only news is the weakening', async () => {
      // A quiet tick (no attacks, no income) that weakened a hex still has one
      // piece of news, so the section must appear.
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord({
          attacks: [],
          weakenedHex: {
            hexId: 'hex-frontier',
            attackTimeAggression: 5,
            aggression: 4,
          },
        }),
        storage: null,
      });

      expect(findTextStartingWith(scene, LAST_SORTIE_HEADING)).toBeDefined();
      expect(scene.getWeakenedLine()).toBe(
        'HEX WEAKENED: (0, 1) AGG 5 → 4',
      );
    });

    it('draws the strategic reinforcement line beside the weakening', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord({
          attacks: [],
          weakenedHex: {
            hexId: 'hex-frontier',
            attackTimeAggression: 5,
            aggression: 4,
          },
          reinforcedHex: { hexId: 'hex-held', from: 2, to: 3 },
        }),
        storage: null,
      });

      const reinforced = findTextStartingWith(scene, 'HEX REINFORCED');
      // Copied verbatim from the record through the report and the map model,
      // never recomputed by the renderer (AH-0MXCHFD8W008IS7A).
      expect(reinforced.text).toBe('HEX REINFORCED: (1, 0) AGG 2 → 3');
      expect(scene.getReinforcedLine()).toBe(reinforced.text);
      expect(insideSection(reinforced, 'last-sortie')).toBe(true);
    });

    it('shows last-sortie when the only news is the reinforcement', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord({
          attacks: [],
          reinforcedHex: { hexId: 'hex-frontier', from: 4, to: 5 },
        }),
        storage: null,
      });

      expect(findTextStartingWith(scene, LAST_SORTIE_HEADING)).toBeDefined();
      expect(scene.getReinforcedLine()).toBe(
        'HEX REINFORCED: (0, 1) AGG 4 → 5',
      );
    });

    it('draws the defusal announcement inside last-sortie', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord({
          attacks: [],
          defusals: [
            { hexId: 'hex-held', originId: 'hex-frontier', force: 4 },
          ],
        }),
        storage: null,
      });

      const defused = findTextStartingWith(scene, 'DEFUSED: struck first at');
      // Copied verbatim from the record through the report and the map model,
      // never recomputed by the renderer.
      expect(defused.text).toBe(
        'DEFUSED: struck first at (0, 1) — the attack on (1, 0) never launched',
      );
      expect(scene.getDefusalLine()).toBe(defused.text);
      // The same section as the shipped win-bonus line, so the game and the
      // gym show the announcement in one place.
      expect(insideSection(defused, 'last-sortie')).toBe(true);
      // …and the announcement fits the line budget the panel is sized from:
      // it may wrap, but never past its three-line slot.
      expect(
        wrappedLineCount(
          defused.text,
          sectionBodyWidth(HEX_MAP_SECTION_RECTS['last-sortie']),
          11,
        ),
      ).toBeLessThanOrEqual(3);
    });

    it('shows last-sortie when the only news is the defusal', async () => {
      // A defused tick resolves no attacks and banks no income; the
      // announcement is still news, so the section must appear.
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord({
          attacks: [],
          defusals: [
            { hexId: 'hex-held', originId: 'hex-frontier', force: 4 },
          ],
        }),
        storage: null,
      });

      expect(findTextStartingWith(scene, LAST_SORTIE_HEADING)).toBeDefined();
      expect(scene.getDefusalLine()).toBe(
        'DEFUSED: struck first at (0, 1) — the attack on (1, 0) never launched',
      );
    });

    // ── Resolved-attack result lines (AH-0MXNVH216005CG5W) ─────────

    it('lists one LAST SORTIE result line per resolved attack, from the report model', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord(),
        storage: null,
      });

      // Attacked hex, outcome, attacker-origin hex, force and margin — in the
      // record's order, copied from the shared report model's own rows.
      const lines = scene.getAttackResultLines();
      expect(lines).toEqual([
        '(1, 0) FELL ← (0, 1) force 4 margin -4',
        '(-1, 0) FELL ← (0, -1) force 4 margin -4',
      ]);
      expect(lines).toEqual(
        buildDefenceReport(attackPayload(), attackRecord()).rows.map(
          (row) => row.resultLine,
        ),
      );

      // Every line is drawn in last-sortie, never recomputed or placed
      // elsewhere.
      for (const line of lines) {
        const text = findTextStartingWith(scene, line.slice(0, 12));
        expect(text.text).toBe(line);
        expect(insideSection(text, 'last-sortie')).toBe(true);
      }
      // Every line fits one visual line of the bounded block.
      const bodyWidth = sectionBodyWidth(HEX_MAP_SECTION_RECTS['last-sortie']);
      for (const line of lines) {
        expect(wrappedLineCount(line, bodyWidth, 9)).toBeLessThanOrEqual(1);
      }
    });

    it('names HELD and a signed margin when the resolved attack was repelled', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord({
          attacks: [
            recordAttack({
              outcome: 'held',
              margin: 5,
              defenderRating: 11,
              effectiveDefenderRating: 11,
            }),
          ],
        }),
        storage: null,
      });

      expect(scene.getAttackResultLines()).toEqual([
        '(1, 0) HELD ← (0, 1) force 4 margin +5',
      ]);
      const text = findTextStartingWith(scene, '(1, 0) HELD');
      expect(insideSection(text, 'last-sortie')).toBe(true);
    });

    it('shows last-sortie when the only news is a resolved attack', async () => {
      // A quiet tick that still resolved one attack carries news: the section
      // (and the result line) must appear on its own.
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord({ attacks: [recordAttack()] }),
        storage: null,
      });

      expect(findTextStartingWith(scene, LAST_SORTIE_HEADING)).toBeDefined();
      expect(scene.getAttackResultLines()).toEqual([
        '(1, 0) FELL ← (0, 1) force 4 margin -4',
      ]);
    });

    it('draws no resolved-attack result lines for a quiet tick or without a record', async () => {
      const quiet = await bootMap({
        payload: attackPayload(),
        record: attackRecord({ attacks: [] }),
        storage: null,
      });
      expect(quiet.getAttackResultLines()).toEqual([]);
      expect(screenText(quiet)).not.toContain('force 4 margin');
      // A quiet tick with no other news omits the section entirely.
      expect(screenText(quiet)).not.toContain(LAST_SORTIE_HEADING);

      const noRecord = await bootMap({
        payload: attackPayload(),
        storage: null,
      });
      expect(noRecord.getAttackResultLines()).toEqual([]);
      expect(screenText(noRecord)).not.toContain(LAST_SORTIE_HEADING);
    });

    it('bounds the resolved-attack lines and summarises the rest', async () => {
      // Four resolved attacks exceed the block's three-visual-line budget: two
      // whole lines draw and the remaining two collapse into one summary line,
      // so a late-ring wave can never spill out of the panel.
      const many = Array.from({ length: 4 }, () => recordAttack());
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord({ attacks: many }),
        storage: null,
      });

      expect(scene.getAttackResultLines()).toHaveLength(4);
      const summary = findTextStartingWith(scene, '+2 MORE ATTACKS');
      expect(insideSection(summary, 'last-sortie')).toBe(true);
      const shown = allTexts(scene).filter(
        (text) =>
          text.text.includes('force 4 margin') &&
          insideSection(text, 'last-sortie'),
      );
      expect(shown).toHaveLength(2);
      const bodyWidth = sectionBodyWidth(HEX_MAP_SECTION_RECTS['last-sortie']);
      const used = [
        ...shown.map((text) => wrappedLineCount(text.text, bodyWidth, 9)),
        wrappedLineCount(summary.text, bodyWidth, 9),
      ].reduce((sum, count) => sum + count, 0);
      expect(used).toBeLessThanOrEqual(LAST_SORTIE_LINE_BUDGET[4].visualLines);
    });

    it('sizes the last-sortie panel from its worst-case content budget', async () => {
      const rect = HEX_MAP_SECTION_RECTS['last-sortie'];

      // The panel is not a hand-picked pixel height: it is the budget plus the
      // frame's padding and heading band, so a new line (or a wider string)
      // either fits or fails the budget test below.
      expect(rect.height).toBe(LAST_SORTIE_HEIGHT);
      expect(sectionBudgetHeight(LAST_SORTIE_LINE_BUDGET)).toBeLessThanOrEqual(
        sectionBodyHeight(rect),
      );
    });

    it('holds the full win path inside the last-sortie panel', async () => {
      // The landing the audit found spilling out of the panel
      // (AH-0MWNEQRSI008DIY8): a win that banked a bonus AND repelled the
      // massed assault, drawn with deliberately wide numbers.
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord({
          hexIncome: 999999,
          weakenedHex: {
            hexId: 'hex-frontier',
            attackTimeAggression: 99,
            aggression: 98,
          },
          reinforcedHex: { hexId: 'hex-frontier', from: 98, to: 99 },
        }),
        won: true,
        score: 999999,
        winBonusMinerals: 999999,
        assault: assaultResolution(9999, 9999),
        storage: null,
      });
      const rect = HEX_MAP_SECTION_RECTS['last-sortie'];
      const bodyWidth = sectionBodyWidth(rect);

      // Every block the renderer draws, with the budget slot it lands in
      // (`LAST_SORTIE_LINE_BUDGET` is in draw order: run result, win bonus,
      // hex income, the deployment-outcome block, the resolved-attack results
      // block, assault sub-heading, assault body). The weakened and reinforced
      // lines share that one block slot — a loss draws both, a win draws the
      // defusal line instead — so this path exercises it with both loss lines
      // and the defusal test below exercises the longer win wording.
      const attackResultLines = scene.getAttackResultLines();
      const drawn = [
        { label: 'run result', text: scene.getRunLine()!, fontSizePx: 13, budgetIndex: 0 },
        { label: 'win bonus', text: scene.getWinBonusLine()!, fontSizePx: 11, budgetIndex: 1 },
        { label: 'hex income', text: scene.getHexIncomeLine()!, fontSizePx: 11, budgetIndex: 2 },
        { label: 'weakened hex', text: scene.getWeakenedLine()!, fontSizePx: 11, budgetIndex: 3 },
        { label: 'reinforced hex', text: scene.getReinforcedLine()!, fontSizePx: 11, budgetIndex: 3 },
        ...attackResultLines.map((line) => ({
          label: 'resolved attack',
          text: line,
          fontSizePx: 9,
          budgetIndex: 4,
        })),
        { label: 'assault sub-heading', text: 'HANGAR ASSAULT', fontSizePx: 10, budgetIndex: 5 },
        { label: 'assault body', text: scene.getAssaultText(), fontSizePx: 11, budgetIndex: 6 },
      ];
      expect(attackResultLines.length, 'the landing resolved attacks').toBeGreaterThan(0);
      drawn.forEach((block) => {
        const budget = LAST_SORTIE_LINE_BUDGET[block.budgetIndex];
        expect(budget.fontSizePx, block.label).toBe(block.fontSizePx);
        expect(block.text, block.label).not.toBe('');
      });
      // The deployment-outcome block's two loss lines share one slot, so their
      // combined wrapped height must fit it.
      const outcomeVisualLines = drawn
        .filter((block) => block.budgetIndex === 3)
        .reduce(
          (sum, block) =>
            sum + wrappedLineCount(block.text, bodyWidth, block.fontSizePx),
          0,
        );
      expect(
        outcomeVisualLines,
        'the weakened + reinforced block must fit its shared budget',
      ).toBeLessThanOrEqual(LAST_SORTIE_LINE_BUDGET[3].visualLines);
      // The resolved-attack results block is bounded: its drawn lines fit the
      // budgeted visual lines.
      const attackVisualLines = drawn
        .filter((block) => block.budgetIndex === 4)
        .reduce(
          (sum, block) =>
            sum + wrappedLineCount(block.text, bodyWidth, block.fontSizePx),
          0,
        );
      expect(
        attackVisualLines,
        'the resolved-attack lines must fit their bounded budget',
      ).toBeLessThanOrEqual(LAST_SORTIE_LINE_BUDGET[4].visualLines);

      // The whole block budget still fits the panel's body area — the check the
      // happy-dom `measureText` stub (0 width, so nothing wraps) cannot make.
      expect(sectionBudgetHeight(LAST_SORTIE_LINE_BUDGET)).toBeLessThanOrEqual(
        sectionBodyHeight(rect),
      );
    });

    it('omits the last-sortie section when the landing carries no news', async () => {
      const scene = await bootMap({ payload: ringPayload(1), storage: null });

      expect(screenText(scene)).not.toContain(LAST_SORTIE_HEADING);
      expect(screenText(scene)).not.toContain('RUN:');
      expect(screenText(scene)).not.toContain('WIN BONUS');
      expect(screenText(scene)).not.toContain('HEX WEAKENED');
      expect(screenText(scene)).not.toContain('HANGAR ASSAULT');
      expect(scene.getAssaultText()).toBe('');
    });

    it('publishes the section registry in reading order', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord(),
        won: true,
        score: 900,
        assault: assaultResolution(12, 5),
        storage: null,
      });

      const sections = scene.getSections();
      expect(sections.map((section) => section.key)).toEqual([
        'war-status',
        'last-sortie',
        'map',
        'highlight-hex',
        'controls',
      ]);
      expect(sections.map((section) => section.heading)).toEqual([
        WAR_STATUS_HEADING,
        LAST_SORTIE_HEADING,
        scene.getModel().title,
        HIGHLIGHT_HEX_HEADING,
        CONTROLS_HEADING,
      ]);
      // The rects are the layout's own rect table — no second layout exists.
      for (const section of sections) {
        expect(section.rect).toBe(HEX_MAP_SECTION_RECTS[section.key]);
      }
    });

    it('omits last-sortie from the registry when there is no news', async () => {
      const scene = await bootMap({ payload: ringPayload(1), storage: null });

      expect(scene.getSections().map((section) => section.key)).toEqual([
        'war-status',
        'map',
        'highlight-hex',
        'controls',
      ]);
    });

    it('keeps every section rect in frame and free of overlaps', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord(),
        won: true,
        score: 900,
        assault: assaultResolution(12, 5),
        storage: null,
      });
      const sections = scene.getSections();

      for (const { key, rect } of sections) {
        expect(rect.x, key).toBeGreaterThanOrEqual(0);
        expect(rect.y, key).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.width, key).toBeLessThanOrEqual(GAME_WIDTH);
        expect(rect.y + rect.height, key).toBeLessThanOrEqual(GAME_HEIGHT);
      }
      for (let i = 0; i < sections.length; i += 1) {
        for (let j = i + 1; j < sections.length; j += 1) {
          const a = sections[i].rect;
          const b = sections[j].rect;
          const overlaps =
            a.x < b.x + b.width &&
            b.x < a.x + a.width &&
            a.y < b.y + b.height &&
            b.y < a.y + a.height;
          expect(overlaps, `${sections[i].key} overlaps ${sections[j].key}`).
            toBe(false);
        }
      }
    });

    it('puts every rendered text and arrow inside exactly one section', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord(),
        won: true,
        score: 900,
        assault: assaultResolution(12, 5),
        storage: null,
      });
      const sections = scene.getSections();

      /** Sections whose rect wholly contains `bounds`. */
      const holdersOf = (bounds: {
        x: number;
        y: number;
        right: number;
        bottom: number;
      }): string[] =>
        sections
          .filter(
            ({ rect }) =>
              bounds.x >= rect.x &&
              bounds.y >= rect.y &&
              bounds.right <= rect.x + rect.width &&
              bounds.bottom <= rect.y + rect.height,
          )
          .map(({ key }) => key);

      for (const text of allTexts(scene)) {
        expect(
          holdersOf(text.getBounds()),
          `text "${text.text.slice(0, 24)}" is not in exactly one section`,
        ).toHaveLength(1);
      }
      // Tiles are drawn at the model's axial positions; every arrow endpoint
      // must therefore lie inside the map section.
      const mapRect = HEX_MAP_SECTION_RECTS.map;
      for (const arrow of scene.getArrows()) {
        for (const point of [arrow.from, arrow.to]) {
          expect(point.x).toBeGreaterThanOrEqual(mapRect.x);
          expect(point.y).toBeGreaterThanOrEqual(mapRect.y);
          expect(point.x).toBeLessThanOrEqual(mapRect.x + mapRect.width);
          expect(point.y).toBeLessThanOrEqual(mapRect.y + mapRect.height);
        }
      }
      // Every rendered row's text (the tile labels) is in the map section, so
      // a tile can never be drawn outside the map region it belongs to.
      for (const row of scene.getRows()) {
        if (!row.key.startsWith('hex:')) continue;
        expect(holdersOf(row.text.getBounds())).toEqual(['map']);
      }
    });

    it('drops last-sortie from the registry on a later entry without news', async () => {
      // The transient news is launch data only: a later menu/hangar landing
      // carries none, so the section and its registry entry are both absent.
      const payload = ringPayload(1);
      const scene = await bootMap({
        payload,
        won: true,
        score: 500,
        winBonusMinerals: 100,
        storage: null,
      });
      expect(scene.getSections().map((section) => section.key)).toContain(
        'last-sortie',
      );

      booted!.game.scene.start(HEX_MAP_SCENE_KEY, { payload, storage: null });
      await advanceGame(booted!.game, 200);
      const reentered = booted!.game.scene.getScene(
        HEX_MAP_SCENE_KEY,
      ) as HexMapScene;

      expect(reentered.getSections().map((section) => section.key)).toEqual([
        'war-status',
        'map',
        'highlight-hex',
        'controls',
      ]);
      expect(screenText(reentered)).not.toContain(LAST_SORTIE_HEADING);
      expect(screenText(reentered)).not.toContain('RUN:');
      expect(screenText(reentered)).not.toContain('WIN BONUS');
    });

    it('draws every registry heading inside its own section', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord(),
        won: true,
        score: 900,
        assault: assaultResolution(12, 5),
        storage: null,
      });

      // Registry ↔ drawing: the published heading for a section is the
      // heading actually rendered inside that section's rect.
      for (const section of scene.getSections()) {
        const heading = findTextStartingWith(scene, section.heading);
        expect(insideSection(heading, section.key)).toBe(true);
      }
    });

    it('never lets another section’s text overdraw the ring', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord(),
        won: true,
        score: 900,
        assault: assaultResolution(12, 5),
        storage: null,
      });
      const mapRect = HEX_MAP_SECTION_RECTS.map;

      /** Whether the bounds intersect the map section at all. */
      const touchesMap = (bounds: {
        x: number;
        y: number;
        right: number;
        bottom: number;
      }): boolean =>
        bounds.x < mapRect.x + mapRect.width &&
        mapRect.x < bounds.right &&
        bounds.y < mapRect.y + mapRect.height &&
        mapRect.y < bounds.bottom;

      for (const text of allTexts(scene)) {
        // Tile labels, the map title and the run-result line legitimately sit
        // in the map section; everything else must stay clear of the ring.
        if (insideSection(text, 'map')) continue;
        expect(
          touchesMap(text.getBounds()),
          `text "${text.text.slice(0, 24)}" strays into the ring`,
        ).toBe(false);
      }
    });
  });

  /**
   * Two-tone attack arrows, the non-colour discriminator and the legend key
   * (AH-0MXCJEU90001Z95C, parent AH-0MXCHSUB60010V8J).
   *
   * **TEST-FIRST.** The shared renderer must draw a resolved (last-sortie)
   * arrow red and an incoming (queued) arrow green, give each kind a redundant
   * non-colour discriminator (`PAST` / `INCOMING`), and add an explicit key to
   * the `CONTROLS` footer. These assertions are authored under `it.fails` (the
   * repo's red-before/green-after convention) and the two-tone renderer child
   * (AH-0MXCJEX7T0055XDN) flips them back to `it`; a leftover `it.fails` then
   * fails loudly.
   *
   * ## Pinned contract
   *
   * - `hexMap.ts` exports `ATTACK_RESOLVED_COLOR` (red) and
   *   `ATTACK_INCOMING_COLOR` (green), distinct numbers.
   * - `HexMapArrow` gains `kind: 'resolved' | 'incoming'` and
   *   `discriminator: 'PAST' | 'INCOMING'`; `HexMapView.arrows` carries both
   *   kinds (resolved from `model.arrows`, incoming from
   *   `model.incomingArrows`).
   * - Both kinds are drawn at the arrow depth — above the tile fills (depth 0)
   *   and below the tile labels — and their inline discriminator glyphs sit at
   *   that same depth.
   * - The `CONTROLS` legend carries two arrow-key lines: one names the red /
   *   green colours and their tense, the other names the `PAST` / `INCOMING`
   *   glyphs and the incoming (queued) meaning; the keyboard line stops using
   *   the bare word "arrows".
   */
  describe('two-tone attack arrows and legend key (AH-0MXCJEU90001Z95C)', () => {
    /** The renderer exports this suite pins (not shipped on pre-change HEAD). */
    interface TwoToneRendererContract {
      readonly ATTACK_RESOLVED_COLOR: number;
      readonly ATTACK_INCOMING_COLOR: number;
    }

    /**
     * Non-literal specifier so TypeScript does not resolve the renderer's
     * (not yet exported) names at type-check time. Vitest still resolves it at
     * runtime — the same technique `src/core/enemyForceField.test.ts` uses.
     */
    const TWO_TONE_RENDERER_MODULE = './hangarWar/hexMap';

    async function twoToneRenderer(): Promise<TwoToneRendererContract> {
      return (await import(
        TWO_TONE_RENDERER_MODULE
      )) as TwoToneRendererContract;
    }

    /** One drawn arrow, as the two-tone view contract publishes it. */
    interface TwoToneArrow {
      readonly hexId: string;
      readonly attackerOriginId: string;
      readonly from: { readonly x: number; readonly y: number };
      readonly to: { readonly x: number; readonly y: number };
      readonly kind: 'resolved' | 'incoming';
      readonly discriminator: 'PAST' | 'INCOMING';
    }

    /** The model's incoming-arrow list this item pins. */
    interface IncomingArrowModel extends HexMapModel {
      readonly incomingArrows: HexMapModel['incomingArrows'];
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

    /** The RGB channels of a packed renderer colour. */
    function channels(colour: number): { r: number; g: number; b: number } {
      return {
        r: (colour >> 16) & 0xff,
        g: (colour >> 8) & 0xff,
        b: colour & 0xff,
      };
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
        } else if (
          command === FILL_STYLE ||
          command === GRADIENT_FILL_STYLE
        ) {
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
      const t =
        ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared;
      // Only the shaft's interior counts: the tile centres are its endpoints
      // and no hexagon corner lies on it.
      if (t <= 0.05 || t >= 0.95) return Infinity;
      return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    }

    /** The graphics objects that draw a stroke on the `from → to` shaft. */
    function graphicsOnSegment(
      scene: Phaser.Scene,
      from: { readonly x: number; readonly y: number },
      to: { readonly x: number; readonly y: number },
    ): Phaser.GameObjects.Graphics[] {
      return scene.children.list.filter(
        (child): child is Phaser.GameObjects.Graphics =>
          child instanceof Phaser.GameObjects.Graphics &&
          colouredPoints(child).some(
            (point) =>
              point.colour !== null &&
              distanceToSegment(point, from, to) < 1.5,
          ),
      );
    }

    /** The distinct line colours drawn on the `from → to` shaft. */
    function lineColoursOnSegment(
      scene: Phaser.Scene,
      from: { readonly x: number; readonly y: number },
      to: { readonly x: number; readonly y: number },
    ): number[] {
      const colours = new Set<number>();
      for (const graphics of graphicsOnSegment(scene, from, to)) {
        for (const point of colouredPoints(graphics)) {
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
      rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
    ): boolean {
      const bounds = text.getBounds();
      return (
        bounds.x >= rect.x &&
        bounds.y >= rect.y &&
        bounds.right <= rect.x + rect.width &&
        bounds.bottom <= rect.y + rect.height
      );
    }

    /** Texts whose content is exactly `value` and that sit inside `rect`. */
    function textsInside(
      scene: Phaser.Scene,
      rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
      value?: string,
    ): Phaser.GameObjects.Text[] {
      return scene.children.list.filter(
        (child): child is Phaser.GameObjects.Text =>
          child instanceof Phaser.GameObjects.Text &&
          (value === undefined || child.text === value) &&
          insideRect(child, rect),
      );
    }

    /** The tile labels' shared depth (the arrow must stay below it). */
    function tileLabelDepth(scene: HexMapScene): number {
      const depths = scene
        .getRows()
        .filter((row) => row.key.startsWith('hex:'))
        .map((row) => row.text.depth);
      expect(depths.length).toBeGreaterThan(0);
      return Math.min(...depths);
    }

    /**
     * A ring-1 payload with a held hex under a queued attack: the target's
     * natural unheld neighbour carries the queue's origin aggression.
     */
    function twoTonePayload(): HangarWarPayload {
      const payload = ringPayload(1);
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

    /** A record with one resolved attack on a displayed ring-1 hex. */
    function twoToneRecord(payload: HangarWarPayload): FrontierTickRecord {
      const target = payload.ring.hexes.find((hex) => hex.id === 'hex-r1-3')!;
      const origin = payload.ring.hexes.find((hex) => hex.id === 'hex-r1-4')!;
      return attackRecord({
        attacks: [
          recordAttack({
            hexId: target.id,
            attackerOriginId: origin.id,
            attackerOrigin: { q: origin.q, r: origin.r },
          }),
        ],
      });
    }

    it(
      'draws the green incoming arrow from a telegraphed frontier tick (AH-0MXCHSUB60010V8J)',
      async () => {
        const { ATTACK_INCOMING_COLOR } = await twoToneRenderer();
        // A ring-1 payload with one held hex: a passing frontier draw now
        // QUEUES the attack (telegraph) instead of resolving it, so the map the
        // player lands on carries a pending attack — and the renderer draws its
        // green INCOMING arrow.
        const base = ringPayload(1);
        for (const hex of base.ring.hexes) hex.aggression = 0;
        const held = base.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!;
        held.held = true;
        held.bossDefeated = true;
        held.defender = {
          hullId: 'hull-1',
          defenceRating: 0,
          bankedMinerals: 0,
        };
        const tick = runFrontierTick(base, {
          tuning: { ...DEFAULT_FRONTIER_TUNING, attackChancePercent: 100 },
        });
        expect(tick.record.attacks).toEqual([]);
        expect(tick.payload.pendingAttacks).toHaveLength(1);

        const scene = await bootMap({
          payload: tick.payload,
          record: tick.record,
          storage: null,
        });
        const model = scene.getModel() as IncomingArrowModel;
        expect(model.incomingArrows.length).toBeGreaterThan(0);
        const incoming = model.incomingArrows[0];
        expect(incoming.hexId).toBe('hex-r1-1');

        const targetIntel = model.hexes.find(
          (hex) => hex.id === incoming.hexId,
        )!;
        const from = axialToPixel(
          incoming.attackerOrigin.q,
          incoming.attackerOrigin.r,
        );
        const to = axialToPixel(targetIntel.q, targetIntel.r);
        expect(lineColoursOnSegment(scene, from, to)).toContain(
          ATTACK_INCOMING_COLOR,
        );
        expect(
          textsInside(scene, HEX_MAP_SECTION_RECTS.map, 'INCOMING').length,
        ).toBeGreaterThan(0);
      },
    );

    it(
      'exports distinct red (resolved) and green (incoming) arrow colours',
      async () => {
        const { ATTACK_RESOLVED_COLOR, ATTACK_INCOMING_COLOR } =
          await twoToneRenderer();

        expect(typeof ATTACK_RESOLVED_COLOR).toBe('number');
        expect(typeof ATTACK_INCOMING_COLOR).toBe('number');
        expect(ATTACK_RESOLVED_COLOR).not.toBe(ATTACK_INCOMING_COLOR);

        // Red reads as "damage taken", green as "incoming threat".
        const resolved = channels(ATTACK_RESOLVED_COLOR);
        const incoming = channels(ATTACK_INCOMING_COLOR);
        expect(resolved.r).toBeGreaterThan(resolved.g);
        expect(resolved.r).toBeGreaterThan(resolved.b);
        expect(incoming.g).toBeGreaterThan(incoming.r);
        expect(incoming.g).toBeGreaterThan(incoming.b);
      },
    );

    it(
      'draws resolved arrows red and incoming arrows green, each with a distinct glyph, between the tile fills and labels',
      async () => {
        const { ATTACK_RESOLVED_COLOR, ATTACK_INCOMING_COLOR } =
          await twoToneRenderer();
        const payload = twoTonePayload();
        const scene = await bootMap({
          payload,
          record: twoToneRecord(payload),
          storage: null,
        });
        const model = scene.getModel() as IncomingArrowModel;

        // The resolved (last-sortie) arrows carry the resolved kind and glyph.
        const arrows = scene.getArrows() as unknown as readonly TwoToneArrow[];
        const resolvedArrows = arrows.filter(
          (arrow) => arrow.kind === 'resolved',
        );
        expect(resolvedArrows.length).toBeGreaterThan(0);
        expect(
          resolvedArrows.every((arrow) => arrow.discriminator === 'PAST'),
        ).toBe(true);

        // The queued attack publishes the incoming (green) arrow on the model.
        expect(model.incomingArrows?.length ?? 0).toBeGreaterThan(0);
        const incoming = model.incomingArrows![0];
        const targetIntel = model.hexes.find(
          (hex) => hex.id === incoming.hexId,
        )!;
        const incomingFrom = axialToPixel(
          incoming.attackerOrigin.q,
          incoming.attackerOrigin.r,
        );
        const incomingTo = axialToPixel(targetIntel.q, targetIntel.r);

        // Each kind's drawn shaft uses that kind's own exported colour.
        const resolvedFrom = resolvedArrows[0].from;
        const resolvedTo = resolvedArrows[0].to;
        expect(
          lineColoursOnSegment(scene, resolvedFrom, resolvedTo),
        ).toContain(ATTACK_RESOLVED_COLOR);
        expect(
          lineColoursOnSegment(scene, incomingFrom, incomingTo),
        ).toContain(ATTACK_INCOMING_COLOR);
        expect(
          lineColoursOnSegment(scene, incomingFrom, incomingTo),
        ).not.toContain(ATTACK_RESOLVED_COLOR);

        // The redundant non-colour discriminator is drawn on the map itself
        // (not only in the legend), below the tile labels so it never covers
        // a tile's text.
        const mapRect = HEX_MAP_SECTION_RECTS.map;
        const pastGlyphs = textsInside(scene, mapRect, 'PAST');
        const incomingGlyphs = textsInside(scene, mapRect, 'INCOMING');
        expect(pastGlyphs.length).toBeGreaterThan(0);
        expect(incomingGlyphs.length).toBeGreaterThan(0);

        // Both kinds sit between the tile fills (depth 0) and the tile labels.
        const labelDepth = tileLabelDepth(scene);
        expect(labelDepth).toBeGreaterThan(0);
        const arrowGraphics = [
          ...graphicsOnSegment(scene, resolvedFrom, resolvedTo),
          ...graphicsOnSegment(scene, incomingFrom, incomingTo),
        ];
        expect(arrowGraphics.length).toBeGreaterThan(0);
        for (const graphics of arrowGraphics) {
          expect(graphics.depth).toBeGreaterThan(0);
          expect(graphics.depth).toBeLessThan(labelDepth);
        }
        for (const glyph of [...pastGlyphs, ...incomingGlyphs]) {
          expect(glyph.depth).toBeGreaterThan(0);
          expect(glyph.depth).toBeLessThan(labelDepth);
        }
      },
    );

    it(
      'adds the two-tone key to the controls footer and keeps the section registry unchanged',
      async () => {
        const payload = twoTonePayload();
        const scene = await bootMap({
          payload,
          record: twoToneRecord(payload),
          storage: null,
        });
        const controlsRect = HEX_MAP_SECTION_RECTS.controls;
        const controlsTexts = textsInside(scene, controlsRect);

        // Two explicit key lines: colours + tense, then glyphs + meaning.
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
        // AC6: the key names the incoming arrow's meaning — an attack queued
        // on a held hex — not just the tense.
        expect(glyphKey!.text).toMatch(/held hex/i);

        // The keyboard-navigation line now names keys, never "arrows".
        const keyboard = controlsTexts.find(
          (text) => /spatial/i.test(text.text) && /linear/i.test(text.text),
        );
        expect(keyboard).toBeDefined();
        expect(keyboard!.text).toMatch(/keys?/i);
        expect(keyboard!.text).not.toMatch(/\barrows\b/i);
        expect(controlsTexts.map((text) => text.text)).not.toContain(
          'arrows — spatial · tab — linear',
        );

        // Every key line and the hint stay inside the reflowed footer.
        for (const text of [...keyLines, keyboard!]) {
          expect(insideRect(text, controlsRect)).toBe(true);
        }
        const hint = findTextStartingWith(scene, HEX_MAP_HINT);
        expect(insideRect(hint, controlsRect)).toBe(true);

        // The key adds no new section kind: the resolved-attack result lines
        // are transient last-sortie news (AH-0MXNVH216005CG5W), so the
        // registry is the base four plus the existing last-sortie panel.
        expect(scene.getSections().map((section) => section.key)).toEqual([
          'war-status',
          'last-sortie',
          'map',
          'highlight-hex',
          'controls',
        ]);
      },
    );
  });

  /**
   * Arrow tooltips, pointer safety and clamped placement
   * (AH-0MXCJEV0H001R2GA, parent AH-0MXCHSUB60010V8J).
   *
   * **TEST-FIRST.** Each drawn two-tone arrow must reveal that attack's own
   * numbers on hover, without stealing a tile's activation, and the tooltip
   * must stay inside the 960×540 frame at the map's edges. These assertions
   * are authored under `it.fails` (the repo's red-before/green-after
   * convention, see `src/core/levelScaling.test.ts`) so this suite stays green
   * on pre-change HEAD while pinning the post-change contract; the tooltip
   * renderer child (AH-0MXCJEY1Z008F3ND) flips them back to `it`, and a
   * leftover `it.fails` then fails loudly.
   *
   * ## Pinned contract
   *
   * - `HexMapArrow` gains `hitArea` — a **hover-only, pointer-transparent**
   *   band over the arrow's shaft. It registers `pointerover` / `pointerout`
   *   and **no** `pointerdown`, is never input-enabled, and the hover itself is
   *   resolved by one scene-level `pointermove` pass, so the band can never sit
   *   above a tile's click zone and swallow its activation.
   * - `HexMapView` (and the scene) gains `getTooltipText()` and
   *   `isTooltipVisible()`. Hovering an arrow's hit area fills and shows the
   *   tooltip; pointer-out hides it.
   * - The tooltip is clamped inside the 960×540 frame after it is filled.
   * - Resolved (red) text copies the report row's own numbers — attacking
   *   force, `AGG` value, aggression multiplier, jitter, defender rating,
   *   margin and `HELD`/`FELL` — plus the attacked hex's record aggression
   *   delta (`from → to (±n)`) when one exists, and no delta line when it does
   *   not.
   * - Incoming (green) text copies the model's `incomingArrows` preview —
   *   force, origin id, origin aggression, attack strength vs defender rating,
   *   margin and `HOLDS`/`FALLS`.
   */
  describe('arrow tooltips and pointer safety (AH-0MXCJEV0H001R2GA)', () => {
    /** The hover-only object a drawn arrow exposes. */
    interface TooltipHitArea {
      emit(event: string, ...args: unknown[]): unknown;
      listenerCount?(event: string): number;
      /** Phaser's per-object input record; `null` when not input-enabled. */
      readonly input?: unknown;
    }

    /** One drawn arrow, as the tooltip view contract publishes it. */
    interface TooltipArrow {
      readonly key: string;
      readonly hexId: string;
      readonly attackerOriginId: string;
      readonly from: { readonly x: number; readonly y: number };
      readonly to: { readonly x: number; readonly y: number };
      readonly hitArea: TooltipHitArea;
    }

    /** The view/scene seams this item pins (not shipped on pre-change HEAD). */
    interface TooltipView {
      getTooltipText(): string;
      isTooltipVisible(): boolean;
    }

    /** The model's incoming-arrow list (pinned by the sibling model item). */
    interface IncomingArrowModel {
      readonly incomingArrows?: readonly {
        readonly key: string;
        readonly hexId: string;
        readonly attackerOriginId: string;
        readonly attackerOrigin: { readonly q: number; readonly r: number };
        readonly force: number;
        readonly originAggression: number;
        readonly attackStrength: number;
        readonly defenderRating: number;
        readonly margin: number;
        readonly outcome: 'held' | 'fell';
      }[];
    }

    const drawnArrows = (scene: HexMapScene): readonly TooltipArrow[] =>
      scene.getArrows() as unknown as readonly TooltipArrow[];

    const tooltipView = (scene: HexMapScene): TooltipView =>
      scene as unknown as TooltipView;

    /** Every visible text object carrying `value` (the tooltip's own text). */
    function visibleTextsWith(
      scene: Phaser.Scene,
      value: string,
    ): Phaser.GameObjects.Text[] {
      return scene.children.list.filter(
        (child): child is Phaser.GameObjects.Text =>
          child instanceof Phaser.GameObjects.Text &&
          child.visible &&
          child.text === value,
      );
    }

    /**
     * A ring-1 payload with a held, defended hex under a queued attack: the
     * shipped model publishes an incoming (green) arrow from the target's
     * natural unheld neighbour.
     */
    function incomingArrowPayload(): HangarWarPayload {
      const payload = ringPayload(1);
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

    /** A ring-2 payload with every hex held, so the outermost tiles are drawn. */
    function edgePayload(): HangarWarPayload {
      const payload = ringPayload(2);
      for (const hex of payload.ring.hexes) {
        hex.held = true;
        hex.bossDefeated = true;
        hex.defender = {
          hullId: 'hull-1',
          defenceRating: 5,
          bankedMinerals: 0,
        };
      }
      return payload;
    }

    /** A record attacking the ring's rightmost and bottom-most tiles. */
    function edgeRecord(payload: HangarWarPayload): FrontierTickRecord {
      const attack = (targetId: string, originId: string) => {
        const target = payload.ring.hexes.find((hex) => hex.id === targetId)!;
        const origin = payload.ring.hexes.find((hex) => hex.id === originId)!;
        return recordAttack({
          hexId: target.id,
          attackerOriginId: origin.id,
          attackerOrigin: { q: origin.q, r: origin.r },
        });
      };
      return attackRecord({
        attacks: [
          attack('hex-r2-12', 'hex-r2-11'),
          attack('hex-r2-7', 'hex-r2-9'),
        ],
      });
    }

    it(
      "shows a resolved arrow's own numbers and its aggression delta in a hover tooltip",
      async () => {
        const payload = attackPayload();
        const delta = { hexId: 'hex-held', from: 3, to: 1, delta: -2 };
        const record = attackRecord({ deltas: [delta] });
        const scene = await bootMap({ payload, record, storage: null });
        const row = buildDefenceReport(payload, record).rows[0];
        const arrow = drawnArrows(scene).find(
          (entry) => entry.key === `arrow:${row.hexId}`,
        );
        expect(arrow, 'no drawn arrow for the attacked hex').toBeDefined();

        const view = tooltipView(scene);
        expect(view.isTooltipVisible()).toBe(false);
        arrow!.hitArea.emit('pointerover');

        expect(view.isTooltipVisible()).toBe(true);
        const text = view.getTooltipText();
        // Every figure is the report row's own value (no re-derivation):
        // `atk 4 × AGG 3 (145%, jitter +6%) = 6 vs bot 2` and `margin -4`.
        expect(text).toContain(`atk ${row.attackingForce}`);
        expect(text).toContain(`AGG ${row.aggression}`);
        expect(text).toContain(`${row.aggressionMultiplierPercent}%`);
        expect(text).toContain(
          `${row.jitterPercent > 0 ? '+' : ''}${row.jitterPercent}%`,
        );
        expect(text).toContain(`bot ${row.defenderRating}`);
        expect(text).toContain(`margin ${row.margin}`);
        expect(text).toContain('FELL');
        // The record's own delta (`from → to (±n)`).
        expect(text).toMatch(
          new RegExp(`${delta.from}\\s*→\\s*${delta.to}`),
        );
        expect(text).toContain(`${delta.delta}`);

        // Pointer-out hides the tooltip.
        arrow!.hitArea.emit('pointerout');
        expect(view.isTooltipVisible()).toBe(false);
      },
    );

    it(
      'omits the aggression-change line when the record carries no delta for the arrow',
      async () => {
        const payload = attackPayload();
        const record = attackRecord({ deltas: [] });
        const scene = await bootMap({ payload, record, storage: null });
        const row = buildDefenceReport(payload, record).rows[0];
        const arrow = drawnArrows(scene).find(
          (entry) => entry.key === `arrow:${row.hexId}`,
        );
        expect(arrow).toBeDefined();

        const view = tooltipView(scene);
        arrow!.hitArea.emit('pointerover');
        const text = view.getTooltipText();

        // The row's own arithmetic is still shown…
        expect(text).toContain(`atk ${row.attackingForce}`);
        expect(text).toContain(`AGG ${row.aggression}`);
        // …but no aggression transition is invented.
        expect(text).not.toMatch(/\d+\s*→\s*\d+/);
      },
    );

    it(
      "shows an incoming arrow's own preview numbers in a hover tooltip",
      async () => {
        const payload = incomingArrowPayload();
        const scene = await bootMap({ payload, storage: null });
        const model = scene.getModel() as unknown as IncomingArrowModel;
        const incoming = model.incomingArrows?.[0];
        expect(incoming, 'the model publishes no incoming arrow').toBeDefined();
        const arrow = drawnArrows(scene).find(
          (entry) => entry.key === incoming!.key,
        );
        expect(arrow, 'no drawn arrow for the incoming attack').toBeDefined();

        const view = tooltipView(scene);
        arrow!.hitArea.emit('pointerover');
        expect(view.isTooltipVisible()).toBe(true);
        const text = view.getTooltipText();

        // Every figure is the incoming descriptor's own value.
        expect(text).toMatch(
          new RegExp(`(?:force|atk)\\s*:?\\s*${incoming!.force}\\b`, 'i'),
        );
        expect(text).toContain(
          `(${incoming!.attackerOrigin.q}, ${incoming!.attackerOrigin.r})`,
        );
        expect(text).not.toContain(incoming!.attackerOriginId);
        expect(text).toMatch(
          new RegExp(`AGG\\s*${incoming!.originAggression}\\b`),
        );
        expect(text).toMatch(
          new RegExp(
            `\\b${incoming!.attackStrength}\\b[^\\n]*\\b${incoming!.defenderRating}\\b`,
          ),
        );
        expect(text).toContain(
          incoming!.outcome === 'held' ? 'HOLDS' : 'FALLS',
        );
        expect(text).toMatch(
          new RegExp(`margin\\s*:?\\s*\\+?${incoming!.margin}\\b`),
        );

        arrow!.hitArea.emit('pointerout');
        expect(view.isTooltipVisible()).toBe(false);
      },
    );

    it(
      'keeps the tooltip inside the 960x540 frame when an arrow sits at the map edge',
      async () => {
        const payload = edgePayload();
        const scene = await bootMap({
          payload,
          record: edgeRecord(payload),
          storage: null,
        });
        const arrows = drawnArrows(scene);
        expect(arrows.length).toBeGreaterThan(0);
        const view = tooltipView(scene);

        let sawEdgeArrow = false;
        for (const arrow of arrows) {
          arrow.hitArea.emit('pointerover');
          expect(view.isTooltipVisible()).toBe(true);
          const text = view.getTooltipText();
          const tooltipTexts = visibleTextsWith(scene, text);
          expect(tooltipTexts.length).toBeGreaterThan(0);
          for (const tooltip of tooltipTexts) {
            const bounds = tooltip.getBounds();
            expect(bounds.x, 'tooltip escapes the left edge').toBeGreaterThanOrEqual(0);
            expect(bounds.y, 'tooltip escapes the top edge').toBeGreaterThanOrEqual(0);
            expect(
              bounds.right,
              'tooltip escapes the right edge',
            ).toBeLessThanOrEqual(GAME_WIDTH);
            expect(
              bounds.bottom,
              'tooltip escapes the bottom edge',
            ).toBeLessThanOrEqual(GAME_HEIGHT);
          }
          // The arrow really does sit at the map's edge (right or bottom).
          if (
            arrow.to.x > 600 ||
            arrow.to.y > 380 ||
            arrow.from.x > 600 ||
            arrow.from.y > 380
          ) {
            sawEdgeArrow = true;
          }
          arrow.hitArea.emit('pointerout');
        }
        expect(sawEdgeArrow, 'no arrow at the map edge was hovered').toBe(
          true,
        );
      },
    );

    it(
      'keeps the arrow hit area hover-only and pointer-transparent so a tile click still activates the tile',
      async () => {
        const payload = attackPayload();
        const record = attackRecord();
        const scene = await bootMap({ payload, record, storage: null });
        const arrow = drawnArrows(scene).find(
          (entry) => entry.key === 'arrow:hex-held',
        );
        expect(arrow, 'no drawn arrow for hex-held').toBeDefined();

        // Pointer-transparent: the hover band is never an input-enabled game
        // object, so it cannot sit above a tile's click zone and swallow its
        // `pointerdown` (Phaser dispatches only the top-most object —
        // `InputPlugin.topOnly` defaults to true).
        expect(
          (arrow!.hitArea as { readonly input?: unknown }).input ?? null,
        ).toBeNull();

        // Hover-only: the hit area registers no click handler…
        expect(arrow!.hitArea.listenerCount?.('pointerdown') ?? 0).toBe(0);

        // …and the hover is resolved by one scene-level pointer pass, so a
        // real pointer over the shaft still opens that arrow's tooltip.
        const view = tooltipView(scene);
        scene.input.emit('pointermove', {
          worldX: (arrow!.from.x + arrow!.to.x) / 2,
          worldY: (arrow!.from.y + arrow!.to.y) / 2,
        });
        expect(view.isTooltipVisible()).toBe(true);
        // A pointer clear of every shaft closes the tooltip again.
        scene.input.emit('pointermove', { worldX: 2, worldY: 2 });
        expect(view.isTooltipVisible()).toBe(false);

        // …so a pointer-down on the arrow activates nothing.
        arrow!.hitArea.emit('pointerdown');
        await advanceGame(booted!.game, 350);
        expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(false);
        expect(booted!.game.scene.isActive('PlayScene')).toBe(false);

        // A click on the tile the arrow points at still deploys/inspects it.
        const row = scene
          .getRows()
          .find((entry) => entry.key === 'hex:hex-held')!;
        row.text.emit('pointerdown');
        await advanceGame(booted!.game, 350);
        expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(true);
        const hangar = booted!.game.scene.getScene(
          HANGAR_SCENE_KEY,
        ) as HangarScene;
        expect(hangar.getModel().deployRow.hexId).toBe('hex-held');
      },
    );
  });

  /**
   * The ~1px hex gap (AH-0MWPO52IE008DDO2).
   *
   * Adjacent hexes are drawn edge-to-edge, so a 2px border on the shared
   * outline coincides with its neighbour's and the later-painted tile's fill +
   * border hide the earlier one's. The renderer insets every drawn hexagon
   * ({@link drawnHexSize}, one shared `drawHexagon`) so the two borders keep a
   * visible {@link HEX_GAP} strip of background between them — at the
   * held/unheld frontier both the green and the red border stay visible.
   */
  describe('hex gap geometry (AH-0MWPO52IE008DDO2)', () => {
    it('derives the drawn size from the awaited ~1px visible gap', () => {
      // Two neighbouring axial cells sit `HEX_SIZE·√3` apart centre-to-centre.
      // Each is drawn at `drawnHexSize(HEX_SIZE)`, so its facing vertical
      // edges are `drawnHexSize·√3/2` from its centre, and the two 2px
      // borders (each centred on its own outline) leave the gap below.
      const centreGap = HEX_SIZE * Math.sqrt(3);
      const drawn = drawnHexSize(HEX_SIZE);
      const outlineGap =
        centreGap - 2 * drawn * (Math.sqrt(3) / 2);
      const visibleGap = outlineGap - HEX_BORDER_WIDTH;
      // The shared constant is the ~1px gap the ACs promise.
      expect(visibleGap).toBeGreaterThan(0);
      expect(visibleGap).toBeCloseTo(HEX_GAP);
      expect(drawn).toBeLessThan(HEX_SIZE);
      // The inset is a real shrink, not a constant only: an un-inset hexagon
      // would leave `-HEX_BORDER_WIDTH` of visible gap (borders exactly
      // coincide and the later one wins).
      const uninsetGap = centreGap - 2 * HEX_SIZE * (Math.sqrt(3) / 2);
      expect(uninsetGap - HEX_BORDER_WIDTH).toBe(-HEX_BORDER_WIDTH);
    });

    it('applies the same inset to the hangar marker', () => {
      expect(drawnHexSize(HANGAR_SIZE)).toBeLessThan(HANGAR_SIZE);
      expect(drawnHexSize(HANGAR_SIZE)).toBeCloseTo(
        HANGAR_SIZE - (HEX_GAP + HEX_BORDER_WIDTH) / Math.sqrt(3),
      );
    });

    it('keeps every ring-2 tile inside the map section rect at the inset size', () => {
      const mapRect = HEX_MAP_SECTION_RECTS.map;
      const payload = ringPayload(2);
      for (const hex of payload.ring.hexes) {
        const centre = axialToPixel(hex.q, hex.r);
        for (const corner of hexCorners(
          centre.x,
          centre.y,
          drawnHexSize(HEX_SIZE),
        )) {
          expect(
            corner.x,
            `ring-2 hex ${hex.id} right edge escapes the map rect`,
          ).toBeLessThanOrEqual(mapRect.x + mapRect.width);
          expect(corner.x, `ring-2 hex ${hex.id} left edge escapes the map rect`)
            .toBeGreaterThanOrEqual(mapRect.x);
          expect(
            corner.y,
            `ring-2 hex ${hex.id} bottom edge escapes the map rect`,
          ).toBeLessThanOrEqual(mapRect.y + mapRect.height);
          expect(corner.y, `ring-2 hex ${hex.id} top edge escapes the map rect`)
            .toBeGreaterThanOrEqual(mapRect.y);
        }
      }
    });
  });

  /**
   * Render-level hex gap (AH-0MWPO52IE008DDO2): the scene draws every hexagon
   * through the shared `drawHexagon` at `drawnHexSize`, so a held (green) and
   * an unheld (red) hexagon start from uncoincident outlines. The command
   * buffer of each tile's graphics is inspected — the same technique the
   * entity body-style tests use (Scout.test.ts) — so the assertion pins the
   * actual drawing, not just the constant.
   */
  describe('hex gap render (AH-0MWPO52IE008DDO2)', () => {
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

    it('draws every displayed hex and the hangar marker through the shared inset', async () => {
      // A held hex next to an unheld neighbour: the frontier case where, pre
      // fix, the unheld hex's border covered the held one's.
      const scene = await bootMap({
        payload: heldPayload('hex-r1-1'),
        storage: null,
      });
      const model = scene.getModel();
      // Every tile/hangar graphics is a fresh `scene.add.graphics()` at (0,0)
      // whose hexagon corners are absolute world coordinates, so a hexagon is
      // identified by its drawn points alone.
      const drawn = (child: Phaser.GameObjects.Graphics) =>
        drawnPoints(child);
      const hexPoints = new Map<
        string,
        Array<{ x: number; y: number }>
      >();
      for (const child of scene.children.list) {
        if (!(child instanceof Phaser.GameObjects.Graphics)) continue;
        const points = drawn(child);
        for (const hex of model.hexes) {
          if (!hex.displayed) continue;
          const axial = axialToPixel(hex.q, hex.r);
          if (hasInsetHexagon(points, axial, HEX_SIZE)) {
            hexPoints.set(hex.id, points);
          }
        }
        // The hangar marker at the map's centre.
        const hangar = axialToPixel(0, 0);
        if (hasInsetHexagon(points, hangar, HANGAR_SIZE)) {
          hexPoints.set('hangar', points);
        }
      }

      const displayed = model.hexes.filter((hex) => hex.displayed);
      expect(displayed.length).toBeGreaterThan(0);
      for (const hex of displayed) {
        expect(
          hexPoints.get(hex.id),
          `no inset hexagon drawn for ${hex.id}`,
        ).toBeDefined();
      }
      // The hangar marker is drawn with the same inset.
      expect(hexPoints.get('hangar'), 'no inset hangar marker drawn').toBeDefined();
    });
  });

  /**
   * Incoming-arrow accessors, the transient/queue-driven split and the
   * no-war-change rule (AH-0MXCJEVRJ0049KFB, parent AH-0MXCHSUB60010V8J).
   *
   * Pins the scene seams the shared renderer already publishes: `getArrows()`
   * still returns the resolved (red, record-driven) arrows, a sibling
   * `getIncomingArrows()` returns the incoming (green, queue-driven) arrows,
   * the record-driven resolved arrows stay transient while the green arrows
   * follow the persisted `pendingAttacks` queue, and the war's resolver/tick
   * stays byte-identical (this is a presentation change only).
   */
  describe('incoming-arrow accessors and transient-arrow rules (AH-0MXCJEVRJ0049KFB)', () => {
    /** A ring-1 payload with a held, defended hex under a queued attack. */
    function queuedPayload(): HangarWarPayload {
      const payload = ringPayload(1);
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

    it('keeps getArrows() returning the resolved arrows in the record order', async () => {
      const payload = attackPayload();
      const record = attackRecord();
      const scene = await bootMap({ payload, record, storage: null });

      const resolved = scene.getArrows().filter((a) => a.kind === 'resolved');
      expect(
        resolved.map((arrow) => [arrow.hexId, arrow.attackerOriginId]),
      ).toEqual(
        record.attacks.map((attack) => [
          attack.hexId,
          attack.attackerOriginId,
        ]),
      );
    });

    it('publishes the queued attacks through getIncomingArrows()', async () => {
      const payload = queuedPayload();
      const scene = await bootMap({ payload, storage: null });
      const model = scene.getModel();

      expect(model.incomingArrows.length).toBe(1);
      const incoming = scene.getIncomingArrows();
      expect(incoming).toHaveLength(1);
      expect(incoming[0].kind).toBe('incoming');
      expect(incoming[0].key).toBe(model.incomingArrows[0].key);
      expect(incoming[0].hexId).toBe('hex-r1-1');
    });

    it('returns no incoming arrows for an empty queue', async () => {
      const payload = attackPayload();
      payload.pendingAttacks = [];
      const scene = await bootMap({ payload, storage: null });
      expect(scene.getIncomingArrows()).toEqual([]);
    });

    it('draws no resolved arrows for a landing with no record', async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        storage: null,
      });
      expect(scene.getArrows().filter((a) => a.kind === 'resolved')).toEqual(
        [],
      );
    });

    /** A tick record attacking the queued payload's held target from its origin. */
    function queuedRecord(payload: HangarWarPayload): FrontierTickRecord {
      const target = payload.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!;
      const origin = attackingNeighbour(target, payload.ring.hexes)!;
      return attackRecord({
        attacks: [
          recordAttack({
            hexId: target.id,
            attackerOriginId: origin.id,
            attackerOrigin: { q: origin.q, r: origin.r },
          }),
        ],
      });
    }

    it(
      'keeps the resolved arrows transient while the incoming arrows follow the queue',
      async () => {
        const payload = queuedPayload();
        const scene = await bootMap({
          payload,
          record: queuedRecord(payload),
          storage: null,
        });
        expect(scene.getArrows().some((a) => a.kind === 'resolved')).toBe(true);
        expect(scene.getIncomingArrows().length).toBeGreaterThan(0);

        // Re-entering without a record: the red arrows (transient launch data)
        // are gone, the green arrows (the persisted queue) remain.
        booted!.game.scene.start(HEX_MAP_SCENE_KEY, { payload, storage: null });
        await advanceGame(booted!.game, 200);
        const reentered = booted!.game.scene.getScene(
          HEX_MAP_SCENE_KEY,
        ) as HexMapScene;
        expect(
          reentered.getArrows().filter((a) => a.kind === 'resolved'),
        ).toEqual([]);
        expect(reentered.getIncomingArrows().length).toBeGreaterThan(0);

        // Re-entering with an emptied queue: the green arrows are gone too.
        const emptied = queuedPayload();
        emptied.pendingAttacks = [];
        booted!.game.scene.start(HEX_MAP_SCENE_KEY, {
          payload: emptied,
          storage: null,
        });
        await advanceGame(booted!.game, 200);
        const noQueue = booted!.game.scene.getScene(
          HEX_MAP_SCENE_KEY,
        ) as HexMapScene;
        expect(noQueue.getIncomingArrows()).toEqual([]);
      },
    );

    it('leaves the war unchanged: an identical input yields an identical tick and payload', () => {
      const payload = queuedPayload();
      const snapshot = JSON.parse(JSON.stringify(payload));
      const first = runFrontierTick(payload);
      const second = runFrontierTick(
        JSON.parse(JSON.stringify(payload)) as HangarWarPayload,
      );

      // No resolver/tick/persistence change: same input, same result…
      expect(second).toEqual(first);
      // …and the map model derivation never mutates the stored payload.
      expect(payload).toEqual(snapshot);
      buildHexMapModel(payload);
      expect(payload).toEqual(snapshot);
    });
  });
});

/**
 * Hover preview of the `HIGHLIGHT HEX` section (AH-0MXB2UT43003DP7D).
 *
 * The pointer previews the hex under it in the right-hand section — intel
 * body, attack row and upgrade row — and leaving reverts to the focused (or
 * default) hex, the hangar screen's established detail-panel pattern.
 * Hovering is read-only: it never moves keyboard focus and never changes what
 * a tile click or `Enter` activates.
 */
describe('HexMapScene — HIGHLIGHT HEX hover preview (AH-0MXB2UT43003DP7D)', () => {
  let booted: BootedGame | null = null;
  const hoverReuse = createReusableBoot();
  afterAll(() => hoverReuse.dispose());

  async function bootMap(data?: object): Promise<HexMapScene> {
    booted = await hoverReuse.boot([
      HexMapScene,
      PlayScene,
      HangarScene,
      BotUpgradeScene,
    ]);
    booted.game.scene.start(HEX_MAP_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(HEX_MAP_SCENE_KEY) as HexMapScene;
  }

  /** The rendered coordinate line of a tile, e.g. `(1,0)` (possibly with tags). */
  function tileCoordinateText(
    scene: Phaser.Scene,
    text: string,
  ): Phaser.GameObjects.Text {
    const found = scene.children.list.find(
      (child): child is Phaser.GameObjects.Text =>
        child instanceof Phaser.GameObjects.Text &&
        child.text.split('\n')[0] === text,
    );
    expect(found, `no coordinate text "${text}"`).toBeDefined();
    return found!;
  }

  /** The tile's whole-area hit zone at the hex centre. */
  function tileZone(
    scene: Phaser.Scene,
    q: number,
    r: number,
  ): Phaser.GameObjects.GameObject {
    const { x, y } = axialToPixel(q, r);
    const found = scene.children.list.find(
      (child) =>
        child.type === 'Zone' &&
        (child as unknown as { x: number; y: number }).x === x &&
        (child as unknown as { x: number; y: number }).y === y,
    );
    expect(found, `no tile zone at (${q},${r})`).toBeDefined();
    return found!;
  }

  it(
    'previews the hovered hex in the section on headline, coordinates and tile area — then reverts on pointerout',
    async () => {
      // two ring-1 hexes: `hex-r1-1` held+defended, the rest unheld.
      const payload = upgradedHeldPayload();
      const scene = await bootMap({ payload, storage: null });

      expect(scene.focusRow('hex:hex-r1-2')).toBe(true);
      expect(scene.getPanelKey()).toBe('hex:hex-r1-2');
      const focusedText = scene.getPanelText();
      expect(scene.isUpgradeVisible()).toBe(false);

      const heldRow = scene.getRows().find((row) => row.key === 'hex:hex-r1-1')!;
      // Headline hover previews the held hex's intel and upgrade row.
      heldRow.text.emit('pointerover');
      expect(scene.getHoveredKey()).toBe('hex:hex-r1-1');
      expect(scene.getPanelKey()).toBe('hex:hex-r1-1');
      expect(scene.getPanelText()).toContain('HEX-R1-1');
      expect(scene.isUpgradeVisible()).toBe(true);
      expect(scene.getUpgradeHexId()).toBe('hex-r1-1');
      expect(scene.getUpgradeText()).toBe(UPGRADE_DEFENCES_LABEL);
      // Hover never moves keyboard focus.
      expect(scene.getFocusedKey()).toBe('hex:hex-r1-2');

      // Pointer leave reverts to the focused hex.
      heldRow.text.emit('pointerout');
      expect(scene.getHoveredKey()).toBeNull();
      expect(scene.getPanelKey()).toBe('hex:hex-r1-2');
      expect(scene.getPanelText()).toBe(focusedText);
      expect(scene.isUpgradeVisible()).toBe(false);

      // The coordinate line triggers the same preview.
      const heldCoords = tileCoordinateText(
        scene,
        `(${payload.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!.q},${
          payload.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!.r
        })`,
      );
      heldCoords.emit('pointerover');
      expect(scene.getPanelKey()).toBe('hex:hex-r1-1');
      heldCoords.emit('pointerout');
      expect(scene.getPanelKey()).toBe('hex:hex-r1-2');

      // The whole tile area (the zone) triggers it too.
      const heldState = payload.ring.hexes.find(
        (hex) => hex.id === 'hex-r1-1',
      )!;
      const zone = tileZone(scene, heldState.q, heldState.r);
      zone.emit('pointerover');
      expect(scene.getPanelKey()).toBe('hex:hex-r1-1');
      zone.emit('pointerout');
      expect(scene.getPanelKey()).toBe('hex:hex-r1-2');
    },
  );

  it(
    'previews the hovered hex attack row and keeps the focused activation target unchanged',
    async () => {
      const scene = await bootMap({
        payload: attackPayload(),
        record: attackRecord(),
        storage: null,
      });

      // Focus the hex involved in no attack; its attack row is hidden.
      expect(scene.focusRow('hex:hex-idle')).toBe(true);
      expect(scene.isLeftPanelVisible()).toBe(false);
      const focusedText = scene.getPanelText();

      // Hover an attacked hex: intel and attack row follow the pointer.
      const attackedRow = scene
        .getRows()
        .find((row) => row.key === 'hex:hex-held')!;
      attackedRow.text.emit('pointerover');
      expect(scene.getHoveredKey()).toBe('hex:hex-held');
      expect(scene.getPanelKey()).toBe('hex:hex-held');
      expect(scene.getPanelText()).toContain('HEX-HELD');
      expect(scene.isLeftPanelVisible()).toBe(true);
      expect(scene.getLeftPanelText()).toContain('(1, 0) — FELL');
      expect(scene.getFocusedKey()).toBe('hex:hex-idle');

      // Pointer leave reverts both the intel and the attack row.
      attackedRow.text.emit('pointerout');
      expect(scene.getHoveredKey()).toBeNull();
      expect(scene.getPanelKey()).toBe('hex:hex-idle');
      expect(scene.getPanelText()).toBe(focusedText);
      expect(scene.isLeftPanelVisible()).toBe(false);

      // Activation still targets the keyboard-focused hex, not a hovered one.
      attackedRow.text.emit('pointerover');
      scene.getRows()
        .find((row) => row.key === 'hex:hex-idle')!
        .text.emit('pointerdown');
      await advanceGame(booted!.game, 350);
      // A tile pointerdown on a hex keeps its own activation target: the
      // focused hex here is idle, and the pointerdown on it deploys/inspects
      // that same hex (hover on another hex never redirects the click).
      expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(true);
      const hangar = booted!.game.scene.getScene(
        HANGAR_SCENE_KEY,
      ) as HangarScene;
      expect(hangar.getModel().deployRow.hexId).toBe('hex-idle');
    },
  );

  it('names the section HIGHLIGHT HEX from the shared constant', async () => {
    const scene = await bootMap({ payload: ringPayload(1), storage: null });

    expect(HIGHLIGHT_HEX_HEADING).toBe('HIGHLIGHT HEX');
    const heading = findTextStartingWith(scene, HIGHLIGHT_HEX_HEADING);
    expect(heading.text).toBe('HIGHLIGHT HEX');
    const section = scene.getSections().find((entry) => entry.key === 'highlight-hex');
    expect(section).toBeDefined();
    expect(section!.heading).toBe('HIGHLIGHT HEX');
    expect(scene.isUpgradeVisible()).toBe(false);
  });
});
