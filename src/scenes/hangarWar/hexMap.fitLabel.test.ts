/**
 * Hex-map tile label fitting (AH-0MY1JEXUE00392DT).
 *
 * The pure `fitHexTileLabel` helper in `src/scenes/hangarWar/hexMap.ts` is the
 * one layout rule every tile label is drawn through (the game's `HexMapScene`
 * and the read-only `GymHexWar` both render the shared `renderHexMap`). These
 * tests pin it deterministically from the shared monospace advance / line
 * height constants — the Phaser test stub measures no text, so fitting never
 * depends on live browser metrics.
 *
 * Covered here:
 * - the model's worst-case label (head + coordinates + all four tag kinds)
 *   is capped, width-fitted and height-fitted inside the hexagon;
 * - consecutive lines are disjoint with the ≥ 1 px separation;
 * - the block is vertically centred on the tile centre;
 * - the standard two-line label keeps a 14 px head and 10 px coordinates;
 * - over-long lines shrink to the font floor and then ellipsize;
 * - fitting is deterministic.
 */
import { describe, expect, it } from 'vitest';

import {
  drawnHexSize,
  estimatedMonospaceWidth,
  fitHexTileLabel,
  HEX_SIZE,
  HEX_TILE_USABLE_HEIGHT,
  HEX_TILE_USABLE_WIDTH,
  TILE_BODY_FONT_PX,
  TILE_HEAD_FONT_PX,
  TILE_LABEL_LINE_GAP,
  TILE_LABEL_MAX_LINES,
  TILE_LABEL_MIN_FONT_PX,
} from '@/scenes/hangarWar/hexMap';
import {
  MONOSPACE_ADVANCE_EM,
  SECTION_LINE_HEIGHT_EM,
} from '@/scenes/hangarWar/sectionPanel';

/** The model's worst-case tile label: head + coordinates + four tag kinds. */
const WORST_CASE_LABEL = [
  'AGG 12 ●',
  '(2,-2)',
  '★ SPECIAL NOW',
  '✦ CONTRACT',
  '↻ SUMMONER',
  '▣ CACHE',
].join('\n');

/** Vertical extent `[top, bottom]` of a fitted layout's line bands. */
function layoutExtent(
  lines: readonly { readonly fontSizePx: number; readonly y: number }[],
): { top: number; bottom: number } {
  const half = (fontSizePx: number) =>
    (fontSizePx * SECTION_LINE_HEIGHT_EM) / 2;
  return {
    top: lines[0].y - half(lines[0].fontSizePx),
    bottom: lines[lines.length - 1].y + half(lines[lines.length - 1].fontSizePx),
  };
}

describe('fitHexTileLabel', () => {
  it('keeps the standard two-line label at 14 px head and 10 px coordinates below it', () => {
    const layout = fitHexTileLabel('AGG 3 ○\n(1,-1)');

    expect(layout.lines.map((line) => line.text)).toEqual([
      'AGG 3 ○',
      '(1,-1)',
    ]);
    expect(layout.lines.map((line) => line.fontSizePx)).toEqual([
      TILE_HEAD_FONT_PX,
      TILE_BODY_FONT_PX,
    ]);
    expect(layout.lines[0].fontSizePx).toBe(14);
    expect(layout.lines[1].fontSizePx).toBe(10);
    expect(layout.lines[1].y).toBeGreaterThan(layout.lines[0].y);
    expect(layout.droppedLineCount).toBe(0);
  });

  it('caps the worst-case label at four lines and marks the drop with an ellipsis', () => {
    const layout = fitHexTileLabel(WORST_CASE_LABEL);

    expect(layout.lines).toHaveLength(TILE_LABEL_MAX_LINES);
    expect(layout.droppedLineCount).toBe(2);
    expect(layout.lines[0].text).toBe('AGG 12 ●');
    expect(layout.lines[1].text).toBe('(2,-2)');
    expect(layout.lines[2].text).toBe('★ SPECIAL NOW');
    expect(layout.lines[3].text).toContain('CONTRACT');
    expect(layout.lines[3].text.endsWith('…')).toBe(true);
    // The dropped trailing tags never appear on the tile.
    expect(layout.lines.map((line) => line.text).join('\n')).not.toContain(
      'SUMMONER',
    );
    expect(layout.lines.map((line) => line.text).join('\n')).not.toContain(
      'CACHE',
    );
  });

  it('fits every line width and the whole block height inside the hexagon', () => {
    const layout = fitHexTileLabel(WORST_CASE_LABEL);

    for (const line of layout.lines) {
      expect(
        estimatedMonospaceWidth(line.text, line.fontSizePx),
        line.text,
      ).toBeLessThanOrEqual(HEX_TILE_USABLE_WIDTH);
      expect(line.fontSizePx).toBeGreaterThanOrEqual(TILE_LABEL_MIN_FONT_PX);
    }
    const { top, bottom } = layoutExtent(layout.lines);
    expect(bottom - top).toBeLessThanOrEqual(HEX_TILE_USABLE_HEIGHT);

    // The usable width/height are conservative insets of the drawn hexagon.
    expect(HEX_TILE_USABLE_WIDTH).toBeLessThanOrEqual(
      Math.sqrt(3) * drawnHexSize(HEX_SIZE),
    );
    expect(HEX_TILE_USABLE_HEIGHT).toBeLessThanOrEqual(
      2 * drawnHexSize(HEX_SIZE),
    );
  });

  it('keeps consecutive lines in disjoint bands with at least 1 px separation', () => {
    const layout = fitHexTileLabel(WORST_CASE_LABEL);

    for (let i = 1; i < layout.lines.length; i += 1) {
      const previous = layout.lines[i - 1];
      const current = layout.lines[i];
      const previousBottom =
        previous.y + (previous.fontSizePx * SECTION_LINE_HEIGHT_EM) / 2;
      const currentTop =
        current.y - (current.fontSizePx * SECTION_LINE_HEIGHT_EM) / 2;
      expect(currentTop - previousBottom).toBeGreaterThanOrEqual(
        TILE_LABEL_LINE_GAP - 1e-9,
      );
    }
  });

  it('vertically centres the block on the tile centre', () => {
    for (const label of [WORST_CASE_LABEL, 'AGG 3 ○\n(1,-1)', 'AGG 1 ●']) {
      const layout = fitHexTileLabel(label);
      const { top, bottom } = layoutExtent(layout.lines);
      expect(top).toBeCloseTo(-bottom, 6);
      expect((top + bottom) / 2).toBeCloseTo(0, 6);
    }
  });

  it('shrinks an over-long tag toward the font floor so it fits intact', () => {
    // 13 chars at 10 px = 78 px, wider than the ~72 px usable width; the
    // helper steps the font down (to 9 px) where it fits without ellipsis.
    const layout = fitHexTileLabel('AGG 3 ○\n(1,-1)\n★ SPECIAL NOW');
    const tag = layout.lines[2];

    expect(tag.text).toBe('★ SPECIAL NOW');
    expect(tag.fontSizePx).toBeLessThan(TILE_BODY_FONT_PX);
    expect(tag.fontSizePx).toBeGreaterThanOrEqual(TILE_LABEL_MIN_FONT_PX);
    expect(
      estimatedMonospaceWidth(tag.text, tag.fontSizePx),
    ).toBeLessThanOrEqual(HEX_TILE_USABLE_WIDTH);
    expect(tag.text.endsWith('…')).toBe(false);
  });

  it('ellipsizes a line still wider than the usable width at the font floor', () => {
    const longLine = '(1234567890,-1234567890)';
    const layout = fitHexTileLabel(`AGG 3 ○\n${longLine}`);

    for (const line of layout.lines) {
      expect(line.fontSizePx).toBeGreaterThanOrEqual(TILE_LABEL_MIN_FONT_PX);
      expect(
        estimatedMonospaceWidth(line.text, line.fontSizePx),
      ).toBeLessThanOrEqual(HEX_TILE_USABLE_WIDTH);
    }
    const coords = layout.lines[1];
    expect(coords.fontSizePx).toBe(TILE_LABEL_MIN_FONT_PX);
    expect(coords.text.endsWith('…')).toBe(true);
    expect(coords.text.length).toBeLessThan(longLine.length);
  });

  it('drops trailing lines when the block would exceed the usable height', () => {
    // Two bands (17.5 + 1 + 12.5 = 31 px) fit a 35 px box; a third does not.
    const layout = fitHexTileLabel(WORST_CASE_LABEL, { usableHeightPx: 35 });

    expect(layout.lines).toHaveLength(2);
    expect(layout.droppedLineCount).toBe(4);
    expect(layout.lines[1].text.endsWith('…')).toBe(true);
    const { top, bottom } = layoutExtent(layout.lines);
    expect(bottom - top).toBeLessThanOrEqual(35);
  });

  it('renders a single-line label as the head alone', () => {
    const layout = fitHexTileLabel('AGG 1 ●');

    expect(layout.lines).toHaveLength(1);
    expect(layout.lines[0].text).toBe('AGG 1 ●');
    expect(layout.lines[0].fontSizePx).toBe(TILE_HEAD_FONT_PX);
    expect(layout.lines[0].y).toBe(0);
    expect(layout.droppedLineCount).toBe(0);
  });

  it('is deterministic from the shared monospace constants', () => {
    const first = fitHexTileLabel(WORST_CASE_LABEL);
    const second = fitHexTileLabel(WORST_CASE_LABEL);

    expect(second).toEqual(first);
    // Width estimation is the shared monospace advance, not browser metrics.
    expect(estimatedMonospaceWidth('abcd', 10)).toBeCloseTo(
      4 * 10 * MONOSPACE_ADVANCE_EM,
      9,
    );
  });
});
