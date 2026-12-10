/**
 * Bot-upgrade framed-panel layout + section registry — executable specification
 * (AH-0MXGI0PV80087LHK).
 *
 * The screen stops being one flat left-aligned column and becomes bounded,
 * headed, hairline-framed panels in the hangar screen's design language
 * (`sectionPanel.ts`), laid out from **one** rect table. This suite pins the
 * invariants the acceptance criteria require, **without eyeballing**:
 *
 * - every section rect lies inside the 960×540 frame;
 * - no two section rects overlap;
 * - the section registry is single-sourced (`buildBotUpgradeSections` === the
 *   rect table), in reading order, and published on the view as `sections`;
 * - every catalogue row's Y is derived from `sectionBodyY(send)` and the rows
 *   that fit stay inside the `SEND AN UPGRADE` panel body — for a small and a
 *   full (shipped) catalogue — so no row can reach the `ACTIONS` block;
 * - every row label fits the `send` panel at the shared body font size
 *   (canvas-free `wrappedLineCount` budget, never a live measurement);
 * - heading and body text use the shared `sectionPanel` sizes, and no rendered
 *   row is drawn with a screen-local font size.
 *
 * @module src/scenes/hangarWar/botUpgradeScreen.layout.test
 */

import Phaser from 'phaser';
import { afterAll, describe, expect, it } from 'vitest';

import {
  advanceGame,
  createReusableBoot,
  type BootedGame,
} from '../../test/gameHarness';
import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import { VALID_HANGAR_WAR_PAYLOAD } from '../../core/hangarWar/fixtures';
import type { HangarWarPayload } from '../../core/hangarWar/types';
import { HANGAR_CATALOGUE } from '../../data/hangarCatalogue';
import { BOT_UPGRADE_SCENE_KEY, BotUpgradeScene } from '../BotUpgradeScene';
import { HexMapScene } from '../HexMapScene';
import {
  BOT_UPGRADE_ACTIONS_HEADING,
  BOT_UPGRADE_BACK_KEY,
  BOT_UPGRADE_BACK_ROW_Y,
  BOT_UPGRADE_DETAIL_HEADING,
  BOT_UPGRADE_INTEL_HEADING,
  BOT_UPGRADE_ROW_FONT_SIZE_PX,
  BOT_UPGRADE_ROW_STEP,
  BOT_UPGRADE_SECTION_RECTS,
  BOT_UPGRADE_SEND_HEADING,
  BOT_UPGRADE_VISIBLE_ROWS,
  buildBotUpgradeScreenModel,
  buildBotUpgradeSections,
  botUpgradeRowY,
  type BotUpgradeSectionKey,
  type BotUpgradeScreenModel,
} from './botUpgradeScreen';
import {
  SECTION_BODY_SIZE,
  SECTION_HEADING_SIZE,
  SECTION_LINE_HEIGHT_EM,
  sectionBodyHeight,
  sectionBodyWidth,
  sectionBodyY,
  wrappedLineCount,
  type SectionRect,
} from './sectionPanel';

/** The held hex with a defender, as the map hands it to the screen. */
const HELD_HEX_ID = 'hex-1';

/** A detached copy of the held-hex fixture payload. */
function heldPayload(): HangarWarPayload {
  return JSON.parse(JSON.stringify(VALID_HANGAR_WAR_PAYLOAD)) as HangarWarPayload;
}

/** A deliberately short catalogue (the smallest useful `send` list). */
const SMALL_CATALOGUE = HANGAR_CATALOGUE.filter(
  (entry) => entry.id === 'wave_laser' || entry.id === 'hull-2',
);

/** The four panel keys, in reading order. */
const SECTION_KEYS: BotUpgradeSectionKey[] = [
  'hex-intel',
  'send',
  'detail',
  'actions',
];

/** The one line box a body row occupies at the shared body size. */
const ROW_LINE_HEIGHT = BOT_UPGRADE_ROW_FONT_SIZE_PX * SECTION_LINE_HEIGHT_EM;

/** The bottom edge of the `send` panel's body band (where rows must stop). */
function sendBodyBottomY(): number {
  const send = BOT_UPGRADE_SECTION_RECTS.send;
  return sectionBodyY(send) + sectionBodyHeight(send);
}

/** Whether two axis-aligned rects share any interior pixel. */
function rectsOverlap(a: SectionRect, b: SectionRect): boolean {
  return (
    a.x < b.x + b.width
    && b.x < a.x + a.width
    && a.y < b.y + b.height
    && b.y < a.y + a.height
  );
}

/** The model for `HELD_HEX_ID` over one catalogue (default: the shipped one). */
function modelFor(
  catalogue?: typeof SMALL_CATALOGUE,
): BotUpgradeScreenModel {
  const model = buildBotUpgradeScreenModel(heldPayload(), HELD_HEX_ID, {
    ...(catalogue === undefined ? {} : { catalogue }),
  });
  if (model === null) throw new Error('the fixture hex must be held');
  return model;
}

describe('bot-upgrade framed panel layout (AH-0MXGI0PV80087LHK)', () => {
  it('keeps every section rect inside the 960×540 frame', () => {
    for (const key of SECTION_KEYS) {
      const rect = BOT_UPGRADE_SECTION_RECTS[key];
      expect(rect.x, `${key} x`).toBeGreaterThanOrEqual(0);
      expect(rect.y, `${key} y`).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width, `${key} right`).toBeLessThanOrEqual(GAME_WIDTH);
      expect(rect.y + rect.height, `${key} bottom`).toBeLessThanOrEqual(
        GAME_HEIGHT,
      );
      expect(rect.width, `${key} width`).toBeGreaterThan(0);
      expect(rect.height, `${key} height`).toBeGreaterThan(0);
    }
  });

  it('never overlaps two section rects', () => {
    for (let i = 0; i < SECTION_KEYS.length; i += 1) {
      for (let j = i + 1; j < SECTION_KEYS.length; j += 1) {
        const a = BOT_UPGRADE_SECTION_RECTS[SECTION_KEYS[i]];
        const b = BOT_UPGRADE_SECTION_RECTS[SECTION_KEYS[j]];
        expect(
          rectsOverlap(a, b),
          `${SECTION_KEYS[i]} overlaps ${SECTION_KEYS[j]}`,
        ).toBe(false);
      }
    }
  });

  it('publishes the single-source section registry in reading order', () => {
    const model = modelFor();
    const sections = buildBotUpgradeSections(model);

    expect(sections.map((section) => section.key)).toEqual(SECTION_KEYS);
    expect(sections.map((section) => section.heading)).toEqual([
      `${BOT_UPGRADE_INTEL_HEADING} — ${HELD_HEX_ID.toUpperCase()}`,
      BOT_UPGRADE_SEND_HEADING,
      BOT_UPGRADE_DETAIL_HEADING,
      BOT_UPGRADE_ACTIONS_HEADING,
    ]);
    for (const section of sections) {
      expect(section.rect).toBe(BOT_UPGRADE_SECTION_RECTS[section.key]);
    }

    // `hex-intel` above `send` in the left column, `detail` to their right and
    // `actions` across the footer.
    const intel = BOT_UPGRADE_SECTION_RECTS['hex-intel'];
    const send = BOT_UPGRADE_SECTION_RECTS.send;
    const detail = BOT_UPGRADE_SECTION_RECTS.detail;
    const actions = BOT_UPGRADE_SECTION_RECTS.actions;
    expect(intel.x).toBe(send.x);
    expect(intel.y + intel.height).toBeLessThan(send.y);
    expect(detail.x).toBeGreaterThanOrEqual(intel.x + intel.width);
    expect(detail.x).toBeGreaterThanOrEqual(send.x + send.width);
    expect(actions.y).toBeGreaterThanOrEqual(send.y + send.height);
    expect(actions.y).toBeGreaterThanOrEqual(detail.y + detail.height);
    expect(actions.x).toBeLessThanOrEqual(intel.x);
    expect(actions.x + actions.width).toBeGreaterThanOrEqual(
      detail.x + detail.width,
    );
  });
});

describe('bot-upgrade catalogue rows inside the send panel (AH-0MXGI0PV80087LHK)', () => {
  it('derives every row Y from the send panel body', () => {
    const bodyY = sectionBodyY(BOT_UPGRADE_SECTION_RECTS.send);
    for (const index of [0, 1, 2, 9]) {
      expect(botUpgradeRowY(index)).toBe(bodyY + index * BOT_UPGRADE_ROW_STEP);
    }
  });

  it('keeps every visible row inside the send panel body for a small catalogue', () => {
    const model = modelFor(SMALL_CATALOGUE);
    expect(model.rows.length).toBeGreaterThan(0);
    expect(model.rows.length).toBeLessThanOrEqual(BOT_UPGRADE_VISIBLE_ROWS);

    const send = BOT_UPGRADE_SECTION_RECTS.send;
    model.rows.forEach((row, index) => {
      const y = botUpgradeRowY(index);
      expect(y, `${row.key} above the send body`).toBeGreaterThanOrEqual(
        sectionBodyY(send),
      );
      expect(
        y + ROW_LINE_HEIGHT,
        `${row.key} below the send body`,
      ).toBeLessThanOrEqual(sendBodyBottomY());
    });
  });

  it('keeps every visible row inside the send panel body for the full catalogue', () => {
    const model = modelFor();
    // The shipped catalogue is longer than the panel, so the window matters:
    // the slice renders only the rows that fit and the scroll window that
    // reaches the rest arrives with AH-0MXGI0QGL0079Y47.
    expect(model.rows.length).toBeGreaterThan(BOT_UPGRADE_VISIBLE_ROWS);

    const send = BOT_UPGRADE_SECTION_RECTS.send;
    for (let index = 0; index < BOT_UPGRADE_VISIBLE_ROWS; index += 1) {
      const y = botUpgradeRowY(index);
      expect(y, `row ${index} above the send body`).toBeGreaterThanOrEqual(
        sectionBodyY(send),
      );
      expect(
        y + ROW_LINE_HEIGHT,
        `row ${index} below the send body`,
      ).toBeLessThanOrEqual(sendBodyBottomY());
    }

    // The window is not wastefully small: the first row past it would not fit.
    const firstHiddenY = botUpgradeRowY(BOT_UPGRADE_VISIBLE_ROWS);
    expect(firstHiddenY + ROW_LINE_HEIGHT).toBeGreaterThan(sendBodyBottomY());

    // Every row that does render sits above the footer block: the window's last
    // row is clear of `ACTIONS`, and the rest are hidden until the scroll
    // window reaches them (asserted on the view below).
    expect(
      botUpgradeRowY(BOT_UPGRADE_VISIBLE_ROWS - 1) + ROW_LINE_HEIGHT,
    ).toBeLessThan(BOT_UPGRADE_SECTION_RECTS.actions.y);
  });

  it('fits every row label into the send panel at the shared body size', () => {
    const send = BOT_UPGRADE_SECTION_RECTS.send;
    for (const model of [modelFor(SMALL_CATALOGUE), modelFor()]) {
      for (const row of [...model.rows, model.backRow]) {
        expect(
          wrappedLineCount(
            row.label,
            sectionBodyWidth(send),
            BOT_UPGRADE_ROW_FONT_SIZE_PX,
          ),
          `${row.key} label "${row.label}" overflows the send panel`,
        ).toBe(1);
      }
    }
    // The body size is the shared one, never a screen-local shrunken font.
    expect(BOT_UPGRADE_ROW_FONT_SIZE_PX).toBe(
      Number.parseInt(SECTION_BODY_SIZE, 10),
    );
  });

  it('renders the back row inside the ACTIONS panel', () => {
    const actions = BOT_UPGRADE_SECTION_RECTS.actions;
    expect(BOT_UPGRADE_BACK_ROW_Y).toBe(sectionBodyY(actions));
    expect(BOT_UPGRADE_BACK_ROW_Y + ROW_LINE_HEIGHT).toBeLessThanOrEqual(
      actions.y + actions.height,
    );
    expect(BOT_UPGRADE_BACK_ROW_Y).toBeGreaterThanOrEqual(sectionBodyY(actions));
    expect(sectionBodyHeight(actions)).toBeGreaterThanOrEqual(ROW_LINE_HEIGHT);
  });
});

describe('bot-upgrade rendered layout (AH-0MXGI0PV80087LHK)', () => {
  const reuse = createReusableBoot();
  afterAll(() => reuse.dispose());

  let booted: BootedGame | null = null;

  /** Boots the screen through the map's own payload-injection path. */
  async function bootScreen(
    catalogue?: typeof SMALL_CATALOGUE,
  ): Promise<BotUpgradeScene> {
    booted = await reuse.boot([HexMapScene, BotUpgradeScene]);
    booted.game.scene.start(BOT_UPGRADE_SCENE_KEY, {
      payload: heldPayload(),
      storage: null,
      hexId: HELD_HEX_ID,
      ...(catalogue === undefined ? {} : { catalogue }),
    });
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(BOT_UPGRADE_SCENE_KEY) as BotUpgradeScene;
  }

  it('publishes the section registry and draws the sent catalogue inside the send panel', async () => {
    const scene = await bootScreen();
    const view = scene.getView();
    if (view === null) throw new Error('the screen must render for a held hex');

    // The registry is the one rect table, published on the view.
    expect(view.sections).toEqual(buildBotUpgradeSections(view.model));

    const send = BOT_UPGRADE_SECTION_RECTS.send;
    const actions = BOT_UPGRADE_SECTION_RECTS.actions;
    const visibleCatalogueRows = view.rows.filter(
      (row) => row.key !== BOT_UPGRADE_BACK_KEY && row.text.visible,
    );
    expect(visibleCatalogueRows).toHaveLength(
      Math.min(view.model.rows.length, BOT_UPGRADE_VISIBLE_ROWS),
    );
    for (const row of visibleCatalogueRows) {
      expect(row.text.y, `${row.key} above the send body`).toBeGreaterThanOrEqual(
        sectionBodyY(send),
      );
      expect(row.text.y, `${row.key} collides with ACTIONS`).toBeLessThan(
        actions.y,
      );
      expect(
        row.text.y + ROW_LINE_HEIGHT,
        `${row.key} below the send body`,
      ).toBeLessThanOrEqual(sendBodyBottomY());
      // The shared body font size, never a screen-local one.
      expect(row.text.style.fontSize, `${row.key} font size`).toBe(
        SECTION_BODY_SIZE,
      );
    }

    // The `◀ HEX MAP` row is always reachable inside the footer panel.
    const back = view.rows.find((row) => row.key === BOT_UPGRADE_BACK_KEY);
    expect(back).toBeDefined();
    expect(back!.text.visible).toBe(true);
    expect(back!.text.y).toBe(BOT_UPGRADE_BACK_ROW_Y);
    expect(back!.text.y + ROW_LINE_HEIGHT).toBeLessThanOrEqual(
      actions.y + actions.height,
    );
  });

  it('draws every section heading at the shared heading size', async () => {
    const scene = await bootScreen();
    const view = scene.getView();
    if (view === null) throw new Error('the screen must render for a held hex');

    const headings = view.sections.map((section) => section.heading);
    const rendered = scene.children.list.filter(
      (object): object is Phaser.GameObjects.Text =>
        object instanceof Phaser.GameObjects.Text
        && headings.includes(object.text),
    );
    expect(rendered.map((object) => object.text).sort()).toEqual(
      [...headings].sort(),
    );
    for (const heading of rendered) {
      expect(heading.style.fontSize, `${heading.text} heading size`).toBe(
        SECTION_HEADING_SIZE,
      );
    }
  });
});
