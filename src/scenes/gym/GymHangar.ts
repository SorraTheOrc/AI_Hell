/**
 * GymHangar — the hangar-war gym scene
 * (AH-0MVUXC074005IGXZ, part of **Build Candidate D — Hangar War**).
 *
 * The hangar slice's parity surface: it boots a real scene and renders the
 * **same hangar screen** the game's `HangarScene` renders
 * (`src/scenes/hangarWar/hangarScreen.ts`) against an **injected** hangar-war
 * payload (`HangarWarPayload`, `src/core/hangarWar/`), read-only: banked
 * salvage, the unlock tree with its cost/owned/gated states and the
 * complementary `LOADOUT` / `BUILD` deployment lists (equipped items and
 * owned-but-unequipped items, from the one shared model — parent
 * AH-0MXB0G6V4002V0Z4, AH-0MXB2CCUT0072B0L). It deliberately contains **no economy, banking or
 * resolver behaviour** and no purchase handlers, so every rule shown here runs
 * the code the game runs (AGENTS.md gym↔game parity; `docs/GYM_PARITY.md`).
 *
 * The payload arrives as Phaser launch data (`{ payload }`) and defaults to the
 * deterministic sample fixture (`createSampleHangarWarPayload`) so the gym is
 * useful on first load and a scripted capture reproduces exactly. A capture
 * `setup` is consumed through the shared seam, as `GymCurveSequencer` does:
 * the scene has no player, so `applySceneSetup` is a documented no-op here, and
 * the setup's `seed` drives the sample payload (a supplied `payload` wins).
 *
 * Discovered automatically by `GymIndex` via the `Gym<Name>.ts` convention and
 * watchable by the capture tooling (`WATCHABLE_GYM_SCENE_KEYS`).
 *
 * @module src/scenes/gym/GymHangar
 */

import Phaser from 'phaser';

import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import { createSampleHangarWarPayload } from '../../core/hangarWar/fixtures';
import {
  hangarEquipmentCap,
  resolveActiveHull,
  resolveActiveLoadout,
} from '../../core/hangarWar/hangarEconomy';
import type { HangarWarPayload } from '../../core/hangarWar/types';
import {
  HANGAR_CATALOGUE,
  type HangarEntry,
} from '../../data/hangarCatalogue';
import {
  addBackToIndexButton,
  addBackToMenuOnEsc,
} from '../../utils/gymNavigation';
import {
  applySceneSetup,
  resolveSetupSeed,
  type SceneSetupState,
} from '../core/sceneSetup';
import { resolveHullDefinition } from '../hangarWar/hangarDeployment';
import {
  buildHangarScreenModel,
  renderHangarScreen,
  type HangarDetail,
  type HangarScreenModel,
  type HangarScreenRow,
  type HangarScreenView,
  type HangarSection,
} from '../hangarWar/hangarScreen';

/** Scene key (== class name, per the gym discovery convention). */
export const GYM_HANGAR_SCENE_KEY = 'GymHangar';

/** Title rendered at the top of the gym (asserted by tests). */
export const GYM_HANGAR_TITLE = 'HANGAR WAR';

/** Bottom hint line, stating that the view is read-only. */
export const GYM_HANGAR_HINT =
  'Hangar gym — injected payload, read-only (economy lives in the pure hangar modules)';

/**
 * Seed used for the sample payload when neither a payload nor a capture setup
 * seed is supplied, so the bare gym always renders the same state.
 */
export const GYM_HANGAR_DEFAULT_SEED = 0x5eed_1a2b;

/** Launch data accepted by {@link GymHangar}. */
export interface GymHangarData extends SceneSetupState {
  /** Payload to render (read-only). Defaults to the deterministic sample. */
  payload?: HangarWarPayload;
  /**
   * Unlock tree to render (read-only). Defaults to the shipped catalogue, so
   * the gym shows exactly what the game shows; injected so a parity/capture
   * fixture can exercise a grown roster without owning every weapon
   * (AH-0MWWI3ONJ004QRR9).
   */
  catalogue?: readonly HangarEntry[];
}

/**
 * Read-only summary of a hangar-war payload, one line per rendered row.
 *
 * Pure and total so tests (and later UI items) can assert the display without
 * booting a scene. A partial ring renders from the hexes the payload knows
 * about — a partial ring is never discarded or padded.
 *
 * The hull line announces the fleet's resolved equipment cap, derived through
 * the **same** pure resolver chain the deployment builder runs
 * (`resolveActiveHull` → `resolveHullDefinition` → `hangarEquipmentCap`), so
 * the gym can never show a capacity the game would not fly
 * (AH-0MY7ZD3S5007H4HE, gym↔game parity).
 *
 * @param payload — the payload to summarise.
 * @param catalogue — the unlock catalogue in use (defaults to the shipped one).
 * @returns the summary lines, in render order.
 */
export function hangarSummaryLines(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): string[] {
  const { hangar, ring } = payload;
  const held = ring.hexes.filter((hex) => hex.held).length;
  const loadout = hangar.activeLoadout;
  const resolved = resolveActiveLoadout(hangar);
  const weapons =
    loadout.startingWeapons.length > 0 ? loadout.startingWeapons.join(', ') : 'none';
  const modifiers =
    loadout.modifiers.length > 0 ? loadout.modifiers.join(', ') : 'none';
  const powerUps =
    (resolved.powerUps ?? []).length > 0
      ? (resolved.powerUps ?? []).join(', ')
      : 'none';

  const equipmentCap = hangarEquipmentCap(
    resolveHullDefinition(resolveActiveHull(hangar, catalogue), catalogue),
  );

  return [
    `Banked salvage: ${hangar.bankedMinerals} minerals · ${hangar.bankedCores} cores`,
    `Hull ${hangar.activeHull} · starting weapons ${weapons} · power-ups ${powerUps} · modifiers ${modifiers} · equipment cap ${equipmentCap}`,
    `Ring ${ring.ringIndex} — ${held}/${ring.hexes.length} hexes held`,
    `Pending attacks: ${payload.pendingAttacks.length} · best score: ${payload.bestScore}`,
  ];
}

/** Detached copy of a payload, so rendering can never mutate the caller's data. */
function clonePayload(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
}

export class GymHangar extends Phaser.Scene {
  /** The payload being rendered (never mutated after `init`). */
  private payload: HangarWarPayload = createSampleHangarWarPayload(
    GYM_HANGAR_DEFAULT_SEED,
  );
  /** Capture setup supplied as scene-start data (documented no-op for player state). */
  private setup: SceneSetupState | null = null;
  /** The unlock tree in use (shipped catalogue unless injected). */
  private catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE;
  /** The rendered shared hangar screen (read-only, no handlers). */
  private view: HangarScreenView | null = null;

  constructor() {
    super({ key: GYM_HANGAR_SCENE_KEY });
  }

  /**
   * Resolves the payload to render from the launch data: an injected payload
   * wins; otherwise the sample fixture is generated from the capture setup's
   * seed (or {@link GYM_HANGAR_DEFAULT_SEED}).
   */
  init(data?: GymHangarData | null): void {
    this.setup = data ?? null;
    this.catalogue = data?.catalogue ?? HANGAR_CATALOGUE;
    const seed = resolveSetupSeed(data ?? null);
    this.payload = data?.payload
      ? clonePayload(data.payload)
      : createSampleHangarWarPayload(seed ?? GYM_HANGAR_DEFAULT_SEED);
  }

  create(): void {
    // Shared scripted-scene setup seam (AH-0MVRMHYJR000Y9H8): the gym has no
    // player, so the loadout/power-up half is a documented no-op; the seed was
    // already consumed by `init`, so nothing supplied is silently dropped.
    applySceneSetup({ getPlayer: () => null }, this.setup);

    addBackToIndexButton(this);
    addBackToMenuOnEsc(this);

    // The gym renders the *shipped* hangar screen model with no handlers, so
    // it is read-only by construction: the rows, their order, their disabled
    // states and the layout are the ones the game shows.
    this.view = renderHangarScreen(
      this,
      buildHangarScreenModel(this.payload, this.catalogue),
      undefined,
      { hint: GYM_HANGAR_HINT },
    );

    this.add
      .text(GAME_WIDTH / 2, GAME_HEIGHT - 32, GYM_HANGAR_TITLE, {
        fontFamily: 'monospace',
        fontSize: '12px',
        color: '#555555',
      })
      .setOrigin(0.5, 1);
  }

  /** The payload currently rendered (a detached copy of any injected data). */
  getPayload(): HangarWarPayload {
    return this.payload;
  }

  /** The shared screen model rendered (unlock tree + deployment selector). */
  getModel(): HangarScreenModel {
    return (
      this.view?.model ?? buildHangarScreenModel(this.payload, this.catalogue)
    );
  }

  /** Every rendered row, in reading order (read-only: none is actionable). */
  getRows(): readonly HangarScreenRow[] {
    return this.view?.rows ?? [];
  }

  /**
   * The framed sections the shared renderer drew, in reading order — the same
   * `{ key, heading, rect }` registry the game publishes, so the gym can never
   * diverge in panel layout or headings (AH-0MWW5JJLV000SK95).
   */
  getSections(): readonly HangarSection[] {
    return this.view?.sections ?? [];
  }

  /**
   * The centre detail panel's current content (the deployment summary here, as
   * no row is focusable in a read-only render). Delegates to the shared view,
   * so the gym can only show the model's own detail.
   */
  getDetail(): HangarDetail | null {
    return this.view?.getDetail() ?? null;
  }

  /** The summary lines rendered on screen, in display order. */
  getSummaryLines(): string[] {
    return hangarSummaryLines(this.payload, this.catalogue);
  }

  /**
   * The deployed hull's resolved equipment capacity (AH-0MY7ZD3S5007H4HE):
   * the same pure chain the deployment builder runs
   * (`resolveActiveHull` → `resolveHullDefinition` → `hangarEquipmentCap`),
   * against the catalogue in use — so the gym displays exactly the cap the
   * game's `buildHangarDeployment` would fly (gym↔game parity).
   */
  getEquipmentCap(): number {
    return hangarEquipmentCap(
      resolveHullDefinition(
        resolveActiveHull(this.payload.hangar, this.catalogue),
        this.catalogue,
      ),
    );
  }

  /**
   * The detail panel's content for row `key` (a weapon row's centre-panel body,
   * including its derived current-level facts or next-level delta). Delegates to
   * the rendered `HangarScreenView` verbatim, so a parity test asserts the same
   * text the game shows and the gym can never hold a scene-local copy
   * (parent AH-0MX4WT5LB0015OZG AC8).
   */
  getDetailFor(key: string): HangarDetail | null {
    return this.view?.getDetailFor(key) ?? null;
  }

  /** The first visible unlock row (the shared screen's scroll offset). */
  getUnlockScroll(): number {
    return this.view?.getUnlockScroll() ?? 0;
  }

  /**
   * Scrolls the shared screen's unlock tree by `delta` rows (positive = down).
   * The gym is read-only, so this is pointer/wheel navigation only — the scene
   * renders the exact same scrollable window the game does (gym↔game parity).
   */
  scrollUnlockRows(delta: number): number {
    return this.view?.scrollUnlockRows(delta) ?? 0;
  }

  /** The first visible right-column entry (the shared screen's scroll offset). */
  getRightScroll(): number {
    return this.view?.getRightScroll() ?? 0;
  }

  /**
   * Scrolls the shared screen's right-hand column by `delta` entries (positive
   * = down). Like the unlock tree, this is pointer navigation only — the gym
   * renders the same windowed column the game does (AH-0MWWRQ8PX0088NQR).
   */
  scrollRightRows(delta: number): number {
    return this.view?.scrollRightRows(delta) ?? 0;
  }
}
