/**
 * GymHexWar — the ring-war verification harness scene
 * (AH-0MVUXC94N008MV63, part of **Build Candidate D — Hangar War**).
 *
 * Design of record: `docs/OUTER_LOOP_CANDIDATES.md` Candidate D — § Gym
 * testability and the bot ("the hex defence resolver and the frontier clock are
 * pure functions and ship in a dedicated `GymHangar` / `GymHexWar` scene, so
 * `take hex → leave bot → AI attacks → hex holds or falls` is exercised end to
 * end without a browser boot").
 *
 * This scene is the **ring half's parity surface**: it boots a real scene and
 * renders the **same hex-map screen** the game's `HexMapScene` renders
 * (`src/scenes/hangarWar/hexMap.ts` over the pure intel model
 * `src/core/hangarWar/hexIntel.ts`) against an **injected** hangar-war ring
 * payload, read-only: the hangar at the centre, the ring around it and every
 * hex's known-ahead intel — held/lost, aggression, the hex's boss and its
 * strengths/weaknesses and grant, its defender and any queued attack. It also
 * exposes the `take hex → leave bot → tick` control surface. It contains **no
 * resolver logic**: the tick transition is delegated to the deterministic
 * harness double (`src/core/hangarWar/fakeFrontierClock.ts`), which the
 * shipped resolver and frontier clock (B3, `src/core/hangarWar/hexDefence.ts`)
 * replace. Because the scene itself only wires payload bookkeeping and the
 * shared map renderer, a future gameplay object runs the same shipped code in
 * the gym as in the game (AGENTS.md gym↔game parity; `docs/GYM_PARITY.md`).
 *
 * The payload arrives as Phaser launch data (`{ payload }`) and defaults to the
 * deterministic sample built from the ring fixtures, so the harness is useful on
 * first load and a scripted capture reproduces exactly. A capture `setup` is
 * consumed through the shared seam as `GymHangar` does: the scene has no player,
 * so `applySceneSetup` is a documented no-op, and the setup's `seed` drives the
 * sample payload (a supplied `payload` wins).
 *
 * ## The integrated map view (AH-0MWEXJ21W003M7RR)
 *
 * The between-sortie defence report is rolled into the map (parent
 * AH-0MWDC3L9I008INDP), so this gym renders the **integrated** map view: the
 * same `buildHexMapModel` + `renderHexMap` pair the game's `HexMapScene`
 * renders, carrying a record produced by the **shipped** frontier tick
 * (`runFrontierTick` at the payload's own clock) — the same record the game
 * carries after a deployment. The map therefore draws the shipped attack
 * arrows and shows the left-hand attack panel for the inspected hex, read-only
 * and without a resolver, arrow or panel rule of its own. There is **no
 * separate `report` view**: the game has no report screen any more, so the gym
 * has no seam for one.
 *
 * ## The ring-end hangar assault (AH-0MWEZZDJC009FEU7)
 *
 * The ring-end **hangar assault** the game resolves when a ring's final hex is
 * captured (`resolveRingAssault` → `resolveHangarAssault`, the capture-cycle
 * gate) is exercised here through the **same** shared resolver/report pair: a
 * launch-data `assault` (mirroring `HexMapScene`'s own transient launch data)
 * or the `resolveAssault()` control surface carries the resolver's record into
 * `buildHexMapModel` → `renderHexMap`, so the gym renders the game's
 * `RING WON` / `HANGAR FALLS` banner from the resolver's own numbers — never a
 * gym-local re-derivation. The banner adds no action, so the read-only gym (and
 * the attract/capture traversal of it) cannot stall on it.
 *

 * ## The special mission (`AH-0MWF0CSSI007P414`)
 *
 * The post-MVP ring authors a **special-mission hex** whose one-level capture
 * pays a hull with extra hit points (AH-0MVWZYIWX0008C55). This gym exercises
 * that end to end with the shipped code and no divergent copy:
 *
 * - the map's own model publishes the offer (`getSpecialOffer`,
 *   `buildHexMapModel(...).specialOffer`), so the focused hex's **detail panel
 *   shows the reward before any capture** — the same known-ahead surface the
 *   game's map renders;
 * - {@link GymHexWar.captureHex} delegates to the shipped `resolveHexCapture`,
 *   so completing the special mission grants the hull into `unlockedHulls` and
 *   reports the reward exactly as the game's boss-victory path does;
 * - the rotation between sorties is the shared seeded resolver
 *   (`specialMissionOfferFor`), read from the payload's own seed and sortie
 *   counter, so a gym run replays the same sequence as the game for the same
 *   save.
 *
 * ## The skill data surface (AH-0MVWZYJ740037EZ1)
 *
 * The control surface accepts a defending bot's **special skills**
 * (`leaveBot(hexId, hullId, rating, skills)`), the same stored data the capture
 * cycle attaches from the hull flown and the equipped modifiers. The harness
 * stores them on the payload and then resolves and renders them with the
 * **shipped** code paths — `runFrontierTick` (which derives the attacker type
 * from the attacking neighbour's generated boss and applies the matching
 * bonus), `resolveDefence` and `buildDefenceReport` — so the numbers the gym
 * shows for a trained bot are the numbers the game shows. The map view
 * publishes each defender's skills through the shared intel model, and the
 * summary lines name them.
 *
 * ## The attacked-hex rule (AH-0MWH3A87Z005LLOX)
 *
 * A hex the player is attacking defends, it does not attack. The gym can
 * declare the sortie's target with `setPlayerAttackingHex(hexId)` (or a
 * launch-data `playerAttackingHexId`), and the shipped `runFrontierTick` then
 * bars it as an attack origin on **both** surfaces the harness shows: the
 * rendered record (attack arrows + left attack panel) and the `tick()`
 * control-surface transition (whose harness double mirrors the same exclusion
 * with the shipped `attackingNeighbour` helper). The gym owns no copy of the
 * rule; `null`/omitted reproduces today's behaviour.
 *
 * ## The failed-attack rule (AH-0MX2J41Z6007R2HR)
 *
 * A hex the player's **lost** sortie attacked is weakened by the shipped tick:
 * it is capped one point below its attack-time aggression so the retry faces a
 * weaker defender (AH-0MX2J3RET00715E5). The gym can declare that target with
 * `setFailedAttackHex(hexId)` (or a launch-data `failedAttackHexId`), and both
 * harness surfaces then run the shipped rule: the rendered record carries the
 * tick's own `weakenedHex`, so the shared map draws the game's `HEX WEAKENED:
 * <hex> AGG <from> → <to>` line in `LAST SORTIE`; and the `tick()` control
 * surface's harness double caps the hex with the shipped `weakenedAggression`
 * helper. The gym owns no copy of the rule; `null`/omitted reproduces today's
 * behaviour and the one-hex fixture still ticks.
 *
 * ## The pre-emptive counter-push (AH-0MWR34UFM00518F9, parent
 * AH-0MWL7P5T50030229)
 *
 * A queued attack publishes the origin it would launch from
 * (`HexPendingAttackIntel.originId` + `originAggression`) and the strike-or-hold
 * trade on the ring's green incoming arrow and its hover tooltip (the old
 * `PENDING ATTACK` text block is gone; AH-0MXCHSUB60010V8J), so the player can
 * weigh striking the attacker against reinforcing and holding. The gym renders
 * that arrow from `buildHexMapModel`, never a gym-local derivation, and can
 * declare
 * the deployment's **outcome** beside the attacking hex with
 * `setDeploymentWon(won)` (or a launch-data `deploymentWon`). A **winning**
 * deployment at a queued attack's natural origin then defuses the attack inside
 * the **shipped** `runFrontierTick` (`FrontierTickRecord.defusals`), and the
 * shared map draws the report's own `DEFUSED: struck first at <origin> — the
 * attack on <hex> never launched` line in `LAST SORTIE`; a **loss** resolves the
 * queue exactly as today (the fair-origin rule re-originates it) and draws no
 * defusal line. The gym owns no origin derivation, defusal decision or report
 * wording: every number and line comes from the shipped modules, and
 * `false`/omitted reproduces today's behaviour byte-for-byte.
 *
 * Discovered automatically by `GymIndex` via the `Gym<Name>.ts` convention and
 * watchable by the capture tooling (`WATCHABLE_GYM_SCENE_KEYS`).
 *
 * @module src/scenes/gym/GymHexWar
 */

import Phaser from 'phaser';

import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import {
  RING_FIXTURE_SEED,
  createSampleHexWarPayload,
  findRingHexFixture,
  ringFixtures,
  type RingHexFixture,
  type RingIndex,
} from '../../core/hangarWar/__fixtures__/ringFixtures';
import {
  applyFakeFrontierTick,
  createFakeFrontierClock,
  type FakeFrontierClock,
} from '../../core/hangarWar/fakeFrontierClock';
import {
  buildHexMapModel,
  type HexMapModel,
} from '../../core/hangarWar/hexIntel';
import {
  frontierClockFor,
  runFrontierTick,
  type FrontierTickRecord,
  type HangarAssaultResolution,
  type ReinforcedHexRecord,
  type WeakenedHexRecord,
} from '../../core/hangarWar/hexDefence';
import {
  buildDefenceReport,
  type DefenceReportModel,
} from '../../core/hangarWar/defenceReport';
import { resolveRingAssault } from '../../core/hangarWar/captureCycle';
import { defenderUpgradeBreakdown } from '../../core/hangarWar/hangarEconomy';
import type {
  DefenceSkill,
  DefenderUpgradeSnapshot,
  HangarWarPayload,
  HexDefender,
  HexState,
} from '../../core/hangarWar/types';
import {
  bankedSalvageFromHangar,
  runSalvageFromRun,
  type RunSalvage,
} from '../../core/hangarWar/salvageBanking';
import {
  resolveHexCapture,
  type HexCaptureResult,
} from '../../core/hangarWar/captureCycle';
import {
  specialMissionOfferFor,
  type SpecialMissionOffer,
} from '../../core/hangarWar/specialMission';
import {
  ringDefinitionsFor,
  type HexRingDefinition,
} from '../../core/hangarWar/hexRing';
import {
  addBackToIndexButton,
  addBackToMenuOnEsc,
} from '../../utils/gymNavigation';
import {
  applySceneSetup,
  resolveSetupSeed,
  type SceneSetupState,
} from '../core/sceneSetup';
import {
  renderHexMap,
  type HexMapArrow,
  type HexMapRow,
  type HexMapSection,
  type HexMapView,
} from '../hangarWar/hexMap';

/** Scene key (== class name, per the gym discovery convention). */
export const GYM_HEX_WAR_SCENE_KEY = 'GymHexWar';

/** Title rendered at the bottom of the gym (asserted by tests). */
export const GYM_HEX_WAR_TITLE = 'HEX WAR — RING HARNESS';

/**
 * Bottom hint line, stating what the harness is and how it is driven.
 *
 * The map is the integrated view (attack arrows + left attack panel from the
 * shipped tick's record), so the hint names both halves the harness shows.
 */
export const GYM_HEX_WAR_HINT =
  'Hex war gym — injected ring payload; take hex → leave bot → tick (arrows + attack panel from the shipped tick record)';

/**
 * Seed used for the sample payload when neither a payload nor a capture setup
 * seed is supplied, so the bare gym always renders the same ring.
 */
export const GYM_HEX_WAR_DEFAULT_SEED = RING_FIXTURE_SEED;

/**
 * The salvage a gym capture banks when the caller supplies none.
 *
 * A gym run has no live run economy, so the control surface resolves a capture
 * with **zero** earned salvage: the hangar/ring transition under test is the
 * reward, never an invented balance.
 */
const GYM_CAPTURE_SALVAGE: RunSalvage = runSalvageFromRun({
  runId: 'gym-hex-war',
  checkpointId: 'boss-victory',
  minerals: 0,
  cores: 0,
});

/** Launch data accepted by {@link GymHexWar}. */
export interface GymHexWarData extends SceneSetupState {
  /** Payload to render and drive (read-only: the scene works on a copy). */
  payload?: HangarWarPayload;
  /** Fixture ring the sample payload is built from (defaults to ring 1). */
  ringIndex?: RingIndex;
  /**
   * The resolved ring-end hangar assault to announce, mirroring the game's
   * `HexMapScene` launch data (`AH-0MWEZZA4E0081NJ5`). Omitted or `null` → an
   * ordinary ring landing with no assault banner. A capture or test may inject
   * the shared resolver's record directly; the `resolveAssault()` control
   * surface drives the same resolver over this payload.
   */
  assault?: HangarAssaultResolution | null;
  /**
   * Ring definitions to drive (defaults to the seed-generated ring for the
   * payload's ring). A harness may inject more than one special-mission hex,
   * which is the only way to observe a rotation the shipped rings author as a
   * single mission.
   */
  definitions?: readonly HexRingDefinition[];
  /**
   * The hex the player is currently attacking, if the harness declares one
   * (AH-0MWH3A87Z005LLOX). While supplied, that hex is barred as an attack
   * origin on both the rendered shipped record and the `tick()` control
   * surface — the game's "an attacked hex defends, it does not attack" rule.
   * Omitted or `null` → today's behaviour.
   */
  playerAttackingHexId?: string | null;
  /**
   * The hex the player's **lost** sortie attacked, if the harness declares one
   * (AH-0MX2J41Z6007R2HR). While supplied, the shipped `runFrontierTick` caps
   * it one point below its attack-time aggression and the shared map renders
   * the game's `HEX WEAKENED` line, and the `tick()` control surface's harness
   * double applies the shipped `weakenedAggression` cap. Omitted or `null` →
   * today's behaviour.
   */
  failedAttackHexId?: string | null;
  /**
   * Whether the sortie now ending **won** its deployment at
   * {@link playerAttackingHexId} (AH-0MWR34UFM00518F9, parent
   * AH-0MWL7P5T50030229). Mirrors the game's transient
   * `FrontierTickOptions.deploymentWon` exactly: a winning deployment at a
   * queued attack's natural origin defuses that attack inside the shipped
   * `runFrontierTick`, and the shared map draws the report's own `DEFUSED` line.
   * A loss (`false`) or an omitted value resolves the queue exactly as today
   * and draws no defusal line. Never persisted — control-surface input only.
   */
  deploymentWon?: boolean;
}

/** One applied frontier tick, as reported by the control surface. */
export interface GymTickResult {
  /** The tick index that was applied. */
  readonly tick: number;
  /** The held hex the AI pressured, or `null` when it attacked nothing. */
  readonly attackedHexId: string | null;
  /** True when the attacked hex was retaken this tick (false when not attacked). */
  readonly fell: boolean;
  /**
   * The hex the failed-attack rule weakened this tick (AH-0MX2J41Z6007R2HR), or
   * absent when no failed attack was declared or the cap changed no stored
   * value. The figures are the shipped `weakenedAggression` rule's own.
   */
  readonly weakenedHex?: WeakenedHexRecord;
  /**
   * The enemy hex the failed-attack transfer reinforced this tick
   * (AH-0MXCHFD8W008IS7A), or absent when no failed attack was declared or no
   * eligible unheld receiver could accept the point. The receiver is chosen by
   * the shipped `selectReinforcedHex` helper, so the control surface matches
   * the game's own rule.
   */
  readonly reinforcedHex?: ReinforcedHexRecord;
}

/** Detached copy, so rendering/control-surface work never mutates caller data. */
function clonePayload(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
}

/** Detached copy of a resolved assault, or `null` when none was carried. */
function cloneAssault(
  assault: HangarAssaultResolution | null,
): HangarAssaultResolution | null {
  return assault === null
    ? null
    : (JSON.parse(JSON.stringify(assault)) as HangarAssaultResolution);
}

/** The hex in `payload` with `hexId`, or `undefined`. */
function findHex(
  payload: HangarWarPayload,
  hexId: string,
): HexState | undefined {
  return payload.ring.hexes.find((hex) => hex.id === hexId);
}

/**
 * Takes a hex on a detached copy (control surface: "take hex").
 *
 * Only the persisted ownership flag is set; boss defeat, granted weapon and the
 * capture cycle's bookkeeping are later items (B5). An unknown id is a no-op, so
 * a mis-targeted control action never throws.
 */
export function takeHexOnPayload(
  payload: HangarWarPayload,
  hexId: string,
): HangarWarPayload {
  const next = clonePayload(payload);
  const hex = findHex(next, hexId);
  if (hex) hex.held = true;
  return next;
}

/**
 * Leaves a bot defending a held hex on a detached copy (control surface: "leave
 * bot").
 *
 * The caller supplies the already-resolved defender rating (the hangar-upgrade
 * derivation is A4's `defenderRatingFromUpgrades`), so the harness never
 * duplicates that rule. An unheld or unknown hex is a no-op.
 *
 * `skills` are the bot's special skills (AH-0MVWZYJ740037EZ1) — the same stored
 * data the capture cycle's `leaveDefender` gets from the hull flown and the
 * equipped modifiers. They are persisted verbatim (a copy, never the caller's
 * array) and the field is **omitted** when there are none, so a bot with no
 * skills persists exactly as it did before skills existed. Everything the gym
 * then *resolves* with them is the shipped `runFrontierTick` /
 * `resolveDefence` / `buildDefenceReport` code, so the harness runs the same
 * arithmetic the game does (AGENTS.md gym↔game parity).
 */
export function leaveBotOnPayload(
  payload: HangarWarPayload,
  hexId: string,
  hullId: string,
  defenceRating: number,
  skills: readonly DefenceSkill[] = [],
): HangarWarPayload {
  const next = clonePayload(payload);
  const hex = findHex(next, hexId);
  if (hex?.held) {
    const defender: HexDefender = {
      hullId,
      defenceRating,
      bankedMinerals: 0,
    };
    if (skills.length > 0) defender.skills = skills.map((skill) => ({ ...skill }));
    hex.defender = defender;
  }
  return next;
}

/**
 * Read-only summary lines for a ring payload: the held count and frontier tick,
 * then one line per hex with the known-ahead intel.
 *
 * Pure and total so tests can assert the display without booting a scene. Hexes
 * are joined to their fixture by id for the boss/weakness/grant intel; a payload
 * hex with no fixture (an injected payload not built from the fixtures) still
 * renders its persisted state.
 *
 * @param payload — the payload to summarise.
 * @param fixtures — the fixtures to enrich the hex lines from.
 * @param clock — the harness clock (its `tick` is displayed).
 * @returns the summary lines, in render order.
 */
export function hexWarSummaryLines(
  payload: HangarWarPayload,
  fixtures: readonly RingHexFixture[],
  clock: FakeFrontierClock,
): string[] {
  const { ring } = payload;
  const held = ring.hexes.filter((hex) => hex.held).length;
  const fixtureById = new Map(fixtures.map((fixture) => [fixture.id, fixture]));

  const lines = [
    `Ring ${ring.ringIndex} — ${held}/${ring.hexes.length} hexes held · frontier tick ${clock.tick}`,
  ];

  for (const hex of ring.hexes) {
    const fixture = fixtureById.get(hex.id) ?? findRingHexFixture(hex.id);
    const parts = [
      hex.held ? '[HELD]' : '[LOST]',
      `${hex.id} (${hex.q},${hex.r})`,
      `AGG ${hex.aggression}`,
    ];
    if (fixture) {
      parts.push(
        `boss ${fixture.boss}`,
        `weak: ${fixture.weaknesses.join(', ')}`,
        `grant: ${fixture.grants}`,
      );
      // The generated contract is part of the known-ahead intel, and its
      // fulfilment marker is the stored replay guard (AH-0MWEW58WD003NFXS), so
      // the harness reads both off data rather than duplicating a rule.
      // The generated landmark is known-ahead intel too (AH-0MWEW5I1F006CLCH):
      // a fortress publishes its passes, a cache publishes that it pays out.
      if (fixture.landmark === 'fortress') {
        parts.push(`landmark: fortress ${hex.capturePasses ?? 0}/2 passes`);
      } else if (fixture.landmark === 'cache') {
        parts.push('landmark: cache (pays out, no grant)');
      }
      if (fixture.contract !== undefined) {
        parts.push(
          `contract: ${fixture.contract.objective}`,
          `bonus: ${fixture.contract.bonusSalvage} min / ${fixture.contract.bonusCores} cores`,
          hex.contractFulfilled === true ? 'contract FULFILLED' : 'contract OPEN',
        );
      }
    }
    if (hex.held && hex.defender) {
      parts.push(`bot ${hex.defender.hullId} (${hex.defender.defenceRating})`);
      // The upgrade contribution is read through the same reducer the shared
      // map model publishes (`defenderUpgradeBreakdown`, consumed by
      // `buildHexMapModel`), so the summary shows exactly the stored
      // armour/firepower/systems, upgrade contribution and total rating the
      // game's map panel and report show — never a gym-local re-derivation
      // (AH-0MWHF7488009RTBS).
      const upgrade = defenderUpgradeBreakdown(hex.defender.upgradeSnapshot);
      if (upgrade !== null) {
        parts.push(
          `upgrade armour ${upgrade.armour} · firepower ${upgrade.firepower} · systems ${upgrade.systems} (+${upgrade.ratingContribution})`,
        );
      }
      for (const skill of hex.defender.skills ?? []) {
        parts.push(`skill ${skill.name} +${skill.bonus} vs ${skill.bossType}`);
      }
    }
    lines.push(parts.join(' · '));
  }

  return lines;
}

export class GymHexWar extends Phaser.Scene {
  /** The working payload (a detached copy of any injected data). */
  private payload: HangarWarPayload = createSampleHexWarPayload(
    GYM_HEX_WAR_DEFAULT_SEED,
  );
  /** The fixture ring the sample payload is built from. */
  private fixtures: readonly RingHexFixture[] = ringFixtures(1);
  /** The deterministic harness frontier clock. */
  private clock: FakeFrontierClock = createFakeFrontierClock(
    GYM_HEX_WAR_DEFAULT_SEED,
  );
  /** Capture setup supplied as scene-start data (documented no-op for player state). */
  private setup: SceneSetupState | null = null;
  /** The shared map render (rebuilt when the control surface changes it). */
  private view: HexMapView | null = null;
  /** Ring definitions driven (seed-generated, or a harness override). */
  private definitions: readonly HexRingDefinition[] = ringDefinitionsFor(
    GYM_HEX_WAR_DEFAULT_SEED,
    1,
  );
  /** The last capture the control surface resolved, or `null` before one. */
  private lastCapture: HexCaptureResult | null = null;

  /**
   * The hex the player is currently attacking, or `null` when the harness has
   * declared none (AH-0MWH3A87Z005LLOX). Control-surface state only — never
   * persisted; the shipped tick bars it as an attack origin while it is set, on
   * both the rendered record and the harness `tick()`. `null` reproduces
   * today's behaviour.
   */
  private playerAttackingHexId: string | null = null;

  /**
   * The hex the player's **lost** sortie attacked, or `null` when the harness
   * has declared none (AH-0MX2J41Z6007R2HR). Control-surface state only — never
   * persisted; the shipped tick weakens it on the rendered record and the
   * harness `tick()` double caps it through the shipped `weakenedAggression`
   * helper. `null` reproduces today's behaviour.
   */
  private failedAttackHexId: string | null = null;

  /**
   * Whether the sortie now ending **won** its deployment at
   * {@link playerAttackingHexId}, or `false` when the harness has declared
   * nothing (AH-0MWR34UFM00518F9, parent AH-0MWL7P5T50030229). Control-surface
   * state only — never persisted; the shipped `runFrontierTick` consumes it as
   * its transient `deploymentWon` option, so a winning declaration defuses the
   * queued attack at the same origin and the shared map draws the report's own
   * `DEFUSED` line. `false` reproduces today's behaviour byte-for-byte.
   */
  private deploymentWon = false;

  /**
   * The shipped between-sortie record the current map view draws (the same
   * record the game carries after a deployment), or `null` before the first
   * render.
   */
  private record: FrontierTickRecord | null = null;

  /**
   * The resolved ring-end hangar assault the current view announces (the
   * shared resolver's record), or `null` for an ordinary ring landing. Never
   * persisted: exactly the game's transient map launch data.
   */
  private assault: HangarAssaultResolution | null = null;

  constructor() {
    super({ key: GYM_HEX_WAR_SCENE_KEY });
  }

  /**
   * Resolves the payload to drive from the launch data: an injected payload
   * wins; otherwise the fixture sample is generated from the capture setup's
   * seed (or {@link GYM_HEX_WAR_DEFAULT_SEED}) for the requested ring.
   */
  init(data?: GymHexWarData | null): void {
    this.setup = data ?? null;
    const seed = resolveSetupSeed(data ?? null);
    const ringIndex = data?.ringIndex ?? 1;
    this.fixtures = ringFixtures(ringIndex, seed ?? GYM_HEX_WAR_DEFAULT_SEED);
    this.payload = data?.payload
      ? clonePayload(data.payload)
      : createSampleHexWarPayload(seed ?? GYM_HEX_WAR_DEFAULT_SEED, ringIndex);
    this.clock = createFakeFrontierClock(this.payload.seed);
    this.assault = cloneAssault(data?.assault ?? null);
    // Seed-aware definitions for the payload's ring (AH-0MWLE7628003D0V5),
    // matching the game's unlimited frontier (gym↔game parity).
    this.definitions =
      data?.definitions ??
      ringDefinitionsFor(this.payload.seed, this.payload.ring.ringIndex);
    this.lastCapture = null;
    this.playerAttackingHexId =
      typeof data?.playerAttackingHexId === 'string' &&
      data.playerAttackingHexId !== ''
        ? data.playerAttackingHexId
        : null;
    this.failedAttackHexId =
      typeof data?.failedAttackHexId === 'string' &&
      data.failedAttackHexId !== ''
        ? data.failedAttackHexId
        : null;
    this.deploymentWon = data?.deploymentWon === true;
  }

  create(): void {
    // Shared scripted-scene setup seam: the harness has no player, so the
    // loadout/power-up half is a documented no-op; the seed was already
    // consumed by `init`, so nothing supplied is silently dropped.
    applySceneSetup({ getPlayer: () => null }, this.setup);

    addBackToIndexButton(this);
    addBackToMenuOnEsc(this);

    this.renderMap();

    this.add
      .text(40, GAME_HEIGHT - 48, GYM_HEX_WAR_HINT, {
        fontFamily: 'monospace',
        fontSize: '11px',
        color: '#555555',
      })
      .setOrigin(0, 1);

    this.add
      .text(GAME_WIDTH / 2, GAME_HEIGHT - 32, GYM_HEX_WAR_TITLE, {
        fontFamily: 'monospace',
        fontSize: '12px',
        color: '#555555',
      })
      .setOrigin(0.5, 1);
  }

  // ── Rendering ─────────────────────────────────────────────────────

  /**
   * Rebuilds the shared integrated hex-map view after a control-surface
   * action.
   *
   * The map is rendered with **no handlers**, so every row is reported
   * non-actionable and the gym stays read-only by construction — the same
   * model and renderer the game's `HexMapScene` uses (gym↔game parity),
   * including the rolled-in report: the shipped tick's record over the current
   * payload feeds `buildHexMapModel`, which gives the renderer its attack
   * arrows and left-hand attack panel. The gym owns no arrow or panel rule.
   *
   * A carried ring-end hangar assault is passed through the **same** model
   * builder (`assault`), so the renderer's `HANGAR ASSAULT` banner is the
   * game's own assault section — the gym never re-derives an assault figure.
   */
  private renderMap(): void {
    this.view?.destroy();
    const record = this.shippedTickRecord();
    this.record = record;
    const model = buildHexMapModel(this.payload, {
      definitions: this.definitions,
      record,
      assault: this.assault,
    });
    this.view = renderHexMap(this, model);
  }

  /**
   * The between-sortie record the map view carries: the **shipped** frontier
   * tick's record over the current payload (the same `runFrontierTick` the game
   * runs after a deployment), never a gym-local re-derivation.
   */
  private shippedTickRecord(): FrontierTickRecord {
    return runFrontierTick(this.payload, {
      clock: frontierClockFor(this.payload),
      // An attacked hex defends, it does not attack: the shipped tick bars the
      // hex the player is attacking from being an origin (AH-0MWH3A87Z005LLOX).
      playerAttackingHexId: this.playerAttackingHexId,
      // A lost sortie weakens its target: the shipped tick caps the declared
      // hex one point below its attack-time aggression and publishes the
      // `HEX WEAKENED` line the shared map renders (AH-0MX2J41Z6007R2HR).
      failedAttackHexId: this.failedAttackHexId,
      // A winning deployment at a queued attack's natural origin defuses that
      // attack inside the shipped tick, whose record the shared map/report turn
      // into the `DEFUSED` line (AH-0MWR34UFM00518F9, parent
      // AH-0MWL7P5T50030229). The gym owns no defusal rule.
      deploymentWon: this.deploymentWon,
    }).record;
  }

  // ── Control surface ───────────────────────────────────────────────

  /** The payload currently driven (a detached copy of any injected data). */
  getPayload(): HangarWarPayload {
    return clonePayload(this.payload);
  }

  /** The fixture ring the sample payload was built from. */
  getFixtures(): readonly RingHexFixture[] {
    return [...this.fixtures];
  }

  /** The deterministic harness clock (its `tick` is the frontier's tick count). */
  getClock(): FakeFrontierClock {
    return this.clock;
  }

  /** The rendered map model (the shared intel view, arrows included). */
  getMapModel(): HexMapModel | null {
    return this.view?.model ?? null;
  }

  /**
   * The `UPGRADE DEFENCES` action's text, or `''` when none is shown.
   *
   * The gym renders the map read-only (no handlers), so this is always `''`:
   * the bot-upgrade control surface exists only in the game
   * (parent AH-0MWH48IEG00929GQ) — parity by construction.
   */
  getUpgradeText(): string {
    return this.view?.getUpgradeText() ?? '';
  }

  /** Whether the held-hex `UPGRADE DEFENCES` action is showing (never here). */
  isUpgradeVisible(): boolean {
    return this.view?.isUpgradeVisible() ?? false;
  }

  /** Every drawn attack arrow (one per carried-attack entry), or none. */
  getMapArrows(): readonly HexMapArrow[] {
    return this.view?.arrows ?? [];
  }

  /**
   * Every drawn **incoming** (green) attack arrow — the green siblings of
   * {@link getMapArrows}' resolved arrows, read straight from the shared
   * renderer (no gym-local rule). Sibling seam to the game's
   * `HexMapScene.getIncomingArrows()`, so a caller can pin parity
   * (parent AH-0MXCHSUB60010V8J, AH-0MXCJEVRJ0049KFB).
   */
  getMapIncomingArrows(): readonly HexMapArrow[] {
    return (this.view?.arrows ?? []).filter(
      (arrow) => arrow.kind === 'incoming',
    );
  }

  /** The read-only render's hover tooltip text (same shared renderer as the game). */
  getTooltipText(): string {
    return this.view?.getTooltipText() ?? '';
  }

  /** Whether the read-only render's arrow hover tooltip is showing. */
  isTooltipVisible(): boolean {
    return this.view?.isTooltipVisible() ?? false;
  }

  /**
   * The defence report model the integrated view is built from: the **shipped**
   * frontier tick's record over this payload, read through the shipped report
   * model. The model's `attackDetails` rows are what the left panel renders.
   */
  getDefenceReport(): DefenceReportModel {
    return buildDefenceReport(
      this.payload,
      this.record ?? this.shippedTickRecord(),
      { assault: this.assault },
    );
  }

  /**
   * The failed-attack reinforcement announcement the current view carries
   * (`HEX REINFORCED: <hex> AGG <from> → <to>`), or `null` when no transfer
   * fired (AH-0MXCHFD8W008IS7A). Read from the shipped tick record's own
   * `reinforcedHex` through the shared map model, so the gym and the game draw
   * the same line from the same figures.
   */
  getReinforcedLine(): string | null {
    return this.view?.model.reinforcedLine ?? null;
  }

  /**
   * The resolved ring-end hangar assault the current view announces (a
   * detached copy), or `null` for an ordinary ring landing. Never persisted.
   */
  getAssault(): HangarAssaultResolution | null {
    return cloneAssault(this.assault);
  }

  /**
   * The rendered hangar-assault announcement (`RING WON …` / `HANGAR FALLS …`
   * plus its arithmetic and consequence), or `''` when none is carried.
   */
  getAssaultText(): string {
    return this.view?.getAssaultText() ?? '';
  }

  /** Whether the hangar-assault announcement is on screen. */
  isAssaultVisible(): boolean {
    return this.view?.isAssaultVisible() ?? false;
  }

  /**
   * The between-sortie tick record the current map view carries (a detached
   * copy), or `null` before the first render. Never persisted.
   */
  getTickRecord(): FrontierTickRecord | null {
    return this.record === null
      ? null
      : (JSON.parse(JSON.stringify(this.record)) as FrontierTickRecord);
  }

  /**
   * Moves the map's focus to `key` (control surface: inspect a hex's panels).
   * Every displayed hex is focusable even in a handler-less render, so this is
   * the renderer's own `focusRow` seam — the same one the game uses — and the
   * gym still owns no panel rule.
   *
   * @returns whether the focus moved.
   */
  focusMapRow(key: string): boolean {
    return this.view?.focusRow(key) ?? false;
  }

  /** The focused row key, or `null` when nothing is focusable. */
  getMapFocusKey(): string | null {
    return this.view?.getFocusedKey() ?? null;
  }

  /**
   * The left-hand attack panel's text (the inspected attack's row), or `''`
   * when the inspected hex is in no attack.
   */
  getLeftPanelText(): string {
    return this.view?.getLeftPanelText() ?? '';
  }

  /** Whether the left-hand attack panel is showing. */
  isLeftPanelVisible(): boolean {
    return this.view?.isLeftPanelVisible() ?? false;
  }

  /** Every rendered map row (read-only: none is actionable in the gym). */
  getMapRows(): readonly HexMapRow[] {
    return this.view?.rows ?? [];
  }

  /**
   * The rendered section registry, read straight from the shared
   * `renderHexMap` view (no gym-local layout exists): the gym describes exactly
   * the sections the game shows.
   */
  getMapSections(): readonly HexMapSection[] {
    return this.view?.sections ?? [];
  }

  /**
   * The hex the read-only `HIGHLIGHT HEX` section describes: the hex under the
   * pointer while one is hovered, otherwise the model's default/first hex.
   */
  getMapPanelKey(): string | null {
    return this.view?.getPanelKey() ?? null;
  }

  /**
   * The hex under the pointer, or `null` when the pointer is off every tile.
   * The read-only render runs the game's hover preview through the shared
   * renderer, and gains no action from it.
   */
  getMapHoveredKey(): string | null {
    return this.view?.getHoveredKey() ?? null;
  }

  /** The read-only detail panel's current text (the default hex's full intel). */
  getMapPanelText(): string {
    return this.view?.getPanelText() ?? '';
  }

  /** The summary lines the harness publishes (the ring's read-only summary). */
  getSummaryLines(): string[] {
    return hexWarSummaryLines(this.payload, this.fixtures, this.clock);
  }

  /** Takes `hexId` into the player's hands (control surface: take hex). */
  takeHex(hexId: string): void {
    this.payload = takeHexOnPayload(this.payload, hexId);
    this.renderMap();
  }

  /**
   * Declares the hex the player is currently attacking (control surface: the
   * sortie's target), or `null` to clear it. Both the rendered shipped record
   * and the `tick()` control surface then honour the game's "an attacked hex
   * defends, it does not attack" rule — the exclusion comes from the shipped
   * `runFrontierTick` / `attackingNeighbour`, never a gym-local copy
   * (AH-0MWH3A87Z005LLOX). Re-renders so the attack arrows reflect the rule.
   */
  setPlayerAttackingHex(hexId: string | null): void {
    this.playerAttackingHexId =
      typeof hexId === 'string' && hexId !== '' ? hexId : null;
    this.renderMap();
  }

  /** The hex the player is currently attacking, or `null` (control-surface seam). */
  getPlayerAttackingHex(): string | null {
    return this.playerAttackingHexId;
  }

  /**
   * Declares whether the sortie now ending **won** its deployment at the hex
   * named by {@link setPlayerAttackingHex} (control surface: the deployment's
   * outcome), mirroring the game's transient
   * `FrontierTickOptions.deploymentWon` (AH-0MWR34UFM00518F9, parent
   * AH-0MWL7P5T50030229). The shipped `runFrontierTick` then defuses a queued
   * attack whose natural origin is that hex, and the shared map draws the
   * report's own `DEFUSED` line — never a gym-local decision or wording. A loss
   * (`false`) resolves the queue exactly as today. Re-renders so the rendered
   * record and `LAST SORTIE` reflect the declaration.
   */
  setDeploymentWon(won: boolean): void {
    this.deploymentWon = won === true;
    this.renderMap();
  }

  /** Whether the declared deployment won, or `false` (control-surface seam). */
  getDeploymentWon(): boolean {
    return this.deploymentWon;
  }

  /**
   * Declares the hex the player's **lost** sortie attacked (control surface:
   * the failed-attack target), or `null` to clear it (AH-0MX2J41Z6007R2HR).
   * Both the rendered shipped record (whose `HEX WEAKENED` line the shared map
   * renders) and the `tick()` control surface then weaken it exactly as the
   * game does — the cap is the shipped `weakenedAggression` helper, never a
   * gym-local copy. Re-renders so the news line reflects the declaration.
   */
  setFailedAttackHex(hexId: string | null): void {
    this.failedAttackHexId =
      typeof hexId === 'string' && hexId !== '' ? hexId : null;
    this.renderMap();
  }

  /** The hex the player's lost sortie attacked, or `null` (control-surface seam). */
  getFailedAttackHex(): string | null {
    return this.failedAttackHexId;
  }

  /** Leaves a bot defending `hexId` (control surface: leave bot). */
  leaveBot(
    hexId: string,
    hullId: string,
    defenceRating: number,
    skills: readonly DefenceSkill[] = [],
  ): void {
    this.payload = leaveBotOnPayload(
      this.payload,
      hexId,
      hullId,
      defenceRating,
      skills,
    );
    this.renderMap();
  }

  /**
   * Resolves the ring-end hangar assault over the current payload and carries
   * it into the integrated view (control surface: resolve the assault).
   *
   * This drives the **shipped** capture-cycle gate (`resolveRingAssault` →
   * `resolveHangarAssault`) over the same payload the game's final-hex capture
   * runs it over, so the defender sum, massed force, aggression multiplier,
   * jitter, strength, margin and outcome are the game's own numbers — never a
   * gym-local re-derivation. The map re-renders with the record, so its
   * `HANGAR ASSAULT` banner (and the report model's `assault` section) is the
   * shared pair the game renders.
   *
   * @returns the resolved assault (also available via {@link getAssault}).
   */
  resolveAssault(): HangarAssaultResolution {
    this.assault = resolveRingAssault(this.payload);
    this.renderMap();
    return cloneAssault(this.assault)!;
  }

  /**
   * Completes a hex's deployment (control surface: capture the hex).
   *
   * Delegates to the **shipped** capture cycle (`resolveHexCapture`), so the
   * gym resolves a win exactly as the game's boss-victory path does: banked
   * salvage, the generated grant into the hangar's owned sets (the special
   * mission's hull included), the left defending bot and the ring transition.
   * The scene owns no capture rule.
   *
   * @param hexId — the hex whose boss was beaten.
   * @param hullId — the hull left defending it (`null` = no defender → refusal).
   * @param salvage — the run's earned salvage (defaults to zero in the gym).
   * @param snapshot — the run's permanent-upgrade snapshot at the victory
   *   moment (the raw rows `Player.getWeaponLevels()`,
   *   `Player.getPowerUpLevels()` and
   *   `PowerUpLevelStore.snapshotConsumablePools()` produce) — the same input
   *   the game's boss-victory path reads. Optional: absent means "no
   *   upgrades" and the bot left is exactly today's
   *   (AH-0MWHF7488009RTBS).
   * @returns the shipped capture result (the scene also drives its payload).
   */
  captureHex(
    hexId: string,
    hullId: string | null,
    salvage: RunSalvage = GYM_CAPTURE_SALVAGE,
    snapshot?: DefenderUpgradeSnapshot,
  ): HexCaptureResult {
    const result = resolveHexCapture(this.payload, {
      hexId,
      defenderHullId: hullId,
      salvage,
      snapshot,
      definitions: this.definitions,
      banked: bankedSalvageFromHangar(this.payload.hangar),
    });
    // The game writes the next payload even when a hex could not be held (a
    // victory always extracts its salvage), so the gym mirrors it exactly.
    this.payload = result.payload;
    this.lastCapture = result;
    this.renderMap();
    return result;
  }

  /** The last capture resolved by {@link captureHex}, or `null` before one. */
  getLastCapture(): HexCaptureResult | null {
    return this.lastCapture;
  }

  /** The ring definitions the gym drives (generated, or a harness override). */
  getDefinitions(): readonly HexRingDefinition[] {
    return [...this.definitions];
  }

  /**
   * The special mission the rotation offers this sortie, or `null` when the
   * ring offers none — the shared resolver's answer for this payload's own
   * seed and sortie counter, so the gym and the game cannot disagree.
   */
  getSpecialOffer(): SpecialMissionOffer | null {
    return specialMissionOfferFor(this.payload, this.definitions);
  }

  /**
   * Runs `ticks` deterministic frontier ticks (control surface: tick → holds or
   * falls). The transition is the pure harness stand-in, so the scene owns no
   * resolver logic. While {@link setPlayerAttackingHex} names a hex, the harness
   * tick bars it as an attack origin exactly as the shipped rule does
   * (AH-0MWH3A87Z005LLOX). The map re-renders after the ticks, so the integrated
   * view shows the shipped record for the resulting payload — exactly what the
   * game would carry for it.
   *
   * @returns one result per applied tick, in order.
   */
  tick(ticks = 1): readonly GymTickResult[] {
    const step = Number.isFinite(ticks) ? Math.max(0, Math.floor(ticks)) : 0;
    const results: GymTickResult[] = [];

    for (let i = 0; i < step; i += 1) {
      const applied = applyFakeFrontierTick(this.payload, this.clock, {
        // Mirror the shipped "attacked hex defends" rule on the harness tick so
        // the gym's control surface matches the game (AH-0MWH3A87Z005LLOX);
        // the exclusion itself is the shipped `attackingNeighbour`.
        playerAttackingHexId: this.playerAttackingHexId,
        // A failed attack weakens the declared hex: the double applies the
        // shipped cap helper, so the control surface matches the game
        // (AH-0MX2J41Z6007R2HR).
        failedAttackHexId: this.failedAttackHexId,
      });
      this.payload = applied.payload;
      // The shipped between-sortie tick advances the payload's own sortie
      // counter (`frontierTick`); the harness double carries no payload
      // bookkeeping, so the gym applies the same one-per-tick increment. A
      // ticked gym therefore rotates its special-mission offer exactly as a
      // ticked war does (AH-0MWF0CSSI007P414).
      this.payload.frontierTick = (this.payload.frontierTick ?? 0) + 1;
      this.clock = applied.clock;

      const attackedHexId = applied.event.attack?.hexId ?? null;
      const attacked = attackedHexId
        ? findHex(this.payload, attackedHexId)
        : undefined;
      results.push({
        tick: applied.event.tick,
        attackedHexId,
        fell: attacked !== undefined && !attacked.held,
        ...(applied.weakenedHex === undefined
          ? {}
          : { weakenedHex: applied.weakenedHex }),
        ...(applied.reinforcedHex === undefined
          ? {}
          : { reinforcedHex: applied.reinforcedHex }),
      });
    }

    this.renderMap();
    return results;
  }
}
