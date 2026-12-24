/**
 * Hangar three-column layout + focus→detail wiring — executable specification
 * (AH-0MWW5JJLV000SK95).
 *
 * The screen is regrouped into bounded, headed, hairline-framed panels taken
 * from the hex map's design language, with the new centre detail panel between
 * the unlock tree and the deployment selector. This suite pins the invariants
 * the acceptance criteria require, **without eyeballing**:
 *
 * - every section rect lies inside the 960×540 frame;
 * - no two section rects overlap;
 * - every **visible** row's Y falls inside its own section's rect;
 * - no visible row collides with the fixed actions block;
 * - every row's label fits its column at the row font size (canvas-free
 *   `wrappedLineCount` budget, never a live measurement);
 * - the section registry is single-sourced (`buildHangarSections` === the rect
 *   table) and published on the view;
 * - moving focus updates the centre detail panel.
 *
 * @module src/scenes/hangarWar/hangarScreen.layout.test
 */

import { afterEach, describe, expect, it } from 'vitest';

import { advanceGame, bootScene, type BootedGame } from '../../test/gameHarness';
import { VALID_HANGAR_WAR_PAYLOAD } from '../../core/hangarWar/fixtures';
import { createRingState } from '../../core/hangarWar/hexRing';
import type { HangarWarPayload } from '../../core/hangarWar/types';
import { GENERATED_RING_DEFINITIONS,
  GENERATED_RINGS_SEED,
} from '../../core/hangarWar/__fixtures__/generatedRings';
import {
  HANGAR_CATALOGUE,
} from '../../data/hangarCatalogue';
import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import { createDefaultPayload } from '../../core/hangarWar/hangarWarStore';
import { HANGAR_SCENE_KEY, HangarScene } from '../HangarScene';
import {
  HANGAR_BUILDOUT_ROW_Y,
  HANGAR_BUILD_EMPTY_HINT,
  HANGAR_ROW_FONT_SIZE_PX,
  HANGAR_SECTION_RECTS,
  HANGAR_UNLOCK_VISIBLE_ROWS,
  buildHangarDetail,
  buildHangarRightColumnEntries,
  buildHangarScreenModel,
  buildHangarSections,
  renderHangarScreen,
  type HangarScreenRect,
  type HangarSectionKey,
} from './hangarScreen';
import { sectionBodyWidth, wrappedLineCount } from './sectionPanel';

/** Deep, detached copy of a payload. */
function clonePayload(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
}

/** The authored ring 1 with only the starter kit owned (widest unlock labels). */
function brokeAuthoredPayload(): HangarWarPayload {
  const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
  payload.ring = createRingState(1, GENERATED_RING_DEFINITIONS);
  payload.seed = GENERATED_RINGS_SEED;
  payload.hangar.unlockedHulls = ['hull-1'];
  payload.hangar.unlockedWeapons = ['spread'];
  payload.hangar.ownedModifiers = [];
  payload.hangar.activeHull = 'hull-1';
  payload.hangar.activeLoadout = { startingWeapons: ['spread'], modifiers: [] };
  payload.hangar.bankedMinerals = 0;
  payload.hangar.bankedCores = 0;
  return payload;
}

/** A veteran hangar: every label-bearing row present, incl. a blocked power-up. */
function veteranPayload(): HangarWarPayload {
  const payload = createDefaultPayload(GENERATED_RINGS_SEED);
  payload.ring = createRingState(1, GENERATED_RING_DEFINITIONS);
  payload.seed = GENERATED_RINGS_SEED;
  payload.hangar.unlockedHulls = ['hull-1', 'hull-2', 'hull-3', 'hull-4'];
  payload.hangar.unlockedWeapons = ['spread', 'wave_laser', 'ricochet', 'cluster'];
  payload.hangar.ownedModifiers = ['hardened_plating', 'anti_maw_plating'];
  payload.hangar.unlockedPowerUps = ['bomb', 'magnet'];
  payload.hangar.powerUpLevels = [
    { id: 'bomb', level: 1 },
    { id: 'magnet', level: 1 },
  ];
  payload.hangar.activeHull = 'hull-2';
  payload.hangar.activeLoadout = {
    startingWeapons: ['spread', 'wave_laser', 'ricochet', 'cluster'],
    modifiers: ['hardened_plating'],
    powerUps: ['bomb', 'magnet'],
  };
  payload.hangar.savedBuilds = [
    {
      id: 'saved-1',
      name: 'TwentyCharNameHereX',
      hullId: 'hull-2',
      startingWeapons: ['spread'],
      modifiers: [],
    },
  ];
  payload.hangar.bankedMinerals = 5000;
  payload.hangar.bankedCores = 50;
  // Hold the two lower-aggression hexes so the default target is `hex-r1-3`
  // (a short resistance marker on `Spread`), keeping the layout fixture focused
  // on the widest row labels rather than an unrelated long matchup suffix.
  for (const id of ['hex-r1-1', 'hex-r1-2']) {
    payload.ring.hexes.find((hex) => hex.id === id)!.held = true;
  }
  return payload;
}

/**
 * Every weapon plan owned, none fitted, no salvage: the widest `BUILD` labels
 * (`BUILD <name> LV <n> — <price> — NEED <shortfall>`), including the longest
 * catalogue weapon name at the shared maximum level
 * (AH-0MXB1JDJH006S9YM AC4 — the inline ` LV <n>` must still fit one line).
 */
function planOwnedBrokeEquipPayload(): HangarWarPayload {
  const payload = brokeAuthoredPayload();
  payload.hangar.unlockedWeapons = [];
  payload.hangar.ownedPlans = {
    weapons: ['spread', 'wave_laser', 'ricochet', 'cluster'],
    powerUps: [],
  };
  payload.hangar.activeLoadout = { startingWeapons: [], modifiers: [] };
  payload.hangar.weaponLevels = [{ id: 'cluster', level: 5 }];
  return payload;
}

/** Whether two axis-aligned rects share any interior pixel. */
function rectsOverlap(a: HangarScreenRect, b: HangarScreenRect): boolean {
  return (
    a.x < b.x + b.width
    && b.x < a.x + a.width
    && a.y < b.y + b.height
    && b.y < a.y + a.height
  );
}

/** The section a row key belongs to. */
function sectionKeyForRow(key: string): HangarSectionKey {
  if (key.startsWith('buy:')) return 'unlocks';
  if (
    key.startsWith('hull:')
    || key.startsWith('weapon:')
    || key.startsWith('equip:')
    || key.startsWith('hint:')
    || key.startsWith('power-up:')
    || key.startsWith('modifier:')
    || key.startsWith('build:')
    || key === 'save-build'
  ) {
    return 'selector';
  }
  return 'actions';
}

const SECTION_KEYS: HangarSectionKey[] = [
  'target-intel',
  'unlocks',
  'detail',
  'selector',
  'actions',
];

describe('hangar framed three-column layout (AH-0MWW5JJLV000SK95)', () => {
  it('keeps every section rect inside the 960×540 frame', () => {
    for (const key of SECTION_KEYS) {
      const rect = HANGAR_SECTION_RECTS[key];
      expect(rect.x, `${key} x`).toBeGreaterThanOrEqual(0);
      expect(rect.y, `${key} y`).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width, `${key} right`).toBeLessThanOrEqual(GAME_WIDTH);
      expect(rect.y + rect.height, `${key} bottom`).toBeLessThanOrEqual(GAME_HEIGHT);
      expect(rect.width, `${key} width`).toBeGreaterThan(0);
      expect(rect.height, `${key} height`).toBeGreaterThan(0);
    }
  });

  it('never overlaps two section rects', () => {
    for (let i = 0; i < SECTION_KEYS.length; i += 1) {
      for (let j = i + 1; j < SECTION_KEYS.length; j += 1) {
        const a = HANGAR_SECTION_RECTS[SECTION_KEYS[i]];
        const b = HANGAR_SECTION_RECTS[SECTION_KEYS[j]];
        expect(
          rectsOverlap(a, b),
          `${SECTION_KEYS[i]} overlaps ${SECTION_KEYS[j]}`,
        ).toBe(false);
      }
    }
  });

  it('publishes the single-source section registry in reading order', () => {
    const model = buildHangarScreenModel(brokeAuthoredPayload());
    const sections = buildHangarSections(model);
    expect(sections.map((section) => section.key)).toEqual(SECTION_KEYS);
    for (const section of sections) {
      expect(section.rect).toBe(HANGAR_SECTION_RECTS[section.key]);
      expect(section.heading.length).toBeGreaterThan(0);
    }
    // The tree, the detail and the selector are left → centre → right.
    const left = HANGAR_SECTION_RECTS.unlocks;
    const centre = HANGAR_SECTION_RECTS.detail;
    const right = HANGAR_SECTION_RECTS.selector;
    expect(left.x).toBeLessThan(centre.x);
    expect(centre.x).toBeLessThan(right.x);
  });

  it('fits every row label into its own column at the row font size', () => {
    const equipPayload = planOwnedBrokeEquipPayload();
    // The fixture really exercises the levelled equip rows, so the loop below
    // is not vacuously green (AH-0MXB1JDJH006S9YM AC4).
    const equipModel = buildHangarScreenModel(equipPayload, HANGAR_CATALOGUE, {
      definitions: [],
    });
    expect(equipModel.equipOptions.length).toBeGreaterThan(0);
    expect(equipModel.equipOptions.some((row) => row.state === 'unaffordable')).toBe(
      true,
    );

    const models = [
      buildHangarScreenModel(brokeAuthoredPayload(), HANGAR_CATALOGUE, {
        definitions: [],
      }),
      buildHangarScreenModel(veteranPayload(), HANGAR_CATALOGUE, {
        definitions: [],
      }),
      equipModel,
    ];
    for (const model of models) {
      const rows = [
        ...model.unlockRows.map((row) => ({ key: row.key, label: row.label })),
        ...buildHangarRightColumnEntries(model)
          .filter((entry) => entry.kind !== 'heading')
          .map((entry) => ({ key: entry.key, label: entry.label })),
        ...[
          model.buildoutRow,
          model.deployRow,
          model.mapRow,
          model.restartRow,
        ].map((row) => ({ key: row.key, label: row.label })),
      ];
      for (const row of rows) {
        const rect = HANGAR_SECTION_RECTS[sectionKeyForRow(row.key)];
        const lines = wrappedLineCount(
          row.label,
          sectionBodyWidth(rect),
          HANGAR_ROW_FONT_SIZE_PX,
        );
        expect(lines, `${row.key} label "${row.label}" overflows`).toBe(1);
      }
    }
  });
});

describe('hangar BUILD heading and empty-state hint (AH-0MX95OM5F000I5HM, AH-0MXB2BX8G005MFCC)', () => {
  /** A payload owning a plan whose weapon is not currently built. */
  function planOwnedNotBuiltPayload(): HangarWarPayload {
    const payload = brokeAuthoredPayload();
    payload.hangar.ownedPlans = { weapons: ['wave_laser'], powerUps: [] };
    payload.hangar.bankedMinerals = 5000;
    payload.hangar.bankedCores = 50;
    return payload;
  }

  it('renders the plain BUILD heading and a one-line hint when the build list is empty', () => {
    const model = buildHangarScreenModel(brokeAuthoredPayload());
    expect(model.equipOptions).toHaveLength(0);

    const entries = buildHangarRightColumnEntries(model);
    const headingEntry = entries.find((entry) => entry.key === 'heading:build');
    expect(headingEntry?.label).toBe('BUILD');
    expect(headingEntry?.label).not.toContain('50%');

    const hint = entries.find((entry) => entry.key === 'hint:build');
    expect(hint, 'empty build section renders a hint').toBeDefined();
    expect(hint?.kind).toBe('hint');
    expect(hint?.label).toBe(HANGAR_BUILD_EMPTY_HINT);
    expect(hint?.actionable).toBe(false);
    expect(hint?.rowId).toBeNull();

    // The hint is one row line inside the selector column (AH-0MX95OM5F000I5HM).
    expect(
      wrappedLineCount(
        hint!.label,
        sectionBodyWidth(HANGAR_SECTION_RECTS.selector),
        HANGAR_ROW_FONT_SIZE_PX,
      ),
    ).toBe(1);
  });

  it('keeps the BUILD heading and shows no build hint when build rows exist', () => {
    const model = buildHangarScreenModel(planOwnedNotBuiltPayload());
    expect(model.equipOptions.length).toBeGreaterThan(0);

    const entries = buildHangarRightColumnEntries(model);
    const headingEntry = entries.find((entry) => entry.key === 'heading:build');
    expect(headingEntry?.label).toBe('BUILD');
    // `planOwnedNotBuiltPayload` inherits no modifiers from brokeAuthoredPayload,
    // so there is no build hint.
    expect(entries.some((e) => e.key === 'hint:build')).toBe(false);

    // Each row keeps its exact 50 %-of-plan price and shortfall label.
    for (const option of model.equipOptions) {
      const row = entries.find((entry) => entry.key === option.key);
      expect(row?.kind).toBe('equip');
      expect(row?.label).toBe(option.label);
      expect(row?.label).toContain(option.priceLabel);
    }
  });

  it('shows modifier rows keep their ON/OFF labels when present', () => {
    const model = buildHangarScreenModel(veteranPayload());
    expect(model.modifierOptions.length).toBeGreaterThan(0);

    const entries = buildHangarRightColumnEntries(model);

    // Modifier rows keep their ON/OFF labels.
    for (const option of model.modifierOptions) {
      const row = entries.find((e) => e.key === option.key);
      expect(row?.kind).toBe('modifier');
      expect(row?.label).toBe(option.label);
    }
  });

  it('shows owned-but-not-equipped modifier as a BUILD row', () => {
    const payload = brokeAuthoredPayload();
    payload.hangar.ownedModifiers = ['hardened_plating'];
    const model = buildHangarScreenModel(payload);
    expect(model.modifierOptions).toHaveLength(0);
    expect(model.buildOptions.some((o) => o.kind === 'modifier')).toBe(true);

    const entries = buildHangarRightColumnEntries(model);
    expect(entries.some((e) => e.key === 'build:modifier:hardened_plating')).toBe(
      true,
    );
  });
});

describe('hangar layout invariants on the rendered screen (AH-0MWW5JJLV000SK95)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWith(payload: HangarWarPayload): Promise<HangarScene> {
    booted = await bootScene([HangarScene]);
    booted.game.scene.start(HANGAR_SCENE_KEY, { payload, storage: null });
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(HANGAR_SCENE_KEY) as HangarScene;
  }

  it('keeps every visible row inside its own section, clear of the actions block', async () => {
    const payload = veteranPayload();
    const model = buildHangarScreenModel(payload);
    const scene = await bootWith(payload);
    const view = renderHangarScreen(scene, model);
    try {
      expect(view.sections).toEqual(buildHangarSections(model));
      const visible = view.rows.filter((row) => row.text.visible);
      expect(visible.length).toBeGreaterThan(0);
      for (const row of visible) {
        const key = sectionKeyForRow(row.key);
        const rect = HANGAR_SECTION_RECTS[key];
        expect(row.text.y, `${row.key} above its section`).toBeGreaterThanOrEqual(
          rect.y,
        );
        expect(
          row.text.y + 12,
          `${row.key} below its section`,
        ).toBeLessThanOrEqual(rect.y + rect.height);
        if (key !== 'actions') {
          expect(row.text.y, `${row.key} collides with the actions block`)
            .toBeLessThan(HANGAR_BUILDOUT_ROW_Y);
        }
      }

      // Scrolling the tree to the end keeps its last page inside the panel.
      view.scrollUnlockRows(HANGAR_UNLOCK_VISIBLE_ROWS * 10);
      const unlockRect = HANGAR_SECTION_RECTS.unlocks;
      for (const row of view.rows.filter(
        (candidate) =>
          candidate.text.visible && candidate.key.startsWith('buy:'),
      )) {
        expect(row.text.y).toBeGreaterThanOrEqual(unlockRect.y);
        expect(row.text.y + 12).toBeLessThanOrEqual(
          unlockRect.y + unlockRect.height,
        );
      }
    } finally {
      view.destroy();
    }
  });

  it('updates the centre detail panel as focus moves', async () => {
    const payload = brokeAuthoredPayload();
    payload.hangar.bankedMinerals = 5000;
    payload.hangar.bankedCores = 50;
    const scene = await bootWith(payload);

    expect(scene.focusRow('buy:ricochet')).toBe(true);
    const ricochet = scene.getDetail();
    expect(ricochet.heading).toBe('Ricochet');
    expect(ricochet.lines.join('\n')).toContain(
      HANGAR_CATALOGUE.find((entry) => entry.id === 'ricochet')!.description,
    );
    // The focused weapon row's purchase-side next-level delta is in the panel.
    expect(ricochet.lines.some((line) => line.includes('→'))).toBe(true);

    expect(scene.focusRow('buy:hull-2')).toBe(true);
    const bulwark = scene.getDetail();
    expect(bulwark.heading).toBe('Bulwark Hull');
    expect(bulwark.lines.join('\n')).toContain('Defence 4');
    expect(bulwark.lines.join('\n')).not.toBe(ricochet.lines.join('\n'));
  });

  it('shows the deployment summary when nothing is focusable (read-only)', async () => {
    const payload = brokeAuthoredPayload();
    const model = buildHangarScreenModel(payload);
    const scene = await bootWith(payload);
    const view = renderHangarScreen(scene, model);
    try {
      expect(view.getFocusedKey()).toBeNull();
      expect(view.getDetail()).toEqual(
        buildHangarDetail(model, null),
      );
      expect(view.getDetail().heading).toBe('DEPLOYMENT READY');
    } finally {
      view.destroy();
    }
  });
});
