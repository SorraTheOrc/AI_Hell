/**
 * GymHangar tests (AH-0MVUXC074005IGXZ).
 *
 * The hangar gym is the parity surface for the hangar slice: it boots a real
 * scene and renders an **injected** hangar-war payload read-only, so later
 * economy/ring items exercise pure logic here rather than in a bespoke
 * harness. This suite pins:
 *
 * - the scene boots and renders the documented payload summary (salvage,
 *   fleet loadout, ring progress);
 * - the payload is injected through launch data and is never mutated by
 *   rendering (read-only, no purchase logic in the scene);
 * - with nothing injected it renders the deterministic sample fixture, so the
 *   gym is useful on first load and reproducible for capture;
 * - a scripted-scene `setup` is consumed (its seed drives the sample payload)
 *   instead of being silently dropped, mirroring `GymCurveSequencer`;
 * - the index discovers it as "Hangar".
 */

import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import Phaser from 'phaser';

import {
  advanceGame,
  createReusableBoot,
  type BootedGame,
} from '../../test/gameHarness';
import { discoverGymScenes } from '../../utils/gymDiscovery';
import {
  PARTIAL_RING_PAYLOAD,
  VALID_HANGAR_WAR_PAYLOAD,
} from '../../core/hangarWar/fixtures';
import type { HangarWarPayload } from '../../core/hangarWar/types';
import {
  GymHangar,
  GYM_HANGAR_HINT,
  GYM_HANGAR_SCENE_KEY,
  GYM_HANGAR_TITLE,
  GYM_HANGAR_DEFAULT_SEED,
} from './GymHangar';
import {
  buildHangarDetail,
  buildHangarScreenModel,
  buildHangarRightColumnEntries,
  buildHangarSections,
  HANGAR_BUILD_EMPTY_HINT,
  HANGAR_NEUTRAL_MARKER,
  HANGAR_RIGHT_VIEWPORT_BOTTOM_Y,
  HANGAR_RIGHT_VIEWPORT_TOP_Y,
  HANGAR_RIGHT_VISIBLE_ROWS,
  HANGAR_STRONG_MARKER,
  HANGAR_UNLOCK_VIEWPORT_BOTTOM_Y,
  HANGAR_UNLOCK_VISIBLE_ROWS,
  HANGAR_WEAK_BACKGROUND,
  HANGAR_WEAK_COLOR,
  HANGAR_WEAK_MARKER,
  hangarRightMaxScroll,
  hangarUnlockMaxScroll,
} from '../hangarWar/hangarScreen';
import {
  buildHangarDeployment,
} from '../hangarWar/hangarDeployment';
import { POWER_UP_SLOT_CAP } from '../../core/constants';
import { HANGAR_SCENE_KEY, HangarScene } from '../HangarScene';
import {
  HANGAR_CATALOGUE,
  isPurchasableEntry,
  type HangarEntry,
} from '../../data/hangarCatalogue';
import { createRingState } from '../../core/hangarWar/hexRing';
import { createDefaultPayload } from '../../core/hangarWar/hangarWarStore';
import { resolveHexCapture } from '../../core/hangarWar/captureCycle';
import { bankedSalvageFromHangar, runSalvageFromRun } from '../../core/hangarWar/salvageBanking';
import {
  GENERATED_RING_DEFINITIONS,
  GENERATED_RINGS_SEED,
  findGeneratedRingDefinition,
} from '../../core/hangarWar/__fixtures__/generatedRings';

/** Deep, detached copy of a payload (so mutation by the scene is detectable). */
function clonePayload(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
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

describe('GymHangar', () => {
  let booted: BootedGame | null = null;

  /** Boots the scene and re-starts it with `data` (Phaser launch data). */
  async function bootHangar(data?: object): Promise<GymHangar> {
    booted = await reuse.boot([GymHangar]);
    booted.game.scene.start(GYM_HANGAR_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;
  }

  it('boots, shows its title and renders the injected payload', async () => {
    const scene = await bootHangar({ payload: VALID_HANGAR_WAR_PAYLOAD });

    expect(scene.sys.isActive()).toBe(true);
    findTextStartingWith(scene, GYM_HANGAR_TITLE);
    findTextStartingWith(scene, GYM_HANGAR_HINT);

    const lines = scene.getSummaryLines();
    expect(lines.some((line) => line.includes('240 minerals'))).toBe(true);
    expect(lines.some((line) => line.includes('hull-1'))).toBe(true);
    // The shipped hangar screen model is what the gym renders.
    expect(scene.getModel().salvageLine).toContain('240 minerals');
    expect(scene.getModel().unlockRows.length).toBeGreaterThan(0);
  });

  it('renders the shipped hangar screen read-only (same rows, no handlers)', async () => {
    const scene = await bootHangar({ payload: VALID_HANGAR_WAR_PAYLOAD });
    const shipped = buildHangarScreenModel(VALID_HANGAR_WAR_PAYLOAD);

    expect(scene.getModel()).toEqual(shipped);

    expect(scene.getRows().map((row) => row.key)).toEqual([
      ...shipped.unlockRows.map((row) => row.key),
      ...shipped.hullOptions.map((option) => option.key),
      ...shipped.weaponOptions.map((option) => option.key),
      ...shipped.powerUpOptions.map((option) => option.key),
      ...shipped.modifierOptions.map((option) => option.key),
      // The two complementary lists: the fixture owns an unequipped second
      // hull, so it renders in `BUILD` (AH-0MXB2BX8G005MFCC).
      ...shipped.buildOptions.map((option) => option.key),
      ...shipped.savedBuildRows.map((row) => row.key),
      shipped.buildoutRow.key,
      shipped.deployRow.key,
      shipped.mapRow.key,
      shipped.restartRow.key,
    ]);
    // Read-only: no row is actionable, so none is interactive either.
    expect(scene.getRows().every((row) => !row.actionable)).toBe(true);
    expect(scene.getRows().every((row) => row.text.input === null)).toBe(true);
  });

  it('renders the same scrolling unlock tree the game does (AH-0MWWI3ONJ004QRR9)', async () => {
    // A catalogue where every weapon is for sale holds the full 25-row tree
    // while the right-hand loadout stays at the owned weapons. The gym is
    // read-only, so this proves the shared renderer — not a gym copy — windows
    // and scrolls the grown tree.
    const catalogue: HangarEntry[] = HANGAR_CATALOGUE.map((entry) =>
      entry.kind === 'weapon' && !isPurchasableEntry(entry)
        ? { ...entry, minRing: 1, price: { minerals: 1, cores: 0 } }
        : entry,
    );
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.hangar.unlockedHulls = [
      'hull-1',
      'hull-2',
      'hull-3',
      'hull-4',
    ];
    payload.hangar.unlockedWeapons = [
      'spread',
      'wave_laser',
      'ricochet',
      'cluster',
    ];
    payload.hangar.ownedModifiers = ['hardened_plating', 'anti_maw_plating'];

    const scene = await bootHangar({ payload, catalogue });
    const model = scene.getModel();
    expect(model.unlockRows).toHaveLength(28);
    // Read-only: the same rows, none actionable.
    expect(scene.getRows().every((row) => !row.actionable)).toBe(true);

    const unlockRows = model.unlockRows.map(
      (row) => scene.getRows().find((candidate) => candidate.key === row.key)!,
    );
    // The window starts on the first page; the rest is hidden, not drawn over
    // the fixed bottom block.
    const visible = unlockRows.filter((row) => row.text.visible);
    expect(visible).toHaveLength(HANGAR_UNLOCK_VISIBLE_ROWS);
    for (const row of visible) {
      expect(row.text.y).toBeLessThanOrEqual(HANGAR_UNLOCK_VIEWPORT_BOTTOM_Y);
    }

    // Scrolling the shared screen reaches the last row (pointer navigation).
    // Two pages are needed at 28 rows (one page leaves the window short of the
    // end), and the second clamps to the model's maximum.
    const maxScroll = hangarUnlockMaxScroll(model);
    let scroll = 0;
    do {
      scroll = scene.scrollUnlockRows(HANGAR_UNLOCK_VISIBLE_ROWS);
    } while (scroll < maxScroll);
    expect(scroll).toBe(maxScroll);
    const lastRow = unlockRows.at(-1)!;
    expect(lastRow.text.visible).toBe(true);
    expect(lastRow.text.y).toBeLessThanOrEqual(
      HANGAR_UNLOCK_VIEWPORT_BOTTOM_Y,
    );
  });

  it('renders the same scrolling right column the game does (AH-0MWWRQ8PX0088NQR)', async () => {
    // A veteran hangar: four hulls, every shipped weapon, two modifiers and a
    // saved build. The right column would overflow the fixed block unscrolled,
    // so the shared renderer windows it — and the gym, which owns no second
    // renderer, renders that identical window read-only (gym↔game parity).
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.ring = createRingState(1, GENERATED_RING_DEFINITIONS);
    payload.seed = GENERATED_RINGS_SEED;
    payload.hangar.unlockedHulls = ['hull-1', 'hull-2', 'hull-3', 'hull-4'];
    payload.hangar.unlockedWeapons = [
      'spread',
      'dual',
      'rapid',
      'wave_laser',
      'ricochet',
      'cluster',
      'options',
      'nova',
      'mortar',
      'arc',
      'quake',
      'depth_charge',
      'rear_guard',
      'broadside',
      'railgun',
      'shard_swarm',
      'heavy_slug',
    ];
    payload.hangar.ownedModifiers = ['hardened_plating', 'anti_maw_plating'];
    payload.hangar.activeHull = 'hull-1';
    payload.hangar.activeLoadout = {
      startingWeapons: ['spread'],
      modifiers: [],
    };
    payload.hangar.savedBuilds = [
      {
        id: 'saved-1',
        name: 'Saved One',
        hullId: 'hull-1',
        startingWeapons: ['spread'],
        modifiers: [],
      },
    ];

    const scene = await bootHangar({ payload });
    const model = scene.getModel();

    // One shared code path: the gym's model is the game's model.
    expect(model).toEqual(buildHangarScreenModel(payload));
    // LOADOUT holds the equipped starter; the other owned weapons are BUILD
    // rows, so the column still grows with the roster (AH-0MXB2BX8G005MFCC).
    expect(model.weaponOptions).toHaveLength(1);
    expect(
      model.buildOptions.filter((option) => option.kind === 'weapon'),
    ).toHaveLength(16);
    expect(hangarRightMaxScroll(model)).toBeGreaterThan(0);
    // Read-only: the same rows, none actionable.
    expect(scene.getRows().every((row) => !row.actionable)).toBe(true);

    const rightRows = buildHangarRightColumnEntries(model)
      .filter((entry) => entry.kind !== 'heading')
      .map((entry) => scene.getRows().find((row) => row.key === entry.key)!);
    const visible = rightRows.filter((row) => row.text.visible);
    expect(visible.length).toBeGreaterThan(0);
    for (const row of visible) {
      expect(row.text.y).toBeGreaterThanOrEqual(HANGAR_RIGHT_VIEWPORT_TOP_Y);
      expect(row.text.y).toBeLessThanOrEqual(HANGAR_RIGHT_VIEWPORT_BOTTOM_Y);
    }

    // The gym pages the shared right-column window to the last row.
    expect(scene.scrollRightRows(HANGAR_RIGHT_VISIBLE_ROWS * 10)).toBe(
      hangarRightMaxScroll(model),
    );
    const lastRow = rightRows.at(-1)!;
    expect(lastRow.text.visible).toBe(true);
    expect(lastRow.text.y).toBeLessThanOrEqual(
      HANGAR_RIGHT_VIEWPORT_BOTTOM_Y,
    );
  });

  it('renders the installable power-up rows from the same model, read-only (AH-0MWOV8SMI006W52Z)', async () => {
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.hangar.unlockedPowerUps = ['bomb', 'magnet'];
    payload.hangar.powerUpLevels = [
      { id: 'bomb', level: 1 },
      { id: 'magnet', level: 1 },
    ];

    const scene = await bootHangar({ payload });
    const shipped = buildHangarScreenModel(payload);

    // The gym model is the game's model, power-up rows included.
    expect(scene.getModel()).toEqual(shipped);
    expect(scene.getModel().powerUpOptions.map((option) => option.id)).toEqual([
      'bomb',
      'magnet',
    ]);
    // No handler supplies `onTogglePowerUp`, so the rows render read-only.
    for (const id of ['bomb', 'magnet']) {
      const row = scene.getRows().find((entry) => entry.key === `power-up:${id}`);
      expect(row, `power-up row ${id}`).toBeDefined();
      expect(row!.actionable).toBe(false);
      expect(row!.text.input).toBeNull();
    }
  });

  it('publishes the target intel through the shared model, read-only (AH-0MWMT4QXF0095CBN)', async () => {
    // The fixture ring's ids are not in the authored table, so the shared model
    // publishes the explicit unknown fallback — the gym renders exactly that,
    // and invents no intel of its own. The known-hex parity case lives below.
    const scene = await bootHangar({ payload: VALID_HANGAR_WAR_PAYLOAD });
    const shipped = buildHangarScreenModel(VALID_HANGAR_WAR_PAYLOAD);

    expect(scene.getModel()).toEqual(shipped);
    expect(scene.getModel().bossIntel).toEqual({
      hexId: 'hex-2',
      boss: null,
      strengths: [],
      weaknesses: [],
      known: false,
    });
    findTextStartingWith(scene, 'TARGET INTEL — hex-2');
    expect(findTextStartingWith(scene, 'BOSS: ').text).toBe('BOSS: unknown');
    expect(findTextStartingWith(scene, 'STRENGTHS: ').text).toBe(
      'STRENGTHS: unknown',
    );
    expect(findTextStartingWith(scene, 'WEAKNESSES: ').text).toBe(
      'WEAKNESSES: unknown',
    );
    // No row is marked strong/weak for an unknown boss, and the render stays
    // read-only (no handlers), so the intel changes nothing it can activate.
    expect(
      scene
        .getRows()
        .every((row) => row.matchup !== 'strong' && row.matchup !== 'weak'),
    ).toBe(true);
    expect(scene.getRows().every((row) => !row.actionable)).toBe(true);
  });

  it('renders the known target intel and ▲/▼ matchup marks read-only (AH-0MWMT4STK001PSK4)', async () => {
    // The authored ring makes the default target a hex the shipped definition
    // table knows, so the intel is populated and every owned weapon row carries
    // a matchup verdict. The gym must render the *identical* shared model —
    // intel and marks included — with no handlers, so nothing on the screen can
    // act on the advice.
    //
    // `hex-r1-1` is held so the default target falls to `hex-r1-2`
    // (`shroud-merchant`): since AH-0MWW28ET2002PNI8 both hexes author
    // aggression 1 and the sorted-id tie-break would otherwise pick
    // `hex-r1-1` (`the-dawnbreaker`), which resists none of the owned weapons
    // and so would render no ▲/▼ marks at all.
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.ring = createRingState(1, GENERATED_RING_DEFINITIONS);
    payload.seed = GENERATED_RINGS_SEED;
    const heldHex = payload.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!;
    heldHex.held = true;
    payload.hangar.unlockedHulls = ['hull-1', 'hull-2', 'hull-3', 'hull-4'];
    payload.hangar.unlockedWeapons = [
      'spread',
      'wave_laser',
      'ricochet',
      'cluster',
      'rear_guard',
    ];
    payload.hangar.ownedModifiers = ['hardened_plating', 'anti_maw_plating'];
    payload.hangar.activeHull = 'hull-1';
    payload.hangar.activeLoadout = {
      startingWeapons: ['spread', 'rear_guard'],
      modifiers: [],
    };
    payload.hangar.bankedMinerals = 0;
    payload.hangar.bankedCores = 0;

    const scene = await bootHangar({ payload });
    const shipped = buildHangarScreenModel(payload);
    const targetDefinition = findGeneratedRingDefinition('hex-r1-2')!;

    // One shared code path: the gym's model is the game's model, intel and all.
    expect(scene.getModel()).toEqual(shipped);
    expect(scene.getModel().bossIntel).toEqual({
      hexId: 'hex-r1-2',
      boss: targetDefinition.boss,
      strengths: [...targetDefinition.strengths],
      weaknesses: [...targetDefinition.weaknesses],
      known: true,
    });

    // The generated intel renders through the shared renderer.
    findTextStartingWith(scene, 'TARGET INTEL — hex-r1-2');
    expect(findTextStartingWith(scene, 'BOSS: ').text).toBe(
      `BOSS: ${targetDefinition.boss}`,
    );
    expect(findTextStartingWith(scene, 'STRENGTHS: ').text).toBe(
      `STRENGTHS: ${targetDefinition.strengths.join(', ')}`,
    );
    expect(findTextStartingWith(scene, 'WEAKNESSES: ').text).toBe(
      `WEAKNESSES: ${targetDefinition.weaknesses.join(', ')}`,
    );

    // `rear_guard` is resisted by this boss, `ricochet` counters it — the
    // marks are on the rendered rows.
    const weak = scene.getRows().find((row) => row.key === 'buy:rear_guard')!;
    expect(weak, 'rear_guard unlock row').toBeDefined();
    expect(weak.matchup).toBe('weak');
    expect(weak.label).toContain(HANGAR_WEAK_MARKER);

    const strong = scene.getRows().find((row) => row.key === 'buy:ricochet')!;
    expect(strong, 'ricochet unlock row').toBeDefined();
    expect(strong.matchup).toBe('strong');
    expect(strong.label).toContain(HANGAR_STRONG_MARKER);

    // The loadout selector carries the same verdicts.
    const loadout = scene.getRows().find((row) => row.key === 'weapon:rear_guard')!;
    expect(loadout.matchup).toBe('weak');
    expect(loadout.label).toContain(HANGAR_WEAK_MARKER);

    // Read-only: the intel and marks change nothing the screen can activate.
    expect(scene.getRows().every((row) => !row.actionable)).toBe(true);
    expect(scene.getRows().every((row) => row.text.input === null)).toBe(true);
  });

  it('shows the action-scoped matchup highlight the game shows, read-only (AH-0MWOQSV7P002IC5Y)', async () => {
    // The highlight decision is model data (`matchupHighlighted`), never the
    // render-time `actionable` flag: this read-only render reports every row
    // non-actionable, yet the rows the player could act on in the game must
    // keep exactly the game's colour and tint. 150 minerals and no cores makes
    // the owned `spread` upgrade affordable while the unowned `wave_laser`
    // (`NEED 120 min / 1 cores`) is not, so one payload covers both directions.
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.ring = createRingState(1, GENERATED_RING_DEFINITIONS);
    payload.seed = GENERATED_RINGS_SEED;
    // Holding `hex-r1-1` makes `hex-r1-2` the default target: it resists
    // `rear_guard` and is weak to `ricochet`.
    payload.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!.held = true;
    payload.hangar.unlockedHulls = ['hull-1'];
    payload.hangar.unlockedWeapons = ['rear_guard', 'spread'];
    payload.hangar.ownedModifiers = [];
    payload.hangar.activeHull = 'hull-1';
    payload.hangar.activeLoadout = { startingWeapons: ['rear_guard'], modifiers: [] };
    payload.hangar.bankedMinerals = 150;
    payload.hangar.bankedCores = 0;

    const shipped = buildHangarScreenModel(payload);
    expect(shipped.bossIntel.boss).toBe(
      findGeneratedRingDefinition('hex-r1-2')!.boss,
    );

    // Boot the game's own `HangarScene` and this gym against the same payload,
    // so the model, the game render and the gym render can be compared row by
    // row.
    const both = await reuse.boot([GymHangar, HangarScene]);
    both.game.scene.start(HANGAR_SCENE_KEY, { payload, storage: null });
    both.game.scene.start(GYM_HANGAR_SCENE_KEY, { payload });
    await advanceGame(both.game, 200);
    const game = both.game.scene.getScene(HANGAR_SCENE_KEY) as HangarScene;
    const gym = both.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;

    expect(game.getRows().length).toBeGreaterThan(0);
    expect(gym.getModel()).toEqual(buildHangarScreenModel(payload));
    // The gym is read-only: nothing it renders is actionable, so only model
    // data can keep the game's highlight on those rows.
    expect(gym.getRows().every((row) => !row.actionable)).toBe(true);

    const keys = ['buy:rear_guard', 'buy:ricochet', 'weapon:rear_guard'];
    const highlighted = new Map<string, boolean>([
      ...shipped.unlockRows.map(
        (row) => [row.key, row.matchupHighlighted] as const,
      ),
      ...shipped.weaponOptions.map(
        (option) => [option.key, option.matchupHighlighted] as const,
      ),
    ]);
    expect(highlighted.get('buy:rear_guard')).toBe(true);
    expect(highlighted.get('buy:ricochet')).toBe(false);
    expect(highlighted.get('weapon:rear_guard')).toBe(true);

    // The shared FocusManager repaints every *actionable* row in the game with
    // its focus/unfocus colour (a pre-existing keyboard affordance), so a
    // colour comparison is made on the rows it does not repaint; the renderer's
    // own colour for an actionable row is pinned by the read-only render spec in
    // `HangarScene.test.ts` and by the gym rows below.
    for (const key of keys) {
      const gameRow = game.getRows().find((row) => row.key === key)!;
      const gymRow = gym.getRows().find((row) => row.key === key)!;
      expect(gymRow, `gym row ${key}`).toBeDefined();
      expect(gymRow.matchupHighlighted).toBe(highlighted.get(key));
      expect(gameRow.matchupHighlighted).toBe(highlighted.get(key));
      expect(gymRow.text.style.backgroundColor).toBe(
        gameRow.text.style.backgroundColor,
      );
      // The marker, price and shortfall are on both renders whatever the
      // highlight decision.
      expect(gymRow.label).toBe(gameRow.label);
      if (!gameRow.actionable) {
        expect(gymRow.text.style.color).toBe(gameRow.text.style.color);
      }
    }

    const gameWeak = game.getRows().find((row) => row.key === 'buy:rear_guard')!;
    expect(gameWeak.matchupHighlighted).toBe(true);
    expect(gameWeak.text.style.backgroundColor).toBe(HANGAR_WEAK_BACKGROUND);
    const gymWeak = gym.getRows().find((row) => row.key === 'buy:rear_guard')!;
    expect(gymWeak.text.style.color).toBe(HANGAR_WEAK_COLOR);
    expect(gymWeak.text.style.backgroundColor).toBe(HANGAR_WEAK_BACKGROUND);

    const gameUnaffordable = game
      .getRows()
      .find((row) => row.key === 'buy:ricochet')!;
    expect(gameUnaffordable.matchupHighlighted).toBe(false);
    // Ordinary disabled styling: no strong/weak colour, no tint, marker kept.
    expect(gameUnaffordable.text.style.color).toBe('#555555');
    expect(gameUnaffordable.text.style.backgroundColor).toBeNull();
    expect(gameUnaffordable.label).toContain(HANGAR_STRONG_MARKER);

    // The `LOADOUT` column keeps its full highlight in both renders even though
    // the gym can toggle nothing: the tint is never focus-repainted, and the
    // gym draws the renderer's own strong/weak colour.
    for (const scene of [game, gym]) {
      const loadout = scene.getRows().find((row) => row.key === 'weapon:rear_guard')!;
      expect(loadout.matchupHighlighted).toBe(true);
      expect(loadout.text.style.backgroundColor).toBe(HANGAR_WEAK_BACKGROUND);
    }
    const gymLoadout = gym
      .getRows()
      .find((row) => row.key === 'weapon:rear_guard')!;
    expect(gymLoadout.text.style.color).toBe(HANGAR_WEAK_COLOR);
  });

  it('renders the identical weapon detail panel the game does, read-only (parent AC8)', async () => {
    // The detail copy is the shared model's (`buildHangarWeaponDetail` over the
    // catalogue description and the upgrade specs), so the gym can only show
    // what the game shows. Boot both scenes against one payload and compare the
    // gym's detail seam to the game's own model row by row: the gym adds no
    // scene-local weapon copy and can activate nothing.
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.ring = createRingState(1, GENERATED_RING_DEFINITIONS);
    payload.seed = GENERATED_RINGS_SEED;
    payload.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!.held = true;
    payload.hangar.unlockedHulls = ['hull-1'];
    payload.hangar.unlockedWeapons = ['spread'];
    payload.hangar.ownedModifiers = [];
    payload.hangar.activeHull = 'hull-1';
    payload.hangar.activeLoadout = { startingWeapons: ['spread'], modifiers: [] };
    payload.hangar.bankedMinerals = 150;
    payload.hangar.bankedCores = 0;

    const both = await reuse.boot([GymHangar, HangarScene]);
    both.game.scene.start(HANGAR_SCENE_KEY, { payload, storage: null });
    both.game.scene.start(GYM_HANGAR_SCENE_KEY, { payload });
    await advanceGame(both.game, 200);
    const game = both.game.scene.getScene(HANGAR_SCENE_KEY) as HangarScene;
    const gym = both.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;

    // One shared model, so every weapon row is the same row.
    const model = game.getModel();
    expect(gym.getModel()).toEqual(model);

    const weaponKeys = [
      ...model.unlockRows
        .filter((row) => row.kind === 'weapon')
        .map((row) => row.key),
      ...model.weaponOptions.map((option) => option.key),
    ];
    // Both sides are represented — a purchase/upgrade row and an equipped one —
    // so the parity assertion is not trivially green.
    expect(weaponKeys).toEqual(
      expect.arrayContaining(['buy:spread', 'buy:wave_laser', 'weapon:spread']),
    );

    // Row by row: the gym's detail is the game's model detail, verbatim.
    for (const key of weaponKeys) {
      const gymDetail = gym.getDetailFor(key);
      expect(gymDetail, `gym detail ${key}`).not.toBeNull();
      expect(gymDetail).toEqual(buildHangarDetail(model, key));
    }

    // The copy comes from the catalogue, never from a gym-local string.
    const spread = HANGAR_CATALOGUE.find((entry) => entry.id === 'spread')!;
    const purchase = gym.getDetailFor('buy:spread')!;
    expect(purchase.heading).toBe(spread.name);
    expect(purchase.lines.join('\n')).toContain(spread.description);
    // The purchase side carries a real next-level delta.
    expect(purchase.lines.some((line) => line.includes('→'))).toBe(true);

    // The equipped side carries current-level facts, no delta and no price.
    const equipped = gym.getDetailFor('weapon:spread')!;
    expect(equipped.lines.join('\n')).toContain('Cadence:');
    expect(equipped.lines.join('\n')).not.toContain('→');
    expect(equipped.lines.join('\n')).not.toMatch(/price/i);

    // Read-only: the gym can activate nothing, yet a hover still updates the
    // same centre panel the game's shared renderer draws.
    expect(gym.getRows().every((row) => !row.actionable)).toBe(true);
    const rendered = gym.getRows().find((row) => row.key === 'weapon:spread')!;
    expect(rendered.text.input).toBeNull();
    rendered.text.emit('pointerover');
    expect(gym.getDetail()).toEqual(buildHangarDetail(model, 'weapon:spread'));
    rendered.text.emit('pointerout');
    expect(gym.getDetail()).toEqual(buildHangarDetail(model, null));
  });

  it('renders the owned-row upgrade affordance through the same shared model (parent AC3, AC6)', async () => {
    // A seeded permanent weapon level (the shape a hangar purchase writes
    // through `buyHangarUpgrade`) renders through the shipped model builder and
    // renderer — the gym owns no second upgrade path, and it stays read-only.
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.hangar.weaponLevels = [{ id: 'spread', level: 2 }];
    const scene = await bootHangar({ payload });

    const shipped = buildHangarScreenModel(payload);
    expect(scene.getModel()).toEqual(shipped);
    const row = scene
      .getModel()
      .unlockRows.find((entry) => entry.id === 'spread')!;
    expect(row.state).toBe('upgradable');
    // The label reaches one above the level the fleet holds
    // (AH-0MX2GVWG600317PY AC2), rendered by the same shared builder.
    expect(row.label).toBe('Spread — LV 3/5 — UPGRADE · 200 min');
    // The model reports the row actionable, exactly as the game's does; the
    // read-only render still activates nothing (no handlers), so a watcher can
    // never buy or upgrade from the gym.
    expect(row.actionable).toBe(true);
    const rendered = scene.getRows().find((entry) => entry.key === 'buy:spread')!;
    expect(rendered.label).toBe(row.label);
    expect(rendered.actionable).toBe(false);
    expect(rendered.text.input).toBeNull();
    expect(scene.getPayload()).toEqual(payload);
  });

  it('renders the identical levelled LOADOUT label (AH-0MX2GVWG600317PY AC1/AC3)', async () => {
    // A levelled owned weapon: the gym draws exactly the label the game's model
    // publishes — the current permanent level beside the equipped state — and
    // stays read-only. No gym-local level formatting exists to drift.
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.hangar.unlockedWeapons = ['spread', 'ricochet'];
    payload.hangar.weaponLevels = [{ id: 'spread', level: 4 }];
    const scene = await bootHangar({ payload });

    const equipped = scene
      .getModel()
      .weaponOptions.find((candidate) => candidate.id === 'spread')!;
    expect(equipped.level).toBe(4);
    expect(equipped.label).toBe(
      `LOADOUT Spread LV 4 — EQUIPPED — ${HANGAR_NEUTRAL_MARKER}`,
    );
    // The owned-but-unequipped ricochet is a BUILD row, not a LOADOUT row.
    expect(
      scene
        .getModel()
        .weaponOptions.some((candidate) => candidate.id === 'ricochet'),
    ).toBe(false);
    expect(
      scene
        .getModel()
        .buildOptions.some(
          (option) => option.kind === 'weapon' && option.id === 'ricochet',
        ),
    ).toBe(true);

    const rendered = scene.getRows().find((row) => row.key === 'weapon:spread')!;
    expect(rendered.label).toBe(equipped.label);
    expect(rendered.actionable).toBe(false);
    expect(rendered.text.input).toBeNull();
  });

  it('renders the ⟲ RESTART WAR row non-actionable (same model, no handlers)', async () => {
    const scene = await bootHangar({ payload: VALID_HANGAR_WAR_PAYLOAD });
    const restart = scene.getRows().find((row) => row.key === 'restart');
    expect(restart, 'restart row not rendered').toBeDefined();
    // The gym renders the same idle row the game does, read-only.
    expect(restart!.label).toBe('⟲ RESTART WAR — start a fresh war');
    expect(restart!.actionable).toBe(false);
    expect(restart!.text.input).toBeNull();
  });

  it('renders the injected payload read-only (no purchase logic, no mutation)', async () => {
    const injected = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    const scene = await bootHangar({ payload: injected });
    await advanceGame(booted!.game, 200);

    expect(scene.getPayload()).toEqual(injected);
    // The scene's payload is a detached copy — mutating it cannot reach the
    // caller's object and vice versa.
    expect(scene.getPayload()).not.toBe(injected);
    scene.getPayload().hangar.bankedMinerals = 0;
    expect(injected.hangar.bankedMinerals).toBe(
      VALID_HANGAR_WAR_PAYLOAD.hangar.bankedMinerals,
    );
  });

  it('summarises a partial ring from the hexes it knows about', async () => {
    const scene = await bootHangar({ payload: PARTIAL_RING_PAYLOAD });

    const held = PARTIAL_RING_PAYLOAD.ring.hexes.filter((hex) => hex.held).length;
    const line = scene
      .getSummaryLines()
      .find((entry) => entry.startsWith(`Ring ${PARTIAL_RING_PAYLOAD.ring.ringIndex}`));
    expect(line).toBeDefined();
    expect(line).toContain(
      `${held}/${PARTIAL_RING_PAYLOAD.ring.hexes.length} hexes held`,
    );
  });

  it('renders the deterministic sample fixture when nothing is injected', async () => {
    const first = await bootHangar();
    const firstPayload = clonePayload(first.getPayload());

    const second = await bootHangar();
    expect(second.getPayload()).toEqual(firstPayload);
    expect(firstPayload.seed).toBe(GYM_HANGAR_DEFAULT_SEED);
    // The sample is a complete payload, not an empty placeholder.
    expect(firstPayload.hangar.unlockedHulls.length).toBeGreaterThan(0);
    expect(firstPayload.ring.hexes.length).toBeGreaterThan(0);
  });

  it('consumes a scripted-scene setup seed instead of dropping it', async () => {
    const configured = await bootHangar({ seed: 4242 });

    expect(configured.getPayload().seed).toBe(4242);
    const firstPayload = clonePayload(configured.getPayload());

    const again = await bootHangar({ seed: 4242 });
    expect(again.getPayload()).toEqual(firstPayload);
  });

  it('a payload injection wins over the setup seed', async () => {
    const scene = await bootHangar({
      seed: 4242,
      payload: VALID_HANGAR_WAR_PAYLOAD,
    });

    expect(scene.getPayload()).toEqual(VALID_HANGAR_WAR_PAYLOAD);
  });

  it('is discovered by the gym index as "Hangar"', () => {
    const entries = discoverGymScenes({
      '/src/scenes/gym/GymHangar.ts': { GymHangar },
    });
    expect(entries.map((entry) => entry.key)).toEqual([GYM_HANGAR_SCENE_KEY]);
    expect(entries.map((entry) => entry.label)).toEqual(['Hangar']);
  });
});

/**
 * The special-mission reward in the hangar gym
 * (`AH-0MWF0CXR4004C9CN`, post-MVP Hangar War AH-0MVWZYIWX0008C55 AC5).
 *
 * Completing the ring-2 special mission grants the extra-hit-points
 * `Juggernaut Hull` into the hangar's owned set. The hangar gym renders the
 * **shipped** screen model over whatever payload it is given, so fed the
 * payload a capture wrote it shows the reward exactly as the player sees it —
 * no gym-side grant logic, no second copy of the unlock tree.
 */
describe('GymHangar — the special-mission reward (AH-0MWF0CXR4004C9CN)', () => {
  let booted: BootedGame | null = null;

  async function bootHangar(data?: object): Promise<GymHangar> {
    booted = await reuse.boot([GymHangar]);
    booted.game.scene.start(GYM_HANGAR_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;
  }

  /** The ring-2 war, with the special mission captured by the shipped cycle. */
  function capturedSpecialMissionPayload(): HangarWarPayload {
    const payload: HangarWarPayload = {
      ...VALID_HANGAR_WAR_PAYLOAD,
      seed: GENERATED_RINGS_SEED,
      ring: createRingState(2, GENERATED_RING_DEFINITIONS),
    };
    const result = resolveHexCapture(payload, {
      hexId: 'hex-r2-3',
      defenderHullId: 'hull-1',
      salvage: runSalvageFromRun({
        runId: 'gym-hangar',
        checkpointId: 'boss-victory',
        minerals: 0,
        cores: 0,
      }),
      definitions: GENERATED_RING_DEFINITIONS,
      banked: bankedSalvageFromHangar(payload.hangar),
    });
    expect(result.ok).toBe(true);
    return result.payload;
  }

  it('shows the granted Juggernaut Hull as an owned unlock', async () => {
    const captured = capturedSpecialMissionPayload();
    expect(captured.hangar.unlockedHulls).toContain('hull-3');

    const scene = await bootHangar({ payload: captured });
    const row = scene.getModel().unlockRows.find((entry) => entry.id === 'hull-3');

    expect(row, 'hull-3 unlock row not rendered').toBeDefined();
    expect(row!.name).toBe('Juggernaut Hull');
    // Owned, not buyable: the reward arrives through the capture, not the shop.
    expect(row!.actionLabel).toBe('OWNED');
    expect(row!.actionable).toBe(false);
    // The reward is also a deployable hull option (owned but not equipped, so
    // it is a BUILD row until the player selects it).
    expect(
      scene
        .getModel()
        .buildOptions.some(
          (option) => option.kind === 'hull' && option.id === 'hull-3',
        ),
    ).toBe(true);
  });

  it('renders the same reward row the game’s own screen model builds', async () => {
    const captured = capturedSpecialMissionPayload();
    const scene = await bootHangar({ payload: captured });

    // Gym↔game parity: the gym renders the shipped model verbatim.
    expect(scene.getModel()).toEqual(buildHangarScreenModel(captured));
  });

  it('hides the ring-1 grant-only reward from the shop until it is granted', async () => {
    // Before the ring-1 special mission is secured, `hull-4` is not for sale:
    // no purchase row exists, so the hull can only arrive through the mission.
    const scene = await bootHangar({ payload: VALID_HANGAR_WAR_PAYLOAD });
    expect(
      scene.getModel().unlockRows.some((entry) => entry.id === 'hull-4'),
    ).toBe(false);
    expect(
      scene.getModel().hullOptions.some((option) => option.id === 'hull-4'),
    ).toBe(false);
    expect(
      scene
        .getModel()
        .buildOptions.some((option) => option.id === 'hull-4'),
    ).toBe(false);
  });

  it('shows the granted Vanguard Hull as an owned unlock (AH-0MWJ51KUS005WQK6)', async () => {
    // Ring 1's generated special mission grants the grant-only `hull-4`.
    const ringOne: HangarWarPayload = {
      ...VALID_HANGAR_WAR_PAYLOAD,
      seed: GENERATED_RINGS_SEED,
      ring: createRingState(1, GENERATED_RING_DEFINITIONS),
    };
    const secured = resolveHexCapture(ringOne, {
      hexId: 'hex-r1-5',
      defenderHullId: 'hull-1',
      salvage: runSalvageFromRun({
        runId: 'gym-hangar-r1',
        checkpointId: 'boss-victory',
        minerals: 0,
        cores: 0,
      }),
      definitions: GENERATED_RING_DEFINITIONS,
      banked: bankedSalvageFromHangar(ringOne.hangar),
    });
    expect(secured.ok).toBe(true);
    expect(secured.payload.hangar.unlockedHulls).toContain('hull-4');

    const scene = await bootHangar({ payload: secured.payload });
    const row = scene.getModel().unlockRows.find((entry) => entry.id === 'hull-4');

    expect(row, 'hull-4 unlock row not rendered').toBeDefined();
    expect(row!.name).toBe('Vanguard Hull');
    // Owned, not buyable: it arrived through the special mission.
    expect(row!.actionLabel).toBe('OWNED');
    expect(row!.actionable).toBe(false);
    // The reward is also a deployable hull option (owned but not equipped, so
    // it is a BUILD row until the player selects it).
    expect(
      scene
        .getModel()
        .buildOptions.some(
          (option) => option.kind === 'hull' && option.id === 'hull-4',
        ),
    ).toBe(true);
  });

  it('lists the authored power-up unlock rows read-only (AH-0MWKT12BT001106T)', async () => {
    // The tree's fourth purchasable kind flows through the **same** shared
    // hangar screen model the game renders; the gym adds no purchase path and
    // no second renderer, so it lists the identical power-up rows read-only.
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    const scene = await bootHangar({ payload });
    const shipped = buildHangarScreenModel(payload);

    expect(scene.getModel()).toEqual(shipped);

    const powerUpRows = scene
      .getModel()
      .unlockRows.filter((row) => (row.kind as string) === 'power-up');
    // The catalogue authors at least one power-up unlock (AC2/Q3 = (1)).
    expect(powerUpRows.length).toBeGreaterThan(0);

    for (const row of powerUpRows) {
      const rendered = scene
        .getRows()
        .find((entry) => entry.key === `buy:${row.id}`);
      expect(rendered, `power-up row buy:${row.id}`).toBeDefined();
      // Read-only: the gym renders the row but never makes it actionable.
      expect(rendered!.label).toBe(row.label);
      expect(rendered!.actionable).toBe(false);
      expect(rendered!.text.input).toBeNull();
    }
    expect(scene.getPayload()).toEqual(payload);
  });
});

/**
 * The apply-suggested-buildout row the auto-loadout epic adds to the shared
 * model (AH-0MWOWDWAG007MBY1, parent AH-0MWOROJYT004WPSD).
 *
 * RED until the model slice (AH-0MWOWEF3Q008BO5J) publishes the row and the
 * screen slice (AH-0MWOWEPO2004B0MR) renders it. The gym must render the
 * **identical** model read-only: the row is present, carries the same label,
 * activates nothing and is absent from the gym's interactive focus order.
 * The new export is loaded through a non-literal specifier so `tsc --noEmit`
 * stays clean while `BUILDOUT_ROW_KEY` does not exist yet.
 */
interface HangarBuildoutRowRenderContract {
  readonly key: string;
  readonly label: string;
  readonly actionable: boolean;
}

interface HangarModelWithBuildout {
  readonly suggestedLoadout: { readonly startingWeapons: readonly string[] };
  readonly buildoutRow: HangarBuildoutRowRenderContract;
}

/** Non-literal specifier: TypeScript never resolves the absent export. */
const HANGAR_SCREEN_MODULE = '../hangarWar/hangarScreen';

interface HangarScreenBuildoutExport {
  readonly BUILDOUT_ROW_KEY?: string;
}

describe('GymHangar — apply suggested buildout row is rendered read-only (AH-0MWOWDWAG007MBY1)', () => {
  let booted: BootedGame | null = null;

  async function bootHangar(data?: object): Promise<GymHangar> {
    booted = await reuse.boot([GymHangar]);
    booted.game.scene.start(GYM_HANGAR_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;
  }

  /** The authored ring 1 with every catalogue kind owned and `spread` picked. */
  function authoredPayload(): HangarWarPayload {
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.ring = createRingState(1, GENERATED_RING_DEFINITIONS);
    payload.seed = GENERATED_RINGS_SEED;
    payload.hangar.unlockedHulls = ['hull-1', 'hull-2', 'hull-3', 'hull-4'];
    payload.hangar.unlockedWeapons = [
      'spread',
      'wave_laser',
      'ricochet',
      'cluster',
    ];
    payload.hangar.ownedModifiers = ['hardened_plating', 'anti_maw_plating'];
    payload.hangar.activeHull = 'hull-1';
    payload.hangar.activeLoadout = {
      startingWeapons: ['spread'],
      modifiers: [],
    };
    payload.hangar.bankedMinerals = 0;
    payload.hangar.bankedCores = 0;
    return payload;
  }

  it('renders the identical model with the buildout row present but non-actionable', async () => {
    const { BUILDOUT_ROW_KEY } = (await import(
      HANGAR_SCREEN_MODULE
    )) as HangarScreenBuildoutExport;
    expect(typeof BUILDOUT_ROW_KEY).toBe('string');

    const payload = authoredPayload();
    const scene = await bootHangar({ payload });

    // One shared model: the gym is the game's model, buildout row included.
    expect(scene.getModel()).toEqual(buildHangarScreenModel(payload));
    const model = scene.getModel() as unknown as HangarModelWithBuildout;
    expect(model.suggestedLoadout.startingWeapons.length).toBeGreaterThan(0);
    expect(model.buildoutRow.key).toBe(BUILDOUT_ROW_KEY);

    const rendered = scene
      .getRows()
      .find((row) => row.key === BUILDOUT_ROW_KEY);
    expect(rendered, 'buildout row not rendered').toBeDefined();
    expect(rendered!.label).toBe(model.buildoutRow.label);
    expect(rendered!.label).toContain('APPLY SUGGESTED BUILDOUT');

    // Read-only: the gym can never apply the suggestion.
    expect(rendered!.actionable).toBe(false);
    expect(rendered!.text.input).toBeNull();
    // The row is absent from the gym's interactive focus order: a read-only
    // render makes no row focusable, so the key can never be reached.
    const focusableKeys = scene
      .getRows()
      .filter((row) => row.actionable)
      .map((row) => row.key);
    expect(focusableKeys).not.toContain(BUILDOUT_ROW_KEY);
  });
});

/**
 * The framed sections and the centre detail panel are rendered from the shared
 * model, read-only (AH-0MWW5JJLV000SK95, AC4).
 *
 * The gym publishes the **same** `{ key, heading, rect }` section registry and
 * the same centre-panel detail the game does, because both come from the one
 * shared renderer/model — the gym never owns a second layout or detail copy,
 * and it activates nothing.
 */
describe('GymHangar — framed sections and centre detail parity (AH-0MWW5JJLV000SK95)', () => {
  let booted: BootedGame | null = null;

  async function bootHangar(data?: object): Promise<GymHangar> {
    booted = await reuse.boot([GymHangar]);
    booted.game.scene.start(GYM_HANGAR_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;
  }

  it('publishes the identical section registry the game renders', async () => {
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    const scene = await bootHangar({ payload });
    const model = buildHangarScreenModel(payload);

    expect(scene.getSections()).toEqual(buildHangarSections(model));
    expect(scene.getSections().map((section) => section.key)).toEqual([
      'target-intel',
      'unlocks',
      'detail',
      'selector',
      'actions',
    ]);
    // The same headings the game's own renderer draws.
    findTextStartingWith(scene, 'TARGET INTEL — hex-2');
    findTextStartingWith(scene, 'OPTION DETAIL');
    findTextStartingWith(scene, 'DEPLOYMENT SELECTOR');
  });

  it('renders the model’s deployment summary in the centre panel, read-only', async () => {
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    const scene = await bootHangar({ payload });
    const model = buildHangarScreenModel(payload);

    // No row is focusable in a read-only render, so the panel shows the
    // no-focus fallback — the deployment summary the ▶ DEPLOY row launches.
    expect(scene.getRows().every((row) => !row.actionable)).toBe(true);
    expect(scene.getDetail()).toEqual(buildHangarDetail(model, null));
    expect(scene.getDetail()).toEqual(model.defaultDetail);
    const text = scene.getDetail()!.lines.join('\n');
    expect(text).toContain('Hull: Scrap Hull');
    expect(text).toContain('Target: hex');
    // The gym activates nothing: the panel is display only.
    expect(scene.getRows().every((row) => row.text.input === null)).toBe(true);
  });
});

describe('GymHangar plans/equip parity (parent AH-0MX6S3ZQ1009CRMS AC5/AC6)', () => {
  let booted: BootedGame | null = null;

  async function bootHangar(data?: object): Promise<GymHangar> {
    booted = await reuse.boot([GymHangar]);
    booted.game.scene.start(GYM_HANGAR_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;
  }

  /** A payload that owns the `ricochet` plan but holds no current build of it. */
  function planOnlyPayload(): HangarWarPayload {
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.hangar.unlockedWeapons = ['spread'];
    payload.hangar.ownedPlans = { weapons: ['ricochet'], powerUps: [] };
    payload.hangar.activeLoadout = { startingWeapons: [], modifiers: [] };
    return payload;
  }

  it('renders the same left plan and right equip rows the game does', async () => {
    const payload = planOnlyPayload();
    const scene = await bootHangar({ payload });
    const shipped = buildHangarScreenModel(payload);

    // The gym model is the shared model, plan/equip panels included.
    expect(scene.getModel()).toEqual(shipped);

    // Left: the plan-owned weapon is an UPGRADE row, not a re-purchase.
    const plan = scene.getModel().unlockRows.find((row) => row.id === 'ricochet');
    expect(plan?.state).toBe('upgradable');

    // Right: the equip row carries the 50 % price (90 → 45 minerals).
    const equip = scene.getModel().equipOptions.find((row) => row.id === 'ricochet');
    expect(equip?.state).toBe('equippable');
    expect(equip?.priceLabel).toBe('45 min');
    expect(equip?.actionable).toBe(true);

    // Read-only: the gym renders every row non-actionable.
    expect(scene.getRows().every((row) => !row.actionable)).toBe(true);
  });

  it('renders the identical levelled BUILD label and detail (AH-0MXB1JDJH006S9YM AC3)', async () => {
    const payload = planOnlyPayload();
    payload.hangar.weaponLevels = [{ id: 'ricochet', level: 2 }];
    const scene = await bootHangar({ payload });

    // One shared model: the bought level is on the row and in the panel, and the
    // gym formats nothing scene-locally.
    const equip = scene
      .getModel()
      .equipOptions.find((row) => row.id === 'ricochet')!;
    expect(equip.level).toBe(2);
    expect(equip.label).toBe('BUILD Ricochet LV 2 — 45 min');

    const rendered = scene.getRows().find((row) => row.key === 'equip:ricochet')!;
    expect(rendered.label).toBe(equip.label);
    expect(rendered.actionable).toBe(false);
    expect(rendered.text.input).toBeNull();

    expect(scene.getDetailFor('equip:ricochet')!.lines).toContain(
      'Permanent level 2/5',
    );
  });

  it('renders the same BUILD heading and empty-state hint in the game and gym (AH-0MX95OM5F000I5HM)', async () => {
    // A fixture that owns exactly the equipped kit, so the shared BUILD section
    // is empty and both renders must show the same plain heading and hint — the
    // hint is neither actionable nor focusable in either scene.
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.hangar.unlockedHulls = ['hull-1'];
    payload.hangar.unlockedWeapons = ['spread'];
    payload.hangar.ownedModifiers = [];
    payload.hangar.activeHull = 'hull-1';
    payload.hangar.activeLoadout = { startingWeapons: ['spread'], modifiers: [] };
    expect(buildHangarScreenModel(payload).buildOptions).toHaveLength(0);

    booted = await reuse.boot([GymHangar, HangarScene]);
    booted.game.scene.start(HANGAR_SCENE_KEY, { payload, storage: null });
    booted.game.scene.start(GYM_HANGAR_SCENE_KEY, { payload });
    await advanceGame(booted.game, 200);
    const game = booted.game.scene.getScene(HANGAR_SCENE_KEY) as HangarScene;
    const gym = booted.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;

    const texts = (scene: Phaser.Scene, label: string) =>
      scene.children.list.filter(
        (child): child is Phaser.GameObjects.Text =>
          child instanceof Phaser.GameObjects.Text && child.text === label,
      );

    expect(texts(game, 'BUILD')).toHaveLength(1);
    expect(texts(gym, 'BUILD')).toHaveLength(1);
    expect(texts(game, HANGAR_BUILD_EMPTY_HINT)).toHaveLength(1);
    expect(texts(gym, HANGAR_BUILD_EMPTY_HINT)).toHaveLength(1);

    for (const scene of [game, gym]) {
      // Never interactive: no pointer/keyboard handler on the hint text.
      const hint = texts(scene, HANGAR_BUILD_EMPTY_HINT)[0];
      expect(hint.input).toBeNull();
      const row = scene
        .getRows()
        .find((candidate) => candidate.key === 'hint:build');
      expect(row?.actionable).toBe(false);
      // Never in the keyboard focus order.
      expect(scene.getModel().focusOrder).not.toContain('hint:build');
    }
  });

  it('shows the BUILD heading and no hint when a build row exists', async () => {
    const payload = planOnlyPayload();
    expect(buildHangarScreenModel(payload).buildOptions.length).toBeGreaterThan(0);
    const scene = await bootHangar({ payload });

    const hint = scene.children.list.find(
      (child): child is Phaser.GameObjects.Text =>
        child instanceof Phaser.GameObjects.Text
        && child.text === HANGAR_BUILD_EMPTY_HINT,
    );
    expect(hint).toBeUndefined();
    const heading = scene.children.list.find(
      (child): child is Phaser.GameObjects.Text =>
        child instanceof Phaser.GameObjects.Text && child.text === 'BUILD',
    );
    expect(heading).toBeDefined();
  });

  it('owns no divergent copy of the plan/equip pricing rule', () => {
    // Parity by construction: the gym calls the shared model builder and
    // renderer, never its own plan or equip price.
    const source = readFileSync('src/scenes/gym/GymHangar.ts', 'utf-8');
    expect(source).not.toMatch(/equipPrice|canEquipWeapon|equipWeapon|planPrice/);
  });
});

describe('GymHangar evolution rows parity (AH-0MX4WTJVP009TPT5 AC11)', () => {
  // The shared reusable game shell is disposed by the file-level `afterAll`,
  // so the suites below this one keep booting it.
  let booted: BootedGame | null = null;

  /** A ring-2 payload with both Chain Ricochet halves owned at `level`. */
  function chainPayload(level: number): HangarWarPayload {
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.ring.ringIndex = 2;
    payload.hangar.bankedMinerals = 10_000;
    payload.hangar.bankedCores = 100;
    payload.hangar.unlockedWeapons = ['ricochet', 'arc'];
    payload.hangar.weaponLevels = [
      { id: 'ricochet', level },
      { id: 'arc', level },
    ];
    return payload;
  }

  it('renders the shared evolution rows and gate states read-only', async () => {
    const gated = chainPayload(1);
    booted = await reuse.boot([GymHangar]);
    booted.game.scene.start(GYM_HANGAR_SCENE_KEY, { payload: gated });
    await advanceGame(booted.game, 200);
    const scene = booted.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;
    const shipped = buildHangarScreenModel(gated);

    // The gym model is the game's model, evolution rows included.
    expect(scene.getModel()).toEqual(shipped);
    const row = scene.getModel().unlockRows.find(
      (candidate) => candidate.id === 'chain_ricochet',
    );
    expect(row?.kind).toBe('evolution');
    expect(row?.state).toBe('prerequisite');
    expect(row?.actionLabel).toContain('NEED ricochet LV');
    // Read-only: no row is actionable in the gym.
    expect(scene.getRows().every((candidate) => !candidate.actionable)).toBe(
      true,
    );

    // The same shared model publishes the eligible row as `buyable`; the gym
    // adds no gate of its own (the read-only render is already asserted).
    const eligible = buildHangarScreenModel(chainPayload(2));
    expect(
      eligible.unlockRows.find((candidate) => candidate.id === 'chain_ricochet')
        ?.state,
    ).toBe('buyable');
  });

  it('owns no divergent copy of the evolution gate', () => {
    const source = readFileSync('src/scenes/gym/GymHangar.ts', 'utf-8');
    expect(source).not.toMatch(/EVOLUTION_MIN_HALF_LEVEL|evolutionEligibility/);
  });

  it('renders the shared EQUIPPED / BLOCKED weapon rows under the six-slot trim (AH-0MXB390SP003VGMN)', async () => {
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.hangar.starterWeaponId = 'spread';
    const weapons = [
      'spread',
      'wave_laser',
      'ricochet',
      'cluster',
      'dual',
      'rear_guard',
      'shard_swarm',
    ];
    payload.hangar.unlockedWeapons = weapons;
    // An explicit empty power-up selection so the six slots are all weapons
    // (an absent field would install every owned power-up and trim a weapon).
    payload.hangar.activeLoadout = {
      startingWeapons: weapons,
      modifiers: [],
      powerUps: [],
    };

    const scene = await (async (): Promise<GymHangar> => {
      booted = await reuse.boot([GymHangar]);
      booted.game.scene.start(GYM_HANGAR_SCENE_KEY, { payload });
      await advanceGame(booted.game, 200);
      return booted.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;
    })();
    const shipped = buildHangarScreenModel(payload);

    // The gym renders the game's model byte-for-byte — no divergent copy.
    expect(scene.getModel()).toEqual(shipped);
    // `LOADOUT` carries the six equipped weapons; the trimmed seventh moves to
    // `BUILD` as a non-actionable blocked row (AH-0MXB2BX8G005MFCC AC1).
    expect(
      shipped.weaponOptions.filter((option) => option.blocked),
    ).toEqual([]);
    expect(shipped.weaponOptions.filter((option) => option.equipped)).toHaveLength(6);
    expect(
      shipped.buildOptions
        .filter((option) => option.kind === 'weapon' && option.label.includes('BLOCKED'))
        .map((option) => option.id),
    ).toEqual(['shard_swarm']);

    // Row-by-row: the rendered weapon label carries the same marker the game
    // model publishes, so a trimmed weapon is visibly BLOCKED in the gym too.
    for (const option of shipped.weaponOptions) {
      const row = scene
        .getRows()
        .find((candidate: { key: string }) => candidate.key === option.key)!;
      expect(row.label).toBe(option.label);
      if (option.blocked) {
        expect(row.label).toContain('BLOCKED (SLOTS FULL)');
      }
      if (option.equipped) {
        expect(row.label).toContain('EQUIPPED');
      }
    }
    // The blocked weapon is non-actionable in the game model too (the read-only
    // gym cannot activate anything, so it is non-actionable there as well).
    expect(
      shipped.weaponOptions
        .filter((option) => option.blocked)
        .every((option) => option.actionable === false),
    ).toBe(true);
  });
});

describe('GymHangar LOADOUT / BUILD two-list parity (AH-0MXB2CCUT0072B0L)', () => {
  let booted: BootedGame | null = null;

  /** A fleet owning exactly one equipped and one unequipped item of every kind. */
  function twoOfEachPayload(): HangarWarPayload {
    const payload = createDefaultPayload(7);
    payload.hangar.unlockedHulls = ['hull-1', 'hull-2'];
    payload.hangar.activeHull = 'hull-1';
    payload.hangar.unlockedWeapons = ['spread', 'wave_laser'];
    payload.hangar.unlockedPowerUps = ['bomb', 'magnet'];
    payload.hangar.powerUpLevels = [
      { id: 'bomb', level: 1 },
      { id: 'magnet', level: 1 },
    ];
    payload.hangar.ownedModifiers = ['hardened_plating', 'anti_maw_plating'];
    payload.hangar.activeLoadout = {
      startingWeapons: ['spread'],
      modifiers: ['hardened_plating'],
      powerUps: ['bomb'],
    };
    payload.hangar.bankedMinerals = 1_000;
    payload.hangar.bankedCores = 10;
    return payload;
  }

  /** Every text object rendering exactly `label` (a duplicate-heading guard). */
  function texts(scene: Phaser.Scene, label: string): Phaser.GameObjects.Text[] {
    return scene.children.list.filter(
      (child): child is Phaser.GameObjects.Text =>
        child instanceof Phaser.GameObjects.Text && child.text === label,
    );
  }

  it('renders the same LOADOUT and BUILD lists the game does, row by row', async () => {
    const payload = twoOfEachPayload();
    const shipped = buildHangarScreenModel(payload);

    booted = await reuse.boot([GymHangar, HangarScene]);
    booted.game.scene.start(HANGAR_SCENE_KEY, { payload, storage: null });
    booted.game.scene.start(GYM_HANGAR_SCENE_KEY, { payload });
    await advanceGame(booted.game, 200);
    const game = booted.game.scene.getScene(HANGAR_SCENE_KEY) as HangarScene;
    const gym = booted.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;

    // One shared model: the game's and the gym's models are the shipped model,
    // so neither can hold a divergent membership, price or label.
    expect(game.getModel()).toEqual(shipped);
    expect(gym.getModel()).toEqual(shipped);

    // Membership: LOADOUT is exactly the equipped item of each kind, BUILD is
    // exactly the owned-but-unequipped one, and the two partition every owned
    // item (parent AH-0MXB0G6V4002V0Z4 AC1).
    const loadoutIds = [
      ...shipped.hullOptions.map((row) => row.id),
      ...shipped.weaponOptions.map((row) => row.id),
      ...shipped.powerUpOptions.map((row) => row.id),
      ...shipped.modifierOptions.map((row) => row.id),
    ];
    const buildIds = shipped.buildOptions.map((row) => row.id);
    expect([...loadoutIds].sort()).toEqual([
      'bomb',
      'hardened_plating',
      'hull-1',
      'spread',
    ]);
    expect([...buildIds].sort()).toEqual([
      'anti_maw_plating',
      'hull-2',
      'magnet',
      'wave_laser',
    ]);
    for (const id of buildIds) expect(loadoutIds).not.toContain(id);
    const owned = new Set([
      ...payload.hangar.unlockedHulls,
      ...payload.hangar.unlockedWeapons,
      ...(payload.hangar.unlockedPowerUps ?? []),
      ...payload.hangar.ownedModifiers,
    ]);
    expect(new Set([...loadoutIds, ...buildIds])).toEqual(owned);

    // The shared entry list publishes the `LOADOUT` heading before its rows and
    // the `BUILD` heading before its rows, so both scenes draw two sections.
    const entries = buildHangarRightColumnEntries(shipped);
    const loadoutHeading = entries.find(
      (entry) => entry.key === 'heading:loadout',
    )!;
    const buildHeading = entries.find((entry) => entry.key === 'heading:build')!;
    expect(loadoutHeading.label).toBe('LOADOUT');
    expect(buildHeading.label).toBe('BUILD');
    expect(loadoutHeading.index).toBeLessThan(buildHeading.index);
    for (const option of [
      ...shipped.hullOptions,
      ...shipped.weaponOptions,
      ...shipped.powerUpOptions,
      ...shipped.modifierOptions,
    ]) {
      const entry = entries.find((candidate) => candidate.key === option.key)!;
      expect(entry.index).toBeGreaterThan(loadoutHeading.index);
      expect(entry.index).toBeLessThan(buildHeading.index);
    }
    for (const option of shipped.buildOptions) {
      const entry = entries.find((candidate) => candidate.key === option.key)!;
      expect(entry.index).toBeGreaterThan(buildHeading.index);
    }

    // Row by row: every shared right-column row is rendered by the game and
    // by the gym with the same label (membership, prices and markers), and the
    // game keeps the model's actionability. The gym reports every row
    // non-actionable with no pointer handler — the documented read-only
    // divergence, never a second rule. Headings are drawn as section labels
    // (not row entries), asserted below.
    for (const entry of entries.filter(
      (candidate) => candidate.kind !== 'heading',
    )) {
      const gameRow = game.getRows().find((row) => row.key === entry.key);
      const gymRow = gym.getRows().find((row) => row.key === entry.key);
      expect(gameRow, `game row ${entry.key}`).toBeDefined();
      expect(gymRow, `gym row ${entry.key}`).toBeDefined();
      expect(gymRow!.label).toBe(gameRow!.label);
      expect(gameRow!.label).toBe(entry.label);
      expect(gameRow!.actionable).toBe(entry.actionable);
      expect(gymRow!.actionable).toBe(false);
      expect(gymRow!.text.input).toBeNull();
    }

    // The two headings are drawn exactly once in both scenes, so the gym can
    // neither add a second heading nor keep a stale `EQUIP` section.
    for (const scene of [game, gym]) {
      expect(texts(scene, 'LOADOUT')).toHaveLength(1);
      expect(texts(scene, 'BUILD')).toHaveLength(1);
      expect(texts(scene, 'EQUIP')).toHaveLength(0);
    }
  });

  it('renders the same BUILD heading and empty hint the game does', async () => {
    // Every owned item is equipped, so the shared `BUILD` section is empty and
    // both renders must show the same heading and reworded hint (which is
    // never actionable or focusable in either scene).
    const payload = twoOfEachPayload();
    payload.hangar.unlockedHulls = ['hull-1'];
    payload.hangar.unlockedWeapons = ['spread'];
    payload.hangar.unlockedPowerUps = [];
    payload.hangar.powerUpLevels = [];
    payload.hangar.ownedModifiers = [];
    payload.hangar.activeLoadout = {
      startingWeapons: ['spread'],
      modifiers: [],
      powerUps: [],
    };
    expect(buildHangarScreenModel(payload).buildOptions).toHaveLength(0);

    booted = await reuse.boot([GymHangar, HangarScene]);
    booted.game.scene.start(HANGAR_SCENE_KEY, { payload, storage: null });
    booted.game.scene.start(GYM_HANGAR_SCENE_KEY, { payload });
    await advanceGame(booted.game, 200);
    const game = booted.game.scene.getScene(HANGAR_SCENE_KEY) as HangarScene;
    const gym = booted.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;

    for (const scene of [game, gym]) {
      expect(texts(scene, 'BUILD')).toHaveLength(1);
      expect(texts(scene, HANGAR_BUILD_EMPTY_HINT)).toHaveLength(1);
      const hint = texts(scene, HANGAR_BUILD_EMPTY_HINT)[0];
      expect(hint.input).toBeNull();
      expect(
        scene.getRows().find((row) => row.key === 'hint:build')?.actionable,
      ).toBe(false);
    }
    expect(gym.getModel()).toEqual(buildHangarScreenModel(payload));
  });
});

// ── The hull's equipment cap, resolved through the shared rule
// (AH-0MY7ZD3S5007H4HE, parent AH-0MWEUSVJ1007EXJY) ─────────────────
//
// GymHangar shows the cap the deployed hull authorises, derived through the
// **same** pure resolvers the deployment builder uses
// (`resolveActiveHull` → `resolveHullDefinition` → `hangarEquipmentCap`), so
// the gym can never display a capacity the game would not fly.

describe('GymHangar resolves the hull equipment cap (AH-0MY7ZD3S5007H4HE)', () => {
  let booted: BootedGame | null = null;

  async function bootHangar(data?: object): Promise<GymHangar> {
    booted = await reuse.boot([GymHangar]);
    booted.game.scene.start(GYM_HANGAR_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(GYM_HANGAR_SCENE_KEY) as GymHangar;
  }

  /** A war flying `hullId` (unlocked and active). */
  function payloadFlying(hullId: string): HangarWarPayload {
    const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
    payload.hangar.unlockedHulls = ['hull-1', 'hull-2', hullId];
    payload.hangar.activeHull = hullId;
    return payload;
  }

  it("equals the deployment's cap for the bay hull (parity)", async () => {
    const payload = payloadFlying('hull-5');
    const scene = await bootHangar({ payload });

    const deployment = buildHangarDeployment(payload);
    expect(deployment.hullId).toBe('hull-5');
    expect(deployment.equipmentCap).toBe(POWER_UP_SLOT_CAP + 1);
    expect(scene.getEquipmentCap()).toBe(deployment.equipmentCap);
  });

  it("equals the deployment's cap for a base hull (parity)", async () => {
    const payload = payloadFlying('hull-2');
    const scene = await bootHangar({ payload });

    const deployment = buildHangarDeployment(payload);
    expect(deployment.equipmentCap).toBe(POWER_UP_SLOT_CAP);
    expect(scene.getEquipmentCap()).toBe(POWER_UP_SLOT_CAP);
  });

  it('announces the resolved cap in the rendered summary', async () => {
    const scene = await bootHangar({ payload: payloadFlying('hull-5') });

    expect(
      scene.getSummaryLines().some((line) =>
        line.includes(`equipment cap ${POWER_UP_SLOT_CAP + 1}`),
      ),
    ).toBe(true);
  });
});
