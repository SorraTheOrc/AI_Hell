/**
 * Bot-upgrade screen — the shared model and one renderer for strengthening the
 * defending bot of a held hex (parent AH-0MWH48IEG00929GQ, "Strengthen a hexes
 * defence").
 *
 * Design of record: `docs/OUTER_LOOP_CANDIDATES.md` Candidate D § *Strengthen
 * a hex's defence* — the held hex's `UPGRADE DEFENCES` action opens **a version
 * of the player-ship upgrade scene (the hangar)** scoped to the hex's
 * defending bot: the same screen pattern, a different purchase target
 * (producer Q4).
 *
 * ## Pure model, one renderer
 *
 * Every decision (the fit rule, the per-level price, the purchase) comes from
 * the pure `src/core/hangarWar/botUpgrade` module. This module only shapes the
 * rows into a screen model (`buildBotUpgradeScreenModel`) and draws it
 * (`renderBotUpgradeScreen`). The game's `BotUpgradeScene` renders the same
 * pair, so a gym (or a future surface) cannot drift from it — the same
 * model/renderer split as `hangarScreen.ts` (`AGENTS.md` gym↔game parity). A
 * purchase itself is the core's `buyBotUpgrade`, which `BotUpgradeScene`
 * persists through the versioned `ai_hell_hangar_war` payload.
 *
 * ## No second fit rule
 *
 * The screen never re-derives a verdict: each row carries its `fit`, `reason`
 * and price from `botUpgradeRows`, and the rendered label is the core's own
 * `botUpgradeRowLabel` (the shared upgrade-row model with the bot's
 * presentation vocabulary). Only presentation (colours, focus, layout) lives
 * here.
 * The `OPTION DETAIL` panel (`buildBotUpgradeDetail`) is built from those same
 * row fields, so its verdict line is the core's label verbatim — a refusal is
 * shown in the core's own words, never a screen-local paraphrase.
 *
 * ## No second window rule
 *
 * The `send` panel is a fixed-height **viewport** (AH-0MXGI0QGL0079Y47): when
 * the catalogue is longer than the panel, the keyboard (focus following) and
 * the pointer (`▲ MORE` / `▼ MORE`) drive the same scroll offset through the
 * shipped hangar window rule ({@link botUpgradeWindowMax},
 * {@link botUpgradeScrollForFocus}, {@link botUpgradeRowVisible} — thin
 * wrappers over `hangarWindowMax` / `hangarWindowScrollForFocus` /
 * `hangarWindowRowVisible` in `hangarScreen.ts`), so no row is ever
 * unreachable and no second window arithmetic exists.
 *
 * ## One rect table, one section registry
 *
 * The screen is grouped into bounded, headed, hairline-framed panels drawn with
 * the shared {@link ./sectionPanel} design language — the same panels the hex
 * map and the hangar screen draw — and every panel's geometry comes from one
 * rect table ({@link BOT_UPGRADE_SECTION_RECTS}). The registry built from it
 * ({@link buildBotUpgradeSections}) is published on the view as `sections`, so
 * the game, any parity surface and the layout tests share one source of truth
 * for every panel.
 *
 * The layout mirrors the hangar screen (`hangarScreen.ts`, AH-0MXNPC4MD004OS5S):
 * a centred title / banked-salvage / hex-context masthead above the hangar's
 * own three-column rects (`HANGAR_SECTION_RECTS`), scoped to the hex's
 * defending bot ship.
 *
 * | Key | Heading | Holds |
 * |---|---|---|
 * | `hex-intel` | `HEX INTEL` | the bot hull/slot line and the defence rating |
 * | `send` | `SEND AN UPGRADE` | the catalogue rows inside the scroll window |
 * | `detail` | `OPTION DETAIL` | the focused row's detail (name, kind, description, level step, price and the core's fit verdict or refusal reason — `buildBotUpgradeDetail`) |
 * | `ship` | `SHIP LOADOUT` | the equipped bot ship's read-only loadout (hull, weapons, power-ups, skills, slots) from `buildBotUpgradeShipLines` |
 * | `actions` | `ACTIONS` | the `◀ HEX MAP` row, the footer hint and the transient purchase message |
 *
 * The right-hand `SHIP LOADOUT` panel is **read-only**: it describes what the
 * defending bot already carries and is never focusable or purchasable, so no
 * new technology can be bought and nothing can be equipped or toggled here —
 * the only purchases are the equipped ship's upgrade rows in `send`.
 *
 * Every font size, body band and wrap width is taken from `sectionPanel.ts`:
 * a catalogue row's Y is derived from `sectionBodyY(BOT_UPGRADE_SECTION_RECTS.send)`,
 * so no screen-local font or frame constant exists to drift.
 *
 * ## One fixed feedback region
 *
 * The transient purchase message (`SENT …` or `CANCELLED …`) renders on the
 * reserved {@link BOT_UPGRADE_MESSAGE_RECT} line inside the `actions` panel,
 * directly below the `◀ HEX MAP` row. The line is drawn **unconditionally** at
 * its stable rect — an empty message leaves the identical geometry as a present
 * one — so confirming or refusing a purchase never moves a catalogue row or the
 * back row (AH-0MXGI0RM5003HUKD). It is not a catalogue-row slot and is never
 * registered with the `FocusManager`.
 *
 * @module src/scenes/hangarWar/botUpgradeScreen
 */

import Phaser from 'phaser';

import { FocusManager } from '../../utils/focusManager';
import { GAME_WIDTH } from '../../core/constants';
import {
  botLoadoutRows,
  botPriceLabel,
  botUpgradeRowLabel,
  botUpgradeRows,
  botSlotLabel,
  type BotUpgradeRow,
} from '../../core/hangarWar/botUpgrade';
import type { HangarWarPayload, HexDefender } from '../../core/hangarWar/types';
import type { HangarEntry } from '../../data/hangarCatalogue';
import {
  MONOSPACE_ADVANCE_EM,
  SECTION_BODY_SIZE,
  SECTION_HEADING_COLOR,
  SECTION_HEADING_SIZE,
  SECTION_LINE_HEIGHT_EM,
  SECTION_PADDING,
  drawSectionFrame,
  drawSectionPanel,
  sectionBodyHeight,
  sectionBodyWidth,
  sectionBodyX,
  sectionBodyY,
  type SectionRect,
} from './sectionPanel';
import {
  HANGAR_ROW_FONT_SIZE_PX,
  hangarWindowMax,
  hangarWindowRowVisible,
  hangarWindowScrollForFocus,
  wrapDetailLines,
} from './hangarScreen';

/** The screen title. */
export const BOT_UPGRADE_SCREEN_TITLE = 'UPGRADE DEFENCES';

/** The footer hint. */
export const BOT_UPGRADE_SCREEN_HINT =
  '↑/↓ SELECT · ENTER SEND · ESC BACK TO MAP';

/** The back row's key (the one row the screen always offers). */
export const BOT_UPGRADE_BACK_KEY = 'back';

/** The pure screen model. */
export interface BotUpgradeScreenModel {
  /** The screen title. */
  readonly title: string;
  /** The held hex's id (`hex-r1-1`) — the intel panel's heading identity. */
  readonly hexId: string;
  /** The focused hex's identity line (`HEX hex-r1-1 · HELD`). */
  readonly hexLine: string;
  /** The bot's hull and slot usage line (`BOT hull-2 · SLOTS 2/6`). */
  readonly botLine: string;
  /** The bot's stored rating line (`DEFENCE RATING 9`). */
  readonly ratingLine: string;
  /** The bot's carried loadout line (`LOADOUT spread L2, ...`). */
  readonly loadoutLine: string;
  /** The fleet's banked salvage line (`BANKED 240 MIN + 3 CORES`). */
  readonly salvageLine: string;
  /**
   * The equipped bot ship's read-only loadout lines (hull, weapons with
   * levels, power-ups with levels, skills and slot usage) for the
   * `SHIP LOADOUT` panel, built from the core model data only.
   */
  readonly shipLines: readonly BotUpgradeShipLine[];
  /** The offered catalogue rows, in catalogue order. */
  readonly rows: readonly BotUpgradeRow[];
  /** The `◀ HEX MAP` back row. */
  readonly backRow: BotUpgradeBackRow;
  /** The rows the shared `FocusManager` registers, in reading order. */
  readonly focusOrder: readonly string[];
  /** A transient purchase message (a send confirmation or a refusal). */
  readonly message: string | null;
}

/** One read-only line of the bot's `SHIP LOADOUT` panel. */
export interface BotUpgradeShipLine {
  /** Stable key (`ship:<kind>` or `ship:<group>:<id>`). */
  readonly key: string;
  /** Rendered text. */
  readonly label: string;
  /** A group heading inside the ship panel, or one read-only entry line. */
  readonly kind: 'heading' | 'entry';
}

/** The back row shape. */
export interface BotUpgradeBackRow {
  /** Row key (`back`). */
  readonly key: string;
  /** Rendered text. */
  readonly label: string;
  /** Always true: the map is always one activation away. */
  readonly actionable: boolean;
}

/** Optional model-building knobs. */
export interface BotUpgradeScreenOptions {
  /** The catalogue to offer (defaults to the shipped catalogue). */
  readonly catalogue?: readonly HangarEntry[];
  /** A transient purchase message to render, or `null`. */
  readonly message?: string | null;
}

/** `value` as a non-negative integer; anything unusable collapses to `0`. */
function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const integer = Math.trunc(value);
  return integer < 0 ? 0 : integer;
}

/** The defender who owns `hexId`, or `null` when the hex is not held. */function defenderFor(
  payload: HangarWarPayload,
  hexId: string,
): HexDefender | null {
  const hex = payload.ring.hexes.find((candidate) => candidate.id === hexId);
  if (hex === undefined || hex.held !== true) return null;
  return hex.defender ?? null;
}

/** The bot's carried loadout as one readable line. */
function loadoutLine(defender: HexDefender): string {
  const rows = botLoadoutRows(defender);
  const parts: string[] = [];
  for (const row of rows.weapons) parts.push(`${row.id} L${row.level}`);
  for (const row of rows.powerUps) parts.push(`${row.id} L${row.level}`);
  return parts.length === 0 ? 'LOADOUT none' : `LOADOUT ${parts.join(', ')}`;
}

/**
 * Builds the `SHIP LOADOUT` panel's read-only lines from the core's own view of
 * the defending bot (pure, model data only).
 *
 * Every line is a display of stored data — the hull id, the carried weapon and
 * power-up levels from `botLoadoutRows`, the skill names from the defender's
 * stored skills and the slot counter from `botSlotLabel`. Nothing is derived at
 * render time and no line is purchasable: no new technology can be bought and
 * nothing can be equipped or toggled from this panel.
 *
 * @param defender — the defending bot.
 * @returns the ordered heading/entry lines for the ship panel.
 */
export function buildBotUpgradeShipLines(
  defender: HexDefender,
): BotUpgradeShipLine[] {
  const lines: BotUpgradeShipLine[] = [
    { key: 'ship:hull', kind: 'entry', label: `HULL ${defender.hullId}` },
  ];
  const rows = botLoadoutRows(defender);
  const group = (
    group: string,
    heading: string,
    entries: ReadonlyArray<{ key: string; label: string }>,
  ): void => {
    if (entries.length === 0) return;
    lines.push({ key: `ship:${group}:heading`, kind: 'heading', label: heading });
    for (const entry of entries) {
      lines.push({
        key: `ship:${group}:${entry.key}`,
        kind: 'entry',
        label: entry.label,
      });
    }
  };
  group(
    'weapons',
    'WEAPONS',
    rows.weapons.map((row) => ({
      key: row.id,
      label: `${row.id} LV${row.level}`,
    })),
  );
  group(
    'power-ups',
    'POWER-UPS',
    rows.powerUps.map((row) => ({
      key: row.id,
      label: `${row.id} LV${row.level}`,
    })),
  );
  group(
    'skills',
    'SKILLS',
    (defender.skills ?? []).map((skill) => ({
      key: skill.id,
      label: `${skill.name}`,
    })),
  );
  if (
    rows.weapons.length === 0
    && rows.powerUps.length === 0
    && (defender.skills ?? []).length === 0
  ) {
    lines.push({ key: 'ship:empty', kind: 'entry', label: 'NO LOADOUT' });
  }
  lines.push({
    key: 'ship:slots',
    kind: 'entry',
    label: `SLOTS ${botSlotLabel(defender)}`,
  });
  return lines;
}

/** A readable two-currency wallet line. */
function salvageLine(payload: HangarWarPayload): string {
  return `BANKED ${toCount(payload.hangar.bankedMinerals)} MIN + ${toCount(
    payload.hangar.bankedCores,
  )} CORES`;
}

/**
 * Builds the bot-upgrade screen model for `hexId`.
 *
 * @param payload — the war payload (read only).
 * @param hexId — the held hex whose defender is upgraded.
 * @param options — catalogue/message overrides.
 * @returns the model, or `null` when the hex is not held / has no defender.
 */
export function buildBotUpgradeScreenModel(
  payload: HangarWarPayload,
  hexId: string,
  options: BotUpgradeScreenOptions = {},
): BotUpgradeScreenModel | null {
  const defender = defenderFor(payload, hexId);
  if (defender === null) return null;
  const rows = botUpgradeRows(payload, hexId, {
    catalogue: options.catalogue,
  });
  const backRow: BotUpgradeBackRow = {
    key: BOT_UPGRADE_BACK_KEY,
    label: '◀ HEX MAP',
    actionable: true,
  };
  const focusOrder = [
    ...rows.filter((row) => row.actionable).map((row) => row.key),
    backRow.key,
  ];
  return {
    title: BOT_UPGRADE_SCREEN_TITLE,
    hexId,
    hexLine: `HEX ${hexId.toUpperCase()} · HELD`,
    botLine: `BOT ${defender.hullId} · SLOTS ${botSlotLabel(defender)}`,
    ratingLine: `DEFENCE RATING ${toCount(defender.defenceRating)}`,
    loadoutLine: loadoutLine(defender),
    salvageLine: salvageLine(payload),
    shipLines: buildBotUpgradeShipLines(defender),
    rows,
    backRow,
    focusOrder,
    message: options.message ?? null,
  };
}

/** The actions a rendered bot-upgrade screen invokes. */
export interface BotUpgradeScreenHandlers {
  /** Buy the catalogue entry (`bot-upgrade:<entryId>` rows). */
  onPurchase(entryId: string): void;
  /** Return to the hex map (the `◀ HEX MAP` row). */
  onBack(): void;
}

/** One rendered row, exposed for tests and screen queries. */
export interface BotUpgradeScreenRow {
  /** Row key (matches {@link BotUpgradeScreenModel.focusOrder}). */
  readonly key: string;
  /** Rendered text. */
  readonly label: string;
  /** Whether the row can be activated. */
  readonly actionable: boolean;
  /** The Phaser text object rendering the row. */
  readonly text: Phaser.GameObjects.Text;
}

/** One rendered line of the read-only `SHIP LOADOUT` panel. */
export interface BotUpgradeShipLineView {
  /** Line key (matches a {@link BotUpgradeShipLine.key}). */
  readonly key: string;
  /** Rendered text. */
  readonly label: string;
  /** A group heading or one read-only entry line. */
  readonly kind: BotUpgradeShipLine['kind'];
  /** The Phaser text object rendering the line. */
  readonly text: Phaser.GameObjects.Text;
}

/** The handle returned by {@link renderBotUpgradeScreen}. */
export interface BotUpgradeScreenView {
  /** The model rendered. */
  readonly model: BotUpgradeScreenModel;
  /** Every rendered row, in reading order (catalogue rows, then the back row). */
  readonly rows: readonly BotUpgradeScreenRow[];
  /**
   * The read-only lines of the `SHIP LOADOUT` panel, in model order. They are
   * never focusable and never registered with the `FocusManager`.
   */
  readonly shipLines: readonly BotUpgradeShipLineView[];
  /**
   * The screen's sections in reading order — the registry built from
   * {@link BOT_UPGRADE_SECTION_RECTS} (never a second copy of the layout).
   */
  readonly sections: readonly BotUpgradeSection[];
  /** The focused row key, or `null` when nothing is focusable. */
  getFocusedKey(): string | null;
  /**
   * The detail the `OPTION DETAIL` panel currently shows — the focused (or
   * hovered) row's {@link buildBotUpgradeDetail} content, or the documented
   * default summary when no row is focused.
   */
  getDetail(): BotUpgradeDetail;
  /** Moves focus to `key` when it is focusable. */
  focusRow(key: string): boolean;
  /** Activates the focused row (what Enter/Space does). */
  activateFocused(): void;
  /**
   * The reserved purchase-message line — one body line inside the `actions`
   * panel. It always exists (empty text when no message is shown), so a
   * confirmation or refusal never changes the surrounding geometry
   * (AH-0MXGI0RM5003HUKD).
   */
  readonly messageText: Phaser.GameObjects.Text;
  /** The transient purchase message showing in the reserved line, or `null`. */
  getMessage(): string | null;
  /** The catalogue window's current scroll offset, in rows. */
  getScrollRows(): number;
  /**
   * Scrolls the catalogue window by `delta` rows (clamped) and returns the new
   * offset — the one operation both pointer affordances and the tests drive.
   */
  scrollRows(delta: number): number;
  /** Whether catalogue row `key` is inside the window at the current offset. */
  isRowVisible(key: string): boolean;
  /**
   * The `▲ MORE` / `▼ MORE` pointer affordances (never registered with the
   * `FocusManager`, so the keyboard focus order is unchanged).
   */
  readonly scrollControls: {
    readonly up: Phaser.GameObjects.Text;
    readonly down: Phaser.GameObjects.Text;
  };
  /** Destroys the rendered objects and detaches the keyboard listener. */
  destroy(): void;
}

/**
 * ## The framed panel layout (AH-0MXGI0PV80087LHK)
 *
 * The screen is grouped into bounded, headed, hairline-framed panels taken from
 * the shared `sectionPanel` design language, and the panels are **one** rect
 * table ({@link BOT_UPGRADE_SECTION_RECTS}) that mirrors the hangar screen's
 * own rects (AH-0MXNPC4MD004OS5S) so the two screens cannot drift:
 *
 * - `hex-intel` sits above `send` in the left column (the hangar's
 *   `target-intel` + `unlocks` geometry);
 * - `send` holds the catalogue rows below it;
 * - `detail` fills the centre column (the hangar's `detail` geometry);
 * - `ship` fills the right column (the hangar's `selector` geometry) with
 *   the bot ship's read-only loadout;
 * - `actions` runs across the footer.
 *
 * Every rect lies inside the 960×540 frame and no two overlap; the invariants
 * are pinned by `botUpgradeScreen.layout.test.ts`.
 */
export type BotUpgradeSectionKey =
  | 'hex-intel'
  | 'send'
  | 'detail'
  | 'ship'
  | 'actions';

/** One rendered section: its identity, heading and bounded rect. */
export interface BotUpgradeSection {
  /** Section key. */
  readonly key: BotUpgradeSectionKey;
  /** The section's heading. */
  readonly heading: string;
  /** The bounded region the section draws inside. */
  readonly rect: SectionRect;
}

/** The headings the framed panels render (single-sourced). */
export const BOT_UPGRADE_INTEL_HEADING = 'HEX INTEL';
export const BOT_UPGRADE_SEND_HEADING = 'SEND AN UPGRADE';
export const BOT_UPGRADE_DETAIL_HEADING = 'OPTION DETAIL';
export const BOT_UPGRADE_SHIP_HEADING = 'SHIP LOADOUT';
export const BOT_UPGRADE_ACTIONS_HEADING = 'ACTIONS';

/**
 * The section layout at 960×540 — one rect table, no rect overlapping another,
 * mirroring the hangar screen's `HANGAR_SECTION_RECTS` geometry exactly
 * (AH-0MXNPC4MD004OS5S): the left column (366px) holds `hex-intel` above
 * `send`; the centre (270px) is the detail panel; the right (292px) is the
 * read-only `ship` loadout panel; the footer band is the fixed actions block.
 * Every body band, font size and wrap width comes from `sectionPanel.ts`.
 */
export const BOT_UPGRADE_SECTION_RECTS: Readonly<
  Record<BotUpgradeSectionKey, SectionRect>
> = {
  'hex-intel': { x: 8, y: 108, width: 366, height: 78 },
  send: { x: 8, y: 192, width: 366, height: 214 },
  detail: { x: 382, y: 108, width: 270, height: 298 },
  ship: { x: 660, y: 108, width: 292, height: 298 },
  actions: { x: 8, y: 410, width: 944, height: 106 },
};

/**
 * The masthead geometry above the panels — the hangar screen's own coordinates
 * (title centred at y 34, salvage line at y 70, context line at y 90,
 * left-aligned to the column body), so the two screens read as one family.
 */
export const BOT_UPGRADE_MASTHEAD_TITLE_Y = 34;
export const BOT_UPGRADE_MASTHEAD_TITLE_SIZE = '22px';
export const BOT_UPGRADE_MASTHEAD_SALVAGE_Y = 70;
export const BOT_UPGRADE_MASTHEAD_CONTEXT_Y = 90;
export const BOT_UPGRADE_MASTHEAD_LINE_SIZE = '14px';
export const BOT_UPGRADE_MASTHEAD_X = sectionBodyX(
  BOT_UPGRADE_SECTION_RECTS.send,
);

/**
 * The screen's sections in reading order (pure) — the registry published on
 * {@link BotUpgradeScreenView.sections}, so the game, any parity surface and
 * the tests share one source of truth for every panel's key, heading and rect.
 */
export function buildBotUpgradeSections(
  model: BotUpgradeScreenModel,
): BotUpgradeSection[] {
  return [
    {
      key: 'hex-intel',
      heading: `${BOT_UPGRADE_INTEL_HEADING} — ${model.hexId.toUpperCase()}`,
      rect: BOT_UPGRADE_SECTION_RECTS['hex-intel'],
    },
    {
      key: 'send',
      heading: BOT_UPGRADE_SEND_HEADING,
      rect: BOT_UPGRADE_SECTION_RECTS.send,
    },
    {
      key: 'detail',
      heading: BOT_UPGRADE_DETAIL_HEADING,
      rect: BOT_UPGRADE_SECTION_RECTS.detail,
    },
    {
      key: 'ship',
      heading: BOT_UPGRADE_SHIP_HEADING,
      rect: BOT_UPGRADE_SECTION_RECTS.ship,
    },
    {
      key: 'actions',
      heading: BOT_UPGRADE_ACTIONS_HEADING,
      rect: BOT_UPGRADE_SECTION_RECTS.actions,
    },
  ];
}

/** The detail the `OPTION DETAIL` panel renders for one focused row. */
export interface BotUpgradeDetail {
  /** The detail's own heading (the option's name, or a summary title). */
  readonly heading: string;
  /** The detail body lines, in reading order (model data only). */
  readonly lines: readonly string[];
}

/** The no-focus summary's heading (`OPTION DETAIL` shows this until focus lands). */
export const BOT_UPGRADE_DETAIL_DEFAULT_HEADING = 'DEFENCE SUMMARY';

/** The no-focus summary's closing prompt (the documented default's last line). */
export const BOT_UPGRADE_DETAIL_DEFAULT_HINT =
  'Focus a catalogue row to read what it sends.';

/** The `◀ HEX MAP` row's detail heading. */
export const BOT_UPGRADE_DETAIL_BACK_HEADING = 'HEX MAP';

/** The screen-model fields the detail builder reads (pure, no scene state). */
export type BotUpgradeDetailModel = Pick<
  BotUpgradeScreenModel,
  'rows' | 'hexLine' | 'botLine' | 'ratingLine' | 'loadoutLine' | 'salvageLine'
>;

/** The readable kind word a detail line shows for a row kind. */
function detailKindWord(kind: BotUpgradeRow['kind']): string {
  switch (kind) {
    case 'hull':
      return 'HULL';
    case 'weapon':
      return 'WEAPON';
    case 'modifier':
      return 'MODIFIER';
  }
}

/**
 * The detail's `Level:` value — the step the row's own verdict describes
 * (`currentLevel → nextLevel`), read straight off the row and never derived.
 */
function detailLevelText(row: BotUpgradeRow): string {
  const { currentLevel, nextLevel } = row;
  if (currentLevel !== null && nextLevel !== null) {
    return `${currentLevel} → ${nextLevel}`;
  }
  if (currentLevel !== null) return `${currentLevel}`;
  if (nextLevel !== null) return `${nextLevel}`;
  return '—';
}

/**
 * The detail's `Price:` value: the core's own price label for the row, or `—`
 * for a refused row (whose verdict carries no charge — never a misleading
 * `FREE`).
 */
function detailPriceText(row: BotUpgradeRow): string {
  const free = row.price.minerals === 0 && row.price.cores === 0;
  if (free && !row.actionable) return '—';
  return botPriceLabel(row.price);
}

/** The documented no-focus summary, built only from model fields. */
function defaultDetail(model: BotUpgradeDetailModel): BotUpgradeDetail {
  return {
    heading: BOT_UPGRADE_DETAIL_DEFAULT_HEADING,
    lines: [
      model.hexLine,
      model.botLine,
      model.ratingLine,
      model.loadoutLine,
      model.salvageLine,
      BOT_UPGRADE_DETAIL_DEFAULT_HINT,
    ],
  };
}

/**
 * Builds the `OPTION DETAIL` panel's content for `key` (pure).
 *
 * Every line comes from the row's own model data — its catalogue
 * `description`/`kind`/`name`, its `currentLevel`/`nextLevel`, its price and
 * the core's own `botUpgradeRowLabel` verdict (which carries the fit marker or
 * the authored refusal reason verbatim) — so the panel cannot disagree with
 * the row it describes and the renderer derives no fit, price or level.
 *
 * `null` (nothing focused) shows the documented {@link defaultDetail} summary;
 * an unknown key falls back to the same summary, and the `◀ HEX MAP` row gets
 * its own one-line explanation.
 *
 * Mirrors the hangar screen's `buildHangarDetail` / `buildHangarDetailMap`
 * pair (one pure builder per panel, never render-time content).
 *
 * @param model — the screen model (read only).
 * @param key — the focused row key, or `null` when nothing is focused.
 * @returns the heading and body lines the panel renders.
 */
export function buildBotUpgradeDetail(
  model: BotUpgradeDetailModel,
  key: string | null,
): BotUpgradeDetail {
  if (key === null) return defaultDetail(model);
  if (key === BOT_UPGRADE_BACK_KEY) {
    return {
      heading: BOT_UPGRADE_DETAIL_BACK_HEADING,
      lines: ['Return to the ring map to inspect or choose another hex.'],
    };
  }
  const row = model.rows.find((candidate) => candidate.key === key);
  if (row === undefined) return defaultDetail(model);
  return {
    heading: row.name,
    lines: [
      row.description,
      `Kind: ${detailKindWord(row.kind)}`,
      `Level: ${detailLevelText(row)}`,
      `Price: ${detailPriceText(row)}`,
      `Verdict: ${botUpgradeRowLabel(row)}`,
    ],
  };
}

/** Neon colours reused across rows (GDD §7.1, shared with `hangarScreen`). */
const ROW_COLOR = '#00ff88';
const DISABLED_COLOR = '#555555';
const TEXT_COLOR = '#88ffff';

/**
 * Catalogue row font size in px — the **hangar screen's** own three-column row
 * size ({@link HANGAR_ROW_FONT_SIZE_PX}, the shared 9px floor). Three columns
 * at 960px cannot hold the existing row labels at the 12px body size (the
 * hangar screen made the same documented choice, AH-0MWW5JJLV000SK95), so the
 * catalogue rows share the hangar's row font rather than picking a
 * screen-local font.
 */
export const BOT_UPGRADE_ROW_FONT_SIZE_PX = HANGAR_ROW_FONT_SIZE_PX;
const BOT_UPGRADE_ROW_FONT_SIZE = `${BOT_UPGRADE_ROW_FONT_SIZE_PX}px`;

/**
 * Vertical step between catalogue rows: the shared body line box at the
 * section body size (`SECTION_BODY_SIZE × SECTION_LINE_HEIGHT_EM`) plus a 1px
 * gap, so the rows keep stable slots at the body rate even though the row font
 * is the hangar's smaller row size.
 */
export const BOT_UPGRADE_ROW_STEP =
  Math.ceil(
    Number.parseInt(SECTION_BODY_SIZE, 10) * SECTION_LINE_HEIGHT_EM,
  ) + 1;

/**
 * Catalogue rows that fit the `send` panel body without leaving it (derived, so
 * the panel and the window cannot drift — AH-0MXGI0QGL0079Y47 extends this into
 * the scroll window).
 */
export const BOT_UPGRADE_VISIBLE_ROWS = Math.max(
  1,
  Math.floor(
    (sectionBodyHeight(BOT_UPGRADE_SECTION_RECTS.send)
      - BOT_UPGRADE_ROW_FONT_SIZE_PX * SECTION_LINE_HEIGHT_EM)
      / BOT_UPGRADE_ROW_STEP,
  ) + 1,
);

/**
 * The `OPTION DETAIL` panel's body font size — the **shared** body size, so
 * the detail and the catalogue rows cannot pick different type.
 */
export const BOT_UPGRADE_DETAIL_FONT_SIZE_PX = Number.parseInt(
  SECTION_BODY_SIZE,
  10,
);

/** The line box a detail line occupies (`fontSize × SECTION_LINE_HEIGHT_EM`). */
export const BOT_UPGRADE_DETAIL_LINE_HEIGHT_PX =
  BOT_UPGRADE_DETAIL_FONT_SIZE_PX * SECTION_LINE_HEIGHT_EM;

/**
 * The columns a detail line may occupy inside the `detail` panel body — the
 * canvas-free `wrappedLineCount` budget's own wrap width, derived from the
 * shared body width and monospace advance (never a screen-local number).
 */
export const BOT_UPGRADE_DETAIL_COLUMNS = Math.max(
  1,
  Math.floor(
    sectionBodyWidth(BOT_UPGRADE_SECTION_RECTS.detail)
      / (BOT_UPGRADE_DETAIL_FONT_SIZE_PX * MONOSPACE_ADVANCE_EM),
  ),
);

/**
 * The most visual lines the `detail` panel body can hold — the height budget
 * the detail content is wrapped and capped against.
 */
export const BOT_UPGRADE_DETAIL_MAX_LINES = Math.max(
  1,
  Math.floor(
    sectionBodyHeight(BOT_UPGRADE_SECTION_RECTS.detail)
      / BOT_UPGRADE_DETAIL_LINE_HEIGHT_PX,
  ),
);

/** The Y of the `◀ HEX MAP` row: the first body line of the `actions` panel. */
export const BOT_UPGRADE_BACK_ROW_Y = sectionBodyY(
  BOT_UPGRADE_SECTION_RECTS.actions,
);

/**
 * The reserved purchase-message region: one dedicated body line inside the
 * `actions` panel, directly below the `◀ HEX MAP` row.
 *
 * It is a **stable rect** derived from the shared panel body and the row step:
 * it exists whether or not a message is present, so a `SENT …` confirmation or
 * a `CANCELLED …` refusal never moves a catalogue row or the back row
 * (AH-0MXGI0RM5003HUKD). The line is not a catalogue-row slot and is never
 * registered with the `FocusManager`.
 */
export const BOT_UPGRADE_MESSAGE_RECT: SectionRect = {
  x: sectionBodyX(BOT_UPGRADE_SECTION_RECTS.actions),
  y: BOT_UPGRADE_BACK_ROW_Y + BOT_UPGRADE_ROW_STEP,
  width: sectionBodyWidth(BOT_UPGRADE_SECTION_RECTS.actions),
  height: BOT_UPGRADE_ROW_STEP,
};

/** The Y of the reserved purchase-message line (never shifts the rows). */
export const BOT_UPGRADE_MESSAGE_ROW_Y = BOT_UPGRADE_MESSAGE_RECT.y;

/**
 * The Y of catalogue row `index` — derived from the `send` panel's body band
 * (single-sourced with the renderer and the layout tests).
 */
export function botUpgradeRowY(index: number): number {
  return sectionBodyY(BOT_UPGRADE_SECTION_RECTS.send)
    + index * BOT_UPGRADE_ROW_STEP;
}

/**
 * The largest scroll offset (in rows) the `send` window allows for `model`'s
 * catalogue (`0` when everything fits). Delegates to the shipped hangar rule
 * ({@link hangarWindowMax}), so the bot-upgrade screen and the hangar scroll
 * identically — one window rule, never a screen-local copy.
 */
export function botUpgradeWindowMax(
  model: Pick<BotUpgradeScreenModel, 'rows'>,
): number {
  return hangarWindowMax(model.rows.length, BOT_UPGRADE_VISIBLE_ROWS);
}

/**
 * The scroll offset that keeps catalogue row `index` inside the window — the
 * shipped {@link hangarWindowScrollForFocus} rule for this screen's window
 * size. The caller clamps the result against {@link botUpgradeWindowMax}.
 */
export function botUpgradeScrollForFocus(
  index: number,
  scroll: number,
): number {
  return hangarWindowScrollForFocus(index, scroll, BOT_UPGRADE_VISIBLE_ROWS);
}

/** Whether catalogue row `index` is inside the window at offset `scroll`. */
export function botUpgradeRowVisible(
  index: number,
  scroll: number,
): boolean {
  return hangarWindowRowVisible(index, scroll, BOT_UPGRADE_VISIBLE_ROWS);
}

/**
 * The Y of the `▲ MORE` pointer affordance: the `send` panel's heading line
 * (outside the row window, so it never collides with a catalogue row).
 */
export const BOT_UPGRADE_SCROLL_UP_Y =
  BOT_UPGRADE_SECTION_RECTS.send.y + SECTION_PADDING - 2;

/**
 * The Y of the `▼ MORE` pointer affordance: the slot directly beneath the
 * window, still inside the `send` panel and above the `ACTIONS` block.
 */
export const BOT_UPGRADE_SCROLL_DOWN_Y = botUpgradeRowY(
  BOT_UPGRADE_VISIBLE_ROWS,
);

/**
 * The `SHIP LOADOUT` lines that fit the right-hand panel body without leaving
 * it (derived from the shared rect table, never a hand-picked number).
 */
export const BOT_UPGRADE_SHIP_VISIBLE_LINES = Math.max(
  1,
  Math.floor(
    sectionBodyHeight(BOT_UPGRADE_SECTION_RECTS.ship) / BOT_UPGRADE_ROW_STEP,
  ),
);

/** The Y of ship-loadout line `index` — derived from the `ship` panel body. */
export function botUpgradeShipLineY(index: number): number {
  return sectionBodyY(BOT_UPGRADE_SECTION_RECTS.ship)
    + index * BOT_UPGRADE_ROW_STEP;
}

/**
 * Renders the bot-upgrade screen model and wires its actionable rows to the
 * shared `FocusManager`.
 *
 * Every panel is drawn with the shared {@link drawSectionPanel} helper (the
 * fixed `ACTIONS` block uses the hangar's right-aligned heading on its frame),
 * and the catalogue rows are drawn through a fixed-height scroll window inside
 * the `send` panel's body band (AH-0MXGI0QGL0079Y47): the rows that fit
 * {@link BOT_UPGRADE_VISIBLE_ROWS} render, the keyboard scrolls the window to
 * follow focus and the `▲ MORE` / `▼ MORE` markers scroll the same offset, so
 * no row can ever fall behind the `actions` panel. The `OPTION DETAIL` panel
 * follows the focused (or hovered) row through the pure
 * {@link buildBotUpgradeDetail} builder and shows its documented summary when
 * nothing is focused (AH-0MXGI0R120045NLG). The masthead and the right-hand
 * read-only `SHIP LOADOUT` panel mirror the hangar screen's geometry
 * (AH-0MXNPC4MD004OS5S).
 *
 * @param scene — the scene that owns the rendered objects.
 * @param model — the model to render.
 * @param handlers — the actions the rows invoke (omitted → a read-only render).
 * @returns the view handle.
 */
export function renderBotUpgradeScreen(
  scene: Phaser.Scene,
  model: BotUpgradeScreenModel,
  handlers?: Partial<BotUpgradeScreenHandlers>,
): BotUpgradeScreenView {
  const objects: Phaser.GameObjects.GameObject[] = [];
  const rows: BotUpgradeScreenRow[] = [];
  const shipLineViews: BotUpgradeShipLineView[] = [];
  const focusable: Array<{ key: string; action: () => void }> = [];
  const focusManager = new FocusManager();
  const sections = buildBotUpgradeSections(model);

  const add = (
    x: number,
    y: number,
    text: string,
    color: string,
  ): Phaser.GameObjects.Text => {
    const object = scene.add.text(x, y, text, {
      fontFamily: 'monospace',
      fontSize: SECTION_BODY_SIZE,
      color,
    });
    objects.push(object);
    return object;
  };

  // ── Masthead (the hangar's own coordinates, above the panels) ───────
  const title = scene.add
    .text(GAME_WIDTH / 2, BOT_UPGRADE_MASTHEAD_TITLE_Y, model.title, {
      fontFamily: 'monospace',
      fontSize: BOT_UPGRADE_MASTHEAD_TITLE_SIZE,
      color: SECTION_HEADING_COLOR,
    })
    .setOrigin(0.5, 0);
  const salvage = scene.add.text(
    BOT_UPGRADE_MASTHEAD_X,
    BOT_UPGRADE_MASTHEAD_SALVAGE_Y,
    model.salvageLine,
    {
      fontFamily: 'monospace',
      fontSize: BOT_UPGRADE_MASTHEAD_LINE_SIZE,
      color: TEXT_COLOR,
    },
  );
  const contextLine = scene.add.text(
    BOT_UPGRADE_MASTHEAD_X,
    BOT_UPGRADE_MASTHEAD_CONTEXT_Y,
    model.hexLine,
    {
      fontFamily: 'monospace',
      fontSize: BOT_UPGRADE_MASTHEAD_LINE_SIZE,
      color: TEXT_COLOR,
    },
  );
  objects.push(title, salvage, contextLine);

  // ── Framed panels (the shared design language, one rect table) ──────
  for (const section of sections) {
    if (section.key === 'actions') {
      // Like the hangar's fixed actions block: framed but headed in its
      // top-right corner, because its labelled rows occupy the body.
      drawSectionFrame(scene, objects, section.rect);
      const heading = scene.add
        .text(
          section.rect.x + section.rect.width - 8,
          section.rect.y + 6,
          section.heading,
          {
            fontFamily: 'monospace',
            fontSize: SECTION_HEADING_SIZE,
            color: SECTION_HEADING_COLOR,
          },
        )
        .setOrigin(1, 0);
      objects.push(heading);
      continue;
    }
    drawSectionPanel(scene, objects, section.rect, section.heading);
  }

  const intelRect = BOT_UPGRADE_SECTION_RECTS['hex-intel'];
  const sendRect = BOT_UPGRADE_SECTION_RECTS.send;
  const shipRect = BOT_UPGRADE_SECTION_RECTS.ship;
  const actionsRect = BOT_UPGRADE_SECTION_RECTS.actions;

  // ── Hex intel (inside its panel; bot identity and defence rating) ──
  const intelLines: readonly string[] = [model.botLine, model.ratingLine];
  intelLines.forEach((text, index) => {
    add(
      sectionBodyX(intelRect),
      sectionBodyY(intelRect) + index * BOT_UPGRADE_ROW_STEP,
      text,
      TEXT_COLOR,
    );
  });

  // ── Ship loadout (right column, read-only, the hangar's ship panel) ─
  // Every line is model data (`buildBotUpgradeShipLines`); none is made
  // interactive or registered with the `FocusManager`, so no new technology
  // can be bought and nothing can be equipped from this panel.
  model.shipLines
    .slice(0, BOT_UPGRADE_SHIP_VISIBLE_LINES)
    .forEach((line, index) => {
      const text = add(
        sectionBodyX(shipRect),
        botUpgradeShipLineY(index),
        line.label,
        line.kind === 'heading' ? SECTION_HEADING_COLOR : TEXT_COLOR,
      );
      shipLineViews.push({ key: line.key, label: line.label, kind: line.kind, text });
    });

  // ── Option detail (the focused row, or the documented summary) ──────
  // The panel's content is model data (`buildBotUpgradeDetail`), so the
  // game and any parity surface describe a row identically and nothing
  // rule-bearing is computed here. The body is bounded: the lines are
  // wrapped to the panel's column count and capped at its line budget.
  const detailRect = BOT_UPGRADE_SECTION_RECTS.detail;
  const detailObjects: Phaser.GameObjects.Text[] = [];
  let currentDetailKey: string | null = null;
  let resolveFocusedKey: () => string | null = () => null;

  const clearDetail = (): void => {
    for (const object of detailObjects) object.destroy();
    detailObjects.length = 0;
  };

  const showDetailForKey = (key: string | null): void => {
    currentDetailKey = key;
    const detail = buildBotUpgradeDetail(model, key);
    clearDetail();
    detailObjects.push(
      scene.add.text(
        sectionBodyX(detailRect),
        sectionBodyY(detailRect),
        wrapDetailLines(
          [detail.heading, ...detail.lines],
          BOT_UPGRADE_DETAIL_COLUMNS,
          BOT_UPGRADE_DETAIL_MAX_LINES,
        ).join('\n'),
        {
          fontFamily: 'monospace',
          fontSize: SECTION_BODY_SIZE,
          color: TEXT_COLOR,
        },
      ),
    );
  };

  // ── Catalogue rows (inside the `send` panel body) ──────────────────
  const addRow = (
    x: number,
    y: number,
    key: string,
    label: string,
    actionable: boolean,
    action: (() => void) | undefined,
  ): void => {
    const interactive = actionable && action !== undefined;
    const text = scene.add.text(x, y, label, {
      fontFamily: 'monospace',
      fontSize: BOT_UPGRADE_ROW_FONT_SIZE,
      color: interactive ? ROW_COLOR : DISABLED_COLOR,
    });
    objects.push(text);
    rows.push({ key, label, actionable: interactive, text });
    // The detail panel follows the hovered row and reverts to the focused row
    // when the pointer leaves — attached to every rendered row (including a
    // read-only render's) so the deterministic `.emit` seam works without
    // making a non-actionable row focusable.
    text.on('pointerover', () => showDetailForKey(key));
    text.on('pointerout', () => showDetailForKey(resolveFocusedKey()));
    if (!interactive || !action) return;
    text.setInteractive({ useHandCursor: true });
    text.on('pointerover', () => text.setStyle({ color: '#ffffff' }));
    text.on('pointerout', () => text.setStyle({ color: ROW_COLOR }));
    text.on('pointerdown', action);
    focusManager.register(text, action);
    focusable.push({ key, action });
  };

  // ── Pointer scroll affordances (the same window the keyboard drives) ─
  // The markers are not model rows, so they are never registered with the
  // `FocusManager` and the shipped keyboard focus order is unchanged.
  const scrollUp = scene.add
    .text(
      sendRect.x + sendRect.width - SECTION_PADDING,
      BOT_UPGRADE_SCROLL_UP_Y,
      '',
      {
        fontFamily: 'monospace',
        fontSize: SECTION_HEADING_SIZE,
        color: SECTION_HEADING_COLOR,
      },
    )
    .setOrigin(1, 0)
    .setInteractive({ useHandCursor: true });
  const scrollDown = scene.add
    .text(
      sendRect.x + sendRect.width - SECTION_PADDING,
      BOT_UPGRADE_SCROLL_DOWN_Y,
      '',
      {
        fontFamily: 'monospace',
        fontSize: SECTION_HEADING_SIZE,
        color: SECTION_HEADING_COLOR,
      },
    )
    .setOrigin(1, 0)
    .setInteractive({ useHandCursor: true });
  objects.push(scrollUp, scrollDown);

  const catalogueIndexFor = (key: string): number =>
    model.rows.findIndex((row) => row.key === key);
  const maxScroll = (): number => botUpgradeWindowMax(model);
  const clampScroll = (value: number): number =>
    Math.min(Math.max(0, value), maxScroll());
  let scrollOffset = 0;
  /**
   * Draws the current window: the visible rows take the window's slots (the
   * window's first slot is the `send` body's first line), the rest are hidden,
   * and the `▲`/`▼` markers report whether the window has more in that
   * direction. The `◀ HEX MAP` row lives in `actions` and is never touched.
   */
  const applyScroll = (): void => {
    scrollOffset = clampScroll(scrollOffset);
    for (const row of rows) {
      const index = catalogueIndexFor(row.key);
      if (index < 0) continue;
      const visible = botUpgradeRowVisible(index, scrollOffset);
      row.text.setVisible(visible);
      row.text.y = botUpgradeRowY(index - scrollOffset);
    }
    const moreAbove = scrollOffset > 0;
    const moreBelow = scrollOffset < maxScroll();
    scrollUp.setText(moreAbove ? '▲ MORE' : '').setVisible(moreAbove);
    scrollDown.setText(moreBelow ? '▼ MORE' : '').setVisible(moreBelow);
  };
  const scrollRows = (delta: number): number => {
    scrollOffset = clampScroll(scrollOffset + delta);
    applyScroll();
    return scrollOffset;
  };

  model.rows.forEach((row, index) => {
    const action =
      row.actionable && handlers?.onPurchase
        ? () => handlers.onPurchase!(row.entryId)
        : undefined;
    addRow(
      sectionBodyX(sendRect),
      botUpgradeRowY(index),
      row.key,
      botUpgradeRowLabel(row),
      row.actionable,
      action,
    );
  });

  // ── Actions (the back row, the hint and the reserved message line) ──
  const backAction = handlers?.onBack
    ? () => handlers.onBack!()
    : undefined;
  addRow(
    sectionBodyX(actionsRect),
    BOT_UPGRADE_BACK_ROW_Y,
    BOT_UPGRADE_BACK_KEY,
    model.backRow.label,
    model.backRow.actionable,
    backAction,
  );

  add(
    actionsRect.x + actionsRect.width - 8,
    BOT_UPGRADE_BACK_ROW_Y,
    BOT_UPGRADE_SCREEN_HINT,
    SECTION_HEADING_COLOR,
  ).setOrigin(1, 0);

  // The reserved message line is drawn **unconditionally** at its stable rect:
  // an empty message leaves the identical geometry as a present one, and a
  // purchase confirmation or refusal never moves a row (AH-0MXGI0RM5003HUKD).
  const messageText = add(
    BOT_UPGRADE_MESSAGE_RECT.x,
    BOT_UPGRADE_MESSAGE_RECT.y,
    model.message ?? '',
    SECTION_HEADING_COLOR,
  );

  scrollUp.on('pointerdown', () => {
    scrollRows(-BOT_UPGRADE_VISIBLE_ROWS);
  });
  scrollDown.on('pointerdown', () => {
    scrollRows(BOT_UPGRADE_VISIBLE_ROWS);
  });

  const focusedKey = (): string | null =>
    focusable[focusManager.getFocusedIndex()]?.key ?? null;
  /**
   * Keeps the focused catalogue row inside the window — the keyboard half of
   * the one scroll offset. The `◀ HEX MAP` row lives in `actions`, so focusing
   * it never scrolls the catalogue window.
   */
  const ensureRowInWindow = (key: string | null): void => {
    if (key === null) return;
    const index = catalogueIndexFor(key);
    if (index < 0) return;
    scrollOffset = clampScroll(
      botUpgradeScrollForFocus(index, scrollOffset),
    );
    applyScroll();
  };
  const focusRow = (key: string): boolean => {
    const index = focusable.findIndex((row) => row.key === key);
    if (index < 0) return false;
    focusManager.setFocusedIndex(index);
    return true;
  };
  // Let a hover-out revert to the focused row's detail (or the fallback).
  resolveFocusedKey = focusedKey;
  focusManager.setFocusChangeListener(() => {
    const key = focusedKey();
    ensureRowInWindow(key);
    // A focus move (keyboard or pointer) repaints the detail panel to that
    // row and replaces the previous row's detail.
    showDetailForKey(key);
  });
  focusManager.attachKeyboard(scene);
  focusManager.setFocusedIndex(0);
  // Seed the window (and the pointer markers) even when nothing is focusable.
  applyScroll();
  // Seed the detail panel with the initially focused row (the documented
  // summary stays when nothing is focusable).
  showDetailForKey(focusedKey());

  return {
    model,
    rows,
    shipLines: shipLineViews,
    sections,
    messageText,
    getMessage: () => model.message,
    scrollControls: { up: scrollUp, down: scrollDown },
    getFocusedKey: focusedKey,
    getDetail: () => buildBotUpgradeDetail(model, currentDetailKey),
    focusRow,
    activateFocused(): void {
      focusManager.activateFocused();
    },
    getScrollRows: () => scrollOffset,
    scrollRows,
    isRowVisible(key: string): boolean {
      const index = catalogueIndexFor(key);
      return index >= 0 && botUpgradeRowVisible(index, scrollOffset);
    },
    destroy(): void {
      focusManager.shutdown();
      clearDetail();
      for (const object of objects) object.destroy();
      objects.length = 0;
    },
  };
}
