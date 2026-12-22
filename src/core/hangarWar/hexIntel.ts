/**
 * Hex-map intel view model — the pure "known-ahead intel" read model of the
 * ring map (AH-0MVUXCAG90086LH2, part of **Build Candidate D — Hangar War**).
 *
 * Design of record: `docs/OUTER_LOOP_CANDIDATES.md` Candidate D § UI / scene
 * surface ("A **hex ring map screen**: the hangar at the centre, the ring
 * around it, each hex showing held/unheld, aggression, its defending hull and
 * any pending attack") and § *Known-ahead intel and anti-checklist
 * mitigations* ("Before committing to a deployment the player can see, for
 * every hex: which **boss** holds it, what that boss is **strong and weak
 * against**, the **aggression** it is defended at, and exactly **which weapon
 * or upgrade it grants**").
 *
 * ## A pure view, never a rule
 *
 * Everything here is a **read model**: the stored payload (`HangarWarPayload`)
 * supplies ownership, aggression, defenders and queued attacks; the ring's
 * generated definitions (`ringDefinitionsFor`, the seed-aware seam —
 * AH-0MWLE74ZV002QDS5) supply the geometry and the boss/grant intel; the
 * resolver (`./hexDefence`) supplies the
 * attack-strength preview. Nothing is decided, mutated or persisted here — the
 * map screen, the gym and the attract bot all read the same model, so no
 * gameplay rule can live in (or drift between) the scenes
 * (AGENTS.md gym↔game parity).
 *
 * ## Ring hexes shown
 *
 * - A payload with stored hexes renders **exactly** those hexes. A partial
 *   ring is never padded or discarded (GDD §6.6 / the store's parse policy).
 * - A payload whose ring is still empty (a fresh war, before the capture cycle
 *   generates it) renders the **generated** ring for its `ringIndex`, unheld
 *   and at its base aggression — so ring 2's twelve hexes render from
 *   generated hex definitions rather than a hand-placed list (epic AC2).
 * - A stored hex with no ring definition still renders its persisted state
 *   (boss/grant shown as unknown); intel is never fabricated for it.
 *
 * ## Reveal and selection (AH-0MWDBI33V003QQ3U)
 *
 * - **Adjacency-only reveal.** A hex is `displayed` only when it shares an edge
 *   with the hangar `(0,0)` or with a held hex (`isHexDisplayed`). The hangar
 *   anchors the reveal, so ring 1 always renders and later rings appear
 *   progressively as their near neighbours are held. Hidden hexes are never
 *   drawn, focused, deployed at or attract-targeted.
 * - **Selectable vs actionable.** Every displayed hex is `selectable`
 *   (focusable — a held hex can be inspected), while only an unheld displayed
 *   hex is `actionable` (deployable).
 * - **Tile label.** `tileLabel` leads with the `AGG n` badge and an ownership
 *   discriminator glyph (filled = held, hollow = unheld) so ownership is
 *   readable without colour, and puts the axial coordinates `(q,r)` on a
 *   separate line below the badge — the renderer draws that line smaller
 *   (producer review AH-0MWDBI33V003QQ3U, 2026-11-15).
 * - **Titled detail panel.** The full `label` block (`hexLabel`) is the
 *   right-hand detail panel's overview and labels **every** line with an
 *   explicit capitalised title (`ID:`, `STATE:`, `AGGRESSION:`, `BOSS:`,
 *   `STRENGTHS:`, `WEAKNESSES:`, `GRANT:`, `DEFENDER:`, `SKILL:`), so the
 *   player never has to decode an abbreviation (AH-0MWJ0XHWW009GTKK). The
 *   queued attack is **not** a detail-panel paragraph: it rides the green
 *   incoming arrow and its tooltip (AH-0MXCHSUB60010V8J). The already-headed
 *   variety sections (SPECIAL
 *   MISSION, REWARD, PERSONALITY, MECHANIC, LANDMARK, CONTRACT, BONUS) keep
 *   their titles. The tile label is untouched.
 * - **Full-ring progress.** `ringLine` counts the whole stored/generated ring
 *   (hidden hexes included), so hiding hexes never loses progress.
 * - **Grid columns.** `gridColumns` exposes the spatial arrow-navigation data
 *   over displayed hexes with the `◀ HANGAR` row folded in as a bottom row — a
 *   pure read model the renderer wires without a per-scene rule.
 * - **Section headings.** `WAR_STATUS_HEADING`, `LAST_SORTIE_HEADING`,
 *   `HIGHLIGHT_HEX_HEADING` and `CONTROLS_HEADING` (with `HEX_MAP_TITLE`
 *   heading the map itself) name the sections the shared renderer draws, so
 *   the game and the parity gym label the same regions identically and a
 *   section is told apart by its frame and heading, never by colour
 *   (AH-0MWL4QCVD007WOAM, GDD §8.2).
 *
 * ## Attack preview
 *
 * A held hex with a queued attack publishes the resolver's **jitter-free**
 * numbers (`attackStrength`, `margin`, `outcome`). The frontier tick applies
 * the tuning's bounded jitter, so the preview is the legible baseline the
 * player plans against, not a promise — the defence report (B6) publishes the
 * tick's actual record.
 *
 * ## Rolled-in defence report (`AH-0MWDC3L9I008INDP`)
 *
 * When the map is entered straight from a deployment, the launch data carries
 * the between-sortie `FrontierTickRecord`. The model then publishes, on top of
 * the hexes:
 *
 * - `arrows` — one {@link HexMapAttackArrow} per `record.attacks[]` entry, in
 *   the record's order, carrying the attacker-origin axial coordinates the
 *   record itself stores (`attackerOrigin`, never re-derived) and the attacked
 *   hex's own aggression delta (`aggressionDelta`, copied from `record.deltas`
 *   or `null`) for the red tooltip (AH-0MXCHSUB60010V8J);
 * - `incomingArrows` — one {@link HexMapIncomingArrow} per displayed, held hex
 *   whose queued attack names an unheld origin and carries a jitter-free
 *   resolution, copied from {@link HexIntel.pendingAttack} and its preview, in
 *   the map's hex order — the green ring descriptor. The shipped
 *   `runFrontierTick` **telegraphs** each opened frontier wave into
 *   `pendingAttacks` (the wave scales with the player's held hexes and the
 *   attack chance is raised), so these arrows render in real play and the
 *   strike-first trade is decided before deployment (AH-0MXCHSUB60010V8J).
 *   Empty for no/absent `pendingAttacks`, a null origin, a hidden or unknown
 *   attacked hex, never a throw;
 * - `attackDetails` — the report model's own {@link DefenceReportRow} keyed by
 *   the attacked hex id **and** by the attacker-origin hex id, so either arrow
 *   endpoint resolves the same attack's numbers. The rows come straight from
 *   {@link buildDefenceReport}, so the map can never publish a second,
 *   drifting set of numbers (AGENTS.md gym↔game parity).
 *
 * The record is transient launch data, never persisted: a map entered without
 * one (or with a quiet/malformed one) publishes no arrows and no details
 * rather than throwing.
 *
 * ## The hangar assault (`AH-0MWEZZA4E0081NJ5`)
 *
 * The launch data may also carry the **resolved hangar assault** the
 * deployment's capture ran when the ring's final hex fell
 * (`resolveRingAssault` → `resolveHangarAssault`). The model copies the report
 * model's own section into `assault` / `assaultLine` / `ringWon` /
 * `campaignReset`, so the map renders the ring-won line or the hangar-falls
 * campaign-reset announcement verbatim — it never recomputes a defender sum, a
 * massed force or a margin. An assault landing with no attacks publishes the
 * quiet tick line alongside the assault section, so the announcement is never
 * an empty screen.
 *
 * ## The rotating special mission (`AH-0MWF0CWB7002MG2F`)
 *
 * A special-mission hex publishes its **reward** before the player commits a
 * life (AH-0MVWZYIWX0008C55 AC4): `specialMission` carries the hull the hex
 * pays, its extra hit points and the catalogue description, and `tileLabel`
 * gains a short `SPECIAL` tag so the tile stays legible while the detail panel
 * carries the full offer. The ring rotates which special mission it presents
 * between sorties (Q3 = b), so the model publishes `offeredNow` per hex and the
 * current offer once on the model (`specialOffer`) — both resolved through the
 * shared `specialMission` seam, so the map can never advertise a hex or a hull
 * the capture would not pay.
 *
 * @module src/core/hangarWar/hexIntel
 */

import {
  FORTRESS_CAPTURE_PASSES,
  createRingState,
  ringDepth,
  resolveRingDefinitions,
  ringDefinitionsFor,
  type AxialCoordinate,
  type HexLandmarkId,
  type HexPersonalityId,
  type HexRingDefinition,
} from './hexRing';
import {
  hexPersonalityMechanicsFor,
  type HexPersonalityMechanic,
} from '../../scenes/core/hexPersonalityMechanics';
import { areNeighbours } from './hexRing';
import {
  DEFAULT_FRONTIER_TUNING,
  attackingNeighbour,
  resolveDefence,
  type DefenceResolution,
} from './hexDefence';
import type {
  DefenceSkill,
  DefenderUpgradeSnapshot,
  HangarWarPayload,
  HexDefender,
  HexState,
  PendingAttack,
} from './types';
import {
  MATCHUP_GLYPHS,
  buildAuthoredVerdictLookup,
  normaliseMatchupWeaponId,
  resolveHexMatchup,
  type HexMatchupVerdict,
  type MatchupGlyph,
} from './hexMatchup';
import {
  resolvePlayerStrength,
  defenderUpgradeBreakdown,
  type DefenderUpgradeBreakdown,
} from './hangarEconomy';
import { beatableAggressionCeiling } from './hexDifficulty';
import {
  buildDefenceReport,
  hexCoordinateText,
  type AssaultReportSection,
  type DefenceReportRow,
} from './defenceReport';
import type { FrontierTickRecord, HangarAssaultResolution } from './hexDefence';
import {
  specialMissionOfferFor,
  specialMissionRewardFor,
  type SpecialMissionOffer,
  type SpecialMissionReward,
} from './specialMission';

/** Title rendered by the map screen (asserted by tests). */
export const HEX_MAP_TITLE = 'HANGAR WAR — HEX MAP';

/**
 * Section headings of the sectioned map screen (AH-0MWL4QCVD007WOAM).
 *
 * Every region of the map is a bordered, headed panel, and each heading comes
 * from one of these shared constants (the `map` section is headed by
 * {@link HEX_MAP_TITLE}, the map's own title). The renderer draws them; the
 * game and the parity gym therefore show exactly the same headings, and a
 * section is distinguishable by its frame and heading rather than by colour.
 */
export const WAR_STATUS_HEADING = 'WAR STATUS';

/** Heading of the map's controls footer (keyboard hint, legend, hangar row). */
export const CONTROLS_HEADING = 'CONTROLS';

/**
 * Heading of the map's `highlight-hex` section, which holds the highlighted
 * hex's full intel **and** its rolled-in attack row — one hex, one section.
 * The highlighted hex is the one under the pointer while hovering a tile,
 * else the focused/default hex (hover is a read-only preview).
 */
export const HIGHLIGHT_HEX_HEADING = 'HIGHLIGHT HEX';

/**
 * Heading of the map's `last-sortie` section: the transient "what just
 * happened" news (run result, banked win bonus, hangar-assault outcome). The
 * section is absent — heading included — when the landing carries none of the
 * three.
 */
export const LAST_SORTIE_HEADING = 'LAST SORTIE';

/** Row key of the "◀ HANGAR" navigation row. */
export const HEX_MAP_HANGAR_ROW_KEY = 'hangar';

/** Label of the "◀ HANGAR" navigation row (the screen's one-click hangar). */
export const HEX_MAP_HANGAR_LABEL = '◀ HANGAR — buy hulls, weapons, modifiers';

/** Prefix of a hex row key (`hex:<id>`). */
export const HEX_MAP_HEX_ROW_PREFIX = 'hex:';

/** The hangar's axial coordinate — the reveal's primary anchor. */
export const HANGAR_AXIAL: AxialCoordinate = { q: 0, r: 0 };

/** Ownership marker on a held tile's label (readable without colour). */
export const HELD_TILE_MARKER = '\u25CF';

/** Ownership marker on an unheld tile's label (readable without colour). */
export const UNHELD_TILE_MARKER = '\u25CB';

/**
 * Tile tag marking a `fortress` landmark (AH-0MWEW5I1F006CLCH): two capture
 * passes before the hex is held. Legible without colour.
 */
export const FORTRESS_TILE_TAG = '\u26A1 FORTRESS';

/**
 * Tile tag marking a `cache` landmark (AH-0MWEW5I1F006CLCH): pays bonus salvage
 * instead of granting. Legible without colour.
 */
export const CACHE_TILE_TAG = '\u25A3 CACHE';

/** Tile tag marking a `nebula` personality (its volley drifts slowly). */
export const NEBULA_TILE_TAG = '\u2601 NEBULA';

/** Tile tag marking a `summoner` personality (it summons reinforcements). */
export const SUMMONER_TILE_TAG = '\u21BB SUMMONER';

/** Detail-panel heading for the personality block. */
export const PERSONALITY_PANEL_HEADING = 'PERSONALITY';

/**
 * Tile tag marking a hex that carries a generated **contract**
 * (AH-0MWEW58WD003NFXS). Legible without colour, like the ownership markers.
 */
export const CONTRACT_TILE_TAG = '\u2726 CONTRACT';

/** Detail-panel heading for the contract block. */
export const CONTRACT_PANEL_HEADING = 'CONTRACT';

/**
 * Short tag a special-mission tile carries (`AH-0MWF0CWB7002MG2F`).
 *
 * Deliberately short: the tile must stay legible at 960×540, so the offer's
 * hull/description live in the detail panel (`label`), never on the tile.
 */
export const SPECIAL_MISSION_TILE_TAG = '\u2605 SPECIAL';

/** Heading of the special-mission section inside the detail panel. */
export const SPECIAL_MISSION_PANEL_HEADING = 'SPECIAL MISSION';

/**
 * Detail-panel line titles (AH-0MWJ0XHWW009GTKK).
 *
 * Every line of the highlighted hex's overview carries one of these titles so the
 * panel is self-explanatory at a glance — the cryptic `S:`, `W:`, `→`, `bot`
 * and `atk` prefixes are gone. The already-headed variety sections keep their
 * own headings ({@link PERSONALITY_PANEL_HEADING},
 * {@link CONTRACT_PANEL_HEADING}, {@link SPECIAL_MISSION_PANEL_HEADING}, …).
 */
export const HEX_ID_PANEL_TITLE = 'ID';
export const HEX_STATE_PANEL_TITLE = 'STATE';
export const HEX_AGGRESSION_PANEL_TITLE = 'AGGRESSION';
export const HEX_BOSS_PANEL_TITLE = 'BOSS';
export const HEX_STRENGTHS_PANEL_TITLE = 'STRENGTHS';
export const HEX_WEAKNESSES_PANEL_TITLE = 'WEAKNESSES';
export const HEX_GRANT_PANEL_TITLE = 'GRANT';
export const HEX_DEFENDER_PANEL_TITLE = 'DEFENDER';
export const HEX_SKILL_PANEL_TITLE = 'SKILL';

/**
 * One hex's generated **contract**, as the known-ahead intel publishes it
 * (AH-0MWEW58WD003NFXS, producer answer Q2 = a).
 *
 * Pure data: the objective is the generated id-free text the detail panel shows,
 * the bonuses are the shipment-currencies payout banked on capture, and the
 * status is `fulfilled` only once the capture cycle has paid the bonus (the
 * replay guard).
 */
export interface HexContractIntel {
  /** The generated objective, published before the player commits. */
  readonly objective: string;
  /** Bonus minerals banked on capture. */
  readonly bonusSalvage: number;
  /** Bonus cores banked on capture. */
  readonly bonusCores: number;
  /** `open` until the capture cycle pays the bonus, then `fulfilled`. */
  readonly status: 'open' | 'fulfilled';
}

/** A queued attack against a hex, as the map publishes it. */
export interface HexPendingAttackIntel {
  /** Summed force of every attack queued against this hex. */
  readonly force: number;
  /**
   * The resolver's jitter-free preview of the defence, or `null` when the hex
   * is not held by a defender (there is nothing to resolve yet).
   */
  readonly resolution: DefenceResolution | null;
  /**
   * The id of the unheld neighbour the attack would launch from, as the
   * **shipped** `attackingNeighbour` names it on the stored pre-redistribution
   * ring with **no** origin exclusion (parent AH-0MWL7P5T50030229, Q3 = A), or
   * `null` when the target has no unheld neighbour to strike first at.
   *
   * Derived here, never persisted: a queued attack used to carry a force and no
   * origin, so the player could only reinforce and hold. Publishing the origin
   * makes **strike first** a real option.
   */
  readonly originId: string | null;
  /**
   * That origin's stored aggression, so the player can weigh the strike, or
   * `null` in the same cases as {@link originId} (the pair is derived together).
   */
  readonly originAggression: number | null;
}

/**
 * The special-mission offer a hex publishes, as the map shows it.
 *
 * A read-model copy of `./specialMission`'s reward: the map never derives the
 * reward itself, so what it advertises is exactly what the capture grants.
 */
export interface HexSpecialMissionIntel {
  /** Catalogue id of the hull the mission pays. */
  readonly hullId: string;
  /** Display name of that hull. */
  readonly hullName: string;
  /** The hull's own description (the reward's framing text). */
  readonly description: string;
  /** Lives the granted hull deploys with. */
  readonly startingLives: number;
  /** The granted hull's base defence rating. */
  readonly baseDefence: number;
  /** Extra starting lives over the starter hull (the "extra hit points"). */
  readonly bonusStartingLives: number;
  /**
   * True when this hex is the mission the rotation is offering **now**; false
   * for a special hex that the rotation has moved past (it stays readable, it
   * is simply not this sortie's offer).
   */
  readonly offeredNow: boolean;
}

/** One hex, with all the known-ahead intel the map publishes. */
/**
 * One listed weapon's published matchup row for a hex (AH-0MWL8965R008K588).
 *
 * The detail panel publishes the **same** verdict and glyph the fight will
 * apply, resolved through the one matchup rule (`resolveHexMatchup` over the
 * hex's matchup lookup) — the map never re-derives it.
 */
export interface HexWeaponMatchupIntel {
  /** Canonical catalogue weapon id (the combat lookup's key). */
  readonly weaponId: string;
  /** The verdict the combat path applies to this weapon on this hex. */
  readonly verdict: HexMatchupVerdict;
  /** The published glyph entry for {@link verdict}. */
  readonly glyph: MatchupGlyph;
}

/**
 * The per-weapon matchup rows a hex publishes: one per **listed** weapon
 * (`strengths` ∪ `weaknesses`), resolved by the shared combat rule.
 *
 * An ungenerated hex publishes no rows — nothing is invented. A weapon id that
 * normalises to no id is skipped (the validation rejects those at
 * load, so this is only a corrupt-data guard).
 */
function authoredMatchupRows(
  definition: HexRingDefinition | undefined,
): HexWeaponMatchupIntel[] {
  if (definition === undefined) return [];
  const lookup = buildAuthoredVerdictLookup(
    definition.strengths,
    definition.weaknesses,
  );
  const authored = [...definition.strengths, ...definition.weaknesses];
  const rows: HexWeaponMatchupIntel[] = [];
  const seen = new Set<string>();
  for (const authoredId of authored) {
    const weaponId = normaliseMatchupWeaponId(authoredId);
    if (weaponId === null || seen.has(weaponId)) continue;
    seen.add(weaponId);
    const verdict = resolveHexMatchup(weaponId, lookup);
    rows.push({ weaponId, verdict, glyph: MATCHUP_GLYPHS[verdict] });
  }
  return rows;
}

/**
 * The listed weapon list of a hex, each entry marked with the glyph the
 * fight will show: the `resisted` mark on `STRENGTHS:`, the `effective` mark on
 * `WEAKNESSES:` (AH-0MWL8965R008K588).
 */
function markedWeapons(
  weapons: readonly string[],
  verdict: HexMatchupVerdict,
): string {
  const { glyph } = MATCHUP_GLYPHS[verdict];
  return weapons.map((weapon) => `${weapon} ${glyph}`).join(',');
}

export interface HexIntel {  /** Row key (`hex:<id>`), unique within the map. */
  readonly key: string;
  /** Stable hex id. */
  readonly id: string;
  /** Axial coordinate `q`. */
  readonly q: number;
  /** Axial coordinate `r`. */
  readonly r: number;
  /** Ring the hex belongs to. */
  readonly ringIndex: number;
  /** Whether the player currently holds the hex. */
  readonly held: boolean;
  /** Frontier aggression the hex is defended at. */
  readonly aggression: number;
  /** The boss that holds the hex, or `null` when no definition exists. */
  readonly boss: string | null;
  /** What the boss is strong against (empty when unknown). */
  readonly strengths: readonly string[];
  /** What the boss is weak against (empty when unknown). */
  readonly weaknesses: readonly string[];
  /**
   * One row per **listed** weapon (`strengths` ∪ `weaknesses`) publishing the
   * verdict and glyph the fight will show for it on this hex
   * (AH-0MWL8965R008K588). Empty for an ungenerated hex.
   */
  readonly matchups: readonly HexWeaponMatchupIntel[];
  /** Weapon/upgrade the hex grants once its boss is beaten, or `null`. */
  readonly grants: string | null;
  /**
   * The hex's generated **personality** (post-MVP Hangar War,
   * AH-0MWEW50B10089D4W, Q1 = b): how the hex's boss/deployment fights, or
   * `null` for an ordinary hex. Published before commitment.
   */
  readonly personality: HexPersonalityId | null;
  /**
   * The **bounded** shared combat mechanics the personality carries (empty for
   * a config-tune hex) — the descriptors the shared combat core publishes, so
   * intel and gameplay can never disagree about what a personality does.
   */
  readonly personalityMechanics: readonly HexPersonalityMechanic[];
  /**
   * The hex's generated **landmark** (post-MVP Hangar War, AH-0MWEW5I1F006CLCH,
   * Q3 = a): `fortress` (two capture passes), `cache` (pays out instead of
   * granting), or `null` for an ordinary hex. Published before commitment.
   */
  readonly landmark: HexLandmarkId | null;
  /**
   * Fortress progress in published form: the passes recorded so far and the
   * passes the landmark needs (`passes` is `0`/`required` for a non-fortress).
   */
  readonly landmarkProgress: {
    readonly passes: number;
    readonly required: number;
  } | null;
  /**
   * The hex's generated **contract** (post-MVP Hangar War, AH-0MWEW58WD003NFXS,
   * Q2 = a): the objective and bonus the player can read **before** committing
   * a life, plus its fulfilment status. `null` for an ordinary hex.
   */
  readonly contract: HexContractIntel | null;
  /** True for the single hex that grants the ring's new weapon. */
  readonly weaponHex: boolean;
  /** True when the hex is defined as a special mission (`isSpecialMission`). */
  readonly isSpecialMission: boolean;
  /**
   * The special mission's known-ahead offer (reward + framing), or `null` for
   * an ordinary hex.
   */
  readonly specialMission: HexSpecialMissionIntel | null;
  /** Whether the hex's boss has already been beaten. */
  readonly bossDefeated: boolean;
  /** The weapon already granted by this hex, or `null`. */
  readonly grantedWeapon: string | null;
  /** The bot defending the hex, or `null` when unheld/undefended. */
  readonly defender: HexDefender | null;
  /**
   * The defending bot's special skills (empty when it has none)
   * (AH-0MVWZYJ740037EZ1).
   *
   * Part of the known-ahead intel: a bot's training is another thing the player
   * chooses when deciding **what to leave where**, so the map publishes it
   * beside the boss the hex's neighbour will press with.
   */
  readonly skills: readonly DefenceSkill[];
  /**
   * The defender's stored run-upgrade snapshot (parent AH-0MWH42DWQ004SAOJ),
   * or `null` when the bot carries none. Derived numbers are published once on
   * {@link HexIntel.upgradeBreakdown}; the raw rows are exposed too so a
   * caller can read exactly what was stored.
   */
  readonly upgradeSnapshot: DefenderUpgradeSnapshot | null;
  /**
   * The derived armour/firepower/systems breakdown and its rating
   * contribution, or `null` when the defender stores no upgrades. Computed
   * once in the model layer through the single reducer
   * (`defenderUpgradeBreakdown`), never recomputed by the scenes.
   */
  readonly upgradeBreakdown: DefenderUpgradeBreakdown | null;
  /** The queued attack against the hex, or `null` when none. */
  readonly pendingAttack: HexPendingAttackIntel | null;
  /**
   * True when the hex is revealed by the map's adjacency rule — it shares an
   * edge with the hangar `(0,0)` or with a hex the player holds. Hidden hexes
   * are never drawn, focused, deployed at or attract-targeted.
   */
  readonly displayed: boolean;
  /**
   * True when the hex can be selected/focused on the map. Every displayed hex
   * is selectable — a held hex is selectable too, so its full intel can be
   * inspected — but only an unheld hex is deployable.
   */
  readonly selectable: boolean;
  /**
   * True when the hex can be deployed at: a displayed hex the player does not
   * hold. A held hex is selectable but never actionable (activating it
   * performs no deployment).
   */
  readonly actionable: boolean;
  /**
   * The short tile label — the `AGG n` badge and an ownership marker (filled =
   * held, hollow = unheld) so ownership is readable without colour, with the
   * axial coordinates `(q,r)` on a separate line below the badge (rendered
   * smaller by the map renderer — producer review AH-0MWDBI33V003QQ3U).
   */
  readonly tileLabel: string;
  /**
   * The full intel block the detail panel renders (every line, newline
   * separated). Every line carries an explicit capitalised title so the
   * overview is self-explanatory (AH-0MWJ0XHWW009GTKK).
   */
  readonly label: string;
}

/**
 * One attack arrow over the transient tick record: the attacker-origin hex to
 * the attacked hex, with the origin's axial coordinates copied from the record.
 *
 * A pure descriptor — the renderer turns it into pixels through the existing
 * `axialToPixel` layout, so the arrow rule lives once (`AH-0MWEXI5460080WEI`).
 */
export interface HexMapAttackArrow {
  /** Arrow key (`arrow:<hexId>`), unique within the map. */
  readonly key: string;
  /** The attacked hex (the arrow's head). */
  readonly hexId: string;
  /** The unheld neighbour the attack came from (the arrow's tail). */
  readonly attackerOriginId: string;
  /** That neighbour's axial coordinate, copied from the record. */
  readonly attackerOrigin: AxialCoordinate;
  /**
   * The attacked hex's aggression change this tick, copied from the record's
   * own `deltas[]` by attacked hex id (`from → to (±n)`), or `null` when the
   * record carries no delta for that hex. The red arrow's tooltip reads this —
   * the renderer never recomputes the change from the payload
   * (parent AH-0MXCHSUB60010V8J, AH-0MXCJETEV004865X).
   */
  readonly aggressionDelta: {
    readonly from: number;
    readonly to: number;
    readonly delta: number;
  } | null;
}

/**
 * One incoming (queued) attack arrow: the unheld neighbour a queued attack
 * would launch from to the held hex it is aimed at.
 *
 * A pure read-model copy of the already-published `HexPendingAttackIntel` and
 * its jitter-free `previewDefence` resolution — the green ring descriptor. No
 * number is re-derived here; the model child copies `force`, `originAggression`
 * and the preview (`attackStrength`, `defenderRating`, `margin`, `outcome`) so
 * the green arrow's tooltip publishes exactly what the pending intel and the
 * resolver preview already state (parent AH-0MXCHSUB60010V8J,
 * AH-0MXCJETEV004865X).
 */
export interface HexMapIncomingArrow {
  /** Descriptor key (`incoming:<hexId>`), unique within the map. */
  readonly key: string;
  /** The attacked hex (the arrow's head). */
  readonly hexId: string;
  /** The unheld neighbour the queued attack would launch from (the tail). */
  readonly attackerOriginId: string;
  /** That neighbour's axial coordinate (looked up by id, never invented). */
  readonly attackerOrigin: AxialCoordinate;
  /**
   * That neighbour's rendered coordinate text (`(q, r)`), the same format the
   * sortie-report lines use, so the tooltip copies the model's string verbatim
   * and falls back to the raw id when the origin's position is unusable.
   */
  readonly attackerOriginLabel: string;
  /** Summed queued force against the hex. */
  readonly force: number;
  /** The origin's stored aggression (the green tooltip's strike trade). */
  readonly originAggression: number;
  /** The jitter-free preview's attack strength. */
  readonly attackStrength: number;
  /** The defender rating the preview compared against. */
  readonly defenderRating: number;
  /** The preview's margin (`defenderRating − attackStrength`). */
  readonly margin: number;
  /** The preview's outcome (`held` / `fell`). */
  readonly outcome: DefenceResolution['outcome'];
}

/** One focusable row of the map (the hangar action). */
export interface HexMapActionRow {
  /** Row key (`hangar`). */
  readonly key: string;
  /** Rendered text. */
  readonly label: string;
  /** Always true: the hangar is always one click away. */
  readonly actionable: boolean;
}

/** The complete rendered state of the hex map (pure data). */
export interface HexMapModel {
  /** Screen title. */
  readonly title: string;
  /** Ring index shown (1 = the first ring). */
  readonly ringIndex: number;
  /** Ring progress line (`RING 1 — 2/6 HEXES HELD`). */
  readonly ringLine: string;
  /** Hangar summary line (`HANGAR · hull-1 · 240 min · 3 cores`). */
  readonly hangarLine: string;
  /** The player strength the frontier is sized from. */
  readonly playerStrength: number;
  /** The highest aggression still beatable with the current fleet. */
  readonly beatableCeiling: number;
  /** Frontier context line (`FRONTIER · STR 2 · BEAT ≤ 2 (3 IN REACH)`). */
  readonly frontierLine: string;
  /** The hangar navigation row. */
  readonly hangarRow: HexMapActionRow;
  /** Every hex, in generated (clockwise) order, then any stored extras. */
  readonly hexes: readonly HexIntel[];
  /** Number of hexes currently held. */
  readonly heldCount: number;
  /** True when every rendered hex is held (the ring's secured state). */
  readonly secured: boolean;
  /**
   * Keys of the rows that can be activated, in reading order — every
   * deployable (unheld) hex clockwise, then the hangar.
   */
  readonly focusOrder: readonly string[];
  /** The row focused by default (the attract bot's hex, or the hangar). */
  readonly defaultFocusKey: string | null;
  /** The attract bot's weakest-adjacent unheld hex, or `null` when secured. */
  readonly attractHexId: string | null;
  /**
   * Spatial grid columns for arrow navigation, left to right by screen x; each
   * column lists its displayed-hex row keys top to bottom by screen y, with
   * the `◀ HANGAR` row folded in as the bottom row of every column, so arrows
   * reach it from anywhere. Row keys only — a pure read model, no scene rule.
   */
  readonly gridColumns: ReadonlyArray<ReadonlyArray<string>>;
  /**
   * One arrow per attack in the carried between-sortie tick record, in the
   * record's order; empty for a map entered without a record (transient
   * launch data, never persisted) or a quiet tick.
   */
  readonly arrows: readonly HexMapAttackArrow[];
  /**
   * One incoming (green) arrow per displayed, held hex whose queued attack has
   * a non-null origin and a jitter-free resolution, in the map's hex order.
   * Populated in real play by the frontier tick's telegraph (it queues each
   * opened wave into `pendingAttacks`), so the green arrows show the attack
   * that lands on the next tick. Empty for no/absent `pendingAttacks`, a null
   * origin, a hidden attacked hex and an unknown attacked hex id — the
   * derivation is pure and total, never a throw (parent AH-0MXCHSUB60010V8J,
   * AH-0MXCJETEV004865X).
   */
  readonly incomingArrows: readonly HexMapIncomingArrow[];
  /**
   * The report model's row for every resolved attack, keyed by the attacked
   * hex id **and** by the attacker-origin hex id (both arrow endpoints). When
   * a hex is both, the attacked entry wins. Empty without a record.
   */
  readonly attackDetails: ReadonlyMap<string, DefenceReportRow>;
  /**
   * The resolved hangar assault this landing follows
   * (`AH-0MWEZZA4E0081NJ5`), copied straight from the report model's own
   * section — the map never re-derives an assault figure. `null` on an
   * ordinary landing (no assault was resolved).
   */
  readonly assault: AssaultReportSection | null;
  /**
   * The assault section's rendered text (headline, arithmetic, consequence),
   * or `null` when no assault was carried.
   */
  readonly assaultLine: string | null;
  /**
   * The banked win-bonus announcement (`WIN BONUS BANKED: +N MINERALS`) this
   * landing carries, copied straight from the report model; `null` on every
   * landing that banked no bonus. This is the win path's whole reward
   * presentation (AH-0MWEVNBMM000QFO2, producer Q3 = (b), recorded
   * 2026-11-13).
   */
  readonly winBonusLine: string | null;
  /**
   * The banked held-hex income announcement
   * (`HEX INCOME BANKED: +N MINERALS`) this landing carries, copied straight
   * from the report model's own `hexIncomeLine`; `null` when the tick banked
   * nothing (no hex held). The third persistent-mineral source's announcement
   * (AH-0MWL8CDGN005878A), sibling to {@link winBonusLine}.
   */
  readonly hexIncomeLine: string | null;
  /**
   * The failed-attack weakening announcement
   * (`HEX WEAKENED: <hex> AGG <from> → <to>`) this landing carries, copied
   * straight from the report model's own `weakenedLine`; `null` when the tick
   * weakened nothing. The fourth announcement line (AH-0MX2J3W6Z001X5NG),
   * sibling to {@link hexIncomeLine}. The rule is the shared
   * `weakenedAggression` cap — `max(0, attackTimeAggression − 1)` for the
   * **following tick**, floored at `0` — fed by a transient, never-persisted
   * per-tick argument (no schema field) with no RNG draw and no wall-clock
   * read, so the seeded stream and every replay are unchanged.
   */
  readonly weakenedLine: string | null;
  /**
   * The failed-attack reinforcement announcement
   * (`HEX REINFORCED: <hex> AGG <from> → <to>`) this landing carries, copied
   * straight from the report model's own `reinforcedLine`; `null` when no
   * transfer fired. The sibling of {@link weakenedLine} (AH-0MXCHFD8W008IS7A):
   * the point a lost sortie takes off the attacked hex is moved onto the unheld
   * enemy hex bordering the most player-held hexes, selected by the shared
   * `selectReinforcedHex` helper — no RNG draw and no wall-clock read, so the
   * seeded stream and every replay are unchanged.
   */
  readonly reinforcedLine: string | null;
  /**
   * The defusal announcement (`DEFUSED: struck first at <originId> — the
   * attack on <hexId> never launched`) this landing carries, copied straight
   * from the report model's own `defusalLine`; `null` when nothing was defused.
   * A winning deployment at a queued attack's natural origin cancels that
   * attack (AH-0MWR34Q6R002JZPP, parent AH-0MWL7P5T50030229), and the map
   * **announces** the cancellation instead of leaving an unexplained absence
   * of the attack the player was warned about. The fifth announcement line,
   * sibling to {@link weakenedLine}; the shared renderer draws it from this
   * model, so the game and the gym cannot drift.
   */
  readonly defusalLine: string | null;
  /**
   * The special mission the rotation is offering on this sortie
   * (`AH-0MWF0CWB7002MG2F`), or `null` when the ring offers none (no special
   * hex defined, or every one already captured). Resolved through the shared
   * `specialMission` seam, so the map and the capture can never disagree.
   */
  readonly specialOffer: SpecialMissionOffer | null;
  /** True only when an assault was repelled (the ring is won by defence). */
  readonly ringWon: boolean;
  /** True only when the assault broke the hangar (the campaign was reset). */
  readonly campaignReset: boolean;
}

/**
 * Whether a hex is revealed by the map's adjacency rule: it shares an edge
 * with the hangar `(0,0)` or with a hex the player holds. The hangar anchors
 * the reveal, so ring 1 always renders and later rings appear progressively
 * as their near neighbours are held.
 *
 * Pure geometry over the stored ring — never a scene rule.
 *
 * @param coordinate — the hex's axial coordinates.
 * @param heldHexes — every hex the player currently holds.
 * @returns true when the hex is revealed.
 */
export function isHexDisplayed(
  coordinate: AxialCoordinate,
  heldHexes: readonly AxialCoordinate[],
): boolean {
  if (areNeighbours(HANGAR_AXIAL, coordinate)) return true;
  return heldHexes.some((held) => areNeighbours(held, coordinate));
}

/**
 * Builds the spatial grid columns over the displayed hexes, folding the
 * hangar row in as the bottom row of every column.
 *
 * Columns are ordered left to right by the hexes' screen-x band (`2q + r` for
 * the pointy-top layout) and rows within a column top to bottom by `r`; the
 * hangar key is appended as the final row of each column so arrow-down wraps
 * to it from any column. A map with nothing displayed still exposes the
 * hangar as a single-column grid, so arrows never strand.
 *
 * @param hexes — the model's intel for the full ring (displayed flags set).
 * @param hangarKey — the hangar row's key.
 * @returns the grid columns (row keys).
 */
export function buildGridColumns(
  hexes: readonly HexIntel[],
  hangarKey: string,
): ReadonlyArray<ReadonlyArray<string>> {
  const displayed = hexes.filter((hex) => hex.displayed);
  if (displayed.length === 0) return [[hangarKey]];

  const byBand = new Map<number, HexIntel[]>();
  for (const hex of displayed) {
    const band = 2 * hex.q + hex.r;
    const column = byBand.get(band) ?? [];
    column.push(hex);
    byBand.set(band, column);
  }
  return [...byBand.keys()]
    .sort((a, b) => a - b)
    .map((band) => [
      ...(byBand.get(band) ?? [])
        .sort((a, b) => a.r - b.r)
        .map((hex) => hex.key),
      hangarKey,
    ]);
}

/** Options for {@link buildHexMapModel}. */
export interface BuildHexMapOptions {
  /** Ring definitions (defaults to the seed-aware generated ring for
   * `payload.seed`, AH-0MWLE74ZV002QDS5). */
  readonly definitions?: readonly HexRingDefinition[];
  /** Screen title override (tests/captures). */
  readonly title?: string;
  /**
   * The between-sortie tick record carried from the deployment, or omitted
   * when the map is entered without one (a transient overlay, never stored).
   */
  readonly record?: FrontierTickRecord;
  /**
   * The hangar assault the deployment's capture resolved
   * (`AH-0MWEZZA4E0081NJ5`), or omitted/`null` when this landing follows no
   * assault. Rendered verbatim by the report model, never re-derived.
   */
  readonly assault?: HangarAssaultResolution | null;
  /**
   * The fixed mineral win bonus this landing banked, or omitted/`0` when it
   * banked none (parent AH-0MWEVNBMM000QFO2, producer Q3 = (b), recorded
   * 2026-11-13). Rendered verbatim by the report model's `winBonusLine`, so the
   * map announces the banked bonus instead of a reward overlay the win path no
   * longer presents.
   */
  readonly winBonusMinerals?: number;
}

/**
 * The tick record an assault-only landing is rendered against: nothing was
 * attacked, so every attack figure is empty and the report model publishes the
 * quiet "no hex was attacked" line alongside the assault section.
 */
const QUIET_TICK_RECORD: FrontierTickRecord = Object.freeze({
  tick: 0,
  playerStrength: 0,
  aggressionBudget: 0,
  beatableCeiling: 0,
  deltas: [],
  rose: 0,
  fell: 0,
  hexIncome: 0,
  attacks: [],
});

/** The report overlay a tick record and an assault contribute to the map. */
interface HexMapAttackOverlay {
  readonly arrows: readonly HexMapAttackArrow[];
  readonly attackDetails: ReadonlyMap<string, DefenceReportRow>;
  readonly assault: AssaultReportSection | null;
  readonly assaultLine: string | null;
  readonly ringWon: boolean;
  readonly campaignReset: boolean;
  readonly winBonusLine: string | null;
  readonly hexIncomeLine: string | null;
  readonly weakenedLine: string | null;
  readonly reinforcedLine: string | null;
  readonly defusalLine: string | null;
}

/**
 * Builds the map's report overlay from the transient tick record and the
 * resolved hangar assault.
 *
 * The arrows are copied from the record's own `attackerOrigin` coordinates and
 * everything else — the attack rows and the assault section — comes from the
 * report model (`buildDefenceReport`), so no number is re-resolved here. Total:
 * a missing, empty or malformed record yields no arrows and no details, while
 * an assault still renders against the quiet record.
 *
 * @param payload — the war's stored payload (never mutated).
 * @param record — the between-sortie tick record, when one was carried.
 * @param assault — the resolved hangar assault, when the capture ran one.
 * @returns the arrows, the per-hex details and the assault section.
 */
function buildAttackOverlay(
  payload: HangarWarPayload,
  record: FrontierTickRecord | undefined,
  assault: HangarAssaultResolution | null,
  winBonusMinerals: number,
): HexMapAttackOverlay {
  // One report model call is the single source of every published number: the
  // attack rows and the assault section cannot drift from the report the
  // standalone renderer draws (AGENTS.md gym↔game parity).
  const report = buildDefenceReport(payload, record ?? QUIET_TICK_RECORD, {
    assault,
    winBonusMinerals,
  });
  const attacks = Array.isArray(record?.attacks) ? record.attacks : [];
  // The red tooltip's aggression-change line reads the record's own `deltas[]`
  // by attacked hex id — never recomputed here (AH-0MXCJETEV004865X).
  const deltas = Array.isArray(record?.deltas) ? record.deltas : [];
  const deltaById = new Map(
    deltas.map((delta) => [delta.hexId, delta] as const),
  );
  const arrows = attacks.map((attack): HexMapAttackArrow => {
    const delta = deltaById.get(attack.hexId);
    return {
      key: `arrow:${attack.hexId}`,
      hexId: attack.hexId,
      attackerOriginId: attack.attackerOriginId,
      attackerOrigin: {
        q: attack.attackerOrigin.q,
        r: attack.attackerOrigin.r,
      },
      aggressionDelta: delta
        ? { from: delta.from, to: delta.to, delta: delta.delta }
        : null,
    };
  });

  const attackDetails = new Map<string, DefenceReportRow>();
  // Attacked endpoints first, so the attacked entry wins when a hex is both
  // endpoints of an attack (a self-referential record).
  report.rows.forEach((row) => attackDetails.set(row.hexId, row));
  report.rows.forEach((row) => {
    if (!attackDetails.has(row.attackerOriginId)) {
      attackDetails.set(row.attackerOriginId, row);
    }
  });

  return {
    arrows,
    attackDetails,
    assault: report.assault,
    assaultLine: report.assaultLine,
    ringWon: report.ringWon,
    campaignReset: report.campaignReset,
    winBonusLine: report.winBonusLine,
    hexIncomeLine: report.hexIncomeLine,
    weakenedLine: report.weakenedLine,
    reinforcedLine: report.reinforcedLine,
    defusalLine: report.defusalLine,
  };
}

/** `value` as a non-negative integer; anything unusable collapses to `0`. */
function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const integer = Math.trunc(value);
  return integer < 0 ? 0 : integer;
}

/** A finite, positive ring index, or the first ring for anything unusable. */
function toRingIndex(value: unknown): number {
  const index = toCount(value);
  return index >= 1 ? index : 1;
}

/** A detached copy of a stored hex, so rendering can never mutate a caller. */
function cloneHex(hex: HexState): HexState {
  return {
    ...hex,
    defender: hex.defender ? { ...hex.defender } : null,
  };
}

/**
 * The generated contract as intel, or `null` when the hex authors none.
 *
 * Total: a malformed bonus collapses to `0` through {@link toCount}, and the
 * status is `fulfilled` only when the stored payload says so.
 *
 * @param definition — the ring definition, or `undefined` when unknown.
 * @param state — the stored hex (carries the fulfilment marker).
 * @returns the published contract, or `null` for an ordinary hex.
 */
function contractIntelFor(
  definition: HexRingDefinition | undefined,
  state: HexState,
): HexContractIntel | null {
  const contract = definition?.contract;
  if (contract === undefined) return null;
  return {
    objective: contract.objective,
    bonusSalvage: toCount(contract.bonusSalvage),
    bonusCores: toCount(contract.bonusCores),
    status: state.contractFulfilled === true ? 'fulfilled' : 'open',
  };
}

/**
 * The generated landmark's published progress, or `null` for an ordinary hex.
 *
 * A `fortress` publishes the passes it has recorded against the number it
 * needs (two, `FORTRESS_CAPTURE_PASSES`); a `cache` needs none, so both numbers
 * are `0`. A malformed stored count collapses to `0` — a hex can never publish
 * more progress than it has.
 *
 * @param definition — the ring definition, or `undefined` when unknown.
 * @param state — the stored hex (carries the fortress progress).
 * @returns the published progress, or `null` for an ordinary hex.
 */
function landmarkProgressFor(
  definition: HexRingDefinition | undefined,
  state: HexState,
): { readonly passes: number; readonly required: number } | null {
  if (definition?.landmark === undefined) return null;
  if (definition.landmark !== 'fortress') return { passes: 0, required: 0 };
  const passes = Math.min(FORTRESS_CAPTURE_PASSES, toCount(state.capturePasses));
  return { passes, required: FORTRESS_CAPTURE_PASSES };
}

/**
 * The hexes the map draws: exactly the stored ring when it has any hexes,
 * otherwise the ring generated for the payload's ring index from the payload
 * seed (a fresh war's not-yet-generated ring). Never pads a partial stored
 * ring. A corrupt ring index degrades to no hexes (`createRingState`), so the
 * map renders the hangar alone rather than throwing mid-render
 * (AH-0MWLE7628003D0V5).
 */
function displayHexStates(
  payload: HangarWarPayload,
  definitions: readonly HexRingDefinition[],
): HexState[] {
  if (payload.ring.hexes.length > 0) {
    return payload.ring.hexes.map(cloneHex);
  }
  return createRingState(
    toRingIndex(payload.ring.ringIndex),
    definitions,
    payload.seed,
  ).hexes;
}

/** Summed queued force per attacked hex id (total: absent/!array → empty). */
function pendingForces(
  attacks: readonly PendingAttack[] | undefined,
): Map<string, number> {
  const forces = new Map<string, number>();
  if (!Array.isArray(attacks)) return forces;
  for (const attack of attacks) {
    if (typeof attack?.hexId !== 'string' || attack.hexId === '') continue;
    const force = toCount(attack.force);
    forces.set(attack.hexId, (forces.get(attack.hexId) ?? 0) + force);
  }
  return forces;
}

/**
 * The resolver's jitter-free preview of a queued attack.
 *
 * `jitterPercent: 0` makes the resolver a plain comparison, so the published
 * numbers are exactly reproducible; the tick still applies its bounded jitter.
 *
 * The preview publishes **no skill bonus**. A queued attack now names the
 * origin it would launch from ({@link HexPendingAttackIntel.originId}, parent
 * AH-0MWL7P5T50030229), but the jitter-free preview still resolves the shipped
 * **bonus-free baseline**: the origin's boss type is not fed into the resolver
 * here, so the numbers stay the legible baseline the player plans against
 * (AH-0MVWZYJ740037EZ1). The tick applies the origin-matched skill when it
 * actually resolves the attack.
 */
function previewDefence(
  defender: HexDefender,
  force: number,
  aggression: number,
): DefenceResolution {
  return resolveDefence(
    {
      defenderRating: defender.defenceRating,
      attackingForce: force,
      aggression,
      seed: 0,
    },
    { ...DEFAULT_FRONTIER_TUNING, jitterPercent: 0 },
  );
}

/**
 * The special-mission offer a hex publishes, or `null` for an ordinary hex.
 *
 * Pure copy of the shared reward derivation (`./specialMission`), so the map
 * advertises exactly the hull the capture pays — never a second derivation.
 *
 * @param definition — the hex's ring definition (or `undefined`).
 * @param offeredNow — true when the rotation is offering this hex now.
 * @returns the offer intel, or `null` when the hex is not a special mission.
 */
function specialMissionIntelFor(
  definition: HexRingDefinition | undefined,
  offeredNow: boolean,
): HexSpecialMissionIntel | null {
  const reward: SpecialMissionReward | null = specialMissionRewardFor(definition);
  if (reward === null) return null;
  return {
    hullId: reward.hullId,
    hullName: reward.hull.name,
    description: reward.hull.description,
    startingLives: reward.startingLives,
    baseDefence: reward.baseDefence,
    bonusStartingLives: reward.bonusStartingLives,
    offeredNow,
  };
}

/**
 * The on-tile text: the aggression badge and ownership discriminator lead,
 * the axial coordinates follow on their own line below them, and — for a
 * special mission — the short `SPECIAL` tag sits on its own final line.
 *
 * The renderer draws the first line at the readable tile size and the
 * coordinate line smaller underneath (producer review AH-0MWDBI33V003QQ3U),
 * so a player reads aggression first and glances at the coordinates below.
 *
 * The tag is the whole special-mission signal a tile carries: everything else
 * (the hull, its extra hit points, the framing) lives in the detail panel, so
 * the tile stays legible at 960×540.
 */
function tileLabel(
  state: HexState,
  aggression: number,
  held: boolean,
  specialMission: HexSpecialMissionIntel | null,
  contract: HexContractIntel | null = null,
  landmark: HexLandmarkId | null = null,
  personality: HexPersonalityId | null = null,
): string {
  const base = `AGG ${aggression} ${
    held ? HELD_TILE_MARKER : UNHELD_TILE_MARKER
  }\n(${state.q},${state.r})`;
  const tags: string[] = [];
  if (specialMission !== null) {
    tags.push(
      `${SPECIAL_MISSION_TILE_TAG}${specialMission.offeredNow ? ' NOW' : ''}`,
    );
  }
  if (contract !== null) tags.push(CONTRACT_TILE_TAG);
  if (personality === 'nebula') tags.push(NEBULA_TILE_TAG);
  if (personality === 'summoner') tags.push(SUMMONER_TILE_TAG);
  if (landmark === 'fortress') tags.push(FORTRESS_TILE_TAG);
  if (landmark === 'cache') tags.push(CACHE_TILE_TAG);
  return tags.length === 0 ? base : `${base}\n${tags.join('\n')}`;
}

/**
 * The detail-panel line for an generated landmark (AH-0MWEW5I1F006CLCH).
 *
 * @param landmark — the generated landmark id.
 * @param progress — the fortress progress, or `null`.
 * @returns the published line.
 */
function landmarkLine(
  landmark: HexLandmarkId,
  progress: { readonly passes: number; readonly required: number } | null,
): string {
  if (landmark === 'fortress') {
    const passes = progress?.passes ?? 0;
    const required = progress?.required ?? FORTRESS_CAPTURE_PASSES;
    return `LANDMARK: FORTRESS \u2014 PASS ${passes}/${required} (two captures to hold)`;
  }
  return 'LANDMARK: CACHE \u2014 pays bonus salvage instead of granting';
}

/**
 * The detail-panel text: every line titled (id, state, aggression, boss,
 * strengths, weaknesses, grant, defender, skills, pending attack), followed by
 * the already-headed variety sections (AH-0MWJ0XHWW009GTKK).
 */
function hexLabel(
  state: HexState,
  definition: HexRingDefinition | undefined,
  pending: HexPendingAttackIntel | null,
  defender: HexDefender | null,
  upgrade: DefenderUpgradeBreakdown | null,
  specialMission: HexSpecialMissionIntel | null = null,
  contract: HexContractIntel | null = null,
  landmark: HexLandmarkId | null = null,
  landmarkProgress: { readonly passes: number; readonly required: number } | null = null,
  personality: HexPersonalityId | null = null,
): string {
  const lines: string[] = [
    `${HEX_ID_PANEL_TITLE}: ${state.id}`,
    `${HEX_STATE_PANEL_TITLE}: ${state.held ? 'HELD' : 'UNHELD'}`,
    `${HEX_AGGRESSION_PANEL_TITLE}: ${toCount(state.aggression)}${
      pending ? ` · !${pending.force}` : ''
    }`,
  ];

  if (definition) {
    lines.push(
      `${HEX_BOSS_PANEL_TITLE}: ${definition.boss}`,
      // Each listed weapon carries the glyph the fight will show for it
      // (the panel speaks the combat vocabulary — AH-0MWL8965R008K588).
      `${HEX_STRENGTHS_PANEL_TITLE}: ${markedWeapons(
        definition.strengths,
        'resisted',
      )}`,
      `${HEX_WEAKNESSES_PANEL_TITLE}: ${markedWeapons(
        definition.weaknesses,
        'effective',
      )}`,
      `${HEX_GRANT_PANEL_TITLE}: ${definition.grants}`,
    );
  } else {
    lines.push(
      `${HEX_BOSS_PANEL_TITLE}: unknown`,
      `${HEX_STRENGTHS_PANEL_TITLE}: unknown`,
      `${HEX_WEAKNESSES_PANEL_TITLE}: unknown`,
      `${HEX_GRANT_PANEL_TITLE}: ${state.grantedWeapon ?? 'unknown'}`,
    );
  }

  if (defender) {
    lines.push(
      `${HEX_DEFENDER_PANEL_TITLE}: ${defender.hullId} (${defender.defenceRating})`,
    );
    if (upgrade !== null) {
      lines.push(
        `upgrade armour ${upgrade.armour} · firepower ${
          upgrade.firepower
        } · systems ${upgrade.systems} (+${upgrade.ratingContribution})`,
      );
    }
    for (const skill of defender.skills ?? []) {
      lines.push(
        `${HEX_SKILL_PANEL_TITLE}: ${skill.name} +${skill.bonus} vs ${skill.bossType}`,
      );
    }
  }
  if (specialMission !== null) {
    lines.push(
      `${SPECIAL_MISSION_PANEL_HEADING} — ${
        specialMission.offeredNow ? 'OFFERED THIS SORTIE' : 'NOT OFFERED NOW'
      }`,
      `REWARD: ${specialMission.hullName} (+${specialMission.bonusStartingLives} LIVES · DEF ${specialMission.baseDefence})`,
      specialMission.description,
    );
  }

  if (personality !== null) {
    const mechanics = hexPersonalityMechanicsFor(personality);
    lines.push(
      `${PERSONALITY_PANEL_HEADING}: ${personality}`,
      ...mechanics.map((mechanic) => `MECHANIC: ${mechanic.summary}`),
    );
  }

  if (landmark !== null) {
    lines.push(landmarkLine(landmark, landmarkProgress));
  }

  if (contract !== null) {
    lines.push(
      `${CONTRACT_PANEL_HEADING}: ${contract.objective}`,
      `BONUS: +${contract.bonusSalvage} MIN · +${contract.bonusCores} ${
        contract.bonusCores === 1 ? 'CORE' : 'CORES'
      }`,
      `CONTRACT ${contract.status === 'fulfilled' ? 'FULFILLED' : 'OPEN'}`,
    );
  }

  return lines.join('\n');
}

/**
 * Builds one hex's intel from its stored state, its ring definition and
 * the force queued against it.
 *
 * Pure and total: an unknown definition, a malformed defender and a queued
 * attack on an unheld hex all degrade to a readable line instead of throwing.
 *
 * @param state — the stored hex (ownership, aggression, defender).
 * @param definition — the ring definition, or `undefined` when unknown.
 * @param pendingForce — summed queued attacking force (`0` for none).
 * @param displayed — whether the hex is revealed by the map's adjacency rule.
 * @param offeredNow — whether the special-mission rotation offers this hex.
 * @param ringHexes — the stored pre-redistribution ring the queued attack's
 *   origin is derived from (the shipped `attackingNeighbour`, no exclusion).
 *   Empty for a standalone hex, which then publishes a `null` origin.
 * @returns the hex's intel view.
 */
export function buildHexIntel(
  state: HexState,
  definition: HexRingDefinition | undefined,
  pendingForce = 0,
  displayed = true,
  offeredNow = false,
  ringHexes: readonly HexState[] = [],
): HexIntel {
  const held = state.held === true;
  const specialMission = specialMissionIntelFor(definition, offeredNow);
  const contract = contractIntelFor(definition, state);
  const aggression = toCount(state.aggression);
  const defender = held && state.defender ? { ...state.defender } : null;
  const upgrade = defenderUpgradeBreakdown(defender?.upgradeSnapshot);
  const force = toCount(pendingForce);
  // The origin is derived once, here, through the shipped origin helper on the
  // stored ring with no exclusion (parent AH-0MWL7P5T50030229, Q3 = A): it
  // consumes no seeded draw and never mutates the payload.
  const origin =
    force > 0 && ringHexes.length > 0
      ? attackingNeighbour(state, ringHexes)
      : null;
  const pending: HexPendingAttackIntel | null =
    force > 0
      ? {
          force,
          resolution: defender
            ? previewDefence(defender, force, aggression)
            : null,
          originId: origin?.id ?? null,
          originAggression: origin ? toCount(origin.aggression) : null,
        }
      : null;

  return {
    key: `${HEX_MAP_HEX_ROW_PREFIX}${state.id}`,
    id: state.id,
    q: state.q,
    r: state.r,
    ringIndex: definition?.ringIndex ?? ringDepth(state.q, state.r),
    held,
    aggression,
    boss: definition?.boss ?? null,
    strengths: definition ? [...definition.strengths] : [],
    weaknesses: definition ? [...definition.weaknesses] : [],
    matchups: authoredMatchupRows(definition),
    grants: definition?.grants ?? null,
    personality: definition?.personality ?? null,
    personalityMechanics: hexPersonalityMechanicsFor(definition?.personality),
    landmark: definition?.landmark ?? null,
    landmarkProgress: landmarkProgressFor(definition, state),
    contract: contractIntelFor(definition, state),
    weaponHex: definition?.weaponHex === true,
    isSpecialMission: specialMission !== null,
    specialMission,
    bossDefeated: state.bossDefeated === true,
    grantedWeapon: state.grantedWeapon ?? null,
    defender,
    skills: defender ? [...(defender.skills ?? [])] : [],
    upgradeSnapshot: defender?.upgradeSnapshot ?? null,
    upgradeBreakdown: upgrade,
    pendingAttack: pending,
    displayed,
    selectable: displayed,
    actionable: displayed && !held,
    tileLabel: tileLabel(
      state,
      aggression,
      held,
      specialMission,
      contract,
      definition?.landmark ?? null,
      definition?.personality ?? null,
    ),
    label: hexLabel(
      state,
      definition,
      pending,
      defender,
      upgrade,
      specialMission,
      contract,
      definition?.landmark ?? null,
      landmarkProgressFor(definition, state),
      definition?.personality ?? null,
    ),
  };
}

/**
 * The attract bot's ring choice: the **weakest displayed unheld hex**.
 *
 * "Displayed" is the map's reveal rule ({@link isHexDisplayed}) — the hex
 * shares an edge with the hangar (`0,0`) or with a hex the player holds — so
 * the bot expands from territory it owns instead of teleporting across or
 * behind the reveal. Ties are settled by aggression and then by sorted id, so
 * a reordered payload replays identically.
 *
 * Total and never off-map: when no displayed unheld hex exists — the ring is
 * secured, or a later ring has not yet been revealed by a held neighbour —
 * `null` is returned. There is **no** fallback to a hidden hex: a hex the map
 * does not show can never be deployed at.
 *
 * @param payload — the war's stored payload.
 * @param definitions — ring definitions (defaults to the seed-aware generated
 *   ring for `payload.seed`, AH-0MWLE74ZV002QDS5).
 * @returns the hex id to attack, or `null` when no displayed hex remains.
 */
export function pickAttractHex(
  payload: HangarWarPayload,
  definitions: readonly HexRingDefinition[] = ringDefinitionsFor(
    payload.seed,
    toRingIndex(payload.ring.ringIndex),
  ),
): string | null {
  const hexes = displayHexStates(payload, definitions);
  if (hexes.every((hex) => hex.held === true)) return null;

  const held = hexes.filter((hex) => hex.held === true);
  const candidates = hexes.filter(
    (hex) => hex.held !== true && isHexDisplayed(hex, held),
  );
  if (candidates.length === 0) return null;

  const [weakest] = [...candidates].sort(
    (a, b) =>
      toCount(a.aggression) - toCount(b.aggression) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  return weakest.id;
}

/**
 * The map's incoming (green) arrows: one per displayed, held hex whose queued
 * attack names an unheld origin and carries a jitter-free resolution.
 *
 * Pure and total: every number is copied from the already-published
 * {@link HexIntel.pendingAttack} and its preview, the origin's axial coordinate
 * is looked up by id (never invented), and a hex that is not displayed, has no
 * origin or has no resolution publishes nothing rather than throwing
 * (parent AH-0MXCHSUB60010V8J, AH-0MXCJETEV004865X).
 *
 * @param hexes — the model's intel (displayed flags and pending attacks set).
 * @param states — the stored ring states the origin coordinate is read from.
 * @returns the incoming arrows, in the map's hex order.
 */
function buildIncomingArrows(
  hexes: readonly HexIntel[],
  states: readonly HexState[],
): HexMapIncomingArrow[] {
  const stateById = new Map(
    states.map((state) => [state.id, state] as const),
  );
  const arrows: HexMapIncomingArrow[] = [];
  for (const hex of hexes) {
    if (!hex.displayed) continue;
    const pending = hex.pendingAttack;
    if (pending === null || pending.resolution === null) continue;
    if (pending.originId === null || pending.originAggression === null) {
      continue;
    }
    const origin = stateById.get(pending.originId);
    if (origin === undefined) continue;
    arrows.push({
      key: `incoming:${hex.id}`,
      hexId: hex.id,
      attackerOriginId: pending.originId,
      attackerOrigin: { q: origin.q, r: origin.r },
      attackerOriginLabel: hexCoordinateText(origin, pending.originId),
      force: pending.force,
      originAggression: pending.originAggression,
      attackStrength: pending.resolution.attackStrength,
      defenderRating: pending.resolution.defenderRating,
      margin: pending.resolution.margin,
      outcome: pending.resolution.outcome,
    });
  }
  return arrows;
}

/**
 * Builds the map's read model from the stored payload and the ring definitions.
 *
 * @param payload — the war's stored payload (never mutated).
 * @param options — definitions/title overrides, the transient tick record
 *   whose attacks become arrows and per-attack details, and the resolved
 *   hangar assault the report announces.
 * @returns the complete map model (hexes, ring/hangar lines, focus order).
 */
export function buildHexMapModel(
  payload: HangarWarPayload,
  options: BuildHexMapOptions = {},
): HexMapModel {
  const ringIndex = toRingIndex(payload.ring.ringIndex);
  // The seed-aware definitions source (AH-0MWLE74ZV002QDS5): the default is
  // the war's own generated ring, so the model can never disagree with the
  // ring the war is playing. An injected `definitions` option still wins when
  // it covers the ring; a ring it does not cover (any ring the definition set does not cover
  // table) is generated from the seed (AH-0MWLE7628003D0V5).
  const definitions = resolveRingDefinitions(
    payload.seed,
    ringIndex,
    options.definitions,
  );
  // The by-id fallback resolves only against the war's generated ring (the
  // seam is keyed by ring index), composed lazily so the common path never
  // pays for a second generation.
  let generatedFallback: readonly HexRingDefinition[] | null = null;
  const definitionById = new Map(
    definitions.map((definition) => [definition.id, definition] as const),
  );
  const forces = pendingForces(payload.pendingAttacks);
  const states = displayHexStates(payload, definitions);
  const heldStates = states.filter((state) => state.held === true);

  // The rotation's answer for this sortie (AH-0MWF0CWB7002MG2F): resolved
  // once, from stored numbers, through the shared special-mission seam, so no
  // hex can be advertised as "offered now" behind the model's back.
  const specialOffer = specialMissionOfferFor(payload, definitions);
  const hexes = states.map((state) =>
    buildHexIntel(
      state,
      definitionById.get(state.id) ??
        ((generatedFallback ??= ringDefinitionsFor(payload.seed, ringIndex))
          .find((definition) => definition.id === state.id) ??
          undefined),
      forces.get(state.id) ?? 0,
      isHexDisplayed(state, heldStates),
      specialOffer?.hexId === state.id,
      states,
    ),
  );

  const displayedHexes = hexes.filter((hex) => hex.displayed);
  // Ring progress is computed over the full stored/generated ring (hidden
  // hexes included), so hiding hexes never loses progress (AC4).
  const heldCount = hexes.filter((hex) => hex.held).length;
  const secured = hexes.length > 0 && heldCount === hexes.length;
  const attractHexId = pickAttractHex(payload, definitions);

  // Ring-level context (the shared resolvers, never a map-local rule): the
  // player strength the frontier was sized from and the aggression the current
  // fleet is expected to clear. The per-hex badges still render the stored
  // (redistributed) aggression untouched.
  const playerStrength = resolvePlayerStrength(payload.hangar);
  const beatableCeiling = beatableAggressionCeiling(playerStrength);
  const inReachCount = hexes.filter(
    (hex) => hex.aggression <= beatableCeiling,
  ).length;

  // Focus covers every selectable (displayed) hex plus the hangar row;
  // grid columns give the renderer spatial arrows without a per-scene rule.
  const focusOrder = [
    ...displayedHexes.map((hex) => hex.key),
    HEX_MAP_HANGAR_ROW_KEY,
  ];
  const gridColumns = buildGridColumns(hexes, HEX_MAP_HANGAR_ROW_KEY);
  const {
    arrows,
    attackDetails,
    assault,
    assaultLine,
    ringWon,
    campaignReset,
    winBonusLine,
    hexIncomeLine,
    weakenedLine,
    reinforcedLine,
    defusalLine,
  } = buildAttackOverlay(
    payload,
    options.record,
    options.assault ?? null,
    options.winBonusMinerals ?? 0,
  );
  const defaultFocusKey =
    attractHexId !== null
      ? `${HEX_MAP_HEX_ROW_PREFIX}${attractHexId}`
      : (focusOrder[0] ?? null);
  const incomingArrows = buildIncomingArrows(hexes, states);

  return {
    title: options.title ?? HEX_MAP_TITLE,
    ringIndex,
    ringLine: `RING ${ringIndex} — ${heldCount}/${hexes.length} HEXES HELD${
      secured ? ' · SECURED' : ''
    }`,
    hangarLine: `HANGAR · ${payload.hangar.activeHull} · ${toCount(
      payload.hangar.bankedMinerals,
    )} min · ${toCount(payload.hangar.bankedCores)} cores`,
    playerStrength,
    beatableCeiling,
    frontierLine: `FRONTIER · STR ${playerStrength} · BEAT ≤ ${beatableCeiling} (${inReachCount} IN REACH)`,
    hangarRow: {
      key: HEX_MAP_HANGAR_ROW_KEY,
      label: HEX_MAP_HANGAR_LABEL,
      actionable: true,
    },
    hexes,
    heldCount,
    secured,
    focusOrder,
    defaultFocusKey,
    attractHexId,
    gridColumns,
    arrows,
    incomingArrows,
    attackDetails,
    assault,
    assaultLine,
    winBonusLine,
    hexIncomeLine,
    weakenedLine,
    reinforcedLine,
    defusalLine,
    specialOffer,
    ringWon,
    campaignReset,
  };
}
