/**
 * Canvas tooltip overlay render — executable specification
 * (AH-0MX4YBMNG002KVGI, test-first slice of parent AH-0MX4WT5LB0015OZG,
 * AC6, AC7, AC8 gym seam and AC10 render half).
 *
 * ## RED by design
 *
 * The overlay does **not** exist yet. It lands in AH-0MX4YDBXM007PNFH ("Canvas
 * tooltip overlay and focus/pointer wiring"), which adds the seams pinned here
 * to `renderHangarScreen` / `HangarScreenView` in
 * `src/scenes/hangarWar/hangarScreen.ts`. To keep `tsc --noEmit` and
 * `npm run build` clean while the members are absent, the module is loaded
 * through a **non-literal** specifier ({@link HANGAR_SCREEN_MODULE}) and the
 * post-slice surface is declared locally. The suite then fails at runtime with
 * exactly the intended reason (`placeHangarTooltipOverlay` / the view seams are
 * missing) and goes green when the overlay lands. **No production file is
 * modified by this item.**
 *
 * ## The contract this suite pins
 *
 * `src/scenes/hangarWar/hangarScreen.ts` gains a pure placement rule and three
 * read-only view seams (so a test asserts layout, never pixels):
 *
 * ```ts
 * export interface HangarScreenRect {
 *   readonly x: number;
 *   readonly y: number;
 *   readonly width: number;
 *   readonly height: number;
 * }
 *
 * export interface HangarTooltipPlacementInput {
 *   readonly row: HangarScreenRect;
 *   readonly tooltip: { readonly width: number; readonly height: number };
 *   readonly frame?: { readonly width: number; readonly height: number }; // 960×540
 *   readonly gap?: number; // 8 by default
 * }
 *
 * export function placeHangarTooltipOverlay(
 *   input: HangarTooltipPlacementInput,
 * ): HangarScreenRect;
 * ```
 *
 * `placeHangarTooltipOverlay` returns a rect that,
 *
 * - lies **fully inside** the frame (never clipped by a screen edge),
 * - **never intersects** the row rect (so it can never cover the row, its
 *   `▲ EFFECTIVE` / `▼ RESISTED` marker or its price label),
 * - has a positive width and height,
 * - sits **beside** the row (right when it fits, otherwise left) instead of on
 *   top of it.
 *
 * `HangarScreenView` gains:
 *
 * ```ts
 * getVisibleTooltipKey(): string | null;      // the revealed row, or null
 * getTooltipFor(key: string): HangarWeaponTooltip | null; // read-only seam
 * getTooltipOverlayRect(): HangarScreenRect | null;       // the overlay rect
 * getRowRect(key: string): HangarScreenRect | null;       // the row's layout
 * getTooltipOverlay(): {
 *   key: string;
 *   rect: HangarScreenRect;
 *   text: Phaser.GameObjects.Text;       // a canvas text object, no DOM
 *   background: Phaser.GameObjects.GameObject;
 * } | null;
 * ```
 *
 * The tooltip data itself is the structured model from
 * `buildHangarWeaponTooltip` (AH-0MX4YBW9Y003F4AS): `{ title, summary, lines }`
 * where `title` is the catalogue name and `summary` the catalogue description.
 * This suite deliberately pins only that **text** (not the derivation), so the
 * render slice and the model slice stay independently red-first.
 *
 * `getRowRect` reports the row's monospace layout box, so its width and height
 * are positive even under the headless canvas stub (a real pixel measurement
 * returns 0 there; the renderer derives the box from the row's column x/y and
 * label length instead).
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { advanceGame, bootScene, type BootedGame } from '../../test/gameHarness';
import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import { HANGAR_CATALOGUE } from '../../data/hangarCatalogue';
import { HEX_RING_DEFINITIONS } from '../../data/hexRingDefinitions';
import { createRingState } from '../../core/hangarWar/hexRing';
import { VALID_HANGAR_WAR_PAYLOAD } from '../../core/hangarWar/fixtures';
import type { HangarWarPayload } from '../../core/hangarWar/types';
import { HANGAR_SCENE_KEY, HangarScene } from '../HangarScene';
import type {
  HangarScreenHandlers,
  HangarScreenModel,
} from './hangarScreen';

// ── The pinned surface (declared here, implemented by the overlay slice) ──

/** An axis-aligned rectangle in screen pixels. */
interface HangarScreenRectContract {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One structured tooltip line the model slice publishes. */
interface HangarWeaponTooltipLineContract {
  readonly label: string;
  readonly from?: number;
  readonly to?: number;
}

/** The structured tooltip the read-only view seam returns. */
interface HangarWeaponTooltipContract {
  readonly title: string;
  readonly summary: string;
  readonly lines: readonly HangarWeaponTooltipLineContract[];
}

/** The pure placement rule's input. */
interface HangarTooltipPlacementInputContract {
  readonly row: HangarScreenRectContract;
  readonly tooltip: { readonly width: number; readonly height: number };
  readonly frame?: { readonly width: number; readonly height: number };
  readonly gap?: number;
}

/** The rendered canvas overlay, as the view exposes it. */
interface HangarTooltipOverlayContract {
  readonly key: string;
  readonly rect: HangarScreenRectContract;
  readonly text: Phaser.GameObjects.Text;
  readonly background: Phaser.GameObjects.GameObject;
}

/** One rendered row, as the view already exposes it. */
interface HangarScreenRowContract {
  readonly key: string;
  readonly label: string;
  readonly actionable: boolean;
  readonly matchup: 'strong' | 'weak' | 'neutral' | null;
  readonly text: Phaser.GameObjects.Text;
}

/** The post-slice `HangarScreenView`. */
interface HangarScreenViewContract {
  readonly model: HangarScreenModel;
  readonly rows: readonly HangarScreenRowContract[];
  getFocusedKey(): string | null;
  focusRow(key: string): boolean;
  getVisibleTooltipKey(): string | null;
  getTooltipFor(key: string): HangarWeaponTooltipContract | null;
  getTooltipOverlayRect(): HangarScreenRectContract | null;
  getRowRect(key: string): HangarScreenRectContract | null;
  getTooltipOverlay(): HangarTooltipOverlayContract | null;
  destroy(): void;
}

/** The new/repinned module members this suite loads at runtime. */
interface HangarScreenRenderExtras {
  renderHangarScreen(
    scene: Phaser.Scene,
    model: HangarScreenModel,
    handlers?: Partial<HangarScreenHandlers>,
    options?: { readonly hint?: string; readonly onFocusChange?: (key: string | null) => void },
  ): HangarScreenViewContract;
  placeHangarTooltipOverlay(
    input: HangarTooltipPlacementInputContract,
  ): HangarScreenRectContract;
}

/**
 * Non-literal specifier so TypeScript does not resolve the absent members at
 * type-check time; Vitest still resolves the module at runtime.
 */
const HANGAR_SCREEN_MODULE = './hangarScreen';

/** Loads the module and returns the post-slice surface. */
async function screenExtras(): Promise<HangarScreenRenderExtras> {
  return (await import(
    HANGAR_SCREEN_MODULE
  )) as unknown as HangarScreenRenderExtras;
}

// ── Fixtures ─────────────────────────────────────────────────────────

/** Deep, detached copy so a render can never mutate the shipped fixture. */
function clone(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
}

/**
 * A deterministic payload with owned weapons (loadout rows), an affordable
 * owned weapon to upgrade (an unlock row with a price and a matchup marker),
 * and an owned hull that is not equipped (an actionable non-weapon row).
 */
function renderPayload(): HangarWarPayload {
  const payload = clone(VALID_HANGAR_WAR_PAYLOAD);
  payload.ring = createRingState(1, HEX_RING_DEFINITIONS);
  payload.hangar.unlockedHulls = ['hull-1', 'hull-2'];
  payload.hangar.unlockedWeapons = ['spread', 'wave_laser', 'ricochet'];
  payload.hangar.ownedModifiers = [];
  payload.hangar.activeHull = 'hull-1';
  payload.hangar.activeLoadout = {
    startingWeapons: ['spread'],
    modifiers: [],
  };
  // Enough salvage that the owned weapon rows are `upgradable` (actionable),
  // so `buy:spread` is focusable and carries both its `▼` marker and price.
  payload.hangar.bankedMinerals = 500;
  payload.hangar.bankedCores = 10;
  return payload;
}

/** The action handlers a live game supplies; a render with them is the game. */
function gameHandlers(): Partial<HangarScreenHandlers> {
  const noop = (): void => {};
  return {
    onBuy: noop,
    onUpgrade: noop,
    onEquipHull: noop,
    onToggleWeapon: noop,
    onTogglePowerUp: noop,
    onToggleModifier: noop,
    onApplyBuildout: noop,
    onDeploy: noop,
    onOpenMap: noop,
    onRestart: noop,
    onSaveBuild: noop,
    onCycleBuild: noop,
    onApplyBuild: noop,
    onRenameBuild: noop,
    onDeleteBuild: noop,
  };
}

// ── Geometry helpers ────────────────────────────────────────────────

/** Whether two axis-aligned rectangles overlap (touching edges do not). */
function intersects(
  a: HangarScreenRectContract,
  b: HangarScreenRectContract,
): boolean {
  return (
    a.x < b.x + b.width
    && a.x + a.width > b.x
    && a.y < b.y + b.height
    && a.y + a.height > b.y
  );
}

/** Asserts the rect is fully inside the 960×540 frame and non-degenerate. */
function expectInsideFrame(rect: HangarScreenRectContract): void {
  expect(rect.width).toBeGreaterThan(0);
  expect(rect.height).toBeGreaterThan(0);
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.y).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(GAME_WIDTH);
  expect(rect.y + rect.height).toBeLessThanOrEqual(GAME_HEIGHT);
}

// ── The pure placement rule (AC7 edge safety + no occlusion) ─────────

describe('placeHangarTooltipOverlay — frame-safe, row-clear placement (AC7)', () => {
  /** The frame every placement must stay inside. */
  const frame = { width: GAME_WIDTH, height: GAME_HEIGHT };
  /** A representative multi-line tooltip box. */
  const tooltip = { width: 320, height: 180 };

  it('places a left-edge row beside it, fully inside the frame', async () => {
    const { placeHangarTooltipOverlay } = await screenExtras();
    expect(typeof placeHangarTooltipOverlay).toBe('function');

    const row = { x: 0, y: 250, width: 300, height: 14 };
    const rect = placeHangarTooltipOverlay({ row, tooltip, frame });

    expectInsideFrame(rect);
    expect(intersects(rect, row)).toBe(false);
    // A left-edge row has room to its right, so the overlay sits beside it.
    expect(rect.x).toBeGreaterThanOrEqual(row.x + row.width);
  });

  it('places a right-edge row without clipping it off-screen', async () => {
    const { placeHangarTooltipOverlay } = await screenExtras();
    const row = { x: 600, y: 250, width: 360, height: 14 };
    const rect = placeHangarTooltipOverlay({ row, tooltip, frame });

    expectInsideFrame(rect);
    expect(intersects(rect, row)).toBe(false);
  });

  it('keeps a top-edge row overlay inside the frame', async () => {
    const { placeHangarTooltipOverlay } = await screenExtras();
    const row = { x: 60, y: 0, width: 300, height: 14 };
    const rect = placeHangarTooltipOverlay({ row, tooltip, frame });

    expectInsideFrame(rect);
    expect(intersects(rect, row)).toBe(false);
    expect(rect.y).toBeGreaterThanOrEqual(0);
  });

  it('keeps a bottom-edge row overlay inside the frame', async () => {
    const { placeHangarTooltipOverlay } = await screenExtras();
    const row = { x: 60, y: GAME_HEIGHT - 14, width: 300, height: 14 };
    const rect = placeHangarTooltipOverlay({ row, tooltip, frame });

    expectInsideFrame(rect);
    expect(intersects(rect, row)).toBe(false);
    expect(rect.y + rect.height).toBeLessThanOrEqual(GAME_HEIGHT);
  });

  it('avoids the row for a row that already spans most of the frame width', async () => {
    const { placeHangarTooltipOverlay } = await screenExtras();
    const row = { x: 10, y: 200, width: 900, height: 14 };
    const rect = placeHangarTooltipOverlay({ row, tooltip, frame });

    expectInsideFrame(rect);
    // These are the row's scanning surfaces (the marker and price), so the
    // overlay must clear the row rect entirely.
    expect(intersects(rect, row)).toBe(false);
  });

  it('honours an injected gap and degrades to the frame for a huge tooltip', async () => {
    const { placeHangarTooltipOverlay } = await screenExtras();
    const row = { x: 0, y: 250, width: 200, height: 14 };
    const rect = placeHangarTooltipOverlay({
      row,
      tooltip: { width: GAME_WIDTH + 100, height: GAME_HEIGHT + 100 },
      frame,
      gap: 12,
    });

    // Even when the tooltip is larger than the frame, the reported rect is
    // pinned to the frame origin so it can never be positioned off-screen.
    expect(rect.x).toBe(0);
    expect(rect.y).toBe(0);
    expect(rect.width).toBeGreaterThan(0);
    expect(rect.height).toBeGreaterThan(0);
  });
});

// ── Render-driven overlay behaviour ─────────────────────────────────

describe('renderHangarScreen — canvas tooltip overlay (AC6, AC7, AC10)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
  });

  /** Boots the shipped scene so a screen can be rendered on a live Phaser scene. */
  async function bootForRender(): Promise<HangarScene> {
    booted = await bootScene([HangarScene]);
    booted.game.scene.start(HANGAR_SCENE_KEY, {
      payload: renderPayload(),
      storage: null,
    });
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(HANGAR_SCENE_KEY) as HangarScene;
  }

  /** Renders the model with the given handlers (omit for read-only). */
  async function render(
    options: { readonly handlers?: Partial<HangarScreenHandlers> } = {},
  ): Promise<{
    extras: HangarScreenRenderExtras;
    view: HangarScreenViewContract;
    scene: HangarScene;
  }> {
    const extras = await screenExtras();
    const scene = await bootForRender();
    const model = (await import(HANGAR_SCREEN_MODULE)).buildHangarScreenModel(
      renderPayload(),
      HANGAR_CATALOGUE,
      { targetHexId: 'hex-r1-2' },
    ) as HangarScreenModel;
    const view = extras.renderHangarScreen(
      scene,
      model,
      options.handlers,
    );
    return { extras, view, scene };
  }

  it('bridges keyboard focus to the focused row tooltip and hides the previous (AC6, AC10)', async () => {
    const { view } = await render({ handlers: gameHandlers() });
    try {
      expect(view.focusRow('weapon:spread')).toBe(true);
      expect(view.getVisibleTooltipKey()).toBe('weapon:spread');
      const first = view.getTooltipOverlay();
      expect(first).not.toBeNull();
      expect(first?.key).toBe('weapon:spread');

      // A focus move reveals the new row's tooltip and hides the previous one.
      expect(view.focusRow('weapon:wave_laser')).toBe(true);
      expect(view.getVisibleTooltipKey()).toBe('weapon:wave_laser');
      expect(view.getTooltipOverlay()?.key).toBe('weapon:wave_laser');
      expect(view.getTooltipOverlay()?.key).not.toBe('weapon:spread');
    } finally {
      view.destroy();
    }
  });

  it('reveals by pointer hover and hides on pointer leave, even with focus elsewhere (AC6)', async () => {
    const { view } = await render({ handlers: gameHandlers() });
    try {
      // Focus a non-tooltip row so the hover reveal is not the focused row.
      expect(view.focusRow('hull:hull-2')).toBe(true);
      expect(view.getVisibleTooltipKey()).toBeNull();

      const row = view.rows.find((candidate) => candidate.key === 'weapon:spread')!;
      row.text.emit('pointerover');
      expect(view.getVisibleTooltipKey()).toBe('weapon:spread');
      expect(view.getTooltipOverlay()?.key).toBe('weapon:spread');

      row.text.emit('pointerout');
      expect(view.getVisibleTooltipKey()).toBeNull();
      expect(view.getTooltipOverlay()).toBeNull();
    } finally {
      view.destroy();
    }
  });

  it('renders the overlay as a canvas text object owned by the scene (AC7)', async () => {
    const { view, scene } = await render({ handlers: gameHandlers() });
    try {
      expect(view.focusRow('weapon:spread')).toBe(true);
      const overlay = view.getTooltipOverlay();
      expect(overlay).not.toBeNull();
      expect(overlay?.text).toBeInstanceOf(Phaser.GameObjects.Text);
      expect(overlay?.text.scene).toBe(scene);
      expect(overlay?.text.text.length).toBeGreaterThan(0);
      // The old DOM helper is not reusable in a Phaser scene; the overlay must
      // not fall back to it.
      expect(document.querySelector('.gym-tooltip')).toBeNull();
    } finally {
      view.destroy();
    }
  });

  it('reports an overlay rect inside the frame that never covers the focused row (AC7)', async () => {
    const { view } = await render({ handlers: gameHandlers() });
    try {
      expect(view.focusRow('buy:spread')).toBe(true);
      expect(view.getVisibleTooltipKey()).toBe('buy:spread');

      const rowRect = view.getRowRect('buy:spread');
      const overlayRect = view.getTooltipOverlayRect();
      expect(rowRect).not.toBeNull();
      expect(overlayRect).not.toBeNull();
      expectInsideFrame(rowRect!);
      expectInsideFrame(overlayRect!);
      expect(intersects(overlayRect!, rowRect!)).toBe(false);

      // The row's scanning surfaces keep their non-colour marker and price
      // while the overlay is shown, and the overlay clears them because it
      // clears the whole row rect.
      const row = view.rows.find((candidate) => candidate.key === 'buy:spread')!;
      expect(row.label).toContain('▼');
      expect(row.label).toContain('min');
    } finally {
      view.destroy();
    }
  });

  it('shows no weapon overlay for a focused non-weapon row', async () => {
    const { view } = await render({ handlers: gameHandlers() });
    try {
      expect(view.focusRow('hull:hull-2')).toBe(true);
      expect(view.getVisibleTooltipKey()).toBeNull();
      expect(view.getTooltipOverlayRect()).toBeNull();
      expect(view.getTooltipOverlay()).toBeNull();
      expect(view.getTooltipFor('hull:hull-2')).toBeNull();
    } finally {
      view.destroy();
    }
  });

  it('keeps the tooltip readable without colour: text labels plus the row glyph (AC6)', async () => {
    const { view } = await render({ handlers: gameHandlers() });
    try {
      // `spread` is resisted by `hex-r1-2` (shroud-merchant): the row carries
      // the non-colour `▼` marker and the tooltip must spell its facts out.
      expect(view.focusRow('weapon:spread')).toBe(true);
      const row = view.rows.find((candidate) => candidate.key === 'weapon:spread')!;
      expect(row.label).toContain('▼');

      const tooltip = view.getTooltipFor('weapon:spread');
      expect(tooltip).not.toBeNull();
      const overlay = view.getTooltipOverlay();
      expect(overlay).not.toBeNull();
      expect(overlay!.text.text).toContain(tooltip!.title);
      for (const line of tooltip!.lines) {
        expect(overlay!.text.text).toContain(line.label);
      }
    } finally {
      view.destroy();
    }
  });

  it('exposes the tooltip text read-only for the gym parity seam (AC8)', async () => {
    // No handlers: the exact read-only render `GymHangar` uses.
    const { view } = await render();
    try {
      const spread = HANGAR_CATALOGUE.find((entry) => entry.id === 'spread')!;
      const equipped = view.getTooltipFor('weapon:spread');
      expect(equipped).not.toBeNull();
      expect(equipped!.title).toBe(spread.name);
      expect(equipped!.summary).toBe(spread.description);
      expect(equipped!.lines.length).toBeGreaterThan(0);

      const upgrade = view.getTooltipFor('buy:spread');
      expect(upgrade).not.toBeNull();
      expect(upgrade!.title).toBe(spread.name);
      expect(upgrade!.summary).toBe(spread.description);

      // Every non-weapon row — and an unknown key — reports no tooltip.
      for (const key of ['hull:hull-2', 'buy:hull-1', 'deploy', 'map', 'restart', 'buildout']) {
        expect(view.getTooltipFor(key)).toBeNull();
      }
      expect(view.getTooltipFor('not-a-row')).toBeNull();
    } finally {
      view.destroy();
    }
  });

  it('reports no overlay before a reveal and after a reveal is cleared', async () => {
    const { view } = await render({ handlers: gameHandlers() });
    try {
      // Focus a non-tooltip row so nothing is revealed.
      expect(view.focusRow('hull:hull-2')).toBe(true);
      expect(view.getTooltipOverlay()).toBeNull();
      expect(view.getTooltipOverlayRect()).toBeNull();

      expect(view.focusRow('weapon:spread')).toBe(true);
      expect(view.getTooltipOverlay()).not.toBeNull();
      expect(view.getTooltipOverlayRect()).not.toBeNull();

      // Moving to a non-tooltip row hides the overlay again.
      expect(view.focusRow('hull:hull-2')).toBe(true);
      expect(view.getTooltipOverlay()).toBeNull();
      expect(view.getTooltipOverlayRect()).toBeNull();
    } finally {
      view.destroy();
    }
  });
});
