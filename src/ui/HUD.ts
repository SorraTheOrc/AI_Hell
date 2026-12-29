/**
 * Standalone power-up HUD (GDD §6.4 — `src/ui/HUD.ts`).
 *
 * A Phaser Container subclass attachable to ANY scene (the GymPowerUpsUtility
 * gym, the combat gym, the main game). It renders above gameplay
 * (`HUD_DEPTH`) and displays, from the shared EffectsRegistry:
 *
 * - **one row per power-up/weapon** — merged permanent and temporary state
 *   rather than one row per internal effect (AH-0MUX802450085VZZ);
 * - each row's label carries the item's **current effective level**
 *   (`permanent + temporary`, e.g. `Speed Boost Lvl 3`);
 * - each row's value is either the infinity glyph `∞` (no temporary
 *   level-up window is active — the level is permanent for the run) or a
 *   live `Ns` countdown while a temporary window is active;
 * - a lives counter (Extra Life), starting at 3 and incrementing on collection; and
 * - a fixed-length, hollow-outlined hold bar that fills proportionally as
 *   minerals are collected (replaces the former `Minerals: n/20` text); and
 * - on every row with a **live countdown**, a code-drawn **sweeping arc ring**
 *   around the row's icon that reads the timing at a glance (parent
 *   AH-0MVZ8YQQV006Q09W):
 *   - an **`arriving`** countdown (consumable recharge, the single-use
 *     Phase Shift / Teleport readiness clocks, the permanent Orbital Strike
 *     cadence)
 *     **fills** the ring from empty to full as the wait elapses;
 *   - an **`expiring`** countdown (a power-up or weapon field-pickup timed
 *     window) **drains** the ring from full to empty as the window burns
 *     down.
 *
 * The ring's fraction is the same `remaining / total` ratio the row's
 * `Ns` / `next in Ns` text reports, resolved through the one shared progress
 * seam (`resolveCountdownSweep` in `src/ui/hudCountdown.ts`) via the registry
 * projections, so the arc and the text can never disagree. A row with **no
 * live countdown draws no ring** — the `∞` value, a full charge pool and a
 * ready single-use activation are all ring-free by design.
 *
 * Consumable charge counts that the level alone does not convey (Shield
 * absorptions, Thorn Field rams, Force Field reflects, Mystery UFO drones)
 * are appended to the label as ` ×N` so
 * the value column stays strictly `∞`/countdown. Every consumable row
 * (`powerups/types.ts` `CONSUMABLE_POWER_UP_IDS`, the one catalogue source of
 * truth) also appends a live `next in Ns` countdown to its next regenerating
 * charge while one is owed — `undefined` while the pool is full — through the
 * shared `buildHUDLabel` formatter (parent AH-0MVTQMREN009DSFW AC4). The
 * value column stays `∞` for the three absorbed-hit kinds (Shield, Thorn
 * Field, Force Field): their field pickup opens only a temporary-*level*
 * window, never a timed cover, so a `Ns` value would be a countdown the
 * charge alone cannot honour (parent AH-0MVUVSW4J0009QUW AC3).
 *
 * A consumable the player **owns** but which is currently **unavailable**
 * stays visible as a greyed-out row (icon + label + value all in the shared
 * grey from `powerups/icons.ts`) instead of being hidden — an empty pooled
 * kind and a single-use kind whose one activation is recharging alike — so
 * the recharge is always legible (AH-0MV82I97Y007MB6M, generalised to every
 * consumable by AH-0MVTQMREN009DSFW AC4 and to single-use Phase Shift by
 * AH-0MW6QY70A00171QB). A power-up the player has never owned is still
 * hidden.
 *
 * ## Slot budget and non-slot rows (AH-0MVVJRRN10038VFR)
 *
 * The row list is **not** the loadout: the six-slot model
 * (`powerups/slots.ts`) counts distinct kinds a run holds, while a row is a
 * display entry — and two row classes never hold a slot (exempt entries such
 * as the Mystery UFO, and a held kind kept alive outside the loadout: a
 * pooled consumable charge that outlives a temporary window, or a single-use
 * kind's ready-or-recharging activation). When a scene supplies `HUDOptions.getSlotState`
 * (`resolvePlayerSlotState(player)`, wired once through
 * `scenes/core/hudWiring.ts`), the HUD:
 *
 * - renders an explicit `Loadout n/6` budget read-out;
 * - renders every slot-counted row **first**, as the loadout list, and groups
 *   the non-slot rows below a `Not in loadout` heading so the visible loadout
 *   list never contains more rows than the model says are equipped
 *   (AH-0MVVF0POV001JNKX);
 * - marks every non-slot row (`always available` / `charges only`) and dims it;
 *   and
 * - renders a row for every slot-held kind, including a temporary one-shot
 *   (Orbital Strike, Smart Bomb) whose pre-existing rule hid it.
 *
 * Without a provider (standalone use) the HUD behaves exactly as before.
 *
 * Contains NO gym-specific imports or logic — it depends only on the
 * engine-agnostic power-up modules (`powerups/effects.ts`, `powerups/types.ts`,
 * `powerups/powerUpLevels.ts`, `powerups/icons.ts`), so any scene can
 * construct and refresh it.
 */

import Phaser from 'phaser';

import {
  EffectsRegistry,
  WeaponEffect,
} from '../powerups/effects';
import { getPowerUpById, type PowerUpId } from '../powerups/types';
import {
  POWER_UP_LEVEL_IDS,
  isConsumablePowerUpId,
} from '../powerups/powerUpLevels';
import {
  drawCountdownRing,
  drawEvolutionBadgeGlyph,
  drawEvolvedWeaponIcon,
  drawPowerUpIcon,
  drawWeaponIcon,
  ICON_COLORS,
  POWER_UP_GREY_COLOUR,
  POWER_UP_GREY_COLOUR_CSS,
  weaponIconColour,
} from '../powerups/icons';
import type { WeaponDropIconId } from '../powerups/icons';
import {
  getEvolvedWeaponDefinition,
  type EvolutionTransitionKind,
  type EvolvedWeaponId,
} from '../utils/weaponEvolutions';
import { resolveCountdownSweep } from './hudCountdown';
import { HUD_DEPTH, POWER_UP_SLOT_CAP } from '../core/constants';
import {
  isSlotCountedHeldKind,
  type PowerUpSlotState,
} from '../powerups/slots';

// Re-export for consumers wiring depth at construction.
export { HUD_DEPTH };

/** Font used for HUD text — monospace fits the neon terminal aesthetic. */
const TEXT_STYLE: Phaser.Types.GameObjects.Text.TextStyle = {
  fontFamily: 'monospace',
  fontSize: '12px',
  color: '#ffffff',
};

/** Vertical spacing between HUD rows. */
export const HUD_ROW_HEIGHT = 22;
const ROW_HEIGHT = HUD_ROW_HEIGHT;

/** Extra vertical gap between the lives label and the first effect row. */
const LIVES_GAP = 4;

/** Horizontal offsets for the icon / name / value columns. */
const ICON_X = 10;
const NAME_X = 24;
const VALUE_X = 160;
/**
 * Ring-redraw resolution: how many quantised steps of a full turn the
 * redraw comparison uses for a live countdown ring. Finer than the eye reads on
 * an ~10 px ring while bounding per-countdown arc redraws
 * (parent AH-0MVZ8YQQV006Q09W AC8).
 */
const COUNTDOWN_RING_BUCKETS = 360;
/**
 * Horizontal offset of the non-slot marker column. Sits right of the value
 * column so a marker never shifts a row's label or value (the existing
 * `∞`/countdown contract) — the marker is additional information.
 */
const MARKER_X = 210;

/** Name of the slot-budget read-out Text object (test/debug access). */
export const SLOT_BUDGET_NAME = 'hud-slot-budget';

/** Marker on a row whose kind never consumes a slot because it is exempt. */
export const SLOT_MARKER_ALWAYS_AVAILABLE = 'always available';

/**
 * Marker on a row kept visible by remaining consumable charges after its
 * temporary level window expired — the row is a charge pool, not a slot.
 */
export const SLOT_MARKER_CHARGES_ONLY = 'charges only';

/**
 * Heading rendered before the non-slot rows, separating them from the six-slot
 * loadout list (AH-0MVVF0POV001JNKX). The rows above the heading are the only
 * ones that occupy a slot, so a player counting the upgrade list can stop at
 * the separator.
 */
export const NON_SLOT_SECTION_LABEL = 'Not in loadout';

/** Name of the non-slot section heading Text object (test/debug access). */
export const NON_SLOT_SECTION_NAME = 'hud-non-slot-heading';

/**
 * Opacity applied to a non-slot row (icon, label and value) so it visually
 * recedes below the six slot-counted rows. A player counting the upgrade list
 * must be able to see at a glance that only `used` rows are the loadout, so a
 * residual charge-pool / always-available row is de-emphasised rather than
 * rendered at the same weight as an equipped upgrade (AH-0MVZ0GGW1004502H).
 *
 * The grey marker text keeps full opacity so the reason it is not a slot
 * ("always available" / "charges only") stays readable.
 */
export const NON_SLOT_ROW_ALPHA = 0.5;

/**
 * Mineral hold bar geometry (px). The bar keeps a fixed length at all
 * times so the row never shifts; only the inner fill grows (AC4).
 */
export const MINERAL_BAR_WIDTH = 120;
export const MINERAL_BAR_HEIGHT = 10;
export const MINERAL_BAR_STROKE = 1;

/** Name of the bar Graphics object (test/debug access). */
export const MINERAL_BAR_NAME = 'hud-mineral-bar';

/** Neon cyan outline/fill, matching the HUD palette (GDD Visual Aesthetic). */
const MINERAL_BAR_OUTLINE_COLOR = 0x00ffff;
const MINERAL_BAR_FILL_COLOR = 0x00ffff;
const MINERAL_BAR_FILL_ALPHA = 0.85;

/** Smallest visible fill for any non-zero hold (px) — keeps tiny progress readable. */
const MINERAL_BAR_MIN_FILL = 2;

/** Inner width of the bar track (outer width inset by the stroke on each side). */
function mineralBarInnerWidth(): number {
  return MINERAL_BAR_WIDTH - MINERAL_BAR_STROKE * 2;
}

/** Label prefix for weapon rows in the HUD. */
const WEAPON_ROW_PREFIX = 'Weapon: ';

/**
 * Value shown when no temporary level-up window is active — the infinity
 * glyph reads as "the level is permanent for the run" rather than a
 * misleading countdown.
 */
export const PERMANENT_VALUE = '∞';

/** One display row in the HUD model (one per power-up/weapon). */
export interface HUDEntry {
  /** Power-up ID (e.g. "speed_boost"). */
  id: string;
  /** Catalogue display name (e.g. "Speed Boost"). */
  name: string;
  /** Rendered label including the current level (e.g. "Speed Boost Lvl 3"). */
  label: string;
  /** Effect type — drives the icon drawn. */
  icon: import('../powerups/types').PowerUpId;
  /** Rendered value: a countdown (`"12s"`) while temporary, else `∞`. */
  value: string;
  /** Current effective level (`permanent + temporary`). */
  level: number;
  /**
   * True while a temporary level-up window is active. Always `false` for the
   * three absorbed-hit kinds (Shield / Force Field / Thorn Field), whose
   * level window never drives a value countdown (parent
   * AH-0MVUVSW4J0009QUW AC3).
   */
  temporary: boolean;
  /** Consumable charge count (Shield absorptions, Thorn Field rams, Force Field reflects, Mystery UFO drones), if any. A single-use kind (Phase Shift, Teleport) has no count. */
  stacks?: number;
  /**
   * Seconds until the next regenerating charge of a consumable, or
   * `undefined` when nothing is owed (the pool is full, no timer is running,
   * or the row is not a consumable). Rendered in the label as `next in Ns` so
   * the row is never an inert bare label (AH-0MVJ8YKR70096C6T, generalised to
   * every consumable by parent AH-0MVTQMREN009DSFW AC4).
   */
  recharge?: number;
  /**
   * True when the row is rendered inactive (greyed out) because a
   * charge-based pool the player owns is currently empty
   * (AH-0MV82I97Y007MB6M). Always `false` for charged rows and for
   * non-charge rows.
   */
  greyed: boolean;
  /**
   * True when the row's kind holds one of the six loadout slots, derived from
   * the shared slot model (`resolvePlayerSlotState`) — never counted in the
   * HUD. `true` when no slot-state provider is wired (standalone use), so the
   * pre-existing "every rendered row is equipped" reading is preserved.
   */
  slotCounted?: boolean;
  /**
   * Non-slot marker rendered to the right of the row when the kind holds no
   * slot (an exempt entry, or a charge pool outliving its window). Absent on
   * slot-counted rows (AH-0MVVJRRN10038VFR).
   */
  marker?: string;
  /**
   * Fill amount of the row's countdown ring in `[0, 1]`, or `undefined` when
   * the row has no live countdown ("no live countdown, no ring"):
   *
   * - `arriving` (consumable recharge, Phase Shift / Teleport readiness,
   *   permanent Orbital Strike cadence) **fills** — `0` the instant the
   *   charge is spent / the bolt fires, `1` when the charge returns / the next
   *   bolt is due;
   * - `expiring` (power-up timed window) **drains** — `1` at pickup, `0` at
   *   expiry.
   *
   * The value comes from the shared seam (`resolveCountdownSweep`) via the
   * registry projections, so the ring and the row's `next in Ns` / `Ns` text
   * always report the same timer (parent AH-0MVZ8YQQV006Q09W AC1/AC2/AC3).
   */
  countdown?: number;
}

/**
 * Formats a HUD row value: a live countdown while a temporary level-up
 * window is active, otherwise the infinity glyph (the level is permanent for
 * the run).
 */
export function formatHUDValue(
  temporary: boolean,
  remaining?: number,
): string {
  if (!temporary) return PERMANENT_VALUE;
  return `${Math.max(0, Math.ceil(remaining ?? 0))}s`;
}

/**
 * Builds the rendered row label `"<Name> Lvl <N>"`, appending the optional
 * consumable count as ` ×<stacks>` so the value column stays `∞`/countdown,
 * plus an optional `next in Ns` recharge countdown (Thorn Field,
 * AH-0MVJ8YKR70096C6T) so a recharging row is never an inert bare label.
 *
 * A **single-use** kind (Phase Shift / Teleport, parent AH-0MW6O1690007P2SL /
 * AH-0MVY096RT006QMF4) passes `ready` instead of a count, so its row reads
 * `(ready)` while the activation is armed and the same `(next in Ns)` form
 * while it recharges (AH-0MW231O8Q0095LQM / AH-0MW6QY70A00171QB). A live
 * countdown always wins: a row can never read `ready` mid-recharge.
 */
export function buildHUDLabel(
  name: string,
  level: number,
  stacks?: number,
  rechargeSeconds?: number,
  ready?: boolean,
): string {
  const withStacks =
    stacks !== undefined && stacks > 0
      ? `${name} Lvl ${level} ×${stacks}`
      : `${name} Lvl ${level}`;
  if (rechargeSeconds !== undefined && rechargeSeconds > 0) {
    return `${withStacks} (next in ${Math.ceil(rechargeSeconds)}s)`;
  }
  return ready === true ? `${withStacks} (ready)` : withStacks;
}

/**
 * The transient badge the HUD renders for a weapon evolution (epic AC7): the
 * evolved weapon that fused (`'fusion'`) or reverted (`'expiry'`), resolved
 * from the shared weapon-evolution definitions. The badge names the evolved
 * weapon plus its icon, and the `kind` selects the merge/split glyph and the
 * `'expired'` text suffix so the two read differently without relying on
 * colour alone.
 */
export interface EvolutionBadgeState {
  readonly kind: EvolutionTransitionKind;
  readonly evolvedId: EvolvedWeaponId;
}

/** Name of the badge Text object (test/debug access). */
export const EVOLUTION_BADGE_NAME = 'hud-evolution-badge';

/**
 * Standalone Phaser HUD class. Cast `scene` explicitly when the scene is
 * untyped: the class is intentionally a plain `Phaser.Container` so it
 * binds to any scene without importing scene-specific types.
 */
export interface HUDOptions {
  /** Whether to show the lives counter row. Defaults to true for backward compatibility. Combat gyms with no lives mechanic pass `{ showLives: false }`. */
  showLives?: boolean;
  /**
   * Reads the current run-scoped **effective** level for an active weapon
   * (from the player). When provided, the weapon row label appends
   * `Lvl N` (e.g. `Weapon: spread Lvl 3`); without a provider the level
   * falls back to 0 (standalone use).
   */
  getWeaponLevel?: (weaponId: string) => number;
  /**
   * Reads the live six-slot state — `resolvePlayerSlotState(player)`, the one
   * shared seam (game and every gym). When provided, the HUD renders the slot
   * budget (`Loadout n/6`), marks rows that hold no slot, and renders a row for
   * every slot-held kind (including a temporary one-shot that previously had
   * none) so the displayed loadout agrees with the model
   * (AH-0MVVJRRN10038VFR). Without a provider the HUD is unchanged.
   */
  getSlotState?: () => PowerUpSlotState | null;
  /**
   * Reads the current evolution badge to render (or `null` to hide it). The
   * scene owns the badge lifecycle (persistent while fused, a short hold on
   * expiry); the HUD only renders what it is given, so the badge is
   * unit-testable with a plain function double.
   */
  getEvolutionBadge?: () => EvolutionBadgeState | null;
}

/**
 * One planned display row, resolved from registry state **before** any
 * GameObject is created, so an unchanged plan can skip the whole rebuild
 * (AH-0MVXV0FFJ0066EC8). `label`/`value` are resolved here (not in the
 * renderer) so the signature compared between frames and the text actually
 * rendered can never disagree.
 */
type HudRowPlan =
  | { kind: 'powerUp'; entry: HUDEntry; row: number }
  | {
      kind: 'weapon';
      weapon: WeaponEffect;
      row: number;
      slotCounted: boolean;
      label: string;
      value: string;
      /** Countdown ring fill (`[0, 1]`), absent when nothing is counting down. */
      countdown?: number;
    }
  | { kind: 'heading'; row: number };

/**
 * The complete rendered state of the HUD's row list for one frame:
 * the rows to render, the lives label, and the signature that decides
 * whether those rows differ from the ones already on screen.
 */
interface HudRenderPlan {
  rows: HudRowPlan[];
  livesVisibility: 'show' | 'hide' | 'keep';
  livesText: string;
  signature: string;
}

export class HUD extends Phaser.GameObjects.Container {
  private _registry: EffectsRegistry | null = null;
  private _livesLabel: Phaser.GameObjects.Text;
  private _mineralBar: Phaser.GameObjects.Graphics;
  private _rows: HUDEntry[] = [];
  private _rowObjects: Phaser.GameObjects.GameObject[] = [];
  private _iconGraphics: Phaser.GameObjects.Graphics;
  private _budgetLabel: Phaser.GameObjects.Text;
  private _showLives: boolean;
  private _getWeaponLevel?: (weaponId: string) => number;
  private _getSlotState?: () => PowerUpSlotState | null;
  private _getEvolutionBadge?: () => EvolutionBadgeState | null;
  /** Weapon rows rendered this frame (id + label), for the loadout read-out. */
  private _weaponRows: Array<{
    id: string;
    label: string;
    /** Countdown ring fill (`[0, 1]`), absent when nothing is counting down. */
    countdown?: number;
  }> = [];
  /**
   * The countdown rings currently drawn, one per row with a live countdown, in
   * render order. Each entry can redraw its row icon **in place** — the glyph
   * plus the ring on the row's existing `Graphics` object — so the arc follows
   * a sub-second fraction without rebuilding any row objects
   * (parent AH-0MVZ8YQQV006Q09W AC8). Cleared whenever the rows are rebuilt.
   */
  private _countdownRings: Array<{
    /** The fraction last drawn (compared to decide whether a redraw is due). */
    fraction: number;
    /** Re-emits the glyph and the ring at `fraction` on the existing object. */
    redraw: (fraction: number) => void;
  }> = [];
  private _minerals = 0;
  private _mineralCapacity = 0;
  /**
   * The evolution badge currently rendered (name + icon + kind glyph), or
   * `null` when hidden. Resolved each `refresh()` from the scene-provided
   * `getEvolutionBadge` option.
   */
  private _badgeState: EvolutionBadgeState | null = null;
  /** Icon glyph of the badge (evolved weapon icon). */
  private _badgeIcon: Phaser.GameObjects.Graphics;
  /** Fusion/expiry shape glyph drawn beside the badge icon. */
  private _badgeGlyph: Phaser.GameObjects.Graphics;
  /** Badge name text (evolved name, suffixed with `' expired'` on expiry). */
  private _badgeText: Phaser.GameObjects.Text;
  /** Signature of the badge currently drawn (`null` = never). */
  private _drawnBadgeSignature: string | null = null;
  /**
   * Signature of the row list currently on screen; `null` before the first
   * render. `refresh()` rebuilds only when this changes (AH-0MVXV0FFJ0066EC8):
   * the previous code destroyed and re-created every row's `Text`/`Graphics`
   * objects on every frame, forcing a canvas text re-render and a texture
   * upload per row per frame for state that changes at most once a second.
   */
  private _renderedRowSignature: string | null = null;
  /** Signature of the mineral hold bar currently drawn (`null` = never). */
  private _drawnMineralBarSignature: string | null = null;

  constructor(scene: Phaser.Scene, registry: EffectsRegistry | null = null, options?: HUDOptions) {
    super(scene, 8, 8);
    scene.add.existing(this);
    this.setDepth(HUD_DEPTH);

    this._showLives = options?.showLives ?? true;
    this._getWeaponLevel = options?.getWeaponLevel;
    this._getSlotState = options?.getSlotState;
    this._getEvolutionBadge = options?.getEvolutionBadge;

    this._iconGraphics = new Phaser.GameObjects.Graphics(scene);
    this._livesLabel = new Phaser.GameObjects.Text(
      scene,
      ICON_X,
      ROW_HEIGHT * 0.5,
      '',
      TEXT_STYLE,
    );
    this._livesLabel.setVisible(this._showLives);
    this._mineralBar = new Phaser.GameObjects.Graphics(scene);
    this._mineralBar.name = MINERAL_BAR_NAME;
    this._mineralBar.setVisible(false);
    this._budgetLabel = new Phaser.GameObjects.Text(
      scene,
      ICON_X,
      ROW_HEIGHT * 0.25,
      '',
      TEXT_STYLE,
    );
    this._budgetLabel.name = SLOT_BUDGET_NAME;
    this._budgetLabel.setVisible(false);
    // Evolution badge: icon + name + fusion/expiry glyph, hidden until a
    // badge state is provided. Drawn on top of the permanent children so a
    // transient expiry badge reads over the row column (epic AC7).
    this._badgeIcon = new Phaser.GameObjects.Graphics(scene);
    this._badgeGlyph = new Phaser.GameObjects.Graphics(scene);
    this._badgeText = new Phaser.GameObjects.Text(scene, ICON_X, 0, '', TEXT_STYLE);
    this._badgeText.name = EVOLUTION_BADGE_NAME;
    this._badgeIcon.setVisible(false);
    this._badgeGlyph.setVisible(false);
    this._badgeText.setVisible(false);
    this.add([
      this._iconGraphics,
      this._livesLabel,
      this._mineralBar,
      this._budgetLabel,
      this._badgeIcon,
      this._badgeGlyph,
      this._badgeText,
    ]);

    this._registry = registry;
    if (registry) {
      this.refresh();
    }
  }

  /**
   * Sets the mineral hold values shown by the hold bar and refreshes the
   * HUD. A capacity of 0 hides the row (e.g. gyms without the mineral
   * mechanic).
   */
  setMineralStore(minerals: number, capacity: number): void {
    this._minerals = Math.max(0, minerals);
    this._mineralCapacity = Math.max(0, capacity);
    this.refresh();
  }

  /** Current mineral hold values shown by the hold bar. */
  getMineralStoreValue(): { minerals: number; capacity: number } {
    return { minerals: this._minerals, capacity: this._mineralCapacity };
  }

  /**
   * Current hold-bar geometry. `filled` and `total` are the pixel widths of
   * the inner fill and the full inner track; `visible` is false when no
   * capacity is configured (the row is hidden entirely).
   */
  getMineralBarState(): { filled: number; total: number; visible: boolean } {
    return {
      filled: this._mineralFillWidth(),
      total: mineralBarInnerWidth(),
      visible: this._mineralCapacity > 0,
    };
  }

  /** Attaches a registry (or detaches with null). */
  setRegistry(registry: EffectsRegistry | null): void {
    this._registry = registry;
  }

  /** The attached registry, if any. */
  getRegistry(): EffectsRegistry | null {
    return this._registry;
  }

  /** The evolution badge currently rendered (name + icon source), or null. */
  getEvolutionBadgeState(): EvolutionBadgeState | null {
    return this._badgeState;
  }

  /**
   * Brings the display rows, slot budget, lives label and mineral hold bar in
   * line with the current registry state. Call after the registry ticks or
   * changes (or rely on the scene calling it each frame via `update`).
   *
   * Safe — and cheap — to call every frame: the row objects are rebuilt only
   * when the resolved render plan changes, so a frame whose registry state is
   * unchanged does no GameObject churn (AH-0MVXV0FFJ0066EC8).
   */
  refresh(): void {
    // Resolve the evolution badge first: its visibility shifts the whole
    // column down one band, so the lives label, slot budget, mineral bar and
    // every row must read the same badge offset (epic AC7).
    this._refreshBadgeState();
    this._drawSlotBudget();

    // Resolve the row plan, then rebuild the row objects **only when the
    // rendered state actually changed**. The plan is cheap (registry reads +
    // string formatting); the rebuild is not (a `Graphics` icon and one or two
    // `Text` objects per row, each regenerating a canvas texture on creation),
    // and the plan is stable for every frame between two countdown ticks
    // (AH-0MVXV0FFJ0066EC8).
    const plan = this._planRows();

    // The row *model* is current every frame, whether or not the objects are
    // rebuilt: `getRows()` and `getLoadoutRows()` read these arrays, and
    // consumers must never see a value lag behind the registry just because
    // the rendered text happens to be unchanged (a sub-second recharge change
    // moves `recharge` without moving the whole-second label).
    this._rows = plan.rows
      .filter((spec) => spec.kind === 'powerUp')
      .map((spec) => (spec as Extract<HudRowPlan, { kind: 'powerUp' }>).entry);
    this._weaponRows = plan.rows
      .filter((spec) => spec.kind === 'weapon')
      .map((spec) => {
        const weapon = spec as Extract<HudRowPlan, { kind: 'weapon' }>;
        return {
          id: weapon.weapon.weaponId,
          label: weapon.label,
          ...(weapon.countdown !== undefined
            ? { countdown: weapon.countdown }
            : {}),
        };
      });

    if (plan.signature !== this._renderedRowSignature) {
      this._renderedRowSignature = plan.signature;
      this._renderRows(plan);
    }

    // The countdown ring rides on the row's existing icon Graphics: update its
    // sweep in place every frame (the row signature deliberately ignores the
    // fraction, so sub-second movement never rebuilds a row)
    // (parent AH-0MVZ8YQQV006Q09W AC2/AC8).
    this._syncCountdownRings(plan);

    // Mineral hold bar row (drawn only when a capacity is configured).
    this._drawMineralBar();
    // Evolution badge (name + icon + kind glyph), drawn last so it always
    // sits above the row column it reserves (epic AC7).
    this._drawEvolutionBadge();
  }

  /**
   * Resolves the row list the HUD should show, without touching any
   * GameObject.
   *
   * One row per power-up/weapon: the shared registry merges permanent and
   * temporary state so a field pickup never adds a second row. Slot-counted
   * rows come first, as the loadout list; non-slot rows are grouped below a
   * heading so a player counting the list can never read them as equipped
   * upgrades (AH-0MVVF0POV001JNKX).
   *
   * The returned `signature` covers every input the renderers read — the row
   * order and indices, each row's icon/label/value/greyed/marker state, the
   * non-slot alpha flag, the lives label, and the layout inputs `_rowY()`
   * depends on — so an unchanged signature proves the on-screen rows are still
   * correct (AH-0MVXV0FFJ0066EC8).
   */
  private _planRows(): HudRenderPlan {
    const rows: HudRowPlan[] = [];
    let livesVisibility: HudRenderPlan['livesVisibility'] = 'keep';
    let livesText = '';

    if (this._registry) {
      let row = 0;
      const powerUpRows = this._buildPowerUpRows();
      for (const entry of powerUpRows) {
        if (entry.slotCounted === false) continue;
        rows.push({ kind: 'powerUp', entry, row });
        row += 1;
      }
      const state = this._slotState();
      const weapons = this._registry.activeWeapons();
      for (const weapon of weapons) {
        if (!this._weaponRowSlotCounted(weapon.weaponId, state)) continue;
        rows.push(this._weaponRowPlan(weapon, row, true));
        row += 1;
      }
      const nonSlotPowerUps = powerUpRows.filter(
        (entry) => entry.slotCounted === false,
      );
      const nonSlotWeapons = weapons.filter(
        (weapon) => !this._weaponRowSlotCounted(weapon.weaponId, state),
      );
      if (nonSlotPowerUps.length > 0 || nonSlotWeapons.length > 0) {
        rows.push({ kind: 'heading', row });
        row += 1;
        for (const entry of nonSlotPowerUps) {
          rows.push({ kind: 'powerUp', entry, row });
          row += 1;
        }
        for (const weapon of nonSlotWeapons) {
          rows.push(this._weaponRowPlan(weapon, row, false));
          row += 1;
        }
      }
      if (this._showLives) {
        livesVisibility = 'show';
        livesText = `Lives: ${this._registry.lives()}`;
      } else {
        livesVisibility = 'hide';
      }
    } else if (!this._showLives) {
      livesVisibility = 'hide';
    }

    // Layout inputs `_rowY()` reads: a lives row, a mineral bar row, a
    // slot-budget row and the evolution badge each shift every row down by
    // one band, so a change to any of them must force a rebuild even when the
    // row text is identical.
    const layoutKey = [
      this._showLives ? 1 : 0,
      this._mineralCapacity > 0 ? 1 : 0,
      this._budgetOffset() > 0 ? 1 : 0,
      this._badgeOffset() > 0 ? 1 : 0,
    ].join('/');
    const signature = [
      layoutKey,
      ...rows.map((spec) => this._rowSignature(spec)),
      `lives|${livesVisibility}|${livesText}`,
    ].join('\n');
    return { rows, livesVisibility, livesText, signature };
  }

  /** The signature contribution of one planned row (see {@link _planRows}). */
  private _rowSignature(spec: HudRowPlan): string {
    if (spec.kind === 'powerUp') {
      const entry = spec.entry;
      return [
        'p',
        spec.row,
        entry.id,
        entry.label,
        entry.value,
        entry.greyed ? 1 : 0,
        entry.slotCounted === false ? 0 : 1,
        entry.marker ?? '',
      ].join('|');
    }
    if (spec.kind === 'weapon') {
      return [
        'w',
        spec.row,
        spec.weapon.weaponId,
        spec.label,
        spec.value,
        spec.slotCounted ? 1 : 0,
      ].join('|');
    }
    return ['h', spec.row].join('|');
  }

  /** Rebuilds the row objects for *plan*, replacing the previous frame's. */
  private _renderRows(plan: HudRenderPlan): void {
    // Tear down the previous row objects (the lives label, icon graphics,
    // mineral bar and budget label are permanent container children, so they
    // are never rebuilt). The row model arrays are owned by `refresh()`.
    for (const obj of this._rowObjects) {
      obj.destroy();
    }
    this._rowObjects = [];
    // The rings live on the destroyed row icons; `_addRow`/`_addWeaponRow`
    // re-register them as the rows are rebuilt.
    this._countdownRings = [];

    for (const spec of plan.rows) {
      if (spec.kind === 'powerUp') this._addRow(spec.entry, spec.row);
      else if (spec.kind === 'weapon') this._addWeaponRow(spec);
      else this._addNonSlotSectionHeading(spec.row);
    }

    if (plan.livesVisibility === 'show') {
      this._livesLabel.setVisible(true);
      this._livesLabel.setText(plan.livesText);
    } else if (plan.livesVisibility === 'hide') {
      this._livesLabel.setVisible(false);
      this._livesLabel.setText('');
    } else {
      this._livesLabel.setText(plan.livesText);
    }
  }

  /**
   * Brings every live countdown ring in line with the current plan without
   * rebuilding a row: the sweep is a sub-second value, so the ring must follow
   * it while the row's text (and therefore its render signature) is unchanged
   * (parent AH-0MVZ8YQQV006Q09W AC2/AC8).
   *
   * The plan's countdown rows and the registered rings are produced in the same
   * render order, so they pair one-to-one. The comparison is bucketed to
   * {@link COUNTDOWN_RING_BUCKETS} steps of a full turn: that is finer than the
   * eye reads on a ~10 px ring while bounding the redraws per countdown, and it
   * never re-emits geometry for an unchanged frame.
   */
  private _syncCountdownRings(plan: HudRenderPlan): void {
    const desired: number[] = [];
    for (const spec of plan.rows) {
      if (spec.kind === 'powerUp') {
        if (spec.entry.countdown !== undefined) desired.push(spec.entry.countdown);
      } else if (spec.kind === 'weapon') {
        if (spec.countdown !== undefined) desired.push(spec.countdown);
      }
    }

    // Defensive: a countdown appearing/disappearing without a signature change
    // would desynchronise the pairs. Rebuild instead of drawing a ring on the
    // wrong row (the signature covers every text-bearing field, so this is
    // unreachable in practice).
    if (desired.length !== this._countdownRings.length) {
      this._renderRows(plan);
      return;
    }

    for (let i = 0; i < desired.length; i += 1) {
      const ring = this._countdownRings[i];
      const fraction = desired[i];
      if (
        this._countdownBucket(fraction) === this._countdownBucket(ring.fraction)
      ) {
        continue;
      }
      ring.fraction = fraction;
      ring.redraw(fraction);
    }
  }

  /** Quantise a sweep for ring-redraw comparison (a full turn / buckets). */
  private _countdownBucket(fraction: number): number {
    return Math.round(fraction * COUNTDOWN_RING_BUCKETS);
  }

  /**
   * Registers a row's countdown ring (if any) and draws its first frame.
   *
   * `redraw` re-emits the glyph **and** the ring on the row's existing icon
   * Graphics (the glyph must be re-drawn because the ring redraw clears the
   * command buffer), so no object is ever created or destroyed to animate the
   * ring.
   */
  private _registerCountdownRing(
    fraction: number | undefined,
    redraw: (fraction: number) => void,
  ): void {
    if (fraction === undefined) return;
    this._countdownRings.push({ fraction, redraw });
    redraw(fraction);
  }

  /** Phaser per-frame hook: keep the HUD in sync with the registry. */
  update(): void {
    this.refresh();
  }

  /**
   * Y offset (container-relative) at which the first effect/weapon row
   * starts. When the lives counter is shown it owns the top row, so the
   * effect list is pushed below it to avoid overlap
   * (AH-0MU7JTFY1006QA8I). Without lives the list starts at the top,
   * keeping the gym HUD layout unchanged (AC3).
   */
  private _rowY(row: number): number {
    const livesOffset = this._showLives ? ROW_HEIGHT + LIVES_GAP : 0;
    const mineralOffset = this._mineralCapacity > 0 ? ROW_HEIGHT : 0;
    return (
      livesOffset +
      mineralOffset +
      this._budgetOffset() +
      this._badgeOffset() +
      row * ROW_HEIGHT
    );
  }

  /**
   * Extra offset reserved for the evolution badge. A visible badge owns the
   * top band of the column, so the lives label, slot budget, mineral bar and
   * every row shift down by one row while it is shown (epic AC7).
   */
  private _badgeOffset(): number {
    return this._badgeState !== null ? ROW_HEIGHT : 0;
  }

  /**
   * Extra offset reserved for the slot-budget read-out. A wired slot-state
   * provider (every game/gym scene) reserves the row so the budget never
   * shifts as the ship spawns; a standalone HUD without one keeps its exact
   * pre-existing layout (AH-0MVVJRRN10038VFR AC4).
   */
  private _budgetOffset(): number {
    return this._getSlotState ? ROW_HEIGHT : 0;
  }

  /** The live slot state, or `null` when unwired / no player yet. */
  private _slotState(): PowerUpSlotState | null {
    return this._getSlotState?.() ?? null;
  }

  /**
   * Resolves the current evolution badge and re-anchors the lives label for
   * the badge's reserved top band. Called at the top of {@link HUD.refresh}
   * so every other layout read (slot budget, mineral bar, rows) sees the same
   * badge offset.
   */
  private _refreshBadgeState(): void {
    this._badgeState = this._getEvolutionBadge?.() ?? null;
    // The lives label is a permanent child (positioned once in the
    // constructor), so it must move down while the badge owns the top band.
    this._livesLabel.setPosition(
      ICON_X,
      this._badgeOffset() + ROW_HEIGHT * 0.5,
    );
  }

  /**
   * Draws the evolution badge: the evolved weapon's icon, its name and the
   * fusion/expiry shape glyph. Fusion reads as the bare name; expiry appends
   * `' expired'` and switches the glyph to the split chevron, so the two never
   * rely on colour alone (epic AC7). Hidden when no badge is provided.
   */
  private _drawEvolutionBadge(): void {
    const state = this._badgeState;
    if (!state) {
      this._badgeIcon.setVisible(false);
      this._badgeGlyph.setVisible(false);
      this._badgeText.setVisible(false);
      this._drawnBadgeSignature = null;
      return;
    }

    const definition = getEvolvedWeaponDefinition(state.evolvedId);
    const label =
      state.kind === 'expiry'
        ? `${definition.name} expired`
        : definition.name;
    const signature = `${state.kind}|${state.evolvedId}`;

    // Rebuild the badge content only when its kind/evolved id actually moves.
    if (signature !== this._drawnBadgeSignature) {
      this._drawnBadgeSignature = signature;
      const iconY = ROW_HEIGHT / 2;
      this._badgeIcon.clear();
      this._badgeGlyph.clear();
      drawEvolvedWeaponIcon(this._badgeIcon, state.evolvedId, ICON_X, iconY, 8);
      drawEvolutionBadgeGlyph(
        this._badgeGlyph,
        state.kind,
        ICON_X + 12,
        iconY,
        5,
        definition.colour,
      );
      this._badgeText.setPosition(ICON_X + 24, ROW_HEIGHT * 0.25);
      this._badgeText.setText(label);
    }

    this._badgeIcon.setVisible(true);
    this._badgeGlyph.setVisible(true);
    this._badgeText.setVisible(true);
  }

  /**
   * Draws the `Loadout n/6` slot-budget read-out from the shared model.
   * Inert (invisible, empty) when no provider is wired or no player exists
   * yet, so a scene before the ship spawns never shows a false occupancy.
   */
  private _drawSlotBudget(): void {
    const state = this._slotState();
    if (!state) {
      this._budgetLabel.setText('');
      this._budgetLabel.setVisible(false);
      return;
    }
    const livesOffset = this._showLives ? ROW_HEIGHT + LIVES_GAP : 0;
    const mineralOffset = this._mineralCapacity > 0 ? ROW_HEIGHT : 0;
    this._budgetLabel.setPosition(
      ICON_X,
      this._badgeOffset() + livesOffset + mineralOffset + ROW_HEIGHT * 0.25,
    );
    // The cap is the deployed one the slot state carries (a bay hull's run
    // can fly above the base — AH-0MY7ZD3S5007H4HE), never a hard-coded 6.
    this._budgetLabel.setText(`Loadout ${state.used}/${state.cap}`);
    this._budgetLabel.setVisible(true);
  }

  /**
   * Draws the mineral hold bar: a fixed-length hollow outline plus a fill
   * that grows linearly from the left. Hidden when no capacity is
   * configured. The fill is inset by the stroke so it never bleeds outside
   * the outline (AC3).
   */
  private _drawMineralBar(): void {
    // The bar is a clear-and-redraw each frame in the original code; its whole
    // geometry is a function of (visible, fill width, lives offset), so skip
    // the clear + three primitives when none of them moved
    // (AH-0MVXV0FFJ0066EC8).
    const visible = this._mineralCapacity > 0;
    const signature = [
      visible ? 1 : 0,
      visible ? this._mineralFillWidth() : 0,
      this._showLives ? 1 : 0,
      this._badgeOffset() > 0 ? 1 : 0,
    ].join('|');
    if (signature === this._drawnMineralBarSignature) return;
    this._drawnMineralBarSignature = signature;

    const bar = this._mineralBar;
    bar.clear();

    if (!visible) {
      bar.setVisible(false);
      return;
    }

    bar.setVisible(true);
    const livesOffset = this._showLives ? ROW_HEIGHT + LIVES_GAP : 0;
    const y = this._badgeOffset() + livesOffset + (ROW_HEIGHT - MINERAL_BAR_HEIGHT) / 2;

    bar.lineStyle(MINERAL_BAR_STROKE, MINERAL_BAR_OUTLINE_COLOR, 1);
    bar.strokeRect(ICON_X, y, MINERAL_BAR_WIDTH, MINERAL_BAR_HEIGHT);

    const filled = this._mineralFillWidth();
    if (filled > 0) {
      bar.fillStyle(MINERAL_BAR_FILL_COLOR, MINERAL_BAR_FILL_ALPHA);
      bar.fillRect(
        ICON_X + MINERAL_BAR_STROKE,
        y + MINERAL_BAR_STROKE,
        filled,
        MINERAL_BAR_HEIGHT - MINERAL_BAR_STROKE * 2,
      );
    }
  }

  /**
   * Pixel width of the inner fill for the current hold: linear from 0 at
   * empty to the full inner width at capacity, clamped, with a small
   * minimum for any non-zero hold.
   */
  private _mineralFillWidth(): number {
    const total = mineralBarInnerWidth();
    if (this._mineralCapacity <= 0) return 0;

    const ratio = Math.min(1, Math.max(0, this._minerals / this._mineralCapacity));
    let filled = Math.round(total * ratio);
    if (this._minerals > 0 && filled < MINERAL_BAR_MIN_FILL) {
      filled = Math.min(MINERAL_BAR_MIN_FILL, total);
    }
    return Math.min(filled, total);
  }

  // ── Rendering helpers ─────────────────────────────────────────────

  /**
   * Whether a weapon row's kind occupies one of the six slots. Derived from the
   * shared model only; a standalone HUD without a provider treats every row as
   * equipped, preserving the pre-existing reading (§ AH-0MVVJRRN10038VFR).
   */
  private _weaponRowSlotCounted(
    weaponId: string,
    state: PowerUpSlotState | null,
  ): boolean {
    return state ? isSlotCountedHeldKind(weaponId, state) : true;
  }

  /**
   * Draws the heading that separates the loadout rows from the non-slot rows
   * (AH-0MVVF0POV001JNKX). The non-slot rows below it never hold a slot.
   */
  private _addNonSlotSectionHeading(row: number): void {
    const heading = new Phaser.GameObjects.Text(
      this.scene,
      ICON_X,
      this._rowY(row) + ROW_HEIGHT * 0.25,
      NON_SLOT_SECTION_LABEL,
      { ...TEXT_STYLE, color: POWER_UP_GREY_COLOUR_CSS },
    );
    heading.name = NON_SLOT_SECTION_NAME;
    this.add(heading);
    this._rowObjects.push(heading);
  }

  /** Builds one display row (icon + label + value) from a HUD entry. */
  private _addRow(entry: HUDEntry, row: number): void {
    const y = this._rowY(row);
    const iconY = y + ROW_HEIGHT / 2;

    const icon = new Phaser.GameObjects.Graphics(this.scene);
    // The icon and its countdown ring share one Graphics object, so the ring
    // is re-emitted (glyph first, then arc) whenever the fraction moves rather
    // than becoming a second scene child (parent AH-0MVZ8YQQV006Q09W AC8).
    const glyph = (): void =>
      drawPowerUpIcon(
        icon,
        entry.icon,
        ICON_X,
        iconY,
        8,
        entry.greyed ? POWER_UP_GREY_COLOUR : undefined,
      );
    glyph();

    const name = new Phaser.GameObjects.Text(
      this.scene,
      NAME_X,
      y + ROW_HEIGHT * 0.25,
      entry.label,
      TEXT_STYLE,
    );

    const value = new Phaser.GameObjects.Text(
      this.scene,
      VALUE_X,
      y + ROW_HEIGHT * 0.25,
      entry.value,
      TEXT_STYLE,
    );

    // A greyed (owned-but-empty) row paints the icon, label and value with
    // the one shared grey so they cannot diverge (AH-0MV82I97Y007MB6M). The
    // ring follows the same rule: the grey is the row's state colour, so the
    // arc never looks "live coloured" on an inactive row.
    if (entry.greyed) {
      name.setColor(POWER_UP_GREY_COLOUR_CSS);
      value.setColor(POWER_UP_GREY_COLOUR_CSS);
    }

    // A non-slot row (exempt entry or residual charge pool) is not part of
    // the six-slot loadout. De-emphasise it so the slot-counted rows are the
    // ones a player counts; the marker below names why it holds no slot.
    if (entry.slotCounted === false) {
      icon.setAlpha(NON_SLOT_ROW_ALPHA);
      name.setAlpha(NON_SLOT_ROW_ALPHA);
      value.setAlpha(NON_SLOT_ROW_ALPHA);
    }

    this.add([icon, name, value]);
    this._rowObjects.push(icon, name, value);

    // Countdown ring: drawn only while the row reports a live countdown, in
    // the row's own palette colour (or the shared grey when greyed out).
    const ringColour = entry.greyed
      ? POWER_UP_GREY_COLOUR
      : ICON_COLORS[entry.icon];
    this._registerCountdownRing(entry.countdown, (fraction) => {
      glyph();
      drawCountdownRing(icon, ICON_X, iconY, fraction, ringColour);
    });

    // Non-slot marker: tells the player the row is not one of the six
    // loadout slots (exempt entry / charge pool) without changing the label
    // or value the rest of the HUD contract pins.
    if (entry.marker) {
      const marker = new Phaser.GameObjects.Text(
        this.scene,
        MARKER_X,
        y + ROW_HEIGHT * 0.25,
        entry.marker,
        { ...TEXT_STYLE, color: POWER_UP_GREY_COLOUR_CSS },
      );
      this.add(marker);
      this._rowObjects.push(marker);
    }
  }

  // ── Power-up row model ────────────────────────────────────────────

  /**
   * Builds the merged power-up rows: one entry per owned/active power-up,
   * with the effective level in the label and `∞`/countdown in the value
   * (AH-0MUX802450085VZZ). Extra Life is represented by the dedicated lives counter
   * and is never a row. Preserves the pre-existing visibility rules (a
   * permanent Bomb bomb, Phase Shift permanent/readiness/active phase, the
   * single-use Teleport's ready-or-recharging warp, Magnet/Mineral Scoop timed
   * or permanent).
   */
  private _buildPowerUpRows(): HUDEntry[] {
    const reg = this._registry;
    if (!reg) return [];
    const rows: HUDEntry[] = [];
    const state = this._slotState();
    for (const id of POWER_UP_LEVEL_IDS) {
      if (id === 'extra_life') continue; // lives are shown by the dedicated counter
      // A kind that holds a slot always gets a row, even when the
      // pre-existing visibility rule hides it (a temporary one-shot such as
      // Orbital Strike): otherwise the list would under-report the loadout
      // (tick 4540 of the RCA recording).
      const heldByModel = state !== null && state.heldIds.has(id);
      if (!this._isPowerUpRowVisible(id) && !heldByModel) continue;
      const entry = getPowerUpById(id);
      // An owned consumable holds level 0 (a hold-full reward adds a charge,
      // never a level — parent AH-0MVTQMREN009DSFW AC1); it is displayed at
      // its base level 1 so the row still reads as a levelled item.
      const level = Math.max(1, reg.powerUpLevel(id));
      const remaining = this._valueWindowRemaining(id);
      const temporary = remaining !== undefined;
      const stacks = this._powerUpStacks(id);
      const recharge = this._powerUpRecharge(id);
      const greyed = this._isPowerUpGreyed(id);
      // The ring reports the very timer the row's text reports: the value
      // column's `Ns` window (expiring) or the label's `next in Ns` wait
      // (arriving). Deriving both from the same condition is what makes the
      // arc and the text unable to disagree (parent AC2/AC3).
      const countdown = temporary
        ? reg.powerUpTemporaryProgress(id)?.sweep
        : recharge !== undefined
          ? this._powerUpRechargeProgress(id)
          : undefined;
      // A single-use kind reads `ready` while its ability is armed
      // (AH-0MW231O8Q0095LQM): the catalogue flag decides and the registry
      // resolves the per-kind readiness, so no `id === …` branch lives here.
      const ready =
        getPowerUpById(id).singleUse === true && reg.isSingleUseReady(id);
      const marker = state ? this._slotMarker(id, state) : undefined;
      rows.push({
        id,
        name: entry.name,
        label: buildHUDLabel(entry.name, level, stacks, recharge, ready),
        icon: entry.id,
        value: formatHUDValue(temporary, remaining),
        level,
        temporary,
        greyed,
        slotCounted: state ? isSlotCountedHeldKind(id, state) : true,
        ...(stacks !== undefined ? { stacks } : {}),
        ...(recharge !== undefined ? { recharge } : {}),
        ...(countdown !== undefined ? { countdown } : {}),
        ...(marker !== undefined ? { marker } : {}),
      });
    }
    return rows;
  }

  /**
   * The non-slot marker for a rendered row, or `undefined` when the kind
   * holds a slot. Derived from the shared model, never from row knowledge:
   *
   * - exempt entries (`availableWhenSlotsFull`) → "always available";
   * - anything else held-only by a consumable outside the loadout (a pooled
   *   consumable charge kept alive after its window expired, or a single-use
   *   kind's ready-or-recharging activation) → "charges only".
   */
  private _slotMarker(
    id: PowerUpId,
    state: PowerUpSlotState,
  ): string | undefined {
    if (isSlotCountedHeldKind(id, state)) return undefined;
    return getPowerUpById(id).availableWhenSlotsFull === true
      ? SLOT_MARKER_ALWAYS_AVAILABLE
      : SLOT_MARKER_CHARGES_ONLY;
  }

  /** Whether a power-up currently warrants a row (pre-existing rules). */
  private _isPowerUpRowVisible(id: PowerUpId): boolean {
    const reg = this._registry!;
    // Generalised consumable visibility (parent AH-0MVTQMREN009DSFW AC4): a
    // consumable row appears whenever the player owns it — permanently or via
    // a live pickup window — or holds a charge, so a greyed recharging pool
    // never disappears. The three absorbed-hit kinds (Shield / Force Field /
    // Thorn Field) rely on this rule for every visible state — their former
    // live-effect-window reads were retired with the charge-pool pickup model
    // (parent AH-0MVUVSW4J0009QUW AC3) — and every other kind keeps its
    // pre-existing rule below, whose live-effect reads (e.g. `isActive`) still
    // mean what they always meant for kinds with a real effect window.
    if (
      isConsumablePowerUpId(id) &&
      (this._ownsChargePool(id) || reg.consumableCharges(id) > 0)
    ) {
      return true;
    }
    switch (id) {
      case 'shield':
        // Absorbed-hit kinds are fully covered by the generalised consumable
        // rule above (ownership or charge); the former bubble-window live
        // check (`isActive('shield')`) is retired with the charge-pool pickup
        // model (parent AH-0MVUVSW4J0009QUW AC3).
        return false;
      case 'bomb':
        return reg.isBombPermanent();
      case 'speed_boost':
        return reg.isActive('speed_boost');
      case 'phase_shift':
        // A live phase boundary keeps its row; ownership and single-use
        // readiness are handled by the consumable rule above
        // (AH-0MW6O1690007P2SL).
        return reg.isActive('phase_shift');
      case 'teleport':
        // A single-use kind (parent AH-0MVY096RT006QMF4) has no charge pool:
        // permanent ownership or a live pickup level keeps its row alive
        // through the generalised consumable rule above, so no Teleport
        // branch is needed here (asserted, never special-cased —
        // AH-0MW231O8Q0095LQM AC4).
        return false;
      case 'magnet':
        return reg.isMagnetActive();
      case 'mineral_scoop':
        return reg.isScoopActive() || reg.scoopStacks() > 0;
      case 'smart_bomb':
        // A permanent (hold-full) Smart Bomb is a run-scoped active effect; a
        // field pickup is a one-shot and leaves no row (AH-0MV1BIWP9003EHRQ).
        return reg.isSmartBombPermanent();
      case 'force_field':
        // Absorbed-hit kinds are fully covered by the generalised consumable
        // rule above (ownership or charge); the former reflect-bubble
        // live-window check (`isForceFieldActive`) is retired with the
        // charge-pool pickup model (parent AH-0MVUVSW4J0009QUW AC3).
        return false;
      case 'mystery_ufo':
        // The Mystery UFO is a visible collector drone with no timed effect of
        // its own; ownership (a hold-full charge grant or a field-pickup
        // level) keeps its row visible through the consumable rule above, and
        // the row renders the effective level and the window countdown or ∞
        // (AH-0MV9G113S009B37I, parent AH-0MVTQMREN009DSFW AC1).
        return false;
      case 'frenzy':
      case 'chrono':
      case 'salvage':
        // Timed net-new power-ups (AH-0MVCRC1Q0007JAV1): show the row while
        // their window is active, so the player can read the countdown.
        return reg.isActive(id);
      case 'thorns':
        // Absorbed-hit kinds are fully covered by the generalised consumable
        // rule above (ownership or charge); the former ram-window live check
        // (`isActive('thorns')`) is retired with the charge-pool pickup model
        // (parent AH-0MVUVSW4J0009QUW AC3).
        return false;
      case 'strike':
        // Orbital Strike: a permanent bolt is a run-scoped active effect; a
        // field pickup is a one-shot and leaves no row (mirrors Smart Bomb).
        return reg.isStrikePermanent();
      case 'mining_laser':
        // Mining Laser (AH-0MW9QMRC7007HVHQ): show the row whenever the laser
        // is cutting — a live field-pickup window (countdown value) or the
        // permanent hold-full grant (∞ value). Silent/no-op states leave no
        // row, mirroring the strike/smart-bomb permanent kinds.
        return reg.isMiningLaserActive();
      default:
        return false;
    }
  }

  /**
   * Consumable charge count for a power-up (appended to the label), or
   * `undefined` when the level alone conveys the state. A zero count is never
   * surfaced (` ×0` is never rendered — parent AC1).
   *
   * Every consumable reads the shared pool through its per-kind projection:
   * the budget accessors (`shieldAbsorptionsRemaining`, `thornsRemaining`,
   * `forceFieldRemaining`) report the pooled charges for every acquisition
   * path — a field pickup grants exactly one charge and opens no effect
   * window under the absorbed-hit model (parent AH-0MVUVSW4J0009QUW), so the
   * pool is never misread from a parallel window counter. Phase Shift and
   * Mystery UFO surface their pooled count; the single-use kinds (Teleport,
   * Phase Shift) surface no count at all (parent AH-0MVY096RT006QMF4 /
   * AH-0MW6O1690007P2SL), and kinds without a pool surface nothing.
   *
   * Non-consumable kinds surface no count (their level alone is the state).
   */
  private _powerUpStacks(id: PowerUpId): number | undefined {
    if (!isConsumablePowerUpId(id)) return undefined;
    // The catalogue `singleUse` flag decides, never an `id === 'teleport'`
    // branch: a single-use kind has no stored count to surface
    // (AH-0MW231O8Q0095LQM AC5).
    if (getPowerUpById(id).singleUse === true) return undefined;
    return this._consumableCharges(id) || undefined;
  }

  /**
   * Charges (or the live field-pickup budget) a consumable row surfaces — the
   * one reading used by both the ` ×N` label and the empty-pool grey-out, so
   * the two can never disagree.
   */
  private _consumableCharges(id: PowerUpId): number {
    const reg = this._registry!;
    switch (id) {
      case 'shield':
        return reg.shieldAbsorptionsRemaining();
      case 'thorns':
        return reg.thornsRemaining();
      case 'force_field':
        return reg.forceFieldRemaining();
      default:
        // Mystery UFO: the pool is the whole budget. Phase Shift and
        // Teleport are **single-use**, so they bank no charges — their rows
        // read the readiness flag and countdown instead
        // (parent AH-0MW6O1690007P2SL / AH-0MVY096RT006QMF4).
        return reg.consumableCharges(id);
    }
  }

  /**
   * Seconds for the value-column window countdown while a temporary level-up
   * window is open, or `undefined` when the row renders the ∞ glyph.
   *
   * The three absorbed-hit kinds (the `regenRequiresOwnership` consumables —
   * Shield, Thorn Field, Force Field) never render a window countdown: a
   * field pickup opens only a temporary-**level** window while the effect is
   * the granted charge pool, so a `Ns` value would promise a timed cover the
   * pool alone cannot honour (parent AH-0MVUVSW4J0009QUW AC3). Every other
   * kind keeps the parent's live countdown-while-open rule
   * (AH-0MVTQMREN009DSFW AC4).
   */
  private _valueWindowRemaining(id: PowerUpId): number | undefined {
    if (getPowerUpById(id).regenRequiresOwnership === true) return undefined;
    return this._registry!.powerUpTemporaryRemaining(id);
  }

  /**
   * Seconds until the next regenerating charge for a recharging consumable, or
   * `undefined` when nothing is owed (parent AH-0MVTQMREN009DSFW AC4). Every
   * consumable reads its regeneration countdown from the shared registry
   * accessors — no countdown while the pool is full, and only a live (`> 0`)
   * timer is ever reported, so the label never shows a stalled `next in 0s`.
   * A pickup-only charge of the absorbed-hit kinds opens no timer (the
   * `regenRequiresOwnership` ceiling), so their row never renders a countdown
   * it cannot honour (parent AH-0MVUVSW4J0009QUW AC3).
   *
   * The permanent Orbital Strike row also carries a countdown to its next bolt
   * (AH-0MVS2T40T006QL7H). The registry owns every clock; the HUD only
   * projects it through the same `next in Ns` label formatter, so there is one
   * formatting path.
   */
  private _powerUpRecharge(id: PowerUpId): number | undefined {
    const reg = this._registry!;
    switch (id) {
      case 'strike':
        // `undefined` when no permanent strike is armed (field pickup: no row)
        // or a bolt is latched/landing, so the label never shows a stalled or
        // negative countdown.
        return reg.strikeNextBoltSeconds();
      default:
        // A **single-use** kind (Teleport, Phase Shift) has no pool: its
        // countdown is the readiness clock in the level store (parent
        // AH-0MVY096RT006QMF4 / AH-0MW6O1690007P2SL).
        if (getPowerUpById(id).singleUse === true) {
          return reg.singleUseRechargeRemaining(id) || undefined;
        }
        // Every pooled consumable regenerates through the shared pool clock —
        // the Thorn Field special case that predated the charge pool is
        // retired (parent AH-0MVUVSW4J0009QUW AC3):
        // `thornsRechargeRemaining()` is exactly this projection, and a
        // pickup-only charge opens no timer.
        return isConsumablePowerUpId(id)
          ? reg.consumableRechargeRemaining(id)
          : undefined;
    }
  }

  /**
   * The ring sweep that pairs with {@link _powerUpRecharge}: the soonest
   * arriving countdown the `next in Ns` label reports, for the same kinds and
   * under the same "is anything owed" rules. Kept as one mirror of the text
   * path (one switch, one set of guards) so the icon and the label can never
   * disagree about *whether* a countdown is live; the arithmetic itself lives
   * in the shared seam / registry projections, never here
   * (parent AH-0MVZ8YQQV006Q09W AC1/AC2).
   */
  private _powerUpRechargeProgress(id: PowerUpId): number | undefined {
    const reg = this._registry!;
    switch (id) {
      case 'strike':
        // The permanent cadence: `strikeProgress` is null while no strike is
        // armed or a bolt is latched, exactly when `strikeNextBoltSeconds`
        // reports nothing.
        return reg.strikeProgress()?.sweep;
      default:
        // A **single-use** kind (Teleport, Phase Shift) reads its readiness
        // clock.
        if (getPowerUpById(id).singleUse === true) {
          return reg.singleUseRechargeProgress(id)?.sweep;
        }
        return isConsumablePowerUpId(id)
          ? reg.consumableRechargeProgress(id)?.sweep
          : undefined;
    }
  }

  /**
   * Whether the player **owns** a consumable's charge pool this run — the
   * hold-full ownership flag and a field-pickup level both count, while a
   * never-collected kind does not. Used to keep an owned-but-empty pool
   * visible (greyed) instead of hiding it (AH-0MV82I97Y007MB6M), generalised
   * from the Phase Shift / Teleport pair to the whole catalogue consumable set
   * (parent AH-0MVTQMREN009DSFW AC4) — no per-kind special case.
   */
  private _ownsChargePool(id: PowerUpId): boolean {
    if (!isConsumablePowerUpId(id)) return false;
    // A consumable hold-full reward never raises the level (parent
    // AH-0MVTQMREN009DSFW AC1): ownership is the per-kind flag, so an owned
    // kind stays visible (greyed) while its empty pool regenerates.
    return (
      this._registry!.isConsumableOwned(id) ||
      this._registry!.powerUpLevel(id) > 0
    );
  }

  /**
   * Whether a row should render greyed-out/inactive: the player owns the
   * consumable but has zero available charges (AH-0MV82I97Y007MB6M, generalised
   * to every consumable by parent AH-0MVTQMREN009DSFW AC4). The check reads the
   * same charge projection the label uses, so a live field-pickup budget can
   * never grey a row that still has charges. Non-consumable rows are never
   * greyed.
   */
  private _isPowerUpGreyed(id: PowerUpId): boolean {
    if (!this._ownsChargePool(id)) return false;
    // A **single-use** kind (Teleport, Phase Shift) has no charge count to
    // read: it is available while ready and unavailable while its one
    // recharge timer runs (parent AH-0MVY096RT006QMF4 / AH-0MW6O1690007P2SL).
    if (getPowerUpById(id).singleUse === true) {
      return !this._registry!.isSingleUseReady(id);
    }
    return this._consumableCharges(id) === 0;
  }

  // ── Test accessors (public model) ─────────────────────────────────

  /** Current display rows (one merged entry per power-up/weapon). */
  getRows(): HUDEntry[] {
    return [...this._rows];
  }

  /**
   * The slot budget the HUD displays, from the shared model only: `used` is
   * `resolvePlayerSlotState(...).used` and `cap` is the deployed cap the slot
   * state carries (the base {@link POWER_UP_SLOT_CAP} unless a bay hull raised
   * it — AH-0MY7ZD3S5007H4HE).
   * Inert (`0/6`) when no provider is wired or no player exists yet.
   */
  getSlotBudget(): { used: number; cap: number } {
    const state = this._slotState();
    return { used: state?.used ?? 0, cap: state?.cap ?? POWER_UP_SLOT_CAP };
  }

  /** Rendered slot-budget text (e.g. `Loadout 5/6`), empty when inert. */
  getSlotBudgetLabel(): string {
    return this._budgetLabel.text;
  }

  /**
   * Every rendered loadout row (power-ups **and** weapons) with its slot
   * classification, so a non-slot row is marked rather than silently counted
   * as equipped (AH-0MVVJRRN10038VFR AC2).
   */
  getLoadoutRows(): Array<{
    id: string;
    label: string;
    slotCounted: boolean;
    group: 'loadout' | 'non-slot';
    marker?: string;
    /** Countdown ring fill (`[0, 1]`), absent when nothing is counting down. */
    countdown?: number;
  }> {
    const state = this._slotState();
    const groupOf = (slotCounted: boolean): 'loadout' | 'non-slot' =>
      slotCounted ? 'loadout' : 'non-slot';
    const rows = [
      ...this._rows.map((row) => ({
        id: row.id,
        label: row.label,
        slotCounted: row.slotCounted ?? true,
        group: groupOf(row.slotCounted ?? true),
        ...(row.marker !== undefined ? { marker: row.marker } : {}),
        ...(row.countdown !== undefined ? { countdown: row.countdown } : {}),
      })),
      ...this._weaponRows.map((row) => {
        const slotCounted = state
          ? isSlotCountedHeldKind(row.id, state)
          : true;
        return {
          id: row.id,
          label: row.label,
          slotCounted,
          group: groupOf(slotCounted),
          ...(row.countdown !== undefined ? { countdown: row.countdown } : {}),
        };
      }),
    ];
    // Mirror the rendered grouping: the contiguous loadout list first, then the
    // non-slot rows (AH-0MVVF0POV001JNKX).
    return [
      ...rows.filter((row) => row.group === 'loadout'),
      ...rows.filter((row) => row.group === 'non-slot'),
    ];
  }

  /** Current lives value from the registry (0 when unattached). */
  getLivesValue(): number {
    return this._registry?.lives() ?? 0;
  }

  /** Rendered lives label text (e.g. "Lives: 3"). */
  getLivesLabel(): string {
    return this._livesLabel.text;
  }

  // ── Weapon row rendering ──────────────────────────────────────────

  /**
   * Plans one weapon display row (icon + name + value).
   *
   * The label (run-scoped **effective** level, permanent + temporary) and the
   * value (countdown while a temporary field-pickup window is active, else
   * `∞`, AH-0MUX802450085VZZ) are resolved here so the row signature and the
   * rendered text come from one computation (AH-0MVXV0FFJ0066EC8).
   */
  private _weaponRowPlan(
    weapon: WeaponEffect,
    row: number,
    slotCounted: boolean,
  ): HudRowPlan {
    const level = this._getWeaponLevel?.(weapon.weaponId) ?? 0;
    const temporary = weapon.tempWindow === true;
    // A live field-pickup window drains the ring from complete: the row's own
    // captured `duration` is the span (never a hard-coded TTL), and the sweep
    // comes from the one shared seam. A permanent weapon with no window has
    // nothing counting down, so it draws no ring (parent AC3/AC4).
    const countdown = temporary
      ? resolveCountdownSweep({
          remaining: weapon.remaining,
          total: weapon.duration,
          mode: 'expiring',
        })
      : undefined;
    return {
      kind: 'weapon',
      weapon,
      row,
      slotCounted,
      label: `${WEAPON_ROW_PREFIX}${weapon.weaponId} Lvl ${level}`,
      value: formatHUDValue(temporary, weapon.remaining),
      ...(countdown !== undefined ? { countdown } : {}),
    };
  }

  /** Builds one planned weapon display row (icon + name + value). */
  private _addWeaponRow(
    spec: Extract<HudRowPlan, { kind: 'weapon' }>,
  ): void {
    const y = this._rowY(spec.row);
    const iconY = y + ROW_HEIGHT / 2;

    // Weapon icon (shares its Graphics with the countdown ring, mirroring the
    // power-up rows).
    const icon = new Phaser.GameObjects.Graphics(this.scene);
    const glyph = (): void =>
      drawWeaponIcon(
        icon,
        spec.weapon.weaponId as WeaponDropIconId,
        ICON_X,
        iconY,
        8,
      );
    glyph();

    const name = new Phaser.GameObjects.Text(
      this.scene,
      NAME_X,
      y + ROW_HEIGHT * 0.25,
      spec.label,
      TEXT_STYLE,
    );

    const value = new Phaser.GameObjects.Text(
      this.scene,
      VALUE_X,
      y + ROW_HEIGHT * 0.25,
      spec.value,
      TEXT_STYLE,
    );

    this.add([icon, name, value]);
    this._rowObjects.push(icon, name, value);
    if (!spec.slotCounted) {
      // A weapon row that holds no slot (only reachable outside the shipped
      // wiring) recedes like the power-up non-slot rows.
      icon.setAlpha(NON_SLOT_ROW_ALPHA);
      name.setAlpha(NON_SLOT_ROW_ALPHA);
      value.setAlpha(NON_SLOT_ROW_ALPHA);
    }

    // A live field-pickup window draws the draining ring in the weapon's own
    // palette colour; a permanent weapon row draws none (parent AC3/AC4).
    const ringColour = weaponIconColour(
      spec.weapon.weaponId as WeaponDropIconId,
    );
    this._registerCountdownRing(spec.countdown, (fraction) => {
      glyph();
      drawCountdownRing(icon, ICON_X, iconY, fraction, ringColour);
    });
  }
}
