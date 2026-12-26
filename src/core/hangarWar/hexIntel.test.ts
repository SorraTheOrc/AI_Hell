/**
 * Hex-map intel view-model tests — reveal + selection model contract
 * (AH-0MWEWYORN000KTXF, part of **Build Candidate D — Hangar War**).
 *
 * The map is a **pure view** over the stored hangar-war payload, the authored
 * ring definitions and the resolver's numbers. This suite pins the Hangar Map
 * UX model contract (AH-0MWDBI33V003QQ3U): adjacency-only reveal, the
 * selectable/actionable split, coordinate + ownership-discriminator tile
 * labels, full-ring progress, a reveal-constrained attract pick and spatial
 * grid columns — all without booting a scene.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  createDefaultPayload,
  DEFAULT_HULL_ID,
} from './hangarWarStore';
import {
  ASSAULT_HANGAR_FALLS_CONSEQUENCE,
  ASSAULT_HANGAR_FALLS_HEADLINE,
  ASSAULT_REPELLED_CONSEQUENCE,
  ASSAULT_REPELLED_HEADLINE,
  buildDefenceReport,
} from './defenceReport';
import {
  areNeighbours,
  createRingState,
  findRingDefinition,
  generateRing,
  ringDefinitionsFor,
} from './hexRing';
import { MATCHUP_GLYPHS, normaliseMatchupWeaponId } from './hexMatchup';
import { availableWeaponIdsAtRing } from './weaponAvailability';
import {
  CONTROLS_HEADING,
  HELD_TILE_MARKER,
  LAST_SORTIE_HEADING,
  HIGHLIGHT_HEX_HEADING,
  SPECIAL_MISSION_PANEL_HEADING,
  SPECIAL_MISSION_TILE_TAG,
  HEX_MAP_HANGAR_LABEL,
  HEX_MAP_HANGAR_ROW_KEY,
  HEX_MAP_TITLE,
  UNHELD_TILE_MARKER,
  WAR_STATUS_HEADING,
  buildHexIntel,
  buildHexMapModel,
  isHexDisplayed,
  pickAttractHex,
  type BuildHexMapOptions,
  type HexMapAttackArrow,
  type HexMapModel,
  type HexPendingAttackIntel,
} from './hexIntel';
import type { HangarWarPayload, HexState, PendingAttack } from './types';
import {
  GENERATED_RING_DEFINITIONS,
  GENERATED_RINGS_SEED,
  findGeneratedRingDefinition,
} from './__fixtures__/generatedRings';
import { VALID_HANGAR_WAR_PAYLOAD } from './fixtures';
import { createHangarWarRng } from './rng';
import {
  DEFAULT_FRONTIER_TUNING,
  attackingNeighbour,
  authoredRingBaseMass,
  resolveHangarAssault,
  runFrontierTick,
  type FrontierTickRecord,
  type FrontierTuning,
  type HangarAssaultResolution,
  type HexDefenceRecord,
} from './hexDefence';
import { aggressionScenario } from './__fixtures__/aggressionScenarios';
import { resolvePlayerStrength } from './hangarEconomy';
import { beatableAggressionCeiling } from './hexDifficulty';

/** A payload whose ring is the generated state of `ringIndex`. */
function ringPayload(ringIndex: 1 | 2): HangarWarPayload {
  return {
    ...createDefaultPayload(GENERATED_RINGS_SEED),
    ring: createRingState(ringIndex, GENERATED_RING_DEFINITIONS),
  };
}

/** A detached copy (so a test's mutation cannot leak into a fixture). */
function clone(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
}

/** Replaces one hex in a payload and returns the detached result. */
function withHex(
  payload: HangarWarPayload,
  hexId: string,
  patch: Partial<HexState>,
): HangarWarPayload {
  const next = clone(payload);
  const hex = next.ring.hexes.find((candidate) => candidate.id === hexId);
  if (!hex) throw new Error(`no hex ${hexId}`);
  Object.assign(hex, patch);
  return next;
}

/**
 * A payload whose stored ring is ring 2 plus one held ring-1 hex — the state
 * a player reaches by holding a ring-1 hex first. Only the ring-2 hexes
 * sharing an edge with the held hex are revealed.
 */
function revealPayload(heldRing1Id: string): HangarWarPayload {
  const ring1 = createRingState(1, GENERATED_RING_DEFINITIONS);
  const held = ring1.hexes.find((hex) => hex.id === heldRing1Id);
  if (!held) throw new Error(`no ring-1 hex ${heldRing1Id}`);
  return {
    ...ringPayload(2),
    ring: {
      ringIndex: 2,
      hexes: [
        {
          ...held,
          held: true,
          defender: {
            hullId: DEFAULT_HULL_ID,
            defenceRating: 9,
            bankedMinerals: 0,
          },
        },
        ...ringPayload(2).ring.hexes,
      ],
    },
  };
}

/** A copy of `payload` with every hex held (the secured ring). */
function secured(payload: HangarWarPayload): HangarWarPayload {
  const next = clone(payload);
  for (const hex of next.ring.hexes) {
    hex.held = true;
    hex.defender = {
      hullId: DEFAULT_HULL_ID,
      defenceRating: 9,
      bankedMinerals: 0,
    };
  }
  return next;
}

/** The target's first ring-1 neighbour in generation order (stable). */
function neighbourOf(payload: HangarWarPayload, targetId: string): string {
  const target = payload.ring.hexes.find((hex) => hex.id === targetId)!;
  const neighbour = payload.ring.hexes.find(
    (hex) => hex.id !== targetId && areNeighbours(target, hex),
  );
  if (!neighbour) throw new Error(`no ring neighbour for ${targetId}`);
  return neighbour.id;
}

/**
 * A ring-1 payload with `targetId` held (rating 2, aggression 3), one
 * neighbour at aggression 9 (the natural origin) and every other hex at 0,
 * plus a queued force of 9 against the target.
 *
 * Shared with the incoming-arrow suite (AH-0MXCJETEV004865X), which publishes
 * the same scenario as a green ring descriptor.
 */
function originScenario(targetId = 'hex-r1-1'): {
  payload: HangarWarPayload;
  targetId: string;
  originId: string;
  originAggression: number;
} {
  const payload = clone(ringPayload(1));
  const originId = neighbourOf(payload, targetId);
  const originAggression = 9;
  for (const hex of payload.ring.hexes) hex.aggression = 0;
  const target = payload.ring.hexes.find((hex) => hex.id === targetId)!;
  target.aggression = 3;
  target.held = true;
  target.bossDefeated = true;
  target.defender = {
    hullId: DEFAULT_HULL_ID,
    defenceRating: 2,
    bankedMinerals: 0,
  };
  payload.ring.hexes.find((hex) => hex.id === originId)!.aggression =
    originAggression;
  payload.pendingAttacks = [{ hexId: targetId, force: 9 }];
  return { payload, targetId, originId, originAggression };
}

describe('hex map model — adjacency-only reveal (AC1)', () => {
  it('renders every ring-1 hex with zero held (the hangar anchors the reveal)', () => {
    const model = buildHexMapModel(ringPayload(1));

    expect(model.title).toBe(HEX_MAP_TITLE);
    expect(model.hexes).toHaveLength(6);
    expect(model.hexes.map((hex) => hex.id)).toEqual(
      generateRing(1, GENERATED_RING_DEFINITIONS).hexes.map((hex) => hex.id),
    );
    // Ring 1 surrounds the hangar, so every hex shares an edge with (0,0) —
    // the reveal is anchored even with nothing held.
    expect(model.hexes.every((hex) => hex.displayed)).toBe(true);
    expect(model.hexes.every((hex) => hex.selectable)).toBe(true);
    expect(model.hexes.every((hex) => hex.actionable)).toBe(true);
    expect(model.secured).toBe(false);
  });

  it('hides every ring-2 hex with zero held (nothing shares an edge with (0,0))', () => {
    const model = buildHexMapModel(ringPayload(2));

    // The full stored ring is still published (reveal is progressive, not
    // removal — epic AC6)…
    expect(model.hexes).toHaveLength(12);
    // …but nothing is displayed, focusable or deployable until a ring-1
    // neighbour is held.
    expect(model.hexes.every((hex) => !hex.displayed)).toBe(true);
    expect(model.hexes.every((hex) => !hex.selectable)).toBe(true);
    expect(model.hexes.every((hex) => !hex.actionable)).toBe(true);
    expect(model.focusOrder).toEqual([HEX_MAP_HANGAR_ROW_KEY]);
    expect(model.defaultFocusKey).toBe(HEX_MAP_HANGAR_ROW_KEY);
    expect(model.attractHexId).toBeNull();
  });

  it('reveals ring-2 hexes progressively as their ring-1 neighbours are held', () => {
    const heldDefinition = findGeneratedRingDefinition('hex-r1-2')!;
    const neighbourIds = GENERATED_RING_DEFINITIONS.filter(
      (definition) =>
        definition.ringIndex === 2 && areNeighbours(definition, heldDefinition),
    ).map((definition) => definition.id);
    const model = buildHexMapModel(revealPayload('hex-r1-2'), {
      definitions: GENERATED_RING_DEFINITIONS,
    });
    const displayed = model.hexes.filter((hex) => hex.displayed);

    expect(displayed.map((hex) => hex.id).sort()).toEqual(
      ['hex-r1-2', ...neighbourIds].sort(),
    );
    // The other nine ring-2 hexes stay hidden — and stay in the stored ring
    // (ring-2 content is not removed, only hidden by the reveal).
    const hidden = model.hexes.filter((hex) => !hex.displayed);
    expect(hidden).toHaveLength(9);
    const hiddenDefinition = GENERATED_RING_DEFINITIONS.find(
      (definition) =>
        definition.ringIndex === 2 && !neighbourIds.includes(definition.id),
    )!;
    expect(hidden.map((hex) => hex.id)).toContain(hiddenDefinition.id);
    // The ring-2 weapon hex keeps its generated identity — reveal is
    // progressive, not removal of ring-2 content (epic AC6).
    const weaponDefinition = GENERATED_RING_DEFINITIONS.find(
      (definition) => definition.ringIndex === 2 && definition.weaponHex,
    )!;
    expect(model.hexes.find((hex) => hex.id === weaponDefinition.id)?.weaponHex).toBe(
      true,
    );

    // Revealed ring-2 hexes carry the full authored intel — nothing is
    // fabricated for a revealed tile.
    const neighbourId = neighbourIds[0];
    const r2 = displayed.find((hex) => hex.id === neighbourId)!;
    const definition = findGeneratedRingDefinition(neighbourId)!;
    expect(r2.held).toBe(false);
    expect(r2.boss).toBe(definition.boss);
    expect(r2.grants).toBe(definition.grants);
    expect(r2.ringIndex).toBe(2);
  });

  it('anchor rule: a hex is displayed exactly when it shares an edge with the hangar or with a held hex', () => {
    // Ring 1 is always displayed (hangar-adjacent)…
    expect(isHexDisplayed({ q: 1, r: 0 }, [])).toBe(true);
    expect(isHexDisplayed({ q: 0, r: 1 }, [])).toBe(true);
    // …a hidden ring-2 hex is not…
    expect(isHexDisplayed({ q: -2, r: 0 }, [])).toBe(false);
    expect(isHexDisplayed({ q: 2, r: 0 }, [])).toBe(false);
    // …it becomes displayed when a neighbour is held…
    expect(isHexDisplayed({ q: 2, r: -1 }, [{ q: 1, r: -1 }])).toBe(true);
    expect(isHexDisplayed({ q: -2, r: 0 }, [{ q: 1, r: -1 }])).toBe(false);
    // …and a held hex anchors its neighbours regardless of ring.
    expect(isHexDisplayed({ q: 1, r: 1 }, [{ q: 2, r: 0 }])).toBe(true);
  });
});

describe('hex map model — selection split (AC2)', () => {
  it('selectable is true for every displayed hex; actionable only for unheld displayed hexes', () => {
    const payload = withHex(ringPayload(1), 'hex-r1-2', {
      held: true,
      defender: { hullId: DEFAULT_HULL_ID, defenceRating: 9, bankedMinerals: 0 },
    });
    const model = buildHexMapModel(payload);

    // The held hex is selectable (its intel can be inspected) but never
    // actionable (activating it must not deploy).
    const held = model.hexes.find((hex) => hex.id === 'hex-r1-2')!;
    expect(held.displayed).toBe(true);
    expect(held.selectable).toBe(true);
    expect(held.actionable).toBe(false);

    // Every other displayed hex is selectable and actionable.
    for (const hex of model.hexes.filter((candidate) => candidate.id !== 'hex-r1-2')) {
      expect(hex.displayed).toBe(true);
      expect(hex.selectable).toBe(true);
      expect(hex.actionable).toBe(true);
    }

    // focusOrder covers every selectable displayed hex (held included) plus
    // the hangar row — held hexes are focusable, they just do not deploy.
    expect(model.focusOrder).toEqual([
      ...model.hexes.map((hex) => hex.key),
      HEX_MAP_HANGAR_ROW_KEY,
    ]);
    // The hangar navigation row stays always-actionable and one click away.
    expect(model.hangarRow).toMatchObject({
      key: HEX_MAP_HANGAR_ROW_KEY,
      label: HEX_MAP_HANGAR_LABEL,
      actionable: true,
    });
  });

  it('hidden hexes are neither selectable nor actionable and never enter focus order', () => {
    const model = buildHexMapModel(ringPayload(2));

    expect(model.hexes.every((hex) => !hex.selectable && !hex.actionable)).toBe(
      true,
    );
    expect(
      model.focusOrder.some((key) => key.startsWith('hex:')),
    ).toBe(false);
  });
});

describe('hex map model — tile label (AC3)', () => {
  it('tileLabel puts AGG n + the ownership marker first, coordinates below', () => {
    const model = buildHexMapModel(ringPayload(1));

    for (const intel of model.hexes) {
      // The aggression badge + ownership marker lead the tile label; the axial
      // coordinates sit on their own second line, so the renderer can draw
      // them smaller below the badge (producer review AH-0MWDBI33V003QQ3U).
      // Authored variety tags (SPECIAL / CONTRACT / CACHE / NEBULA /
      // SUMMONER) follow on their own lines and never displace the badge or
      // the coordinates.
      const [badge, coordinates, ...varietyTags] = intel.tileLabel.split('\n');
      expect(badge).toBe(`AGG ${intel.aggression} ${UNHELD_TILE_MARKER}`);
      expect(coordinates).toBe(`(${intel.q},${intel.r})`);
      const expectedTags =
        (intel.specialMission !== null ? 1 : 0) +
        (intel.contract !== null ? 1 : 0) +
        (intel.landmark !== null ? 1 : 0) +
        (intel.personality === 'nebula' || intel.personality === 'summoner'
          ? 1
          : 0);
      expect(varietyTags).toHaveLength(expectedTags);
      expect(intel.tileLabel).toContain(`AGG ${intel.aggression}`);
      expect(intel.tileLabel).toContain(UNHELD_TILE_MARKER);
    }

    // A held tile is distinguishable without colour: the filled marker
    // replaces the hollow one.
    const held = buildHexMapModel(
      withHex(ringPayload(1), 'hex-r1-2', { held: true }),
      { definitions: GENERATED_RING_DEFINITIONS },
    ).hexes.find((hex) => hex.id === 'hex-r1-2')!;
    const [heldBadge, heldCoordinates] = held.tileLabel.split('\n');
    expect(heldBadge).toBe(`AGG ${held.aggression} ${HELD_TILE_MARKER}`);
    expect(heldCoordinates).toBe(`(${held.q},${held.r})`);
    expect(held.tileLabel).not.toContain(UNHELD_TILE_MARKER);
  });

  it('titles every line of the full intel label block (AH-0MWJ0XHWW009GTKK)', () => {
    const model = buildHexMapModel(ringPayload(1), {
      definitions: GENERATED_RING_DEFINITIONS,
    });

    for (const intel of model.hexes) {
      const definition = findGeneratedRingDefinition(intel.id)!;
      // Every overview line is explicitly titled, never a bare value or an
      // abbreviation the player must decode.
      expect(intel.label).toContain(`ID: ${intel.id}`);
      expect(intel.label).toContain('STATE: UNHELD');
      expect(intel.label).toContain(`AGGRESSION: ${definition.baseAggression}`);
      expect(intel.label).toContain(`BOSS: ${definition.boss}`);
      // Each authored weapon carries the combat glyph for its verdict
      // (AH-0MWL8965R008K588): strengths resist, weaknesses are effective.
      const resisted = MATCHUP_GLYPHS.resisted.glyph;
      const effective = MATCHUP_GLYPHS.effective.glyph;
      expect(intel.label).toContain(
        `STRENGTHS: ${definition.strengths
          .map((w) => `${w} ${resisted}`)
          .join(',')}`,
      );
      expect(intel.label).toContain(
        `WEAKNESSES: ${definition.weaknesses
          .map((w) => `${w} ${effective}`)
          .join(',')}`,
      );
      expect(intel.label).toContain(`GRANT: ${definition.grants}`);

      // The cryptic prefixes the titles replaced are gone.
      expect(intel.label).not.toMatch(/^S:/m);
      expect(intel.label).not.toMatch(/^W:/m);
      expect(intel.label).not.toContain('\u2192');
    }
  });

  it("shows the defending bot's special skills in the hex intel (AH-0MVWZYJ740037EZ1)", () => {
    const payload = withHex(ringPayload(1), 'hex-r1-2', {
      held: true,
      bossDefeated: true,
      defender: {
        hullId: 'hull-2',
        defenceRating: 14,
        bankedMinerals: 0,
        skills: [
          {
            id: 'bulwark-line-breaker',
            name: 'Line-breaker',
            bossType: 'the-dawnbreaker',
            bonus: 4,
          },
        ],
      },
    });

    const model = buildHexMapModel(payload);
    const held = model.hexes.find((hex) => hex.id === 'hex-r1-2')!;

    // The skill is part of the known-ahead intel: what the bot left behind is
    // trained against, so the player can plan `leave the Bulwark here`.
    expect(held.skills).toEqual([
      {
        id: 'bulwark-line-breaker',
        name: 'Line-breaker',
        bossType: 'the-dawnbreaker',
        bonus: 4,
      },
    ]);
    expect(held.label).toContain('SKILL: Line-breaker +4 vs the-dawnbreaker');
  });

  it('publishes no skills for a bot that has none (and no skill line)', () => {
    const payload = withHex(ringPayload(1), 'hex-r1-2', {
      held: true,
      bossDefeated: true,
      defender: { hullId: DEFAULT_HULL_ID, defenceRating: 2, bankedMinerals: 0 },
    });

    const held = buildHexMapModel(payload).hexes.find(
      (hex) => hex.id === 'hex-r1-2',
    )!;

    expect(held.skills).toEqual([]);
    expect(held.label).not.toContain('SKILL:');
  });

  // ── Run-upgrade breakdown (AH-0MWH42DWQ004SAOJ, C6) ────────────────
  //
  // A left bot keeps the permanent upgrades the ship had at the capture, and
  // the detail panel publishes them: one line with the armour/firepower/systems
  // buckets, the upgrade rating contribution and the (already shown) total
  // rating. The numbers come from the one reducer, never a scene-local copy.

  it("publishes the defender's stored snapshot and derived upgrade breakdown", () => {
    const payload = withHex(ringPayload(1), 'hex-r1-2', {
      held: true,
      bossDefeated: true,
      defender: {
        hullId: 'hull-2',
        defenceRating: 14,
        bankedMinerals: 0,
        upgradeSnapshot: {
          weaponLevels: [{ id: 'spread', level: 1 }],
          powerUpLevels: [{ id: 'shield', level: 1 }],
          consumablePools: [{ id: 'shield', charges: 1 }],
        },
      },
    });

    const model = buildHexMapModel(payload);
    const held = model.hexes.find((hex) => hex.id === 'hex-r1-2')!;

    // The raw stored snapshot is published (for inspection), and the derived
    // numbers are the single reducer's output.
    expect(held.upgradeSnapshot).toEqual({
      weaponLevels: [{ id: 'spread', level: 1 }],
      powerUpLevels: [{ id: 'shield', level: 1 }],
      consumablePools: [{ id: 'shield', charges: 1 }],
    });
    expect(held.upgradeBreakdown).toEqual({
      armour: 2, // shield level 1 + shield charge 1
      firepower: 1, // spread level 1
      systems: 0,
      ratingContribution: 8, // 3*2 + 2*1 + 2*0
    });
    // The panel renders the breakdown beside the bot line: buckets, the
    // upgrade contribution and the total rating already on the bot line.
    expect(held.label).toContain('DEFENDER: hull-2 (14)');
    expect(held.label).toContain('upgrade armour 2 · firepower 1 · systems 0 (+8)');
  });

  it('publishes no upgrade breakdown line for a bot with none (byte-identical)', () => {
    const payload = withHex(ringPayload(1), 'hex-r1-2', {
      held: true,
      bossDefeated: true,
      defender: { hullId: DEFAULT_HULL_ID, defenceRating: 2, bankedMinerals: 0 },
    });

    const held = buildHexMapModel(payload).hexes.find(
      (hex) => hex.id === 'hex-r1-2',
    )!;

    expect(held.upgradeSnapshot).toBeNull();
    expect(held.upgradeBreakdown).toBeNull();
    expect(held.label).not.toContain('upgrade armour');
  });

  it('renders a corrupt stored snapshot as a zero breakdown without throwing', () => {
    const payload = withHex(ringPayload(1), 'hex-r1-2', {
      held: true,
      bossDefeated: true,
      defender: {
        hullId: DEFAULT_HULL_ID,
        defenceRating: 2,
        bankedMinerals: 0,
        upgradeSnapshot: {
          weaponLevels: [{ id: 'spread', level: -5 }],
          powerUpLevels: [{ id: 'shield', level: Number.NaN }],
          consumablePools: [{ id: 'mystery_ufo', charges: Number.POSITIVE_INFINITY }],
        },
      },
    });

    const held = buildHexMapModel(payload).hexes.find(
      (hex) => hex.id === 'hex-r1-2',
    )!;

    expect(held.upgradeSnapshot).not.toBeNull();
    expect(held.upgradeBreakdown).toEqual({
      armour: 0,
      firepower: 0,
      systems: 0,
      ratingContribution: 0,
    });
    expect(held.label).toContain('upgrade armour 0 · firepower 0 · systems 0 (+0)');
  });

  it('previews a queued attack without a skill bonus (the origin is not known yet)', () => {
    // A queued attack has no named origin, so it has no attacker type and no
    // skill can match: the preview stays the jitter-free, bonus-free baseline.
    const payload = withHex(ringPayload(1), 'hex-r1-2', {
      held: true,
      bossDefeated: true,
      defender: {
        hullId: 'hull-1',
        defenceRating: 2,
        bankedMinerals: 0,
        skills: [
          { id: 'maw-warded', name: 'Maw-warded', bossType: 'maw-of-ashes', bonus: 99 },
        ],
      },
    });
    payload.pendingAttacks = [{ hexId: 'hex-r1-2', force: 4 }];

    const held = buildHexMapModel(payload).hexes.find(
      (hex) => hex.id === 'hex-r1-2',
    )!;

    expect(held.pendingAttack?.resolution).toMatchObject({
      defenderRating: 2,
      effectiveDefenderRating: 2,
      skillBonusTotal: 0,
      outcome: 'fell',
    });
  });

  it('joins held state, the defending bot and summed pending attacks (label unchanged)', () => {
    const payload = withHex(ringPayload(1), 'hex-r1-2', {
      held: true,
      bossDefeated: true,
      grantedWeapon: 'waveLaser',
      defender: { hullId: DEFAULT_HULL_ID, defenceRating: 2, bankedMinerals: 0 },
    });
    payload.pendingAttacks = [
      { hexId: 'hex-r1-2', force: 4 },
      { hexId: 'hex-r1-2', force: 5 },
      { hexId: 'hex-r1-1', force: 9 },
    ] satisfies PendingAttack[];

    const model = buildHexMapModel(payload, { definitions: GENERATED_RING_DEFINITIONS });
    const held = model.hexes.find((hex) => hex.id === 'hex-r1-2')!;
    const other = model.hexes.find((hex) => hex.id === 'hex-r1-1')!;

    expect(held.held).toBe(true);
    expect(held.displayed).toBe(true);
    expect(held.selectable).toBe(true);
    expect(held.actionable).toBe(false);
    expect(held.bossDefeated).toBe(true);
    expect(held.grantedWeapon).toBe('waveLaser');
    expect(held.defender).toEqual({
      hullId: DEFAULT_HULL_ID,
      defenceRating: 2,
      bankedMinerals: 0,
    });
    const heldDefinition = findGeneratedRingDefinition('hex-r1-2')!;
    const otherDefinition = findGeneratedRingDefinition('hex-r1-1')!;
    const heldMultiplier =
      100 + DEFAULT_FRONTIER_TUNING.aggressionPercentPerPoint * heldDefinition.baseAggression;
    const heldAttackStrength = Math.round((9 * heldMultiplier) / 100);
    expect(held.pendingAttack?.force).toBe(9);
    // force 9 → the assault multiplier at the hex's generated aggression.
    expect(held.pendingAttack?.resolution).toMatchObject({
      outcome: 'fell',
      attackStrength: heldAttackStrength,
      defenderRating: 2,
      margin: 2 - heldAttackStrength,
    });
    // The tile badge is the aggression + ownership marker with the coordinates
    // below; the full block is panel text.
    const [heldBadge, heldCoordinates] = held.tileLabel.split('\n');
    expect(heldBadge).toBe(`AGG ${held.aggression} ${HELD_TILE_MARKER}`);
    expect(heldCoordinates).toBe(`(${held.q},${held.r})`);
    const [otherBadge, otherCoordinates] = other.tileLabel.split('\n');
    expect(otherBadge).toBe(`AGG ${other.aggression} ${UNHELD_TILE_MARKER}`);
    expect(otherCoordinates).toBe(`(${other.q},${other.r})`);
    expect(held.label).toContain('STATE: HELD');
    expect(held.label).toContain(
      `AGGRESSION: ${heldDefinition.baseAggression} · !9`,
    );
    expect(held.label).toContain('DEFENDER: hull-1 (2)');
    // The queued attack's text block is gone (AH-0MXCJETEV004865X): its
    // information rides the green arrow and its tooltip now, while the intel
    // below still publishes the preview.
    expect(held.label).not.toContain('PENDING ATTACK:');
    expect(held.pendingAttack?.resolution?.outcome).toBe('fell');

    // A queued attack on an unheld (undefended) hex is shown as a force only:
    // there is nothing to resolve until a bot holds it.
    expect(other.pendingAttack?.force).toBe(9);
    expect(other.pendingAttack?.resolution).toBeNull();
    expect(other.label).toContain('STATE: UNHELD');
    expect(other.label).toContain(
      `AGGRESSION: ${otherDefinition.baseAggression} · !9`,
    );

    expect(model.heldCount).toBe(1);
    expect(model.ringLine).toContain('1/6');
  });
});

describe('hex map model — ring progress over the full ring (AC4)', () => {
  it('counts the full stored ring — progress is not lost when the reveal hides hexes', () => {
    // Ring-2 stored ring (12) plus the held ring-1 anchor (1): ringLine and
    // heldCount cover all 13, even though nine ring-2 hexes are hidden.
    const model = buildHexMapModel(revealPayload('hex-r1-2'));

    expect(model.hexes).toHaveLength(13);
    expect(model.heldCount).toBe(1);
    expect(model.ringLine).toBe('RING 2 — 1/13 HEXES HELD');
  });

  it('reports SECURED only when every stored hex is held', () => {
    const model = buildHexMapModel(secured(ringPayload(1)));

    expect(model.secured).toBe(true);
    expect(model.ringLine).toBe('RING 1 — 6/6 HEXES HELD · SECURED');
    expect(model.attractHexId).toBeNull();
  });

  it('a fresh war\u2019s generated ring is the progress baseline', () => {
    const fresh = buildHexMapModel({
      ...createDefaultPayload(3),
      ring: { ringIndex: 2, hexes: [] },
    });
    expect(fresh.hexes).toHaveLength(12);
    expect(fresh.ringLine).toBe('RING 2 — 0/12 HEXES HELD');
  });
});

describe('hex map model — attract constraint (AC5)', () => {
  it('picks the weakest displayed unheld hex of the opening ring', () => {
    const payload = ringPayload(1);
    const weakest = [...buildHexMapModel(payload).hexes].sort(
      (a, b) => a.aggression - b.aggression || (a.id < b.id ? -1 : 1),
    )[0];

    expect(pickAttractHex(payload)).toBe(weakest.id);
    expect(buildHexMapModel(payload).attractHexId).toBe(weakest.id);
    // Ring 1's generated easiest hex, not merely the first clockwise one; the
    // expectation is derived from the same generated definitions the model
    // read.
    const generatedWeakest = [...ringDefinitionsFor(GENERATED_RINGS_SEED, 1)].sort(
      (a, b) => a.baseAggression - b.baseAggression || (a.id < b.id ? -1 : 1),
    )[0];
    expect(weakest.id).toBe(generatedWeakest.id);
  });

  it('never falls back to a hidden hex (ring 2 unrevealed returns null)', () => {
    // Ring 2 with no held ring-1 hex: every ring-2 hex is hidden, so there is
    // no displayed target — the old "weakest unheld anywhere" fallback is gone.
    expect(pickAttractHex(ringPayload(2))).toBeNull();
    expect(buildHexMapModel(ringPayload(2)).attractHexId).toBeNull();
  });

  it('stays displayed and adjacent to held territory instead of crossing the map', () => {
    const heldDefinition = findGeneratedRingDefinition('hex-r1-2')!;
    const neighbourIds = GENERATED_RING_DEFINITIONS.filter(
      (definition) =>
        definition.ringIndex === 2 && areNeighbours(definition, heldDefinition),
    ).map((definition) => definition.id);
    const hiddenDefinition = GENERATED_RING_DEFINITIONS.find(
      (definition) =>
        definition.ringIndex === 2 && !neighbourIds.includes(definition.id),
    )!;
    // A weaker hidden hex must not tempt the bot, and the pick must always be
    // a displayed hex adjacent to the held territory.
    const payload = withHex(revealPayload('hex-r1-2'), hiddenDefinition.id, {
      aggression: 0,
    });
    const model = buildHexMapModel(payload);
    const pick = pickAttractHex(payload);

    expect(neighbourIds).toContain(pick);
    const picked = model.hexes.find((hex) => hex.id === pick)!;
    expect(picked.displayed).toBe(true);
    expect(picked.held).toBe(false);
    // The hidden hex is strictly weaker yet never chosen.
    const hidden = model.hexes.find((hex) => hex.id === hiddenDefinition.id)!;
    expect(hidden.displayed).toBe(false);
    expect(hidden.aggression).toBeLessThan(picked.aggression);
  });

  it('returns null only when the ring is secured', () => {
    expect(pickAttractHex(secured(ringPayload(1)))).toBeNull();
  });

  it('breaks equal-aggression ties by sorted id (replay determinism)', () => {
    const withTie = clone(ringPayload(1));
    for (const hex of withTie.ring.hexes) hex.aggression = 4;

    expect(pickAttractHex(withTie)).toBe('hex-r1-1');
    // Reordering the stored hexes does not change the choice.
    withTie.ring.hexes.reverse();
    expect(pickAttractHex(withTie)).toBe('hex-r1-1');
  });

  it('is deterministic for a seeded payload across repeated builds', () => {
    const seed = createHangarWarRng(11).nextInt(1_000_000);
    const payload = { ...revealPayload('hex-r1-2'), seed };
    expect(pickAttractHex(payload)).toBe(pickAttractHex(payload));
  });
});

describe('hex map model — grid columns (AC6)', () => {
  it('orders displayed hexes into spatial columns with the hangar folded in', () => {
    const model = buildHexMapModel(ringPayload(1));

    // Ring 1's screen layout (pointy-top axialToPixel: x ∝ q + r/2, y ∝ r):
    //   left→right columns by x: r1-4 | r1-3, r1-5 | r1-2, r1-6 | r1-1
    //   top→bottom rows within a column by r; the hangar is the bottom row.
    expect(model.gridColumns).toEqual([
      ['hex:hex-r1-4', HEX_MAP_HANGAR_ROW_KEY],
      ['hex:hex-r1-3', 'hex:hex-r1-5', HEX_MAP_HANGAR_ROW_KEY],
      ['hex:hex-r1-2', 'hex:hex-r1-6', HEX_MAP_HANGAR_ROW_KEY],
      ['hex:hex-r1-1', HEX_MAP_HANGAR_ROW_KEY],
    ]);

    // Every displayed hex key appears exactly once; the hangar row is the
    // folded-in bottom row of every column (arrows reach it from anywhere).
    const displayedKeys = model.hexes
      .filter((hex) => hex.displayed)
      .map((hex) => hex.key);
    const columnKeys = model.gridColumns.flat();
    for (const key of displayedKeys) {
      expect(columnKeys.filter((entry) => entry === key)).toHaveLength(1);
    }
    for (const column of model.gridColumns) {
      expect(column.at(-1)).toBe(HEX_MAP_HANGAR_ROW_KEY);
    }
  });

  it('only revealed hexes enter the columns; hidden hexes never do', () => {
    const model = buildHexMapModel(revealPayload('hex-r1-2'));
    const columnKeys = model.gridColumns.flat();
    const displayedKeys = model.hexes
      .filter((hex) => hex.displayed)
      .map((hex) => hex.key);

    // The hangar row is folded into every column (the bottom row), so the
    // keys present across the grid are the displayed hex keys plus hangar.
    expect(new Set(columnKeys)).toEqual(
      new Set([...displayedKeys, HEX_MAP_HANGAR_ROW_KEY]),
    );
    expect(columnKeys).not.toContain('hex:hex-r2-1');
    expect(columnKeys).not.toContain('hex:hex-r2-12');
  });

  it('keeps the hangar arrow-reachable on an unrevealed map', () => {
    const model = buildHexMapModel(ringPayload(2));
    expect(model.gridColumns).toEqual([[HEX_MAP_HANGAR_ROW_KEY]]);
  });
});

describe('hex map model — generated ring, partial ring and unknown definitions', () => {
  it('generates a fresh war\u2019s empty ring for display but never pads a partial ring', () => {
    const fresh = {
      ...createDefaultPayload(3),
      ring: { ringIndex: 2, hexes: [] },
    };
    const generated = buildHexMapModel(fresh);
    expect(generated.hexes).toHaveLength(12);
    expect(generated.hexes.every((hex) => !hex.held)).toBe(true);
    // A fresh ring-2 war is like a stored ring-2 ring: nothing is displayed
    // until a ring-1 neighbour is held (the hangar anchors ring 1 only).
    expect(generated.hexes.every((hex) => !hex.displayed)).toBe(true);
    // A fresh ring-1 war, by contrast, is anchored: its generated ring is
    // all hangar-adjacent, so every hex is displayed immediately.
    const freshRing1 = buildHexMapModel({ ...createDefaultPayload(0) });
    expect(freshRing1.hexes).toHaveLength(6);
    expect(freshRing1.hexes.every((hex) => hex.displayed)).toBe(true);
    expect(generated.hexes.map((hex) => hex.aggression)).toEqual(
      ringDefinitionsFor(3, 2).map((hex) => hex.baseAggression),
    );

    // A stored partial ring is rendered exactly as stored (never padded); its
    // ring-1 hexes are all hangar-adjacent, so all are displayed.
    const partial = buildHexMapModel(VALID_HANGAR_WAR_PAYLOAD);
    expect(partial.hexes.map((hex) => hex.id)).toEqual(['hex-1', 'hex-2']);
    expect(partial.hexes.every((hex) => hex.displayed)).toBe(true);
    expect(partial.hexes[0].held).toBe(true);
    expect(partial.hexes[1].held).toBe(false);
  });

  it('renders a stored hex with no authored definition from its persisted state', () => {
    const model = buildHexMapModel(VALID_HANGAR_WAR_PAYLOAD);
    const [held, unheld] = model.hexes;

    expect(held.id).toBe('hex-1');
    expect(held.displayed).toBe(true);
    expect(held.boss).toBeNull();
    expect(held.strengths).toEqual([]);
    expect(held.grants).toBeNull();
    expect(held.label).toContain('BOSS: unknown');
    expect(held.label).toContain('GRANT: waveLaser');
    expect(held.selectable).toBe(true);
    expect(held.actionable).toBe(false);

    expect(unheld.id).toBe('hex-2');
    expect(unheld.aggression).toBe(3);
    expect(unheld.selectable).toBe(true);
    expect(unheld.actionable).toBe(true);
    expect(unheld.pendingAttack).toBeNull();
  });

  it('builds one hex\u2019s intel in isolation (total over malformed input)', () => {
    const definition = findGeneratedRingDefinition('hex-r1-1')!;
    const intel = buildHexIntel(
      {
        id: 'hex-r1-1',
        q: 1,
        r: 0,
        held: true,
        aggression: Number.NaN,
        defender: { hullId: 'hull-1', defenceRating: -3, bankedMinerals: 0 },
        bossDefeated: true,
        grantedWeapon: null,
      },
      definition,
      Number.NaN,
    );

    expect(intel.aggression).toBe(0);
    expect(intel.pendingAttack).toBeNull();
    expect(intel.displayed).toBe(true);
    expect(intel.selectable).toBe(true);
    expect(intel.actionable).toBe(false);
    expect(intel.tileLabel.split('\n').slice(0, 2)).toEqual([
      `AGG 0 ${HELD_TILE_MARKER}`,
      '(1,0)',
    ]);
    expect(intel.label).toContain('STATE: HELD');
    expect(intel.label).toContain('AGGRESSION: 0');
    expect(intel.label).toContain(definition.boss);
  });
});

describe('buildHexMapModel — the redistributed frontier (AH-0MWBBUAUQ0038GFL)', () => {
  it('renders each hex\'s stored (redistributed) aggression, not a re-derived value', () => {
    const payload = aggressionScenario(1);
    const tick = runFrontierTick(payload);
    const model = buildHexMapModel(tick.payload);

    for (const hex of model.hexes) {
      const stored = tick.payload.ring.hexes.find(
        (candidate) => candidate.id === hex.id,
      );
      expect(stored).toBeDefined();
      expect(hex.aggression).toBe(stored?.aggression);
      // The aggression badge and coordinates are always the first two lines;
      // authored variety tags (`✦ CONTRACT`, `▣ CACHE`, …) follow below.
      expect(hex.tileLabel.split('\n').slice(0, 2)).toEqual([
        `AGG ${stored?.aggression} ${
          hex.held ? HELD_TILE_MARKER : UNHELD_TILE_MARKER
        }`,
        `(${hex.q},${hex.r})`,
      ]);
    }
  });

  it('surfaces the ring\'s player strength and beatable ceiling', () => {
    const payload = aggressionScenario(2);
    const model = buildHexMapModel(payload);

    expect(model.playerStrength).toBe(resolvePlayerStrength(payload.hangar));
    expect(model.beatableCeiling).toBe(
      beatableAggressionCeiling(model.playerStrength),
    );
    expect(model.frontierLine).toContain(`STR ${model.playerStrength}`);
    expect(model.frontierLine).toContain(`BEAT ≤ ${model.beatableCeiling}`);
  });

  it('shows at least one hex in reach after a tick', () => {
    const tick = runFrontierTick(aggressionScenario(2));
    const model = buildHexMapModel(tick.payload);
    expect(
      model.hexes.some((hex) => hex.aggression <= model.beatableCeiling),
    ).toBe(true);
    expect(model.frontierLine).toContain('IN REACH');
  });
});

/**
 * Attack arrows and per-attack details over the transient tick record
 * (AH-0MWEXI5460080WEI, parent AH-0MWDC3L9I008INDP).
 *
 * The report is rolled into the hex map: the map publishes one arrow per
 * `record.attacks[]` entry (the record's attacker-origin axial coordinates →
 * the attacked hex) plus the per-attack details keyed by **both** arrow
 * endpoints, copied verbatim from the record via `buildDefenceReport`. Written
 * as `it.fails` red witnesses by AH-0MWEXI5460080WEI; the model item
 * (AH-0MWEXIAEQ004IT0R) landed the contract and flipped them back to `it`, so
 * a regression fails loudly here.
 *
 * ## Pinned contract (the model item must match exactly)
 *
 * - `BuildHexMapOptions` gains `record?: FrontierTickRecord`.
 * - `HexMapModel` gains
 *   - `arrows: readonly HexMapAttackArrow[]` — one entry per
 *     `record.attacks[]` entry, in the record's order, with
 *     `{ key: 'arrow:<hexId>', hexId, attackerOriginId, attackerOrigin }`
 *     (`attackerOrigin` copied from the record's own axial coordinates);
 *   - `attackDetails: ReadonlyMap<string, DefenceReportRow>` — the report
 *     model's row keyed by the attacked hex id **and** by the
 *     attacker-origin hex id, so either arrow endpoint resolves the same
 *     attack's numbers. When a hex is both endpoints, the attacked entry wins.
 * - Both are empty (`arrows: []`, an empty map) for a missing, empty or
 *   malformed record — a quiet tick, never a throw.
 */

/**
 * The model with the attack fields this test-first item pins. The contract now
 * lives on the shipped `HexMapModel` (AH-0MWEXIAEQ004IT0R), so this is an alias
 * — the pinned fields must stay required, not optional.
 */
type AttackAwareHexMapModel = HexMapModel;

/** The build options with the record this test-first item pins. */
type AttackAwareOptions = BuildHexMapOptions & {
  readonly record?: FrontierTickRecord;
};

/** Builds the map model with a record, through a seam that type-checks here. */
function buildAttackModel(
  payload: HangarWarPayload,
  record?: FrontierTickRecord,
): AttackAwareHexMapModel {
  const options = {
    definitions: GENERATED_RING_DEFINITIONS,
    ...(record === undefined ? {} : { record }),
  } as AttackAwareOptions;
  return buildHexMapModel(payload, options) as AttackAwareHexMapModel;
}

/**
 * A two-hex payload: `hex-held` is the player's and `hex-frontier` is the
 * unheld neighbour the tick attacked from (the answerability pair).
 */
function attackPayload(): HangarWarPayload {
  const template = createDefaultPayload(424242);
  return {
    ...template,
    hangar: {
      ...template.hangar,
      bankedMinerals: 120,
      bankedCores: 1,
    },
    ring: {
      ringIndex: 1,
      hexes: [
        {
          id: 'hex-held',
          q: 1,
          r: 0,
          held: false,
          aggression: 3,
          defender: null,
          bossDefeated: true,
          grantedWeapon: null,
        },
        {
          id: 'hex-frontier',
          q: 0,
          r: 1,
          held: false,
          aggression: 3,
          defender: null,
          bossDefeated: false,
          grantedWeapon: null,
        },
      ],
    },
  };
}

/** One resolved attack, as the frontier tick's record carries it. */
function recordAttack(
  overrides: Partial<HexDefenceRecord> = {},
): HexDefenceRecord {
  return {
    outcome: 'fell',
    defenderRating: 2,
    effectiveDefenderRating: 2,
    skillBonusTotal: 0,
    appliedSkills: [],
    attackingForce: 4,
    aggression: 3,
    aggressionMultiplierPercent: 145,
    jitterPercent: 6,
    attackStrength: 6,
    margin: -4,
    hexId: 'hex-held',
    attackerOriginId: 'hex-frontier',
    attackerOrigin: { q: 0, r: 1 },
    attackerType: null,
    source: 'frontier',
    ...overrides,
  };
}

/** A tick record over the given attacks. */
function recordWith(
  attacks: readonly HexDefenceRecord[],
  overrides: Partial<FrontierTickRecord> = {},
): FrontierTickRecord {
  return {
    tick: 7,
    playerStrength: 2,
    aggressionBudget: 20,
    beatableCeiling: 2,
    deltas: [],
    rose: 0,
    fell: 0,
    hexIncome: 0,
    attacks,
    ...overrides,
  };
}

describe('hex map model — attack arrows from the tick record', () => {
  it(
    'publishes one arrow per resolved attack, from the record\'s origin to its target',
    () => {
      const model = buildAttackModel(
        attackPayload(),
        recordWith([recordAttack()]),
      );

      expect(model.arrows).toHaveLength(1);
      expect(model.arrows![0]).toEqual({
        key: 'arrow:hex-held',
        hexId: 'hex-held',
        attackerOriginId: 'hex-frontier',
        // Copied from the record's own axial coordinates, never re-derived.
        attackerOrigin: { q: 0, r: 1 },
        // The red tooltip's publisher: no aggression delta on this record.
        aggressionDelta: null,
      });
    },
  );

  it(
    'publishes every attack in the record\'s order (one source, no per-scene rule)',
    () => {
      const attacks = [
        recordAttack(),
        recordAttack({
          hexId: 'hex-held-2',
          attackerOriginId: 'hex-frontier-2',
          attackerOrigin: { q: 0, r: -1 },
        }),
      ];
      const model = buildAttackModel(attackPayload(), recordWith(attacks));

      expect(
        model.arrows?.map((arrow) => [
          arrow.hexId,
          arrow.attackerOriginId,
          arrow.attackerOrigin,
        ]),
      ).toEqual([
        ['hex-held', 'hex-frontier', { q: 0, r: 1 }],
        ['hex-held-2', 'hex-frontier-2', { q: 0, r: -1 }],
      ]);
    },
  );

  it('is total: a missing record publishes no arrows and no details', () => {
    const model = buildAttackModel(attackPayload());

    expect(model.arrows).toEqual([]);
    expect(model.attackDetails?.size).toBe(0);
  });

  it('is total: a quiet tick publishes no arrows and no details', () => {
    const model = buildAttackModel(attackPayload(), recordWith([]));

    expect(model.arrows).toEqual([]);
    expect(model.attackDetails?.size).toBe(0);
  });

  it('is total: a malformed record publishes no arrows and no details', () => {
    const malformed = {
      ...recordWith([]),
      attacks: undefined as unknown as readonly HexDefenceRecord[],
    };
    const model = buildAttackModel(attackPayload(), malformed);

    expect(model.arrows).toEqual([]);
    expect(model.attackDetails?.size).toBe(0);
  });
});

describe('hex map model — resolved-attack result lines (AH-0MXNVH216005CG5W)', () => {
  it('publishes one LAST SORTIE result line per resolved attack, in the record\'s order', () => {
    const attacks = [
      recordAttack(),
      recordAttack({
        outcome: 'held',
        margin: 5,
      }),
    ];
    const model = buildAttackModel(attackPayload(), recordWith(attacks));

    expect(model.attackResultLines).toEqual([
      '(1, 0) FELL ← (0, 1) force 4 margin -4',
      '(1, 0) HELD ← (0, 1) force 4 margin +5',
    ]);
  });

  it('copies the report model\'s own result lines, never recomputing a number', () => {
    const record = recordWith([recordAttack()]);
    const model = buildAttackModel(attackPayload(), record);
    const report = buildDefenceReport(attackPayload(), record);

    expect(model.attackResultLines).toEqual(
      report.rows.map((row) => row.resultLine),
    );
  });

  it('is total: a missing record publishes no result lines', () => {
    const model = buildAttackModel(attackPayload());
    expect(model.attackResultLines).toEqual([]);
  });

  it('is total: a quiet tick publishes no result lines', () => {
    const model = buildAttackModel(attackPayload(), recordWith([]));
    expect(model.attackResultLines).toEqual([]);
  });
});

/**
 * One incoming (queued) attack arrow, as this test-first item pins it
 * (AH-0MXCJETEV004865X, parent AH-0MXCHSUB60010V8J).
 *
 * A read-model copy of `HexPendingAttackIntel` and its jitter-free
 * `previewDefence` resolution: the green ring's descriptor. Nothing is
 * re-derived — the model child copies the already-published numbers.
 */
interface IncomingArrowShape {
  /** Descriptor key (`incoming:<hexId>`), unique within the map. */
  readonly key: string;
  /** The attacked hex (the arrow's head). */
  readonly hexId: string;
  /** The unheld neighbour the queued attack would launch from. */
  readonly attackerOriginId: string;
  /** That neighbour's axial coordinate (looked up by id, never invented). */
  readonly attackerOrigin: { readonly q: number; readonly r: number };
  /** That neighbour's rendered coordinate text (`(q, r)`). */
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
  readonly outcome: string;
}

/** The model with the incoming-arrow list this test-first item pins. */
type IncomingAwareHexMapModel = HexMapModel & {
  readonly incomingArrows?: readonly IncomingArrowShape[];
};

/** Builds the map and exposes the not-yet-shipped `incomingArrows` field. */
function incomingModel(payload: HangarWarPayload): IncomingAwareHexMapModel {
  return buildHexMapModel(payload) as IncomingAwareHexMapModel;
}

/**
 * Two arrow kinds on the ring: resolved (red) arrows from the tick record and
 * incoming (green) arrows from the queued attacks
 * (AH-0MXCJETEV004865X, parent AH-0MXCHSUB60010V8J).
 *
 * **TEST-FIRST.** `HexMapModel` gains `incomingArrows`, one descriptor per
 * displayed, held hex whose queued attack has a non-null origin and a
 * jitter-free resolution. Every number is a copy of an already-published value
 * (`HexPendingAttackIntel` / `previewDefence`); nothing is re-derived and the
 * derivation is pure and total.
 *
 * Authored under `it.fails` (the repo's red-before/green-after convention);
 * the model child (AH-0MXCJEWHV0033KFD) flips them back to `it`.
 *
 * ## Pinned contract
 *
 * - `HexMapIncomingArrow` = `{ key: 'incoming:<hexId>', hexId,
 *   attackerOriginId, attackerOrigin: { q, r }, force, originAggression,
 *   attackStrength, defenderRating, margin, outcome }`.
 * - `HexMapModel.incomingArrows: readonly HexMapIncomingArrow[]` — one entry
 *   per published green ring descriptor, in the hex order.
 * - Empty for no/absent `pendingAttacks`, a null origin, a hidden attacked hex
 *   and an unknown attacked hex id — never a throw.
 */
describe('hex map model — incoming attack arrows (AH-0MXCJETEV004865X)', () => {
  it(
    'publishes one descriptor per queued attack, copied from the pending intel',
    () => {
      const { payload, targetId, originId, originAggression } =
        originScenario();
      const model = incomingModel(payload);
      const target = model.hexes.find((hex) => hex.id === targetId)!;
      const pending = target.pendingAttack!;
      const origin = payload.ring.hexes.find((hex) => hex.id === originId)!;

      expect(model.incomingArrows).toHaveLength(1);
      expect(model.incomingArrows![0]).toEqual({
        key: `incoming:${targetId}`,
        hexId: targetId,
        attackerOriginId: originId,
        attackerOrigin: { q: origin.q, r: origin.r },
        attackerOriginLabel: `(${origin.q}, ${origin.r})`,
        // Copied verbatim from the publishers — never re-derived.
        force: pending.force,
        originAggression,
        attackStrength: pending.resolution!.attackStrength,
        defenderRating: pending.resolution!.defenderRating,
        margin: pending.resolution!.margin,
        outcome: pending.resolution!.outcome,
      });
    },
  );

  it('is empty when no attack is queued', () => {
    const payload = clone(ringPayload(1));
    payload.pendingAttacks = [];
    expect(incomingModel(payload).incomingArrows).toEqual([]);
  });

  it('is total: an absent pendingAttacks publishes an empty list', () => {
    const payload = clone(ringPayload(1));
    delete (payload as { pendingAttacks?: PendingAttack[] }).pendingAttacks;
    expect(incomingModel(payload).incomingArrows).toEqual([]);
  });

  it(
    'publishes no arrow when the queued attack has no unheld origin',
    () => {
      const payload = secured(ringPayload(1));
      payload.pendingAttacks = [{ hexId: 'hex-r1-1', force: 9 }];
      const model = incomingModel(payload);
      const target = model.hexes.find((hex) => hex.id === 'hex-r1-1')!;

      // The intel still names the (absent) trade...
      expect(target.pendingAttack?.originId).toBeNull();
      // ... but there is no ring geometry to draw a green arrow across.
      expect(model.incomingArrows).toEqual([]);
    },
  );

  it('publishes no arrow for a hidden (undisplayed) attacked hex', () => {
    const payload = clone(ringPayload(2));
    const hidden = payload.ring.hexes.find(
      (hex) => !isHexDisplayed(hex, []),
    )!;
    hidden.held = true;
    hidden.bossDefeated = true;
    hidden.defender = {
      hullId: DEFAULT_HULL_ID,
      defenceRating: 2,
      bankedMinerals: 0,
    };
    payload.pendingAttacks = [{ hexId: hidden.id, force: 9 }];

    const model = incomingModel(payload);
    const target = model.hexes.find((hex) => hex.id === hidden.id)!;

    // The intel is complete (a held defender and a natural origin exist)...
    expect(target.displayed).toBe(false);
    expect(target.pendingAttack?.originId).not.toBeNull();
    expect(target.pendingAttack?.resolution).not.toBeNull();
    // ... but a hex the map never draws cannot carry an arrow.
    expect(model.incomingArrows).toEqual([]);
  });

  it(
    'publishes no arrow for an attacked hex the map does not render',
    () => {
      const payload = clone(ringPayload(1));
      payload.pendingAttacks = [{ hexId: 'hex-not-on-the-map', force: 9 }];
      // Total: an unknown id contributes nothing and never throws.
      expect(incomingModel(payload).incomingArrows).toEqual([]);
    },
  );

  it(
    'derives the list purely: no seeded draw and no payload mutation',
    () => {
      const { payload, targetId } = originScenario();
      const snapshot = clone(payload);
      const first = incomingModel(payload);
      const second = incomingModel(payload);

      expect(payload).toEqual(snapshot);
      expect(second.incomingArrows).toEqual(first.incomingArrows);
      expect(first.incomingArrows!.map((arrow) => arrow.hexId)).toEqual([
        targetId,
      ]);
    },
  );

  it('publishes the green arrows raised by a telegraphed frontier tick (AH-0MXCHSUB60010V8J)', () => {
    // One held hex: a passing frontier draw now TELEGRAPHS its attack instead
    // of resolving it, so the payload the map renders carries a queued attack —
    // and the model must publish that green incoming arrow (the producer's
    // "no green arrows" rejection fix).
    const heldId = 'hex-r1-1';
    const payload = clone(ringPayload(1));
    const held = payload.ring.hexes.find((hex) => hex.id === heldId)!;
    held.held = true;
    held.bossDefeated = true;
    held.aggression = 0;
    held.defender = {
      hullId: DEFAULT_HULL_ID,
      defenceRating: 0,
      bankedMinerals: 0,
    };

    const tuning: FrontierTuning = {
      ...DEFAULT_FRONTIER_TUNING,
      attackChancePercent: 100,
      jitterPercent: 0,
    };
    const tick = runFrontierTick(payload, { tuning });
    // Nothing resolved this tick: the attack is queued for the next one.
    expect(tick.record.attacks).toEqual([]);
    expect(tick.payload.pendingAttacks).toHaveLength(1);
    expect(tick.payload.pendingAttacks[0].hexId).toBe(heldId);

    const model = incomingModel(tick.payload);
    expect(model.arrows).toEqual([]);
    expect(model.incomingArrows).toHaveLength(1);
    const arrow = model.incomingArrows![0];
    expect(arrow.hexId).toBe(heldId);
    const origin = tick.payload.ring.hexes.find(
      (hex) => hex.id === arrow.attackerOriginId,
    )!;
    expect(origin.held).toBe(false);
    expect(areNeighbours(held, origin)).toBe(true);

    // The next tick resolves it (the red PAST arrow) unless the player defuses.
    const resolved = runFrontierTick(tick.payload, {
      clock: tick.clock,
      tuning: { ...tuning, attackChancePercent: 0 },
    });
    expect(resolved.record.attacks).toHaveLength(1);
    const resolvedModel = buildHexMapModel(resolved.payload, {
      record: resolved.record,
    });
    expect(resolvedModel.arrows).toHaveLength(1);
    expect(resolvedModel.arrows![0].hexId).toBe(heldId);
  });
});

/** The resolved arrow with the aggression delta this test-first item pins. */
type DeltaAwareAttackArrow = HexMapAttackArrow & {
  readonly aggressionDelta?: {
    readonly from: number;
    readonly to: number;
    readonly delta: number;
  } | null;
};

/**
 * The resolved (red) arrow's aggression delta
 * (AH-0MXCJETEV004865X, parent AH-0MXCHSUB60010V8J).
 *
 * **TEST-FIRST.** The red tooltip shows how far the attacked hex's aggression
 * moved this tick. `HexMapAttackArrow` gains
 * `aggressionDelta: { from, to, delta } | null`, copied from the record's own
 * `deltas` by attacked hex id — never recomputed from the payload — leaving
 * the arrow's order and coordinates untouched.
 *
 * Authored under `it.fails`; the model child (AH-0MXCJEWHV0033KFD) flips it.
 */
describe('hex map model — resolved arrow aggression delta (AH-0MXCJETEV004865X)', () => {
  it('carries the record delta for the attacked hex', () => {
    const delta = { hexId: 'hex-held', from: 5, to: 2, delta: -3 };
    const record = recordWith([recordAttack()], { deltas: [delta] });
    const model = buildAttackModel(attackPayload(), record);
    const arrow = (model.arrows as readonly DeltaAwareAttackArrow[])[0];

    expect(arrow.aggressionDelta).toEqual({ from: 5, to: 2, delta: -3 });
  });

  it(
    'publishes null when the record has no delta for the attacked hex',
    () => {
      const other = { hexId: 'hex-elsewhere', from: 5, to: 2, delta: -3 };
      const record = recordWith([recordAttack()], { deltas: [other] });
      const model = buildAttackModel(attackPayload(), record);
      const arrow = (model.arrows as readonly DeltaAwareAttackArrow[])[0];

      expect(arrow.aggressionDelta).toBeNull();
    },
  );

  it('publishes null when the record carries no deltas at all', () => {
    const record = recordWith([recordAttack()], { deltas: [] });
    const model = buildAttackModel(attackPayload(), record);
    const arrow = (model.arrows as readonly DeltaAwareAttackArrow[])[0];

    expect(arrow.aggressionDelta).toBeNull();
  });
});

/**
 * The `PENDING ATTACK` text block's removal
 * (AH-0MXCJETEV004865X, parent AH-0MXCHSUB60010V8J).
 *
 * **TEST-FIRST.** `hexLabel` stops emitting `PENDING ATTACK:` and the
 * `STRIKE FIRST AT …` trade line, and the `HEX_PENDING_ATTACK_PANEL_TITLE`
 * constant is deleted. The removed block's information now rides the green
 * arrow and its tooltip.
 *
 * Authored under `it.fails`; the model child (AH-0MXCJEWHV0033KFD) flips it.
 */
describe('hex map model — the PENDING ATTACK text block is gone (AH-0MXCJETEV004865X)', () => {
  it(
    'deletes the panel-title constant and its trade string from the module',
    () => {
      const source = readFileSync(
        new URL('./hexIntel.ts', import.meta.url),
        'utf8',
      );

      expect(source).not.toContain('HEX_PENDING_ATTACK_PANEL_TITLE');
      expect(source).not.toContain('STRIKE FIRST AT');
    },
  );
});

describe('hex map model — per-attack details keyed by hex id', () => {
  it(
    'keys the same attack under the attacked hex id and the attacker-origin id',
    () => {
      const payload = attackPayload();
      const record = recordWith([recordAttack()]);
      const model = buildAttackModel(payload, record);
      const reportRow = buildDefenceReport(payload, record).rows[0];
      const details = model.attackDetails;

      expect(details).toBeDefined();
      // The attacked endpoint carries the report model's own row…
      expect(details!.get('hex-held')).toEqual(reportRow);
      // …and the attacker-origin endpoint resolves the same attack's details.
      expect(details!.get('hex-frontier')).toEqual(reportRow);
      // A hex involved in no attack has no details.
      expect(details!.has('hex-not-attacked')).toBe(false);
    },
  );

  it('copies every resolved number verbatim (no re-derivation)', () => {
    const payload = attackPayload();
    const record = recordWith([recordAttack()]);
    const model = buildAttackModel(payload, record);
    const source = record.attacks[0];
    const reportRow = buildDefenceReport(payload, record).rows[0];
    const detail = model.attackDetails!.get('hex-held')!;

    expect(detail).toMatchObject({
      hexId: source.hexId,
      attackerOriginId: source.attackerOriginId,
      outcome: source.outcome,
      attackingForce: source.attackingForce,
      aggression: source.aggression,
      aggressionMultiplierPercent: source.aggressionMultiplierPercent,
      jitterPercent: source.jitterPercent,
      defenderRating: source.defenderRating,
      attackStrength: source.attackStrength,
      margin: source.margin,
      source: source.source,
    });
    // The retake plan and the rendered label are the report model's, so the
    // map can never publish a second, drifting set of numbers.
    expect(detail.retake).toEqual(reportRow.retake);
    expect(detail.label).toBe(reportRow.label);
    expect(detail.label).toContain(
      `atk ${source.attackingForce} × AGG ${source.aggression}`,
    );
    expect(detail.label).toContain(
      `= ${source.attackStrength} vs bot ${source.defenderRating}`,
    );
    expect(detail.label).toContain('margin -4');
    expect(detail.label).toContain('retake: strike (0, 1)');
  });

  it('never re-resolves the attack from the payload\'s stored numbers', () => {
    // A record whose numbers deliberately disagree with the payload (the
    // payload's hex has aggression 3 and no defender): the details must show
    // the record's numbers, not a fresh preview.
    const payload = attackPayload();
    const record = recordWith([
      recordAttack({
        attackingForce: 11,
        aggression: 9,
        aggressionMultiplierPercent: 210,
        defenderRating: 40,
        attackStrength: 31,
        margin: 9,
        outcome: 'held',
      }),
    ]);
    const detail = buildAttackModel(payload, record).attackDetails!.get(
      'hex-held',
    )!;

    expect(detail.attackingForce).toBe(11);
    expect(detail.aggression).toBe(9);
    expect(detail.aggressionMultiplierPercent).toBe(210);
    expect(detail.defenderRating).toBe(40);
    expect(detail.attackStrength).toBe(31);
    expect(detail.margin).toBe(9);
    expect(detail.outcome).toBe('held');
    expect(detail.label).toContain('atk 11 × AGG 9 (210%');
    expect(detail.label).toContain('= 31 vs bot 40');
  });
});

describe('hex map model — the banked held-hex income line (AH-0MWL8CDGN005878A)', () => {
  it('publishes the income announcement from the record\'s own hexIncome', () => {
    const model = buildAttackModel(
      attackPayload(),
      recordWith([recordAttack()], { hexIncome: 180 }),
    );

    expect(model.hexIncomeLine).toBe('HEX INCOME BANKED: +180 MINERALS');
  });

  it('carries no income line when the tick banked nothing', () => {
    const model = buildAttackModel(
      attackPayload(),
      recordWith([recordAttack()], { hexIncome: 0 }),
    );

    expect(model.hexIncomeLine).toBeNull();
  });

  it('is absent on a map entered without a tick record', () => {
    const model = buildAttackModel(attackPayload());

    expect(model.hexIncomeLine).toBeNull();
  });
});

describe('hex map model — the weakened hex line (AH-0MX2J3W6Z001X5NG)', () => {
  it("copies the report's weakened line onto the map model verbatim", () => {
    const model = buildAttackModel(
      attackPayload(),
      recordWith([recordAttack()], {
        weakenedHex: {
          hexId: 'hex-frontier',
          attackTimeAggression: 3,
          aggression: 2,
        },
      }),
    );

    expect(model.weakenedLine).toBe('HEX WEAKENED: (0, 1) AGG 3 → 2');
  });

  it('carries no line when the record weakened nothing', () => {
    const model = buildAttackModel(
      attackPayload(),
      recordWith([recordAttack()]),
    );

    expect(model.weakenedLine).toBeNull();
  });

  it('is absent on a map entered without a tick record', () => {
    const model = buildAttackModel(attackPayload());

    expect(model.weakenedLine).toBeNull();
  });
});

describe('hex map model — the reinforced hex line (AH-0MXCHFD8W008IS7A)', () => {
  it("copies the report's reinforced line onto the map model verbatim", () => {
    const model = buildAttackModel(
      attackPayload(),
      recordWith([recordAttack()], {
        reinforcedHex: { hexId: 'hex-frontier', from: 4, to: 5 },
      }),
    );

    expect(model.reinforcedLine).toBe(
      'HEX REINFORCED: (0, 1) AGG 4 → 5',
    );
  });

  it('carries no line when no transfer fired', () => {
    const model = buildAttackModel(
      attackPayload(),
      recordWith([recordAttack()]),
    );

    expect(model.reinforcedLine).toBeNull();
  });

  it('is absent on a map entered without a tick record', () => {
    const model = buildAttackModel(attackPayload());

    expect(model.reinforcedLine).toBeNull();
  });
});

describe('hex map model — the defusal announcement (AH-0MWR34Q6R002JZPP)', () => {
  it("copies the report's defusal line onto the map model verbatim", () => {
    const model = buildAttackModel(
      attackPayload(),
      recordWith([], {
        defusals: [
          { hexId: 'hex-held', originId: 'hex-frontier', force: 4 },
        ],
      }),
    );

    expect(model.defusalLine).toBe(
      'DEFUSED: struck first at (0, 1) — the attack on (1, 0) never launched',
    );
  });

  it('carries no line when nothing was defused', () => {
    const model = buildAttackModel(
      attackPayload(),
      recordWith([recordAttack()]),
    );

    expect(model.defusalLine).toBeNull();
  });

  it('is absent on a map entered without a tick record', () => {
    const model = buildAttackModel(attackPayload());

    expect(model.defusalLine).toBeNull();
  });
});

describe('hex map model — the hangar assault surface (AH-0MWEZZA4E0081NJ5)', () => {
  /** Jitter disabled, so the assault arithmetic is exact. */
  const NO_JITTER: FrontierTuning = {
    ...DEFAULT_FRONTIER_TUNING,
    jitterPercent: 0,
  };

  /** A jitter-free assault resolution from stored numbers only. */
  function assault(
    defenderSum: number,
    attackerBase: number,
  ): HangarAssaultResolution {
    return resolveHangarAssault(
      { defenderSum, attackerBase, aggression: 0, seed: 1 },
      NO_JITTER,
    );
  }

  it('carries no assault on an ordinary landing', () => {
    const model = buildHexMapModel(ringPayload(1));

    expect(model.assault).toBeNull();
    expect(model.assaultLine).toBeNull();
    expect(model.ringWon).toBe(false);
    expect(model.campaignReset).toBe(false);
  });

  it('copies every assault figure verbatim from the resolver record', () => {
    const resolution = assault(12, 5);
    const model = buildHexMapModel(ringPayload(1), { assault: resolution });

    expect(model.assault).not.toBeNull();
    expect(model.assault!.outcome).toBe(resolution.outcome);
    expect(model.assault!.defenderSum).toBe(resolution.defenderSum);
    expect(model.assault!.attackerBase).toBe(resolution.attackerBase);
    expect(model.assault!.aggression).toBe(resolution.aggression);
    expect(model.assault!.aggressionMultiplierPercent).toBe(
      resolution.aggressionMultiplierPercent,
    );
    expect(model.assault!.jitterPercent).toBe(resolution.jitterPercent);
    expect(model.assault!.attackStrength).toBe(resolution.attackStrength);
    expect(model.assault!.margin).toBe(resolution.margin);
    // The rendered line is the report model's own section label.
    expect(model.assaultLine).toBe(model.assault!.label);
    expect(model.assaultLine).not.toBe('');
  });

  it('announces the ring won on a repel', () => {
    const model = buildHexMapModel(ringPayload(1), { assault: assault(12, 5) });

    expect(model.ringWon).toBe(true);
    expect(model.campaignReset).toBe(false);
    expect(model.assault!.ringWon).toBe(true);
    expect(model.assaultLine).toContain(ASSAULT_REPELLED_HEADLINE);
    expect(model.assaultLine).toContain(ASSAULT_REPELLED_CONSEQUENCE);
    expect(model.assaultLine).toContain('defender sum 12');
    expect(model.assaultLine).toContain('massed 5');
    expect(model.assaultLine).not.toContain('HANGAR FALLS');
    expect(model.assaultLine).not.toContain('FULL CAMPAIGN RESET');
  });

  it('announces the hangar-falls full campaign reset on a fall', () => {
    const model = buildHexMapModel(ringPayload(1), { assault: assault(3, 5) });

    expect(model.ringWon).toBe(false);
    expect(model.campaignReset).toBe(true);
    expect(model.assault!.campaignReset).toBe(true);
    expect(model.assaultLine).toContain(ASSAULT_HANGAR_FALLS_HEADLINE);
    expect(model.assaultLine).toContain(ASSAULT_HANGAR_FALLS_CONSEQUENCE);
    expect(model.assaultLine).toContain('FULL CAMPAIGN RESET');
    expect(model.assaultLine).not.toContain('RING WON');
  });

  it('renders the assault beside a quiet tick and a noisy tick alike', () => {
    const quiet = buildHexMapModel(ringPayload(1), {
      assault: assault(12, 5),
    });
    expect(quiet.arrows).toEqual([]);
    expect(quiet.attackDetails.size).toBe(0);
    expect(quiet.assaultLine).not.toBeNull();

    const noisy = buildHexMapModel(attackPayload(), {
      record: recordWith([recordAttack()]),
      assault: assault(12, 5),
    });
    expect(noisy.arrows).toHaveLength(1);
    expect(noisy.attackDetails.size).toBeGreaterThan(0);
    expect(noisy.assaultLine).not.toBeNull();
  });

  it('never mutates the resolution and is deterministic', () => {
    const resolution = assault(12, 5);
    const before = { ...resolution };

    const first = buildHexMapModel(ringPayload(1), { assault: resolution });
    const second = buildHexMapModel(ringPayload(1), { assault: resolution });

    expect(resolution).toEqual(before);
    expect(first.assault).toEqual(second.assault);
    expect(first.assaultLine).toBe(second.assaultLine);
  });

  it('never stalls the attract traversal on an assault landing', () => {
    // The announcement adds no action: the map still offers exactly the same
    // next step (the attract hex, or the hangar once the ring is secured).
    const model = buildHexMapModel(ringPayload(1), { assault: assault(3, 5) });

    expect(model.attractHexId).not.toBeNull();
    expect(model.defaultFocusKey).toBe(`hex:${model.attractHexId}`);
    expect(model.focusOrder).toContain(HEX_MAP_HANGAR_ROW_KEY);
  });
});

describe('hex map model — the pure attack model stays Phaser-free', () => {
  it('imports no Phaser in the pure hangar-war model modules', () => {
    for (const file of ['hexIntel.ts', 'defenceReport.ts']) {
      const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
      expect(source, `${file} must not import Phaser`).not.toMatch(
        /from\s+['"]phaser['"]/,
      );
    }
  });
});

/**
 * The published special-mission intel (`AH-0MWF0CWB7002MG2F`, post-MVP Hangar
 * War AH-0MVWZYIWX0008C55 AC4).
 *
 * A special mission is only a choice if the player sees its reward *before*
 * committing a life, so the map publishes the hull, its extra hit points and
 * the authored framing in the detail panel while the tile stays a legible
 * short label. The ring rotates its offer between sorties, so the model also
 * marks which special hex is offered **now** — through the shared
 * `specialMission` seam, so the map can never advertise a reward the capture
 * would not pay.
 */
describe('hex map model — special-mission intel (AH-0MWF0CWB7002MG2F)', () => {
  /** The authored special mission (ring 2's `the-void-marshall`). */
  const SPECIAL_HEX_ID = 'hex-r2-3';

  it('publishes the reward and framing for the special-mission hex', () => {
    const model = buildHexMapModel(ringPayload(2), { definitions: GENERATED_RING_DEFINITIONS });
    const intel = model.hexes.find((hex) => hex.id === SPECIAL_HEX_ID);

    expect(intel).toBeDefined();
    expect(intel?.isSpecialMission).toBe(true);
    expect(intel?.specialMission).not.toBeNull();
    expect(intel?.specialMission?.hullId).toBe('hull-3');
    expect(intel?.specialMission?.hullName).toBe('Juggernaut Hull');
    expect(intel?.specialMission?.bonusStartingLives).toBeGreaterThan(0);
    expect(intel?.specialMission?.description.length).toBeGreaterThan(0);
    // The reward the map advertises is the reward the capture pays (one
    // derivation, pinned by the capture-cycle suite).
    expect(intel?.specialMission?.hullId).toBe(intel?.grants);
  });

  it('keeps the tile label short and puts the reward in the detail panel', () => {
    const model = buildHexMapModel(ringPayload(2), { definitions: GENERATED_RING_DEFINITIONS });
    const intel = model.hexes.find((hex) => hex.id === SPECIAL_HEX_ID)!;

    // Legible short label: aggression, coordinates below it, ownership, the
    // tag — each on its own line.
    expect(intel.tileLabel).toContain('AGG');
    expect(intel.tileLabel).toContain(SPECIAL_MISSION_TILE_TAG);
    const lines = intel.tileLabel.split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines[0]).toMatch(/^AGG \d+ [●○]$/);
    expect(lines[1]).toMatch(/^\(-?\d+,-?\d+\)$/);
    // No wall of text on the tile itself.
    expect(intel.tileLabel).not.toContain('Juggernaut');

    // The full offer lives in the detail panel.
    expect(intel.label).toContain(SPECIAL_MISSION_PANEL_HEADING);
    expect(intel.label).toContain('Juggernaut Hull');
    expect(intel.label).toContain('OFFERED THIS SORTIE');
    expect(intel.label).toContain('+2 LIVES');
  });

  it('publishes no special-mission intel for an ordinary hex', () => {
    const model = buildHexMapModel(ringPayload(2), { definitions: GENERATED_RING_DEFINITIONS });
    const ordinary = model.hexes.find((hex) => hex.id === 'hex-r2-1');

    expect(ordinary?.isSpecialMission).toBe(false);
    expect(ordinary?.specialMission).toBeNull();
    expect(ordinary?.tileLabel).not.toContain(SPECIAL_MISSION_TILE_TAG);
  });

  it('publishes exactly one offered mission, resolved from the rotation', () => {
    const payload = ringPayload(2);
    const model = buildHexMapModel(payload, {
      definitions: GENERATED_RING_DEFINITIONS,
    });

    expect(model.specialOffer).not.toBeNull();
    expect(model.specialOffer?.hexId).toBe(SPECIAL_HEX_ID);
    expect(model.specialOffer?.sortie).toBe(0);
    const offered = model.hexes.filter((hex) => hex.specialMission?.offeredNow);
    expect(offered.map((hex) => hex.id)).toEqual([SPECIAL_HEX_ID]);
  });

  it('moves the offered marker with the between-sortie sortie counter', () => {
    // Two authored special missions make the rotation observable; the shipped
    // rings author one, so the harness ring is the only way to see the marker
    // move between sorties.
    const definitions = GENERATED_RING_DEFINITIONS.filter(
      (definition) => definition.ringIndex === 1,
    ).map((definition, index) => ({
      ...definition,
      isSpecialMission: index < 2,
      grants: index === 0 ? 'hull-2' : index === 1 ? 'hull-3' : definition.grants,
    }));
    const payload: HangarWarPayload = {
      ...createDefaultPayload(21),
      ring: createRingState(1, definitions),
    };

    const seen = new Set<string | null>();
    for (let sortie = 0; sortie < 6; sortie += 1) {
      const model = buildHexMapModel(
        { ...payload, frontierTick: sortie },
        { definitions },
      );
      const offered = model.hexes.filter((hex) => hex.specialMission?.offeredNow);
      expect(offered).toHaveLength(1);
      expect(model.specialOffer?.hexId).toBe(offered[0].id);
      seen.add(model.specialOffer?.hexId ?? null);
    }

    expect(seen.size).toBeGreaterThan(1);
  });

  it('keeps publishing a captured mission’s reward but offers nothing', () => {
    const captured = withHex(ringPayload(2), SPECIAL_HEX_ID, {
      held: true,
      bossDefeated: true,
      grantedWeapon: 'hull-3',
      defender: {
        hullId: DEFAULT_HULL_ID,
        defenceRating: 9,
        bankedMinerals: 0,
      },
    });
    const model = buildHexMapModel(captured, {
      definitions: GENERATED_RING_DEFINITIONS,
    });
    const intel = model.hexes.find((hex) => hex.id === SPECIAL_HEX_ID)!;

    // Nothing left to offer on the ring ...
    expect(model.specialOffer).toBeNull();
    expect(model.hexes.some((hex) => hex.specialMission?.offeredNow)).toBe(false);
    // ... but the hex still reads as the special mission it was.
    expect(intel.specialMission?.hullId).toBe('hull-3');
    expect(intel.specialMission?.offeredNow).toBe(false);
    expect(intel.label).toContain('NOT OFFERED NOW');
  });

  it('offers nothing on a ring whose authored data has no special mission', () => {
    const definitions = GENERATED_RING_DEFINITIONS.filter(
      (definition) => definition.ringIndex === 1,
    ).map((definition) => ({ ...definition, isSpecialMission: false }));
    const payload: HangarWarPayload = {
      ...createDefaultPayload(7),
      ring: createRingState(1, definitions),
    };
    const model = buildHexMapModel(payload, { definitions });

    expect(model.specialOffer).toBeNull();
    expect(model.hexes.every((hex) => hex.specialMission === null)).toBe(true);
  });

  it('publishes ring 1\'s own special mission known-ahead (AH-0MWJ51KUS005WQK6)', () => {
    // The ring-1 phase now publishes its own offer: same tile tag, same reward
    // block, same `offeredNow` mechanics as ring 2's, from the shipped rotation.
    const model = buildHexMapModel(ringPayload(1), {
      definitions: GENERATED_RING_DEFINITIONS,
    });
    const intel = model.hexes.find((hex) => hex.id === 'hex-r1-5')!;

    expect(intel.isSpecialMission).toBe(true);
    expect(intel.tileLabel).toContain(SPECIAL_MISSION_TILE_TAG);
    expect(intel.specialMission?.hullId).toBe('hull-4');
    expect(intel.specialMission?.hullName).toBe('Vanguard Hull');
    expect(intel.specialMission?.startingLives).toBe(4);
    expect(intel.specialMission?.baseDefence).toBe(3);
    expect(intel.specialMission?.bonusStartingLives).toBe(1);
    expect(intel.specialMission?.offeredNow).toBe(true);
    expect(intel.label).toContain(SPECIAL_MISSION_PANEL_HEADING);
    expect(intel.label).toContain('Vanguard Hull');
    expect(intel.label).toContain('+1 LIVES');
    expect(intel.label).toContain('DEF 3');
    expect(intel.label).toContain('OFFERED THIS SORTIE');
    // Ring 2's special is not offered during the ring-1 phase.
    expect(model.specialOffer?.hexId).toBe('hex-r1-5');
    expect(
      model.hexes
        .filter((hex) => hex.specialMission?.offeredNow)
        .map((hex) => hex.id),
    ).toEqual(['hex-r1-5']);
  });
});

/**
 * Shared section headings (AH-0MWL4QCVD007WOAM).
 *
 * The sectioned map is headed by these constants — one per rendered section —
 * so the game, the parity gym and the renderer's published section registry
 * can never disagree about what a region is called. Colour is never the
 * distinction, so the headings must stay distinct, uppercase labels.
 */
describe('map section headings', () => {
  it('publishes one distinct, uppercase heading per section', () => {
    expect(WAR_STATUS_HEADING).toBe('WAR STATUS');
    expect(LAST_SORTIE_HEADING).toBe('LAST SORTIE');
    expect(HIGHLIGHT_HEX_HEADING).toBe('HIGHLIGHT HEX');
    expect(CONTROLS_HEADING).toBe('CONTROLS');

    const headings = [
      WAR_STATUS_HEADING,
      LAST_SORTIE_HEADING,
      HIGHLIGHT_HEX_HEADING,
      CONTROLS_HEADING,
      HEX_MAP_TITLE,
    ];
    expect(new Set(headings).size).toBe(headings.length);
    for (const heading of headings) {
      expect(heading).toBe(heading.toUpperCase());
      expect(heading.length).toBeGreaterThan(0);
    }
  });

  it('heads the map section with the map model’s own title', () => {
    const payload = createDefaultPayload(11);
    payload.ring = createRingState(1, GENERATED_RING_DEFINITIONS);
    const model = buildHexMapModel(payload, {});

    expect(model.title).toBe(HEX_MAP_TITLE);
  });
});

/**
 * The pending attack's origin and the strike-or-hold trade
 * (AH-0MWR34J8G0023VTS, parent AH-0MWL7P5T50030229).
 *
 * **TEST-FIRST.** The map must publish a queued attack's **origin before the
 * player commits**: `HexPendingAttackIntel` gains `originId` and
 * `originAggression`, derived by the shipped `attackingNeighbour(target,
 * payload.ring.hexes)` on the **stored pre-redistribution** payload with **no**
 * origin exclusion (parent Q3 = A), and the `PENDING ATTACK` panel states the
 * trade so "strike first" versus "reinforce and hold" is a real choice.
 *
 * The assertions were authored under Vitest's `it.fails` (the repo's
 * red-before/green-after convention, e.g. the arrow suite above); the intel
 * child (AH-0MWR34OO7008ES8N) landed the fields and flipped them back to `it`,
 * so a leftover `it.fails` would now fail loudly.
 *
 * ## Pinned contract (matched exactly)
 *
 * - `HexPendingAttackIntel.originId: string | null` and
 *   `originAggression: number | null` — the natural unheld neighbour from the
 *   stored ring and its stored aggression; both `null` when the target has no
 *   unheld neighbour. Nothing is persisted (the origin is derived).
 * - The shipped `PENDING ATTACK: <strength> vs <rating> · <HOLDS|FALLS>` line
 *   stays, and one trade line follows it:
 *   `STRIKE FIRST AT <originId> (AGG <originAggression>) — OR HOLD <targetId> · FORCE <force> · MARGIN <margin>`
 *   where every number is the already-published `previewDefence` figure (no
 *   scene-local arithmetic, no second copy of the resolver's formula).
 * - The derivation is pure: it consumes no seeded draw, never mutates the
 *   payload and is deterministic for a fixed payload.
 */

/** The origin fields this test-first item pins on the shipped intel. */
type PendingAttackIntelWithOrigin = HexPendingAttackIntel & {
  readonly originId?: string | null;
  readonly originAggression?: number | null;
};

describe('hex map model — the pending attack origin and trade (AH-0MWR34J8G0023VTS)', () => {
  /** The published pending-attack intel for `targetId`. */
  function pendingOf(
    payload: HangarWarPayload,
    targetId: string,
  ): PendingAttackIntelWithOrigin | null {
    const intel = buildHexMapModel(payload).hexes.find(
      (hex) => hex.id === targetId,
    )!;
    return intel.pendingAttack as PendingAttackIntelWithOrigin | null;
  }

  it('publishes the stored natural origin id and its aggression', () => {
    const { payload, targetId, originId, originAggression } = originScenario();
    const target = payload.ring.hexes.find((hex) => hex.id === targetId)!;

    // The expectation is the shipped helper's answer on the stored payload:
    // no exclusion, pre-redistribution (parent Q3 = A).
    const natural = attackingNeighbour(target, payload.ring.hexes);
    expect(natural?.id).toBe(originId);

    const pending = pendingOf(payload, targetId);
    expect(pending?.originId).toBe(natural!.id);
    expect(pending?.originAggression).toBe(originAggression);
    // ... and it is the neighbour's stored aggression, not the target's.
    expect(pending?.originAggression).not.toBe(target.aggression);
  });

  it('publishes a null origin when the target has no unheld neighbour', () => {
    const payload = secured(ringPayload(1));
    payload.pendingAttacks = [{ hexId: 'hex-r1-1', force: 9 }];
    const target = payload.ring.hexes.find((hex) => hex.id === 'hex-r1-1')!;

    // A fully held ring has no unheld neighbour to launch from.
    expect(attackingNeighbour(target, payload.ring.hexes)).toBeNull();

    const pending = pendingOf(payload, 'hex-r1-1');
    expect(pending).not.toBeNull();
    expect(pending?.originId).toBeNull();
    expect(pending?.originAggression).toBeNull();
  });

  it('publishes the intel the green arrow reads, with the text block gone', () => {
    const { payload, targetId, originId, originAggression } = originScenario();
    const intel = buildHexMapModel(payload).hexes.find(
      (hex) => hex.id === targetId,
    )!;
    const pending = intel.pendingAttack as PendingAttackIntelWithOrigin | null;

    // The detail panel no longer prints the queued attack as a paragraph...
    expect(intel.label).not.toContain('PENDING ATTACK:');
    expect(intel.label).not.toContain('STRIKE FIRST AT');
    // ... but every number stays published: they drive the green arrow and its
    // tooltip (force, resolution, origin id and origin aggression).
    expect(pending?.force).toBe(9);
    expect(pending?.originId).toBe(originId);
    expect(pending?.originAggression).toBe(originAggression);
    expect(pending?.resolution).not.toBeNull();
  });

  it('derives the origin without consuming a seeded draw and stays deterministic', () => {
    const { payload, targetId, originId } = originScenario();
    const snapshot = clone(payload);
    const stream = createHangarWarRng(99);
    const firstDraw = stream.nextInt(1_000_000);

    const firstModel = buildHexMapModel(payload);
    const secondDraw = stream.nextInt(1_000_000);

    // The derivation consumed nothing from the seeded stream.
    const control = createHangarWarRng(99);
    expect(control.nextInt(1_000_000)).toBe(firstDraw);
    expect(control.nextInt(1_000_000)).toBe(secondDraw);
    // ... never mutated the stored payload ...
    expect(payload).toEqual(snapshot);
    // ... and a second build is deep-equal (pure and deterministic).
    expect(buildHexMapModel(payload)).toEqual(firstModel);

    const intel = firstModel.hexes.find((hex) => hex.id === targetId)!;
    expect(
      (intel.pendingAttack as PendingAttackIntelWithOrigin | null)?.originId,
    ).toBe(originId);
  });
});

describe('hex map model — authored matchup intel names only ring-available weapons (AH-0MXC4LAS70023RD3)', () => {
  it('publishes only weapons the player can field at the hex ring, for every authored hex', () => {
    for (const definition of GENERATED_RING_DEFINITIONS) {
      const state: HexState = {
        id: definition.id,
        q: definition.q,
        r: definition.r,
        held: false,
        aggression: definition.baseAggression,
        defender: null,
        bossDefeated: false,
        grantedWeapon: null,
      };
      const intel = buildHexIntel(state, definition);
      const available = availableWeaponIdsAtRing(definition.ringIndex);
      const published = [
        ...intel.strengths,
        ...intel.weaknesses,
        ...intel.matchups.map((row) => row.weaponId),
      ];
      expect(published.length).toBeGreaterThan(0);
      for (const weapon of published) {
        const id = normaliseMatchupWeaponId(weapon);
        expect(id, `${definition.id} publishes a resolvable weapon`).not.toBeNull();
        expect(
          available.has(id as string),
          `${definition.id} publishes ${weapon} (${String(id)}), not available at ring ${String(definition.ringIndex)}`,
        ).toBe(true);
      }
    }
  });
});


describe('seed-aware ring definitions source (AH-0MWLE74ZV002QDS5)', () => {
  const SEEDS = [1, 7, 42, 1234] as const;
  const RINGS = [1, 2, 3] as const;

  it('intel defaults agree with the generated ring for several seeds and rings, including ring 3', () => {
    for (const seed of SEEDS) {
      for (const ring of RINGS) {
        const definitions = ringDefinitionsFor(seed, ring);
        const payload: HangarWarPayload = {
          ...createDefaultPayload(seed),
          ring: createRingState(ring, definitions),
        };
        const model = buildHexMapModel(payload);

        expect(model.hexes.map((hex) => hex.id), `seed ${seed} ring ${ring}`).toEqual(
          definitions.map((definition) => definition.id),
        );
        for (const hex of model.hexes) {
          const definition = definitions.find((entry) => entry.id === hex.id)!;
          expect(hex.boss).toBe(definition.boss);
          expect(hex.grants).toBe(definition.grants);
          expect(hex.strengths).toEqual(definition.strengths);
          expect(hex.weaknesses).toEqual(definition.weaknesses);
          expect(hex.weaponHex).toBe(definition.weaponHex);
          expect(hex.isSpecialMission).toBe(definition.isSpecialMission === true);
        }
      }
    }
  });

  it('an empty stored ring is displayed from the same generated source', () => {
    for (const seed of SEEDS) {
      for (const ring of RINGS) {
        const definitions = ringDefinitionsFor(seed, ring);
        const payload: HangarWarPayload = {
          ...createDefaultPayload(seed),
          ring: { ringIndex: ring, hexes: [] },
        };
        const model = buildHexMapModel(payload);
        expect(model.hexes.map((hex) => hex.id)).toEqual(
          definitions.map((definition) => definition.id),
        );
        expect(model.hexes.map((hex) => hex.boss)).toEqual(
          definitions.map((definition) => definition.boss),
        );
      }
    }
  });

  it('authoredRingBaseMass agrees with the generated ring for several seeds and rings, including ring 3', () => {
    for (const seed of SEEDS) {
      for (const ring of RINGS) {
        const definitions = ringDefinitionsFor(seed, ring);
        const payload: HangarWarPayload = {
          ...createDefaultPayload(seed),
          ring: createRingState(ring, definitions),
        };
        const expected = definitions.reduce(
          (sum, definition) => sum + definition.baseAggression,
          0,
        );
        expect(authoredRingBaseMass(payload.ring, seed)).toBe(expected);
      }
    }
  });

  it('findRingDefinition resolves by id, is keyed by ring, and is total', () => {
    const definitions = ringDefinitionsFor(5, 2);
    const first = definitions[0];

    expect(findRingDefinition(5, 2, first.id)).toEqual(first);
    expect(findRingDefinition(5, 1, first.id)).toBeUndefined();
    expect(findRingDefinition(5, 3, first.id)).toBeUndefined();
    expect(findRingDefinition(5, 2, 'hex-does-not-exist')).toBeUndefined();
    expect(findRingDefinition(5, 0, first.id)).toBeUndefined();
    expect(findRingDefinition(5, -1, first.id)).toBeUndefined();
  });

  it('an injected definitions option still wins over the generated default', () => {
    const seed = 7;
    const definitions = ringDefinitionsFor(seed, 1);
    const overridden = definitions.map((definition, index) =>
      index === 0 ? { ...definition, boss: 'override-boss' } : definition,
    );
    const payload: HangarWarPayload = {
      ...createDefaultPayload(seed),
      ring: createRingState(1, overridden),
    };

    const model = buildHexMapModel(payload, { definitions: overridden });
    expect(model.hexes.find((hex) => hex.id === definitions[0].id)?.boss).toBe(
      'override-boss',
    );
  });
});
