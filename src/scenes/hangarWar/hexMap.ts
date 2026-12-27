/**
 * Hex-map renderer — the one map screen used by the game's `HexMapScene` and
 * by `GymHexWar` (AH-0MVUXCAG90086LH2, part of **Build Candidate D — Hangar
 * War**).
 *
 * The map's content is the pure read model built by
 * `src/core/hangarWar/hexIntel.ts`: the hangar at the centre, the ring around
 * it, and every hex's known-ahead intel (held/unheld, aggression, boss,
 * strengths, weaknesses, granted weapon/upgrade and any pending attack). This
 * module only *draws* that model and wires its actionable hexes to the shared
 * `FocusManager`; it contains no rule, no resolver call and no state.
 *
 * **One screen code path.** The shipped `HexMapScene` renders this with
 * handlers (focus/click a hex to deploy, the hangar row to open the hangar)
 * and `GymHexWar` renders the **same** model and renderer with no handlers, so
 * the gym shows exactly what the game shows and can never drift from it
 * (AGENTS.md gym↔game parity, `docs/GYM_PARITY.md`).
 *
 * ## Sections (AH-0MWL4QCVD007WOAM)
 *
 * The screen is laid out as **four content sections plus a controls footer**,
 * each drawn as a bordered, headed panel with a bounded rect, so every group of
 * information is distinguishable at a glance and by framing rather than by
 * colour (`docs/GYM_PARITY.md`, GDD §8.2):
 *
 * - `war-status` — ring progress, frontier strength and the hangar's hull and
 *   banked resources (`WAR STATUS`).
 * - `last-sortie` — the transient "what just happened" news: the run result,
 *   the banked win bonus and the hangar-assault outcome. Present only when the
 *   landing carries one of them, so there is never an empty headed box.
 * - `map` — the model's own title, the ring tiles, the attack arrows and the
 *   hangar marker.
 * - `highlight-hex` — the highlighted hex's full intel **and** its attack row,
 *   so one hex is one story (`HIGHLIGHT HEX`). The highlighted hex is the one
 *   under the pointer while hovering a tile, else the focused/default hex
 *   (hover is a read-only preview: it moves no focus and redirects no
 *   activation, AH-0MXB2UT43003DP7D).
 * - `controls` — the `READ THE MAP` legend, the keyboard hint line and the
 *   `◀ HANGAR` row (`CONTROLS`).
 *
 * The rects live in one table ({@link HEX_MAP_SECTION_RECTS}), the headings in
 * shared constants (`src/core/hangarWar/hexIntel.ts`), and the view publishes
 * the same list as {@link HexMapView.sections} — so the game and the parity gym
 * describe identical regions and cannot drift.
 *
 * ## Reveal, CVD-safe ownership and owned-hex selection
 * (renderer item AH-0MWEWYUAS002P7P9, parent AH-0MWDBI33V003QQ3U)
 *
 * - **Reveal filter.** Only the model's `displayed` hexes are drawn; a hidden
 *   hex gets no tile, no click zone and no focusable row. The rule lives in the
 *   pure model (`isHexDisplayed`), never here.
 * - **CVD-safe tile text.** A tile's text is blue when the hex is held and
 *   orange when it is unheld (the colour-vision-deficiency-safe pair), and the
 *   label also carries a non-colour ownership marker (filled = held, hollow =
 *   unheld) so ownership is readable without colour. Focusing a tile highlights
 *   it with a stroke, never a colour swap, so the encoding survives focus.
 * - **Selectable vs deployable.** Every displayed hex is focusable, so a held
 *   hex can be inspected in the detail panel; activating a held hex performs no
 *   deployment. Only an unheld displayed hex deploys.
 *
 * ## Spatial arrow navigation (navigation item AH-0MWEWYVD7008PPQT)
 *
 * The renderer opts the shared `FocusManager` into its **grid** navigation mode
 * (shipped by AH-0MV1BKZ0J00946EX) with the columns the pure model already
 * publishes (`model.gridColumns`): ArrowLeft/ArrowRight move across columns
 * (wrapping, clamping into shorter columns) and ArrowUp/ArrowDown move within
 * the current column (wrapping). The model folds the `◀ HANGAR` row in as every
 * column's bottom row, so arrows reach it from anywhere on the map. Tab and
 * Shift+Tab keep their linear reading-order cycling — this module supplies no
 * navigation rule of its own, only the row-key → control-index mapping.
 *
 * Layout is a pointy-top axial grid: ring 2's twelve hexes fit around the
 * hangar without overlapping, inside the `map` section's rect. Each tile leads
 * with its aggression badge (`AGG n`) and ownership marker at the readable tile
 * size, with the axial coordinates `(q,r)` on a separate line below them, drawn
 * smaller (producer review AH-0MWDBI33V003QQ3U, 2026-11-15) — guidance, not
 * clutter; the highlighted hex's full known-ahead intel renders in the
 * `highlight-hex` section — so nothing has to be squinted at to be read
 * (AH-0MW3VG6WJ004HRI9).
 *
 * ## Fitted tile labels (AH-0MY1JEXUE00392DT)
 *
 * Every tile label is laid out by the pure {@link fitHexTileLabel} helper:
 * at most {@link TILE_LABEL_MAX_LINES} lines (head + coordinates + two tag
 * lines, the trailing tags replaced by an ellipsis marker), every line width
 * fitted to the drawn hexagon's usable width (shrunk to a floor then
 * ellipsized, estimated from the shared monospace advance constant rather than
 * browser metrics), and the whole block vertically centred on the tile centre
 * with a ≥ 1 px gap between disjoint line bands. The full label text stays on
 * the row record and the focused hex's `highlight-hex` detail panel, so a
 * capped tag is still readable there. Because the layout lives in the shared
 * `renderHexTile`, the game and `GymHexWar` fit identically.
 *
 * ## The ~1px hex gap (AH-0MWPO52IE008DDO2)
 *
 * Every drawn hexagon is inset by a shared constant ({@link HEX_INSET} via
 * {@link drawnHexSize}) so neighbouring hexes no longer paint the same outline
 * twice: without the inset the later-drawn tile's fill and 2px border cover its
 * neighbour's on the shared edge, so a held (green) hex's border disappears
 * under an unheld (red) hex's. With the inset the two borders keep a ~1px strip
 * of background between them (`{@link HEX_GAP}`), so both colours stay visible
 * at the held/unheld frontier where the two border colours meet. The inset
 * lives in the one shared `drawHexagon`, so `HexMapScene` and `GymHexWar`
 * render the gap identically (AGENTS.md gym↔game parity).
 *
 * ## Rolled-in defence report (`AH-0MWDC3L9I008INDP`)
 *
 * When the map carries a between-sortie tick record, this renderer also draws
 * the report the record describes:
 *
 * - **Two kinds of attack arrows** — resolved (red, `PAST`) arrows, one per
 *   `model.arrows` entry, from the attacker-origin hex to the attacked hex;
 *   and incoming (green, `INCOMING`) arrows, one per `model.incomingArrows`
 *   entry, from a queued attack's unheld origin to the held hex it targets.
 *   The frontier tick telegraphs its opened waves into `pendingAttacks`
 *   (`runFrontierTick`), so the green arrows show the attack queued against a
 *   held hex before the player commits a deployment (AH-0MXCHSUB60010V8J).
 *   Both are positioned with the map's own {@link axialToPixel} layout (the
 *   record/descriptor supplies the origin's axial coordinates; the target's
 *   come from its rendered tile, so the renderer never invents geometry for a
 *   hex the map does not show). Each kind also draws its inline
 *   `PAST`/`INCOMING` glyph at the shaft's mid-point, so the two kinds differ
 *   by more than colour (AC3), and each arrow's thin hover-only hit area
 *   opens a tooltip with that attack's own numbers (`from`/`preview` figures
 *   copied verbatim), clamped inside the frame at the map's edges (AC4/AC5).
 * - **Attack row of the `highlight-hex` section** — the report model's own row
 *   for the focused hex whenever it is **either** arrow endpoint (the attacked
 *   hex *or* its attacker-origin hex), and hidden otherwise. It sits under that
 *   hex's intel in the same panel (one hex, one story) and copies the row's
 *   text verbatim, so the map can never publish a second, drifting set of
 *   numbers (AGENTS.md gym↔game parity).
 * - **Resolved-attack result lines in `last-sortie`** (`AH-0MXNVH216005CG5W`) —
 *   one line per resolved attack in the record's order (`<hex> HELD|FELL ←
 *   <origin> force N margin ±M`), copied verbatim from the report row's own
 *   `resultLine` (`model.attackResultLines`). The block is bounded to the
 *   panel's 9px three-line budget: whole lines draw while they fit and the
 *   rest collapse into a `+N MORE ATTACKS` summary, so a late-ring wave can
 *   never spill out of the panel.
 *
 * All of it is driven by the shipped model (`arrows` / `incomingArrows` /
 * `attackDetails` / `attackResultLines`), never by a scene-local rule. The
 * resolved arrows and result lines disappear when the transient record does;
 * the green incoming arrows follow the persisted `pendingAttacks` queue and
 * disappear as it empties (AH-0MXCHSUB60010V8J).
 *
 * ## The hangar assault announcement (`AH-0MWEZZA4E0081NJ5`)
 *
 * When the model carries a resolved ring-end hangar assault (`model.assault`),
 * the renderer draws its block inside `last-sortie`, beside the run result and
 * the banked win bonus: the outcome headline (`RING WON …` / `HANGAR FALLS …`), the arithmetic
 * that produced it and the consequence (the next ring opens / the full campaign
 * reset). The text is the report model's own `assaultLine`, copied verbatim,
 * so the map can never publish a second, drifting set of assault numbers — and
 * because it is a read-only banner over the same map, the attract traversal
 * keeps its one total next action (deploy, or the hangar once secured) and
 * cannot stall on it.
 *
 * @module src/scenes/hangarWar/hexMap
 */

import Phaser from 'phaser';

import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import {
  CONTROLS_HEADING,
  HEX_MAP_HANGAR_ROW_KEY,
  LAST_SORTIE_HEADING,
  HIGHLIGHT_HEX_HEADING,
  WAR_STATUS_HEADING,
  type HexIntel,
  type HexMapAttackArrow,
  type HexMapIncomingArrow,
  type HexMapModel,
} from '../../core/hangarWar/hexIntel';
import type { DefenceReportRow } from '../../core/hangarWar/defenceReport';
import { FocusManager } from '../../utils/focusManager';
import {
  drawSectionPanel,
  MONOSPACE_ADVANCE_EM,
  sectionBodyWidth,
  sectionBodyX,
  sectionBodyY,
  sectionBudgetHeight,
  SECTION_BODY_SIZE,
  SECTION_LINE_HEIGHT_EM,
  SECTION_FILL,
  SECTION_HEADING_HEIGHT,
  SECTION_HEADING_SIZE,
  SECTION_LINE,
  SECTION_PADDING,
  wrappedLineCount,
  type SectionLineBudget,
  type SectionRect,
} from './sectionPanel';

// Re-exported so the map's existing importers and tests keep addressing the
// shared panel helpers through `hexMap` (the extraction is a pure move).
export {
  sectionBodyHeight,
  sectionBodyWidth,
  sectionBodyX,
  sectionBodyY,
  sectionBudgetHeight,
  wrappedLineCount,
} from './sectionPanel';

/**
 * Bottom hint line (the shared keyboard controls): keys move spatially,
 * Tab/Shift+Tab cycle linearly, and Enter/Space activates (deploy on an unheld
 * hex, inspect on a held one). Deliberately says "keys" rather than "arrows"
 * so it cannot be read as the drawn attack arrows (AH-0MXCHSUB60010V8J).
 */
export const HEX_MAP_HINT =
  'keys move spatially · tab cycles linearly · enter/space deploys or inspects · ESC menu';

/** Tile edge length in pixels (ring 2 fits around the centre at this size). */
export const HEX_SIZE = 50;

/**
 * Target visible gap (px) between two adjacent hexes' borders
 * (AH-0MWPO52IE008DDO2).
 *
 * Adjacent axial cells share an exact edge, so a 2px border drawn on the
 * shared outline coincides with its neighbour's and the later-painted tile's
 * fill + border erase the earlier one's (at the held/unheld frontier the red
 * border wins and the green one disappears). Insetting every drawn hexagon by
 * {@link HEX_INSET} pulls the two outlines apart, leaving this many pixels of
 * background between the two borders.
 */
export const HEX_GAP = 1;

/** Width (px) of the single border every hexagon strokes. */
export const HEX_BORDER_WIDTH = 2;

/**
 * Uniform circumradius inset applied to every drawn hexagon (tile or hangar
 * marker, AH-0MWPO52IE008DDO2), derived from {@link HEX_GAP}.
 *
 * A pointy-top hexagon's faces sit `size·√3/2` from its centre, so drawing it
 * at `size − HEX_INSET` pulls each face in by `HEX_INSET·√3/2`. Two
 * neighbouring centres are `√3·size` apart; their outlines then leave
 * `√3·HEX_INSET` of gap, and each 2px border (centred on its own outline)
 * reaches `HEX_BORDER_WIDTH/2` back toward the other — leaving
 * `√3·HEX_INSET − HEX_BORDER_WIDTH = HEX_GAP` of visible gap.
 */
export const HEX_INSET = (HEX_GAP + HEX_BORDER_WIDTH) / Math.sqrt(3);

/** The edge length a hexagon of `size` is drawn at (inset by {@link HEX_INSET}). */
export function drawnHexSize(size: number): number {
  return size - HEX_INSET;
}

/** Axial origin of the hangar (the middle of the map). */
const CENTRE_X = GAME_WIDTH / 2;
const CENTRE_Y = 258;

/** Hangar marker edge length (smaller than a hex tile). */
export const HANGAR_SIZE = 34;

/** Background/line colours for a held and an unheld tile. */
const HELD_FILL = 0x0a2a14;
const HELD_LINE = 0x00ff88;
const UNHELD_FILL = 0x2a0a0a;
const UNHELD_LINE = 0xff6666;
const HANGAR_FILL = 0x0a1a2a;
const HANGAR_LINE = 0x00ffff;

/** Text colours. */
const TEXT_COLOR = '#a8e8ff';
const HEADING_COLOR = '#00ffff';
const MUTED_COLOR = '#557788';
/** Outcome colours for the hangar-assault banner (ring won / hangar fell). */
const WON_COLOR = '#00ff88';
const FALLS_COLOR = '#ff6666';

/**
 * CVD-safe tile text colours (producer Q2 = b): blue for a held hex, orange
 * for an unheld one. Paired with the non-colour ownership marker in
 * `tileLabel`, ownership stays readable without relying on colour.
 */
const HELD_TEXT_COLOR = '#4da6ff';
const UNHELD_TEXT_COLOR = '#ffa64d';

/**
 * Tile text colour of the special mission the rotation offers this sortie
 * (`AH-0MWF0CWB7002MG2F`).
 *
 * Gold is decoration only: the `★ SPECIAL` tag the intel model puts in
 * `tileLabel` is the non-colour signal, so the offer stays legible for a
 * colour-blind player — the same rule the ownership marker follows.
 */
const SPECIAL_OFFER_TEXT_COLOR = '#ffe066';

/** Focus highlight on a tile: a white stroke, never an ownership-colour swap. */
const TILE_FOCUS_STROKE = '#ffffff';

/**
 * Colour of the held-hex `UPGRADE DEFENCES` action (parent
 * AH-0MWH48IEG00929GQ): the actionable green, kept distinct from the intel
 * body's blue and the attack row's own colours.
 */
const UPGRADE_ACTION_COLOR = '#00ff88';
const TILE_FOCUS_STROKE_WIDTH = 2;

/**
 * On-tile font size (px) of the first label line: the aggression badge must be
 * readable at 960×540.
 */
export const TILE_HEAD_FONT_PX = 14;

/**
 * Smaller on-tile font size (px) for the axial-coordinates and tag lines below
 * the aggression badge (producer review AH-0MWDBI33V003QQ3U, 2026-11-15):
 * coordinates are glanceable secondary information, never header text.
 */
export const TILE_BODY_FONT_PX = 10;

/**
 * Floor (px) a fitted tile label line shrinks to before it ellipsizes
 * (AH-0MY1JEXUE00392DT).
 */
export const TILE_LABEL_MIN_FONT_PX = 8;

/**
 * Most lines one tile label draws: the head, the coordinates and up to two
 * tag lines (AH-0MY1JEXUE00392DT). Extra tag lines are replaced by an ellipsis
 * marker on the last kept line, and the full label stays in the detail panel.
 */
export const TILE_LABEL_MAX_LINES = 4;

/** Padding (px) kept inside the drawn hexagon's width/height for its label. */
export const TILE_LABEL_PADDING_PX = 6;

/** Minimum vertical separation (px) between two consecutive label line bands. */
export const TILE_LABEL_LINE_GAP = 1;

/**
 * Width (px) a tile label line may occupy inside the drawn pointy-top hexagon:
 * its flat-to-flat width less the padding margin. The margin keeps the estimate
 * conservative against per-font advance variance and the tapering hexagon
 * faces above and below the centre line.
 */
export const HEX_TILE_USABLE_WIDTH =
  Math.sqrt(3) * drawnHexSize(HEX_SIZE) - TILE_LABEL_PADDING_PX * 2;

/**
 * Height (px) the whole tile label block may occupy inside the drawn
 * pointy-top hexagon (its point-to-point height less the padding margin).
 */
export const HEX_TILE_USABLE_HEIGHT =
  2 * drawnHexSize(HEX_SIZE) - TILE_LABEL_PADDING_PX * 2;

/** One fitted tile label line, positioned relative to its tile's centre. */
export interface HexTileLabelLine {
  /** The rendered text (possibly shrunk and/or ellipsized to fit). */
  readonly text: string;
  /** The line's font size in px. */
  readonly fontSizePx: number;
  /** Vertical offset of the line band's centre from the tile centre. */
  readonly y: number;
}

/** The fitted layout of one tile's label. */
export interface HexTileLabelLayout {
  /** The rendered lines, top to bottom. */
  readonly lines: readonly HexTileLabelLine[];
  /** Raw label lines dropped by the line cap or the height budget. */
  readonly droppedLineCount: number;
}

/** Optional overrides for {@link fitHexTileLabel} (tests/layout tuning). */
export interface FitHexTileLabelOptions {
  /** Usable width in px (defaults to {@link HEX_TILE_USABLE_WIDTH}). */
  readonly usableWidthPx?: number;
  /** Usable height in px (defaults to {@link HEX_TILE_USABLE_HEIGHT}). */
  readonly usableHeightPx?: number;
  /** Maximum rendered lines (defaults to {@link TILE_LABEL_MAX_LINES}). */
  readonly maxLines?: number;
  /** Font shrink floor in px (defaults to {@link TILE_LABEL_MIN_FONT_PX}). */
  readonly minFontPx?: number;
  /** Head line base size in px (defaults to {@link TILE_HEAD_FONT_PX}). */
  readonly headFontPx?: number;
  /** Body line base size in px (defaults to {@link TILE_BODY_FONT_PX}). */
  readonly bodyFontPx?: number;
}

/**
 * Estimated rendered width (px) of `text` at `fontSizePx` in the map's
 * monospace face — the shared advance constant, never live canvas metrics, so
 * fitting is deterministic under the Phaser test stub.
 */
export function estimatedMonospaceWidth(
  text: string,
  fontSizePx: number,
): number {
  return [...text].length * fontSizePx * MONOSPACE_ADVANCE_EM;
}

/** Truncates `text` with an ellipsis so its estimated width fits `usableWidthPx`. */
function ellipsizeToWidth(
  text: string,
  fontSizePx: number,
  usableWidthPx: number,
): string {
  if (estimatedMonospaceWidth(text, fontSizePx) <= usableWidthPx) return text;
  const maxChars = Math.max(
    1,
    Math.floor(usableWidthPx / (fontSizePx * MONOSPACE_ADVANCE_EM)),
  );
  if (maxChars <= 1) return '…';
  const cut = [...text].slice(0, maxChars - 1);
  while (cut.length > 0 && cut[cut.length - 1] === ' ') cut.pop();
  return `${cut.join('')}…`;
}

/** Shrinks a line toward `minFontPx`, then ellipsizes, so it fits `usableWidthPx`. */
function fitLineToWidth(
  text: string,
  baseFontPx: number,
  minFontPx: number,
  usableWidthPx: number,
): { text: string; fontSizePx: number } {
  let fontSizePx = Math.max(minFontPx, baseFontPx);
  while (
    fontSizePx > minFontPx &&
    estimatedMonospaceWidth(text, fontSizePx) > usableWidthPx
  ) {
    fontSizePx -= 1;
  }
  return {
    text: ellipsizeToWidth(text, fontSizePx, usableWidthPx),
    fontSizePx,
  };
}

/** Height in px of one rendered label line band at `fontSizePx`. */
function lineBandHeight(fontSizePx: number): number {
  return fontSizePx * SECTION_LINE_HEIGHT_EM;
}

/**
 * Fits a tile's label lines into its hexagon (AH-0MY1JEXUE00392DT).
 *
 * Pure and deterministic: the label is split into lines, capped at
 * `maxLines` (head + coordinates + two tags; the trailing tag lines become an
 * ellipsis marker on the last kept line), each line is shrunk toward the font
 * floor and then ellipsized to fit the usable width (from the shared monospace
 * advance constant), trailing lines are dropped while the block would exceed
 * the usable height, and the block is **vertically centred** on the tile
 * centre with a ≥ {@link TILE_LABEL_LINE_GAP} px gap between disjoint line
 * bands.
 *
 * The tile row keeps the full label text and the `highlight-hex` detail panel
 * keeps showing it, so a capped tag stays readable in the focused hex's panel.
 *
 * @param tileLabel — the model's `tileLabel` (newline-separated lines).
 * @param options — layout overrides (defaults to the hexagon's usable box).
 * @returns the fitted lines, their font sizes and centre-relative `y` offsets.
 */
export function fitHexTileLabel(
  tileLabel: string,
  options: FitHexTileLabelOptions = {},
): HexTileLabelLayout {
  const usableWidthPx = options.usableWidthPx ?? HEX_TILE_USABLE_WIDTH;
  const usableHeightPx = options.usableHeightPx ?? HEX_TILE_USABLE_HEIGHT;
  const maxLines = Math.max(1, options.maxLines ?? TILE_LABEL_MAX_LINES);
  const minFontPx = options.minFontPx ?? TILE_LABEL_MIN_FONT_PX;
  const headFontPx = Math.max(
    minFontPx,
    options.headFontPx ?? TILE_HEAD_FONT_PX,
  );
  const bodyFontPx = Math.max(
    minFontPx,
    options.bodyFontPx ?? TILE_BODY_FONT_PX,
  );
  const baseFontFor = (index: number): number =>
    index === 0 ? headFontPx : bodyFontPx;

  const rawLines = tileLabel.split('\n').filter((line) => line.length > 0);
  const kept = rawLines.slice(0, maxLines);
  let droppedLineCount = rawLines.length - kept.length;
  if (kept.length === 0) return { lines: [], droppedLineCount };

  const blockHeight = (fonts: readonly number[]): number =>
    fonts.reduce((sum, fontSizePx) => sum + lineBandHeight(fontSizePx), 0) +
    Math.max(0, fonts.length - 1) * TILE_LABEL_LINE_GAP;

  while (
    kept.length > 1 &&
    blockHeight(kept.map((_, index) => baseFontFor(index))) > usableHeightPx
  ) {
    kept.pop();
    droppedLineCount += 1;
  }
  if (droppedLineCount > 0) {
    kept[kept.length - 1] = `${kept[kept.length - 1]} …`;
  }

  const sized = kept.map((text, index) =>
    fitLineToWidth(text, baseFontFor(index), minFontPx, usableWidthPx),
  );
  const totalHeight = blockHeight(sized.map((line) => line.fontSizePx));
  let top = -totalHeight / 2;
  const lines = sized.map((line, index): HexTileLabelLine => {
    const height = lineBandHeight(line.fontSizePx);
    const y = top + height / 2;
    top += height + (index < sized.length - 1 ? TILE_LABEL_LINE_GAP : 0);
    return { text: line.text, fontSizePx: line.fontSizePx, y };
  });

  return { lines, droppedLineCount };
}

/**
 * ## Sections (AH-0MWL4QCVD007WOAM)
 *
 * Every group of information on the screen lives in one **bordered, headed
 * panel** with a bounded rect, so the groupings are distinguishable by frame
 * and heading rather than by colour:
 *
 * | Key | Holds |
 * |---|---|
 * | `war-status` | ring progress, frontier strength, hangar hull + banked resources |
 * | `last-sortie` | run result, banked win bonus/income, deployment and assault outcomes |
 * | `map` | the title, ring tiles, attack arrows and hangar marker |
 * | `highlight-hex` | the highlighted (hovered or focused) hex's intel **and** its attack row |
 * | `controls` | the keyboard hint, the `READ THE MAP` legend and the hangar row |
 *
 * The rects are one table ({@link HEX_MAP_SECTION_RECTS}) so the layout cannot
 * drift between sections, and every section heading comes from a shared
 * constant in `hexIntel.ts` (the `map` section is headed by the model's own
 * title).
 */

/** The five sections the map screen is laid out in. */
export type HexMapSectionKey =
  | 'war-status'
  | 'last-sortie'
  | 'map'
  | 'highlight-hex'
  | 'controls';

/** A bounded screen region, in 960×540 frame coordinates. */
export type HexMapSectionRect = SectionRect;

/** One rendered section: its identity, heading and bounded rect. */
export interface HexMapSection {
  /** Section key (`war-status`, `last-sortie`, `map`, `highlight-hex`, `controls`). */
  readonly key: HexMapSectionKey;
  /** The section's heading (from a shared constant; the map uses the model title). */
  readonly heading: string;
  /** The bounded region the section draws inside. */
  readonly rect: HexMapSectionRect;
}

/** Width of the map's left column (`war-status`, `last-sortie`). */
const SECTION_COLUMN_WIDTH = 241;

/**
 * The `last-sortie` panel's worst-case content budget (AH-0MWNEQRSI008DIY8).
 *
 * A full win landing draws seven blocks in the panel's 225px body column: the
 * deployment's run result (`RUN: VICTORY · score N`, one visual line), the
 * banked win bonus (one), the banked held-hex income (up to two, its amount
 * can run wide — AH-0MWL8CDGN005878A), the deployment-outcome announcement
 * (up to three), the **resolved-attack results** block (up to three visual
 * lines, one per resolved attack — AH-0MXNVH216005CG5W), the `HANGAR ASSAULT`
 * sub-heading (one) and the assault body — headline, numbers and consequence
 * as three hard lines that wrap to at most seven visual lines. The panel is
 * sized **from this budget**, so a longer line or a shorter panel fails the
 * budget test instead of bleeding out of the frame.
 *
 * The deployment-outcome block is **one slot with up to two loss lines or one
 * win line**: the failed-attack `HEX WEAKENED` line (AH-0MX2J3W6Z001X5NG), its
 * sibling `HEX REINFORCED` line (the point the loss moved onto the strategic
 * enemy hex — AH-0MXCHFD8W008IS7A) and the defusal announcement (`DEFUSED:
 * struck first at <origin> — the attack on <hex> never launched` —
 * AH-0MWR34Q6R002JZPP). A **loss** draws the weakened and reinforced lines
 * together (both describe the same failed sortie); a **win** draws the defusal
 * line alone. They are mutually exclusive across the win/loss boundary by the
 * shipped rules: a defusal needs a **winning** deployment, while a
 * weakened/reinforced hex needs a **failed** one. The slot is budgeted to the
 * defusal's three visual lines (the longer wording), so the panel's height
 * covers every landing without growing for a line that can never share it.
 *
 * The resolved-attack block is **bounded** to three visual lines at 9px (the
 * renderer fits as many whole `(q, r) HELD ← (q, r) force N margin ±M` lines
 * as fit — each typically one visual line — and summarises the rest as
 * `+N MORE ATTACKS`), so a late-ring wave that resolves more attacks than fit
 * can never spill out of the panel.
 */
export const LAST_SORTIE_LINE_BUDGET: readonly SectionLineBudget[] = [
  { visualLines: 1, fontSizePx: 13, lineSpacing: 2, gap: 2 },
  { visualLines: 1, fontSizePx: 11, lineSpacing: 2, gap: 2 },
  { visualLines: 2, fontSizePx: 11, lineSpacing: 2, gap: 2 },
  { visualLines: 3, fontSizePx: 11, lineSpacing: 2, gap: 2 },
  { visualLines: 3, fontSizePx: 9, lineSpacing: 2, gap: 0 },
  { visualLines: 1, fontSizePx: 10, lineSpacing: 2, gap: 0 },
  { visualLines: 7, fontSizePx: 11, lineSpacing: 2, gap: 0 },
];

/** Body font size of the resolved-attack result lines (the budget's block 4). */
const ATTACK_RESULT_FONT_PX = 9;

/** Visual-line budget of the resolved-attack results block. */
const ATTACK_RESULT_LINE_BUDGET =
  LAST_SORTIE_LINE_BUDGET[4].visualLines;

/**
 * The `last-sortie` panel's height: its worst-case body budget plus the frame's
 * own padding and heading band, rounded up to whole pixels.
 */
export const LAST_SORTIE_HEIGHT = Math.ceil(
  SECTION_PADDING * 2 +
    SECTION_HEADING_HEIGHT +
    sectionBudgetHeight(LAST_SORTIE_LINE_BUDGET),
);

/**
 * The section layout at 960×540.
 *
 * The left column carries `war-status` and (when there is news)
 * `last-sortie`; the centre is the `map` (its rect bounds the ring-2 tiles at
 * `HEX_SIZE = 50` exactly); the right column is `highlight-hex`; the footer band
 * is `controls`. No two rects overlap and every rect lies inside the frame.
 * `last-sortie` is sized from its worst-case content budget
 * ({@link LAST_SORTIE_HEIGHT}) so the full win path cannot spill out of it.
 */
export const HEX_MAP_SECTION_RECTS: Readonly<
  Record<HexMapSectionKey, HexMapSectionRect>
> = {
  'war-status': { x: 8, y: 8, width: SECTION_COLUMN_WIDTH, height: 128 },
  'last-sortie': {
    x: 8,
    y: 138,
    width: SECTION_COLUMN_WIDTH,
    height: LAST_SORTIE_HEIGHT,
  },
  map: { x: 253, y: 8, width: 454, height: 452 },
  'highlight-hex': { x: 711, y: 8, width: 241, height: 452 },
  controls: { x: 8, y: 462, width: 944, height: 74 },
};


/**
 * Draws the `map` section: its frame and the model's own title, centred over
 * the ring. The tiles, arrows and hangar marker are drawn by their own
 * renderers inside this rect.
 */
function renderMapSection(
  scene: Phaser.Scene,
  objects: Phaser.GameObjects.GameObject[],
  model: HexMapModel,
): void {
  const rect = HEX_MAP_SECTION_RECTS.map;
  const frame = scene.add.graphics();
  frame.fillStyle(SECTION_FILL, 0.25);
  frame.lineStyle(1, SECTION_LINE, 0.9);
  frame.fillRoundedRect(rect.x, rect.y, rect.width, rect.height, 4);
  frame.strokeRoundedRect(rect.x, rect.y, rect.width, rect.height, 4);
  objects.push(frame);
  objects.push(
    scene.add
      .text(GAME_WIDTH / 2, rect.y + 10, model.title, {
        fontFamily: 'monospace',
        fontSize: '20px',
        color: HEADING_COLOR,
      })
      .setOrigin(0.5, 0),
  );
}

/**
 * Draws the `war-status` section: ring progress, frontier strength and the
 * hangar's hull/banked resources. Body lines word-wrap inside the panel so a
 * long frontier line never overdraws the ring.
 */
function renderWarStatusSection(
  scene: Phaser.Scene,
  objects: Phaser.GameObjects.GameObject[],
  model: HexMapModel,
): void {
  const rect = HEX_MAP_SECTION_RECTS['war-status'];
  drawSectionPanel(scene, objects, rect, WAR_STATUS_HEADING);
  const x = sectionBodyX(rect);
  const wrap = sectionBodyWidth(rect);
  let y = sectionBodyY(rect);
  const lines = [
    { text: model.ringLine, fontSize: '13px' },
    { text: model.frontierLine, fontSize: SECTION_BODY_SIZE },
    { text: model.hangarLine, fontSize: SECTION_BODY_SIZE },
  ];
  for (const line of lines) {
    const body = scene.add.text(x, y, line.text, {
      fontFamily: 'monospace',
      fontSize: line.fontSize,
      color: TEXT_COLOR,
      lineSpacing: 2,
      wordWrap: { width: wrap },
    });
    objects.push(body);
    y += body.height + 4;
  }
}

/**
 * The `highlight-hex` section: the highlighted hex's full intel **and** its
 * rolled-in attack row, in one bounded panel (one hex, one section).
 */
const HIGHLIGHT_HEX_RECT = HEX_MAP_SECTION_RECTS['highlight-hex'];
const HIGHLIGHT_HEX_BODY_X = sectionBodyX(HIGHLIGHT_HEX_RECT);
const HIGHLIGHT_HEX_BODY_Y = sectionBodyY(HIGHLIGHT_HEX_RECT);
const HIGHLIGHT_HEX_BODY_WIDTH = sectionBodyWidth(HIGHLIGHT_HEX_RECT);

/** Gap between the intel body and the attack row's sub-heading below it. */
const HIGHLIGHT_HEX_ATTACK_GAP = 10;

/**
 * Sub-heading of the highlighted hex's attack row (the rolled-in defence
 * report). Hidden with the row itself when the hex is in no attack.
 */
const ATTACK_PANEL_HEADING = 'ATTACK — HIGHLIGHTED HEX';

/**
 * The held-hex `UPGRADE DEFENCES` action (parent AH-0MWH48IEG00929GQ).
 *
 * Surfaced in the `highlight-hex` section when the highlighted hex is **held**
 * and has a defender (and the render was given an `onUpgradeDefences`
 * handler).
 * Activating it opens the bot-upgrade screen for that defender; an unheld hex
 * (or the read-only gym render, which passes no handlers) never shows it.
 */
export const UPGRADE_DEFENCES_LABEL = '▲ UPGRADE DEFENCES';

/**
 * Sub-heading of the hangar-assault outcome (`AH-0MWEZZA4E0081NJ5`) inside the
 * `last-sortie` section: the report model's own `assaultLine` follows it.
 */
const ASSAULT_BANNER_HEADING = 'HANGAR ASSAULT';

/**
 * Attack-arrow styling (drawn between the tile fills and the tile labels).
 *
 * Two kinds share the one arrow layer: **red** is a resolved attack from the
 * last sortie, **green** is an incoming attack the frontier tick telegraphed
 * into `pendingAttacks` against a held hex (parent AH-0MXCHSUB60010V8J). The colours are exported as named constants so
 * the game and the parity gym pin the same palette, and every kind also carries
 * a redundant non-colour glyph ({@link HexMapArrowDiscriminator}) so the
 * past/incoming split survives colour-vision deficiency and greyscale — colour
 * is never the only encoding (docs/GYM_PARITY.md section-framing rule).
 */
export const ATTACK_RESOLVED_COLOR = 0xff3b3b;
export const ATTACK_INCOMING_COLOR = 0x33ff66;
const ARROW_WIDTH = 3;
const ARROW_HEAD = 12;

/**
 * Display depths: the arrow line sits above the tile fills but below the tile
 * labels, so an arrow never hides the `AGG n` text it points between. The
 * inline discriminator glyph sits just above the line and still below the
 * labels; the hover tooltip floats above everything.
 */
const ARROW_DEPTH = 0.5;
const ARROW_GLYPH_DEPTH = 0.6;
const TILE_LABEL_DEPTH = 1;
const TOOLTIP_DEPTH = 10;

/** Half the height of an arrow's hover hit area (a hit target wider than 3px). */
const ARROW_HIT_HALF_HEIGHT = 8;

/** The two arrow kinds: a resolved (past) attack or an incoming (queued) one. */
export type HexMapArrowKind = 'resolved' | 'incoming';

/**
 * The non-colour discriminator drawn at each arrow's mid-point, so the two
 * kinds differ by shape/word as well as colour (AC3): `PAST` for a resolved
 * attack, `INCOMING` for a queued one.
 */
export type HexMapArrowDiscriminator = 'PAST' | 'INCOMING';

/** NS = north/south; pointy-top corner angle offset from the x axis. */
const CORNER_ANGLES = [30, 90, 150, 210, 270, 330].map(
  (degrees) => (degrees * Math.PI) / 180,
);

/** Rendering options. */
export interface HexMapRenderOptions {
  /** Bottom hint line (defaults to {@link HEX_MAP_HINT}). */
  readonly hint?: string;
  /**
   * The finished deployment's result line (`RUN: VICTORY · score 1200`), or
   * `null`/absent when the map was entered without one (a plain menu/hangar
   * landing). Transient launch data like the tick record
   * (AH-0MWEXIOZZ009UX14).
   */
  readonly runLine?: string | null;
}

/** The actions a rendered map invokes. */
export interface HexMapHandlers {
  /** Deploy at `hexId` (the hex was activated). */
  onDeploy(hexId: string): void;
  /** Open the hangar screen (the `◀ HANGAR` row). */
  onOpenHangar(): void;
  /**
   * Open the bot-upgrade screen for the defender of held `hexId` (the
   * `UPGRADE DEFENCES` action, parent AH-0MWH48IEG00929GQ). Omitted by the
   * read-only `GymHexWar` render, so it offers no upgrade action.
   */
  onUpgradeDefences?(hexId: string): void;
}

/** One rendered row, exposed for tests and screen queries. */
export interface HexMapRow {
  /** Row key (`hex:<id>` or `hangar`). */
  key: string;
  /** Rendered text. */
  label: string;
  /** Whether the row can be activated in this render. */
  actionable: boolean;
  /** The Phaser text object rendering the row. */
  text: Phaser.GameObjects.Text;
}

/**
 * One drawn attack arrow: the attacker-origin tile centre to the attacked tile
 * centre, both resolved with the map's own {@link axialToPixel} layout.
 *
 * The endpoints are the **semantic** arrow endpoints (the two tiles' centres)
 * — the drawn line is inset from both so it does not bury the tile labels.
 */
export interface HexMapArrow {
  /** Arrow key (`arrow:<hexId>` / `incoming:<hexId>`, from the model). */
  readonly key: string;
  /** The attacked hex (the arrow's head). */
  readonly hexId: string;
  /** The unheld neighbour the attack came from (the arrow's tail). */
  readonly attackerOriginId: string;
  /** The attacker-origin tile's pixel centre. */
  readonly from: { readonly x: number; readonly y: number };
  /** The attacked tile's pixel centre. */
  readonly to: { readonly x: number; readonly y: number };
  /** Whether this is a resolved (red/PAST) or incoming (green/INCOMING) arrow. */
  readonly kind: HexMapArrowKind;
  /** The redundant non-colour discriminator drawn at the shaft's mid-point. */
  readonly discriminator: HexMapArrowDiscriminator;
  /**
   * The arrow's hover hit area — interactive for `pointerover` / `pointerout`
   * **only**. It registers no `pointerdown`, so it can never swallow a tile's
   * activation (AC5). Emitting `pointerover` on it opens the tooltip;
   * `pointerout` hides it.
   */
  readonly hitArea: Phaser.GameObjects.Zone;
}

/** The handle returned by {@link renderHexMap}. */
export interface HexMapView {
  /** The model rendered. */
  readonly model: HexMapModel;
  /**
   * The section registry: one `{ key, heading, rect }` per rendered section,
   * in reading order (`war-status`, `last-sortie` when the landing carries
   * news, `map`, `highlight-hex`, `controls`).
   *
   * Every rendered text object, tile and arrow lies inside exactly one of
   * these rects, no two rects overlap and every rect lies inside the 960×540
   * frame. Publishing it from the one shared renderer means the game and the
   * parity gym describe the same screen regions (AGENTS.md gym↔game parity).
   */
  readonly sections: readonly HexMapSection[];
  /** Every rendered row (deployable hexes clockwise, then the hangar). */
  readonly rows: readonly HexMapRow[];
  /** Every attack arrow drawn (one per rendered `model.arrows` / `model.incomingArrows` entry). */
  readonly arrows: readonly HexMapArrow[];
  /**
   * The hover tooltip's current text (the last-hovered attack's own numbers),
   * or `''` before any hover. Pointer-only: keyboard users read the same
   * figures in the `highlight-hex` attack row (AC4/AC5).
   */
  getTooltipText(): string;
  /** Whether the arrow hover tooltip is showing. */
  isTooltipVisible(): boolean;
  /** The focused row key, or `null` when nothing is focusable. */
  getFocusedKey(): string | null;
  /**
   * The hex the `highlight-hex` section currently describes — the hovered hex
   * while the pointer is over a tile, otherwise the focused/default hex — or
   * `null` when the map has no hexes.
   */
  getPanelKey(): string | null;
  /** The `highlight-hex` section's current text (the full known-ahead intel). */
  getPanelText(): string;
  /**
   * The hex under the pointer, or `null` when the pointer is off every tile.
   * The hover preview is read-only: it never moves keyboard focus and never
   * changes what a click or `Enter` activates.
   */
  getHoveredKey(): string | null;
  /**
   * The `highlight-hex` section's attack-row text (the described hex's attack
   * row), or `''` when that hex is in no attack.
   */
  getLeftPanelText(): string;
  /** Whether the `highlight-hex` section's attack row is showing. */
  isLeftPanelVisible(): boolean;
  /**
   * The hangar-assault banner's current text (the report model's own
   * `assaultLine`), or `''` when the map carries no assault.
   */
  getAssaultText(): string;
  /** Whether the hangar-assault banner is showing. */
  isAssaultVisible(): boolean;
  /** Moves focus to `key` when it is focusable (deterministic test seam). */
  focusRow(key: string): boolean;
  /** Activates the focused row (what Enter/Space does). */
  activateFocused(): void;
  /**
   * The `UPGRADE DEFENCES` action's current text, or `''` when the focused hex
   * offers none (an unheld/undefended hex, or a render with no handler).
   */
  getUpgradeText(): string;
  /** Whether the `UPGRADE DEFENCES` action is showing. */
  isUpgradeVisible(): boolean;
  /** The held hex the `UPGRADE DEFENCES` action targets, or `null`. */
  getUpgradeHexId(): string | null;
  /** Activates the `UPGRADE DEFENCES` action (what its click does). */
  activateUpgrade(): void;
  /** Destroys the rendered objects and detaches the keyboard listener. */
  destroy(): void;
}

/** Axial coordinate → screen pixel centre (pointy-top layout). */
export function axialToPixel(q: number, r: number): { x: number; y: number } {
  return {
    x: CENTRE_X + HEX_SIZE * Math.sqrt(3) * (q + r / 2),
    y: CENTRE_Y + HEX_SIZE * 1.5 * r,
  };
}

/** The six corners of a pointy-top hex centred at `(x, y)`. */
export function hexCorners(
  x: number,
  y: number,
  size: number,
): Array<{ x: number; y: number }> {
  return CORNER_ANGLES.map((angle) => ({
    x: x + size * Math.cos(angle),
    y: y + size * Math.sin(angle),
  }));
}

/**
 * Draws one filled, outlined hexagon into `graphics`.
 *
 * The hexagon is drawn at `drawnHexSize(size)` — inset by {@link HEX_INSET} —
 * never at the full cell size, so neighbouring hexes keep a visible
 * {@link HEX_GAP} strip of background between their borders instead of
 * painting the shared edge twice (AH-0MWPO52IE008DDO2). Both the game's
 * `HexMapScene` and the parity `GymHexWar` call this one renderer, so the gap
 * is identical in the game and the gym (AGENTS.md gym↔game parity).
 */
function drawHexagon(
  graphics: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  size: number,
  fill: number,
  line: number,
): void {
  const corners = hexCorners(x, y, drawnHexSize(size));
  graphics.fillStyle(fill, 0.55);
  graphics.lineStyle(HEX_BORDER_WIDTH, line, 1);
  graphics.beginPath();
  graphics.moveTo(corners[0].x, corners[0].y);
  for (const corner of corners.slice(1)) {
    graphics.lineTo(corner.x, corner.y);
  }
  graphics.closePath();
  graphics.fillPath();
  graphics.strokePath();
}

/**
 * Draws one attack arrow from `from` to `to` into `graphics`, in `colour`.
 *
 * The line is inset from both tile centres (a short chord between adjacent
 * hexes) and finished with a two-stroke head, so the arrow reads as a
 * direction without overdrawing the tiles' labels. The kind is carried by the
 * colour here **and** by the caller's inline discriminator glyph, so colour is
 * never the only encoding (AC3).
 */
function drawAttackArrow(
  graphics: Phaser.GameObjects.Graphics,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
  colour: number,
): void {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return;

  const ux = dx / length;
  const uy = dy / length;
  // Adjacent hexes share an edge, so inset just enough to leave the centres
  // (and their labels) clear while keeping a visible chord.
  const inset = Math.min(26, length / 3);
  const tail = { x: from.x + ux * inset, y: from.y + uy * inset };
  const tip = { x: to.x - ux * inset, y: to.y - uy * inset };

  graphics.lineStyle(ARROW_WIDTH, colour, 1);
  graphics.beginPath();
  graphics.moveTo(tail.x, tail.y);
  graphics.lineTo(tip.x, tip.y);
  graphics.strokePath();

  const wing = ARROW_HEAD * 0.6;
  graphics.beginPath();
  graphics.moveTo(tip.x, tip.y);
  graphics.lineTo(
    tip.x - ux * ARROW_HEAD + uy * wing,
    tip.y - uy * ARROW_HEAD - ux * wing,
  );
  graphics.moveTo(tip.x, tip.y);
  graphics.lineTo(
    tip.x - ux * ARROW_HEAD - uy * wing,
    tip.y - uy * ARROW_HEAD + ux * wing,
  );
  graphics.strokePath();
}

/**
 * The resolved (red) arrow's tooltip: the report row's own numbers, copied
 * verbatim, plus the attacked hex's aggression change when the record carries
 * one. Nothing is re-derived (AC4).
 */
function resolvedArrowTooltip(
  row: DefenceReportRow | undefined,
  delta: HexMapAttackArrow['aggressionDelta'],
): string {
  if (row === undefined) return 'resolved attack';
  const lines = [
    `atk ${row.attackingForce} × AGG ${row.aggression} (${row.aggressionMultiplierPercent}%, jitter ${
      row.jitterPercent > 0 ? '+' : ''
    }${row.jitterPercent}%) = ${row.attackStrength} vs bot ${row.defenderRating}`,
    `margin ${row.margin} · ${row.outcome === 'held' ? 'HELD' : 'FELL'}`,
  ];
  if (delta !== null) {
    lines.push(
      `AGG ${delta.from} → ${delta.to} (${delta.delta > 0 ? '+' : ''}${
        delta.delta
      })`,
    );
  }
  return lines.join('\n');
}

/**
 * The incoming (green) arrow's tooltip: the queued attack's own force, origin
 * coordinate and aggression, and the jitter-free preview's numbers, copied
 * verbatim from the model — the origin is the model's own `attackerOriginLabel`
 * (`(q, r)`, the same coordinates the map tiles and report lines show), never
 * re-formatted here (AC4).
 */
function incomingArrowTooltip(incoming: HexMapIncomingArrow): string {
  return [
    `force ${incoming.force} · ${incoming.attackerOriginLabel} AGG ${incoming.originAggression}`,
    `${incoming.attackStrength} vs bot ${incoming.defenderRating} · margin ${
      incoming.margin
    } · ${incoming.outcome === 'held' ? 'HOLDS' : 'FALLS'}`,
  ].join('\n');
}

/** The arrow layer returned to the view: the drawn arrows and the one tooltip. */
interface RenderedArrows {
  readonly arrows: HexMapArrow[];
  getTooltipText(): string;
  isTooltipVisible(): boolean;
  /** Detaches the one scene-level hover listener this layer registered. */
  detach(): void;
}

/** One arrow's hover band: the shaft it covers and the object that opens it. */
interface ArrowHoverBand {
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
  readonly hitArea: Phaser.GameObjects.Zone;
}

/**
 * The shortest distance from a point to a line segment — the hover band's test
 * for "is the pointer on this arrow's shaft".
 */
function distanceToSegment(
  point: { readonly x: number; readonly y: number },
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(point.x - from.x, point.y - from.y);
  const t = Math.max(
    0,
    Math.min(
      1,
      ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSq,
    ),
  );
  return Math.hypot(
    point.x - (from.x + t * dx),
    point.y - (from.y + t * dy),
  );
}

/**
 * Draws the ring's two kinds of attack arrow and wires each one's hover
 * tooltip.
 *
 * - **resolved (red, `PAST`)** — one per `model.arrows` entry, from the
 *   record's attacker-origin axial coordinate to the attacked tile;
 * - **incoming (green, `INCOMING`)** — one per `model.incomingArrows` entry,
 *   from the queued attack's origin to the affected held tile.
 *
 * Every arrow also draws its inline discriminator glyph at the shaft's
 * mid-point (between the tile fills and the labels) and gets a thin,
 * **hover-only, pointer-transparent** band along its shaft. The band is never
 * input-enabled: one scene-level `pointermove` listener resolves the hover, so
 * the band can never sit above a tile's click zone and swallow its
 * `pointerdown` (Phaser dispatches only the top-most object — `topOnly`
 * defaults to `true`, so an interactive band over the tile would block the
 * tile's activation, AC5). A record/descriptor naming a hex the map does not
 * render is skipped rather than guessed at.
 */
function renderAttackArrows(
  scene: Phaser.Scene,
  objects: Phaser.GameObjects.GameObject[],
  model: HexMapModel,
): RenderedArrows {
  // Start inside the `map` section (not at 0,0) so the empty, hidden tooltip
  // still belongs to exactly one section for the layout invariant; it is
  // repositioned and clamped on hover.
  const tooltip = scene.add
    .text(HEX_MAP_SECTION_RECTS.map.x + 4, HEX_MAP_SECTION_RECTS.map.y + 4, '', {
      fontFamily: 'monospace',
      fontSize: '9px',
      color: TEXT_COLOR,
      backgroundColor: '#000a14',
      padding: { x: 4, y: 3 },
      wordWrap: { width: 320 },
    })
    .setDepth(TOOLTIP_DEPTH)
    .setVisible(false);
  objects.push(tooltip);

  const showTooltip = (text: string, anchor: { x: number; y: number }): void => {
    tooltip.setText(text);
    tooltip.setVisible(true);
    // Clamp inside the 960×540 frame at the map's edges (AC5).
    const x = Phaser.Math.Clamp(anchor.x, 4, GAME_WIDTH - tooltip.width - 4);
    const y = Phaser.Math.Clamp(anchor.y, 4, GAME_HEIGHT - tooltip.height - 4);
    tooltip.setPosition(x, y);
  };
  const hideTooltip = (): void => {
    tooltip.setVisible(false);
  };

  const arrows: HexMapArrow[] = [];
  const hoverBands: ArrowHoverBand[] = [];
  const tileById = new Map(model.hexes.map((hex) => [hex.id, hex] as const));

  if (model.arrows.length === 0 && model.incomingArrows.length === 0) {
    return {
      arrows,
      getTooltipText: () => tooltip.text,
      isTooltipVisible: () => tooltip.visible && tooltip.text !== '',
      detach: () => undefined,
    };
  }

  const graphics = scene.add.graphics().setDepth(ARROW_DEPTH);
  objects.push(graphics);

  const drawArrow = (
    key: string,
    hexId: string,
    attackerOriginId: string,
    from: { x: number; y: number },
    to: { x: number; y: number },
    kind: HexMapArrowKind,
    discriminator: HexMapArrowDiscriminator,
    colour: number,
    glyphColour: string,
    tooltipText: string,
  ): void => {
    drawAttackArrow(graphics, from, to, colour);
    const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    // The inline discriminator glyph: the non-colour half of the encoding.
    const glyph = scene.add
      .text(mid.x, mid.y, discriminator, {
        fontFamily: 'monospace',
        fontSize: '8px',
        color: glyphColour,
      })
      .setOrigin(0.5, 0.5)
      .setDepth(ARROW_GLYPH_DEPTH);
    objects.push(glyph);
    // A thin hover band along the shaft (wider than the 3px line). It is a
    // plain — never input-enabled — object: the hover is resolved by the one
    // `pointermove` listener below, so it cannot swallow a tile's
    // `pointerdown` (AC5).
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const hitArea = scene.add
      .zone(mid.x, mid.y, Math.max(length, 12), ARROW_HIT_HALF_HEIGHT * 2)
      .setDepth(ARROW_DEPTH);
    hitArea.on('pointerover', () => showTooltip(tooltipText, mid));
    hitArea.on('pointerout', hideTooltip);
    objects.push(hitArea);
    hoverBands.push({ from, to, hitArea });
    arrows.push({
      key,
      hexId,
      attackerOriginId,
      from,
      to,
      kind,
      discriminator,
      hitArea,
    });
  };

  for (const arrow of model.arrows) {
    const target = tileById.get(arrow.hexId);
    if (!target) continue;
    const from = axialToPixel(arrow.attackerOrigin.q, arrow.attackerOrigin.r);
    const to = axialToPixel(target.q, target.r);
    drawArrow(
      arrow.key,
      arrow.hexId,
      arrow.attackerOriginId,
      from,
      to,
      'resolved',
      'PAST',
      ATTACK_RESOLVED_COLOR,
      '#ff8080',
      resolvedArrowTooltip(
        model.attackDetails.get(arrow.hexId),
        arrow.aggressionDelta,
      ),
    );
  }

  for (const incoming of model.incomingArrows) {
    const target = tileById.get(incoming.hexId);
    if (!target) continue;
    const from = axialToPixel(
      incoming.attackerOrigin.q,
      incoming.attackerOrigin.r,
    );
    const to = axialToPixel(target.q, target.r);
    drawArrow(
      incoming.key,
      incoming.hexId,
      incoming.attackerOriginId,
      from,
      to,
      'incoming',
      'INCOMING',
      ATTACK_INCOMING_COLOR,
      '#80ffaa',
      incomingArrowTooltip(incoming),
    );
  }

  /**
   * Resolves which arrow — if any — the pointer is currently over and drives
   * that band's `pointerover` / `pointerout`, so the hover path is the same one
   * the band advertises. One listener for the whole layer keeps every band out
   * of Phaser's input list, so tiles keep receiving their own `pointerdown`
   * even where a shaft crosses a tile (AC5).
   */
  let hovered: Phaser.GameObjects.Zone | null = null;
  const onPointerMove = (pointer: {
    readonly x?: number;
    readonly y?: number;
    readonly worldX?: number;
    readonly worldY?: number;
  }): void => {
    const x = pointer.worldX ?? pointer.x;
    const y = pointer.worldY ?? pointer.y;
    if (typeof x !== 'number' || typeof y !== 'number') return;
    const band = hoverBands.find(
      (entry) =>
        distanceToSegment({ x, y }, entry.from, entry.to) <=
        ARROW_HIT_HALF_HEIGHT,
    );
    const next = band?.hitArea ?? null;
    if (next === hovered) return;
    if (hovered !== null) hovered.emit('pointerout');
    hovered = next;
    if (hovered !== null) hovered.emit('pointerover');
  };
  scene.input.on('pointermove', onPointerMove);
  const detach = (): void => {
    scene.input.off('pointermove', onPointerMove);
  };

  return {
    arrows,
    getTooltipText: () => tooltip.text,
    isTooltipVisible: () => tooltip.visible && tooltip.text !== '',
    detach,
  };
}

/** Renders the hangar at the centre of the map. */
function renderHangarMarker(
  scene: Phaser.Scene,
  objects: Phaser.GameObjects.GameObject[],
  model: HexMapModel,
): void {
  const graphics = scene.add.graphics();
  drawHexagon(
    graphics,
    CENTRE_X,
    CENTRE_Y,
    HANGAR_SIZE,
    HANGAR_FILL,
    HANGAR_LINE,
  );
  objects.push(graphics);

  objects.push(
    scene.add
      .text(CENTRE_X, CENTRE_Y, `HANGAR\nR${model.ringIndex}`, {
        fontFamily: 'monospace',
        fontSize: '9px',
        color: HEADING_COLOR,
        align: 'center',
      })
      .setOrigin(0.5, 0.5),
  );
}

/**
 * Draws the `controls` footer: the `READ THE MAP` legend, the two-tone
 * attack-arrow key and the keyboard hint line, inside the footer panel. The
 * legend reflows to three columns so the larger key (ownership, coordinates,
 * the red/green arrow key, the PAST/INCOMING glyph key, keyboard navigation '
 * and activation) still fits the 74px band and its hint line
 * (AH-0MXCHSUB60010V8J).
 *
 * The key names **both** arrow kinds' colour (red — last sortie, green —
 * incoming) **and** their redundant `PAST` / `INCOMING` glyphs with the
 * incoming arrow's meaning (an attack queued on a held hex), so the key is
 * readable without colour. The keyboard line says `keys` (never the bare word
 * "arrows") so it cannot be read as the drawn attack arrows (AC6).
 */
function renderControlsSection(
  scene: Phaser.Scene,
  objects: Phaser.GameObjects.GameObject[],
  options?: HexMapRenderOptions,
): void {
  const rect = HEX_MAP_SECTION_RECTS.controls;
  drawSectionPanel(scene, objects, rect, CONTROLS_HEADING);

  const lines = [
    'READ THE MAP',
    'blue ● — held · orange ○ — unheld',
    '(q,r) — coordinates · AGG n — aggression',
    'attack arrows: red — past · green — incoming',
    'glyphs: PAST — resolved · INCOMING — queued on a held hex',
    'keys — spatial · tab — linear',
    'enter/space — inspect or deploy',
    'detail panel — full intel',
  ];
  const columns = 3;
  const columnWidth = rect.width / columns;
  lines.forEach((line, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    objects.push(
      scene.add.text(
        sectionBodyX(rect) + column * columnWidth,
        rect.y + 20 + row * 11,
        line,
        {
          fontFamily: 'monospace',
          fontSize: index === 0 ? '10px' : '9px',
          color: index === 0 ? HEADING_COLOR : MUTED_COLOR,
        },
      ),
    );
  });

  objects.push(
    scene.add
      .text(
        GAME_WIDTH / 2,
        rect.y + rect.height - 4,
        options?.hint ?? HEX_MAP_HINT,
        {
          fontFamily: 'monospace',
          fontSize: '11px',
          color: MUTED_COLOR,
        },
      )
      .setOrigin(0.5, 1),
  );
}

/** The rendered halves of one hex tile's fitted label. */
interface TileLabelTexts {
  /**
   * The headline — `AGG n` + ownership marker — at the readable tile size,
   * vertically centred with the rest of the block (also the row's
   * focus/activation control).
   */
  readonly head: Phaser.GameObjects.Text;
  /**
   * The fitted body lines — coordinates and any kept tags — below the
   * headline in the smaller {@link TILE_BODY_FONT_PX} (shrunk to fit where
   * needed); empty for a single-line label.
   */
  readonly bodies: readonly Phaser.GameObjects.Text[];
}

/**
 * Whether the landing carries any transient `last-sortie` news: a run result,
 * a banked win bonus, a banked held-hex income, a deployment-outcome
 * announcement (a weakened hex or a defusal), a resolved-attack result line
 * or a hangar-assault outcome. When it carries none, the section — and its
 * registry entry — is absent.
 */
function hasLastSortieNews(
  model: HexMapModel,
  options?: HexMapRenderOptions,
): boolean {
  return (
    (options?.runLine ?? null) !== null ||
    model.winBonusLine !== null ||
    model.hexIncomeLine !== null ||
    model.weakenedLine !== null ||
    model.reinforcedLine !== null ||
    model.defusalLine !== null ||
    model.attackResultLines.length > 0 ||
    model.assaultLine !== null
  );
}

/**
 * Fits the resolved-attack result lines into the block's bounded visual-line
 * budget ({@link LAST_SORTIE_LINE_BUDGET}, block 4).
 *
 * Every line is whole-for-whole: a line is shown only when it (plus one
 * reserved line for the overflow summary while more attacks remain) fits the
 * remaining budget. Anything that does not fit collapses into one
 * `+N MORE ATTACK(S)` line, so a late-ring wave that resolves more attacks
 * than the panel can list still shows the count and can never spill out of the
 * panel.
 *
 * @param lines — the model's resolved-attack result lines, in record order.
 * @param wrapWidth — the panel body's wrap width in pixels.
 * @returns the lines to draw (at most the block's visual-line budget).
 */
function fitAttackResultLines(
  lines: readonly string[],
  wrapWidth: number,
): readonly string[] {
  if (lines.length === 0) return [];
  const shown: string[] = [];
  let used = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const remainingAfter = lines.length - index - 1;
    const cost = wrappedLineCount(
      lines[index],
      wrapWidth,
      ATTACK_RESULT_FONT_PX,
    );
    // Keep one visual line in reserve for the overflow summary while more
    // attacks remain, so the summary always fits when we truncate.
    const reserve = remainingAfter > 0 ? 1 : 0;
    if (used + cost + reserve <= ATTACK_RESULT_LINE_BUDGET) {
      shown.push(lines[index]);
      used += cost;
    } else {
      const hidden = lines.length - index;
      shown.push(`+${hidden} MORE ATTACK${hidden === 1 ? '' : 'S'}`);
      break;
    }
  }
  return shown;
}

/**
 * Draws the `last-sortie` section: the transient "what just happened" news.
 *
 * The deployment's run result, the banked win bonus, the banked held-hex income,
 * the deployment-outcome announcements (a weakened hex and the reinforced hex
 * the loss strengthened, or a defused attack), one result line per resolved
 * attack (attacked hex, `HELD`/`FELL`, attacker origin, force and margin —
 * AH-0MXNVH216005CG5W) and the hangar-assault outcome are
 * gathered here instead of arriving in three
 * corners of the screen. The section renders **only** when the landing carries
 * at least one of them, so a later entry shows no empty headed box, and every
 * string is the model's own (`options.runLine`, `model.winBonusLine`,
 * `model.hexIncomeLine`, `model.weakenedLine`, `model.reinforcedLine`,
 * `model.defusalLine`, `model.attackResultLines`, `model.assaultLine`), copied
 * verbatim (the resolved-attack lines are fitted to their bounded block with a
 * `+N MORE ATTACKS` overflow summary).
 *
 * The panel's height comes from {@link LAST_SORTIE_LINE_BUDGET}
 * ({@link LAST_SORTIE_HEIGHT}), the worst case this function can draw — the
 * run result, the banked bonus, the banked income, one deployment-outcome line
 * (weakened **or** defused — the two are mutually exclusive), the assault
 * sub-heading and the three hard-wrapped assault lines — so the full win path's
 * text cannot spill below its own frame (AH-0MWNEQRSI008DIY8). The gaps and the
 * `lineSpacing` below are the same numbers that budget uses.
 *
 * @returns the assault body text object (the `getAssaultText()` seam), or
 * `null` when the landing carries no assault.
 */
function renderLastSortieSection(
  scene: Phaser.Scene,
  objects: Phaser.GameObjects.GameObject[],
  model: HexMapModel,
  options?: HexMapRenderOptions,
): Phaser.GameObjects.Text | null {
  const runLine = options?.runLine ?? null;
  const winBonusLine = model.winBonusLine;
  const hexIncomeLine = model.hexIncomeLine;
  const weakenedLine = model.weakenedLine;
  const reinforcedLine = model.reinforcedLine;
  const defusalLine = model.defusalLine;
  const assaultLine = model.assaultLine;
  if (!hasLastSortieNews(model, options)) {
    return null;
  }

  const rect = HEX_MAP_SECTION_RECTS['last-sortie'];
  drawSectionPanel(scene, objects, rect, LAST_SORTIE_HEADING);
  const x = sectionBodyX(rect);
  const wrap = sectionBodyWidth(rect);
  let y = sectionBodyY(rect);

  const addLine = (
    text: string,
    fontSize: string,
    color: string,
    gap: number,
  ): Phaser.GameObjects.Text => {
    const line = scene.add.text(x, y, text, {
      fontFamily: 'monospace',
      fontSize,
      color,
      lineSpacing: 2,
      wordWrap: { width: wrap },
    });
    objects.push(line);
    y += line.height + gap;
    return line;
  };

  if (runLine !== null) addLine(runLine, '13px', TEXT_COLOR, 2);
  if (winBonusLine !== null) addLine(winBonusLine, '11px', WON_COLOR, 2);
  if (hexIncomeLine !== null) addLine(hexIncomeLine, '11px', WON_COLOR, 2);
  if (weakenedLine !== null) addLine(weakenedLine, '11px', WON_COLOR, 2);
  if (reinforcedLine !== null) addLine(reinforcedLine, '11px', WON_COLOR, 2);
  if (defusalLine !== null) addLine(defusalLine, '11px', WON_COLOR, 2);
  // One line per resolved attack (attacked hex, outcome, origin, force and
  // margin — copied from the defence report model), bounded to the block's
  // visual-line budget with a `+N MORE ATTACKS` overflow summary.
  for (const line of fitAttackResultLines(model.attackResultLines, wrap)) {
    addLine(line, `${ATTACK_RESULT_FONT_PX}px`, TEXT_COLOR, 0);
  }
  if (assaultLine === null) return null;

  addLine(ASSAULT_BANNER_HEADING, SECTION_HEADING_SIZE, HEADING_COLOR, 0);
  return addLine(
    assaultLine,
    '11px',
    model.campaignReset ? FALLS_COLOR : WON_COLOR,
    0,
  );
}

/**
 * Draws and labels one hex tile.
 *
 * The label is split so the aggression badge (line 1) renders at the readable
 * tile size while the axial coordinates (line 2) and kept variety tags render
 * smaller below it (producer-reviewed layout AH-0MWDBI33V003QQ3U, 2026-11-15).
 * Every line's text, font size and centre-relative offset comes from the pure
 * {@link fitHexTileLabel} helper (AH-0MY1JEXUE00392DT), so the lines fit the
 * drawn hexagon, never overlap and are vertically centred on the tile; a tag
 * line dropped by the cap stays readable in the focused hex's detail panel.
 */
function renderHexTile(
  scene: Phaser.Scene,
  objects: Phaser.GameObjects.GameObject[],
  intel: HexIntel,
): TileLabelTexts {
  const { x, y } = axialToPixel(intel.q, intel.r);
  const graphics = scene.add.graphics();
  drawHexagon(
    graphics,
    x,
    y,
    HEX_SIZE,
    intel.held ? HELD_FILL : UNHELD_FILL,
    intel.held ? HELD_LINE : UNHELD_LINE,
  );
  objects.push(graphics);

  // The offered special mission is highlighted from the intel model's own
  // answer (`offeredNow`) — never from a scene-side rotation rule.
  const textColor = intel.specialMission?.offeredNow
    ? SPECIAL_OFFER_TEXT_COLOR
    : intel.held
      ? HELD_TEXT_COLOR
      : UNHELD_TEXT_COLOR;
  const fitted = fitHexTileLabel(intel.tileLabel);
  const [headLine, ...bodyLines] = fitted.lines;
  const head = scene.add
    .text(x, y + headLine.y, headLine.text, {
      fontFamily: 'monospace',
      fontSize: `${headLine.fontSizePx}px`,
      color: textColor,
      align: 'center',
    })
    .setOrigin(0.5, 0.5)
    .setDepth(TILE_LABEL_DEPTH);
  objects.push(head);

  const bodies = bodyLines.map((line) => {
    const body = scene.add
      .text(x, y + line.y, line.text, {
        fontFamily: 'monospace',
        fontSize: `${line.fontSizePx}px`,
        color: textColor,
        align: 'center',
      })
      .setOrigin(0.5, 0.5)
      .setDepth(TILE_LABEL_DEPTH);
    objects.push(body);
    return body;
  });
  return { head, bodies };
}

/**
 * Renders the hex map model and wires its displayed rows to the shared
 * `FocusManager`.
 *
 * Only the model's `displayed` hexes are drawn. Every displayed hex is
 * selectable (focusable) — activating an unheld hex (Enter/Space on focus, or a
 * pointer click on its tile) invokes `onDeploy`, while activating a held hex
 * performs no deployment because the player already owns it. The `◀ HANGAR`
 * row is always actionable and invokes `onOpenHangar`. A render with no handlers
 * (the read-only `GymHexWar` parity scene) shows the same map and reports every
 * row as non-actionable, so nothing can be deployed or opened there.
 *
 * @param scene — the scene that owns the rendered objects.
 * @param model — the model to render (from `buildHexMapModel`).
 * @param handlers — the actions the rows invoke (omit to render read-only).
 * @param options — rendering knobs (the bottom hint line).
 * @returns the view handle.
 */
export function renderHexMap(
  scene: Phaser.Scene,
  model: HexMapModel,
  handlers?: Partial<HexMapHandlers>,
  options?: HexMapRenderOptions,
): HexMapView {
  const objects: Phaser.GameObjects.GameObject[] = [];
  const rows: HexMapRow[] = [];
  const focusManager = new FocusManager();

  // ── Sections: war-status (left), map (centre) and controls (footer) ──
  // Section panels are drawn first so every tile, arrow and label renders
  // above its panel's frame and faint fill.
  renderWarStatusSection(scene, objects, model);
  renderMapSection(scene, objects, model);
  renderControlsSection(scene, objects, options);
  // Transient news has one home: the run result, the banked win bonus and the
  // assault outcome are all in `last-sortie` (or the section is absent).
  const assaultBody = renderLastSortieSection(scene, objects, model, options);

  // ── Section registry ────────────────────────────────────────
  // One entry per rendered section, built from the same rect table the panels
  // are drawn from, so the published regions can never drift from the drawn
  // ones. `last-sortie` appears only when it rendered.
  const sections: HexMapSection[] = [
    {
      key: 'war-status',
      heading: WAR_STATUS_HEADING,
      rect: HEX_MAP_SECTION_RECTS['war-status'],
    },
    ...(hasLastSortieNews(model, options)
      ? [
          {
            key: 'last-sortie' as const,
            heading: LAST_SORTIE_HEADING,
            rect: HEX_MAP_SECTION_RECTS['last-sortie'],
          },
        ]
      : []),
    { key: 'map', heading: model.title, rect: HEX_MAP_SECTION_RECTS.map },
    {
      key: 'highlight-hex',
      heading: HIGHLIGHT_HEX_HEADING,
      rect: HEX_MAP_SECTION_RECTS['highlight-hex'],
    },
    {
      key: 'controls',
      heading: CONTROLS_HEADING,
      rect: HEX_MAP_SECTION_RECTS.controls,
    },
  ];

  renderHangarMarker(scene, objects, model);

  // Arrows sit above the tile fills but below the tile labels (depths set in
  // `renderAttackArrows` / `renderHexTile`), so they never hide a tile's text.
  // The same call draws both arrow kinds and owns the one hover tooltip.
  const arrowRender = renderAttackArrows(scene, objects, model);
  const arrows = arrowRender.arrows;

  // Reveal filter (AC1): only displayed hexes get a tile, a click zone or a
  // focusable row. The rule itself is the pure model's (`displayed`).
  const displayedHexes = model.hexes.filter((hex) => hex.displayed);
  const displayedHexByKey = new Map(
    displayedHexes.map((hex) => [hex.key, hex] as const),
  );
  const tileTextByKey = new Map<string, TileLabelTexts>();
  const focusableRows: HexMapRow[] = [];
  /**
   * The hex under the pointer, or `null` when the pointer is off every tile.
   *
   * Hover is a **read-only preview** of the `highlight-hex` section (the
   * hangar screen's detail-panel pattern): it never moves keyboard focus and
   * never changes what a click or `Enter` activates.
   */
  let hoveredHexKey: string | null = null;

  const focusedKey = (): string | null => {
    const index = focusManager.getFocusedIndex();
    if (index < 0) return null;
    return focusableRows[index]?.key ?? null;
  };

  const focusRow = (key: string): boolean => {
    const index = focusableRows.findIndex((row) => row.key === key);
    if (index < 0) return false;
    focusManager.setFocusedIndex(index);
    return true;
  };

  /**
   * Repaints every tile with its CVD-safe ownership colour and puts the focus
   * highlight in the stroke (never the colour), so focusing a tile cannot
   * clobber the blue/orange ownership encoding (AC2).
   */
  const paintTiles = (): void => {
    const focused = focusedKey();
    for (const [key, texts] of tileTextByKey) {
      const intel = displayedHexByKey.get(key);
      const isFocused = key === focused;
      const colour = intel?.held ? HELD_TEXT_COLOR : UNHELD_TEXT_COLOR;
      texts.head.setStyle({
        color: colour,
        stroke: isFocused ? TILE_FOCUS_STROKE : '',
        strokeThickness: isFocused ? TILE_FOCUS_STROKE_WIDTH : 0,
      });
      // The coordinates/tag lines carry the same CVD-safe colour as the
      // badge (ownership never relies on colour alone) but no focus stroke —
      // the headline carries the focus highlight.
      for (const body of texts.bodies) body.setStyle({ color: colour });
    }
  };

  for (const intel of displayedHexes) {
    const texts = renderHexTile(scene, objects, intel);
    const text = texts.head;
    tileTextByKey.set(intel.key, texts);
    const deployable = intel.actionable && handlers?.onDeploy !== undefined;
    // A held hex with a defender offers the bot-upgrade action (parent
    // AH-0MWH48IEG00929GQ); an unheld hex never does, and the read-only gym
    // render (no handlers) offers nothing.
    const upgradeable =
      intel.held &&
      intel.defender !== null &&
      handlers?.onUpgradeDefences !== undefined;
    const row: HexMapRow = {
      key: intel.key,
      label: intel.tileLabel,
      actionable: deployable,
      text,
    };
    rows.push(row);
    focusableRows.push(row);

    // Every displayed hex is selectable. Activation deploys at an unheld hex;
    // on a held hex with a defender it opens the bot-upgrade screen (the
    // `UPGRADE DEFENCES` action); otherwise it is a no-op, so an owned hex can
    // be inspected without risk of re-deploying (AC3).
    const activate = (): void => {
      if (deployable) handlers!.onDeploy!(intel.id);
      else if (upgradeable) handlers!.onUpgradeDefences!(intel.id);
    };

    // Hovering any part of the tile previews it in the `HIGHLIGHT HEX`
    // section and shows the headline's focus stroke; leaving it reverts the
    // section to the focused (or default) hex. The preview is attached to
    // every displayed tile — the read-only gym render included — so both
    // surfaces run the one hover code path without gaining an action.
    const hoverOn = (): void => {
      text.setStyle({
        stroke: TILE_FOCUS_STROKE,
        strokeThickness: TILE_FOCUS_STROKE_WIDTH,
      });
      previewHex(intel.key);
    };
    const hoverOff = (): void => {
      paintTiles();
      previewHex(null);
    };
    text.on('pointerover', hoverOn);
    text.on('pointerout', hoverOff);
    for (const body of texts.bodies) {
      // The coordinates/tag lines are not focusable themselves, but the whole
      // label responds to the pointer like the headline does.
      body.on('pointerover', hoverOn);
      body.on('pointerout', hoverOff);
    }

    // The whole tile responds to the pointer, not just the label glyphs.
    const { x, y } = axialToPixel(intel.q, intel.r);
    const zone = scene.add.zone(
      x,
      y,
      HEX_SIZE * Math.sqrt(3),
      HEX_SIZE * 2,
    );
    zone.on('pointerover', hoverOn);
    zone.on('pointerout', hoverOff);
    objects.push(zone);

    // The tile is pointer-interactive on **both** surfaces so the hover
    // preview is real input, not just a test seam: the hand cursor is the only
    // affordance a read-only render withholds, and the click binding is the
    // only action.
    const cursor = handlers !== undefined;
    text.setInteractive({ useHandCursor: cursor });
    zone.setInteractive({ useHandCursor: cursor });
    for (const body of texts.bodies) {
      body.setInteractive({ useHandCursor: cursor });
    }

    if (handlers) {
      // Clicking a tile selects it; an unheld tile still deploys (unchanged).
      // Hover only previews — it never redirects an activation.
      const selectOrDeploy = (): void => {
        if (deployable) handlers.onDeploy!(intel.id);
        else focusRow(intel.key);
      };
      text.on('pointerdown', selectOrDeploy);
      for (const body of texts.bodies) {
        body.on('pointerdown', selectOrDeploy);
      }
      zone.on('pointerdown', selectOrDeploy);
    }

    focusManager.register(text, activate);
  }

  // The `◀ HANGAR` row is the map's one-click hangar action. It lives at the
  // right-hand end of the controls footer (always on screen, always
  // actionable) and the model folds it into every navigation column, so the
  // arrows reach it from anywhere on the map.
  const controlsRect = HEX_MAP_SECTION_RECTS.controls;
  const hangarText = scene.add
    .text(
      controlsRect.x + controlsRect.width - SECTION_PADDING,
      controlsRect.y + 16,
      model.hangarRow.label,
      {
        fontFamily: 'monospace',
        fontSize: '12px',
        color: TEXT_COLOR,
      },
    )
    .setOrigin(1, 0);
  objects.push(hangarText);
  const hangarRow: HexMapRow = {
    key: HEX_MAP_HANGAR_ROW_KEY,
    label: model.hangarRow.label,
    actionable: handlers?.onOpenHangar !== undefined,
    text: hangarText,
  };
  rows.push(hangarRow);
  focusableRows.push(hangarRow);
  if (handlers?.onOpenHangar) {
    const open = (): void => handlers.onOpenHangar!();
    hangarText.on('pointerover', () =>
      hangarText.setStyle({ color: '#ffffff' }),
    );
    hangarText.on('pointerout', () =>
      hangarText.setStyle({ color: TEXT_COLOR }),
    );
    hangarText.on('pointerdown', open);
    hangarText.setInteractive({ useHandCursor: true });
  }
  focusManager.register(hangarText, () => handlers?.onOpenHangar?.());

  // Grid navigation (AH-0MWEWYVD7008PPQT): the pure model owns the spatial
  // columns; the renderer only maps their row keys onto the registered control
  // indices. The `◀ HANGAR` row is folded into every column by the model, so
  // the arrows reach it too. Tab/Shift+Tab stay linear in grid mode.
  const indexByKey = new Map(
    focusableRows.map((row, index) => [row.key, index] as const),
  );
  const gridColumns = model.gridColumns.map((column) =>
    column
      .map((key) => indexByKey.get(key))
      .filter((index): index is number => index !== undefined),
  );
  focusManager.attachKeyboard(scene, {
    navigation: 'grid',
    columns: gridColumns,
  });

  // ── `highlight-hex`: the highlighted hex's intel AND its attack row ──
  // One hex, one section: the full known-ahead intel and the rolled-in defence
  // report for the same hex render inside one bordered, headed panel, so
  // reading a hex is one story rather than two panels on opposite sides of the
  // screen. `attackDetails` is keyed by the attacked hex id AND its
  // attacker-origin id, so either focus resolves the same row. The section
  // follows the hovered hex while the pointer is on a tile and the focused
  // (or default) hex otherwise.
  drawSectionPanel(scene, objects, HIGHLIGHT_HEX_RECT, HIGHLIGHT_HEX_HEADING);
  const panelBody = scene.add.text(
    HIGHLIGHT_HEX_BODY_X,
    HIGHLIGHT_HEX_BODY_Y,
    '',
    {
      fontFamily: 'monospace',
      fontSize: SECTION_BODY_SIZE,
      color: TEXT_COLOR,
      lineSpacing: 4,
      wordWrap: { width: HIGHLIGHT_HEX_BODY_WIDTH },
    },
  );
  objects.push(panelBody);

  let panelKey: string | null = null;
  const hexByKey = (key: string | null): HexIntel | undefined =>
    key === null ? undefined : displayedHexByKey.get(key);

  /**
   * Points the `HIGHLIGHT HEX` section at the hex under the pointer, or back
   * at the focused/default hex when `key` is `null` (the pointer left the
   * map). Focus is untouched, so this is preview only.
   */
  const previewHex = (key: string | null): void => {
    if (hoveredHexKey === key) return;
    hoveredHexKey = key;
    updatePanel();
  };

  /**
   * The hex the `HIGHLIGHT HEX` section describes: the hex under the pointer
   * while one is hovered, otherwise the focused hex, or the model's default.
   */
  const sectionHexKey = (): string | null => {
    if (hoveredHexKey !== null && displayedHexByKey.has(hoveredHexKey)) {
      return hoveredHexKey;
    }
    return displayedHexKey();
  };

  /** The displayed hex both panels describe: the focused hex, or the default. */
  const displayedHexKey = (): string | null => {
    const focused = focusedKey();
    if (focused !== null && displayedHexByKey.has(focused)) return focused;
    if (
      model.defaultFocusKey !== null &&
      displayedHexByKey.has(model.defaultFocusKey)
    ) {
      // Read-only render: nothing is focused, so default to the model's
      // default hex (AC3) and the panels still show detail.
      return model.defaultFocusKey;
    }
    // A non-hex focus (e.g. the hangar row) → the map's first displayed hex.
    return displayedHexes[0]?.key ?? null;
  };

  // The attack row of the same section, under the intel body: its own
  // sub-heading plus the report model's row text, copied verbatim. Both are
  // hidden (never moved to another section) when the highlighted hex is in no
  // attack.
  const attackPanelHeading = scene.add.text(
    HIGHLIGHT_HEX_BODY_X,
    HIGHLIGHT_HEX_BODY_Y,
    ATTACK_PANEL_HEADING,
    {
      fontFamily: 'monospace',
      fontSize: SECTION_HEADING_SIZE,
      color: HEADING_COLOR,
    },
  );
  objects.push(attackPanelHeading);
  const attackPanelBody = scene.add.text(
    HIGHLIGHT_HEX_BODY_X,
    HIGHLIGHT_HEX_BODY_Y + 14,
    '',
    {
      fontFamily: 'monospace',
      fontSize: SECTION_BODY_SIZE,
      color: TEXT_COLOR,
      lineSpacing: 4,
      wordWrap: { width: HIGHLIGHT_HEX_BODY_WIDTH },
    },
  );
  objects.push(attackPanelBody);

  let attackPanelKey: string | null = null;
  const updateAttackPanel = (): void => {
    const hex = hexByKey(sectionHexKey());
    const detail = hex ? model.attackDetails.get(hex.id) : undefined;
    // The row follows the intel body, whose height depends on how much of the
    // hex is known ahead, so the sub-block is positioned after the intel text
    // is laid out — never at a fixed offset that could collide with it.
    const top = panelBody.y + panelBody.height + HIGHLIGHT_HEX_ATTACK_GAP;
    attackPanelHeading.setPosition(HIGHLIGHT_HEX_BODY_X, top);
    attackPanelBody.setPosition(HIGHLIGHT_HEX_BODY_X, top + 14);
    attackPanelKey = detail ? hex!.id : null;
    attackPanelBody.setText(detail?.label ?? '');
    attackPanelHeading.setVisible(detail !== undefined);
    attackPanelBody.setVisible(detail !== undefined);
  };

  // ── `highlight-hex`: the held-hex `UPGRADE DEFENCES` action ────────
  // The one bot-upgrade control surface on the map (parent
  // AH-0MWH48IEG00929GQ). Shown only for a held, defended hex and only when
  // the render carries an `onUpgradeDefences` handler; the read-only gym render
  // therefore offers nothing. It is positioned below the intel/attack block so
  // it can never collide with a long intel label.
  const upgradeText = scene.add.text(
    HIGHLIGHT_HEX_BODY_X,
    HIGHLIGHT_HEX_BODY_Y,
    '',
    {
      fontFamily: 'monospace',
      fontSize: SECTION_BODY_SIZE,
      color: UPGRADE_ACTION_COLOR,
      wordWrap: { width: HIGHLIGHT_HEX_BODY_WIDTH },
    },
  );
  upgradeText.setInteractive({ useHandCursor: true });
  objects.push(upgradeText);

  let upgradeKey: string | null = null;
  const updateUpgradeRow = (): void => {
    const hex = hexByKey(sectionHexKey());
    const shown =
      hex !== undefined &&
      hex.held === true &&
      hex.defender !== null &&
      handlers?.onUpgradeDefences !== undefined;
    // Sit under whichever block last rendered (the attack row when present,
    // otherwise the intel body).
    const anchor = attackPanelBody.visible
      ? attackPanelBody.y + attackPanelBody.height
      : panelBody.y + panelBody.height;
    upgradeText.setPosition(
      HIGHLIGHT_HEX_BODY_X,
      anchor + HIGHLIGHT_HEX_ATTACK_GAP,
    );
    upgradeKey = shown ? hex!.id : null;
    upgradeText.setText(shown ? UPGRADE_DEFENCES_LABEL : '');
    upgradeText.setVisible(shown);
  };

  const activateUpgrade = (): void => {
    if (upgradeKey !== null) handlers?.onUpgradeDefences?.(upgradeKey);
  };
  upgradeText.on('pointerdown', activateUpgrade);

  const updatePanel = (): void => {
    paintTiles();
    const hex = hexByKey(sectionHexKey());
    panelKey = hex?.key ?? null;
    // The section heading is the shared `HIGHLIGHT HEX` constant; the hex it
    // hex's identity and its full known-ahead intel stay in the body, so no
    // information the old titled panel carried is lost.
    panelBody.setText(
      hex
        ? `FULL INTEL — ${hex.id.toUpperCase()}\n${hex.label}`
        : 'FULL INTEL — no hex in view',
    );
    updateAttackPanel();
    updateUpgradeRow();
  };

  focusManager.setFocusChangeListener(updatePanel);
  if (model.defaultFocusKey !== null) focusRow(model.defaultFocusKey);
  updatePanel(); // Covers read-only renders, where nothing is focusable.

  return {
    model,
    sections,
    rows,
    arrows,
    getTooltipText(): string {
      return arrowRender.getTooltipText();
    },
    isTooltipVisible(): boolean {
      return arrowRender.isTooltipVisible();
    },
    getFocusedKey(): string | null {
      return focusedKey();
    },
    focusRow,
    activateFocused(): void {
      focusManager.activateFocused();
    },
    getPanelKey(): string | null {
      return panelKey;
    },
    /** The hex under the pointer, or `null` (the hover-preview seam). */
    getHoveredKey(): string | null {
      return hoveredHexKey;
    },
    getPanelText(): string {
      return panelBody.text;
    },
    getLeftPanelText(): string {
      return attackPanelBody.text;
    },
    isLeftPanelVisible(): boolean {
      return attackPanelKey !== null && attackPanelBody.visible;
    },
    getUpgradeText(): string {
      return upgradeText.text;
    },
    isUpgradeVisible(): boolean {
      return upgradeKey !== null && upgradeText.visible;
    },
    getUpgradeHexId(): string | null {
      return upgradeKey;
    },
    activateUpgrade,
    getAssaultText(): string {
      return assaultBody?.text ?? '';
    },
    isAssaultVisible(): boolean {
      return assaultBody !== null && assaultBody.visible;
    },
    destroy(): void {
      // Detach the arrow layer's one hover listener before its objects go, so
      // a re-render cannot leave a stale `pointermove` handler behind.
      arrowRender.detach();
      focusManager.shutdown();
      for (const object of objects) object.destroy();
      objects.length = 0;
      rows.length = 0;
      arrows.length = 0;
    },
  };
}
