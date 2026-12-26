/**
 * Hangar screen — the shared, pure model plus the one renderer used by the
 * game's hangar scene and by `GymHangar` (AH-0MVUXC1X6007KAG1, part of
 * **Build Candidate D — Hangar War**).
 *
 * Design of record: `docs/OUTER_LOOP_CANDIDATES.md` Candidate D § UI / scene
 * surface — "the hangar screen (Candidate B's unlock tree) … a deployment /
 * hull-and-loadout selector on the way into a hex". Two rules shape this
 * module:
 *
 * - **No purchase logic in scene code.** Every decision (what is owned, gated,
 *   unaffordable; what is buyable; what equips) comes from the pure economy
 *   module (`src/core/hangarWar/hangarEconomy.ts`) and the catalogue
 *   (`src/data/hangarCatalogue.ts`). This module only *presents* those
 *   decisions and applies them through the shared pure updaters
 *   ({@link purchaseHangarEntry}, {@link upgradeHangarKind},
 *   {@link equipHangarHull}, {@link toggleHangarWeapon}), which return a fresh
 *   payload.
 * - **An owned level-bearing row is an upgrade row, not a dead `OWNED` one.**
 *   A weapon the fleet owns shows the level the purchase would **reach**
 *   (`LV <current + 1>/<max>`) and the priced next-level action
 *   (`UPGRADE · 100 min`), visibly disabled with its price and shortfall when
 *   the fleet cannot pay and `MAX` at the purchase ceiling
 *   `MAX_PERMANENT_LEVEL` (`LV <max>/<max> — MAX` — AH-0MX2GVWG600317PY). A
 *   **grant-raised** level above the purchase ladder (a hex-grant repeat, up
 *   to the campaign `MAX_LEVEL` storage bound, AH-0MXWT7FDM000Q2DH) has no
 *   purchasable denominator: the capped row shows the held level alone
 *   (`LV <held> — MAX`), never a mismatched `LV <held>/<max>`. The
 *   deployment selector's `LOADOUT` weapon rows, the
 *   surface where a weapon is toggled in and out of the next deployment, carry
 *   the weapon's **current** permanent level (`LOADOUT Spread LV 1 —
 *   EQUIPPED`); the right-hand `BUILD` list's plan-owned weapon rows carry the
 *   same bought level beside their per-sortie price (`BUILD Cluster Missile LV
 *   1 — 80 min`, AH-0MXB1JDJH006S9YM); both surfaces read the one economy
 *   lookup (`currentUpgradeLevel`), never a second copy, and their centre
 *   detail lines state the identical `Permanent level <n>/<max>`. The price,
 *   cap and affordability verdicts are the economy's own pure upgrade rule
 *   (`costToUpgrade`/`buyUpgrade`, parent AH-0MWHW4ALS0039JFU — this item
 *   AH-0MWI5AK1E008HDHH); every non-upgradeable row (a hull, a modifier, a consumable, a field-pickup-only
 *   kind, and any row the fleet does not own) renders byte-identically to
 *   before. The renderer stays kind-agnostic, so a power-up level row renders
 *   the same affordance once one exists (power-up purchases seed it —
 *   AH-0MWKT12BT001106T).
 * - **The deployment is a launch, not a loadout rule.** The ▶ DEPLOY row is
 *   built from the same pure deployment payload builder the game's scene
 *   hands to `PlayScene` (`./hangarDeployment`), so the hull, starting
 *   weapons, modifiers and hex-aggression difficulty shown on the screen are
 *   exactly the ones a deployment carries (AH-0MVUXC2DD003HN0I).
 * - **The screen is target-aware (AH-0MWMT4QXF0095CBN).** When the player
 *   arrives from a chosen hex, an optional `targetHexId` is threaded into the
 *   same deployment builder, so the `▶ DEPLOY` row and the published
 *   {@link HangarBossIntel} describe **exactly** the hex the launch attacks.
 *   The intel comes from the shared generated ring definitions
 *   (the seed-aware generator, or an injectable `definitions` override), never a scene-local copy; an unknown/undefined hex publishes
 *   an explicit unknown fallback instead of throwing. Every weapon row
 *   (the loadout selector and the unlock tree's weapon entries) also carries
 *   its {@link BossMatchup} against that boss, resolved by the F1 pure rule
 *   (`src/core/hangarWar/weaponMatchup.ts`) — **display only**, never a combat
 *   rule (parent assumption A7; AH-0MWL5376H001WJFZ owns the mechanics). The
 *   verdict is always paired with a glyph tag (`▲ EFFECTIVE` / `▼ RESISTED`),
 *   so it is readable without colour (repo CVD policy). The strong/weak
 *   **colour and backing tint** follow the row's **own available action**
 *   rather than the verdict alone (AH-0MWOQSV7P002IC5Y): a `buyable` purchase
 *   and an `upgradable` upgrade are highlighted, every `LOADOUT` option is
 *   highlighted (equipping it is always available), and an `unaffordable` /
 *   `gated` / `upgrade-unaffordable` / `capped` row stays an ordinary row that
 *   keeps its `▲`/`▼` tag, price and shortfall. The decision is published as
 *   `matchupHighlighted` model data, never derived at render time, so a
 *   read-only render (the gym) reports every row non-actionable yet still shows
 *   the game's highlight.
 * - **One screen code path.** {@link buildHangarScreenModel} and
 *   {@link renderHangarScreen} are used by the shipped `HangarScene` *and* by
 *   the `GymHangar` parity scene (which renders the same model read-only), so
 *   the gym can never drift from the game (AGENTS.md gym↔game parity,
 *   `docs/GYM_PARITY.md`). The target-aware intel and the matchup marks are
 *   part of that model, so the gym renders the identical `TARGET INTEL` block
 *   and `▲ EFFECTIVE` / `▼ RESISTED` marks read-only
 *   (AH-0MWMT4STK001PSK4).
 * - **The screen is framed and self-describing (AH-0MWW5JJLV000SK95).** Every
 *   group of information lives in a bounded, headed, hairline-framed panel from
 *   the shared hex-map design language (`./sectionPanel`): `TARGET INTEL` and
 *   the `UNLOCKS` tree left, the new `OPTION DETAIL` panel centre, the
 *   `DEPLOYMENT SELECTOR` right, and the fixed buildout / restart / map /
 *   deploy rows in one framed `ACTIONS` block. The rects are one table
 *   ({@link HANGAR_SECTION_RECTS}) published on the view as a `sections`
 *   registry. The centre panel follows the focused row (keyboard or pointer)
 *   and shows its catalogue `description`, kind-specific facts and economy
 *   verdict — or, with no row focused, the deployment summary — through the
 *   pure {@link buildHangarDetail} builder, so the content is model data (the
 *   gym renders the identical panel) and never a render-time rule.
 * - **Both columns scroll when the roster outgrows the screen.** The unlock
 *   tree (AH-0MWWI3ONJ004QRR9) and the right-hand hull/loadout/modifier/
 *   saved-build column (AH-0MWWRQ8PX0088NQR) share one window rule
 *   ({@link hangarWindowMax}) and the same keyboard/pointer affordances, so a
 *   veteran roster can never hide a row behind the fixed deploy block.
 * - **An empty loadout is auto-fitted on open; the button is the explicit
 *   path** (AH-0MWOWEPO2004B0MR, documented by AH-0MWOWEYZQ006IR9T). The
 *   shared boss-aware selector (`selectAutoLoadout` via `applyAutoLoadout`)
 *   is the one selection rule, consumed here and by `GymHangar`. The
 *   `HangarScene` auto-fits it when the loadout is at its shipped default —
 *   exactly an empty `activeLoadout.startingWeapons`
 *   (`isDefaultHangarLoadout`), never "the selector found no strong weapon" —
 *   so a hand-picked loadout is never silently rewritten; the
 *   `⚡ APPLY SUGGESTED BUILDOUT` row (`buildHangarBuildoutRow`) is the one
 *   control that replaces it, on demand. The gym renders that same row
 *   read-only from the same model.
 * - **A weapon row explains itself in the centre `OPTION DETAIL` panel**
 *   (AH-0MX4WT5LB0015OZG). The panel's weapon lines come from the pure
 *   {@link buildHangarWeaponDetail} model, split by
 *   {@link HangarWeaponDetailSide}: the **purchase** side (the `BUY` and
 *   `UPGRADE` rows) lists one line per upgrade variable whose displayed value
 *   really changes on the next level (`from → to`), and a capped row states
 *   there is no further level; the **equipped** side (the `LOADOUT` rows)
 *   describes what the weapon does at its current permanent level (its cadence
 *   plus its `bounce`/`splits`/`orbit`/`aoe`/`hitscan` capability
 *   descriptors) and never pitches the next one. The summary is the catalogue
 *   entry's `name`/`description` and every line is derived from the resolved
 *   level maths, with `WEAPON_UPGRADE_SPECS` supplying the labels — **no new
 *   hand-written weapon copy is introduced**. The detail is **presentation
 *   only**: it changes no purchase rule, price, level or resolver, and the
 *   read-only `GymHangar` reads the identical panel content from the same
 *   model. There is **no tooltip overlay**: the centre panel is the single
 *   surface, following the focused or hovered row.
 *
 * The screen's two navigation/state rows — `⌗ HEX MAP` and the destructive
 * `⟲ RESTART WAR` reset — are built here too. The restart row is a two-step
 * confirm: {@link buildHangarRestartRow} renders the idle/armed label, the pure
 * {@link advanceRestartConfirm} state machine decides arm/confirm/disarm, and
 * {@link restartHangarWar} returns the fresh starting-position payload
 * (preserving `bestScore`) that the scene persists (AH-0MW8F7NH1002PQE3).
 *
 * Everything in {@link buildHangarScreenModel} and the payload updaters is
 * pure and total, so the tree, the disabled states and the attract-bot answer
 * are table-testable without booting a scene.
 *
 * @module src/scenes/hangarWar/hangarScreen
 */

import Phaser from 'phaser';

import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import {
  HANGAR_CATALOGUE,
  STARTER_WEAPON_ID,
  isPurchasableEntry,
  type HangarEntry,
  type HangarEntryKind,
  type HangarPrice,
  type ModifierEffect,
} from '../../data/hangarCatalogue';
import {
  selectAutoLoadout,
  type AutoLoadoutSuggestion,
} from '../../core/hangarWar/hangarAutoLoadout';
import { EVOLUTION_MIN_HALF_LEVEL } from '../../utils/weaponEvolutions';
import {
  applySavedBuild,
  buy,
  canBuy,
  canEquipWeapon,
  captureShipBuild,
  cheapestUsefulUnlock,
  costToUpgrade,
  currentUpgradeLevel,
  equipHull,
  equipLoadout,
  equipPrice,
  equipWeapon,
  unequipWeapon,
  findHangarEntry,
  hangarPermanentLevels,
  MAX_PERMANENT_LEVEL,
  MAX_SAVED_BUILD_NAME_LENGTH,
  ownedLevelBearingPowerUpLevels,
  ownsEntry,
  ownsPlan,
  resolveActiveHull,
  resolveActiveLoadout,
  type EvolutionPrerequisite,
  type SavedBuildRefusalReason,
  type SavedBuildShortfall,
  type UpgradeRefusal,
} from '../../core/hangarWar/hangarEconomy';
import {
  buildUpgradeRow,
  type UpgradeVerdict,
} from '../../core/hangarWar/upgradeShared';
import {
  buyHangarUpgrade,
  createDefaultPayload,
} from '../../core/hangarWar/hangarWarStore';
import type {
  HangarLoadout,
  HangarWarPayload,
  HexRingState,
} from '../../core/hangarWar/types';
import {
  admittedDeploymentDropIds,
  buildHangarDeployment,
  type HangarWarDeployment,
} from './hangarDeployment';
import { FocusManager } from '../../utils/focusManager';
import {
  ringDefinitionsFor,
  type HexRingDefinition,
} from '../../core/hangarWar/hexRing';
import {
  resolveBossMatchup,
  type BossMatchup,
  type MatchupDefinition,
} from '../../core/hangarWar/weaponMatchup';
import {
  MATCHUP_GLYPHS,
  buildAuthoredVerdictLookup,
  matchupGlyphFor,
  resolveHexMatchup,
  type MatchupGlyph,
} from '../../core/hangarWar/hexMatchup';
import { capDropIdsToSlotPool } from '../../powerups/slots';
import { POWER_UP_CATALOGUE } from '../../powerups/types';
import {
  diffWeaponLevelVariables,
  euclideanOnsetsPerBeat,
  resolveWeaponDefinition,
  resolveWeaponPattern,
  UPGRADE_VARIABLES,
  WEAPON_UPGRADE_SPECS,
  type WeaponLevelStats,
  type WeaponUpgradeVariable,
} from '../../utils/weaponLevels';
import type { WeaponDefinition, WeaponId } from '../../utils/weapons';
import {
  drawSectionFrame,
  drawSectionPanel,
  sectionBodyHeight,
  sectionBodyWidth,
  sectionBodyX,
  sectionBodyY,
  wrappedLineCount,
  type SectionRect,
} from './sectionPanel';

/** Title rendered by the hangar screen (asserted by tests). */
export const HANGAR_SCREEN_TITLE = 'HANGAR WAR';

/** Bottom hint line advertising the shared keyboard controls. */
export const HANGAR_SCREEN_HINT =
  'tab/arrows move · enter/space select · ESC returns to the menu';

/**
 * A hangar row's state — the economy's verdict, presented.
 *
 * The first four are the purchase branch's verdicts (`canBuy`), unchanged. The
 * last three are the **owned-row upgrade affordance** (parent
 * AH-0MWHW4ALS0039JFU AC3): an owned level-bearing kind shows its current
 * permanent level and the price of the next one, and the same three-way
 * disabled vocabulary the purchase rows use — buyable (`upgradable`),
 * cannot-afford-it (`upgrade-unaffordable`) and no-further-level (`capped`).
 *
 * `'prerequisite'` is the evolution gate (AH-0MX4WTJVP009TPT5 AC2): a weapon
 * fusion whose halves are unowned or below `EVOLUTION_MIN_HALF_LEVEL`. Its
 * label names the missing half and level (`NEED ricochet LV 2`), not a generic
 * "locked".
 */
export type HangarUnlockState =
  | 'owned'
  | 'gated'
  | 'prerequisite'
  | 'unaffordable'
  | 'buyable'
  | 'upgradable'
  | 'upgrade-unaffordable'
  | 'capped';

/**
 * The `⟲ RESTART WAR` confirmation row: the player-facing restart control.
 *
 * Built by {@link buildHangarRestartRow} and presented as the last row on the
 * hangar screen — the second bottom-row slot, beneath DEPLOY and the HEX MAP
 * (AH-0MW8F7NH1002PQE3). The armed/idle label lives in this interface; the
 * scene owns the arming state and timer.
 */
export interface HangarRestartRow {
  /** Row key (`restart`). */
  key: 'restart';
  /** Full row text as rendered (`⟲ RESTART WAR` or `⚠ PRESS AGAIN TO CONFIRM`). */
  label: string;
  /** True only when the row can be activated (handler provided and idle or armed). */
  actionable: boolean;
}

/** Row key of the hangar's restart row. */
export const RESTART_ROW_KEY = 'restart';

/**
 * Two-step confirm timeout in milliseconds.
 *
 * After the first activation the row shows `⚠ PRESS AGAIN TO CONFIRM` and
 * auto-reverts to idle after this duration, so a stray Enter can never reset
 * the war (AH-0MW8F7NH1002PQE3).
 */
export const RESTART_CONFIRM_TIMEOUT_MS = 5000;

/** One row of the unlock tree. */
export interface HangarUnlockRow {
  /** Row key (`buy:<entryId>`), unique within the screen. */
  key: string;
  /** Catalogue entry id (also the id persisted in the hangar's owned sets). */
  id: string;
  /** What kind of unlock it is. */
  kind: HangarEntryKind;
  /** Display name from the catalogue. */
  name: string;
  /** Rendered price (`FREE` for the starting kit). */
  priceLabel: string;
  /** The economy's verdict for this entry right now. */
  state: HangarUnlockState;
  /**
   * Shown verb/state (`BUY`, `OWNED`, `RING 2`, `NEED 40 min`, `UPGRADE ·
   * 100 min`, `MAX`).
   */
  actionLabel: string;
  /** Full row text as rendered. */
  label: string;
  /** True only when the row can be activated right now (buy **or** upgrade). */
  actionable: boolean;
  /**
   * The kind's current permanent level, for an owned level-bearing row (the
   * upgrade affordance); `null` on every other row.
   */
  level: number | null;
  /** The shared permanent-level ceiling on an upgrade row; `null` elsewhere. */
  maxLevel: number | null;
  /**
   * The rendered price of the next permanent level (`100 min`), or `null` when
   * there is no next level to price (a `capped` row, or no upgrade at all).
   */
  upgradePriceLabel: string | null;
  /**
   * This weapon's display verdict against the target boss (`strong` when the
   * boss is weak against it, `weak` when the boss resists it); `null` on every
   * non-weapon row, which keeps its existing rendering (AH-0MWMT4QXF0095CBN).
   */
  matchup: BossMatchup | null;
  /**
   * Whether {@link matchup} is **highlighted** on this row — the strong/weak
   * colour and backing tint (AH-0MWOQSV7P002IC5Y).
   *
   * True only when the row's **own** action is available right now: a
   * `buyable` purchase row or an `upgradable` upgrade row. An
   * `unaffordable` / `gated` / `upgrade-unaffordable` / `capped` row renders as
   * an ordinary (disabled) row and keeps only the non-colour `▲`/`▼` marker,
   * so the screen never recommends an action the player cannot take. The
   * decision lives here, in the model, rather than at render time: a read-only
   * render (the gym) reports every row non-actionable, so keying the highlight
   * off `actionable` would silently blank every mark there.
   */
  matchupHighlighted: boolean;
}

/** One hull option in the deployment selector. */
export interface HangarHullOption {
  /** Row key (`hull:<hullId>`). */
  key: string;
  /** Hull id. */
  id: string;
  /** Display name from the catalogue. */
  name: string;
  /** Whether this hull is the equipped one. */
  equipped: boolean;
  /** Full row text as rendered. */
  label: string;
  /** True when selecting this hull would change the deployment. */
  actionable: boolean;
}

/** One starting-weapon option in the deployment selector. */
export interface HangarWeaponOption {
  /** Row key (`weapon:<weaponId>`). */
  key: string;
  /** Weapon id (the catalogue entry id). */
  id: string;
  /** Display name from the catalogue. */
  name: string;
  /**
   * Whether this weapon is in the player's raw selection
   * (`activeLoadout.startingWeapons`).
   *
   * The free `LOADOUT` toggle may select **more** weapons than the six shared
   * slots can hold (the documented hangar behaviour), so this is the selection
   * fact, not the flown one.
   */
  selected: boolean;
  /**
   * Whether this weapon is in the loadout **and** survives the shared six-slot
   * trim — exactly the set the deployment grants. `equipped` therefore equals
   * "what the run flies", not merely "what the player selected"
   * (AH-0MXB390SP003VGMN, assumption A3).
   */
  equipped: boolean;
  /**
   * Selected but trimmed away by the shared six-slot cap, rendered as a
   * non-actionable `BLOCKED (SLOTS FULL)` row so the display can never silently
   * differ from the grant (mirrors `HangarPowerUpOption`).
   */
  blocked: boolean;
  /**
   * The weapon's **current** permanent level — what a deployment of it would
   * fly. Read from the one economy lookup
   * (`currentUpgradeLevel(hangarPermanentLevels(hangar), id)`), never
   * re-derived here, and never `0` for a shipped weapon (the lookup floors an
   * unupgraded kind at the base level `1`) — AH-0MX2GVWG600317PY.
   */
  level: number;
  /** Full row text as rendered. */
  label: string;
  /** True when toggling this weapon would change the loadout. */
  actionable: boolean;
  /**
   * This weapon's display verdict against the target boss (AH-0MWMT4QXF0095CBN):
   * `strong` when the boss's `weaknesses` name it, `weak` when its
   * `strengths` do, otherwise `neutral`.
   */
  matchup: BossMatchup;
  /**
   * Whether {@link matchup} is highlighted on this row. Always `true`: every
   * `LOADOUT` row is an **owned** weapon, so equipping or unequipping it is
   * always available and the recommendation can always be acted on
   * (AH-0MWOQSV7P002IC5Y assumption A3).
   */
  matchupHighlighted: boolean;
  /**
   * The shared matchup glyph for this weapon against the selected hex
   * (AH-0MWL8965R008K588): the **same** vocabulary entry the fight draws, so
   * the selector and combat cannot drift. Resolved by the one matchup rule
   * (`resolveHexMatchup` over the hex's matchup lookup), never re-derived.
   */
  matchupGlyph: MatchupGlyph;
}

/**
 * The equip verdict of one weapon row in the right-hand `BUILD` list
 * (parent AH-0MX6S3ZQ1009CRMS AC5).
 *
 * - `equipped` — the build is fitted for the next sortie;
 * - `equippable` — the plan is owned and the fleet can pay the 50 % price;
 * - `unaffordable` — the plan is owned but the fleet is short of minerals;
 * - `slots-full` — the plan is owned, but the shared six-slot trim would discard
 *   this build, so the paid shop refuses it rather than charge for it (producer
 *   decision C, AH-0MXB390SP003VGMN);
 * - `unowned` — the plan is not owned, so the weapon cannot be built yet.
 */
export type HangarEquipState =
  | 'equipped'
  | 'equippable'
  | 'unaffordable'
  | 'slots-full'
  | 'unowned';

/**
 * One weapon row in the right-hand **`BUILD`** list: build/fit a plan-owned
 * weapon for one sortie at 50 % of its plan price (parent AH-0MX6S3ZQ1009CRMS
 * AC3/AC5, parent AH-0MXB0G6V4002V0Z4 AC1).
 *
 * The left-hand plans shop sells the permanent plan; this row is the repeatable
 * per-sortie build, and it appears only while the weapon is not in `LOADOUT`. The price and shortfall are derived from the one pure equip
 * rule (`canEquipWeapon` / `equipPrice`), never re-priced here.
 */
export interface HangarEquipOption {
  /** Row key (`equip:<weaponId>`), unique within the screen. */
  key: string;
  /** The catalogue weapon entry id. */
  id: string;
  /** Display name from the catalogue. */
  name: string;
  /** The economy's verdict for building this weapon right now. */
  state: HangarEquipState;
  /** Rendered per-sortie price (`60 min`, or `FREE` for the starter plan). */
  priceLabel: string;
  /**
   * Rendered shortfall (`50 min`) when `state` is `unaffordable`; `null`
   * otherwise, so a disabled row explains exactly what is missing.
   */
  shortfallLabel: string | null;
  /**
   * The weapon plan's **current** permanent level — the level the player has
   * already bought for it. Read from the one economy lookup
   * (`currentUpgradeLevel(hangarPermanentLevels(hangar), id)`), never
   * re-derived here, and never `0` for a shipped plan (the lookup floors an
   * unupgraded kind at the base level `1`) — AH-0MXB1JDJH006S9YM.
   */
  level: number;
  /** Full row text as rendered. */
  label: string;
  /** True only when the weapon can actually be built and fitted now. */
  actionable: boolean;
}

/** One permanent-modifier option in the deployment selector. */
export interface HangarModifierOption {
  /** Row key (`modifier:<modifierId>`). */
  key: string;
  /** Modifier id (the catalogue entry id). */
  id: string;
  /** Display name from the catalogue. */
  name: string;
  /** Whether this modifier is applied to the active loadout. */
  equipped: boolean;
  /** Full row text as rendered. */
  label: string;
  /** True when toggling this modifier would change the deployment. */
  actionable: boolean;
}

/**
 * One installed power-up option in the deployment selector.
 *
 * A power-up is a permanent passive kind, not a flown slot, so its row reports
 * three facts rather than a boolean `equipped`:
 *
 * - `selected` — the kind is in the player's selection
 *   (`activeLoadout.powerUps`, or the all-owned default when absent);
 * - `equipped` — the kind is **actually installed**: it is selected *and* it
 *   survives the shared six-slot trim, which is exactly the set the run
 *   grants;
 * - `blocked` — selected but trimmed away by the cap, rendered as a
 *   non-actionable row so the display never silently differs from the grant
 *   (assumption A3).
 */
export interface HangarPowerUpOption {
  /** Row key (`power-up:<powerUpId>`). */
  key: string;
  /** Power-up id (the catalogue entry id). */
  id: string;
  /** Display name from the catalogue. */
  name: string;
  /** The permanent level the deployment grants (base `1` when unupgraded). */
  level: number;
  /** Whether the kind is in the player's selection. */
  selected: boolean;
  /** Whether the deployment actually installs the kind (selected and admitted). */
  equipped: boolean;
  /** Selected but trimmed away by the shared six-slot cap (non-actionable). */
  blocked: boolean;
  /** Full row text as rendered. */
  label: string;
  /** True when toggling this power-up would change the deployed build. */
  actionable: boolean;
}

/** The four equipment kinds that move between the `LOADOUT` and `BUILD` lists. */
export type HangarBuildKind = 'hull' | 'weapon' | 'power-up' | 'modifier';

/**
 * One row of the right-hand **`BUILD`** list: an owned item that is **not** in
 * the resolved loadout.
 *
 * The `LOADOUT` list (the `hullOptions` / `weaponOptions` / `powerUpOptions` /
 * `modifierOptions` fields) carries only what will actually fly; this list
 * carries everything else the player owns and could still fit, so the two lists
 * are complementary and no owned item appears in both (parent
 * AH-0MXB0G6V4002V0Z4 AC1). The wrapped `option` keeps the per-kind shape the
 * renderer and detail panel already understand, so a build row never invents a
 * third presentation rule for its kind.
 *
 * Membership is read once, by {@link buildHangarBuildOptions}: a hull, modifier
 * or power-up row is an owned kind that is not equipped; a weapon row is a
 * **plan-owned** kind that is not equipped, so a plan the player does not own
 * never appears in `BUILD`.
 */
export type HangarBuildOption =
  | (HangarBuildOptionBase & {
      readonly kind: 'hull';
      readonly option: HangarHullOption;
    })
  | (HangarBuildOptionBase & {
      readonly kind: 'weapon';
      readonly option: HangarEquipOption;
    })
  | (HangarBuildOptionBase & {
      readonly kind: 'power-up';
      readonly option: HangarPowerUpOption;
    })
  | (HangarBuildOptionBase & {
      readonly kind: 'modifier';
      readonly option: HangarModifierOption;
    });

/** The fields every `BUILD` row carries, whatever its kind. */
interface HangarBuildOptionBase {
  /** Row key (`build:<kind>:<id>`), unique within the screen. */
  readonly key: string;
  /** The catalogue entry id of the fitted item. */
  readonly id: string;
  /** Display name from the catalogue (or the shipped power-up name). */
  readonly name: string;
  /** Full row text as rendered. */
  readonly label: string;
  /** True when fitting this row would change the loadout. */
  readonly actionable: boolean;
}

/**
 * The primary deployment action row, built from the pure deployment payload
 * (AH-0MVUXC2DD003HN0I). It is always actionable: a fleet can always deploy,
 * even with the minimal starting kit and an empty ring.
 */
export interface HangarDeployRow {
  /** Row key (`deploy`). */
  key: 'deploy';
  /** The hex this deployment attacks, or `null` while the ring is empty. */
  hexId: string | null;
  /** The target hex's aggression (the difficulty input). */
  aggression: number;
  /** The campaign level the aggression selected. */
  startLevel: number;
  /** Full row text as rendered. */
  label: string;
  /** Always true: a deployment can always be launched. */
  actionable: boolean;
}

/**
 * The `⌗ HEX MAP` navigation row: the one click from what the player owns to
 * what the player holds.
 *
 * `HexMapScene` has carried the mirror-image `◀ HANGAR` row since
 * AH-0MVUXCAG90086LH2, but the hangar had no way back — a player entering the
 * Hangar War from the menu could only launch a blind deployment at the weakest
 * hex and never saw the ring intel the map exists to show. The design of
 * record is "the map and hangar one click apart" (GDD §8.2), so this row makes
 * that true in both directions.
 */
export interface HangarMapRow {
  /** Row key (`map`). */
  key: 'map';
  /** Full row text as rendered. */
  label: string;
  /** Always true: the map is always reachable. */
  actionable: boolean;
}

/** Row key of the hangar's navigation row to the hex map. */
export const HANGAR_MAP_ROW_KEY = 'map';

/**
 * Builds the `⌗ HEX MAP` navigation row (pure).
 *
 * The map is always reachable — it is a navigation action, not an economy one,
 * so it never depends on salvage, ring progress or ownership.
 */
export function buildHangarMapRow(): HangarMapRow {
  return {
    key: HANGAR_MAP_ROW_KEY,
    label: '⌗ HEX MAP — open the ring',
    actionable: true,
  };
}

/**
 * Builds the `⟲ RESTART WAR` reset row (pure).
 *
 * The row is always actionable: resetting is a navigation/state action, not
 * an economy one, so it never depends on salvage, ring progress or ownership.
 * The label flips to the confirm prompt once the scene arms the row. The
 * caller (`HangarScene`) owns the arming state and its timer.
 *
 * @param armed — whether the row is currently in its confirm step.
 * @returns the restart row.
 */
export function buildHangarRestartRow(armed = false): HangarRestartRow {
  return {
    key: RESTART_ROW_KEY,
    label: armed
      ? '⚠ PRESS AGAIN TO CONFIRM'
      : '⟲ RESTART WAR — start a fresh war',
    actionable: true,
  };
}

/**
 * Row key of the `⚡ APPLY SUGGESTED BUILDOUT` row — the one explicit action
 * that equips the boss-aware suggestion (parent AH-0MWOROJYT004WPSD).
 *
 * Exported as a stable key so the game, the gym and the tests can address the
 * row without spelling a string literal, exactly as the map/restart rows do.
 */
export const BUILDOUT_ROW_KEY = 'buildout';

/**
 * The `⚡ APPLY SUGGESTED BUILDOUT` row: the player-facing action that equips
 * the selector's suggestion (`suggestedLoadout`) on demand.
 *
 * The row is actionable whenever a suggestion exists — which is always, since
 * the selector is total — so a hand-picked loadout can be replaced only by a
 * deliberate activation, never silently by opening the screen
 * (producer Q1 = B). It sits in the fixed bottom-row block, directly above the
 * deployment it feeds.
 */
export interface HangarBuildoutRow {
  /** Stable row key ({@link BUILDOUT_ROW_KEY}). */
  key: string;
  /** Full row text as rendered (`⚡ APPLY SUGGESTED BUILDOUT — 3 weapons`). */
  label: string;
  /** True whenever a suggestion exists (always, for a total selector). */
  actionable: boolean;
}

/**
 * Builds the apply-suggested-buildout row (pure).
 *
 * The label states **what** it will equip (the suggested weapon count) and is
 * paired with a non-colour glyph (`⚡`), so the affordance is readable without
 * colour (repo CVD policy). The count comes from the one selector result the
 * model publishes, so the row and the applied buildout can never disagree.
 *
 * @param suggestion — the selector's published suggestion.
 * @returns the row the screen renders and focuses.
 */
export function buildHangarBuildoutRow(
  suggestion: AutoLoadoutSuggestion,
): HangarBuildoutRow {
  const count = suggestion.startingWeapons.length;
  return {
    key: BUILDOUT_ROW_KEY,
    label: `⚡ APPLY SUGGESTED BUILDOUT — ${count} weapon${count === 1 ? '' : 's'}`,
    actionable: true,
  };
}

/**
 * Whether the loadout is at its shipped default — an **empty** starting-weapon
 * selection (AH-0MWOWEF3Q008BO5J, producer Q1 = B).
 *
 * The rule is deliberately the raw persisted list, not `resolveActiveLoadout`
 * and not "the selector found no strong weapon": a hand-picked loadout whose
 * weapons are all neutral (or even resisted) is still a deliberate choice and
 * must never be auto-fitted. A modifier alone does not make a loadout
 * non-default — only starting weapons count.
 *
 * @param payload — the payload whose active loadout is inspected.
 * @returns true only when `activeLoadout.startingWeapons` is empty.
 */
export function isDefaultHangarLoadout(payload: HangarWarPayload): boolean {
  return payload.hangar.activeLoadout.startingWeapons.length === 0;
}

/** Row key of the hangar's `SAVE CURRENT BUILD` row. */
export const SAVE_BUILD_ROW_KEY = 'save-build';

/** Row key of the saved-build selector (cycles the selected build). */
export const CYCLE_BUILD_ROW_KEY = 'build:cycle';

/** The row-key builder for the selected build's verb row. */
export function savedBuildRowKey(verb: 'apply' | 'rename' | 'delete'): string {
  return `build:${verb}`;
}

/**
 * Builds the compact saved-build surface rows (pure, AH-0MWL8C6FE008G1E7).
 *
 * A **fixed** five rows regardless of how many builds exist, so an unbounded
 * list never overflows the shipped screen and every entry stays reachable:
 *
 * - `save` — capture the currently equipped ship as a new saved build;
 * - `cycle` — advance the selected index through the list (the drop-down);
 * - `apply` — purchase and equip the selected build in one action;
 * - `rename` — rename the selected build;
 * - `delete` — delete the selected build.
 *
 * With no saved builds only the `save` row is actionable; the other four are
 * rendered disabled so the affordance is discoverable. Because the selected
 * index can be advanced to **any** entry, deleting is reachable for every
 * saved build (AC5) without a per-build row.
 *
 * @param payload — the current payload (the hangar carries the saved builds).
 * @param selectedIndex — the index of the currently selected build (clamped).
 * @returns the rows in reading order (save, cycle, apply, rename, delete).
 */
export function buildHangarSavedBuildRows(
  payload: HangarWarPayload,
  selectedIndex = 0,
): HangarSavedBuildRow[] {
  const builds = payload.hangar.savedBuilds ?? [];
  const hasBuilds = builds.length > 0;
  const index = hasBuilds
    ? Math.min(Math.max(0, Math.trunc(selectedIndex)), builds.length - 1)
    : 0;
  const selected = hasBuilds ? builds[index] : null;
  const position = hasBuilds ? index + 1 : 0;
  const name = selected?.name ?? null;

  const saveRow: HangarSavedBuildRow = {
    key: SAVE_BUILD_ROW_KEY,
    verb: 'save',
    buildId: null,
    name: 'SAVE CURRENT BUILD',
    label: '＋ SAVE CURRENT BUILD',
    actionable: true,
  };

  // With no saved builds only the save row is shown, so a fresh hangar keeps
  // its compact layout (and the always-present save affordance is discoverable).
  if (!hasBuilds) return [saveRow];

  return [
    saveRow,
    {
      key: CYCLE_BUILD_ROW_KEY,
      verb: 'cycle',
      buildId: selected?.id ?? null,
      name: name ?? 'SAVED BUILDS: none',
      label: `◀ ▶ SAVED BUILD ${position}/${builds.length} — “${name}”`,
      actionable: builds.length > 1,
    },
    {
      key: savedBuildRowKey('apply'),
      verb: 'apply',
      buildId: selected?.id ?? null,
      name: name ?? '',
      label: `▶ FLY “${name}” — re-buy & equip`,
      actionable: true,
    },
    {
      key: savedBuildRowKey('rename'),
      verb: 'rename',
      buildId: selected?.id ?? null,
      name: name ?? '',
      label: `✎ RENAME “${name}”`,
      actionable: true,
    },
    {
      key: savedBuildRowKey('delete'),
      verb: 'delete',
      buildId: selected?.id ?? null,
      name: name ?? '',
      label: `✖ DELETE “${name}”`,
      actionable: true,
    },
  ];
}

/**
 * The target hex's generated boss intel, as the config screen publishes it
 * (AH-0MWMT4QXF0095CBN).
 *
 * Read from the shared seed-aware ring definitions, never a scene-local copy.
 * Total: an empty ring (no target) or a stored hex with no ring definition
 * publishes `known: false` and an explicit unknown fallback rather than
 * throwing.
 */
export interface HangarBossIntel {
  /** The resolved target hex (the hex `▶ DEPLOY` launches at), or `null`. */
  readonly hexId: string | null;
  /** The boss that holds the target hex, or `null` when it has no definition. */
  readonly boss: string | null;
  /** What that boss is strong against (empty when unknown). */
  readonly strengths: readonly string[];
  /** What that boss is weak against (empty when unknown). */
  readonly weaknesses: readonly string[];
  /** Whether a ring definition was found for the target hex. */
  readonly known: boolean;
}

/** The non-colour tag a strong (countering) weapon row carries. */
export const HANGAR_STRONG_MARKER = MATCHUP_GLYPHS.effective.marker;

/** The non-colour tag a weak (resisted) weapon row carries. */
export const HANGAR_WEAK_MARKER = MATCHUP_GLYPHS.resisted.marker;

/** The non-colour tag a neutral weapon row carries (never a blank mark). */
export const HANGAR_NEUTRAL_MARKER = MATCHUP_GLYPHS.neutral.marker;

/**
 * The visible mutation on a matchup-tagged label.
 *
 * Every state is marked on the **loadout selector** — neutral included:
 * "unmarked" would be indistinguishable from "no data" for a player reading
 * without colour (AH-0MWL8965R008K588). The markers are the shared
 * vocabulary's, so the selector cannot drift from the combat feedback.
 *
 * `markNeutral` is off for the unlock-tree rows, which keep their historical
 * rendering for a neutral entry (their own byte-identical contract, AC3 of
 * AH-0MWI5AK1E008HDHH) — the glyph vocabulary they draw is still the shared
 * one.
 */
function withMatchupMarker(
  label: string,
  matchup: BossMatchup | null,
  markNeutral = false,
): string {
  if (matchup === 'strong') return `${label} — ${HANGAR_STRONG_MARKER}`;
  if (matchup === 'weak') return `${label} — ${HANGAR_WEAK_MARKER}`;
  if (matchup === 'neutral' && markNeutral) {
    return `${label} — ${HANGAR_NEUTRAL_MARKER}`;
  }
  return label;
}

/** The complete rendered state of the hangar screen (pure data). */
/**
 * One row of the saved-build surface (AH-0MWL8C6FE008G1E7).
 *
 * `save` captures the currently equipped ship; `apply` re-purchases and
 * re-equips a saved build in one action; `rename` and `delete` manage an
 * existing entry. The `key` is unique within the screen (`build:<id>:<verb>` or
 * `save-build`) so the shared `FocusManager` can address each row.
 */
export interface HangarSavedBuildRow {
  /** Unique row key (`save-build`, `build:saved:<verb>`). */
  key: string;
  /** What activating the row does. */
  verb: 'save' | 'cycle' | 'apply' | 'rename' | 'delete';
  /** The currently selected saved build's id (`null` when none selected). */
  buildId: string | null;
  /** The selected build's display name (or a fixed label). */
  name: string;
  /** Full row text as rendered. */
  label: string;
  /** Whether the row can be activated right now. */
  actionable: boolean;
}

export interface HangarScreenModel {
  /** Screen title. */
  title: string;
  /** Banked salvage line. */
  salvageLine: string;
  /** Ring progress line. */
  ringLine: string;
  /** Unlock-tree rows, in catalogue order. */
  unlockRows: HangarUnlockRow[];
  /** Hull selector rows for the `LOADOUT` list (the equipped hull only). */
  hullOptions: HangarHullOption[];
  /** Starting-weapon selector rows for the `LOADOUT` list (equipped only). */
  weaponOptions: HangarWeaponOption[];
  /**
   * The right-hand **`BUILD`** weapon rows — plan-owned weapons not in the
   * resolved `LOADOUT`, priced at 50 % of their plan price for one sortie
   * (parent AH-0MX6S3ZQ1009CRMS AC5, parent AH-0MXB0G6V4002V0Z4 AC1/AC3).
   */
  equipOptions: HangarEquipOption[];
  /** Permanent-modifier selector rows for the `LOADOUT` list (equipped only). */
  modifierOptions: HangarModifierOption[];
  /**
   * Installed level-bearing power-up selector rows for the `LOADOUT` list
   * (equipped only; the weapon/modifier-style toggle list for the permanent
   * power-up kinds).
   */
  powerUpOptions: HangarPowerUpOption[];
  /**
   * The right-hand **`BUILD`** list: every owned-but-unequipped item across all
   * four kinds, in the same kind order as the `LOADOUT` list
   * (parent AH-0MXB0G6V4002V0Z4 AC1/AC3). `LOADOUT` and `BUILD` are
   * complementary: no owned item appears in both.
   */
  buildOptions: HangarBuildOption[];
  /** The ▶ DEPLOY row (the deployment this loadout launches). */
  deployRow: HangarDeployRow;
  /**
   * The boss-aware selector's suggestion for this payload and target
   * (AH-0MWOWEF3Q008BO5J) — a full replacement derived from ownership, levels
   * and the target, never from the current loadout. Published separately from
   * the equipped rows, so a hand-picked loadout is shown unchanged beside the
   * suggestion until the player explicitly applies it.
   */
  suggestedLoadout: AutoLoadoutSuggestion;
  /** The `⚡ APPLY SUGGESTED BUILDOUT` row (the explicit apply action). */
  buildoutRow: HangarBuildoutRow;
  /** The `⌗ HEX MAP` navigation row (one click to what the player holds). */
  mapRow: HangarMapRow;
  /** The `⟲ RESTART WAR` reset row (two-step confirm, `bestScore` kept). */
  restartRow: HangarRestartRow;
  /**
   * A transient saved-build message (an apply refusal's shortfall, or a save
   * confirmation), rendered above the restart row. `null` when there is none.
   */
  savedBuildMessage: string | null;
  /**
   * The saved-build rows — the drop-down list plus the save/rename/delete
   * affordances (AH-0MWL8C6FE008G1E7). One `save` row first, then an `apply`,
   * `rename` and `delete` row for every saved build, so deletion is reachable
   * for every entry.
   */
  savedBuildRows: HangarSavedBuildRow[];
  /**
   * The target hex's generated boss intel (AH-0MWMT4QXF0095CBN): the resolved
   * target, its boss name and generated strengths/weaknesses lists, or an
   * explicit unknown fallback for an undefined/unknown hex.
   */
  bossIntel: HangarBossIntel;
  /**
   * Keys of the rows that can be activated, in reading order — exactly the
   * rows registered with the shared `FocusManager` (disabled rows are never
   * focusable, so keyboard navigation cannot reach them).
   */
  focusOrder: string[];
  /**
   * The centre detail panel's content, keyed by row key (AH-0MWW5JJLV000SK95).
   *
   * The detail content lives in the **model** (not the renderer), so the game
   * and the read-only gym describe a row identically and the table can be
   * tested without booting a scene. Every fact is sourced from the shipped
   * catalogue or the pure economy verdicts already on the row — no new
   * gameplay number is authored here.
   */
  detailByKey: Readonly<Record<string, HangarDetail>>;
  /**
   * The detail rendered while **no row is focused**: the deployment summary the
   * `▶ DEPLOY` row would launch, built by the same pure deployment builder
   * (`buildHangarDeployment`) the launch uses, so the panel can never describe
   * a launch the screen does not perform.
   */
  defaultDetail: HangarDetail;
}

/** The attract bot's next hangar action (pure, never stalls). */
export type HangarAttractDecision =
  | { readonly kind: 'buy'; readonly entryId: string }
  | {
      readonly kind: 'deploy';
      readonly hullId: string;
      readonly loadout: HangarLoadout;
    };

/** `value` as a non-negative integer; anything unusable collapses to `0`. */
function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const integer = Math.trunc(value);
  return integer < 0 ? 0 : integer;
}

/** A detached copy of a payload, so no update can mutate its caller's state. */
function clonePayload(payload: HangarWarPayload): HangarWarPayload {
  return {
    ...payload,
    hangar: {
      ...payload.hangar,
      unlockedHulls: [...payload.hangar.unlockedHulls],
      unlockedWeapons: [...payload.hangar.unlockedWeapons],
      ownedModifiers: [...payload.hangar.ownedModifiers],
      // The bought evolution set travels with the copy, so a purchase/save can
      // never drop it (AH-0MX4WTJVP009TPT5).
      ...(payload.hangar.unlockedEvolutions !== undefined
        ? { unlockedEvolutions: [...payload.hangar.unlockedEvolutions] }
        : {}),
      activeLoadout: {
        startingWeapons: [...payload.hangar.activeLoadout.startingWeapons],
        modifiers: [...payload.hangar.activeLoadout.modifiers],
        // Preserve the tri-state so an update can never materialise an absent
        // selection or discard an explicit one.
        ...(payload.hangar.activeLoadout.powerUps !== undefined
          ? { powerUps: [...payload.hangar.activeLoadout.powerUps] }
          : {}),
      },
      ...(payload.hangar.savedBuilds !== undefined
        ? {
            savedBuilds: payload.hangar.savedBuilds.map((build) => ({
              ...build,
              startingWeapons: [...build.startingWeapons],
              modifiers: [...build.modifiers],
              weaponLevels: build.weaponLevels?.map((row) => ({ ...row })),
              powerUpLevels: build.powerUpLevels?.map((row) => ({ ...row })),
            })),
          }
        : {}),
    },
    ring: { ...payload.ring, hexes: payload.ring.hexes.map((hex) => ({ ...hex })) },
    pendingAttacks: payload.pendingAttacks.map((attack) => ({ ...attack })),
  };
}

/**
 * A two-currency price as rendered (`100 min`, `150 min · 1 cores`).
 *
 * Single-homed so the purchase rows and the owned-row upgrade affordance
 * spell a price the same way: only the currency pair is ever shown, never a
 * currency the price does not spend.
 */
function formatHangarPrice(price: HangarPrice): string {
  const minerals = toCount(price.minerals);
  const cores = toCount(price.cores);
  return cores > 0 ? `${minerals} min · ${cores} cores` : `${minerals} min`;
}

/** The price of an entry as rendered (`FREE` for a zero-cost entry). */
function formatPrice(entry: HangarEntry): string {
  // The free kit is keyed off the **price**, not the retired per-entry
  // `starter` flag (parent AH-0MWW69GDL002OQV6): the only free weapon is the
  // always-mounted `cannon`, and a zero-price catalogue entry always reads
  // FREE. The legacy `spread` fallback is no longer a free weapon
  // (AH-0MXBCFMZE008TDVZ), so it is priced like any other entry.
  if (entry.price.minerals <= 0 && entry.price.cores <= 0) return 'FREE';
  return formatHangarPrice(entry.price);
}

/**
 * What the fleet is missing, as rendered (`90 min / 2 cores`).
 *
 * The one spelling of a shortfall, shared by the purchase rows
 * (`NEED 90 min / 2 cores`) and the upgrade rows (`UPGRADE · 150 min — NEED
 * 150 min`), so a disabled row always reads the same way.
 */
function formatShortfall(shortfall: { minerals: number; cores: number }): string {
  const minerals = toCount(shortfall.minerals);
  const cores = toCount(shortfall.cores);
  const parts: string[] = [];
  if (minerals > 0) parts.push(`${minerals} min`);
  if (cores > 0) parts.push(`${cores} cores`);
  return parts.join(' / ');
}

/** The state verb/needed-salvage text for an unlock row. */
function actionLabelFor(
  entry: HangarEntry,
  state: HangarUnlockState,
  shortfall: { minerals: number; cores: number },
  prerequisites: readonly EvolutionPrerequisite[] = [],
): string {
  switch (state) {
    case 'owned':
      return 'OWNED';
    case 'gated':
      return `RING ${toCount(entry.minRing)}`;
    case 'prerequisite':
      return `NEED ${prerequisiteLabel(prerequisites)}`;
    case 'unaffordable':
      return `NEED ${formatShortfall(shortfall)}`;
    case 'buyable':
      return 'BUY';
    case 'upgradable':
      return 'UPGRADE';
    case 'upgrade-unaffordable':
      return 'UPGRADE';
    case 'capped':
      return 'MAX';
  }
}

/**
 * The missing evolution prerequisites as rendered (`ricochet LV 2 + arc LV 2`).
 *
 * One spelling shared by the row label and the tooltip, so a disabled fusion
 * always names **which** half is short and the level it needs (AC2).
 */
export function prerequisiteLabel(
  prerequisites: readonly EvolutionPrerequisite[],
): string {
  return prerequisites
    .map((missing) => `${missing.id} LV ${missing.requiredLevel}`)
    .join(' + ');
}

/**
 * The owned-row upgrade affordance for one catalogue entry, or `null` when the
 * entry has no permanent level to raise (so its row stays exactly as before).
 *
 * The purchase branch (`canBuy`) only ever says *owned* about a kind the fleet
 * has, so this branch answers the next question: **is there a further level to
 * sell?** It asks the one pure economy rule (`costToUpgrade`) — no price, cap
 * or ownership decision is re-derived here — feeds that verdict to the shared
 * upgrade-row model (`buildUpgradeRow`, with the hangar's label vocabulary as
 * its presentation parameter) and returns `null` for the two refusal classes
 * that mean "this kind is not upgradeable at all":
 *
 * - `unknown` — a hull or modifier id (no permanent level), and
 * - `non-upgradeable` — a consumable or field-pickup-only power-up (producer
 *   Q2 = (a): a charge pool or a pickup rule has no level to raise).
 *
 * Those rows keep today's `OWNED` rendering byte-for-byte (AC3), and so does an
 * `unowned` refusal (unreachable from an *owned* purchase verdict, but a
 * refusal the screen must never dress up as an upgrade).
 *
 * The level shown is the run's own permanent level: the economy reads a kind
 * with no bought row as the base level `1` (AH-0MWI5AG1X0007XZH,
 * off-by-one fix AH-0MWKV6F26008X1T3), so the row never shows `LV 0` for a
 * weapon the fleet flies and advances on the first affordable purchase. The
 * renderer is kind-agnostic on purpose: an owned power-up level row renders
 * through exactly this path too (a purchase seeds its level-1 row —
 * AH-0MWKT12BT001106T), so no kind-specific affordance code exists.
 */
function buildUpgradeAffordance(
  payload: HangarWarPayload,
  entry: HangarEntry,
): Partial<HangarUnlockRow> | null {
  const levels = hangarPermanentLevels(payload.hangar);
  const check = costToUpgrade(payload.hangar, entry.id, levels, {
    ringIndex: payload.ring.ringIndex,
  });
  const refusal: UpgradeRefusal | null = check.reason;
  if (
    refusal === 'unknown'
    || refusal === 'non-upgradeable'
    || refusal === 'unowned'
  ) {
    return null;
  }

  // The economy's one pricing-basis reader floors the level at the base the
  // run already flies: it is the level the purchase raises **from**, and the
  // `+ 1` below is the level the purchase reaches (AC2).
  const level = currentUpgradeLevel(levels, entry.id);
  // Project the hangar check onto the shared verdict shape the one upgrade-row
  // model consumes; the row kind, price, shortfall and levels come from there.
  const verdict: UpgradeVerdict = {
    ok: check.ok,
    reason: check.reason,
    price: check.price,
    shortfall: check.shortfall,
    currentLevel: level,
    nextLevel: refusal === 'capped' ? null : level + 1,
  };
  const upgradeRow = buildUpgradeRow(verdict, {
    // The row advertises the level the purchase **reaches**, not the level held
    // (AH-0MX2GVWG600317PY AC2); `nextLevel` is already null at the ceiling.
    head: (facts) => {
      const held = facts.nextLevel ?? facts.currentLevel ?? level;
      // A grant-raised level above the purchase ladder (AH-0MXWT7FDM000Q2DH)
      // has no purchasable denominator: the capped row shows the held level
      // alone (the `MAX` action is appended by the shared row builder), never
      // a mismatched `LV 7/5`.
      return facts.nextLevel === null && held > MAX_PERMANENT_LEVEL
        ? `${entry.name} — LV ${held}`
        : `${entry.name} — LV ${held}/${MAX_PERMANENT_LEVEL}`;
    },
    separator: ' — ',
    action: (facts) => {
      if (facts.kind === 'capped') return 'MAX';
      const priceLabel = formatHangarPrice(facts.price);
      return facts.kind === 'upgrade'
        ? `UPGRADE · ${priceLabel}`
        : `UPGRADE · ${priceLabel} — NEED ${formatShortfall(facts.shortfall)}`;
    },
  });
  const state: HangarUnlockState =
    upgradeRow.kind === 'capped'
      ? 'capped'
      : upgradeRow.kind === 'upgrade'
        ? 'upgradable'
        : 'upgrade-unaffordable';
  const priceLabel =
    upgradeRow.kind === 'capped' ? null : formatHangarPrice(upgradeRow.price);
  return {
    state,
    actionable: upgradeRow.actionable,
    level: upgradeRow.currentLevel ?? level,
    maxLevel: MAX_PERMANENT_LEVEL,
    upgradePriceLabel: priceLabel,
    actionLabel: upgradeRow.actionLabel,
    label: upgradeRow.label,
  };
}

/**
 * Builds the unlock-tree rows for a hangar at a given ring.
 *
 * Every **purchasable** catalogue entry is presented, including the starter
 * kit, so the tree reads as a tree ("what I own and what is next"); the
 * economy decides each row's state with `owned` → `gated` → `unaffordable`
 * precedence. A **grant-only** entry (a special-mission reward, see
 * `isPurchasableEntry`) is not for sale, so it appears only once the fleet has
 * been granted it — where it reads as `OWNED` like any other reward.
 *
 * An **owned level-bearing kind** (a weapon or a power-up) is not a dead
 * `OWNED` row: it shows the level its next purchase **reaches**
 * (`LV <current + 1>/<max>`, or `LV <max>/<max> — MAX` at the ceiling) and the
 * priced upgrade action, decided by the pure {@link buildUpgradeAffordance}
 * branch over the economy's `costToUpgrade`. Every non-upgradeable row — a
 * consumable, a field-pickup-only kind, a hull, a modifier, and any row the
 * fleet does not own (gated/unaffordable) — renders byte-identically to before.
 *
 * @param payload — the payload whose hangar and ring are shown.
 * @param catalogue — the tree to present (injectable for tests/fixtures).
 * @param target — the target boss's generated lists, or `null` for no target
 *   (every weapon row then resolves `neutral`).
 * @returns the unlock rows, in catalogue order.
 */
export function buildHangarUnlockRows(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
  target: MatchupDefinition | null = null,
): HangarUnlockRow[] {
  const context = { ringIndex: payload.ring.ringIndex };
  return catalogue
    .filter(
      (entry) => isPurchasableEntry(entry) || ownsEntry(payload.hangar, entry),
    )
    .map((entry) => {
      const check = canBuy(payload.hangar, entry, context);
      const state: HangarUnlockState = check.ok
        ? 'buyable'
        : (check.reason ?? 'owned');
      const upgrade =
        state === 'owned' ? buildUpgradeAffordance(payload, entry) : null;
      const actionLabel = upgrade?.actionLabel
        ?? actionLabelFor(entry, state, check.shortfall, check.prerequisites);
      // Only a weapon row can be strong or weak against the boss; every other
      // kind keeps its existing rendering byte-for-byte (parent assumption A3).
      const matchup = entry.kind === 'weapon'
        ? resolveBossMatchup(entry.weaponId, target)
        : null;
      const rowState = upgrade?.state ?? state;
      // Highlight the verdict only when this row's **own** action is available
      // (AH-0MWOQSV7P002IC5Y): a `buyable` purchase or an `upgradable` upgrade.
      // A muted row keeps the `▲`/`▼` marker, so the intel stays readable
      // without colour (CVD policy) and only the colour/tint follows
      // affordability.
      const matchupHighlighted =
        matchup !== null && (rowState === 'buyable' || rowState === 'upgradable');
      return {
        key: `buy:${entry.id}`,
        id: entry.id,
        kind: entry.kind,
        name: entry.name,
        priceLabel: formatPrice(entry),
        state: rowState,
        actionLabel,
        label: withMatchupMarker(
          upgrade?.label
            ?? `${entry.name} — ${formatPrice(entry)} — ${actionLabel}`,
          matchup,
        ),
        actionable: upgrade !== null ? upgrade.actionable === true : state === 'buyable',
        level: upgrade?.level ?? null,
        maxLevel: upgrade?.maxLevel ?? null,
        upgradePriceLabel: upgrade?.upgradePriceLabel ?? null,
        matchup,
        matchupHighlighted,
      };
    });
}

/**
 * The hull options for the deployment selector, split by list membership.
 *
 * `LOADOUT` keeps only the equipped (active) hull; `BUILD` keeps every other
 * owned hull. A hull is a single-slot kind, so the two sets are always exactly
 * one equipped hull and the remaining owned hulls (parent AH-0MXB0G6V4002V0Z4
 * AC1/AC2).
 */
function hangarHullOptionsFor(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[],
  membership: 'equipped' | 'build',
): HangarHullOption[] {
  const activeHull = resolveActiveHull(payload.hangar);
  const options: HangarHullOption[] = [];
  for (const id of payload.hangar.unlockedHulls) {
    const entry = findHangarEntry(id, catalogue);
    if (entry === null || entry.kind !== 'hull') continue;
    const equipped = id === activeHull;
    if (membership === 'equipped' ? !equipped : equipped) continue;
    options.push({
      key: membership === 'build' ? `build:hull:${id}` : `hull:${id}`,
      id,
      name: entry.name,
      equipped,
      label: `HULL ${entry.name}${equipped ? ' — EQUIPPED' : ' — AVAILABLE'}`,
      actionable: !equipped,
    });
  }
  return options;
}

/** The equipped hull rows for the `LOADOUT` list (owned hulls only). */
export function buildHangarHullOptions(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): HangarHullOption[] {
  return hangarHullOptionsFor(payload, catalogue, 'equipped');
}

/**
 * The starting-weapon options for the deployment selector (owned only).
 *
 * A weapon row reports three facts, mirroring `HangarPowerUpOption`
 * (AH-0MXB390SP003VGMN AC1/AC3):
 *
 * - `selected` — the kind is in the raw `activeLoadout.startingWeapons`
 *   selection (the free `LOADOUT` toggle may over-select);
 * - `equipped` — the weapon survives the **shared six-slot trim**, i.e. the
 *   exact set `applyHangarWarDeployment` grants; and
 * - `blocked` — selected but trimmed away, rendered non-actionable with the
 *   same `BLOCKED (SLOTS FULL)` marker power-ups use.
 *
 * The trim is read from the **one** deployment predicate
 * ({@link admittedDeploymentDropIds}), never re-derived here, so display equals
 * grant. With six or fewer selected counted kinds every selected weapon is
 * admitted, so a below-cap row keeps today's label and actionability.
 *
 * @param payload — the payload to present (never mutated).
 * @param catalogue — the tree to resolve against (injectable for tests).
 * @param target — the target boss's generated lists, or `null` for no target.
 * @param deployment — the resolved deployment (built once by the model);
 *   defaults to building it from `payload` so the function is total.
 * @returns the weapon selector rows, in owned order.
 */
export function buildHangarWeaponOptions(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
  target: MatchupDefinition | null = null,
  deployment?: HangarWarDeployment,
): HangarWeaponOption[] {
  const loadout = resolveActiveLoadout(payload.hangar);
  const selectedIds = new Set(loadout.startingWeapons);
  const levels = hangarPermanentLevels(payload.hangar);
  // The one shared six-slot trim the deployment grant applies. A selected
  // weapon absent from this set is trimmed and must render `BLOCKED`; this is
  // the same predicate `buildHangarPowerUpOptions` reads (assumption A3).
  const resolved = deployment
    ?? buildHangarDeployment(payload, { catalogue });
  const admitted = new Set(admittedDeploymentDropIds(resolved));
  // The verdict comes from the **one** matchup rule over the hex's generated
  // lookup — the selector never re-derives it (AH-0MWL8965R008K588).
  const lookup = target
    ? buildAuthoredVerdictLookup(target.strengths, target.weaknesses)
    : null;
  const options: HangarWeaponOption[] = [];
  for (const id of payload.hangar.unlockedWeapons) {
    const entry = findHangarEntry(id, catalogue);
    if (entry === null || entry.kind !== 'weapon') continue;
    const selected = selectedIds.has(id);
    // `equipped` is the flown set: the admitted trim names the weapon's shipped
    // id (`entry.weaponId`), so a catalogue row whose id differs still resolves.
    const equipped = selected && admitted.has(entry.weaponId);
    // The `LOADOUT` list carries only the equipped (flying) weapons; every
    // owned-but-unequipped weapon belongs to `BUILD` (parent AH-0MXB0G6V4002V0Z4
    // AC1/AC2). A selected-but-trimmed weapon is *not* flying, so it moves to
    // `BUILD` instead of rendering an unmarked `LOADOUT` row.
    if (!equipped) continue;
    const blocked = false;
    // The weapon's current permanent level, from the one economy lookup — the
    // same number the deployment flies and the detail panel describes, never a
    // second copy (AH-0MX2GVWG600317PY AC1).
    const level = currentUpgradeLevel(levels, id);
    // Resolved from the shipped weapon id through the F1 rule, so the
    // ring-data (`waveLaser`) and catalogue (`wave_laser`) spellings agree.
    const verdict = resolveHexMatchup(entry.weaponId, lookup);
    const matchup: BossMatchup =
      verdict === 'effective'
        ? 'strong'
        : verdict === 'resisted'
          ? 'weak'
          : 'neutral';
    const marker = blocked
      ? ' — BLOCKED (SLOTS FULL)'
      : equipped
        ? ' — EQUIPPED'
        : '';
    options.push({
      key: `weapon:${id}`,
      id,
      name: entry.name,
      selected,
      equipped,
      blocked,
      level,
      label: withMatchupMarker(
        // The level sits inline (`<name> LV <n>`) rather than after its own
        // em-dash: the right column is 51 characters wide at the row font size,
        // and the longest weapon name plus ` — LV 1 — EQUIPPED — ● NEUTRAL`
        // overflows it (AH-0MX2GVWG600317PY, layout invariant pinned by
        // `hangarScreen.layout.test.ts`). The `LV <n>` vocabulary is unchanged.
        `LOADOUT ${entry.name} LV ${level}${marker}`,
        matchup,
        true,
      ),
      // Every owned, admitted weapon is un-equippable, including the last
      // equipped one (the player may deploy with no extra weapon at all, in
      // which case the run starts with only the ship's permanent cannon
      // (AH-0MVZJ6V1J001DA9D)). Activating the row is the explicit scrap: the
      // build is removed and its paid price refunded, and the row moves to
      // `BUILD` (parent AH-0MXB0G6V4002V0Z4 AC4). A blocker is non-actionable,
      // exactly like a blocked power-up, so the row can never present an action
      // the run would not honour.
      actionable: !blocked,
      matchup,
      // Every owned weapon is toggleable, so the matchup always applies here.
      matchupHighlighted: true,
      matchupGlyph: matchupGlyphFor(verdict),
    });
  }
  return options;
}

/**
 * Builds the right-hand **`BUILD`** weapon rows: one row per plan-owned weapon
 * that is not in the resolved `LOADOUT` (parent AH-0MX6S3ZQ1009CRMS AC3/AC5,
 * parent AH-0MXB0G6V4002V0Z4 AC1/AC3).
 *
 * Membership is **plan ownership** (`ownsPlan`), so a weapon whose plan the
 * player does not own never appears — the prerequisite for building it. A weapon
 * that is already built but no longer fitted (a legacy toggle, a trimmed grant)
 * also belongs here: the lists must partition every owned weapon, so it shows at
 * its rebuild price rather than vanishing (AC1). The row is priced at the pure
 * `equipPrice` — 50 % (floored) of the plan's mineral price, no cores — and its
 * own `canEquipWeapon` verdict decides affordability and the slots-full refusal.
 *
 * Pure and total: no scene state, no pricing rule of its own.
 *
 * @param payload — the payload to present (never mutated).
 * @param catalogue — the tree to resolve against (injectable for tests).
 * @param deployment — the resolved deployment (built once by the model);
 *   defaults to building it from `payload` so the function is total.
 * @returns the build rows, in catalogue order.
 */
export function buildHangarEquipOptions(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
  deployment?: HangarWarDeployment,
): HangarEquipOption[] {
  const context = { ringIndex: payload.ring.ringIndex };
  const resolved = deployment
    ?? buildHangarDeployment(payload, { catalogue });
  const admitted = new Set(admittedDeploymentDropIds(resolved));
  const selected = new Set(payload.hangar.activeLoadout.startingWeapons);
  // One economy lookup for every row's permanent level, never a screen-side
  // copy (the `LOADOUT` rows read the same helper — AH-0MX2GVWG600317PY).
  const levels = hangarPermanentLevels(payload.hangar);
  const options: HangarEquipOption[] = [];
  for (const entry of catalogue) {
    if (entry.kind !== 'weapon') continue;
    // The plan is the prerequisite for building the weapon; an unowned plan is
    // never offered (AC3).
    if (!ownsPlan(payload.hangar, entry.id)) continue;
    // The `LOADOUT` list already carries every equipped weapon, so a weapon
    // that is flying is not repeated here (AC1: no item in both lists).
    const equipped = admitted.has(entry.weaponId);
    if (equipped) continue;
    // Selected but trimmed by the shared six-slot cap: the weapon is owned but
    // not flying, so it belongs in `BUILD` as a non-actionable blocked row
    // rather than silently disappearing from both lists.
    const blocked = selected.has(entry.id);
    const check = canEquipWeapon(payload.hangar, entry, context);
    const state: HangarEquipState = blocked
      ? 'slots-full'
      : check.ok
        ? 'equippable'
        : check.reason === 'unaffordable'
          ? 'unaffordable'
          : check.reason === 'slots-full'
            ? 'slots-full'
            : 'unowned';
    const price = equipPrice(entry);
    const priceLabel =
      price.minerals <= 0 && price.cores <= 0
        ? 'FREE'
        : formatHangarPrice(price);
    const shortfallLabel =
      state === 'unaffordable' ? formatShortfall(check.shortfall) : null;
    // The plan's bought level, shown inline in the row so a level-5 plan is
    // distinguishable from a level-1 one before the player spends minerals to
    // fit it (AH-0MXB1JDJH006S9YM).
    const level = currentUpgradeLevel(levels, entry.id);
    const suffix =
      state === 'slots-full'
        ? ' — BLOCKED (SLOTS FULL)'
        : state === 'unaffordable'
          ? ` — ${priceLabel} — NEED ${shortfallLabel}`
          : state === 'unowned'
            ? ' — BUY PLAN FIRST'
            : ` — ${priceLabel}`;
    options.push({
      key: `equip:${entry.id}`,
      id: entry.id,
      name: entry.name,
      state,
      priceLabel,
      shortfallLabel,
      level,
      // The level sits inline (`<name> LV <n>`) in the same vocabulary as the
      // `LOADOUT` rows, so the row still fits one line in the 51-character
      // selector column (AH-0MXB1JDJH006S9YM, layout invariant pinned by
      // `hangarScreen.layout.test.ts`).
      label: `BUILD ${entry.name} LV ${level}${suffix}`,
      actionable: state === 'equippable',
    });
  }
  return options;
}

/** The permanent-modifier options, split by list membership. */
function hangarModifierOptionsFor(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[],
  membership: 'equipped' | 'build',
): HangarModifierOption[] {
  const equippedIds = new Set(
    resolveActiveLoadout(payload.hangar).modifiers,
  );
  const options: HangarModifierOption[] = [];
  for (const id of payload.hangar.ownedModifiers) {
    const entry = findHangarEntry(id, catalogue);
    if (entry === null || entry.kind !== 'modifier') continue;
    const equipped = equippedIds.has(id);
    if (membership === 'equipped' ? !equipped : equipped) continue;
    options.push({
      key: membership === 'build' ? `build:modifier:${id}` : `modifier:${id}`,
      id,
      name: entry.name,
      equipped,
      label: `MODIFIER ${entry.name}${equipped ? ' — ON' : ' — OFF'}`,
      actionable: true,
    });
  }
  return options;
}

/** The equipped permanent-modifier rows for the `LOADOUT` list (owned only). */
export function buildHangarModifierOptions(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): HangarModifierOption[] {
  return hangarModifierOptionsFor(payload, catalogue, 'equipped');
}

/**
 * Builds the power-up rows for one list of the deployment selector (owned,
 * level-bearing kinds only), marking each as installed, off or blocked by the
 * shared cap.
 *
 * The `LOADOUT` list keeps only the installed kinds; `BUILD` keeps the owned
 * kinds that are not installed, so the two lists partition every owned power-up
 * (parent AH-0MXB0G6V4002V0Z4 AC1/AC2).
 *
 * The displayed loadout must equal the granted one (assumption A3), so the
 * installed/blocked split is read from **the same** deployment the run builds:
 * `deployment.powerUpLevels` is the resolved selection and
 * {@link admittedDeploymentDropIds} is the one six-slot trim the grant applies.
 * An unselected kind that would not be admitted anyway is rendered
 * non-actionable, so the player is never offered a toggle that changes nothing
 * in the run.
 */
function hangarPowerUpOptionsFor(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[],
  membership: 'equipped' | 'build',
  deployment?: HangarWarDeployment,
): HangarPowerUpOption[] {
  const owned = ownedLevelBearingPowerUpLevels(payload.hangar);
  const selected = new Set(
    resolveActiveLoadout(payload.hangar, catalogue).powerUps ?? [],
  );
  const resolved = deployment
    ?? buildHangarDeployment(payload, { catalogue });
  const admitted = new Set(admittedDeploymentDropIds(resolved));
  const currentIds = [
    ...resolved.startingWeapons,
    ...resolved.powerUpLevels.map((row) => row.id),
  ];

  const options: HangarPowerUpOption[] = [];
  for (const row of owned) {
    const entry = findHangarEntry(row.id, catalogue);
    // The hangar catalogue supplies the nicer display name for a sold kind; a
    // hex-granted power-up falls back to its shipped catalogue name.
    const name =
      entry?.name
      ?? POWER_UP_CATALOGUE[row.id]?.name
      ?? row.id;
    const isSelected = selected.has(row.id);
    const equipped = admitted.has(row.id);
    if (membership === 'equipped' ? !equipped : equipped) continue;
    const blocked = isSelected && !equipped;
    // An unselected kind is selectable only when adding it would actually be
    // admitted; otherwise the toggle would change nothing in the run.
    const addable = blocked
      ? false
      : equipped || currentIds.includes(row.id)
        || admittedSetWith(currentIds, row.id).has(row.id);
    const actionable = blocked ? false : addable;
    const marker = blocked
      ? ' — BLOCKED (SLOTS FULL)'
      : equipped
        ? ' — EQUIPPED'
        : ' — OFF';
    options.push({
      key: membership === 'build'
        ? `build:power-up:${row.id}`
        : `power-up:${row.id}`,
      id: row.id,
      name,
      level: row.level,
      selected: isSelected,
      equipped,
      blocked,
      label: `POWER-UP ${name}${marker}`,
      actionable,
    });
  }
  return options;
}

/** The installed power-up rows for the `LOADOUT` list, in install order. */
export function buildHangarPowerUpOptions(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
  deployment?: HangarWarDeployment,
): HangarPowerUpOption[] {
  return hangarPowerUpOptionsFor(payload, catalogue, 'equipped', deployment);
}

/** The admitted set when `id` is appended to `ids` (one shared cap rule). */
function admittedSetWith(ids: readonly string[], id: string): Set<string> {
  return new Set(capDropIdsToSlotPool([...ids, id]));
}

/**
 * Builds the right-hand **`BUILD`** list: every owned item that is not in the
 * resolved `LOADOUT`, across all four equipment kinds (parent
 * AH-0MXB0G6V4002V0Z4 AC1/AC3).
 *
 * This is the **one** membership path for the list: it reads equipped state from
 * the resolved loadout (`resolveActiveLoadout` + the shared six-slot trim) and
 * never re-derives a second rule. It composes the per-kind `BUILD` rows in the
 * same hull → weapon → power-up → modifier order as the `LOADOUT` list, so the
 * two lists read as one build and a row can move between them without reordering
 * unrelated rows. A weapon row is a plan-owned weapon that is not equipped, so an
 * unowned plan never appears.
 *
 * Pure and total: the input payload is never mutated.
 *
 * @param payload — the payload to present (never mutated).
 * @param catalogue — the tree to resolve against (injectable for tests).
 * @param deployment — the resolved deployment (built once by the model);
 *   defaults to building it from `payload` so the function is total.
 * @returns the `BUILD` rows, in the `LOADOUT` kind order.
 */
export function buildHangarBuildOptions(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
  deployment?: HangarWarDeployment,
): HangarBuildOption[] {
  const options: HangarBuildOption[] = [];
  for (const option of hangarHullOptionsFor(payload, catalogue, 'build')) {
    options.push({
      key: option.key,
      id: option.id,
      kind: 'hull',
      name: option.name,
      label: option.label,
      actionable: option.actionable,
      option,
    });
  }
  for (const option of buildHangarEquipOptions(payload, catalogue, deployment)) {
    options.push({
      key: option.key,
      id: option.id,
      kind: 'weapon',
      name: option.name,
      label: option.label,
      actionable: option.actionable,
      option,
    });
  }
  for (const option of hangarPowerUpOptionsFor(
    payload,
    catalogue,
    'build',
    deployment,
  )) {
    options.push({
      key: option.key,
      id: option.id,
      kind: 'power-up',
      name: option.name,
      label: option.label,
      actionable: option.actionable,
      option,
    });
  }
  for (const option of hangarModifierOptionsFor(payload, catalogue, 'build')) {
    options.push({
      key: option.key,
      id: option.id,
      kind: 'modifier',
      name: option.name,
      label: option.label,
      actionable: option.actionable,
      option,
    });
  }
  return options;
}
export interface BuildHangarDeployRowOptions {
  /**
   * The hex the player chose on the map. Omitted/`null` keeps the existing
   * default (the weakest unheld hex, via `selectDeploymentHex`).
   */
  readonly targetHexId?: string | null;
}

/**
 * Builds the ▶ DEPLOY row from the pure deployment payload (pure).
 *
 * The label states the target and the difficulty it selects — the same
 * `startLevel` the run will actually begin at — so the player can read the
 * hex-aggression difficulty before committing to the deployment. An explicit
 * `targetHexId` is threaded into the **same** {@link buildHangarDeployment}
 * call that launches the run, so the row and the launch can never disagree.
 */
export function buildHangarDeployRow(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
  options: BuildHangarDeployRowOptions = {},
): HangarDeployRow {
  const deployment: HangarWarDeployment = buildHangarDeployment(payload, {
    catalogue,
    hexId: options.targetHexId ?? null,
  });
  const target = deployment.hexId === null ? 'no hex' : `hex ${deployment.hexId}`;
  return {
    key: 'deploy',
    hexId: deployment.hexId,
    aggression: deployment.aggression,
    startLevel: deployment.startLevel,
    label:
      `▶ DEPLOY — ${target} · aggression ${deployment.aggression}`
      + ` · level ${deployment.startLevel}`,
    actionable: true,
  };
}

/**
 * Resolves the boss intel for a target hex (pure and total).
 *
 * The definition comes from the shared generated ring definitions (or an
 * injected {@link HangarScreenModelOptions.definitions} override), never a
 * scene-local copy. A `null` target (an empty ring) or an unknown hex publishes
 * `known: false` with the explicit unknown fallback rather than throwing.
 *
 * @param hexId — the resolved target hex id, or `null`.
 * @param definitions — the ring definitions to read (defaults to empty).
 * @returns the boss intel the screen publishes.
 */
export function buildHangarBossIntel(
  hexId: string | null,
  definitions: readonly HexRingDefinition[] = [],
): HangarBossIntel {
  const definition = hexId === null
    ? undefined
    : definitions.find((entry) => entry.id === hexId);
  return {
    hexId,
    boss: definition?.boss ?? null,
    strengths: definition ? [...definition.strengths] : [],
    weaknesses: definition ? [...definition.weaknesses] : [],
    known: definition !== undefined,
  };
}

/** The ring progress line (`Ring 1 — 2/6 hexes held`). */
export function formatRingLine(ring: HexRingState): string {
  const held = ring.hexes.filter((hex) => hex.held).length;
  return `Ring ${ring.ringIndex} — ${held}/${ring.hexes.length} hexes held`;
}

/** The banked salvage line. */
export function formatSalvageLine(payload: HangarWarPayload): string {
  return `Salvage: ${toCount(payload.hangar.bankedMinerals)} minerals · ${toCount(
    payload.hangar.bankedCores,
  )} cores`;
}

/** Which side of the hangar a weapon row expresses. */
export type HangarWeaponDetailSide = 'purchase' | 'equipped';

/**
 * One structured weapon-detail line.
 *
 * `from`/`to` are the **displayed** values resolved from the level maths; `to`
 * exists only on the purchase side, which is what keeps an equipped detail
 * free of a next-level pitch.
 */
export interface HangarWeaponDetailLine {
  /** Upgrade-spec label, capability name, or the raw variable name. */
  readonly label: string;
  /** The value before the step (purchase) or at the current level (equipped). */
  readonly from?: number;
  /** The value after the step — purchase side only. */
  readonly to?: number;
  /**
   * The upgrade spec's description for a purchase delta line — the same
   * `WEAPON_UPGRADE_SPECS` copy the level-up surface renders, so the hangar
   * and the level-up HUD explain an upgrade identically (AH-0MXHFLEH6000X3G3).
   */
  readonly description?: string;
}

/**
 * A weapon row's structured, fully derived explanation.
 *
 * Structured rather than one pre-formatted string so the renderer, the tests
 * and any later consumer (help screen, deploy confirmation) read the same data
 * without re-deriving a number (AH-0MX4YBW9Y003F4AS AC1).
 */
export interface HangarWeaponDetail {
  /** Weapon display name from the catalogue. */
  readonly title: string;
  /** Catalogue one-line description. */
  readonly summary: string;
  /** Derivation-generated explanation lines, in display order. */
  readonly lines: readonly HangarWeaponDetailLine[];
}

/**
 * The upgrade-label table a weapon detail reads its line labels from
 * ({@link WEAPON_UPGRADE_SPECS} by default). Injectable so a test can prove
 * the raw-variable-name fallback without editing the shipped specs.
 */
export type HangarWeaponDetailUpgradeLabels = Readonly<
  Partial<
    Record<
      WeaponUpgradeVariable,
      { readonly label: string; readonly description?: string }
    >
  >
>;

/** Everything {@link buildHangarWeaponDetail} needs beside the row. */
export interface HangarWeaponDetailOptions {
  /** Which relationship to the weapon the row expresses. */
  readonly side: HangarWeaponDetailSide;
  /** The row's permanent level (the purchase `from` level). */
  readonly level: number;
  /** Catalogue to read name/description/weaponId from. */
  readonly catalogue?: readonly HangarEntry[];
  /** Upgrade-spec label/description table (defaults to `WEAPON_UPGRADE_SPECS`). */
  readonly upgradeSpecs?: HangarWeaponDetailUpgradeLabels;
}

/**
 * The purchase-side variables a weapon detail may claim: exactly those the resolved
 * `WeaponDefinition` actually consumes, in `UPGRADE_VARIABLES` order. A
 * variable that moves the raw curve but not the resolved definition
 * (`bulletspeed`, `damage`, `statusChance`, …) can never be claimed.
 */
const HANGAR_WEAPON_DETAIL_VARIABLES: readonly WeaponUpgradeVariable[] =
  UPGRADE_VARIABLES.filter((variable) =>
    (
      [
        'fireRate',
        'projectileCount',
        'spreadAngle',
        'bulletSize',
        'bulletLifetime',
        'maxHitPoints',
        'bounce',
        'homing',
        'aoeRadius',
        'splitCount',
      ] as readonly WeaponUpgradeVariable[]
    ).includes(variable),
  );

/** Rounds a displayed detail number to the contract's two decimals. */
function roundWeaponDetailValue(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The displayed value of one upgrade variable at a resolved level — what the
 * player would actually feel, so a step that rounds to no visible change
 * (a flat projectile plateau, an unchanged Euclidean rung) costs no line.
 */
function displayedWeaponValue(
  variable: WeaponUpgradeVariable,
  stats: WeaponLevelStats,
): number {
  if (variable === 'fireRate') {
    return roundWeaponDetailValue(
      euclideanOnsetsPerBeat(
        resolveWeaponPattern(stats.weaponId, stats.level),
      ),
    );
  }
  const raw = stats[variable];
  return WEAPON_UPGRADE_SPECS[variable].discrete
    ? Math.round(raw)
    : roundWeaponDetailValue(raw);
}

/**
 * Whether a purchase-side variable is observable for this weapon at the two
 * compared levels — the "never claims a change that is not real" rule.
 */
function weaponDetailVariableApplies(
  variable: WeaponUpgradeVariable,
  from: WeaponLevelStats,
  to: WeaponLevelStats,
  definition: WeaponDefinition,
): boolean {
  switch (variable) {
    case 'aoeRadius':
      return definition.aoe !== undefined;
    case 'homing':
      return definition.hitscan !== undefined;
    case 'bounce':
      return definition.bounce !== undefined;
    case 'splitCount':
      return definition.splits !== undefined;
    case 'maxHitPoints':
      return definition.maxHitPoints !== undefined;
    case 'spreadAngle':
      // The fan only exists once extra projectiles are present.
      return Math.round(from.projectileCount) > 0
        || Math.round(to.projectileCount) > 0;
    default:
      return true;
  }
}

/**
 * The purchase-side lines: one per upgrade variable whose displayed value
 * really changes on the next level. A capped weapon states that plainly
 * instead of inventing an `n → n+1` delta (AC2, AC5).
 */
function buildPurchaseWeaponDetailLines(
  weaponId: WeaponId,
  level: number,
  upgradeSpecs: HangarWeaponDetailUpgradeLabels,
): HangarWeaponDetailLine[] {
  if (level >= MAX_PERMANENT_LEVEL) {
    return [{ label: 'No further level' }];
  }
  return diffWeaponLevelVariables(
    weaponId,
    level,
    level + 1,
    HANGAR_WEAPON_DETAIL_VARIABLES,
    { projection: displayedWeaponValue, applies: weaponDetailVariableApplies },
  ).map((change) => ({
    // The upgrade spec supplies the human label and description; a ladder
    // variable it does not name falls back to the raw variable name rather
    // than losing a line.
    label: upgradeSpecs[change.variable]?.label ?? change.variable,
    from: change.from,
    to: change.to,
    description: upgradeSpecs[change.variable]?.description,
  }));
}

/**
 * The equipped-side lines: what the weapon does at its current level — its
 * cadence, then every capability descriptor group it actually has, in the
 * fixed order `bounce`, `splits`, `orbitPods`, `aoe`, `hitscan`. No next-level
 * delta and no price is ever produced here (AC3).
 */
function buildEquippedWeaponDetailLines(
  weaponId: WeaponId,
  level: number,
): HangarWeaponDetailLine[] {
  const definition = resolveWeaponDefinition(weaponId, level);
  const lines: HangarWeaponDetailLine[] = [
    {
      label: 'Cadence',
      from: roundWeaponDetailValue(
        euclideanOnsetsPerBeat(resolveWeaponPattern(weaponId, level)),
      ),
    },
  ];
  if (definition.bounce !== undefined) {
    lines.push({ label: 'Bounce', from: definition.bounce });
  }
  if (definition.splits !== undefined) {
    lines.push({ label: 'Split', from: definition.splits });
  }
  if (definition.orbit !== undefined) {
    lines.push({ label: 'Orbit pods', from: definition.orbit.pods });
  }
  if (definition.aoe !== undefined) {
    lines.push({ label: 'Area', from: roundWeaponDetailValue(definition.aoe.radius) });
  }
  if (definition.hitscan !== undefined) {
    lines.push({
      label: 'Hitscan',
      from: roundWeaponDetailValue(definition.hitscan.length),
    });
  }
  return lines;
}

/**
 * Builds a weapon row's structured detail (pure, derived, copy-free).
 *
 * The detail says what the weapon is and — on the **purchase** side only —
 * exactly what the next level changes; the **equipped** side describes what
 * the weapon does at its current level. Every number is resolved from the
 * level maths and every label from `WEAPON_UPGRADE_SPECS`; no weapon copy is
 * authored here (AH-0MX4YBW9Y003F4AS AC1–AC5).
 *
 * @param row — a row carrying the catalogue entry id; a non-weapon row (hull,
 *   modifier, power-up, saved build, deploy, restart) or an unknown id yields
 *   `null`.
 * @param options — the side, the row's permanent level and the injectable
 *   catalogue/label tables.
 * @returns the structured detail, or `null` when the row is not a weapon.
 */
export function buildHangarWeaponDetail(
  row: { readonly id?: string } | null | undefined,
  options: HangarWeaponDetailOptions,
): HangarWeaponDetail | null {
  const id = row?.id;
  if (id === undefined) return null;
  const catalogue = options.catalogue ?? HANGAR_CATALOGUE;
  const entry = catalogue.find((candidate) => candidate.id === id);
  if (entry === undefined || entry.kind !== 'weapon') return null;
  const level = Number.isFinite(options.level)
    ? Math.max(0, Math.floor(options.level))
    : 0;
  const upgradeSpecs = options.upgradeSpecs ?? WEAPON_UPGRADE_SPECS;
  return {
    title: entry.name,
    summary: entry.description,
    lines: options.side === 'purchase'
      ? buildPurchaseWeaponDetailLines(entry.weaponId, level, upgradeSpecs)
      : buildEquippedWeaponDetailLines(entry.weaponId, level),
  };
}

/**
 * Formats one structured weapon-detail line as a detail-panel body line.
 *
 * A purchase line reads `Label: from → to — description` (the description is
 * the upgrade spec's copy, omitted when the line has none); an equipped line
 * reads `Label: value`; the capped notice is the bare `No further level`.
 * Colour is never the only signal, so the words carry the meaning (CVD
 * policy).
 *
 * @param line — the structured line to format.
 * @returns the rendered body line.
 */
export function formatHangarWeaponDetailLine(
  line: HangarWeaponDetailLine,
): string {
  if (line.to !== undefined) {
    const delta = `${line.label}: ${line.from} → ${line.to}`;
    return line.description ? `${delta} — ${line.description}` : delta;
  }
  if (line.from !== undefined) return `${line.label}: ${line.from}`;
  return line.label;
}

/**
 * The weapon detail lines the centre panel appends for one weapon row, in
 * reading order (pure). The purchase side carries the next-level delta and the
 * equipped side carries the current-level facts; both come from the one
 * structured model, so the panel never authors a second copy of a number.
 *
 * @param entry — the catalogue weapon entry.
 * @param side — which relationship to the weapon the row expresses.
 * @param level — the row's current permanent level.
 * @param catalogue — the catalogue the name/description are read from.
 * @returns the rendered body lines (empty for a non-weapon entry).
 */
function hangarWeaponDetailLines(
  entry: HangarEntry,
  side: HangarWeaponDetailSide,
  level: number,
  catalogue: readonly HangarEntry[],
): string[] {
  const detail = buildHangarWeaponDetail(entry, { side, level, catalogue });
  if (detail === null) return [];
  return detail.lines.map(formatHangarWeaponDetailLine);
}

/**
 * The centre detail panel's content for one row (or the no-focus fallback).
 *
 * Built by the model (AH-0MWW5JJLV000SK95), never by the renderer: the game
 * and the read-only gym describe a row identically, and the table is testable
 * without booting a scene. Every line is sourced from the shipped catalogue or
 * the pure economy verdicts already on the row — the panel never authors a
 * gameplay number.
 */
export interface HangarDetail {
  /** The option this detail describes (the row's name / action). */
  readonly heading: string;
  /** The body lines, in reading order. */
  readonly lines: readonly string[];
}

/** The heading the no-focus deployment fallback renders. */
export const HANGAR_DEPLOYMENT_DETAIL_HEADING = 'DEPLOYMENT READY';

/** A catalogue/power-up id as its display name, falling back to the id. */
function hangarDisplayName(
  id: string,
  catalogue: readonly HangarEntry[],
): string {
  const entry = findHangarEntry(id, catalogue);
  if (entry !== null) return entry.name;
  const powerUp = (
    POWER_UP_CATALOGUE as Readonly<Record<string, { readonly name: string }>>
  )[id];
  return powerUp?.name ?? id;
}

/** One modifier's effect in words (never a raw kind token). */
function formatModifierEffect(effect: ModifierEffect): string {
  switch (effect.kind) {
    case 'extra-lives': {
      const lives = toCount(effect.lives);
      return `+${lives} starting life${lives === 1 ? '' : 'es'}`;
    }
    case 'defence':
      return `+${toCount(effect.rating)} defence rating`;
    case 'defence-skill':
      return (
        `${effect.skill.name} (+${toCount(effect.skill.bonus)}`
        + ` vs ${effect.skill.bossType})`
      );
    case 'hull-upgrade':
      return `hull training: ${effect.bucket} +${toCount(effect.level)}`;
  }
}

/** The kind-specific fact lines for a catalogue entry (description excluded). */
function hangarEntryFactLines(entry: HangarEntry): string[] {
  switch (entry.kind) {
    case 'hull': {
      const lines = [
        `Defence ${toCount(entry.baseDefence)} · Lives ${toCount(entry.runStats.startingLives)}`
          + ` · Speed ×${entry.runStats.speedMultiplier}`,
        `Upgrades: armour ${toCount(entry.upgrades.armour)}`
          + ` · firepower ${toCount(entry.upgrades.firepower)}`
          + ` · systems ${toCount(entry.upgrades.systems)}`,
      ];
      if (entry.skill !== undefined) {
        lines.push(
          `Bot skill: ${entry.skill.name} +${toCount(entry.skill.bonus)}`
            + ` vs ${entry.skill.bossType}`,
        );
      }
      return lines;
    }
    case 'weapon':
      return [];
    case 'modifier':
      return [`Effect: ${formatModifierEffect(entry.effect)}`];
    case 'power-up':
      return [];
    case 'evolution':
      // The row already names both halves and the evolved description; the
      // fact lines add the gate, so the detail panel explains what unlocks it.
      return [
        `Fuses: ${entry.baseIds.join(' + ')}`,
        `Gate: both halves at LV ${EVOLUTION_MIN_HALF_LEVEL}+`,
      ];
  }
}

/** A matchup verdict with its non-colour marker (`▲ EFFECTIVE`). */
function matchupWord(matchup: BossMatchup): string {
  if (matchup === 'strong') return `${HANGAR_STRONG_MARKER} EFFECTIVE`;
  if (matchup === 'weak') return `${HANGAR_WEAK_MARKER} RESISTED`;
  return `${HANGAR_NEUTRAL_MARKER} NEUTRAL`;
}

/** The deployment the `▶ DEPLOY` row will launch, as summary lines. */
function deploymentSummaryLines(
  deployment: HangarWarDeployment,
  catalogue: readonly HangarEntry[],
): string[] {
  const weapons = deployment.startingWeapons.map((id) =>
    hangarDisplayName(id, catalogue));
  const modifiers = deployment.modifiers.map((id) =>
    hangarDisplayName(id, catalogue));
  const powerUps = deployment.powerUpLevels.map(
    (row) => `${hangarDisplayName(row.id, catalogue)} Lv ${row.level}`,
  );
  const target = deployment.hexId === null
    ? 'no hex'
    : `hex ${deployment.hexId}`;
  return [
    `Hull: ${hangarDisplayName(deployment.hullId, catalogue)}`,
    `Starting weapons: ${weapons.length > 0 ? weapons.join(', ') : 'none'}`,
    `Modifiers: ${modifiers.length > 0 ? modifiers.join(', ') : 'none'}`,
    `Power-ups: ${powerUps.length > 0 ? powerUps.join(', ') : 'none'}`,
    `Target: ${target} · aggression ${deployment.aggression}`
      + ` · level ${deployment.startLevel}`,
  ];
}

/** The row collections the detail map is built from. */
interface HangarDetailRowsInput {
  readonly unlockRows: readonly HangarUnlockRow[];
  readonly hullOptions: readonly HangarHullOption[];
  readonly weaponOptions: readonly HangarWeaponOption[];
  readonly equipOptions: readonly HangarEquipOption[];
  readonly powerUpOptions: readonly HangarPowerUpOption[];
  readonly modifierOptions: readonly HangarModifierOption[];
  readonly buildOptions: readonly HangarBuildOption[];
  readonly savedBuildRows: readonly HangarSavedBuildRow[];
  readonly buildoutRow: HangarBuildoutRow;
  readonly deployRow: HangarDeployRow;
  readonly mapRow: HangarMapRow;
  readonly restartRow: HangarRestartRow;
  readonly suggestedLoadout: AutoLoadoutSuggestion;
}

/**
 * A weapon `LOADOUT` row's state word for the centre detail panel.
 *
 * Blocked weapons read `BLOCKED (SLOTS FULL)` (never `AVAILABLE`), so the
 * detail panel agrees with the row marker: a trimmed weapon is not flying, and
 * the panel must not imply it can be toggled into the run.
 */
function weaponOptionState(option: HangarWeaponOption): string {
  if (option.blocked) return 'BLOCKED (SLOTS FULL)';
  return option.equipped ? 'EQUIPPED' : 'AVAILABLE';
}

/** The state word of an equip-shop row (kebab-case reason, humanised). */
function equipOptionState(state: HangarEquipState): string {
  if (state === 'slots-full') return 'SLOTS FULL';
  return state.toUpperCase();
}

/**
 * Builds the centre detail panel's content for every row, plus the no-focus
 * fallback (pure).
 *
 * Every fact comes from the shipped catalogue entry, the row's own economy
 * verdict or the pure deployment payload — so the panel cannot disagree with
 * the row it describes, and no second pricing/equip rule is invented here.
 *
 * @param payload — the payload the rows were built from (never mutated).
 * @param catalogue — the tree the rows were resolved against.
 * @param rows — the built row collections.
 * @param deployment — the deployment the `▶ DEPLOY` row will launch.
 * @returns the details keyed by row key, and the no-focus fallback.
 */
export function buildHangarDetailMap(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[],
  rows: HangarDetailRowsInput,
  deployment: HangarWarDeployment,
): { byKey: Record<string, HangarDetail>; fallback: HangarDetail } {
  const byKey: Record<string, HangarDetail> = {};
  const levels = hangarPermanentLevels(payload.hangar);

  for (const row of rows.unlockRows) {
    const entry = findHangarEntry(row.id, catalogue);
    const lines: string[] = [];
    if (entry !== null) {
      lines.push(entry.description);
      lines.push(...hangarEntryFactLines(entry));
    }
    if (row.kind === 'weapon' && row.matchup !== null) {
      lines.push(`Matchup: ${matchupWord(row.matchup)}`);
    }
    if (row.level !== null && row.maxLevel !== null) {
      lines.push(`Permanent level ${row.level}/${row.maxLevel}`);
    }
    if (entry !== null && row.kind === 'weapon') {
      lines.push(...hangarWeaponDetailLines(
        entry,
        'purchase',
        row.level ?? 0,
        catalogue,
      ));
    }
    lines.push(`Purchase price: ${row.priceLabel}`);
    if (row.upgradePriceLabel !== null) {
      lines.push(`Next level: ${row.upgradePriceLabel}`);
    }
    lines.push(`State: ${row.actionLabel}`);
    byKey[row.key] = { heading: row.name, lines };
  }

  for (const option of rows.hullOptions) {
    const entry = findHangarEntry(option.id, catalogue);
    const lines = entry !== null
      ? [entry.description, ...hangarEntryFactLines(entry)]
      : [];
    lines.push(`State: ${option.equipped ? 'EQUIPPED' : 'AVAILABLE'}`);
    byKey[option.key] = { heading: option.name, lines };
  }

  for (const option of rows.weaponOptions) {
    const entry = findHangarEntry(option.id, catalogue);
    const lines = entry !== null ? [entry.description] : [];
    lines.push(`Matchup: ${matchupWord(option.matchup)}`);
    const level = currentUpgradeLevel(levels, option.id);
    lines.push(`Permanent level ${level}/${MAX_PERMANENT_LEVEL}`);
    if (entry !== null) {
      lines.push(...hangarWeaponDetailLines(entry, 'equipped', level, catalogue));
    }
    lines.push(`State: ${weaponOptionState(option)}`);
    byKey[option.key] = { heading: option.name, lines };
  }

  for (const option of rows.equipOptions) {
    const entry = findHangarEntry(option.id, catalogue);
    const lines = entry !== null ? [entry.description] : [];
    // The plan's current permanent level, from the same model field the row
    // label uses, in the wording the `LOADOUT` weapon detail already carries
    // (AH-0MXB1JDJH006S9YM AC2) — the panel can never disagree with its row.
    lines.push(`Permanent level ${option.level}/${MAX_PERMANENT_LEVEL}`);
    lines.push(`Per-sortie price: ${option.priceLabel}`);
    if (option.shortfallLabel !== null) {
      lines.push(`Missing: ${option.shortfallLabel}`);
    }
    lines.push(`State: ${equipOptionState(option.state)}`);
    byKey[option.key] = { heading: option.name, lines };
  }

  // The non-weapon `BUILD` rows are the complement of the equipped rows above;
  // their detail reuses the same catalogue facts and state word as their kind,
  // so a row moving between `LOADOUT` and `BUILD` keeps one description. Weapon
  // rows are already described by the `equipOptions` loop (same key).
  for (const build of rows.buildOptions) {
    if (build.kind === 'weapon') continue;
    const entry = findHangarEntry(build.id, catalogue);
    const lines = entry !== null
      ? [entry.description, ...hangarEntryFactLines(entry)]
      : [];
    if (build.kind === 'power-up') {
      lines.push(`Permanent level ${build.option.level}/${MAX_PERMANENT_LEVEL}`);
      lines.push(`State: ${build.option.blocked ? 'BLOCKED (slots full)' : 'OFF'}`);
    } else if (build.kind === 'modifier') {
      lines.push('State: OFF');
    } else {
      lines.push('State: AVAILABLE');
    }
    byKey[build.key] = { heading: build.name, lines };
  }

  for (const option of rows.modifierOptions) {
    const entry = findHangarEntry(option.id, catalogue);
    const lines = entry !== null
      ? [entry.description, ...hangarEntryFactLines(entry)]
      : [];
    lines.push(`State: ${option.equipped ? 'ON' : 'OFF'}`);
    byKey[option.key] = { heading: option.name, lines };
  }

  for (const option of rows.powerUpOptions) {
    const entry = findHangarEntry(option.id, catalogue);
    const description = entry?.description
      ?? (POWER_UP_CATALOGUE as Readonly<Record<string, { readonly description: string }>>)
        [option.id]?.description;
    const lines = description !== undefined ? [description] : [];
    lines.push(`Permanent level ${option.level}/${MAX_PERMANENT_LEVEL}`);
    lines.push(
      `State: ${option.blocked
        ? 'BLOCKED (slots full)'
        : option.equipped
          ? 'INSTALLED'
          : 'OFF'}`,
    );
    byKey[option.key] = { heading: option.name, lines };
  }

  for (const row of rows.savedBuildRows) {
    const build = row.buildId === null
      ? null
      : payload.hangar.savedBuilds?.find((entry) => entry.id === row.buildId) ?? null;
    const lines: string[] = [];
    switch (row.verb) {
      case 'save':
        lines.push('Capture the currently equipped ship as a new saved build.');
        break;
      case 'cycle':
        lines.push(`Selected build: ${row.name}`);
        break;
      case 'apply':
        if (build !== null) {
          lines.push(`Hull: ${hangarDisplayName(build.hullId, catalogue)}`);
          lines.push(
            `Starting weapons: ${build.startingWeapons.length > 0
              ? build.startingWeapons.map((id) => hangarDisplayName(id, catalogue)).join(', ')
              : 'none'}`,
          );
          lines.push(
            `Modifiers: ${build.modifiers.length > 0
              ? build.modifiers.map((id) => hangarDisplayName(id, catalogue)).join(', ')
              : 'none'}`,
          );
        }
        break;
      case 'rename':
        lines.push(`Rename “${row.name}”.`);
        break;
      case 'delete':
        lines.push(`Delete “${row.name}”.`);
        break;
    }
    byKey[row.key] = { heading: row.name, lines };
  }

  const deploymentLines = deploymentSummaryLines(deployment, catalogue);
  byKey[rows.buildoutRow.key] = {
    heading: 'APPLY SUGGESTED BUILDOUT',
    lines: [
      'Replace the loadout with the boss-aware suggestion.',
      `Equips: ${rows.suggestedLoadout.startingWeapons.length > 0
        ? rows.suggestedLoadout.startingWeapons
          .map((id) => hangarDisplayName(id, catalogue))
          .join(', ')
        : 'none'}`,
    ],
  };
  byKey[rows.deployRow.key] = { heading: 'DEPLOY', lines: deploymentLines };
  byKey[rows.mapRow.key] = {
    heading: 'HEX MAP',
    lines: ['Open the ring map to inspect or choose a target hex.'],
  };
  byKey[rows.restartRow.key] = {
    heading: 'RESTART WAR',
    lines: [
      'Resets the war to its starting position (best score kept).',
      'Two-step confirm: activate the row twice.',
    ],
  };

  return {
    byKey,
    fallback: {
      heading: HANGAR_DEPLOYMENT_DETAIL_HEADING,
      lines: deploymentLines,
    },
  };
}

/**
 * The detail the centre panel shows for `key`, falling back to the deployment
 * summary when nothing is focused (pure).
 */
export function buildHangarDetail(
  model: Pick<HangarScreenModel, 'detailByKey' | 'defaultDetail'>,
  key: string | null,
): HangarDetail {
  if (key === null) return model.defaultDetail;
  return model.detailByKey[key] ?? model.defaultDetail;
}

/**
 * Builds the complete hangar-screen model (pure).
 *
 * Reading order is the focus order: the unlock tree first, then the `LOADOUT`
 * rows (the equipped hull, starting weapons, power-ups and modifiers), then the
 * `BUILD` rows (every owned-but-unequipped item), the saved builds, then the
 * `⚡ APPLY SUGGESTED BUILDOUT` row, the deployment, the map and the restart
 * rows. Only actionable rows enter the focus order (the buildout row always
 * is).
 *
 * @param payload — the payload to present (never mutated).
 * @param catalogue — the tree to present (injectable for tests/fixtures).
 * @param options — target hex, ring definitions and restart state.
 * @returns the model rendered by the game and the gym.
 */
export function buildHangarScreenModel(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
  options: HangarScreenModelOptions = {},
): HangarScreenModel {
  // One resolution for the whole screen: the deploy row resolves the target
  // through the shared deployment builder, and the intel/matchups read that
  // resolved hex — never a second `selectDeploymentHex` call that could
  // disagree with what `▶ DEPLOY` launches at (AH-0MWMT4QXF0095CBN).
  const deployRow = buildHangarDeployRow(payload, catalogue, {
    targetHexId: options.targetHexId ?? null,
  });
  // An injected override wins; otherwise the ring is generated from the
  // payload seed (AH-0MWLE7628003D0V5) so the deploy row keeps its boss intel
  // and matchup tags all the way out.
  const ringIndex =
    typeof payload.ring.ringIndex === 'number' &&
    Number.isFinite(payload.ring.ringIndex) &&
    payload.ring.ringIndex >= 1
      ? Math.trunc(payload.ring.ringIndex)
      : 1;
  const definitions =
    options.definitions ?? ringDefinitionsFor(payload.seed, ringIndex);
  const target = deployRow.hexId === null
    ? null
    : definitions.find((entry) => entry.id === deployRow.hexId) ?? null;
  const bossIntel = buildHangarBossIntel(deployRow.hexId, definitions);
  const unlockRows = buildHangarUnlockRows(payload, catalogue, target);
  const hullOptions = buildHangarHullOptions(payload, catalogue);
  // The deployment the ▶ DEPLOY row describes, resolved once so the weapon and
  // power-up rows' installed/blocked split is read from exactly the launch the
  // run builds (`buildHangarDeployRow` resolves the same pure payload).
  const deployment = buildHangarDeployment(payload, {
    catalogue,
    hexId: options.targetHexId ?? null,
  });
  const weaponOptions = buildHangarWeaponOptions(
    payload,
    catalogue,
    target,
    deployment,
  );
  const equipOptions = buildHangarEquipOptions(payload, catalogue, deployment);
  const powerUpOptions = buildHangarPowerUpOptions(
    payload,
    catalogue,
    deployment,
  );
  // The `BUILD` list is the complement of the `LOADOUT` rows across all four
  // kinds, built from the same resolved deployment so the two lists cannot
  // disagree about what is equipped (parent AH-0MXB0G6V4002V0Z4 AC1/AC2).
  const buildOptions = buildHangarBuildOptions(payload, catalogue, deployment);
  // The suggestion is fitted against exactly the intel the screen publishes
  // (`bossIntel`), never a second target resolution, so the row's count and
  // the deployed loadout agree with the TARGET INTEL block above them.
  const suggestedLoadout = selectAutoLoadout(payload, bossIntel, catalogue);
  const buildoutRow = buildHangarBuildoutRow(suggestedLoadout);
  const modifierOptions = buildHangarModifierOptions(payload, catalogue);
  const mapRow = buildHangarMapRow();
  const restartRow = buildHangarRestartRow(options.restartArmed === true);
  const savedBuildRows = buildHangarSavedBuildRows(
    payload,
    options.savedBuildIndex ?? 0,
  );
  const focusOrder = [
    ...unlockRows.filter((row) => row.actionable).map((row) => row.key),
    ...hullOptions.filter((row) => row.actionable).map((row) => row.key),
    ...weaponOptions.filter((row) => row.actionable).map((row) => row.key),
    ...powerUpOptions.filter((row) => row.actionable).map((row) => row.key),
    ...modifierOptions.filter((row) => row.actionable).map((row) => row.key),
    // The `BUILD` rows follow the `LOADOUT` rows they complement, in the same
    // reading order the right column renders (parent AH-0MXB0G6V4002V0Z4 AC1).
    ...buildOptions.filter((row) => row.actionable).map((row) => row.key),
    ...savedBuildRows.filter((row) => row.actionable).map((row) => row.key),
    // The apply-suggested-buildout row sits with the loadout it replaces and
    // immediately before the deployment it feeds, so keyboard reach matches
    // the screen's reading order (AH-0MWOWEF3Q008BO5J).
    buildoutRow.key,
    deployRow.key,
    // The navigation row follows the primary action, mirroring `HexMapScene`'s
    // convention of placing its own navigation row last in the focus order.
    mapRow.key,
    // The restart row is the last row on screen — a destructive action sits
    // last so a stray Enter never reaches it by accident.
    restartRow.key,
  ];
  // The centre detail panel's content is part of the model (not the renderer),
  // so the game and the gym describe a row identically and the table is
  // testable without a scene (AH-0MWW5JJLV000SK95).
  const details = buildHangarDetailMap(
    payload,
    catalogue,
    {
      unlockRows,
      hullOptions,
      weaponOptions,
      equipOptions,
      powerUpOptions,
      modifierOptions,
      buildOptions,
      savedBuildRows,
      buildoutRow,
      deployRow,
      mapRow,
      restartRow,
      suggestedLoadout,
    },
    deployment,
  );
  return {
    title: HANGAR_SCREEN_TITLE,
    salvageLine: formatSalvageLine(payload),
    ringLine: formatRingLine(payload.ring),
    unlockRows,
    hullOptions,
    weaponOptions,
    equipOptions,
    powerUpOptions,
    modifierOptions,
    buildOptions,
    deployRow,
    suggestedLoadout,
    buildoutRow,
    mapRow,
    restartRow,
    savedBuildMessage: options.savedBuildMessage ?? null,
    savedBuildRows,
    bossIntel,
    focusOrder,
    detailByKey: details.byKey,
    defaultDetail: details.fallback,
  };
}

/**
 * The attract bot's next hangar move (pure): buy the cheapest useful unlock,
 * or — when nothing is buyable — accept the active hull and loadout and
 * deploy. Never returns "wait", so the demo can never stall on this screen.
 *
 * @param payload — the current payload (never mutated).
 * @param catalogue — the tree to shop in (injectable for tests/fixtures).
 * @returns the decision.
 */
export function hangarAttractDecision(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): HangarAttractDecision {
  const entry = cheapestUsefulUnlock(
    payload.hangar,
    { ringIndex: payload.ring.ringIndex },
    catalogue,
  );
  if (entry !== null) return { kind: 'buy', entryId: entry.id };
  return {
    kind: 'deploy',
    hullId: resolveActiveHull(payload.hangar),
    loadout: resolveActiveLoadout(payload.hangar),
  };
}

/** The result of a pure hangar update: a fresh payload, or a refusal. */
export interface HangarUpdateResult {
  /** Whether the update happened. */
  readonly ok: boolean;
  /** Why a purchase was refused (`null` when it happened / not a purchase). */
  readonly reason:
    | 'owned'
    | 'gated'
    | 'prerequisite'
    | 'unaffordable'
    | 'unknown'
    | null;
  /** The payload after the update (always fresh; the input is untouched). */
  readonly payload: HangarWarPayload;
}

/** The result of a pure upgrade update: a fresh payload, or a refusal. */
export interface HangarUpgradeUpdateResult {
  /** Whether the upgrade happened. */
  readonly ok: boolean;
  /** Why the upgrade was refused (`null` when it happened). */
  readonly reason: UpgradeRefusal | null;
  /** What was spent (the zero price on refusal). */
  readonly spent: HangarPrice;
  /** The payload after the upgrade (always fresh; the input is untouched). */
  readonly payload: HangarWarPayload;
}

/**
 * Buys one catalogue entry and returns the updated payload (pure).
 *
 * Delegates every rule to the economy's `buy`, opting in to
 * `equipOnPurchase` so a hangar-screen purchase lands owned **and** armed in
 * one payload (parent AH-0MWL5PAP2001XYYF, producer Q1 = C refined): a hull
 * becomes the active hull, a starting weapon joins the loadout and a modifier
 * is switched on. A refusal still changes neither ownership nor the loadout.
 * The caller persists the result through the hangar-war store, so the spend and
 * the auto-equip can never land separately.
 */
export function purchaseHangarEntry(
  payload: HangarWarPayload,
  entryId: string,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): HangarUpdateResult {
  const entry = findHangarEntry(entryId, catalogue);
  if (entry === null) {
    return { ok: false, reason: 'unknown', payload: clonePayload(payload) };
  }
  const result = buy(
    payload.hangar,
    entry,
    { ringIndex: payload.ring.ringIndex },
    { equipOnPurchase: true },
  );
  const next = clonePayload(payload);
  next.hangar = result.hangar;
  return { ok: result.ok, reason: result.reason, payload: next };
}

/**
 * Buys the next permanent level of an owned level-bearing kind and returns the
 * updated payload (pure).
 *
 * Delegates every rule to the hangar-war store's `buyHangarUpgrade` (which
 * feeds the **one** pure economy rule, `buyUpgrade`, the fleet's persisted
 * levels and writes the raised snapshot back into the payload); this updater
 * only carries the war's ring context, exactly as {@link purchaseHangarEntry}
 * does for {@link buy}. It opts in to `equipOnUpgrade` so an upgraded weapon
 * is auto-fitted like a purchased plan (no extra charge; skipped when the
 * shared six-slot trim would discard it) — this item
 * AH-0MXTN19QE0043XF4. The caller persists the result through
 * `hangarWarStore.saveHangarWarPayload`, so the spent currency, the raised
 * level and the auto-fit can never land separately.
 *
 * A refusal (`unknown` / `non-upgradeable` / `unowned` / `capped` /
 * `unaffordable`) spends nothing and raises no level, so a stale UI can never
 * buy a level the economy did not authorise.
 *
 * @param payload — the persistent war payload (never mutated).
 * @param kindId — the owned weapon/power-up id to upgrade.
 * @returns the upgrade outcome and the payload to persist.
 */
export function upgradeHangarKind(
  payload: HangarWarPayload,
  kindId: string,
): HangarUpgradeUpdateResult {
  const outcome = buyHangarUpgrade(
    payload,
    kindId,
    { ringIndex: payload.ring.ringIndex },
    { equipOnUpgrade: true },
  );
  return {
    ok: outcome.ok,
    reason: outcome.reason,
    spent: outcome.spent,
    payload: outcome.payload,
  };
}

/**
 * Equips an owned hull and returns the updated payload (pure).
 * *
 * An unowned/unknown hull leaves the payload unchanged (the economy refuses
 * it), so a corrupt UI selection can never deploy an unowned ship.
 */
export function equipHangarHull(
  payload: HangarWarPayload,
  hullId: string,
): HangarUpdateResult {
  const next = clonePayload(payload);
  next.hangar = equipHull(payload.hangar, hullId);
  return { ok: next.hangar.activeHull === hullId, reason: null, payload: next };
}

/** The result of a priced per-sortie equip: a fresh payload, or the refusal. */
export interface HangarEquipUpdateResult {
  /** Whether the weapon was built and fitted. */
  readonly ok: boolean;
  /** The first blocking reason (`null` when it happened / not a weapon). */
  readonly reason:
    | 'unowned'
    | 'unaffordable'
    | 'already-fitted'
    | 'slots-full'
    | 'unknown'
    | null;
  /** What was spent (the zero price on refusal). */
  readonly spent: HangarPrice;
  /** The payload after the equip (always fresh; the input is untouched). */
  readonly payload: HangarWarPayload;
}

/**
 * Builds and fits a plan-owned weapon for the next sortie and returns the updated
 * payload (pure, priced).
 *
 * This is the explicit `BUILD` action of the right-hand build list (parent
 * AH-0MX6S3ZQ1009CRMS AC3/AC5). It delegates every rule to the economy's
 * `equipWeapon` — plan ownership, the 50 % floored minerals-only price and the
 * `unowned` / `unaffordable` / `already-fitted` / `slots-full` refusals — so the
 * screen can never re-price the build, and a build the shared six-slot trim
 * would discard is refused with no minerals spent (producer decision C,
 * AH-0MXB390SP003VGMN). Auto-fit, the suggested buildout and a saved-build
 * apply never call it: only the player's explicit activation spends minerals.
 *
 * @param payload — the persistent war payload (never mutated).
 * @param weaponId — the plan-owned weapon id to build and fit.
 * @param catalogue — the tree to resolve against (injectable for tests).
 * @returns the equip outcome and the payload to persist.
 */
export function equipHangarWeapon(
  payload: HangarWarPayload,
  weaponId: string,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): HangarEquipUpdateResult {
  const entry = findHangarEntry(weaponId, catalogue);
  if (entry === null || entry.kind !== 'weapon') {
    return {
      ok: false,
      reason: 'unknown',
      spent: { minerals: 0, cores: 0 },
      payload: clonePayload(payload),
    };
  }
  const result = equipWeapon(payload.hangar, entry, {
    ringIndex: payload.ring.ringIndex,
  });
  const next = clonePayload(payload);
  next.hangar = result.hangar;
  return {
    ok: result.ok,
    reason: result.reason,
    spent: result.spent,
    payload: next,
  };
}

/**
 * Scraps a fitted weapon's build for the next sortie (pure, refunding its paid
 * price).
 *
 * Unequipping is a scrap: the build leaves both the loadout and the owned set,
 * and the minerals actually paid for it are credited back (`0` for a starter,
 * plan-included or hex-granted build). The permanent plan and its level
 * survive. Delegates to the economy's `unequipWeapon` so the screen cannot
 * invent a different scrap/refund rule
 * (parent AH-0MXB0G6V4002V0Z4 AC4, child AH-0MXB2CA2A000E82Q).
 */
export function unequipHangarWeapon(
  payload: HangarWarPayload,
  weaponId: string,
): HangarUpdateResult {
  const next = clonePayload(payload);
  next.hangar = unequipWeapon(payload.hangar, weaponId);
  return { ok: true, reason: null, payload: next };
}

/** The result of applying the boss-aware suggestion: a fresh payload.
 *
 * `changed` is what the scene branches on: an already-suggested loadout needs
 * no further `saveHangarWarPayload` write, so re-applying cannot churn the
 * persisted payload.
 */
export interface HangarBuildoutApplyResult {
  /** Whether the loadout actually changed (false when it already matched). */
  readonly changed: boolean;
  /** The selector result that was applied (the model publishes the same one). */
  readonly suggestion: AutoLoadoutSuggestion;
  /** The payload after the update (always fresh; the input is untouched). */
  readonly payload: HangarWarPayload;
}

/**
 * Equips the boss-aware suggestion as a full replacement loadout (pure).
 *
 * The one updater behind the `⚡ APPLY SUGGESTED BUILDOUT` row: it asks the
 * shared selector for its result, then writes it through the economy's
 * `equipLoadout` path — no selection, matchup or ownership rule is re-derived
 * here, and the equipped list is filtered to owned entries by the economy
 * exactly as every manual toggle is. Modifiers are carried across untouched
 * (the suggestion only ever selects starting weapons). The suggestion's
 * **granted power-ups** become the explicit `activeLoadout.powerUps`
 * selection, so the auto-loadout selector can install power-ups through the
 * same tri-state field a manual toggle writes.
 *
 * The selector ignores the current loadout by design (it is a stable fixed
 * point), so a second apply reports `changed: false` and re-applying cannot
 * duplicate or oscillate entries. An explicit apply is the **only** path that
 * replaces a hand-picked loadout; building the model never mutates payload
 * (producer Q1 = B).
 *
 * @param payload — the persistent war payload (never mutated).
 * @param catalogue — the tree ownership is resolved against (defaults shipped).
 * @param target — the target hex's generated lists (the model's `bossIntel`),
 *   or `null` for an undefined/unknown target (every weapon neutral).
 * @returns whether anything changed, the applied suggestion and the fresh
 *   payload to persist.
 */
export function applyAutoLoadout(
  payload: HangarWarPayload,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
  target: MatchupDefinition | null = null,
): HangarBuildoutApplyResult {
  const suggestion = selectAutoLoadout(payload, target, catalogue);
  const current = resolveActiveLoadout(payload.hangar, catalogue);
  const next = clonePayload(payload);
  next.hangar = equipLoadout(payload.hangar, {
    startingWeapons: [...suggestion.startingWeapons],
    modifiers: payload.hangar.activeLoadout.modifiers,
    powerUps: suggestion.grantedPowerUps.map((pick) => pick.id),
  });
  const applied = resolveActiveLoadout(next.hangar, catalogue);
  return {
    changed: !sameIds(applied.startingWeapons, current.startingWeapons)
      || !sameIds(applied.powerUps ?? [], current.powerUps ?? []),
    suggestion,
    payload: next,
  };
}

/** Whether two id lists are equal in order and content. */
function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * Toggles one owned starting weapon in the active loadout (pure).
 *
 * Every toggle is allowed, including removing the last equipped weapon: an
 * empty starting-weapon selection is a legal loadout, so the player can deploy
 * with only the ship's permanent cannon (AH-0MVZJ6V1J001DA9D). The result
 * reports whether the requested change actually landed.
 */
export function toggleHangarWeapon(
  payload: HangarWarPayload,
  weaponId: string,
): HangarUpdateResult {
  const current = resolveActiveLoadout(payload.hangar).startingWeapons;
  const equipped = current.includes(weaponId);
  const requested = equipped
    ? current.filter((id) => id !== weaponId)
    : [...current, weaponId];
  const next = clonePayload(payload);
  next.hangar = equipLoadout(payload.hangar, {
    startingWeapons: requested,
    modifiers: payload.hangar.activeLoadout.modifiers,
    // Carry the raw tri-state through untouched so a weapon toggle never
    // materialises an absent selection or drops an explicit one.
    powerUps: payload.hangar.activeLoadout.powerUps,
  });
  const applied = resolveActiveLoadout(next.hangar).startingWeapons;
  return {
    ok: equipped
      ? !applied.includes(weaponId)
      : applied.includes(weaponId),
    reason: null,
    payload: next,
  };
}

/**
 * Toggles one owned permanent modifier on the active loadout (pure).
 *
 * Unlike starting weapons there is no minimum: a fleet may deploy with no
 * modifier at all, so toggling is always allowed for an owned modifier.
 */
export function toggleHangarModifier(
  payload: HangarWarPayload,
  modifierId: string,
): HangarUpdateResult {
  const current = resolveActiveLoadout(payload.hangar).modifiers;
  const equipped = current.includes(modifierId);
  const requested = equipped
    ? current.filter((id) => id !== modifierId)
    : [...current, modifierId];
  const next = clonePayload(payload);
  next.hangar = equipLoadout(payload.hangar, {
    startingWeapons: payload.hangar.activeLoadout.startingWeapons,
    modifiers: requested,
    // Preserve the raw power-up tri-state across a modifier toggle.
    powerUps: payload.hangar.activeLoadout.powerUps,
  });
  const applied = resolveActiveLoadout(next.hangar).modifiers;
  return {
    ok: equipped ? !applied.includes(modifierId) : applied.includes(modifierId),
    reason: null,
    payload: next,
  };
}

/**
 * Toggles one owned level-bearing power-up in the deployment selection (pure).
 *
 * The selection is read through `resolveActiveLoadout`, so the first toggle on
 * a save without the field starts from **every owned power-up** (today's
 * behaviour) and then writes an explicit list — deselecting one keeps the
 * rest selected. The write routes through `equipLoadout`, which filters the
 * list to owned, catalogue-known, level-bearing ids, so a corrupt or stale id
 * can never be installed. An empty selection (`[]`) is legal: the player may
 * deploy with no power-up installed.
 *
 * Toggling changes the **selection**, not the six-slot accounting; the
 * deployment's shared cap still trims what the run actually grants, and the
 * screen marks a selected-but-trimmed row `blocked` through the same rule.
 *
 * @param payload — the persistent war payload (never mutated).
 * @param powerUpId — the owned power-up id to toggle.
 * @returns the fresh payload and whether the requested change landed.
 */
export function toggleHangarPowerUp(
  payload: HangarWarPayload,
  powerUpId: string,
): HangarUpdateResult {
  const ownedPowerUps = ownedLevelBearingPowerUpLevels(payload.hangar).map(
    (row) => row.id as string,
  );
  // An unowned/unknown/non-level-bearing id is a no-op that leaves the raw
  // tri-state untouched (absent stays absent), so a stale UI can never
  // materialise a selection from an id the economy would drop.
  if (!ownedPowerUps.includes(powerUpId)) {
    return { ok: false, reason: null, payload: clonePayload(payload) };
  }
  const current = resolveActiveLoadout(payload.hangar).powerUps ?? [];
  const selected = current.includes(powerUpId);
  const requested = selected
    ? current.filter((id) => id !== powerUpId)
    : [...current, powerUpId];
  const next = clonePayload(payload);
  next.hangar = equipLoadout(payload.hangar, {
    startingWeapons: payload.hangar.activeLoadout.startingWeapons,
    modifiers: payload.hangar.activeLoadout.modifiers,
    powerUps: requested,
  });
  const applied = resolveActiveLoadout(next.hangar).powerUps ?? [];
  return {
    ok: selected
      ? !applied.includes(powerUpId)
      : applied.includes(powerUpId),
    reason: null,
    payload: next,
  };
}

/**
 * Resets the war to its documented starting position (pure).
 *
 * Returns a **fresh** payload with the hangar back to its starting kit (the
 * basic hull and **no catalogue weapon** — the first deployment is cannon-only
 * — no modifiers, zero salvage), the ring back to `ringIndex` 1 with no hexes,
 * `pendingAttacks` empty and `frontierTick` 0. `createDefaultPayload` draws no
 * starter (AH-0MXBCFE36007SV9C), so a restart never re-draws one; a legacy
 * war's recorded starter is left untouched. Two things are carried across the
 * reset:
 *
 * - **`bestScore` is preserved** — the all-time hangar-war record survives the
 *   reset (operator decision Q2 = b), so a restart never erases the best score.
 * - **A fresh random seed** — the caller supplies one (production uses the
 *   shared `randomSeed()`; tests inject a fixed seed), so a restart starts a
 *   genuinely new war (operator decision Q3 = a).
 *
 * The input payload is never mutated (it is a pure updater beside
 * {@link purchaseHangarEntry}/{@link equipHangarHull}/{@link toggleHangarWeapon}/
 * {@link toggleHangarModifier}); the caller persists the result through
 * `hangarWarStore`. The payload schema is unchanged: a reset refills the
 * existing v1 shape, so there is no version bump and no migration
 * (AH-0MW8F7NH1002PQE3).
 *
 * @param payload — the payload to reset (never mutated).
 * @param seed — the fresh war's seed (normalised by `createDefaultPayload`).
 * @returns a fresh payload in the starting position with `bestScore` kept.
 */
export function restartHangarWar(
  payload: HangarWarPayload,
  seed: number,
): HangarWarPayload {
  const fresh = createDefaultPayload(seed);
  // Saved builds survive a war reset (AH-0MWL8C6FE008G1E7): they are a
  // "what you own" meta-layer, not war progress, so thread them through
  // beside `bestScore` while the rest of the hangar resets to starters.
  return {
    ...fresh,
    hangar: {
      ...fresh.hangar,
      savedBuilds: payload.hangar.savedBuilds,
    },
    bestScore: toCount(payload.bestScore),
  };
}

// ── Saved ship configurations (AH-0MWL8C6FE008G1E7) ───────────────────────
//
// Four pure payload updaters + the name-entry keystroke helpers. The screen
// only presents and persists: capture (save), apply, rename and delete all
// delegate the economy/payload work to the pure core and return a fresh
// payload for the single `saveHangarWarPayload` write.

/**
 * The result of applying a saved build through the screen updater.
 */
export interface HangarBuildApplyResult {
  /** Whether the whole build was purchased and equipped. */
  readonly ok: boolean;
  /** The first blocking reason, or `'unknown-build'` when the id is gone. */
  readonly reason: SavedBuildRefusalReason | 'unknown-build' | null;
  /** The exact shortfall (zeroes when ok). */
  readonly shortfall: SavedBuildShortfall;
  /** The payload after the update (fresh; the input is untouched). */
  readonly payload: HangarWarPayload;
}

/** The empty shortfall the updater reports on success. */
const EMPTY_SAVED_BUILD_SHORTFALL: SavedBuildShortfall = Object.freeze({
  entries: [],
  minerals: 0,
  cores: 0,
});

/**
 * Applies a saved build — purchases and equips every part atomically, or
 * refuses with the exact shortfall and applies nothing (pure, AC2/AC3/AC6).
 *
 * Delegates the atomic apply to the economy's one `applySavedBuild` reducer
 * with the war's ring context, then writes the fresh hangar into a fresh
 * payload. An unknown build id (`'unknown-build'`) is the only refusal that
 * is not the economy's — it means the id was deleted after the UI listed it.
 * Persisting the result is the caller's one `saveHangarWarPayload` call.
 *
 * @param payload — the persistent war payload (never mutated).
 * @param buildId — the saved build's id.
 * @returns the apply outcome and the payload to persist.
 */
export function applyHangarBuild(
  payload: HangarWarPayload,
  buildId: string,
): HangarBuildApplyResult {
  const builds = payload.hangar.savedBuilds ?? [];
  const build = builds.find((candidate) => candidate.id === buildId);
  if (build === undefined) {
    return {
      ok: false,
      reason: 'unknown-build',
      shortfall: EMPTY_SAVED_BUILD_SHORTFALL,
      payload: clonePayload(payload),
    };
  }
  const result = applySavedBuild(payload.hangar, build, {
    ringIndex: payload.ring.ringIndex,
  });
  const next = clonePayload(payload);
  next.hangar = result.hangar;
  return {
    ok: result.ok,
    reason: result.reason,
    shortfall: result.shortfall,
    payload: next,
  };
}

/**
 * Captures the currently equipped ship as a named saved build (pure, AC1).
 *
 * The id is the caller-supplied stable id (the pure core never invents one),
 * so a scene can keep using the same id for an overwrite. Saving never spends
 * currency. Persisting the result is the caller's one `saveHangarWarPayload`
 * call.
 *
 * @param payload — the persistent war payload (never mutated).
 * @param id — the stable build id for the new/overwritten entry.
 * @param name — the display name (trimmed and length-bounded).
 * @returns a fresh payload carrying the captured build.
 */
export function saveHangarBuild(
  payload: HangarWarPayload,
  id: string,
  name: string,
): HangarWarPayload {
  const build = captureShipBuild(payload.hangar, { id, name });
  const next = clonePayload(payload);
  const builds = [...(next.hangar.savedBuilds ?? [])];
  const index = builds.findIndex((candidate) => candidate.id === id);
  if (index >= 0) builds[index] = build;
  else builds.push(build);
  next.hangar.savedBuilds = builds;
  return next;
}

/**
 * Renames a saved build, keeping its id stable (pure, AC4).
 *
 * An unknown id leaves the payload unchanged (a fresh, unmutated clone), so a
 * stale UI selection can never resurrect a deleted build.
 *
 * @param payload — the persistent war payload (never mutated).
 * @param buildId — the saved build's id.
 * @param name — the new display name (trimmed and length-bounded).
 * @returns a fresh payload with the renamed build, or unchanged for an unknown id.
 */
export function renameHangarBuild(
  payload: HangarWarPayload,
  buildId: string,
  name: string,
): HangarWarPayload {
  const next = clonePayload(payload);
  const builds = next.hangar.savedBuilds ?? [];
  const index = builds.findIndex((candidate) => candidate.id === buildId);
  if (index < 0) return next;
  const trimmed = name.trim().slice(0, MAX_SAVED_BUILD_NAME_LENGTH);
  if (trimmed === '') return next;
  builds[index] = { ...builds[index], name: trimmed };
  return next;
}

/**
 * Deletes a saved build (pure, AC4/AC5).
 *
 * Deletion is reachable for every entry because every saved build gets its own
 * delete row. An unknown id is a no-op. Persisting the result is the caller's
 * one `saveHangarWarPayload` call.
 *
 * @param payload — the persistent war payload (never mutated).
 * @param buildId — the saved build's id.
 * @returns a fresh payload without the build.
 */
export function deleteHangarBuild(
  payload: HangarWarPayload,
  buildId: string,
): HangarWarPayload {
  const next = clonePayload(payload);
  const builds = next.hangar.savedBuilds ?? [];
  next.hangar.savedBuilds = builds.filter((candidate) => candidate.id !== buildId);
  return next;
}

/**
 * Whether a keystroke contributes a printable character to a build name
 * (child AH-0MWLE95BV000MWGF).
 *
 * Printable letters/digits/space are accepted; everything else (arrows, Enter,
 * Backspace, Escape, Tab) is a command the scene handles before this check.
 */
export function isNameEntryChar(key: string): boolean {
  if (key.length !== 1) return false;
  return (
    (key >= 'a' && key <= 'z') ||
    (key >= 'A' && key <= 'Z') ||
    (key >= '0' && key <= '9') ||
    key === ' '
  );
}

/**
 * Appends one printable character to a name-entry buffer (pure).
 *
 * Upper-cases the character (the game has no text cursor), and ignores the
 * key once the buffer is at {@link MAX_SAVED_BUILD_NAME_LENGTH} so a name can
 * never grow past the persisted bound.
 */
function appendNameEntryChar(buffer: string, key: string): string {
  if (!isNameEntryChar(key)) return buffer;
  if (buffer.length >= MAX_SAVED_BUILD_NAME_LENGTH) return buffer;
  const upper = key === ' ' ? ' ' : key.toUpperCase();
  return buffer + upper;
}

/** Backspace on a name-entry buffer (pure): drops the last character. */
export function backspaceNameEntry(buffer: string): string {
  return buffer.slice(0, -1);
}

/**
 * The pure name-entry transition the scene feeds every captured key: a
 * printable char appends, backspace drops, and anything else is a no-op.
 *
 * The scene owns the mode (save vs rename) and the submit keys (Enter
 * commits, Esc cancels) — this helper only turns raw keys into buffer
 * changes, so the keystroke rules are table-testable without a scene.
 *
 * @param buffer — the current name buffer.
 * @param key — the captured key (Phaser/KeyboardEvent `key` value).
 * @returns the next buffer.
 */
export function advanceNameEntry(buffer: string, key: string): string {
  if (key === 'Backspace') return backspaceNameEntry(buffer);
  return appendNameEntryChar(buffer, key);
}

/** Whether a non-empty trimmed name can be committed. */
export function isCommitableNameEntry(buffer: string): boolean {
  return buffer.trim() !== '';
}

/**
 * The events the two-step restart confirm reacts to.
 *
 * The scene owns the armed bit and its timer; this union is the pure input the
 * transition function consumes, so the confirm semantics are table-testable
 * without a scene (AH-0MW8F7NH1002PQE3).
 */
export type HangarRestartEvent =
  | { readonly kind: 'activate' }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'focus'; readonly key: string | null }
  | { readonly kind: 'leave' };

/** The outcome of one {@link advanceRestartConfirm} transition. */
export interface HangarRestartTransition {
  /** The armed state after the event. */
  readonly armed: boolean;
  /** True only when this event commits the reset (the second activation). */
  readonly reset: boolean;
}

/**
 * The pure two-step confirm state machine for the restart row
 * (AH-0MW8F7NH1002PQE3).
 *
 * Starting from `armed`:
 *
 * - **`activate`** — idle → arms (no reset); armed → **commits the reset** and
 *   disarms. This is why a stray Enter only ever arms; a second deliberate
 *   activation is required to wipe the war.
 * - **`timeout`** — always disarms (the confirm window expired).
 * - **`focus`** — moving focus away from the restart row disarms; focusing the
 *   restart row itself leaves the state untouched.
 * - **`leave`** — leaving the screen always disarms.
 *
 * @param armed — whether the row is currently armed.
 * @param event — the event to apply.
 * @returns the next armed bit and whether this event commits the reset.
 */
export function advanceRestartConfirm(
  armed: boolean,
  event: HangarRestartEvent,
): HangarRestartTransition {
  switch (event.kind) {
    case 'activate':
      return armed
        ? { armed: false, reset: true }
        : { armed: true, reset: false };
    case 'timeout':
      return { armed: false, reset: false };
    case 'focus':
      // Only focus moving to another row disarms; focus staying on (or moving
      // to) the restart row keeps the confirm step intact.
      return { armed: event.key === RESTART_ROW_KEY ? armed : false, reset: false };
    case 'leave':
      return { armed: false, reset: false };
  }
}

/** Optional rendering knobs for {@link renderHangarScreen}. */
export interface HangarScreenRenderOptions {
  /** Bottom hint line (defaults to {@link HANGAR_SCREEN_HINT}). */
  readonly hint?: string;
  /**
   * Invoked after every focus change with the newly focused row key (or `null`
   * when no row is focusable). The shipped scene uses it to disarm the restart
   * row whenever focus leaves it, so the two-step confirm cannot survive a
   * focus move (AH-0MW8F7NH1002PQE3).
   */
  readonly onFocusChange?: (key: string | null) => void;
}

/** The actions a rendered hangar screen invokes. */
export interface HangarScreenHandlers {
  /** Buy an unlock (`BUY` rows only). */
  onBuy(entryId: string): void;
  /** Buy the next permanent level of an owned kind (`UPGRADE` rows only). */
  onUpgrade(kindId: string): void;
  /** Equip an owned hull. */
  onEquipHull(hullId: string): void;
  /**
   * Scrap a fitted weapon (the `LOADOUT` row): removes its build from both the
   * loadout and the owned set and credits the price actually paid for it, so
   * the row moves to `BUILD` at its rebuild price. A legacy war's resolved
   * starter entry keeps its ownership and refunds `0`.
   */
  onUnequipWeapon(weaponId: string): void;
  /**
   * Build and fit a plan-owned weapon for the next sortie (the priced BUILD
   * row). Explicit and priced: never called by auto-fit or a suggestion.
   */
  onEquipWeapon?(weaponId: string): void;
  /** Toggle an owned level-bearing power-up in the deployment selection. */
  onTogglePowerUp(powerUpId: string): void;
  /** Toggle an owned permanent modifier on the loadout. */
  onToggleModifier(modifierId: string): void;
  /**
   * Equip the suggested buildout (the `⚡ APPLY SUGGESTED BUILDOUT` row).
   *
   * Optional so a read-only render — the gym, a preview — can present the row
   * with the identical label while activating nothing
   * (AH-0MWOWEF3Q008BO5J). The screen wires it to `applyAutoLoadout`.
   */
  onApplyBuildout?(): void;
  /** Launch a deployment at `hexId` (the ▶ DEPLOY row). */
  onDeploy(hexId: string | null): void;
  /** Open the hex map (the `⌗ HEX MAP` row). */
  onOpenMap(): void;
  /** Reset the war to its starting position (the `⟲ RESTART WAR` row). */
  onRestart(): void;
  /** Capture the current ship as a saved build (the `＋ SAVE` row). */
  onSaveBuild?(): void;
  /** Advance the selected saved build (the `◀ ▶ SAVED BUILD` row). */
  onCycleBuild?(): void;
  /** Purchase and equip the selected saved build (the `▶ FLY` row). */
  onApplyBuild?(buildId: string): void;
  /** Rename the selected saved build (the `✎ RENAME` row). */
  onRenameBuild?(buildId: string): void;
  /** Delete the selected saved build (the `✖ DELETE` row). */
  onDeleteBuild?(buildId: string): void;
}

/** Optional model-building knobs for {@link buildHangarScreenModel}. */
export interface HangarScreenModelOptions {
  /**
   * Whether the restart row is armed (the second step of the two-step confirm).
   * Defaults to `false` (idle).
   */
  readonly restartArmed?: boolean;
  /**
   * The hex the player chose on the map (transient launch data). When omitted
   * the model describes the deployment's own default — the weakest unheld hex
   * — so the intel always names the hex `▶ DEPLOY` would actually launch at.
   */
  readonly targetHexId?: string | null;
  /**
   * The ring definitions to read (injectable for tests/fixtures). Defaults to
   * the seed-generated ring, so the game and the gym can never present a
   * scene-local copy of the intel.
   */
  readonly definitions?: readonly HexRingDefinition[];
  /**
   * The index of the currently selected saved build (the drop-down position).
   * Clamped to the list; defaults to the first build (AH-0MWL8C6FE008G1E7).
   */
  readonly savedBuildIndex?: number;
  /**
   * A transient message to show above the restart row (e.g. an apply
   * refusal's shortfall). `null`/omitted renders nothing.
   */
  readonly savedBuildMessage?: string | null;
}

/** One rendered row, exposed for tests and screen queries. */
export interface HangarScreenRow {
  /** Row key (matches {@link HangarScreenModel.focusOrder}). */
  key: string;
  /** Rendered text. */
  label: string;
  /** Whether the row can be activated. */
  actionable: boolean;
  /**
   * The weapon's matchup verdict rendered for this row, or `null` for a
   * non-weapon row (which keeps its existing rendering).
   */
  matchup: BossMatchup | null;
  /**
   * Whether {@link matchup} is rendered in the strong/weak colour with its
   * backing tint (AH-0MWOQSV7P002IC5Y).
   *
   * Comes from the model, never from this row's {@link actionable} flag: a
   * read-only render reports every row non-actionable while showing the game's
   * highlights, so the two can never disagree.
   */
  matchupHighlighted: boolean;
  /** The Phaser text object rendering the row. */
  text: Phaser.GameObjects.Text;
}

/** An axis-aligned rectangle in screen pixels. */
export interface HangarScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The handle returned by {@link renderHangarScreen}. */
export interface HangarScreenView {
  /** The model rendered (detached from any caller state). */
  readonly model: HangarScreenModel;
  /**
   * The screen's framed sections in reading order — one `{ key, heading, rect }`
   * per panel, from the single rect table ({@link HANGAR_SECTION_RECTS}).
   */
  readonly sections: readonly HangarSection[];
  /** The centre detail panel's current content (focused row or fallback). */
  getDetail(): HangarDetail;
  /** Every rendered row, in reading order. */
  readonly rows: readonly HangarScreenRow[];
  /** The focused row key, or `null` when no row is focusable. */
  getFocusedKey(): string | null;
  /** Moves focus to `key` when it is focusable (deterministic test seam). */
  focusRow(key: string): boolean;
  /** Activates the focused row (what Enter/Space does). */
  activateFocused(): void;
  /**
   * The first unlock-tree row currently visible (the scroll offset, in rows).
   * `0` when the whole tree fits or nothing has scrolled.
   */
  getUnlockScroll(): number;
  /**
   * Scrolls the unlock tree by `delta` rows (positive = down), clamped to the
   * model. Returns the applied offset so a caller can assert the clamp.
   */
  scrollUnlockRows(delta: number): number;
  /** Whether `key` is an unlock row inside the visible window (test seam). */
  isUnlockRowVisible(key: string): boolean;
  /**
   * The pointer scroll affordances rendered beside the unlock tree. They are
   * not model rows (so the keyboard focus order is unchanged), but a pointer
   * user can click them to reveal the rows either side of the window.
   */
  readonly scrollControls: {
    readonly up: Phaser.GameObjects.Text;
    readonly down: Phaser.GameObjects.Text;
  };
  /**
   * The first right-column entry currently visible (the scroll offset, in
   * entries). `0` when the column fits or nothing has scrolled
   * (AH-0MWWRQ8PX0088NQR).
   */
  getRightScroll(): number;
  /**
   * Scrolls the right-hand column by `delta` entries (positive = down), clamped
   * to the model. Returns the applied offset so a caller can assert the clamp.
   */
  scrollRightRows(delta: number): number;
  /** Whether `key` is a right-column row inside the visible window (test seam). */
  isRightColumnRowVisible(key: string): boolean;
  /**
   * The pointer scroll affordances rendered beside the right-hand column,
   * mirroring the unlock tree's.
   */
  readonly rightScrollControls: {
    readonly up: Phaser.GameObjects.Text;
    readonly down: Phaser.GameObjects.Text;
  };
  /**
   * The detail panel's content for `key` (the read-only seam the gym parity
   * test reads: a weapon row's centre-panel body, without focusing it).
   */
  getDetailFor(key: string): HangarDetail;
  /** Destroys the rendered objects and detaches the keyboard listener. */
  destroy(): void;
}

/** Neon colours reused across rows (GDD §7.1). */
const ROW_COLOR = '#00ff88';
const DISABLED_COLOR = '#555555';
const HEADING_COLOR = '#00ffff';
const TEXT_COLOR = '#88ffff';

/**
 * Matchup highlight colours (AH-0MWMT4QXF0095CBN).
 *
 * The glyph tag is the primary signal and these colours are the secondary one
 * (repo CVD policy: never colour-only). Both are deliberately distinct from the
 * ordinary actionable green ({@link ROW_COLOR}) and disabled grey
 * ({@link DISABLED_COLOR}).
 */
export const HANGAR_STRONG_COLOR = '#aaff00';
export const HANGAR_WEAK_COLOR = '#ff5577';

/**
 * Backing tints for the matchup rows, so a strong/weak row is still
 * recognisable as a highlight without relying on the hue.
 */
export const HANGAR_STRONG_BACKGROUND = '#162600';
export const HANGAR_WEAK_BACKGROUND = '#2a000c';

/** The labelled target-intel section (AH-0MWMT4QXF0095CBN). */
export const HANGAR_INTEL_HEADING = 'TARGET INTEL';
export const HANGAR_INTEL_BOSS_LABEL = 'BOSS';
export const HANGAR_INTEL_STRENGTHS_LABEL = 'STRENGTHS';
export const HANGAR_INTEL_WEAKNESSES_LABEL = 'WEAKNESSES';
/** The explicit fallback an unknown/ungenerated hex renders. */
export const HANGAR_INTEL_UNKNOWN = 'unknown';
/** An generated list with no entries renders as this (not "unknown"). */
export const HANGAR_INTEL_NONE = 'none';
/** The heading suffix when the war has no target hex (an empty ring). */
export const HANGAR_INTEL_NO_HEX = 'no hex';

/**
 * ## The framed three-column layout (AH-0MWW5JJLV000SK95)
 *
 * The screen is grouped into bounded, headed, hairline-framed panels — the same
 * design language the hex map draws ({@link ./sectionPanel}, extracted from
 * `hexMap.ts` so the two screens cannot drift) — and the panels are one rect
 * table ({@link HANGAR_SECTION_RECTS}) so the layout cannot drift between
 * sections:
 *
 * | Key | Holds |
 * |---|---|
 * | `target-intel` | the target hex's generated boss intel |
 * | `unlocks` | the purchase tree (scrollable) |
 * | `detail` | the centre detail panel for the focused row (or the deployment) |
 * | `selector` | hulls, loadout, modifiers and saved builds (scrollable) |
 * | `actions` | the fixed buildout / restart / map / deploy rows |
 *
 * Left is the tree, centre the detail, right the deployment selector — the
 * producer's stated arrangement. Every rect lies inside the 960×540 frame and
 * no two overlap; the layout invariants are pinned by the tests.
 */
export type HangarSectionKey =
  | 'target-intel'
  | 'unlocks'
  | 'detail'
  | 'selector'
  | 'actions';

/** One rendered section: its identity, heading and bounded rect. */
export interface HangarSection {
  /** Section key. */
  readonly key: HangarSectionKey;
  /** The section's heading. */
  readonly heading: string;
  /** The bounded region the section draws inside. */
  readonly rect: SectionRect;
}

/** The headings the framed panels render (single-sourced). */
export const HANGAR_DETAIL_HEADING = 'OPTION DETAIL';
export const HANGAR_SELECTOR_HEADING = 'DEPLOYMENT SELECTOR';
export const HANGAR_UNLOCKS_PANEL_HEADING = 'UNLOCKS';
export const HANGAR_ACTIONS_HEADING = 'ACTIONS';

/**
 * The section layout at 960×540 — one rect table, no rect overlapping another.
 *
 * The left column (366px) holds `target-intel` above `unlocks`; the centre
 * (270px) is the detail panel; the right (292px) is the deployment selector;
 * the footer band is the fixed actions block. Heights are derived from the
 * model's row counts and pinned by the
 * non-overlap / row-fit / in-frame tests.
 */
export const HANGAR_SECTION_RECTS: Readonly<
  Record<HangarSectionKey, SectionRect>
> = {
  'target-intel': { x: 8, y: 108, width: 366, height: 78 },
  unlocks: { x: 8, y: 192, width: 366, height: 214 },
  detail: { x: 382, y: 108, width: 270, height: 298 },
  selector: { x: 660, y: 108, width: 292, height: 298 },
  actions: { x: 8, y: 410, width: 944, height: 106 },
};

/**
 * The screen's sections in reading order (pure) — the registry published on
 * {@link HangarScreenView.sections}, so the game, the gym and the tests share
 * one source of truth for every panel's key, heading and rect.
 */
export function buildHangarSections(
  model: Pick<HangarScreenModel, 'bossIntel'>,
): HangarSection[] {
  return [
    {
      key: 'target-intel',
      heading: `${HANGAR_INTEL_HEADING} — ${model.bossIntel.hexId ?? HANGAR_INTEL_NO_HEX}`,
      rect: HANGAR_SECTION_RECTS['target-intel'],
    },
    {
      key: 'unlocks',
      heading: HANGAR_UNLOCKS_PANEL_HEADING,
      rect: HANGAR_SECTION_RECTS.unlocks,
    },
    {
      key: 'detail',
      heading: HANGAR_DETAIL_HEADING,
      rect: HANGAR_SECTION_RECTS.detail,
    },
    {
      key: 'selector',
      heading: HANGAR_SELECTOR_HEADING,
      rect: HANGAR_SECTION_RECTS.selector,
    },
    {
      key: 'actions',
      heading: HANGAR_ACTIONS_HEADING,
      rect: HANGAR_SECTION_RECTS.actions,
    },
  ];
}

/** Layout constants (derived from the rect table so they cannot drift). */
const LEFT_X = sectionBodyX(HANGAR_SECTION_RECTS.unlocks);
const RIGHT_X = sectionBodyX(HANGAR_SECTION_RECTS.selector);
const CENTRE_X = sectionBodyX(HANGAR_SECTION_RECTS.detail);
const TITLE_Y = 34;
const SALVAGE_Y = 70;
const RING_Y = 90;

/** Vertical step between rows in either column. */
export const HANGAR_ROW_STEP = 14;

/**
 * Y positions of the target-intel block (inside its `target-intel` panel).
 * Exported so the layout assertion pins the same geometry the renderer draws.
 */
export const HANGAR_INTEL_HEADING_Y =
  HANGAR_SECTION_RECTS['target-intel'].y + 6;
export const HANGAR_INTEL_FIRST_LINE_Y =
  sectionBodyY(HANGAR_SECTION_RECTS['target-intel']);
export const HANGAR_INTEL_LINE_STEP = 18;

/** Y of the `UNLOCKS` heading inside its panel and of the first tree row. */
export const HANGAR_UNLOCKS_HEADING_Y =
  HANGAR_SECTION_RECTS.unlocks.y + 6;
export const HANGAR_UNLOCK_ROW_START_Y =
  sectionBodyY(HANGAR_SECTION_RECTS.unlocks);

/** The Y of unlock-tree row `index` (single-sourced with the renderer). */
export function hangarUnlockRowY(index: number): number {
  return HANGAR_UNLOCK_ROW_START_Y + index * HANGAR_ROW_STEP;
}

/**
 * The unlock tree is taller than the space above the fixed bottom block at the
 * full 23-row roster, so it renders through a fixed-height **viewport** and
 * scrolls instead of colliding with the buildout/restart/map/deploy rows
 * (AH-0MWWI3ONJ004QRR9).
 *
 * The window holds 12 rows (11 × 14 px = 154 px of row steps), ending one row
 * step above the pointer scroll affordance and clear of the top bottom-block
 * slot (`HANGAR_BUILDOUT_ROW_Y`). Every constant is single-sourced with the
 * renderer and the layout spec, so a future roster change cannot silently
 * reintroduce the collision.
 */
export const HANGAR_UNLOCK_VISIBLE_ROWS = 12;

/** The Y of the first row inside the unlock viewport (the top of the window). */
export const HANGAR_UNLOCK_VIEWPORT_TOP_Y = HANGAR_UNLOCK_ROW_START_Y;

/** The Y of the last row that fits inside the unlock viewport. */
export const HANGAR_UNLOCK_VIEWPORT_BOTTOM_Y =
  HANGAR_UNLOCK_ROW_START_Y
  + (HANGAR_UNLOCK_VISIBLE_ROWS - 1) * HANGAR_ROW_STEP;

/**
 * The Y of the pointer scroll affordance, directly beneath the viewport and
 * above the fixed bottom block.
 */
export const HANGAR_UNLOCK_SCROLL_INDICATOR_Y =
  HANGAR_UNLOCK_ROW_START_Y + HANGAR_UNLOCK_VISIBLE_ROWS * HANGAR_ROW_STEP;

/**
 * The largest scroll offset a window of `visible` slots allows for `total`
 * entries (`0` when everything fits).
 *
 * The one shared window rule behind both the unlock tree and the right-hand
 * column (AH-0MWWRQ8PX0088NQR), so the two columns scroll identically and only
 * the row source differs.
 */
export function hangarWindowMax(total: number, visible: number): number {
  return Math.max(0, total - visible);
}

/**
 * The scroll offset that keeps `index` inside a `visible`-slot window.
 *
 * Pure and total: the renderer, the pointer affordances and the navigation
 * spec share this one rule, so a focused row can never be scrolled out of view.
 * The returned offset is not clamped to the list's maximum — the caller clamps
 * it once against {@link hangarWindowMax}.
 */
export function hangarWindowScrollForFocus(
  index: number,
  scroll: number,
  visible: number,
): number {
  if (index < scroll) return index;
  if (index >= scroll + visible) {
    return index - visible + 1;
  }
  return scroll;
}

/** Whether `index` is inside a `visible`-slot window at scroll offset `scroll`. */
export function hangarWindowRowVisible(
  index: number,
  scroll: number,
  visible: number,
): boolean {
  return index >= scroll && index < scroll + visible;
}

/**
 * The largest scroll offset (in rows) the unlock viewport allows. `0` when the
 * whole tree fits, so callers can treat a scrollable list and a short one alike.
 */
export function hangarUnlockMaxScroll(
  model: Pick<HangarScreenModel, 'unlockRows'>,
): number {
  return hangarWindowMax(
    model.unlockRows.length,
    HANGAR_UNLOCK_VISIBLE_ROWS,
  );
}

/**
 * The scroll offset that keeps unlock row `index` inside the visible window.
 *
 * Pure and total: the renderer, the pointer affordances and the navigation
 * spec share this one rule, so a focused row can never be scrolled out of view.
 * The returned offset is not clamped to the model's maximum — the caller clamps
 * it once against {@link hangarUnlockMaxScroll}.
 */
export function hangarUnlockScrollForFocus(
  index: number,
  scroll: number,
): number {
  return hangarWindowScrollForFocus(index, scroll, HANGAR_UNLOCK_VISIBLE_ROWS);
}

/** Whether unlock row `index` is inside the window at scroll offset `scroll`. */
export function hangarUnlockRowVisible(
  index: number,
  scroll: number,
): boolean {
  return hangarWindowRowVisible(index, scroll, HANGAR_UNLOCK_VISIBLE_ROWS);
}

/** The right-hand column's section and row geometry (single-sourced). */
export interface HangarRightColumnLayout {
  /** Y of each hull row (the equipped one, then any `BUILD` hull). */
  readonly hullRowY: readonly number[];
  readonly loadoutHeadingY: number;
  /** Y of each equipped (`LOADOUT`) weapon row. */
  readonly weaponRowY: readonly number[];
  /** Y of each installed power-up row (in the LOADOUT block, after weapons). */
  readonly powerUpRowY: readonly number[];
  /** Y of each modifier row (equipped, then any `BUILD` modifier). */
  readonly modifierRowY: readonly number[];
  /** Y of the `BUILD` heading (below the `LOADOUT` rows). */
  readonly buildHeadingY: number;
  /** Y of each priced `BUILD` weapon row. */
  readonly equipRowY: readonly number[];
  /** Y of the `SAVED BUILDS` heading (below the `BUILD` rows). */
  readonly savedBuildHeadingY: number;
  /** Y of each saved-build row (below the heading). */
  readonly savedBuildRowY: readonly number[];
}

/**
 * The right-hand column is taller than the space above the fixed bottom block
 * once a player owns many starting weapons, so — exactly like the unlock tree
 * — it renders through a fixed-height viewport and scrolls rather than
 * colliding with the buildout/restart/map/deploy rows (AH-0MWWRQ8PX0088NQR).
 *
 * The column is one **ordered entry list** (section headings included), so the
 * window is row-count-driven: a future roster change needs no new cap. The
 * window holds 16 entries (15 × 14 px = 210 px), ending one step above the
 * pointer scroll affordance and clear of the top bottom-block slot.
 */
export const HANGAR_RIGHT_VISIBLE_ROWS = 16;

/** The Y of the first entry inside the right-column viewport (its top). */
export const HANGAR_RIGHT_VIEWPORT_TOP_Y =
  sectionBodyY(HANGAR_SECTION_RECTS.selector);

/** The Y of the last entry that fits inside the right-column viewport. */
export const HANGAR_RIGHT_VIEWPORT_BOTTOM_Y =
  HANGAR_RIGHT_VIEWPORT_TOP_Y
  + (HANGAR_RIGHT_VISIBLE_ROWS - 1) * HANGAR_ROW_STEP;

/**
 * The Y of the right-column pointer scroll affordance, directly beneath the
 * viewport and above the fixed bottom block.
 */
export const HANGAR_RIGHT_SCROLL_INDICATOR_Y =
  HANGAR_RIGHT_VIEWPORT_TOP_Y + HANGAR_RIGHT_VISIBLE_ROWS * HANGAR_ROW_STEP;

/**
 * The non-interactive line shown beneath the `BUILD` heading when the player
 * owns nothing that is waiting to be fitted (AH-0MX95OM5F000I5HM, parent
 * AH-0MXB0G6V4002V0Z4 AC4).
 *
 * It lives in the shared right-column entry list, so the game's `HangarScene`
 * and `GymHangar` render the identical text. At 44 characters it fits one 9 px
 * row line inside the 292 px selector column (the row-fit budget is 51
 * characters).
 */
export const HANGAR_BUILD_EMPTY_HINT =
  'Nothing to build — purchase plans on the left';

/**
 * One renderable entry in the right-hand column: a section heading, an
 * informative hint or a row.
 *
 * Keeping headings in the same ordered list as the rows is what lets the
 * column scroll as one window: when a section's rows overflow, its heading
 * scrolls with them instead of being stranded above the fold.
 */
export interface HangarRightColumnEntry {
  /** Unique key (`heading:<section>` for a heading; the row key for a row). */
  readonly key: string;
  /** Position in the ordered list (0-based) — sets the unscrolled Y. */
  readonly index: number;
  /** What the entry is; a heading or hint is never actionable. */
  readonly kind:
    | 'heading'
    | 'hint'
    | 'hull'
    | 'weapon'
    | 'equip'
    | 'power-up'
    | 'modifier'
    | 'saved-build';
  /** Rendered text. */
  readonly label: string;
  /** Whether the row can be activated (always false for a heading or hint). */
  readonly actionable: boolean;
  /** Matchup verdict for a weapon row; `null` everywhere else. */
  readonly matchup: BossMatchup | null;
  /**
   * Whether that verdict is highlighted (the model's own decision, never the
   * render-time `actionable` flag — AH-0MWOQSV7P002IC5Y). `false` everywhere
   * else.
   */
  readonly matchupHighlighted: boolean;
  /** Option/entry id for a hull/weapon/power-up/modifier row. */
  readonly rowId: string | null;
  /** Saved-build verb for a saved-build row. */
  readonly savedBuildVerb: HangarSavedBuildRow['verb'] | null;
  /** Selected saved build id for a saved-build row. */
  readonly savedBuildId: string | null;
}

/**
 * The right-hand column as one ordered list of renderable entries (pure).
 *
 * Reading order is the two complementary lists the parent defines
 * (AH-0MXB0G6V4002V0Z4 AC1): `LOADOUT` → the equipped hull, starting weapons,
 * power-ups and modifiers → `BUILD` → every owned-but-unequipped item (or the
 * empty-state hint) → `SAVED BUILDS` → saved-build rows. A single `LOADOUT`
 * heading (no separate `HULLS` / `MODIFIERS` blocks) is what lets the two lists
 * read as "what will fly" versus "what I can still fit", and it is also the
 * keyboard/pointer order because the renderer registers rows in this order.
 *
 * The `BUILD` heading is uppercase to match its sibling headings (`LOADOUT`,
 * `SAVED BUILDS`), and each row already carries its own exact price or state
 * (AC4). When the player owns nothing waiting to be fitted, one non-interactive
 * hint line explains the empty section and points at the left-hand `UNLOCKS`
 * shop.
 */
export function buildHangarRightColumnEntries(
  model: Pick<
    HangarScreenModel,
    | 'hullOptions'
    | 'weaponOptions'
    | 'powerUpOptions'
    | 'modifierOptions'
    | 'buildOptions'
    | 'savedBuildRows'
  >,
): HangarRightColumnEntry[] {
  const entries: HangarRightColumnEntry[] = [];
  const pushHeading = (section: string, label: string): void => {
    entries.push({
      key: `heading:${section}`,
      index: entries.length,
      kind: 'heading',
      label,
      actionable: false,
      matchup: null,
      matchupHighlighted: false,
      rowId: null,
      savedBuildVerb: null,
      savedBuildId: null,
    });
  };
  const pushRow = (
    key: string,
    kind: HangarRightColumnEntry['kind'],
    label: string,
    actionable: boolean,
    matchup: BossMatchup | null,
    matchupHighlighted: boolean,
    rowId: string | null,
  ): void => {
    entries.push({
      key,
      index: entries.length,
      kind,
      label,
      actionable,
      matchup,
      matchupHighlighted,
      rowId,
      savedBuildVerb: null,
      savedBuildId: null,
    });
  };

  // ── LOADOUT: exactly the equipped items, one kind order for both lists ──
  pushHeading('loadout', 'LOADOUT');
  for (const option of model.hullOptions) {
    pushRow(option.key, 'hull', option.label, option.actionable, null, false, option.id);
  }
  for (const option of model.weaponOptions) {
    pushRow(
      option.key,
      'weapon',
      option.label,
      option.actionable,
      option.matchup,
      option.matchupHighlighted,
      option.id,
    );
  }
  for (const option of model.powerUpOptions) {
    pushRow(
      option.key,
      'power-up',
      option.label,
      option.actionable,
      null,
      false,
      option.id,
    );
  }
  for (const option of model.modifierOptions) {
    pushRow(option.key, 'modifier', option.label, option.actionable, null, false, option.id);
  }

  // ── BUILD: every owned-but-unequipped item, or one explanatory hint ──
  pushHeading('build', 'BUILD');
  if (model.buildOptions.length === 0) {
    pushRow('hint:build', 'hint', HANGAR_BUILD_EMPTY_HINT, false, null, false, null);
  }
  for (const option of model.buildOptions) {
    // A weapon `BUILD` row keeps the `equip` entry kind so the renderer's
    // existing paid-build handler stays the one action for it (AC3).
    const kind: HangarRightColumnEntry['kind'] =
      option.kind === 'weapon' ? 'equip' : option.kind;
    pushRow(
      option.key,
      kind,
      option.label,
      option.actionable,
      null,
      false,
      option.id,
    );
  }

  pushHeading('saved-builds', 'SAVED BUILDS');
  for (const row of model.savedBuildRows) {
    entries.push({
      key: row.key,
      index: entries.length,
      kind: 'saved-build',
      label: row.label,
      actionable: row.actionable,
      matchup: null,
      matchupHighlighted: false,
      rowId: null,
      savedBuildVerb: row.verb,
      savedBuildId: row.buildId,
    });
  }

  return entries;
}

/**
 * Derives every Y in the right-hand column from its ordered entry list, so the
 * renderer, the scroll window and the layout test read one geometry and a new
 * row cannot silently collide with the fixed bottom-row block.
 *
 * The saved-build surface stays **compact and fixed-height** (one save row plus
 * a cycle/apply/rename/delete block for the selected build), so an unbounded
 * saved-build list never grows this geometry: the selected index cycles
 * instead of adding rows (AH-0MWL8C6FE008G1E7).
 */
export function hangarRightColumnLayout(
  model: Pick<
    HangarScreenModel,
    | 'hullOptions'
    | 'weaponOptions'
    | 'powerUpOptions'
    | 'modifierOptions'
    | 'buildOptions'
    | 'savedBuildRows'
  >,
): HangarRightColumnLayout {
  const entries = buildHangarRightColumnEntries(model);
  const yOf = (entry: HangarRightColumnEntry): number =>
    HANGAR_RIGHT_VIEWPORT_TOP_Y + entry.index * HANGAR_ROW_STEP;
  const headingY = (section: string): number => {
    const found = entries.find(
      (entry) => entry.kind === 'heading' && entry.key === `heading:${section}`,
    );
    return found === undefined ? HANGAR_RIGHT_VIEWPORT_TOP_Y : yOf(found);
  };
  const rowYs = (kind: HangarRightColumnEntry['kind']): number[] =>
    entries.filter((entry) => entry.kind === kind).map(yOf);

  return {
    hullRowY: rowYs('hull'),
    loadoutHeadingY: headingY('loadout'),
    weaponRowY: rowYs('weapon'),
    powerUpRowY: rowYs('power-up'),
    modifierRowY: rowYs('modifier'),
    buildHeadingY: headingY('build'),
    equipRowY: rowYs('equip'),
    savedBuildHeadingY: headingY('saved-builds'),
    savedBuildRowY: rowYs('saved-build'),
  };
}

/**
 * The largest scroll offset (in entries) the right-column viewport allows.
 * `0` when the whole column fits, so callers can treat a scrollable column and
 * a short one alike.
 */
export function hangarRightMaxScroll(
  model: Pick<
    HangarScreenModel,
    | 'hullOptions'
    | 'weaponOptions'
    | 'powerUpOptions'
    | 'modifierOptions'
    | 'buildOptions'
    | 'savedBuildRows'
  >,
): number {
  return hangarWindowMax(
    buildHangarRightColumnEntries(model).length,
    HANGAR_RIGHT_VISIBLE_ROWS,
  );
}

/**
 * The scroll offset that keeps right-column entry `index` inside its window.
 * Uses the same shared rule as the unlock tree, so a focused row can never be
 * scrolled out of view (AH-0MWWRQ8PX0088NQR).
 */
export function hangarRightScrollForFocus(
  index: number,
  scroll: number,
): number {
  return hangarWindowScrollForFocus(
    index,
    scroll,
    HANGAR_RIGHT_VISIBLE_ROWS,
  );
}

/** Whether right-column entry `index` is inside the window at `scroll`. */
export function hangarRightEntryVisible(
  index: number,
  scroll: number,
): boolean {
  return hangarWindowRowVisible(index, scroll, HANGAR_RIGHT_VISIBLE_ROWS);
}

/**
 * The lowest row Y the **unscrolled** model geometry reaches.
 *
 * This is the height either column would occupy without a viewport, so it is
 * deliberately expected to overflow at the full roster: the 23-row unlock tree
 * (AH-0MWWI3ONJ004QRR9) and, once a player owns many starting weapons, the
 * right-hand column (AH-0MWWRQ8PX0088NQR) both extend past the fixed bottom
 * block, which is exactly why the renderer windows and scrolls them. Layout
 * specs therefore assert overflow against this value and check that the two
 * *visible windows* stay above the block.
 */
export function hangarLowestRowY(model: HangarScreenModel): number {
  const right = hangarRightColumnLayout(model);
  const ys = [
    ...model.unlockRows.map((_, index) => hangarUnlockRowY(index)),
    ...right.hullRowY,
    ...right.weaponRowY,
    ...right.powerUpRowY,
    ...right.modifierRowY,
    ...right.equipRowY,
    ...right.savedBuildRowY,
  ];
  return ys.length === 0 ? 0 : Math.max(...ys);
}

/**
 * Y positions of the fixed bottom-row block (bottom of the screen, above the
 * hint line). Exported so a layout assertion can pin the spacing and so no
 * row silently collides as the block grows.
 *
 * Reading order on screen is buildout → restart → map → deploy, each 22 px
 * apart, with the primary deployment action closest to the hint line
 * (AH-0MW8F7NH1002PQE3; the buildout row joined the block in
 * AH-0MWOWEF3Q008BO5J).
 */
export const HANGAR_DEPLOY_ROW_Y = GAME_HEIGHT - 52;
export const HANGAR_MAP_ROW_Y = GAME_HEIGHT - 74;
export const HANGAR_RESTART_ROW_Y = GAME_HEIGHT - 96;
/**
 * Y of the `⚡ APPLY SUGGESTED BUILDOUT` row — the top slot of the fixed
 * bottom-row block, above the destructive restart row (AH-0MWOWEF3Q008BO5J).
 *
 * Keeping it in the fixed block means the row can never collide with a growing
 * unlock tree or loadout list; it sits directly above the deployment it feeds.
 */
export const HANGAR_BUILDOUT_ROW_Y = GAME_HEIGHT - 118;

/** Scene-level objects created by the renderer (destroyed together). */
interface RenderedRows {
  objects: Phaser.GameObjects.GameObject[];
  rows: HangarScreenRow[];
  byKey: Map<string, HangarScreenRow>;
}

/**
 * Row font size for the three-column layout (AH-0MWW5JJLV000SK95).
 *
 * Three columns at 960px cannot hold the existing row labels at 13px, so the
 * rows use the same 9px floor the hex map already established (never below
 * it). The unchanged label text is pinned to fit its column by the row-fit
 * budget test ({@link wrappedLineCount}).
 */
export const HANGAR_ROW_FONT_SIZE_PX = 9;
const HANGAR_ROW_FONT_SIZE = `${HANGAR_ROW_FONT_SIZE_PX}px`;

/** Sub-heading size inside the selector column (HULLS / LOADOUT / …). */
const HANGAR_SUBHEADING_FONT_SIZE = '10px';

/** The centre detail panel's body font size and line spacing. */
export const HANGAR_DETAIL_FONT_SIZE_PX = 10;
const HANGAR_DETAIL_FONT_SIZE = `${HANGAR_DETAIL_FONT_SIZE_PX}px`;
const HANGAR_DETAIL_LINE_SPACING = 2;

/**
 * Wraps detail lines to `columns` characters, greedily by word, so a detail
 * panel can render deterministic hard lines that the height budget can
 * measure.
 *
 * Exported so another bounded detail panel (the bot-upgrade screen's
 * `OPTION DETAIL`, AH-0MXGI0R120045NLG) wraps its content with the **same**
 * rule instead of carrying a second copy.
 */
export function wrapDetailLines(
  lines: readonly string[],
  columns: number,
  maxLines: number,
): string[] {
  const width = Math.max(1, columns);
  const wrapped: string[] = [];
  for (const line of lines) {
    let current = '';
    for (const word of line.split(/\s+/).filter((part) => part.length > 0)) {
      if (current.length === 0) {
        current = word;
      } else if (current.length + 1 + word.length <= width) {
        current = `${current} ${word}`;
      } else {
        wrapped.push(current);
        current = word;
      }
    }
    if (current.length > 0) wrapped.push(current);
    if (line.length === 0) wrapped.push('');
  }
  if (wrapped.length <= maxLines) return wrapped;
  const shown = wrapped.slice(0, Math.max(1, maxLines - 1));
  shown.push(`+${wrapped.length - shown.length} more`);
  return shown;
}

/** Renders a heading text and returns it (the scrolled columns need the ref). */
function heading(
  scene: Phaser.Scene,
  objects: Phaser.GameObjects.GameObject[],
  x: number,
  y: number,
  label: string,
): Phaser.GameObjects.Text {
  const text = scene.add.text(x, y, label, {
    fontFamily: 'monospace',
    fontSize: HANGAR_SUBHEADING_FONT_SIZE,
    color: HEADING_COLOR,
  });
  objects.push(text);
  return text;
}

/**
 * The row colour for a matchup verdict, falling back to the existing ones.
 *
 * The strong/weak colour is drawn only when the model says the verdict is
 * highlighted (the row's own action is available); a suppressed verdict keeps
 * the ordinary actionable/disabled colour and its `▲`/`▼` marker
 * (AH-0MWOQSV7P002IC5Y).
 */
function rowColour(
  actionable: boolean,
  matchup: BossMatchup | null,
  matchupHighlighted: boolean,
): string {
  if (matchupHighlighted && matchup === 'strong') return HANGAR_STRONG_COLOR;
  if (matchupHighlighted && matchup === 'weak') return HANGAR_WEAK_COLOR;
  return actionable ? ROW_COLOR : DISABLED_COLOR;
}

/** The backing tint for a matchup row (`undefined` keeps the plain style). */
function rowBackground(
  matchup: BossMatchup | null,
  matchupHighlighted: boolean,
): string | undefined {
  if (!matchupHighlighted) return undefined;
  if (matchup === 'strong') return HANGAR_STRONG_BACKGROUND;
  if (matchup === 'weak') return HANGAR_WEAK_BACKGROUND;
  return undefined;
}

/** Renders one row and returns its text object. */
function rowText(
  scene: Phaser.Scene,
  objects: Phaser.GameObjects.GameObject[],
  x: number,
  y: number,
  label: string,
  actionable: boolean,
  matchup: BossMatchup | null,
  matchupHighlighted: boolean,
): Phaser.GameObjects.Text {
  const style: Phaser.Types.GameObjects.Text.TextStyle = {
    fontFamily: 'monospace',
    fontSize: HANGAR_ROW_FONT_SIZE,
    color: rowColour(actionable, matchup, matchupHighlighted),
  };
  const background = rowBackground(matchup, matchupHighlighted);
  if (background !== undefined) style.backgroundColor = background;
  const text = scene.add.text(x, y, label, style);
  objects.push(text);
  return text;
}

/** A matchup intel list as rendered (`unknown` when the hex is undefined). */
function formatIntelList(list: readonly string[], known: boolean): string {
  if (!known) return HANGAR_INTEL_UNKNOWN;
  return list.length > 0 ? list.join(', ') : HANGAR_INTEL_NONE;
}

/** The three labelled intel lines the renderer draws under its heading. */
function intelLines(intel: HangarBossIntel): string[] {
  return [
    `${HANGAR_INTEL_BOSS_LABEL}: ${intel.boss ?? HANGAR_INTEL_UNKNOWN}`,
    `${HANGAR_INTEL_STRENGTHS_LABEL}: ${formatIntelList(intel.strengths, intel.known)}`,
    `${HANGAR_INTEL_WEAKNESSES_LABEL}: ${formatIntelList(intel.weaknesses, intel.known)}`,
  ];
}

/**
 * Renders the hangar screen model and wires its actionable rows to the shared
 * `FocusManager`.
 *
 * Disabled rows are rendered muted and are **not** made interactive and **not**
 * registered with the focus manager, so neither a pointer click nor a keyboard
 * activation can reach them. Pointer handlers are attached to actionable rows
 * only, and the focus activation callback is the same function the pointer
 * handler calls, so both input paths behave identically. A render with no
 * handlers (e.g. the read-only `GymHangar` parity scene) shows the same state
 * and colours but reports every row as non-actionable, because nothing on it
 * can be activated.
 *
 * @param scene — the scene that owns the rendered objects.
 * @param model — the model to render (from {@link buildHangarScreenModel}).
 * @param handlers — the actions the rows invoke (omit to render read-only).
 * @param options — rendering knobs (the bottom hint line).
 * @returns the view handle.
 */
export function renderHangarScreen(
  scene: Phaser.Scene,
  model: HangarScreenModel,
  handlers?: Partial<HangarScreenHandlers>,
  options?: HangarScreenRenderOptions,
): HangarScreenView {
  const objects: Phaser.GameObjects.GameObject[] = [];
  const rendered: RenderedRows = { objects, rows: [], byKey: new Map() };
  const focusManager = new FocusManager();

  objects.push(
    scene.add
      .text(GAME_WIDTH / 2, TITLE_Y, model.title, {
        fontFamily: 'monospace',
        fontSize: '22px',
        color: HEADING_COLOR,
      })
      .setOrigin(0.5, 0),
  );
  objects.push(
    scene.add.text(LEFT_X, SALVAGE_Y, model.salvageLine, {
      fontFamily: 'monospace',
      fontSize: '14px',
      color: TEXT_COLOR,
    }),
  );
  objects.push(
    scene.add.text(LEFT_X, RING_Y, model.ringLine, {
      fontFamily: 'monospace',
      fontSize: '14px',
      color: TEXT_COLOR,
    }),
  );

  // ── Framed panels (the hex map's design language, shared panel style) ──
  // Every group of information lives in a bounded, headed, hairline-framed
  // panel from the single rect table, so the tree, the centre detail and the
  // selector cannot drift in look or position (AH-0MWW5JJLV000SK95). The same
  // registry is published on the view (`sections`).
  const sections = buildHangarSections(model);
  for (const section of sections) {
    if (section.key === 'actions') {
      // The fixed actions block is framed but headed in its empty top-right
      // corner, because its four labelled rows occupy the block's body.
      drawSectionFrame(scene, objects, section.rect);
      objects.push(
        scene.add
          .text(
            section.rect.x + section.rect.width - 8,
            section.rect.y + 6,
            section.heading,
            { fontFamily: 'monospace', fontSize: '10px', color: HEADING_COLOR },
          )
          .setOrigin(1, 0),
      );
      continue;
    }
    drawSectionPanel(scene, objects, section.rect, section.heading);
  }

  // ── Target intel (inside its panel; labelled and never colour-only) ──
  intelLines(model.bossIntel).forEach((line, index) => {
    objects.push(
      scene.add.text(
        LEFT_X,
        HANGAR_INTEL_FIRST_LINE_Y + index * HANGAR_INTEL_LINE_STEP,
        line,
        {
          fontFamily: 'monospace',
          fontSize: '11px',
          color: TEXT_COLOR,
        },
      ),
    );
  });

  // ── Centre detail panel (the focused row, or the deployment summary) ──
  // The content is model data (`detailByKey` / `defaultDetail`), so the game
  // and the read-only gym describe a row identically and nothing rule-bearing
  // is computed here. The panel is bounded: a detail that would overflow is
  // wrapped and then capped with a `+N more` line, never clipped off-frame.
  const detailRect = HANGAR_SECTION_RECTS.detail;
  const detailBodyWidth = sectionBodyWidth(detailRect);
  const detailBodyHeight = sectionBodyHeight(detailRect);
  const detailColumns = Math.max(
    1,
    Math.floor(detailBodyWidth / (HANGAR_DETAIL_FONT_SIZE_PX * 0.6)),
  );
  const detailLineHeight =
    HANGAR_DETAIL_FONT_SIZE_PX * 1.25 + HANGAR_DETAIL_LINE_SPACING;
  const detailMaxLines = Math.max(
    1,
    Math.floor(detailBodyHeight / detailLineHeight),
  );
  const detailObjects: Phaser.GameObjects.Text[] = [];
  let resolveFocusedKey: () => string | null = () => null;
  let currentDetailKey: string | null = null;

  const clearDetail = (): void => {
    for (const object of detailObjects) object.destroy();
    detailObjects.length = 0;
  };

  const showDetailForKey = (key: string | null): void => {
    currentDetailKey = key;
    const detail = buildHangarDetail(model, key);
    clearDetail();
    const lines = wrapDetailLines(
      [detail.heading, ...detail.lines],
      detailColumns,
      detailMaxLines,
    );
    detailObjects.push(
      scene.add.text(
        CENTRE_X,
        sectionBodyY(detailRect),
        lines.join('\n'),
        {
          fontFamily: 'monospace',
          fontSize: HANGAR_DETAIL_FONT_SIZE,
          color: TEXT_COLOR,
          lineSpacing: HANGAR_DETAIL_LINE_SPACING,
        },
      ),
    );
  };
  // The no-focus fallback is the deployment summary the ▶ DEPLOY row launches.
  showDetailForKey(null);

  const addRow = (
    x: number,
    y: number,
    key: string,
    label: string,
    actionable: boolean,
    matchup: BossMatchup | null,
    matchupHighlighted: boolean,
    action: (() => void) | undefined,
  ): void => {
    // A row is only *activatable* when the economy says it is AND this render
    // supplied a handler for it. A read-only render (the gym, a preview) shows
    // the same state, markers and colours but can activate nothing, so its rows
    // report `actionable: false` and never enter the focus cycle. The matchup
    // highlight is deliberately **not** taken from `actionable` for the same
    // reason: it is the model's own decision, so the gym keeps the game's
    // highlight on a row it cannot activate (AH-0MWOQSV7P002IC5Y).
    const interactive = actionable && action !== undefined;
    const text = rowText(
      scene,
      objects,
      x,
      y,
      label,
      actionable,
      matchup,
      matchupHighlighted,
    );
    const row: HangarScreenRow = {
      key,
      label,
      actionable: interactive,
      matchup,
      matchupHighlighted,
      text,
    };
    rendered.rows.push(row);
    rendered.byKey.set(key, row);
    // The centre panel follows the hovered row, falling back to the focused
    // row (or the deployment summary) when the pointer leaves. Attached to
    // every row — including a read-only render's — so the deterministic `.emit`
    // seam works without making a non-actionable row focusable (AC1).
    text.on('pointerover', () => showDetailForKey(key));
    text.on('pointerout', () => showDetailForKey(resolveFocusedKey()));
    if (!interactive || !action) return;
    text.setInteractive({ useHandCursor: true });
    text.on('pointerover', () => text.setStyle({ color: '#ffffff' }));
    // Restore the row's own colour, never the plain actionable green: a
    // matchup-highlighted row must keep its highlight after the pointer leaves.
    text.on('pointerout', () =>
      text.setStyle({ color: rowColour(actionable, matchup, matchupHighlighted) }),
    );
    text.on('pointerdown', () => action());
    focusManager.register(text, action);
  };

  // ── Unlock tree (left column, scrollable viewport) ──────────────
  // The full roster (23 rows) is taller than the space above the fixed bottom
  // block, so the tree renders through a fixed 11-row window and scrolls. The
  // window, keyboard focus auto-scroll and pointer affordances below share the
  // one geometry in `hangarScreen` (AH-0MWWI3ONJ004QRR9). The panel heading
  // (`UNLOCKS`) is drawn by the framed-panel pass above.

  // Pointer scroll affordances. They are deliberately **not** model rows and
  // not registered with the FocusManager, so the shipped keyboard focus order
  // (and every test pinning it) is unchanged; a keyboard-only player reaches
  // the same rows through focus auto-scroll below.
  const scrollUp = scene.add
    .text(LEFT_X + 130, HANGAR_UNLOCKS_HEADING_Y, '', {
      fontFamily: 'monospace',
      fontSize: '12px',
      color: HEADING_COLOR,
    })
    .setInteractive({ useHandCursor: true });
  const scrollDown = scene.add
    .text(LEFT_X + 130, HANGAR_UNLOCK_SCROLL_INDICATOR_Y, '', {
      fontFamily: 'monospace',
      fontSize: '12px',
      color: HEADING_COLOR,
    })
    .setInteractive({ useHandCursor: true });
  objects.push(scrollUp, scrollDown);

  const unlockRefs: Phaser.GameObjects.Text[] = [];
  let unlockScroll = 0;
  const maxUnlockScroll = (): number => hangarUnlockMaxScroll(model);
  const clampUnlockScroll = (value: number): number =>
    Math.min(Math.max(0, value), maxUnlockScroll());
  const unlockIndexFor = (key: string): number =>
    model.unlockRows.findIndex((row) => row.key === key);
  const applyUnlockScroll = (): void => {
    unlockScroll = clampUnlockScroll(unlockScroll);
    unlockRefs.forEach((text, index) => {
      text.setVisible(hangarUnlockRowVisible(index, unlockScroll));
      text.y =
        HANGAR_UNLOCK_VIEWPORT_TOP_Y
        + (index - unlockScroll) * HANGAR_ROW_STEP;
    });
    const moreAbove = unlockScroll > 0;
    const moreBelow = unlockScroll < maxUnlockScroll();
    scrollUp.setText(moreAbove ? '▲ MORE' : '').setVisible(moreAbove);
    scrollDown.setText(moreBelow ? '▼ MORE' : '').setVisible(moreBelow);
  };
  const scrollUnlockRows = (delta: number): number => {
    unlockScroll = clampUnlockScroll(unlockScroll + delta);
    applyUnlockScroll();
    return unlockScroll;
  };
  const ensureUnlockVisible = (key: string | null): void => {
    if (key === null) return;
    const index = unlockIndexFor(key);
    if (index < 0) return;
    unlockScroll = clampUnlockScroll(
      hangarUnlockScrollForFocus(index, unlockScroll),
    );
    applyUnlockScroll();
  };
  scrollUp.on('pointerdown', () => {
    scrollUnlockRows(-HANGAR_UNLOCK_VISIBLE_ROWS);
  });
  scrollDown.on('pointerdown', () => {
    scrollUnlockRows(HANGAR_UNLOCK_VISIBLE_ROWS);
  });

  model.unlockRows.forEach((row, index) => {
    // An owned level-bearing row is an **upgrade** row: it activates the
    // next-level purchase, not the (already-owned) unlock. Every other
    // actionable row stays on the purchase handler, so the two branches never
    // cross over.
    const isUpgradeRow =
      row.state === 'upgradable' || row.state === 'upgrade-unaffordable';
    const action = isUpgradeRow
      ? handlers?.onUpgrade
        ? () => handlers.onUpgrade!(row.id)
        : undefined
      : handlers?.onBuy
        ? () => handlers.onBuy!(row.id)
        : undefined;
    addRow(
      LEFT_X,
      hangarUnlockRowY(index),
      row.key,
      row.label,
      row.actionable,
      row.matchup,
      row.matchupHighlighted,
      action,
    );
    unlockRefs.push(rendered.byKey.get(row.key)!.text);
  });
  // Position the initial window (and hide the rows below the fold).
  applyUnlockScroll();

  // ── Deployment selector (right column, scrollable viewport) ─────
  // The column grows with the number of owned starting weapons, so — like the
  // unlock tree — it renders one ordered entry list (headings included) through
  // a fixed-height window and scrolls instead of colliding with the fixed
  // bottom block (AH-0MWWRQ8PX0088NQR). Every row keeps its model key, so the
  // shared FocusManager, the pointer handlers and the gym address the same rows.
  const rightEntries = buildHangarRightColumnEntries(model);

  // Pointer scroll affordances, mirroring the unlock tree's. They are not model
  // rows (so the keyboard focus order is unchanged), and they scroll the
  // right-hand column rather than the unlock tree.
  const rightScrollUp = scene.add
    .text(RIGHT_X + 130, HANGAR_RIGHT_VIEWPORT_TOP_Y, '', {
      fontFamily: 'monospace',
      fontSize: '12px',
      color: HEADING_COLOR,
    })
    .setInteractive({ useHandCursor: true });
  const rightScrollDown = scene.add
    .text(RIGHT_X + 130, HANGAR_RIGHT_SCROLL_INDICATOR_Y, '', {
      fontFamily: 'monospace',
      fontSize: '12px',
      color: HEADING_COLOR,
    })
    .setInteractive({ useHandCursor: true });
  objects.push(rightScrollUp, rightScrollDown);

  const rightRefs: Phaser.GameObjects.Text[] = [];
  let rightScroll = 0;
  const maxRightScroll = (): number => hangarRightMaxScroll(model);
  const clampRightScroll = (value: number): number =>
    Math.min(Math.max(0, value), maxRightScroll());
  const rightIndexFor = (key: string): number =>
    rightEntries.findIndex((entry) => entry.key === key);
  const applyRightScroll = (): void => {
    rightScroll = clampRightScroll(rightScroll);
    rightRefs.forEach((text, index) => {
      text.setVisible(hangarRightEntryVisible(index, rightScroll));
      text.y =
        HANGAR_RIGHT_VIEWPORT_TOP_Y
        + (index - rightScroll) * HANGAR_ROW_STEP;
    });
    const moreAbove = rightScroll > 0;
    const moreBelow = rightScroll < maxRightScroll();
    rightScrollUp.setText(moreAbove ? '▲ MORE' : '').setVisible(moreAbove);
    rightScrollDown.setText(moreBelow ? '▼ MORE' : '').setVisible(moreBelow);
  };
  const scrollRightRows = (delta: number): number => {
    rightScroll = clampRightScroll(rightScroll + delta);
    applyRightScroll();
    return rightScroll;
  };
  const ensureRightVisible = (key: string | null): void => {
    if (key === null) return;
    const index = rightIndexFor(key);
    if (index < 0) return;
    rightScroll = clampRightScroll(
      hangarRightScrollForFocus(index, rightScroll),
    );
    applyRightScroll();
  };
  rightScrollUp.on('pointerdown', () => {
    scrollRightRows(-HANGAR_RIGHT_VISIBLE_ROWS);
  });
  rightScrollDown.on('pointerdown', () => {
    scrollRightRows(HANGAR_RIGHT_VISIBLE_ROWS);
  });

  /** The handler an ordered right-column entry activates (never a heading). */
  const rightActionFor = (
    entry: HangarRightColumnEntry,
  ): (() => void) | undefined => {
    switch (entry.kind) {
      case 'heading':
      case 'hint':
        return undefined;
      case 'hull':
        return handlers?.onEquipHull && entry.rowId
          ? () => handlers.onEquipHull!(entry.rowId!)
          : undefined;
      case 'weapon':
        return handlers?.onUnequipWeapon && entry.rowId
          ? () => handlers.onUnequipWeapon!(entry.rowId!)
          : undefined;
      case 'equip':
        return handlers?.onEquipWeapon && entry.rowId
          ? () => handlers.onEquipWeapon!(entry.rowId!)
          : undefined;
      case 'power-up':
        return handlers?.onTogglePowerUp && entry.rowId
          ? () => handlers.onTogglePowerUp!(entry.rowId!)
          : undefined;
      case 'modifier':
        return handlers?.onToggleModifier && entry.rowId
          ? () => handlers.onToggleModifier!(entry.rowId!)
          : undefined;
      case 'saved-build':
        switch (entry.savedBuildVerb) {
          case 'save':
            return handlers?.onSaveBuild
              ? () => handlers.onSaveBuild!()
              : undefined;
          case 'cycle':
            return handlers?.onCycleBuild
              ? () => handlers.onCycleBuild!()
              : undefined;
          case 'apply':
            return handlers?.onApplyBuild && entry.savedBuildId
              ? () => handlers.onApplyBuild!(entry.savedBuildId!)
              : undefined;
          case 'rename':
            return handlers?.onRenameBuild && entry.savedBuildId
              ? () => handlers.onRenameBuild!(entry.savedBuildId!)
              : undefined;
          case 'delete':
            return handlers?.onDeleteBuild && entry.savedBuildId
              ? () => handlers.onDeleteBuild!(entry.savedBuildId!)
              : undefined;
          default:
            return undefined;
        }
    }
  };

  for (const entry of rightEntries) {
    const unscrolledY = HANGAR_RIGHT_VIEWPORT_TOP_Y + entry.index * HANGAR_ROW_STEP;
    if (entry.kind === 'heading') {
      rightRefs.push(
        heading(scene, objects, RIGHT_X, unscrolledY, entry.label),
      );
      continue;
    }
    if (entry.kind === 'hint') {
      // A non-interactive informative line: rendered in the row style so it
      // fits the row budget, but it is never made interactive and never
      // registered with the focus manager (AH-0MX95OM5F000I5HM). It is kept in
      // the ordered entry list so it scrolls with the `BUILD` heading.
      const text = rowText(
        scene,
        objects,
        RIGHT_X,
        unscrolledY,
        entry.label,
        false,
        null,
        false,
      );
      const hintRow: HangarScreenRow = {
        key: entry.key,
        label: entry.label,
        actionable: false,
        matchup: null,
        matchupHighlighted: false,
        text,
      };
      rendered.rows.push(hintRow);
      rendered.byKey.set(entry.key, hintRow);
      rightRefs.push(text);
      continue;
    }
    addRow(
      RIGHT_X,
      unscrolledY,
      entry.key,
      entry.label,
      entry.actionable,
      entry.matchup,
      entry.matchupHighlighted,
      rightActionFor(entry),
    );
    rightRefs.push(rendered.byKey.get(entry.key)!.text);
  }
  // Position the initial window (and hide the entries below the fold).
  applyRightScroll();

  // ── Apply suggested buildout (the loadout action, above DEPLOY) ──
  // Rendered from the model's published row, so the game and the gym show the
  // identical label; only the game supplies a handler (AH-0MWOWEF3Q008BO5J).
  addRow(
    LEFT_X,
    HANGAR_BUILDOUT_ROW_Y,
    model.buildoutRow.key,
    model.buildoutRow.label,
    model.buildoutRow.actionable,
    null,
    false,
    handlers?.onApplyBuildout
      ? () => handlers.onApplyBuildout!()
      : undefined,
  );

  // ── Deploy (bottom, the screen's primary action) ─────────────
  addRow(
    LEFT_X,
    HANGAR_DEPLOY_ROW_Y,
    model.deployRow.key,
    model.deployRow.label,
    model.deployRow.actionable,
    null,
    false,
    handlers?.onDeploy
      ? () => handlers.onDeploy!(model.deployRow.hexId)
      : undefined,
  );

  // ── Hex map (navigation, directly above the primary action) ──
  addRow(
    LEFT_X,
    HANGAR_MAP_ROW_Y,
    model.mapRow.key,
    model.mapRow.label,
    model.mapRow.actionable,
    null,
    false,
    handlers?.onOpenMap ? () => handlers.onOpenMap!() : undefined,
  );

  // ── Restart war (destructive, the top bottom-row slot) ──────
  addRow(
    LEFT_X,
    HANGAR_RESTART_ROW_Y,
    model.restartRow.key,
    model.restartRow.label,
    model.restartRow.actionable,
    null,
    false,
    handlers?.onRestart ? () => handlers.onRestart!() : undefined,
  );

  // ── Transient saved-build message (an apply refusal's shortfall) ──
  if (model.savedBuildMessage) {
    objects.push(
      scene.add.text(LEFT_X, HANGAR_RESTART_ROW_Y - 20, model.savedBuildMessage, {
        fontFamily: 'monospace',
        fontSize: '12px',
        color: '#d98a2b',
      }),
    );
  }

  objects.push(
    scene.add
      .text(GAME_WIDTH / 2, GAME_HEIGHT - 14, options?.hint ?? HANGAR_SCREEN_HINT, {
        fontFamily: 'monospace',
        fontSize: '11px',
        color: '#555555',
      })
      .setOrigin(0.5, 1),
  );

  const focusedKey = (): string | null => {
    const index = focusManager.getFocusedIndex();
    if (index < 0) return null;
    const focusable = rendered.rows.filter((row) => row.actionable);
    return focusable[index]?.key ?? null;
  };

  // Pointer scroll: a wheel over the screen moves the window under the pointer
  // by one row — the right-hand column on the right, the unlock tree on the
  // left — only when that column overflows, so a short list is never
  // interceptable.
  const onWheel = (
    pointer: Phaser.Input.Pointer,
    _over: readonly Phaser.GameObjects.GameObject[],
    _deltaX: number,
    deltaY: number,
  ): void => {
    const direction = deltaY > 0 ? 1 : -1;
    if (pointer.x >= GAME_WIDTH / 2 && maxRightScroll() > 0) {
      scrollRightRows(direction);
      return;
    }
    if (maxUnlockScroll() === 0) return;
    scrollUnlockRows(direction);
  };
  scene.input?.on('wheel', onWheel);

  focusManager.attachKeyboard(scene);
  // Let a hover-out revert to the focused row's detail (or the fallback).
  resolveFocusedKey = focusedKey;
  // Always observe focus: a row that gains keyboard focus is scrolled back into
  // its column's window before the external listener reports it, so neither
  // grown column can hide the focused row from a keyboard-only player.
  focusManager.setFocusChangeListener(() => {
    const key = focusedKey();
    ensureUnlockVisible(key);
    ensureRightVisible(key);
    // A focus move updates the centre detail panel to that row and replaces the
    // previous row's detail (keyboard and pointer both arrive here).
    showDetailForKey(key);
    options?.onFocusChange?.(key);
  });
  // Seed the windows: the default focus may be a row below the first page.
  ensureUnlockVisible(focusedKey());
  ensureRightVisible(focusedKey());
  // Seed the detail panel with the initially focused row (the deployment
  // summary stays until a row is focusable).
  showDetailForKey(focusedKey());

  return {
    model,
    rows: rendered.rows,
    sections,
    getDetail: () => buildHangarDetail(model, currentDetailKey),
    getFocusedKey: focusedKey,
    focusRow(key: string): boolean {
      const focusable = rendered.rows.filter((row) => row.actionable);
      const index = focusable.findIndex((row) => row.key === key);
      if (index < 0) return false;
      focusManager.setFocusedIndex(index);
      ensureUnlockVisible(key);
      ensureRightVisible(key);
      return true;
    },
    activateFocused(): void {
      focusManager.activateFocused();
    },
    getUnlockScroll: () => unlockScroll,
    scrollUnlockRows,
    isUnlockRowVisible(key: string): boolean {
      const index = unlockIndexFor(key);
      return index >= 0 && hangarUnlockRowVisible(index, unlockScroll);
    },
    scrollControls: { up: scrollUp, down: scrollDown },
    getRightScroll: () => rightScroll,
    scrollRightRows,
    isRightColumnRowVisible(key: string): boolean {
      const index = rightIndexFor(key);
      return index >= 0 && hangarRightEntryVisible(index, rightScroll);
    },
    rightScrollControls: { up: rightScrollUp, down: rightScrollDown },
    getDetailFor: (key: string) => buildHangarDetail(model, key),
    destroy(): void {
      focusManager.shutdown();
      scene.input?.off('wheel', onWheel);
      clearDetail();
      for (const object of rendered.objects) object.destroy();
      rendered.objects.length = 0;
      rendered.rows.length = 0;
      rendered.byKey.clear();
    },
  };
}

/**
 * The **legacy** starter weapon id (`spread`) a pre-randomisation fleet owns.
 *
 * Kept as a named export for callers that need the legacy fallback pointer. A
 * fresh war is granted no free slot weapon (AH-0MXBCFE36007SV9C), so this is
 * **legacy-only**: it names an old save's fallback starter and never grants one
 * to a fresh war. Emptying a loadout no longer falls back to any starter
 * (AH-0MVZJ6V1J001DA9D).
 */
export const HANGAR_FALLBACK_WEAPON_ID = STARTER_WEAPON_ID;

/** Whether the fleet owns a catalogue entry (exposed for the scene/tests). */
export function hangarOwnsEntry(
  payload: HangarWarPayload,
  entryId: string,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): boolean {
  const entry = findHangarEntry(entryId, catalogue);
  return entry !== null && ownsEntry(payload.hangar, entry);
}
