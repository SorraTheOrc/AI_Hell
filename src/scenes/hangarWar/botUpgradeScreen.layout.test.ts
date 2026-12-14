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
import { HANGAR_CATALOGUE, type HangarEntry } from '../../data/hangarCatalogue';
import {
  botPriceLabel,
  botUpgradeRowKey,
  botUpgradeRowLabel,
} from '../../core/hangarWar/botUpgrade';
import { BOT_UPGRADE_SCENE_KEY, BotUpgradeScene } from '../BotUpgradeScene';
import { HEX_MAP_SCENE_KEY, HexMapScene } from '../HexMapScene';
import {
  BOT_UPGRADE_ACTIONS_HEADING,
  BOT_UPGRADE_BACK_KEY,
  BOT_UPGRADE_BACK_ROW_Y,
  BOT_UPGRADE_DETAIL_BACK_HEADING,
  BOT_UPGRADE_DETAIL_COLUMNS,
  BOT_UPGRADE_DETAIL_DEFAULT_HEADING,
  BOT_UPGRADE_DETAIL_DEFAULT_HINT,
  BOT_UPGRADE_DETAIL_FONT_SIZE_PX,
  BOT_UPGRADE_DETAIL_HEADING,
  BOT_UPGRADE_DETAIL_LINE_HEIGHT_PX,
  BOT_UPGRADE_DETAIL_MAX_LINES,
  BOT_UPGRADE_INTEL_HEADING,
  BOT_UPGRADE_MASTHEAD_CONTEXT_Y,
  BOT_UPGRADE_MASTHEAD_LINE_SIZE,
  BOT_UPGRADE_MASTHEAD_SALVAGE_Y,
  BOT_UPGRADE_MASTHEAD_TITLE_SIZE,
  BOT_UPGRADE_MASTHEAD_TITLE_Y,
  BOT_UPGRADE_MASTHEAD_X,
  BOT_UPGRADE_MESSAGE_RECT,
  BOT_UPGRADE_MESSAGE_ROW_Y,
  BOT_UPGRADE_ROW_FONT_SIZE_PX,
  BOT_UPGRADE_ROW_STEP,
  BOT_UPGRADE_SCREEN_HINT,
  BOT_UPGRADE_SECTION_RECTS,
  BOT_UPGRADE_SEND_HEADING,
  BOT_UPGRADE_SHIP_HEADING,
  BOT_UPGRADE_SHIP_VISIBLE_LINES,
  BOT_UPGRADE_VISIBLE_ROWS,
  botUpgradeRowVisible,
  botUpgradeRowY,
  botUpgradeScrollForFocus,
  botUpgradeShipLineY,
  botUpgradeWindowMax,
  buildBotUpgradeDetail,
  buildBotUpgradeScreenModel,
  buildBotUpgradeSections,
  buildBotUpgradeShipLines,
  renderBotUpgradeScreen,
  type BotUpgradeSectionKey,
  type BotUpgradeScreenModel,
} from './botUpgradeScreen';
import {
  HANGAR_ROW_FONT_SIZE_PX,
  HANGAR_SECTION_RECTS,
  hangarWindowMax,
  hangarWindowRowVisible,
  hangarWindowScrollForFocus,
  wrapDetailLines,
} from './hangarScreen';
import {
  MONOSPACE_ADVANCE_EM,
  SECTION_BODY_SIZE,
  SECTION_HEADING_SIZE,
  SECTION_LINE_HEIGHT_EM,
  sectionBodyHeight,
  sectionBodyWidth,
  sectionBodyX,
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

/** The five panel keys, in reading order. */
const SECTION_KEYS: BotUpgradeSectionKey[] = [
  'hex-intel',
  'send',
  'detail',
  'ship',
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
      BOT_UPGRADE_SHIP_HEADING,
      BOT_UPGRADE_ACTIONS_HEADING,
    ]);
    for (const section of sections) {
      expect(section.rect).toBe(BOT_UPGRADE_SECTION_RECTS[section.key]);
    }

    // `hex-intel` above `send` in the left column, `detail` beside them in the
    // centre, `ship` in the right column and `actions` across the footer —
    // the hangar screen's three-column arrangement.
    const intel = BOT_UPGRADE_SECTION_RECTS['hex-intel'];
    const send = BOT_UPGRADE_SECTION_RECTS.send;
    const detail = BOT_UPGRADE_SECTION_RECTS.detail;
    const ship = BOT_UPGRADE_SECTION_RECTS.ship;
    const actions = BOT_UPGRADE_SECTION_RECTS.actions;
    expect(intel.x).toBe(send.x);
    expect(intel.y + intel.height).toBeLessThan(send.y);
    expect(detail.x).toBeGreaterThanOrEqual(intel.x + intel.width);
    expect(detail.x).toBeGreaterThanOrEqual(send.x + send.width);
    expect(ship.x).toBeGreaterThanOrEqual(detail.x + detail.width);
    expect(actions.y).toBeGreaterThanOrEqual(send.y + send.height);
    expect(actions.y).toBeGreaterThanOrEqual(detail.y + detail.height);
    expect(actions.y).toBeGreaterThanOrEqual(ship.y + ship.height);
    expect(actions.x).toBeLessThanOrEqual(intel.x);
    expect(actions.x + actions.width).toBeGreaterThanOrEqual(
      ship.x + ship.width,
    );
  });

  it('mirrors the hangar screen rect table exactly (AH-0MXNPC4MD004OS5S)', () => {
    // "It should look the same as the hangar": every panel occupies the same
    // bounded region as its hangar counterpart, so the two screens cannot
    // drift apart in layout.
    expect(BOT_UPGRADE_SECTION_RECTS['hex-intel']).toEqual(
      HANGAR_SECTION_RECTS['target-intel'],
    );
    expect(BOT_UPGRADE_SECTION_RECTS.send).toEqual(
      HANGAR_SECTION_RECTS.unlocks,
    );
    expect(BOT_UPGRADE_SECTION_RECTS.detail).toEqual(
      HANGAR_SECTION_RECTS.detail,
    );
    expect(BOT_UPGRADE_SECTION_RECTS.ship).toEqual(
      HANGAR_SECTION_RECTS.selector,
    );
    expect(BOT_UPGRADE_SECTION_RECTS.actions).toEqual(
      HANGAR_SECTION_RECTS.actions,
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
    // the slice renders only the rows that fit and AH-0MXGI0QGL0079Y47's
    // scroll window reaches the rest (asserted below).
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
    // The row font is the hangar's shared three-column row size, never a
    // screen-local font (AH-0MXNPC4MD004OS5S).
    expect(BOT_UPGRADE_ROW_FONT_SIZE_PX).toBe(HANGAR_ROW_FONT_SIZE_PX);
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

describe('bot-upgrade scroll window (AH-0MXGI0QGL0079Y47)', () => {
  it('derives the visible-row count from the send rect height, not a hand-picked number', () => {
    const send = BOT_UPGRADE_SECTION_RECTS.send;
    const derived =
      Math.max(
        1,
        Math.floor(
          (sectionBodyHeight(send)
            - BOT_UPGRADE_ROW_FONT_SIZE_PX * SECTION_LINE_HEIGHT_EM)
            / BOT_UPGRADE_ROW_STEP,
        ) + 1,
      );
    expect(BOT_UPGRADE_VISIBLE_ROWS).toBe(derived);
    // It is exactly the largest count that fits the body band: the last visible
    // row is inside it and the first hidden row is not.
    expect(
      botUpgradeRowY(BOT_UPGRADE_VISIBLE_ROWS - 1) + ROW_LINE_HEIGHT,
    ).toBeLessThanOrEqual(sendBodyBottomY());
    expect(
      botUpgradeRowY(BOT_UPGRADE_VISIBLE_ROWS) + ROW_LINE_HEIGHT,
    ).toBeGreaterThan(sendBodyBottomY());
  });

  it('delegates the window arithmetic to the shipped hangar rule', () => {
    const model = modelFor();
    expect(botUpgradeWindowMax(model)).toBe(
      hangarWindowMax(model.rows.length, BOT_UPGRADE_VISIBLE_ROWS),
    );
    expect(botUpgradeWindowMax(model)).toBe(
      model.rows.length - BOT_UPGRADE_VISIBLE_ROWS,
    );
    // A catalogue that fits never scrolls, so short and long lists differ only
    // in `botUpgradeWindowMax`, never in the window rule itself.
    expect(botUpgradeWindowMax(modelFor(SMALL_CATALOGUE))).toBe(0);

    const cases: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [5, 0],
      [BOT_UPGRADE_VISIBLE_ROWS - 1, 0],
      [BOT_UPGRADE_VISIBLE_ROWS, 0],
      [model.rows.length - 1, 0],
      [0, 3],
      [3, 3],
      [model.rows.length - 1, 3],
      [0, botUpgradeWindowMax(model)],
      [model.rows.length - 1, botUpgradeWindowMax(model)],
    ];
    for (const [index, scroll] of cases) {
      expect(
        botUpgradeScrollForFocus(index, scroll),
        `scroll-for-focus(${index}, ${scroll})`,
      ).toBe(
        hangarWindowScrollForFocus(
          index,
          scroll,
          BOT_UPGRADE_VISIBLE_ROWS,
        ),
      );
      expect(
        botUpgradeRowVisible(index, scroll),
        `row-visible(${index}, ${scroll})`,
      ).toBe(
        hangarWindowRowVisible(index, scroll, BOT_UPGRADE_VISIBLE_ROWS),
      );
    }
  });

  it('makes the last row reachable and the first row recoverable', () => {
    const model = modelFor();
    const max = botUpgradeWindowMax(model);
    expect(max).toBeGreaterThan(0);

    // Walk focus down the whole catalogue: every row stays inside the window,
    // so the last row is reachable through the keyboard alone.
    let scroll = 0;
    for (let index = 0; index < model.rows.length; index += 1) {
      scroll = Math.min(
        Math.max(0, botUpgradeScrollForFocus(index, scroll)),
        max,
      );
      expect(botUpgradeRowVisible(index, scroll), `row ${index}`).toBe(true);
    }
    expect(scroll).toBe(max);
    expect(scroll).toBeGreaterThan(0);
    expect(botUpgradeRowVisible(model.rows.length - 1, scroll)).toBe(true);

    // Walking focus back up recovers the first row and returns to the top.
    for (let index = model.rows.length - 1; index >= 0; index -= 1) {
      scroll = Math.min(
        Math.max(0, botUpgradeScrollForFocus(index, scroll)),
        max,
      );
      expect(botUpgradeRowVisible(index, scroll), `row ${index}`).toBe(true);
    }
    expect(scroll).toBe(0);
    expect(botUpgradeRowVisible(0, scroll)).toBe(true);
  });

  it('keeps every rendered row inside the send rect at every offset (canvas-free)', () => {
    const model = modelFor();
    const max = botUpgradeWindowMax(model);
    const send = BOT_UPGRADE_SECTION_RECTS.send;
    const actions = BOT_UPGRADE_SECTION_RECTS.actions;
    expect(max).toBeGreaterThan(0);

    for (let scroll = 0; scroll <= max; scroll += 1) {
      let visible = 0;
      for (let index = 0; index < model.rows.length; index += 1) {
        if (!botUpgradeRowVisible(index, scroll)) continue;
        visible += 1;
        // A visible row is drawn one window-page up from its catalogue slot.
        const y = botUpgradeRowY(index - scroll);
        expect(y, `row ${index} at scroll ${scroll}`).toBeGreaterThanOrEqual(
          sectionBodyY(send),
        );
        expect(
          y + ROW_LINE_HEIGHT,
          `row ${index} at scroll ${scroll} spills into ACTIONS`,
        ).toBeLessThanOrEqual(sendBodyBottomY());
        expect(y).toBeLessThan(actions.y);
      }
      // The window is always full, so no scroll offset renders a blank slot.
      expect(visible).toBe(BOT_UPGRADE_VISIBLE_ROWS);
    }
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
      // The hangar's shared three-column row font, never a screen-local one.
      expect(row.text.style.fontSize, `${row.key} font size`).toBe(
        `${BOT_UPGRADE_ROW_FONT_SIZE_PX}px`,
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

  it('scrolls the same window from focus and the pointer (AH-0MXGI0QGL0079Y47)', async () => {
    const scene = await bootScreen();
    const view = scene.getView();
    if (view === null) throw new Error('the screen must render for a held hex');

    const model = view.model;
    const max = botUpgradeWindowMax(model);
    expect(max).toBeGreaterThan(0);

    const rowFor = (key: string) =>
      view.rows.find((candidate) => candidate.key === key)!;
    const indexes = model.rows.map((row, index) => ({ row, index }));
    const firstActionable = indexes.find(({ row }) => row.actionable)!;
    const lastActionable = [...indexes]
      .reverse()
      .find(({ row }) => row.actionable)!;
    // The published focus order is unchanged by the window: every catalogue
    // row keeps its slot, plus the back row.
    expect(model.focusOrder).toEqual([
      ...model.rows.filter((row) => row.actionable).map((row) => row.key),
      BOT_UPGRADE_BACK_KEY,
    ]);

    // The window starts at the top: the first row renders, the rest below the
    // fold do not.
    expect(view.getScrollRows()).toBe(0);
    expect(rowFor(model.rows[0].key).text.visible).toBe(true);
    expect(view.scrollControls.up.visible).toBe(false);
    expect(view.scrollControls.down.visible).toBe(true);
    expect(view.scrollControls.down.text).toBe('▼ MORE');

    // Keyboard: focusing a row past the first page scrolls the window after it.
    expect(lastActionable.index).toBeGreaterThanOrEqual(
      BOT_UPGRADE_VISIBLE_ROWS,
    );
    expect(view.focusRow(lastActionable.row.key)).toBe(true);
    const keyboardOffset = Math.min(
      max,
      botUpgradeScrollForFocus(lastActionable.index, 0),
    );
    expect(view.getScrollRows()).toBe(keyboardOffset);
    expect(view.isRowVisible(lastActionable.row.key)).toBe(true);
    const focusedText = rowFor(lastActionable.row.key).text;
    expect(focusedText.visible).toBe(true);
    expect(focusedText.y).toBe(
      botUpgradeRowY(lastActionable.index - keyboardOffset),
    );
    expect(focusedText.y + ROW_LINE_HEIGHT).toBeLessThanOrEqual(
      sendBodyBottomY(),
    );
    expect(focusedText.y).toBeLessThan(BOT_UPGRADE_SECTION_RECTS.actions.y);
    // The first row left the window as focus moved past it.
    expect(view.isRowVisible(model.rows[0].key)).toBe(false);

    // Pointer: the ▼ marker drives the **same** offset the keyboard reached…
    view.scrollControls.down.emit('pointerdown');
    expect(view.getScrollRows()).toBe(max);
    expect(view.scrollControls.up.visible).toBe(true);
    expect(view.scrollControls.up.text).toBe('▲ MORE');
    expect(view.scrollControls.down.visible).toBe(false);
    const lastText = rowFor(model.rows[model.rows.length - 1].key).text;
    expect(lastText.visible).toBe(true);
    expect(lastText.y).toBe(botUpgradeRowY(model.rows.length - 1 - max));
    expect(lastText.y + ROW_LINE_HEIGHT).toBeLessThanOrEqual(sendBodyBottomY());

    // …and scrolling back up the same window recovers the first row.
    view.scrollRows(-max);
    expect(view.getScrollRows()).toBe(0);
    expect(view.isRowVisible(model.rows[0].key)).toBe(true);
    expect(rowFor(model.rows[0].key).text.y).toBe(botUpgradeRowY(0));
    // Focusing the first actionable row keeps it inside the window.
    expect(view.focusRow(firstActionable.row.key)).toBe(true);
    const topOffset = Math.min(
      max,
      botUpgradeScrollForFocus(firstActionable.index, 0),
    );
    expect(view.getScrollRows()).toBe(topOffset);
    expect(view.isRowVisible(firstActionable.row.key)).toBe(true);
    expect(rowFor(firstActionable.row.key).text.y).toBe(
      botUpgradeRowY(firstActionable.index - topOffset),
    );

    // A pointer scroll and the keyboard land on the identical row geometry.
    view.scrollRows(-topOffset);
    expect(view.getScrollRows()).toBe(0);
    expect(view.focusRow(lastActionable.row.key)).toBe(true);
    expect(view.getScrollRows()).toBe(keyboardOffset);
    view.scrollRows(-keyboardOffset);
    view.scrollRows(keyboardOffset);
    expect(view.getScrollRows()).toBe(keyboardOffset);
    expect(rowFor(lastActionable.row.key).text.y).toBe(
      botUpgradeRowY(lastActionable.index - keyboardOffset),
    );
  });

  it('keeps the back row and the footer hint inside ACTIONS at every offset (AH-0MXGI0QGL0079Y47)', async () => {
    const actions = BOT_UPGRADE_SECTION_RECTS.actions;
    const hintFor = (scene: Phaser.Scene): Phaser.GameObjects.Text => {
      const hint = scene.children.list.find(
        (object): object is Phaser.GameObjects.Text =>
          object instanceof Phaser.GameObjects.Text
          && object.text === BOT_UPGRADE_SCREEN_HINT,
      );
      if (hint === undefined) throw new Error('the footer hint must render');
      return hint;
    };
    const assertFixedFooter = (view: NonNullable<ReturnType<BotUpgradeScene['getView']>>, hint: Phaser.GameObjects.Text): void => {
      const back = view.rows.find((row) => row.key === BOT_UPGRADE_BACK_KEY)!;
      expect(back.text.visible).toBe(true);
      expect(back.text.y).toBe(BOT_UPGRADE_BACK_ROW_Y);
      expect(back.text.y).toBeGreaterThanOrEqual(sectionBodyY(actions));
      for (const object of [back.text, hint]) {
        expect(object.y + ROW_LINE_HEIGHT).toBeLessThanOrEqual(
          actions.y + actions.height,
        );
        expect(object.x).toBeGreaterThanOrEqual(actions.x);
        expect(object.x).toBeLessThanOrEqual(actions.x + actions.width);
      }
    };

    // The long catalogue scrolls through every offset; the footer never moves.
    const scene = await bootScreen();
    const hint = hintFor(scene);
    const view = scene.getView();
    if (view === null) throw new Error('the screen must render for a held hex');
    const max = botUpgradeWindowMax(view.model);
    for (const offset of [0, 1, Math.floor(max / 2), max]) {
      view.scrollRows(offset - view.getScrollRows());
      expect(view.getScrollRows()).toBe(offset);
      assertFixedFooter(view, hint);
    }

    // A short catalogue cannot scroll at all, and the footer is unmoved.
    const smallScene = await bootScreen(SMALL_CATALOGUE);
    const smallView = smallScene.getView();
    if (smallView === null) throw new Error('the small catalogue must render');
    expect(botUpgradeWindowMax(smallView.model)).toBe(0);
    smallView.scrollRows(BOT_UPGRADE_VISIBLE_ROWS);
    expect(smallView.getScrollRows()).toBe(0);
    assertFixedFooter(smallView, hintFor(smallScene));
  });
});

// ── Hangar-layout parity: masthead, intel and read-only ship loadout ────
// (AH-0MXNPC4MD004OS5S)

describe('bot-upgrade hangar-layout parity (AH-0MXNPC4MD004OS5S)', () => {
  const reuse = createReusableBoot();
  afterAll(() => reuse.dispose());

  let booted: BootedGame | null = null;

  /** A payload whose held hex carries a hull, two weapons, a power-up and a skill. */
  function loadedPayload(): HangarWarPayload {
    const payload = heldPayload();
    const defender = defenderOf(payload);
    defender.hullId = 'hull-2';
    defender.upgradeSnapshot = {
      weaponLevels: [
        { id: 'spread', level: 2 },
        { id: 'wave_laser', level: 1 },
      ],
      powerUpLevels: [{ id: 'shield', level: 1 }],
      consumablePools: [],
    };
    defender.skills = [
      { id: 'shielded', name: 'Shielded', bossType: 'tank', bonus: 2 },
    ];
    return payload;
  }

  async function bootScreen(
    payload: HangarWarPayload = loadedPayload(),
  ): Promise<BotUpgradeScene> {
    booted = await reuse.boot([HexMapScene, BotUpgradeScene]);
    booted.game.scene.start(BOT_UPGRADE_SCENE_KEY, {
      payload,
      storage: null,
      hexId: HELD_HEX_ID,
    });
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(BOT_UPGRADE_SCENE_KEY) as BotUpgradeScene;
  }

  const textsIn = (scene: Phaser.Scene): Phaser.GameObjects.Text[] =>
    scene.children.list.filter(
      (object): object is Phaser.GameObjects.Text =>
        object instanceof Phaser.GameObjects.Text,
    );

  it('builds the ship loadout lines from the defender model only', () => {
    const payload = loadedPayload();
    const defender = defenderOf(payload);
    const model = buildBotUpgradeScreenModel(payload, HELD_HEX_ID);
    if (model === null) throw new Error('the fixture hex must be held');
    expect(model.shipLines).toEqual(buildBotUpgradeShipLines(defender));
    expect(model.shipLines.map((line) => line.label)).toEqual([
      'HULL hull-2',
      'WEAPONS',
      'spread LV2',
      'wave_laser LV1',
      'POWER-UPS',
      'shield LV1',
      'SKILLS',
      'Shielded',
      'SLOTS 3/6',
    ]);
  });

  it('shows the empty-loadout line and slot counter for a bare defender', () => {
    const model = modelFor();
    expect(model.shipLines.map((line) => line.label)).toEqual([
      'HULL hull-1',
      'NO LOADOUT',
      'SLOTS 0/6',
    ]);
  });

  it('keeps every ship-loadout line inside the right-hand ship panel body', () => {
    const payload = heldPayload();
    const defender = defenderOf(payload);
    // A full six-slot loadout is the widest ship panel the model can carry.
    defender.upgradeSnapshot = {
      weaponLevels: [
        { id: 'spread', level: 1 },
        { id: 'wave_laser', level: 2 },
        { id: 'dual', level: 1 },
        { id: 'ricochet', level: 1 },
        { id: 'cluster', level: 1 },
        { id: 'nova', level: 1 },
      ],
      powerUpLevels: [],
      consumablePools: [],
    };
    const model = buildBotUpgradeScreenModel(payload, HELD_HEX_ID);
    if (model === null) throw new Error('the fixture hex must be held');
    expect(model.shipLines.length).toBeLessThanOrEqual(
      BOT_UPGRADE_SHIP_VISIBLE_LINES,
    );
    const ship = BOT_UPGRADE_SECTION_RECTS.ship;
    model.shipLines.forEach((line, index) => {
      const y = botUpgradeShipLineY(index);
      expect(y, `${line.key} above the ship body`).toBeGreaterThanOrEqual(
        sectionBodyY(ship),
      );
      expect(y + ROW_LINE_HEIGHT, `${line.key} below the ship body`).toBeLessThanOrEqual(
        sectionBodyY(ship) + sectionBodyHeight(ship),
      );
      expect(
        wrappedLineCount(
          line.label,
          sectionBodyWidth(ship),
          BOT_UPGRADE_ROW_FONT_SIZE_PX,
        ),
        `${line.key} label "${line.label}" overflows the ship panel`,
      ).toBe(1);
    });
  });

  it('renders the masthead at the hangar coordinates above the panels', async () => {
    const scene = await bootScreen();
    const view = scene.getView();
    if (view === null) throw new Error('the screen must render for a held hex');
    const texts = textsIn(scene);
    const title = texts.find((object) => object.text === view.model.title);
    const salvage = texts.find(
      (object) => object.text === view.model.salvageLine,
    );
    const context = texts.find((object) => object.text === view.model.hexLine);
    expect(title, 'title').toBeDefined();
    expect(salvage, 'salvage line').toBeDefined();
    expect(context, 'hex context line').toBeDefined();

    expect(title!.x).toBe(GAME_WIDTH / 2);
    expect(title!.y).toBe(BOT_UPGRADE_MASTHEAD_TITLE_Y);
    expect(title!.style.fontSize).toBe(BOT_UPGRADE_MASTHEAD_TITLE_SIZE);
    expect(salvage!.x).toBe(BOT_UPGRADE_MASTHEAD_X);
    expect(salvage!.y).toBe(BOT_UPGRADE_MASTHEAD_SALVAGE_Y);
    expect(salvage!.style.fontSize).toBe(BOT_UPGRADE_MASTHEAD_LINE_SIZE);
    expect(context!.x).toBe(BOT_UPGRADE_MASTHEAD_X);
    expect(context!.y).toBe(BOT_UPGRADE_MASTHEAD_CONTEXT_Y);
    expect(context!.style.fontSize).toBe(BOT_UPGRADE_MASTHEAD_LINE_SIZE);

    const topPanelY = Math.min(
      ...Object.values(BOT_UPGRADE_SECTION_RECTS).map((rect) => rect.y),
    );
    expect(title!.y).toBeLessThan(topPanelY);
    expect(salvage!.y).toBeLessThan(topPanelY);
    expect(context!.y).toBeLessThan(topPanelY);
  });

  it('keeps the hex intel lines inside the intel panel body', async () => {
    const scene = await bootScreen();
    const view = scene.getView();
    if (view === null) throw new Error('the screen must render for a held hex');
    const texts = textsIn(scene);
    const intel = BOT_UPGRADE_SECTION_RECTS['hex-intel'];
    for (const line of [view.model.botLine, view.model.ratingLine]) {
      const text = texts.find((object) => object.text === line);
      expect(text, line).toBeDefined();
      expect(text!.x).toBe(sectionBodyX(intel));
      expect(text!.y).toBeGreaterThanOrEqual(sectionBodyY(intel));
      expect(text!.y + ROW_LINE_HEIGHT).toBeLessThanOrEqual(
        sectionBodyY(intel) + sectionBodyHeight(intel),
      );
      expect(text!.style.fontSize).toBe(SECTION_BODY_SIZE);
    }
  });

  it('renders the read-only ship loadout in the right panel and never makes it focusable', async () => {
    const scene = await bootScreen();
    const view = scene.getView();
    if (view === null) throw new Error('the screen must render for a held hex');
    const ship = BOT_UPGRADE_SECTION_RECTS.ship;

    expect(view.shipLines.map((line) => line.label)).toEqual(
      view.model.shipLines.map((line) => line.label),
    );
    expect(view.shipLines.length).toBeGreaterThan(0);
    view.shipLines.forEach((line, index) => {
      expect(line.text.x, line.key).toBe(sectionBodyX(ship));
      expect(line.text.y, line.key).toBe(botUpgradeShipLineY(index));
      expect(line.text.style.fontSize, line.key).toBe(SECTION_BODY_SIZE);
      expect(
        line.text.y + ROW_LINE_HEIGHT,
        `${line.key} below the ship body`,
      ).toBeLessThanOrEqual(sectionBodyY(ship) + sectionBodyHeight(ship));
      // Read-only: not interactive, not a row and never focusable.
      expect(line.text.input ?? null).toBeNull();
      expect(view.focusRow(line.key)).toBe(false);
      expect(view.model.focusOrder).not.toContain(line.key);
      expect(view.rows.some((row) => row.key === line.key)).toBe(false);
    });
  });
});

// ── Focused-row option detail panel (AH-0MXGI0R120045NLG) ───────────────

/** The shipped catalogue's `spread` weapon — the level-step fixture row. */
const SPREAD_ONLY = HANGAR_CATALOGUE.filter((entry) => entry.id === 'spread');

/** The shipped catalogue's `hull-2` hull — the refusal fixture row. */
const HULL_2_ONLY = HANGAR_CATALOGUE.filter((entry) => entry.id === 'hull-2');

/** The held hex's defender (the fixture hex must carry one). */
function defenderOf(payload: HangarWarPayload): NonNullable<
  HangarWarPayload['ring']['hexes'][number]['defender']
> {
  const defender = payload.ring.hexes.find(
    (hex) => hex.id === HELD_HEX_ID,
  )?.defender;
  if (defender === null || defender === undefined) {
    throw new Error('the fixture held hex must carry a defender');
  }
  return defender;
}

/**
 * The screen model for `HELD_HEX_ID` over `catalogue`, after `mutate` adjusted
 * the detached payload (the level-step and refusal fixtures).
 */
function modelOver(
  catalogue: readonly HangarEntry[],
  mutate: (payload: HangarWarPayload) => void = () => {},
): BotUpgradeScreenModel {
  const payload = heldPayload();
  mutate(payload);
  const model = buildBotUpgradeScreenModel(payload, HELD_HEX_ID, { catalogue });
  if (model === null) throw new Error('the fixture hex must be held');
  return model;
}

/** The one body text object the `OPTION DETAIL` panel draws. */
function detailText(scene: Phaser.Scene): Phaser.GameObjects.Text {
  const rect = BOT_UPGRADE_SECTION_RECTS.detail;
  const detail = scene.children.list.find(
    (object): object is Phaser.GameObjects.Text =>
      object instanceof Phaser.GameObjects.Text
      && object.style.fontSize === SECTION_BODY_SIZE
      && object.x === sectionBodyX(rect)
      && object.y === sectionBodyY(rect),
  );
  if (detail === undefined) throw new Error('the detail panel must render');
  return detail;
}

describe('bot-upgrade option detail model (AH-0MXGI0R120045NLG)', () => {
  it('describes a level-step row from model data only', () => {
    const model = modelOver(SPREAD_ONLY, (payload) => {
      const defender = defenderOf(payload);
      defender.upgradeSnapshot = {
        weaponLevels: [{ id: 'spread', level: 1 }],
        powerUpLevels: [],
        consumablePools: [],
      };
    });
    const key = botUpgradeRowKey('spread');
    const row = model.rows.find((candidate) => candidate.key === key);
    if (row === undefined) throw new Error('spread must be offered');
    expect(row.fit).toBe('upgrade-existing');
    expect([row.currentLevel, row.nextLevel]).toEqual([1, 2]);

    const detail = buildBotUpgradeDetail(model, key);
    expect(detail.heading).toBe(row.name);
    // Description, kind, level step and price are the row's own fields; the
    // verdict line is the core's own label (never a screen-authored verdict).
    expect(detail.lines).toEqual([
      row.description,
      'Kind: WEAPON',
      'Level: 1 → 2',
      `Price: ${botPriceLabel(row.price)}`,
      `Verdict: ${botUpgradeRowLabel(row)}`,
    ]);
    expect(detail.lines).toContain('Price: 45 MIN');
  });

  it('reaches the panel with the refusal reason verbatim', () => {
    // The bot already flies the Bulwark Hull, so the catalogue's Bulwark row
    // is refused `already-equipped` by the core.
    const model = modelOver(HULL_2_ONLY, (payload) => {
      defenderOf(payload).hullId = 'hull-2';
    });
    const key = botUpgradeRowKey('hull-2');
    const row = model.rows.find((candidate) => candidate.key === key);
    if (row === undefined) throw new Error('hull-2 must be offered');
    expect(row.reason).toBe('already-equipped');

    const detail = buildBotUpgradeDetail(model, key);
    // The *whole* core-authored verdict is one detail line: the refusal wording
    // is neither re-authored nor paraphrased by the screen.
    expect(detail.lines).toContain(`Verdict: ${botUpgradeRowLabel(row)}`);
    expect(botUpgradeRowLabel(row)).toContain('ALREADY CARRIED');
    expect(detail.lines.join('\n')).toContain('ALREADY CARRIED');
    // A refused row is never priced: no misleading `FREE`.
    expect(detail.lines).toContain('Price: —');
  });

  it('shows the documented summary when nothing is focused', () => {
    const model = modelFor();
    const detail = buildBotUpgradeDetail(model, null);
    expect(detail.heading).toBe(BOT_UPGRADE_DETAIL_DEFAULT_HEADING);
    expect(detail.lines).toEqual([
      model.hexLine,
      model.botLine,
      model.ratingLine,
      model.loadoutLine,
      model.salvageLine,
      BOT_UPGRADE_DETAIL_DEFAULT_HINT,
    ]);
    // An unknown key is the same documented summary, never a blank panel.
    expect(buildBotUpgradeDetail(model, 'not-a-row')).toEqual(detail);
  });

  it('explains the back row instead of falling back to the summary', () => {
    const model = modelFor();
    const detail = buildBotUpgradeDetail(model, BOT_UPGRADE_BACK_KEY);
    expect(detail.heading).toBe(BOT_UPGRADE_DETAIL_BACK_HEADING);
    expect(detail.lines.join('\n')).toContain('ring map');
  });

  it('carries the promised fields for every catalogue row', () => {
    const model = modelFor();
    expect(model.rows.length).toBeGreaterThan(0);
    for (const row of model.rows) {
      const detail = buildBotUpgradeDetail(model, row.key);
      expect(detail.heading, row.key).toBe(row.name);
      expect(detail.lines[0], row.key).toBe(row.description);
      expect(detail.lines, row.key).toContain(`Kind: ${row.kind.toUpperCase()}`);
      expect(
        detail.lines.some((line) => line.startsWith('Level: ')),
        `${row.key} level line`,
      ).toBe(true);
      expect(detail.lines, row.key).toContain(
        `Verdict: ${botUpgradeRowLabel(row)}`,
      );
    }
  });

  it('budgets every detail inside the detail panel body (canvas-free)', () => {
    const rect = BOT_UPGRADE_SECTION_RECTS.detail;
    const bodyWidth = sectionBodyWidth(rect);
    const bodyHeight = sectionBodyHeight(rect);
    // The published constants are the shared panel's own budget, not a
    // hand-picked number: the shared body size, advance and line height.
    expect(BOT_UPGRADE_DETAIL_FONT_SIZE_PX).toBe(
      Number.parseInt(SECTION_BODY_SIZE, 10),
    );
    expect(BOT_UPGRADE_DETAIL_LINE_HEIGHT_PX).toBe(
      BOT_UPGRADE_DETAIL_FONT_SIZE_PX * SECTION_LINE_HEIGHT_EM,
    );
    expect(BOT_UPGRADE_DETAIL_COLUMNS).toBe(
      Math.max(
        1,
        Math.floor(
          bodyWidth
            / (BOT_UPGRADE_DETAIL_FONT_SIZE_PX * MONOSPACE_ADVANCE_EM),
        ),
      ),
    );
    expect(BOT_UPGRADE_DETAIL_MAX_LINES).toBe(
      Math.floor(bodyHeight / BOT_UPGRADE_DETAIL_LINE_HEIGHT_PX),
    );

    for (const model of [modelFor(SMALL_CATALOGUE), modelFor()]) {
      const keys: Array<string | null> = [
        null,
        BOT_UPGRADE_BACK_KEY,
        ...model.rows.map((row) => row.key),
      ];
      for (const key of keys) {
        const detail = buildBotUpgradeDetail(model, key);
        const visualLines = [detail.heading, ...detail.lines].reduce(
          (lines, line) =>
            lines
            + wrappedLineCount(
              line,
              bodyWidth,
              BOT_UPGRADE_DETAIL_FONT_SIZE_PX,
            ),
          0,
        );
        expect(
          visualLines,
          `${key ?? 'no-focus'} detail overflows the detail panel body`,
        ).toBeLessThanOrEqual(BOT_UPGRADE_DETAIL_MAX_LINES);
      }
    }
  });
});

describe('bot-upgrade option detail panel (AH-0MXGI0R120045NLG)', () => {
  const reuse = createReusableBoot();
  afterAll(() => reuse.dispose());

  let booted: BootedGame | null = null;

  /** Boots the screen through the map's own payload-injection path. */
  async function bootScreen(
    catalogue?: readonly HangarEntry[],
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

  it('seeds the panel from the focused row and repaints it when focus moves', async () => {
    const scene = await bootScreen();
    const view = scene.getView();
    if (view === null) throw new Error('the screen must render for a held hex');

    // The panel is seeded with the initially focused row's own detail.
    const first = view.getFocusedKey();
    expect(first).not.toBeNull();
    expect(view.getDetail()).toEqual(buildBotUpgradeDetail(view.model, first));
    const before = detailText(scene).text;
    expect(before).toContain(view.getDetail().heading);

    // A focus move (the keyboard path) repaints the panel to that row.
    const other = view.model.focusOrder.find((key) => key !== first);
    if (other === undefined) throw new Error('the model needs two focusable rows');
    expect(view.focusRow(other)).toBe(true);
    expect(view.getFocusedKey()).toBe(other);
    const detail = buildBotUpgradeDetail(view.model, other);
    expect(view.getDetail()).toEqual(detail);

    // The renderer draws exactly the builder's content — no render-time text.
    const after = detailText(scene).text;
    expect(after).not.toBe(before);
    expect(after).toBe(
      wrapDetailLines(
        [detail.heading, ...detail.lines],
        BOT_UPGRADE_DETAIL_COLUMNS,
        BOT_UPGRADE_DETAIL_MAX_LINES,
      ).join('\n'),
    );
  });

  it('repaints the panel from the pointer, matching the keyboard', async () => {
    const scene = await bootScreen();
    const view = scene.getView();
    if (view === null) throw new Error('the screen must render for a held hex');

    const row = view.rows.find(
      (candidate) => candidate.actionable
        && candidate.key !== BOT_UPGRADE_BACK_KEY
        && candidate.key !== view.getFocusedKey(),
    );
    if (row === undefined) throw new Error('the model needs a second row');
    const focused = view.getFocusedKey();

    // Hovering a row shows that row's detail (pointer parity)…
    row.text.emit('pointerover');
    expect(view.getDetail()).toEqual(buildBotUpgradeDetail(view.model, row.key));
    // …and leaving reverts to the focused row, not a blank panel.
    row.text.emit('pointerout');
    expect(view.getDetail()).toEqual(buildBotUpgradeDetail(view.model, focused));
    // A keyboard focus of the same row reads the identical detail.
    expect(view.focusRow(row.key)).toBe(true);
    expect(view.getDetail()).toEqual(buildBotUpgradeDetail(view.model, row.key));
  });

  it('renders the detail inside the detail body at the shared body size', async () => {
    const rect = BOT_UPGRADE_SECTION_RECTS.detail;
    const scene = await bootScreen();
    const view = scene.getView();
    if (view === null) throw new Error('the screen must render for a held hex');

    const text = detailText(scene);
    expect(text.style.fontSize).toBe(SECTION_BODY_SIZE);
    expect(text.x).toBe(sectionBodyX(rect));
    expect(text.y).toBe(sectionBodyY(rect));
    const lineCount = text.text.split('\n').length;
    expect(lineCount).toBeLessThanOrEqual(BOT_UPGRADE_DETAIL_MAX_LINES);
    expect(
      text.y + lineCount * BOT_UPGRADE_DETAIL_LINE_HEIGHT_PX,
    ).toBeLessThanOrEqual(sectionBodyY(rect) + sectionBodyHeight(rect));
  });

  it('shows the documented summary when no row is focusable (read-only render)', async () => {
    const scene = await bootScreen();
    const view = scene.getView();
    if (view === null) throw new Error('the screen must render for a held hex');

    // A read-only render registers nothing with the focus manager, so no row is
    // focused and the panel shows the documented summary.
    const readOnly = renderBotUpgradeScreen(scene, view.model);
    try {
      expect(readOnly.getFocusedKey()).toBeNull();
      expect(readOnly.getDetail()).toEqual(
        buildBotUpgradeDetail(view.model, null),
      );
      const rendered = scene.children.list.filter(
        (object): object is Phaser.GameObjects.Text =>
          object instanceof Phaser.GameObjects.Text,
      );
      expect(
        rendered.some((text) =>
          text.text.includes(BOT_UPGRADE_DETAIL_DEFAULT_HEADING),
        ),
      ).toBe(true);
    } finally {
      readOnly.destroy();
    }
  });
});

// ── Reserved purchase-message region (AH-0MXGI0RM5003HUKD) ──────────────

/**
 * The ring-2 `hull-3` — the shipped catalogue's ring-gated fixture row: at the
 * fixture's ring 1 the core refuses it `gated`, so the purchase cannot land.
 */
const GATED_HULL_ID = 'hull-3';

/** The shipped catalogue's `wave_laser` — the affordable success fixture row. */
const WAVE_LASER = HANGAR_CATALOGUE.find((entry) => entry.id === 'wave_laser')!;

describe('bot-upgrade reserved purchase-message region (AH-0MXGI0RM5003HUKD)', () => {
  const reuse = createReusableBoot();
  afterAll(() => reuse.dispose());

  let booted: BootedGame | null = null;

  /** Boots the screen through the map's own payload-injection path. */
  async function bootScreen(
    message?: string | null,
  ): Promise<BotUpgradeScene> {
    booted = await reuse.boot([HexMapScene, BotUpgradeScene]);
    booted.game.scene.start(BOT_UPGRADE_SCENE_KEY, {
      payload: heldPayload(),
      storage: null,
      hexId: HELD_HEX_ID,
      message: message ?? null,
    });
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(BOT_UPGRADE_SCENE_KEY) as BotUpgradeScene;
  }

  /** Every rendered row's Y and visibility — the "no row moved" snapshot. */
  function rowGeometry(
    view: NonNullable<ReturnType<BotUpgradeScene['getView']>>,
  ): Array<{ key: string; y: number; visible: boolean }> {
    return view.rows.map((row) => ({
      key: row.key,
      y: row.text.y,
      visible: row.text.visible,
    }));
  }

  it('publishes one stable reserved rect inside the ACTIONS panel', () => {
    const actions = BOT_UPGRADE_SECTION_RECTS.actions;
    const rect = BOT_UPGRADE_MESSAGE_RECT;

    // One dedicated body line, derived from the shared panel body — not a
    // hand-picked number and not a catalogue-row slot.
    expect(rect.x).toBe(sectionBodyX(actions));
    expect(rect.width).toBe(sectionBodyWidth(actions));
    expect(rect.y).toBe(BOT_UPGRADE_MESSAGE_ROW_Y);
    expect(rect.y).toBe(BOT_UPGRADE_BACK_ROW_Y + BOT_UPGRADE_ROW_STEP);
    expect(rect.height).toBe(BOT_UPGRADE_ROW_STEP);
    // Below the back row, still inside the framed footer panel.
    expect(rect.y).toBeGreaterThanOrEqual(BOT_UPGRADE_BACK_ROW_Y + ROW_LINE_HEIGHT);
    expect(rect.y + rect.height).toBeLessThanOrEqual(
      actions.y + actions.height,
    );
    // Above the `send` window: a message can never occupy a catalogue slot.
    expect(rect.y).toBeGreaterThanOrEqual(
      BOT_UPGRADE_SECTION_RECTS.send.y + BOT_UPGRADE_SECTION_RECTS.send.height,
    );
  });

  it('keeps the region present and every row fixed with and without a message', async () => {
    const emptyScene = await bootScreen(null);
    const emptyView = emptyScene.getView();
    if (emptyView === null) throw new Error('the screen must render for a held hex');
    const emptyGeometry = rowGeometry(emptyView);
    const emptyX = emptyView.messageText.x;
    const emptyY = emptyView.messageText.y;

    // The reserved line exists even with no message: an empty string, drawn at
    // the reserved rect, never a missing object.
    expect(emptyView.getMessage()).toBeNull();
    expect(emptyView.messageText.text).toBe('');
    expect(emptyView.messageText.visible).toBe(true);
    expect(emptyX).toBe(BOT_UPGRADE_MESSAGE_RECT.x);
    expect(emptyY).toBe(BOT_UPGRADE_MESSAGE_ROW_Y);

    const message = 'SENT WAVE LASER · 120 MIN + 1 CORE · DEFENCE 9';
    const messageScene = await bootScreen(message);
    const messageView = messageScene.getView();
    if (messageView === null) throw new Error('the screen must render for a held hex');

    expect(messageView.getMessage()).toBe(message);
    expect(messageView.messageText.text).toBe(message);
    // The identical reserved rect, and every row in the identical place: a
    // present message buys no extra Y anywhere else.
    expect(messageView.messageText.x).toBe(emptyX);
    expect(messageView.messageText.y).toBe(emptyY);
    expect(rowGeometry(messageView)).toEqual(emptyGeometry);
  });

  it('renders a refused purchase into the reserved region without moving a row', async () => {
    const scene = await bootScreen();
    const before = scene.getView();
    if (before === null) throw new Error('the screen must render for a held hex');
    const geometry = rowGeometry(before);
    const payloadBefore = JSON.parse(
      JSON.stringify(scene.getPayload()),
    ) as HangarWarPayload;
    const focusBefore = [...before.model.focusOrder];

    // `hull-3` is ring-gated at the fixture's ring 1: the core refuses it.
    expect(scene.purchase(GATED_HULL_ID)).toBe(false);

    const after = scene.getView();
    if (after === null) {
      throw new Error('the screen must rebuild after a purchase');
    }
    expect(after).not.toBe(before);
    // The exact `CANCELLED · …` wording renders verbatim in the reserved line.
    expect(after.getMessage()).toBe('CANCELLED · GATED');
    expect(after.messageText.text).toBe('CANCELLED · GATED');
    expect(after.messageText.x).toBe(BOT_UPGRADE_MESSAGE_RECT.x);
    expect(after.messageText.y).toBe(BOT_UPGRADE_MESSAGE_ROW_Y);
    // Zero layout shift, and a refusal persists nothing.
    expect(rowGeometry(after)).toEqual(geometry);
    expect(scene.getPayload()).toEqual(payloadBefore);
    // The message is never a catalogue row and never a focus-order entry.
    expect(after.model.focusOrder).toEqual(focusBefore);
    expect(after.rows.map((row) => row.key)).toEqual(
      before.rows.map((row) => row.key),
    );
    expect(after.rows.some((row) => row.text === after.messageText)).toBe(false);
  });

  it('renders a successful purchase into the reserved region, persists and routes back unchanged', async () => {
    const scene = await bootScreen();
    const before = scene.getView();
    if (before === null) throw new Error('the screen must render for a held hex');
    const geometry = rowGeometry(before);
    const walletBefore = scene.getPayload().hangar;
    const entry = WAVE_LASER;

    expect(scene.purchase(entry.id)).toBe(true);

    const after = scene.getView();
    if (after === null) {
      throw new Error('the screen must rebuild after a purchase');
    }
    expect(after).not.toBe(before);
    // The exact `SENT … · DEFENCE n` wording renders verbatim in the reserved
    // line, built from the scene's own persisted result.
    const persisted = scene.getPayload();
    const defender = persisted.ring.hexes.find(
      (hex) => hex.id === HELD_HEX_ID,
    )!.defender!;
    const expected =
      `SENT ${entry.name.toUpperCase()} · ${botPriceLabel(entry.price)}`
      + ` · DEFENCE ${defender.defenceRating}`;
    expect(after.getMessage()).toBe(expected);
    expect(after.messageText.text).toBe(expected);
    expect(after.messageText.x).toBe(BOT_UPGRADE_MESSAGE_RECT.x);
    expect(after.messageText.y).toBe(BOT_UPGRADE_MESSAGE_ROW_Y);
    // Zero layout shift: a confirmation never shoves the rows around.
    expect(rowGeometry(after)).toEqual(geometry);

    // Persistence is untouched: the wallet and the defender carry the core's
    // one result.
    expect(persisted.hangar.bankedMinerals).toBe(
      walletBefore.bankedMinerals - entry.price.minerals,
    );
    expect(persisted.hangar.bankedCores).toBe(
      walletBefore.bankedCores - entry.price.cores,
    );
    expect(defender.upgradeSnapshot?.weaponLevels).toEqual([
      { id: entry.id, level: 1 },
    ]);

    // Route-back behaviour is untouched: the map receives the same payload.
    scene.openMap();
    await advanceGame(booted!.game, 200);
    const map = booted!.game.scene.getScene(HEX_MAP_SCENE_KEY) as HexMapScene;
    expect(map.getPayload()).toEqual(persisted);
  });
});
