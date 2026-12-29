/**
 * Pure hex ring model and data-driven ring generator
 * (AH-0MVUXC9KG008G80Y, part of **Build Candidate D — Hangar War**).
 *
 * Design of record: `docs/OUTER_LOOP_CANDIDATES.md` Candidate D — § Session
 * shape ("Ring *n* holds **6 × *n* hexes**") and § Known-ahead intel ("the
 * player can see, for every hex: which **boss** holds it, what that boss is
 * **strong and weak against**, the **aggression** it is defended at, and
 * exactly **which weapon or upgrade it grants**"). Exactly one hex per ring
 * grants the ring's new weapon and it is the ring's hardest; the other hexes
 * grant upgrades/strength.
 *
 * ## What is generated, what is data
 *
 * The **shape** of a ring is geometry, so it is computed here: {@link
 * ringCoordinates} walks the `6 × n` axial coordinates of ring `n` clockwise
 * from the eastern corner, and {@link ringSize} states the design's `6 × n`
 * rule. The **content** of a hex — its boss, strengths/weaknesses, grant,
 * base aggression and optional variety axes — is generated procedurally from
 * `(seed, ringIndex)` by {@link generateSeededRing} / {@link
 * ringDefinitionsFor}; the authored ring table and CSV seeds are retired, so
 * rings 1 and 2 generate like every other ring, every ring index is generated
 * on demand and there is one content source with no authored ceiling.
 *
 * ## Determinism contract
 *
 * {@link generateSeededRing} draws from per-ring and per-hex derived streams
 * ({@link ringContentSeed} / {@link hexContentSeed}), so generating another
 * ring cannot shift a ring's map and changing one ring cannot shift another.
 * The **draw order** is versioned by the golden fixture
 * `src/core/hangarWar/__fixtures__/ringGenerationGolden.ts`: changing the
 * draw order, draw count or vocabulary re-rolls every seed's map and is a
 * deliberate golden-fixture update, never a silent edit.
 *
 * ## Validation
 *
 * Malformed definitions are rejected loudly rather than silently repaired:
 * {@link validateRingDefinitions} reports every issue it finds (a missing
 * hex, a coordinate on the wrong ring, a duplicate coordinate or id, zero/two
 * weapon hexes, a weapon hex that is not strictly the ring's hardest, a
 * special mission whose grant is not a hull catalogue entry, a matchup weapon
 * unavailable at that ring, or an invalid variety field), and {@link
 * generateSeededRing} / {@link generateRing} throw {@link
 * HexRingDefinitionError} carrying those issues. The generator validates its
 * own output through that same seam, so a generator mistake fails the suite
 * (`src/data/hexRingSingleSource.test.ts` and the generation contract) rather
 * than the game.
 *
 * A hex flagged `isSpecialMission` must grant a hull catalogue entry — a
 * special mission's reward is a hull with extra hit points, never a weapon,
 * modifier or unknown id (AH-0MWEYVRUX008SLJ8).
 *
 * Everything here is pure: no Phaser, no storage, no run code, so the ring is
 * equally usable from the map scene, the resolver, the gym and the tests
 * (AGENTS.md gym↔game parity).
 *
 * @module src/core/hangarWar/hexRing
 */

import { findHangarEntry } from './hangarEconomy';
import { normaliseMatchupWeaponId } from './hexMatchup';
import {
  ALWAYS_MOUNTED_WEAPON_ID,
  availableWeaponIdsAtRing,
  weaponAvailabilityAtRing,
} from './weaponAvailability';
import type { HexRingState, HexState } from './types';
import { WEAPON_IDS } from '../../utils/weapons';
import {
  HANGAR_CATALOGUE,
  STARTER_HULL_ID,
  isPurchasableEntry,
} from '../../data/hangarCatalogue';
import { MAX_HEX_AGGRESSION } from './hexDifficulty';
import { MAX_LEVEL } from '../GameState';
import {
  createHangarWarRng,
  hexContentSeed,
  ringContentSeed,
  type HangarWarRng,
} from './rng';

/** A point in axial hex coordinates, relative to the hangar at `(0, 0)`. */
export interface AxialCoordinate {
  /** Axial coordinate `q` (east-positive). */
  readonly q: number;
  /** Axial coordinate `r`. */
  readonly r: number;
}

/**
 * The bounded **personality** vocabulary the generator assigns to a hex: how
 * its boss/deployment fights.
 *
 * Two kinds live in one list because both are published the same way
 * (known-ahead intel):
 *
 * - **config-tunes** (`sentinel`, `berserker`, `tempest`) resolve through the
 *   shipped boss-profile seams (`src/core/hangarWar/hexBoss.ts`) — hit pool,
 *   aggression and volley cadence. No new combat code.
 * - **shared mechanics** ({@link HEX_PERSONALITY_MECHANICS}) are the bounded,
 *   data-driven combat mechanics the producer admitted under Q1 = b
 *   (2026-11-13): a projectile-slowing **nebula** and a
 *   reinforcement-summoning **summoner**. They are implemented **once** in the
 *   shared combat core so the game and every gym run identical code
 *   (AGENTS.md gym↔game parity).
 */
export const HEX_PERSONALITY_IDS = Object.freeze([
  'sentinel',
  'berserker',
  'tempest',
  'nebula',
  'summoner',
] as const);

/** One ring personality id (see {@link HEX_PERSONALITY_IDS}). */
export type HexPersonalityId = (typeof HEX_PERSONALITY_IDS)[number];

/**
 * The **bounded** set of personalities that carry a shared combat mechanic
 * (producer answer Q1 = b, 2026-11-13).
 *
 * Exactly the design's two reference examples
 * (`docs/OUTER_LOOP_CANDIDATES.md` Candidate D): a projectile-slowing nebula
 * and a reinforcement-summoning boss. The list is deliberately short *and*
 * exported, so a test can pin the cap and the shared combat core cannot grow an
 * unbounded mechanic set.
 */
export const HEX_PERSONALITY_MECHANICS = Object.freeze([
  'nebula',
  'summoner',
] as const satisfies readonly HexPersonalityId[]);

/**
 * An optional per-hex **contract** (producer answer Q2 = a, 2026-11-13): an
 * objective the player can read before committing a life, fulfilled by
 * capturing the hex, paying a bonus in the shipped currencies through the
 * existing banking rule. There is deliberately no deadline field — contracts do
 * not couple to the between-sortie frontier clock.
 */
export interface HexContractDefinition {
  /** The objective as published in the known-ahead intel (never empty). */
  readonly objective: string;
  /** Bonus minerals banked on capture (non-negative integer). */
  readonly bonusSalvage: number;
  /** Bonus cores banked on capture (non-negative integer). */
  readonly bonusCores: number;
}

/**
 * The bounded **ring landmark** vocabulary (producer answer Q3 = a,
 * 2026-11-13): one-off set-pieces on ordinary hexes, with the ring geometry and
 * the `6 × n` generator untouched.
 *
 * - `cache` — pays bonus salvage instead of granting, and can never be the
 *   ring's weapon hex.
 *
 * The retired `fortress` id (two capture passes before the hex was held,
 * AH-0MWEW5I1F006CLCH) was removed by AH-0MY058T11009BCYE: a win is now always
 * a hold, so a hex needs one capture pass whatever it carries. An authored
 * definition still declaring `landmark: 'fortress'` fails validation as
 * `invalid-landmark` rather than being ignored.
 */
export const HEX_LANDMARK_IDS = Object.freeze(['cache'] as const);

/** One ring landmark id (see {@link HEX_LANDMARK_IDS}). */
export type HexLandmarkId = (typeof HEX_LANDMARK_IDS)[number];

/**
 * One hex's ring definition — everything the known-ahead intel publishes,
 * plus its ring membership. Generated from `(seed, ringIndex)` (or supplied
 * explicitly by a fixture/test override).
 *
 * Field names deliberately match the design's vocabulary and the harness
 * fixtures (`./__fixtures__/ringFixtures`), so there is no translation layer
 * between the generator, explicit definitions and the rendered intel.
 */
export interface HexRingDefinition extends AxialCoordinate {
  /** Stable hex id (also the boss/grant reference for the hex). */
  readonly id: string;
  /** Ring the hex belongs to (1 is the six hexes around the hangar). */
  readonly ringIndex: number;
  /** Identity of the boss that holds the hex. */
  readonly boss: string;
  /** What the boss is strong against (known before a life is spent). */
  readonly strengths: readonly string[];
  /** What the boss is weak against (the known-ahead strategy signal). */
  readonly weaknesses: readonly string[];
  /** Weapon or upgrade id the hex grants once its boss is beaten. */
  readonly grants: string;
  /** True for the single hex that grants the ring's new weapon. */
  readonly weaponHex: boolean;
  /** Frontier aggression the hex is defended at before any tick. */
  readonly baseAggression: number;
  /**
   * True for a **special-mission hex** (post-MVP Hangar War,
   * AH-0MVWZYIWX0008C55, Q1 = a): the deployment is an ordinary one-level
   * capture and the "special" part is the reward it grants.
   *
   * Optional so the field is backward compatible: absent means an ordinary
   * hex (`false`). When it **is** `true`, {@link validateRingDefinitions}
   * requires `grants` to name a hull catalogue entry — a special mission's
   * reward is a hull with extra hit points (Q2 = a), never a weapon, modifier
   * or unknown id.
   */
  readonly isSpecialMission?: boolean;
  /**
   * Optional personality (AH-0MWEW4ANW009GGX7): how this hex's boss/deployment
   * fights. The generator rolls it per hex from {@link PERSONALITY_ROLLS};
   * absent means an ordinary, default-tuned hex.
   */
  readonly personality?: HexPersonalityId;
  /**
   * Optional contract (AH-0MWEW4ANW009GGX7): an objective the player can read
   * before committing, fulfilled by capturing the hex. The generator assigns
   * one contract hex per ring; absent means the hex carries no contract.
   */
  readonly contract?: HexContractDefinition;
  /**
   * Optional ring landmark (AH-0MWEW4ANW009GGX7): a `cache` (pays out instead
   * of granting) set-piece on an ordinary hex. The generator assigns one per
   * ring; absent means an ordinary hex.
   */
  readonly landmark?: HexLandmarkId;
}

/** A generated ring: its index, size and hexes in clockwise geometry order. */
export interface GeneratedRing {
  /** Ring index (1 = the first ring of six hexes). */
  readonly ringIndex: number;
  /** Number of hexes generated (`6 × ringIndex`). */
  readonly size: number;
  /** The ring's hexes, clockwise from the eastern corner. */
  readonly hexes: readonly HexRingDefinition[];
}

/** Kinds of problem {@link validateRingDefinitions} can report. */
export type RingValidationIssueKind =
  | 'invalid-ring-index'
  | 'invalid-definition'
  | 'wrong-ring'
  | 'duplicate-coordinate'
  | 'duplicate-id'
  | 'missing-hex'
  | 'weapon-hex-count'
  | 'weapon-hex-not-hardest'
  | 'special-mission-grant-not-hull'
  | 'unknown-personality'
  | 'invalid-contract'
  | 'invalid-landmark'
  | 'landmark-weapon-hex'
  | 'duplicate-landmark'
  | 'unknown-matchup-weapon'
  | 'matchup-weapon-not-available'
  | 'overlapping-matchup-weapon';

/** One problem found in a ring's definitions. */
export interface RingValidationIssue {
  /** The kind of problem (stable, so callers can filter/assert on it). */
  readonly kind: RingValidationIssueKind;
  /** Human-readable explanation naming the offending hex/coordinate. */
  readonly message: string;
  /** The offending hex id, when the issue is about one hex. */
  readonly hexId?: string;
  /** The offending coordinate, when the issue is about one hex. */
  readonly coordinate?: AxialCoordinate;
}

/** The outcome of validating a ring's definitions. */
export interface RingValidationResult {
  /** True when the definitions exactly describe the ring. */
  readonly ok: boolean;
  /** Every issue found (empty when {@link ok}). */
  readonly issues: readonly RingValidationIssue[];
}

/** Thrown when {@link generateRing} is given definitions that do not validate. */
export class HexRingDefinitionError extends Error {
  /** The ring whose definitions failed validation. */
  readonly ringIndex: number;
  /** Every issue that failed the ring. */
  readonly issues: readonly RingValidationIssue[];

  /**
   * @param ringIndex — the ring whose definitions failed validation.
   * @param issues — the issues reported by {@link validateRingDefinitions}.
   */
  constructor(ringIndex: number, issues: readonly RingValidationIssue[]) {
    super(
      `Ring ${ringIndex} definitions are invalid (${issues.length} issue${
        issues.length === 1 ? '' : 's'
      }): ${issues.map((issue) => issue.message).join('; ')}`,
    );
    this.name = 'HexRingDefinitionError';
    this.ringIndex = ringIndex;
    this.issues = issues;
  }
}

/**
 * The six axial unit directions, in the clockwise walk order
 * {@link ringCoordinates} uses. Exported so neighbour logic (and tests) read
 * the same table the ring walk does.
 */
export const AXIAL_DIRECTIONS: ReadonlyArray<AxialCoordinate> = Object.freeze([
  Object.freeze({ q: 1, r: 0 }),
  Object.freeze({ q: 1, r: -1 }),
  Object.freeze({ q: 0, r: -1 }),
  Object.freeze({ q: -1, r: 0 }),
  Object.freeze({ q: -1, r: 1 }),
  Object.freeze({ q: 0, r: 1 }),
]);

/** The clockwise walk steps between the six ring corners (see above). */
const RING_WALK_STEPS: ReadonlyArray<AxialCoordinate> = Object.freeze([
  Object.freeze({ q: 0, r: -1 }),
  Object.freeze({ q: -1, r: 0 }),
  Object.freeze({ q: -1, r: 1 }),
  Object.freeze({ q: 0, r: 1 }),
  Object.freeze({ q: 1, r: 0 }),
  Object.freeze({ q: 1, r: -1 }),
]);

/** A coordinate's stable map key (`"q,r"`). */
function coordinateKey(coordinate: AxialCoordinate): string {
  return `${coordinate.q},${coordinate.r}`;
}

/** True for a finite integer. */
function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

/**
 * Cube-coordinate distance of an axial hex from the hangar at `(0, 0)`.
 *
 * This is also the hex's **ring membership**: 0 is the hangar, 1 is ring 1, 2
 * is ring 2, and ring *n* holds `6 × n` hexes. Pure and total.
 *
 * @param q — axial coordinate `q`.
 * @param r — axial coordinate `r`.
 * @returns the ring index the coordinate belongs to (0 for the hangar).
 */
export function ringDepth(q: number, r: number): number {
  return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
}

/**
 * The design's ring-size rule: ring *n* holds `6 × n` hexes.
 *
 * Only a positive integer is a ring; the hangar (`0`) and malformed indices
 * resolve to `0` rather than a fractional or negative size.
 *
 * @param ringIndex — the ring index (1 = the first ring).
 * @returns the number of hexes in the ring, or `0` when not a ring.
 */
export function ringSize(ringIndex: number): number {
  if (!isInteger(ringIndex) || ringIndex < 1) return 0;
  return 6 * ringIndex;
}

/**
 * Every axial coordinate of ring `ringIndex`, clockwise from the eastern
 * corner `(n, 0)`.
 *
 * The walk visits each of the six sides (`n` hexes per side) in the same
 * rotational order as {@link AXIAL_DIRECTIONS}, so consecutive entries — and
 * the last and first — are always neighbours. The coordinates are pure
 * geometry: ring 1 and ring 2 are not listed anywhere, which is why ring 3+
 * needs no code change.
 *
 * @param ringIndex — the ring index (1 = the first ring).
 * @returns the `6 × n` coordinates, or `[]` when `ringIndex` is not a ring.
 */
export function ringCoordinates(ringIndex: number): readonly AxialCoordinate[] {
  const size = ringSize(ringIndex);
  if (size === 0) return [];
  const coordinates: AxialCoordinate[] = [];
  let q = ringIndex;
  let r = 0;
  for (const step of RING_WALK_STEPS) {
    for (let i = 0; i < ringIndex; i++) {
      coordinates.push({ q, r });
      q += step.q;
      r += step.r;
    }
  }
  return coordinates;
}

/**
 * The six neighbours of a hex (one per axial direction), whether or not they
 * are part of the current ring.
 *
 * @param coordinate — the hex to look around.
 * @returns six coordinates in {@link AXIAL_DIRECTIONS} order.
 */
export function hexNeighbours(
  coordinate: AxialCoordinate,
): readonly AxialCoordinate[] {
  return AXIAL_DIRECTIONS.map((direction) => ({
    q: coordinate.q + direction.q,
    r: coordinate.r + direction.r,
  }));
}

/**
 * Whether two coordinates are adjacent hexes (exactly one step apart).
 *
 * @param a — first coordinate.
 * @param b — second coordinate.
 * @returns true when the difference is one of the six axial unit directions.
 */
export function areNeighbours(
  a: AxialCoordinate,
  b: AxialCoordinate,
): boolean {
  return (
    ringDepth(b.q - a.q, b.r - a.r) === 1 &&
    (a.q !== b.q || a.r !== b.r)
  );
}

/** Shape problems with one ring definition, as validation issues. */
function definitionShapeIssues(
  definition: unknown,
  index: number,
): RingValidationIssue[] {
  const issues: RingValidationIssue[] = [];
  const report = (detail: string): void => {
    issues.push({
      kind: 'invalid-definition',
      message: `definition ${index} ${detail}`,
    });
  };
  if (typeof definition !== 'object' || definition === null) {
    report('is not an object');
    return issues;
  }
  const candidate = definition as Partial<HexRingDefinition>;
  if (typeof candidate.id !== 'string' || candidate.id.length === 0) {
    report('has no id');
  }
  if (!isInteger(candidate.q) || !isInteger(candidate.r)) {
    report('has non-integer axial coordinates');
  }
  if (!isInteger(candidate.ringIndex) || candidate.ringIndex < 1) {
    report('has no valid ringIndex');
  }
  if (typeof candidate.boss !== 'string' || candidate.boss.length === 0) {
    report('has no boss');
  }
  for (const field of ['strengths', 'weaknesses'] as const) {
    const value = candidate[field];
    if (
      !Array.isArray(value) ||
      value.length === 0 ||
      !value.every((entry) => typeof entry === 'string' && entry.length > 0)
    ) {
      report(`has no usable ${field}`);
    }
  }
  if (typeof candidate.grants !== 'string' || candidate.grants.length === 0) {
    report('has no grant');
  }
  if (typeof candidate.weaponHex !== 'boolean') {
    report('has no weaponHex flag');
  }
  if (
    candidate.isSpecialMission !== undefined &&
    typeof candidate.isSpecialMission !== 'boolean'
  ) {
    report('has a non-boolean isSpecialMission flag');
  }
  if (!isInteger(candidate.baseAggression) || candidate.baseAggression < 0) {
    report('has no non-negative integer baseAggression');
  }
  return issues;
}

/**
 * Whether a grant id names a hull in the hangar catalogue of record.
 *
 * A special mission pays a **hull with extra hit points** (Q2 = a), so its
 * grant must be a hull catalogue id: a weapon, a modifier or an
 * unknown id can never be delivered through the special-mission path, and
 * silently shipping one would be a reward the player cannot receive.
 *
 * @param grantId — the `grants` id of a special-mission hex.
 * @returns true when the id is a hull catalogue entry.
 */
function isHullGrant(grantId: string): boolean {
  return findHangarEntry(grantId)?.kind === 'hull';
}

/**
 * Whether `value` is a personality id (the variety vocabulary).
 *
 * @param value — anything (a definition field, parsed CSV cell, stored state).
 * @returns true when it names a known {@link HexPersonalityId}.
 */
export function isHexPersonalityId(value: unknown): value is HexPersonalityId {
  return (
    typeof value === 'string' &&
    (HEX_PERSONALITY_IDS as readonly string[]).includes(value)
  );
}

/**
 * Whether `value` is a ring landmark id.
 *
 * @param value — anything (a definition field, parsed CSV cell, stored state).
 * @returns true when it names a known {@link HexLandmarkId}.
 */
export function isHexLandmarkId(value: unknown): value is HexLandmarkId {
  return (
    typeof value === 'string' &&
    (HEX_LANDMARK_IDS as readonly string[]).includes(value)
  );
}

/**
 * What is wrong with a contract, or `null` when it is well formed.
 *
 * A contract must carry a readable objective and pay something: a bonus of
 * zero in both shipped currencies would be an objective with no reward, which
 * is a chore rather than the choice the design asks for.
 *
 * @param contract — the contract value (untrusted: any value).
 * @returns a short explanation, or `null` when the contract is valid.
 */
function contractProblem(contract: unknown): string | null {
  if (contract === undefined) return null;
  if (typeof contract !== 'object' || contract === null) {
    return 'is not an object';
  }
  const candidate = contract as Partial<HexContractDefinition>;
  if (
    typeof candidate.objective !== 'string' ||
    candidate.objective.trim() === ''
  ) {
    return 'has no readable objective';
  }
  if (!isInteger(candidate.bonusSalvage) || candidate.bonusSalvage < 0) {
    return 'has no non-negative integer bonusSalvage';
  }
  if (!isInteger(candidate.bonusCores) || candidate.bonusCores < 0) {
    return 'has no non-negative integer bonusCores';
  }
  if (candidate.bonusSalvage === 0 && candidate.bonusCores === 0) {
    return 'pays nothing (bonusSalvage and bonusCores are both 0)';
  }
  return null;
}

/**
 * Variety problems with one ring definition (an instance's own fields).
 *
 * @param definition — the definition being validated.
 * @returns the issues found in its `personality`/`contract`/`landmark` fields.
 */
function varietyIssues(definition: HexRingDefinition): RingValidationIssue[] {
  const issues: RingValidationIssue[] = [];
  const report = (kind: RingValidationIssueKind, detail: string): void => {
    issues.push({
      kind,
      hexId: definition.id,
      coordinate: { q: definition.q, r: definition.r },
      message: `${definition.id} ${detail}`,
    });
  };

  if (
    definition.personality !== undefined &&
    !isHexPersonalityId(definition.personality)
  ) {
    report(
      'unknown-personality',
      `declares unknown personality "${String(
        definition.personality,
      )}" (known ids: ${HEX_PERSONALITY_IDS.join(', ')})`,
    );
  }

  const problem = contractProblem(definition.contract);
  if (problem !== null) {
    report('invalid-contract', `has a malformed contract: ${problem}`);
  }

  if (
    definition.landmark !== undefined &&
    !isHexLandmarkId(definition.landmark)
  ) {
    report(
      'invalid-landmark',
      `declares unknown landmark "${String(
        definition.landmark,
      )}" (known ids: ${HEX_LANDMARK_IDS.join(', ')})`,
    );
  }

  // A cache pays bonus salvage *instead of* granting, so it can never be the
  // one hex that grants the ring's new weapon (Q3 = a).
  if (definition.landmark === 'cache' && definition.weaponHex === true) {
    report(
      'landmark-weapon-hex',
      "is a cache landmark and the ring's weapon hex; a cache pays out instead of granting",
    );
  }

  return issues;
}

/**
 * Set-piece problems across a whole ring: a landmark is one-off, so a ring
 * holds at most one of each landmark id.
 *
 * @param hexes — the ring's definitions (this ring only).
 * @returns the duplicate-landmark issues found.
 */
function landmarkIssues(
  hexes: readonly HexRingDefinition[],
): RingValidationIssue[] {
  const issues: RingValidationIssue[] = [];
  const firstOfKind = new Map<HexLandmarkId, HexRingDefinition>();
  for (const hex of hexes) {
    if (!isHexLandmarkId(hex.landmark)) continue;
    const existing = firstOfKind.get(hex.landmark);
    if (existing === undefined) {
      firstOfKind.set(hex.landmark, hex);
      continue;
    }
    issues.push({
      kind: 'duplicate-landmark',
      hexId: hex.id,
      coordinate: { q: hex.q, r: hex.r },
      message: `${hex.id} declares a second ${hex.landmark} landmark on the ring (${existing.id} already declares it); a ring holds at most one of each set-piece`,
    });
  }
  return issues;
}

/**
 * Whether `id` (already normalised) names a weapon in the shipped catalogue.
 *
 * @param id — a canonical weapon id.
 * @returns true when the id is a catalogue weapon.
 */
function isCatalogueWeapon(id: string): boolean {
  return (WEAPON_IDS as readonly string[]).includes(id);
}

/**
 * Matchup-list issues for one hex (parent AC3, Q5).
 *
 * The `strengths`/`weaknesses` lists are mechanically load-bearing once the
 * matchup rule reads them (`resolveHexMatchup`), so a list that cannot mean
 * anything must fail at load rather than be silently ignored:
 *
 * - an entry that does not resolve to a **catalogue weapon id** (after the
 *   shared `waveLaser` → `wave_laser` normalisation) is reported as
 *   `unknown-matchup-weapon` — the rule could never match it, so the intel
 *   would promise a matchup that does not exist;
 * - an entry naming a weapon the player **cannot field at the hex's ring**
 *   (not the always-mounted `cannon` and not a purchasable catalogue weapon
 *   whose `minRing` is at or below the hex's `ringIndex`) is reported as
 *   `matchup-weapon-not-available` (AH-0MXC4LAS70023RD3) — the known-ahead
 *   intel would otherwise promise a counter the player cannot buy yet;
 * - a weapon named in **both** lists of the **same** hex is reported as
 *   `overlapping-matchup-weapon` — the rule cannot say unambiguously whether
 *   the boss resists or is weak to it.
 *
 * Every message names the hex id **and** the offending entry, so a bad edit is
 * actionable without re-reading the data. An unavailable entry's message also
 * names the ring it becomes purchasable at (or that it is never sold). Entries
 * are compared after normalisation, so `waveLaser` and `wave_laser` in opposite
 * lists still count as one weapon.
 *
 * @param definition — one hex definition.
 * @returns the matchup-list issues found (empty when the lists are sound).
 */
function matchupIssues(definition: HexRingDefinition): RingValidationIssue[] {
  const issues: RingValidationIssue[] = [];
  const coordinate = { q: definition.q, r: definition.r };
  /** Canonical weapon id → the first list that named it. */
  const firstList = new Map<string, 'strengths' | 'weaknesses'>();

  const check = (field: 'strengths' | 'weaknesses'): void => {
    const list: unknown = definition[field];
    // A missing/malformed list is `definitionShapeIssues`' report, not ours.
    if (!Array.isArray(list)) return;
    for (const entry of list as readonly unknown[]) {
      if (typeof entry !== 'string' || entry.trim() === '') continue;
      const weapon = normaliseMatchupWeaponId(entry);
      if (weapon === null || !isCatalogueWeapon(weapon)) {
        issues.push({
          kind: 'unknown-matchup-weapon',
          hexId: definition.id,
          coordinate,
          message: `${definition.id} lists ${entry} in ${field}, which resolves to no catalogue weapon id`,
        });
        continue;
      }
      // The matchup lists are known-ahead intel for THIS hex's ring: a weapon
      // the player cannot field at that ring is a locked door, not a counter
      // (AH-0MXC4LAS70023RD3). The availability rule has one home
      // (`availability.ts`, consumed by `weaponAvailability.ts`), derived from
      // the shop's own data.
      const availability = weaponAvailabilityAtRing(
        weapon,
        definition.ringIndex,
      );
      if (!availability.available) {
        const reason =
          availability.unlockRing === null
            ? 'is not purchasable at any ring'
            : `becomes purchasable at ring ${availability.unlockRing}, beyond this hex's ring ${definition.ringIndex}`;
        issues.push({
          kind: 'matchup-weapon-not-available',
          hexId: definition.id,
          coordinate,
          message: `${definition.id} lists ${entry} in ${field}, but ${weapon} ${reason}`,
        });
      }
      const seen = firstList.get(weapon);
      if (seen === undefined) {
        firstList.set(weapon, field);
      } else if (seen !== field) {
        issues.push({
          kind: 'overlapping-matchup-weapon',
          hexId: definition.id,
          coordinate,
          message: `${definition.id} lists ${weapon} in both ${seen} and ${field}, so its matchup verdict is ambiguous`,
        });
      }
    }
  };

  check('strengths');
  check('weaknesses');
  return issues;
}

/**
 * Validates a set of ring definitions against the generated shape of
 * ring `ringIndex`.
 *
 * Definitions for **other** rings are ignored (a caller can pass the whole
 * bundled definition table); the requested ring must be described exactly:
 *
 * - every definition is well-formed and declares `ringIndex`,
 * - every definition's coordinates sit on that ring (`ringDepth === ringIndex`),
 * - coordinates and ids are unique, and every `6 × n` coordinate is covered,
 * - exactly one hex is the weapon hex, and it is **strictly** the ring's
 *   hardest (highest `baseAggression`), per the design of record,
 * - every **special-mission** hex grants a hull catalogue entry, so a malformed
 *   special mission is rejected loudly rather than repaired
 *   (`special-mission-grant-not-hull`),
 * - every **variety** field is well formed (AH-0MWEW4ANW009GGX7): a known
 *   personality/landmark id, a contract that carries a readable
 *   objective and pays something, no cache landmark on the weapon hex, and at
 *   most one set-piece of each kind per ring,
 * - every **matchup** entry (`strengths`/`weaknesses`) resolves
 *   through the shared alias to a **catalogue weapon id**, names a weapon the
 *   player can field at the hex's ring (the always-mounted `cannon`, or a
 *   purchasable weapon unlocked at or below that ring), and no weapon is
 *   named in both lists of the same hex (AH-0MWL88JJM004ORZS, Q5;
 *   AH-0MXC4LAS70023RD3) — the
 *   `unknown-matchup-weapon`/`matchup-weapon-not-available`/
 *   `overlapping-matchup-weapon` kinds, since the matchup rule makes those
 *   lists mechanically load-bearing.
 *
 * @param ringIndex — the ring to validate (1 = the first ring).
 * @param definitions — the definitions to validate (all rings, or just this one).
 * @returns every issue found; `ok` is true for a complete, valid ring.
 */
export function validateRingDefinitions(
  ringIndex: number,
  definitions: readonly HexRingDefinition[],
): RingValidationResult {
  const issues: RingValidationIssue[] = [];
  if (ringSize(ringIndex) === 0) {
    return {
      ok: false,
      issues: [
        {
          kind: 'invalid-ring-index',
          message: `ring index ${String(ringIndex)} is not a positive integer`,
        },
      ],
    };
  }

  const included: HexRingDefinition[] = [];
  const byCoordinate = new Map<string, HexRingDefinition>();
  const byId = new Map<string, HexRingDefinition>();

  for (const [index, definition] of definitions.entries()) {
    const shapeIssues = definitionShapeIssues(definition, index);
    if (shapeIssues.length > 0) {
      issues.push(...shapeIssues);
      continue;
    }
    if (definition.ringIndex !== ringIndex) continue;
    included.push(definition);

    // The variety vocabulary is validated for this ring's hexes only: an id
    // outside the vocabulary is rejected, never repaired (AC3).
    issues.push(...varietyIssues(definition));

    // The matchup lists are load-bearing once the matchup rule reads
    // them, so an entry naming no catalogue weapon — or a weapon named in both
    // lists of this hex — fails at load, naming the hex and the entry (AC3).
    issues.push(...matchupIssues(definition));

    // A special mission's reward must be a hull catalogue entry: the hex is an
    // ordinary one-level capture (Q1 = a), so the only thing that can make it
    // special is the reward it pays.
    if (definition.isSpecialMission === true && !isHullGrant(definition.grants)) {
      issues.push({
        kind: 'special-mission-grant-not-hull',
        hexId: definition.id,
        coordinate: { q: definition.q, r: definition.r },
        message: `special-mission hex ${definition.id} grants ${definition.grants}, which is not a hull catalogue entry`,
      });
    }

    const depth = ringDepth(definition.q, definition.r);
    if (depth !== ringIndex) {
      issues.push({
        kind: 'wrong-ring',
        hexId: definition.id,
        coordinate: { q: definition.q, r: definition.r },
        message: `${definition.id} sits on ring ${depth}, not ring ${ringIndex}`,
      });
    }

    const key = coordinateKey(definition);
    const existingCoordinate = byCoordinate.get(key);
    if (existingCoordinate) {
      issues.push({
        kind: 'duplicate-coordinate',
        hexId: definition.id,
        coordinate: { q: definition.q, r: definition.r },
        message: `${definition.id} duplicates ${existingCoordinate.id} at (${key})`,
      });
    } else {
      byCoordinate.set(key, definition);
    }

    const existingId = byId.get(definition.id);
    if (existingId) {
      issues.push({
        kind: 'duplicate-id',
        hexId: definition.id,
        message: `${definition.id} is used by more than one hex`,
      });
    } else {
      byId.set(definition.id, definition);
    }
  }

  for (const coordinate of ringCoordinates(ringIndex)) {
    if (!byCoordinate.has(coordinateKey(coordinate))) {
      issues.push({
        kind: 'missing-hex',
        coordinate,
        message: `no definition for (${coordinateKey(coordinate)})`,
      });
    }
  }

  const weaponHexes = included.filter((hex) => hex.weaponHex);
  if (weaponHexes.length !== 1) {
    issues.push({
      kind: 'weapon-hex-count',
      message: `ring ${ringIndex} declares ${weaponHexes.length} weapon hexes, expected exactly 1`,
    });
  } else {
    const weaponHex = weaponHexes[0];
    const rival = included.find(
      (hex) =>
        hex.id !== weaponHex.id &&
        hex.baseAggression >= weaponHex.baseAggression,
    );
    if (rival) {
      issues.push({
        kind: 'weapon-hex-not-hardest',
        hexId: weaponHex.id,
        coordinate: { q: weaponHex.q, r: weaponHex.r },
        message: `weapon hex ${weaponHex.id} (aggression ${weaponHex.baseAggression}) is not harder than ${rival.id} (aggression ${rival.baseAggression})`,
      });
    }
  }

  issues.push(...landmarkIssues(included));

  return { ok: issues.length === 0, issues };
}

/**
 * The bounded boss-identity pool the seeded generator draws from.
 *
 * Built from two fixed word lists, so every generated boss name is a readable,
 * telemetry-friendly identity (never a random number) and the pool is derived
 * from the same shipped vocabularies every build. A seed picks an offset into
 * the pool; a ring larger than the pool cycles with a `-<cycle>` suffix so
 * identities stay unique within the ring.
 */
const BOSS_TITLES = Object.freeze([
  'the',
  'lord',
  'warden',
  'keeper',
  'herald',
  'sage',
  'baron',
  'matriarch',
]);

const BOSS_EPITHETS = Object.freeze([
  'ashborn',
  'void-marked',
  'iron-vow',
  'ember-crowned',
  'storm-wreathed',
  'bone-sibyl',
  'rust-herald',
  'dusk-warden',
  'glass-oracle',
  'frost-marshall',
  'cinder-praetor',
  'dawnbreaker',
]);

/** Every boss identity the generator can name, in deterministic order. */
const BOSS_NAME_POOL: readonly string[] = Object.freeze(
  BOSS_TITLES.flatMap((title) =>
    BOSS_EPITHETS.map((epithet) => `${title}-${epithet}`),
  ),
);

/**
 * The base grant pool the generator's unowned-fleet sequence walks: every real
 * catalogue entry a hex has historically paid — hulls, weapons and modifiers
 * (never an evolution or a power-up). Derived from the guarded
 * {@link HANGAR_CATALOGUE}, so a catalogue edit flows through with no second
 * list. Its order is the pinned golden sequence's vocabulary order; the
 * owned-aware selection below uses the wider {@link GRANT_SELECTION_POOL_IDS}
 * (which adds the level-bearing power-ups) so a fleet that already owns entries
 * can still be offered every unowned catalogue reward.
 */
/**
 * Hulls the catalogue ships as grant targets but the rotation does not offer
 * **yet** (decision D5, slice AH-0MY7ZCJ2Z003F8WT): the offer wiring is the
 * linked follow-on under epic AH-0MVWZYIWX0008C55. A held hull stays fully
 * grantable through `resolveHexGrant`, but ring generation must not draw it,
 * so adding it to the catalogue can neither shift the pinned golden sequence
 * nor re-point a shipped ring's special-mission reward. The follow-on removes
 * the hold when it wires the rotation.
 */
const ROTATION_HELD_HULL_IDS: ReadonlySet<string> = new Set(['hull-5']);

const GRANT_POOL_IDS: readonly string[] = Object.freeze(
  HANGAR_CATALOGUE.filter(
    (entry) =>
      entry.id !== STARTER_HULL_ID &&
      !ROTATION_HELD_HULL_IDS.has(entry.id) &&
      (entry.kind === 'hull' ||
        entry.kind === 'weapon' ||
        entry.kind === 'modifier'),
  ).map((entry) => entry.id),
);

/**
 * The catalogue entries whose permanent level a repeat grant can raise: every
 * shipped weapon and every level-bearing power-up (AH-0MWLE73WV000Y7RR AC1).
 * Hulls and modifiers have no level dimension, so their repeats bank a mineral
 * payout instead.
 */
const LEVEL_CAPABLE_GRANT_IDS: readonly string[] = Object.freeze(
  HANGAR_CATALOGUE.filter(
    (entry) => entry.kind === 'weapon' || entry.kind === 'power-up',
  ).map((entry) => entry.id),
);

/**
 * The catalogue grant pool the **owned-aware** selection prefers: every real
 * catalogue grantable entry, hulls, weapons, modifiers and level-bearing
 * power-ups (never an evolution or the starter hull). The base
 * {@link GRANT_POOL_IDS} keeps the empty-ownership golden sequence unchanged.
 */
const GRANT_SELECTION_POOL_IDS: readonly string[] = Object.freeze(
  HANGAR_CATALOGUE.filter(
    (entry) =>
      entry.id !== STARTER_HULL_ID &&
      !ROTATION_HELD_HULL_IDS.has(entry.id) &&
      (entry.kind === 'hull' ||
        entry.kind === 'weapon' ||
        entry.kind === 'modifier' ||
        entry.kind === 'power-up'),
  ).map((entry) => entry.id),
);

/** Membership set for the "does the fleet own any grant candidate?" check. */
const GRANT_SELECTION_POOL_SET: ReadonlySet<string> = new Set(
  GRANT_SELECTION_POOL_IDS,
);

/**
 * The fleet ownership snapshot the owned-aware grant selection reads
 * (AH-0MWLE73WV000Y7RR AC2).
 *
 * Structurally satisfied by a `HangarState`, so a caller can pass
 * `payload.hangar` directly; every field is optional and absent reads as empty.
 * A persisted `weaponLevels` / `powerUpLevels` row implies ownership (the same
 * rule the upgrade economy reads), so a bought level counts as owned even if
 * the current build was spent by a sortie.
 */
export interface GrantOwnership {
  /** Unlocked hull catalogue ids. */
  readonly unlockedHulls?: readonly string[];
  /** Currently owned weapon ids. */
  readonly unlockedWeapons?: readonly string[];
  /** Owned modifier ids. */
  readonly ownedModifiers?: readonly string[];
  /** Owned level-bearing power-up ids. */
  readonly unlockedPowerUps?: readonly string[];
  /** Bought permanent weapon levels (a row implies ownership). */
  readonly weaponLevels?: readonly {
    readonly id: string;
    readonly level: number;
  }[];
  /** Bought permanent power-up levels (a row implies ownership). */
  readonly powerUpLevels?: readonly {
    readonly id: string;
    readonly level: number;
  }[];
}

/** Every catalogue id the fleet already owns, including level-row ownership. */
function ownedGrantIds(owned?: GrantOwnership): Set<string> {
  const ids = new Set<string>();
  const addAll = (list: readonly string[] | undefined): void => {
    for (const id of list ?? []) {
      if (typeof id === 'string' && id.trim() !== '') ids.add(id.trim());
    }
  };
  addAll(owned?.unlockedHulls);
  addAll(owned?.unlockedWeapons);
  addAll(owned?.ownedModifiers);
  addAll(owned?.unlockedPowerUps);
  for (const row of owned?.weaponLevels ?? []) {
    if (typeof row?.id === 'string' && row.id.trim() !== '') {
      ids.add(row.id.trim());
    }
  }
  for (const row of owned?.powerUpLevels ?? []) {
    if (typeof row?.id === 'string' && row.id.trim() !== '') {
      ids.add(row.id.trim());
    }
  }
  return ids;
}

/** Every grant id whose stored level has already reached the campaign cap. */
function cappedGrantIds(owned?: GrantOwnership): Set<string> {
  const ids = new Set<string>();
  const scan = (
    rows: readonly { readonly id: string; readonly level: number }[] | undefined,
  ): void => {
    for (const row of rows ?? []) {
      if (typeof row?.id !== 'string' || row.id.trim() === '') continue;
      const level = typeof row.level === 'number' ? Math.trunc(row.level) : 0;
      if (level >= MAX_LEVEL) ids.add(row.id.trim());
    }
  };
  scan(owned?.weaponLevels);
  scan(owned?.powerUpLevels);
  return ids;
}

/**
 * Picks the next level-capable repeat from the catalogue rotation anchored at
 * `start`, skipping entries already at the campaign {@link MAX_LEVEL} cap so
 * the repeat raises a level for as long as one can. Falls back to the rotated
 * entry when every level-capable id is capped (the capture then banks the
 * repeat payout — never a silent no-op). Deterministic and draw-free.
 */
function pickLevelCapableRepeat(
  candidates: readonly string[],
  start: number,
  cappedIds: ReadonlySet<string>,
): string {
  const count = candidates.length;
  if (count === 0) return '';
  const offset = ((start % count) + count) % count;
  for (let step = 0; step < count; step += 1) {
    const id = candidates[(offset + step) % count];
    if (!cappedIds.has(id)) return id;
  }
  return candidates[offset];
}

/**
 * The owned-aware grant choice for one hex (AH-0MWLE73WV000Y7RR AC1/AC2).
 *
 * Deterministic and **draw-free** — it reads only the hex's existing seeded
 * inputs (its default index / rotation offset) and the owned sets, so selecting
 * grants never shifts the ring's draw contract:
 *
 * 1. **Prefer an unowned catalogue entry** the ring has not handed out yet,
 *    scanning cyclically from the hex's default index.
 * 2. Once the ring has **exhausted** the unowned entries, cycle
 *    level-capable entries below {@link MAX_LEVEL} so the repeat raises a
 *    weapon/power-up level.
 * 3. When the hex's catalogue slice has no level-capable entry (a
 *    special-mission hull), cycle the candidates — the unlevellable repeat
 *    banks the mineral payout at capture.
 */
function pickOwnedAwareGrant(options: {
  readonly candidates: readonly string[];
  readonly levelCapable: readonly string[];
  readonly defaultIndex: number;
  readonly ownedIds: ReadonlySet<string>;
  readonly cappedIds: ReadonlySet<string>;
  readonly assigned: Set<string>;
  readonly repeatOffset: number;
}): string {
  const {
    candidates,
    levelCapable,
    defaultIndex,
    ownedIds,
    cappedIds,
    assigned,
    repeatOffset,
  } = options;
  const count = candidates.length;
  if (count === 0) return '';
  const start = ((defaultIndex % count) + count) % count;
  for (let step = 0; step < count; step += 1) {
    const id = candidates[(start + step) % count];
    if (!ownedIds.has(id) && !assigned.has(id)) return id;
  }
  if (levelCapable.length > 0) {
    const repeat = pickLevelCapableRepeat(levelCapable, repeatOffset, cappedIds);
    if (repeat !== '') return repeat;
  }
  return candidates[start];
}

/**
 * The hull catalogue ids a special-mission hex may pay — every hull except the
 * already-owned starter hull, so a special mission always pays a real reward.
 */
const HULL_GRANT_IDS: readonly string[] = Object.freeze(
  HANGAR_CATALOGUE.filter(
    (entry) =>
      entry.kind === 'hull' &&
      entry.id !== STARTER_HULL_ID &&
      !ROTATION_HELD_HULL_IDS.has(entry.id),
  ).map((entry) => entry.id),
);

/** Every catalogue weapon id (fallback when no ring-tier weapon is available). */
const ALL_WEAPON_GRANT_IDS: readonly string[] = Object.freeze(
  HANGAR_CATALOGUE.filter((entry) => entry.kind === 'weapon').map(
    (entry) => entry.id,
  ),
);

/**
 * The finite contract-objective vocabulary: readable known-ahead objectives
 * with no commas, so a generated contract reads naturally.
 */
const CONTRACT_OBJECTIVES: readonly string[] = Object.freeze([
  'Break the siege line and hold the hex',
  'Crack the ember nest and hold the hex',
  'Silence the watchtower guns and dig in',
  'Sweep the debris belt and secure the hex',
  'Cut the supply lane and hold the hex',
  'Clear the hangar approach and dig in',
  'Hold the outer beacon until relieved',
  'Scour the nebula shoal and secure the hex',
]);

/** The bounded personality roll: two ordinary rolls plus every known id. */
const PERSONALITY_ROLLS: ReadonlyArray<HexPersonalityId | null> = Object.freeze([
  null,
  null,
  ...HEX_PERSONALITY_IDS,
]);

/**
 * Picks zero-based index from `size` excluding up to a few `taken` positions,
 * drawing one integer from the ring stream and walking forward on a collision.
 */
function pickUnusedIndex(
  rng: HangarWarRng,
  size: number,
  taken: readonly number[],
): number {
  let index = rng.nextInt(size);
  while (taken.includes(index)) index = (index + 1) % size;
  return index;
}

/**
 * The catalogue weapon ids a generated weapon hex may grant at `ringIndex`:
 * the purchasable weapons unlocked by that ring (excluding the always-mounted
 * cannon), falling back to the full catalogue weapon list if a future ring
 * gates them out.
 */
function weaponGrantsAtRing(ringIndex: number): readonly string[] {
  const available = HANGAR_CATALOGUE.filter(
    (entry) =>
      entry.kind === 'weapon' &&
      entry.id !== ALWAYS_MOUNTED_WEAPON_ID &&
      isPurchasableEntry(entry) &&
      entry.minRing <= ringIndex,
  ).map((entry) => entry.id);
  return available.length > 0 ? available : ALL_WEAPON_GRANT_IDS;
}

/**
 * Generates ring `ringIndex` procedurally from the war's seeded RNG.
 *
 * A pure, deterministic function of `(seed, ringIndex)` (and, for grant
 * selection, the optional fleet ownership snapshot): the same inputs always
 * yield deep-equal hexes, and drawing another ring in between never shifts
 * this ring's map. The output is validated once through
 * {@link validateRingDefinitions} via {@link generateRing}, which throws
 * {@link HexRingDefinitionError} on any issue rather than repairing it.
 *
 * ## Grant economy (AH-0MWLE73WV000Y7RR)
 *
 * `owned` is the fleet's current owned sets (`HangarState` is structurally
 * accepted). Grant selection reads it **without consuming a single extra RNG
 * draw**:
 *
 * - with nothing grant-vocabulary owned (a fresh fleet owns only the starter
 *   hull), the grant assignment is the pinned unowned-fleet sequence below;
 * - otherwise each hex prefers an unowned catalogue entry the ring has not
 *   handed out yet, and cycles level-capable entries (weapons and level-bearing
 *   power-ups) once the ring exhausts them. Unlevellable repeats (a
 *   special-mission hull, or any hull/modifier with no level dimension) bank a
 *   mineral payout at capture.
 *
 * ## Draw order (the determinism contract)
 *
 * The ring stream is `createHangarWarRng(ringContentSeed(seed, ringIndex))`
 * and draws, in this exact order:
 *
 * 1. `weaponIndex` — the single weapon hex (its aggression is strictly the
 *    ring's hardest);
 * 2. `specialIndex` — the single special-mission hex (distinct from the
 *    weapon hex; its grant is a hull catalogue entry);
 * 3. `retiredFortressIndex` — a draw kept only to preserve the sequence below
 *    (the `fortress` landmark was removed by AH-0MY058T11009BCYE; the index it
 *    used to name is off weapon/special);
 * 4. `cacheIndex` — the single cache landmark (off weapon/special/retired);
 * 5. `contractIndex` — the single contract hex (off the four set-pieces);
 * 6. `beatableIndex` — the hex guaranteed to sit inside the beatable
 *    aggression band (`<= 2`), off the weapon hex;
 * 7. `bossOffset` — the ring's starting index into {@link BOSS_NAME_POOL};
 * 8. `grantOffset` — the ring's starting index into {@link GRANT_POOL_IDS}.
 *
 * Each hex then draws from its own sub-stream
 * `createHangarWarRng(hexContentSeed(seed, ringIndex, hexIndex))`, in this
 * exact order: a strengths weapon, a distinct weaknesses weapon, an aggression
 * roll, a personality roll, and a role roll (contract objective/bonus, the
 * special mission's hull and the weapon hex's weapon id are all derived
 * arithmetically from that role roll). Every hex draws the same count, so a
 * hex's map cannot shift when another hex's role changes.
 *
 * Any later change to field order or draw count is a deliberate golden-fixture
 * update (`src/core/hangarWar/__fixtures__/ringGenerationGolden.ts`), never a
 * silent re-roll of every war.
 *
 * @param seed — the war payload seed (any finite number; normalised by the RNG).
 * @param ringIndex — the ring to generate (1 = the first ring).
 * @param owned — the fleet ownership snapshot grant selection prefers unowned
 *   entries from; omitted means nothing is owned.
 * @returns the validated ring, its size and its hexes in clockwise order.
 * @throws {HexRingDefinitionError} when the generated ring fails validation or
 *   `ringIndex` is not a positive integer.
 */
export function generateSeededRing(
  seed: number,
  ringIndex: number,
  owned?: GrantOwnership,
): GeneratedRing {
  const size = ringSize(ringIndex);
  if (size === 0) {
    // Invalid ring index: let the shared validation seam throw the standard
    // `invalid-ring-index` HexRingDefinitionError rather than guessing.
    return generateRing(ringIndex, []);
  }

  // The ownership snapshot the grant economy reads (AH-0MWLE73WV000Y7RR AC2).
  // A fleet owning none of the grant vocabulary (a fresh war owns only the
  // starter hull) takes the pinned unowned-fleet sequence below unchanged.
  const ownedIds = ownedGrantIds(owned);
  const cappedIds = cappedGrantIds(owned);
  const usesOwnedSelection = [...ownedIds].some((id) =>
    GRANT_SELECTION_POOL_SET.has(id),
  );
  const assignedGrants = new Set<string>();

  const ringRng = createHangarWarRng(ringContentSeed(seed, ringIndex));
  const weaponIndex = ringRng.nextInt(size);
  const specialIndex = pickUnusedIndex(ringRng, size, [weaponIndex]);
  // Draw-and-discard (AH-0MY058T11009BCYE AC6): the `fortress` landmark was
  // retired, but its seeded draw stays in the sequence so every other draw —
  // the cache, the contract, the beatable hex, the boss and grant offsets —
  // keeps the index it has always had. Dropping the draw instead would silently
  // re-roll every existing war's ring, a deliberate determinism-contract change
  // this item does not make.
  const retiredFortressIndex = pickUnusedIndex(ringRng, size, [
    weaponIndex,
    specialIndex,
  ]);
  const cacheIndex = pickUnusedIndex(ringRng, size, [
    weaponIndex,
    specialIndex,
    retiredFortressIndex,
  ]);
  const contractIndex = pickUnusedIndex(ringRng, size, [
    weaponIndex,
    specialIndex,
    retiredFortressIndex,
    cacheIndex,
  ]);
  const beatableIndex = pickUnusedIndex(ringRng, size, [weaponIndex]);
  const bossOffset = ringRng.nextInt(BOSS_NAME_POOL.length);
  const grantOffset = ringRng.nextInt(GRANT_POOL_IDS.length);

  const availableWeapons = [
    ...availableWeaponIdsAtRing(ringIndex),
  ];
  const weaponGrants = weaponGrantsAtRing(ringIndex);
  const coordinates = ringCoordinates(ringIndex);

  // Aggression band: the weapon hex is the ring's strict maximum (scaling to
  // the shipped ceiling, never beyond it); every other hex sits at or below one
  // point under that cap. One seeded hex is pinned into the beatable band so no
  // generated ring is ever unwinnable for the weakest fleet.
  const weaponAggression = Math.min(
    MAX_HEX_AGGRESSION,
    6 + Math.floor(ringIndex / 2),
  );
  const nonWeaponCap = weaponAggression - 1;
  const bandFloor = Math.min(4, Math.floor(ringIndex / 2));
  const bandSpan = Math.max(1, nonWeaponCap - bandFloor + 1);

  const drafts: HexRingDefinition[] = [];
  const roleRolls: number[] = [];
  for (let index = 0; index < size; index += 1) {
    const coordinate = coordinates[index];
    const hexRng = createHangarWarRng(
      hexContentSeed(seed, ringIndex, index),
    );
    const strengthIndex = hexRng.nextInt(availableWeapons.length);
    const weaknessOffset = hexRng.nextInt(availableWeapons.length - 1);
    const strength = availableWeapons[strengthIndex];
    const weakness =
      availableWeapons[(strengthIndex + 1 + weaknessOffset) % availableWeapons.length];
    const aggressionRoll = hexRng.nextInt(MAX_HEX_AGGRESSION + 1);
    const personality = PERSONALITY_ROLLS[
      hexRng.nextInt(PERSONALITY_ROLLS.length)
    ];
    const roleRoll = hexRng.nextInt(0x4000_0000);
    roleRolls[index] = roleRoll;

    const isWeapon = index === weaponIndex;
    const isSpecial = index === specialIndex;

    let baseAggression = isWeapon
      ? weaponAggression
      : bandFloor + (aggressionRoll % bandSpan);
    if (index === beatableIndex) {
      baseAggression = Math.min(2, nonWeaponCap, aggressionRoll % 3);
    }

    const bossPosition = bossOffset + index;
    const bossBase =
      BOSS_NAME_POOL[bossPosition % BOSS_NAME_POOL.length];
    const bossCycle = Math.floor(bossPosition / BOSS_NAME_POOL.length);
    const boss = bossCycle === 0 ? bossBase : `${bossBase}-${bossCycle + 1}`;

    const landmark = index === cacheIndex ? 'cache' : undefined;

    const contract =
      index === contractIndex
        ? {
            objective:
              CONTRACT_OBJECTIVES[
                roleRoll % CONTRACT_OBJECTIVES.length
              ],
            bonusSalvage:
              50 +
              20 *
                (Math.floor(roleRoll / CONTRACT_OBJECTIVES.length) % 5) +
              ringIndex * 10,
            bonusCores:
              1 +
              (Math.floor(
                roleRoll /
                  (CONTRACT_OBJECTIVES.length * 5),
              ) % 3),
          }
        : undefined;

    const hex: HexRingDefinition = {
      id: `hex-r${ringIndex}-${index + 1}`,
      q: coordinate.q,
      r: coordinate.r,
      ringIndex,
      boss,
      strengths: [strength],
      weaknesses: [weakness],
      // Filled in below once every hex's seed draws are known, so the grant
      // selection can reserve unowned entries for the weapon/special hexes
      // first without changing the draw sequence.
      grants: '',
      weaponHex: isWeapon,
      isSpecialMission: isSpecial,
      baseAggression,
      ...(personality !== null ? { personality } : {}),
      ...(contract !== undefined ? { contract } : {}),
      ...(landmark !== undefined ? { landmark } : {}),
    };
    drafts.push(hex);
  }

  // Grant assignment pass (no RNG draws). The weapon and special-mission hexes
  // claim their unowned entries first, then the ordinary hexes share what is
  // left and cycle level-capable entries once exhausted.
  const deepRingExhaustsPool = size - 2 > GRANT_POOL_IDS.length;
  const assigned: string[] = new Array<string>(size).fill('');
  const grantOrder: number[] = [weaponIndex, specialIndex];
  for (let index = 0; index < size; index += 1) {
    if (index !== weaponIndex && index !== specialIndex) grantOrder.push(index);
  }
  for (const index of grantOrder) {
    const roleRoll = roleRolls[index];
    const isWeapon = index === weaponIndex;
    const isSpecial = index === specialIndex;
    let grants: string;
    if (isWeapon) {
      grants = usesOwnedSelection
        ? pickOwnedAwareGrant({
            candidates: weaponGrants,
            levelCapable: weaponGrants,
            defaultIndex: roleRoll % weaponGrants.length,
            ownedIds,
            cappedIds,
            assigned: assignedGrants,
            repeatOffset: roleRoll + index,
          })
        : weaponGrants[roleRoll % weaponGrants.length];
    } else if (isSpecial) {
      // A special mission must grant a hull (loudly validated), and hulls have
      // no level dimension: an exhausted special repeats a hull and the
      // capture banks the unlevellable-repeat payout.
      grants = usesOwnedSelection
        ? pickOwnedAwareGrant({
            candidates: HULL_GRANT_IDS,
            levelCapable: [],
            defaultIndex: roleRoll % HULL_GRANT_IDS.length,
            ownedIds,
            cappedIds,
            assigned: assignedGrants,
            repeatOffset: roleRoll + index,
          })
        : HULL_GRANT_IDS[roleRoll % HULL_GRANT_IDS.length];
    } else if (usesOwnedSelection || deepRingExhaustsPool) {
      // Owned-aware selection, or a ring deep enough to need more grants than
      // the catalogue holds: prefer every unowned catalogue entry once, then
      // cycle level-capable entries for the repeats.
      grants = pickOwnedAwareGrant({
        candidates: GRANT_SELECTION_POOL_IDS,
        levelCapable: LEVEL_CAPABLE_GRANT_IDS,
        defaultIndex: (grantOffset + index) % GRANT_SELECTION_POOL_IDS.length,
        ownedIds,
        cappedIds,
        assigned: assignedGrants,
        repeatOffset: grantOffset + index,
      });
    } else {
      // The pinned unowned-fleet sequence: walk the base pool from the ring's
      // grant offset (the exact historical formula, no extra RNG draw).
      grants =
        GRANT_POOL_IDS[(grantOffset + index) % GRANT_POOL_IDS.length];
    }
    assigned[index] = grants;
    assignedGrants.add(grants);
  }

  const hexes = drafts.map((hex, index) => ({
    ...hex,
    grants: assigned[index],
  }));
  return generateRing(ringIndex, hexes);
}

/**
 * Generates ring `ringIndex` from explicit definitions.
 *
 * The ring's coordinates come from {@link ringCoordinates} (geometry, with no
 * coordinates hard-coded in code) and each one is joined to its definition, so
 * a ring's hexes are **generated** from the geometry rather than hand-placed.
 * The output follows the clockwise geometry order, which is what a map wants
 * to draw; the input row order is a definition detail.
 *
 * @param ringIndex — the ring to generate (1 = the first ring).
 * @param definitions — the definitions (all rings, or just this one).
 * @returns the ring, its size and its hexes in clockwise order.
 * @throws {HexRingDefinitionError} when the definitions do not describe the
 *   ring exactly (see {@link validateRingDefinitions}).
 */
export function generateRing(
  ringIndex: number,
  definitions: readonly HexRingDefinition[],
): GeneratedRing {
  const validation = validateRingDefinitions(ringIndex, definitions);
  if (!validation.ok) {
    throw new HexRingDefinitionError(ringIndex, validation.issues);
  }
  const byCoordinate = new Map(
    definitions
      .filter((definition) => definition.ringIndex === ringIndex)
      .map((definition) => [coordinateKey(definition), definition] as const),
  );
  const hexes = ringCoordinates(ringIndex).map(
    (coordinate) => byCoordinate.get(coordinateKey(coordinate)) as HexRingDefinition,
  );
  return Object.freeze({
    ringIndex,
    size: hexes.length,
    hexes: Object.freeze(hexes),
  });
}

/**
 * Builds the initial persisted {@link HexRingState} for a ring: every hex
 * unheld, at its base aggression, with no defender and no boss defeated yet.
 *
 * The ring's content is resolved per ring (AH-0MWLE7628003D0V5): explicit
 * `definitions` that cover `ringIndex` are used and validated (the explicit
 * override), otherwise the ring is **generated from `seed`** for any positive
 * ring index, so progression has no ceiling. A ring index that is not
 * a positive integer (non-positive, fractional, NaN) degrades to an empty ring
 * state rather than throwing mid-render.
 *
 * A brand-new war's ring is therefore generated from the same source the map
 * and resolver read, so stored state and intel can never disagree.
 *
 * @param ringIndex — the ring to start (1 = the first ring).
 * @param definitions — explicit definitions; used only when they cover
 *   `ringIndex` (the default empty list generates from `seed`).
 * @param seed — the war payload seed for the generated path.
 * @returns a fresh ring state (safe for the caller to mutate).
 * @throws {HexRingDefinitionError} when explicit `definitions` claim the ring
 *   but do not describe it exactly.
 */
export function createRingState(
  ringIndex: number,
  definitions: readonly HexRingDefinition[] = [],
  seed?: number,
): HexRingState {
  // A non-positive or corrupt index degrades safely: the map renders the
  // hangar alone rather than throwing mid-frame.
  if (ringSize(ringIndex) === 0) return { ringIndex: 1, hexes: [] };
  const covered =
    Array.isArray(definitions) &&
    definitions.some((definition) => definition?.ringIndex === ringIndex);
  const hexes = covered
    ? generateRing(ringIndex, definitions).hexes
    : typeof seed === 'number' && Number.isFinite(seed)
      ? ringDefinitionsFor(seed, ringIndex)
      : [];
  if (hexes.length === 0) return { ringIndex, hexes: [] };
  const states: HexState[] = hexes.map((hex) => ({
    id: hex.id,
    q: hex.q,
    r: hex.r,
    held: false,
    aggression: hex.baseAggression,
    defender: null,
    bossDefeated: false,
    grantedWeapon: null,
  }));
  return { ringIndex, hexes: states };
}

/**
 * The seed-aware definitions source (AH-0MWLE74ZV002QDS5, parent
 * AH-0MWL4SNKR001CDAA).
 *
 * The single pure seam every runtime consumer reads "the definitions of this
 * ring" through: the generated ring for the war's `payload.seed`, in the
 * generator's clockwise geometry order. Any positive ring index works
 * unchanged, with no authored ceiling — the generator is the whole content source — and
 * the seam takes the **seed**, never a payload or live state, so a caller can
 * resolve a future ring's intel without mutating anything.
 *
 * The seam is a pure function of `(seed, ringIndex)`: the same inputs always
 * return deep-equal definitions, so intel, the special-mission rotation, the
 * defence resolver and the harness can never disagree about what a hex is.
 *
 * @param seed — the war payload seed (any finite number; normalised by the RNG).
 * @param ringIndex — the ring to resolve (1 = the first ring).
 * @returns the ring's generated definitions, clockwise from the eastern corner.
 * @throws {HexRingDefinitionError} when `ringIndex` is not a positive integer
 *   (the generator's own validation — a malformed index is a caller error).
 */
export function ringDefinitionsFor(
  seed: number,
  ringIndex: number,
): readonly HexRingDefinition[] {
  return generateSeededRing(seed, ringIndex).hexes;
}

/**
 * The definitions of `ringIndex` for a war (AH-0MWLE7628003D0V5): explicit
 * `definitions` that cover the ring win (the explicit override, taken as
 * given), otherwise the ring is **generated from `seed`** — so no definition
 * table caps the frontier, and a ring it does not describe is generated on
 * demand.
 *
 * This is the single per-ring resolution the progression seams use
 * (`materialiseRing`, `openNextRing`, `resolveHexCapture` and the map read
 * model), so a generated ring and its materialised state can never disagree.
 *
 * Total: a ring index that is not a ring (or a non-finite seed with no
 * covering definitions) resolves to `[]` rather than throwing.
 *
 * @param seed — the war payload seed (any finite number).
 * @param ringIndex — the ring to resolve (1 = the first ring).
 * @param definitions — optional explicit definitions override.
 * @returns the ring's definitions (the override's rows for the ring, or the
 *   generated ring in clockwise geometry order).
 */
export function resolveRingDefinitions(
  seed: number,
  ringIndex: number,
  definitions?: readonly HexRingDefinition[],
): readonly HexRingDefinition[] {
  if (ringSize(ringIndex) === 0) return [];
  if (Array.isArray(definitions)) {
    const covered = definitions.filter(
      (definition) => definition?.ringIndex === ringIndex,
    );
    if (covered.length > 0) return covered;
  }
  if (typeof seed !== 'number' || !Number.isFinite(seed)) return [];
  return ringDefinitionsFor(seed, ringIndex);
}

/**
 * The seed-aware by-id lookup (AH-0MWLE74ZV002QDS5): the definition of one
 * hex of the war's generated ring.
 *
 * The lookup is **keyed by ring index** — it searches only ring `ringIndex`
 * of `(seed, ringIndex)`, so definitions composed for a different ring can
 * never leak into the answer. Total: a hex id the ring does not carry (or a
 * ring index that is not a ring) resolves to `undefined` rather than throwing.
 *
 * @param seed — the war payload seed (any finite number; normalised by the RNG).
 * @param ringIndex — the ring the hex belongs to.
 * @param hexId — the hex's stable id.
 * @returns the generated definition, or `undefined` when the ring has no such hex.
 */
export function findRingDefinition(
  seed: number,
  ringIndex: number,
  hexId: string,
): HexRingDefinition | undefined {
  if (ringSize(ringIndex) === 0) return undefined;
  return ringDefinitionsFor(seed, ringIndex).find((hex) => hex.id === hexId);
}

/**
 * The ring's single **weapon hex** for `(seed, ringIndex)`
 * (AH-0MWLE79AF0014AHJ): the definition flagged `weaponHex` in the generated
 * ring — the ring's hardest hex, which grants the ring's new weapon.
 *
 * The generator's single seed-aware content source, exposed as one pure lookup
 * so a consumer that deploys on "the ring's weapon hex" (the game's hex
 * deployment, `GymMiniBoss`'s hex-profile control) never hard-codes a fixture
 * hex id or re-derives the pick. Total: a ring index that is not a ring
 * resolves to `undefined` rather than throwing.
 *
 * @param seed — the war payload seed (any finite number; normalised by the RNG).
 * @param ringIndex — the ring to resolve (1 = the first ring).
 * @returns the generated weapon hex definition, or `undefined` for an invalid ring.
 */
export function ringWeaponHex(
  seed: number,
  ringIndex: number,
): HexRingDefinition | undefined {
  if (ringSize(ringIndex) === 0) return undefined;
  return ringDefinitionsFor(seed, ringIndex).find((hex) => hex.weaponHex);
}
