/**
 * Shared, canvas-neutral section-panel design language for the ring screens
 * (AH-0MWW5JJLV000SK95, extracted from `hexMap.ts` so the hex map and the
 * hangar screen cannot drift apart in look).
 *
 * Both the hex map (`src/scenes/hangarWar/hexMap.ts`, AH-0MWL4QCVD007WOAM) and
 * the hangar screen (`src/scenes/hangarWar/hangarScreen.ts`) group their
 * information into **bounded, headed, hairline-framed panels**: a rounded frame
 * with a faint fill, one hairline stroke and a small monospace heading. This
 * module owns that one style plus the deterministic, canvas-free helpers a
 * panel's height and a line's wrap are budgeted with:
 *
 * - {@link drawSectionPanel} — draw one frame and its heading;
 * - {@link wrappedLineCount} / {@link sectionBudgetHeight} — budget a panel's
 *   worst-case body height without a live canvas (the test harness's canvas
 *   stub measures 0 width, so nothing ever wraps there — AH-0MWNEQRSI008DIY8);
 * - {@link sectionBodyWidth} / {@link sectionBodyHeight} / {@link sectionBodyX}
 *   / {@link sectionBodyY} — the body band inside a rect.
 *
 * The extraction is deliberately a pure move: `hexMap.ts` re-exports these
 * names so its existing importers and tests keep working, and its rendering is
 * byte-identical (its budget/rect/rendering tests stay the regression gate).
 *
 * @module src/scenes/hangarWar/sectionPanel
 */

import type Phaser from 'phaser';

/** A bounded screen region, in 960×540 frame coordinates. */
export interface SectionRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One rendered section: its identity, heading and bounded rect. */
export interface SectionPanel {
  /** Section key (screen-specific). */
  readonly key: string;
  /** The section's heading. */
  readonly heading: string;
  /** The bounded region the section draws inside. */
  readonly rect: SectionRect;
}

/** Padding from a section's frame to its heading and body text. */
export const SECTION_PADDING = 8;

/** Vertical space a section heading occupies above the body text. */
export const SECTION_HEADING_HEIGHT = 18;

/** Section body font sizes: never below the map's existing 9px floor. */
export const SECTION_HEADING_SIZE = '10px';
export const SECTION_BODY_SIZE = '12px';

/** Section frame fill/stroke: a faint tint and one hairline, colour-independent. */
export const SECTION_FILL = 0x03131c;
export const SECTION_LINE = 0x1f4a5a;

/** The one heading colour both screens share (`#00ffff`). */
export const SECTION_HEADING_COLOR = '#00ffff';

/**
 * Advance of the panels' monospace face, as a fraction of the font size
 * (0.6em — the metric a wrapped body line is budgeted with).
 *
 * The renderer itself lays text out from Phaser's measured metrics; this
 * constant exists so a panel's height can be budgeted from its worst-case
 * content without a live canvas.
 */
export const MONOSPACE_ADVANCE_EM = 0.6;

/** Rendered line box of a body line, as a multiple of its font size. */
export const SECTION_LINE_HEIGHT_EM = 1.25;

/**
 * One body block of a panel, as its height budget sees it: the visual lines it
 * may occupy, its type size and the spacing the layout puts around it.
 */
export interface SectionLineBudget {
  /** Visual lines the block may occupy at the panel's body width. */
  readonly visualLines: number;
  /** The block's font size in px. */
  readonly fontSizePx: number;
  /** Extra px between the block's own lines (`Text.lineSpacing`). */
  readonly lineSpacing: number;
  /** Extra px below the block (the layout's `gap`). */
  readonly gap: number;
}

/**
 * Visual lines `text` wraps into inside `widthPx` at `fontSizePx`.
 *
 * A deterministic stand-in for the browser's text measurement, so a panel's
 * worst-case content can be budgeted (and tested) without a real canvas.
 */
export function wrappedLineCount(
  text: string,
  widthPx: number,
  fontSizePx: number,
): number {
  const columns = Math.max(
    1,
    Math.floor(widthPx / (fontSizePx * MONOSPACE_ADVANCE_EM)),
  );
  return text
    .split('\n')
    .reduce(
      (lines, hardLine) => lines + Math.max(1, Math.ceil(hardLine.length / columns)),
      0,
    );
}

/** Height in px a panel's body blocks occupy at their budgeted line counts. */
export function sectionBudgetHeight(
  blocks: readonly SectionLineBudget[],
): number {
  return blocks.reduce(
    (height, block) =>
      height +
      block.visualLines * (block.fontSizePx * SECTION_LINE_HEIGHT_EM + block.lineSpacing) +
      block.gap,
    0,
  );
}

/** Left edge of a section's body text. */
export function sectionBodyX(rect: SectionRect): number {
  return rect.x + SECTION_PADDING;
}

/** Top edge of a section's body text (below its heading). */
export function sectionBodyY(rect: SectionRect): number {
  return rect.y + SECTION_PADDING + SECTION_HEADING_HEIGHT;
}

/** Word-wrap width of a section's body text. */
export function sectionBodyWidth(rect: SectionRect): number {
  return rect.width - SECTION_PADDING * 2;
}

/** Height available to a section's body text inside its rect. */
export function sectionBodyHeight(rect: SectionRect): number {
  return rect.height - SECTION_PADDING * 2 - SECTION_HEADING_HEIGHT;
}

/**
 * Draws one section's frame and heading, and returns the heading text object.
 *
 * One style for every section: a rounded, hairline-framed panel with a faint
 * fill and a monospace heading in the shared heading colour. The hex map's
 * 20px title is the one exception — it is the map's own heading and stays
 * centred over the ring, so it is drawn by the map renderer directly.
 */
export function drawSectionPanel(
  scene: Phaser.Scene,
  objects: Phaser.GameObjects.GameObject[],
  rect: SectionRect,
  heading: string,
): Phaser.GameObjects.Text {
  const frame = scene.add.graphics();
  frame.fillStyle(SECTION_FILL, 0.35);
  frame.lineStyle(1, SECTION_LINE, 0.9);
  frame.fillRoundedRect(rect.x, rect.y, rect.width, rect.height, 4);
  frame.strokeRoundedRect(rect.x, rect.y, rect.width, rect.height, 4);
  objects.push(frame);

  const text = scene.add.text(
    sectionBodyX(rect),
    rect.y + SECTION_PADDING - 2,
    heading,
    {
      fontFamily: 'monospace',
      fontSize: SECTION_HEADING_SIZE,
      color: SECTION_HEADING_COLOR,
    },
  );
  objects.push(text);
  return text;
}

/**
 * Draws a section's frame **without** a heading text object, for a panel whose
 * content carries its own labels (e.g. the hangar's fixed actions block). The
 * frame is the same rounded, hairline, faint-fill panel as
 * {@link drawSectionPanel}.
 */
export function drawSectionFrame(
  scene: Phaser.Scene,
  objects: Phaser.GameObjects.GameObject[],
  rect: SectionRect,
): Phaser.GameObjects.Graphics {
  const frame = scene.add.graphics();
  frame.fillStyle(SECTION_FILL, 0.35);
  frame.lineStyle(1, SECTION_LINE, 0.9);
  frame.fillRoundedRect(rect.x, rect.y, rect.width, rect.height, 4);
  frame.strokeRoundedRect(rect.x, rect.y, rect.width, rect.height, 4);
  objects.push(frame);
  return frame;
}
