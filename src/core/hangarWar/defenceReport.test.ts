/**
 * Defence report view-model tests (AH-0MVUXCBBK004EJIP).
 *
 * The report is a **pure view** over the resolver's per-tick record and the
 * stored payload (epic AC4), so these tests pin exactly that: every number a
 * row publishes is the record's own number, the retake plan names the
 * answerable neighbour, a quiet tick still renders, and nothing is mutated or
 * re-resolved.
 */

import { describe, expect, it } from 'vitest';

import {
  ASSAULT_HANGAR_FALLS_CONSEQUENCE,
  ASSAULT_HANGAR_FALLS_HEADLINE,
  ASSAULT_REPELLED_CONSEQUENCE,
  ASSAULT_REPELLED_HEADLINE,
  DEFENCE_REPORT_CONTINUE_KEY,
  DEFENCE_REPORT_CONTINUE_LABEL,
  DEFENCE_REPORT_NO_BATTLE_LINE,
  DEFENCE_REPORT_TITLE,
  buildDefenceReport,
  formatHexCoordinate,
  hexCoordinateText,
  retakeTargetHex,
  retakeTargetIsAnswerable,
} from './defenceReport';
import {
  DEFAULT_FRONTIER_TUNING,
  resolveHangarAssault,
  runFrontierTick,
  type DefusalRecord,
  type FrontierTickRecord,
  type FrontierTuning,
  type HangarAssaultResolution,
  type HexDefenceRecord,
} from './hexDefence';
import { aggressionScenario } from './__fixtures__/aggressionScenarios';
import {
  winBonusLine,
  winBonusReportOptions,
} from '../../test/hangarWinBonusContract';
import { resolvePlayerStrength } from './hangarEconomy';
import { beatableAggressionCeiling } from './hexDifficulty';
import type { HangarWarPayload, HexState } from './types';

/** One hex of the synthetic two-hex ring. */
function hex(
  id: string,
  q: number,
  r: number,
  overrides: Partial<HexState> = {},
): HexState {
  return {
    id,
    q,
    r,
    held: false,
    aggression: 0,
    defender: null,
    bossDefeated: false,
    grantedWeapon: null,
    ...overrides,
  };
}

/** A two-hex payload: `hex-held` is the player's, `hex-frontier` attacks it. */
function makePayload(overrides: Partial<HangarWarPayload> = {}): HangarWarPayload {
  return {
    version: 1,
    seed: 424242,
    hangar: {
      bankedMinerals: 120,
      bankedCores: 1,
      unlockedHulls: ['hull-1'],
      unlockedWeapons: ['spread'],
      ownedModifiers: [],
      activeHull: 'hull-1',
      activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
    },
    ring: {
      ringIndex: 1,
      hexes: [
        // (1,0) and (0,1) share an edge — the answerable-neighbour pair.
        hex('hex-held', 1, 0, {
          held: true,
          aggression: 3,
          defender: { hullId: 'hull-1', defenceRating: 2, bankedMinerals: 5 },
          bossDefeated: true,
        }),
        hex('hex-frontier', 0, 1, { aggression: 2 }),
      ],
    },
    pendingAttacks: [],
    bestScore: 0,
    ...overrides,
  };
}

/** One resolved attack, as the tick's record carries it. */
function attack(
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
function makeRecord(
  attacks: readonly HexDefenceRecord[],
  overrides: Partial<FrontierTickRecord> = {},
): FrontierTickRecord {
  return {
    tick: 4,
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

describe('buildDefenceReport — every number comes from the record', () => {
  it('publishes the attacking force, aggression, defender rating, outcome and margin', () => {
    const model = buildDefenceReport(
      makePayload({ ring: { ringIndex: 1, hexes: [
        hex('hex-held', 1, 0, { aggression: 3 }),
        hex('hex-frontier', 0, 1, { aggression: 2 }),
      ] } }),
      makeRecord([attack()]),
    );

    expect(model.rows).toHaveLength(1);
    const row = model.rows[0];
    expect(row.hexId).toBe('hex-held');
    expect(row.outcome).toBe('fell');
    expect(row.attackingForce).toBe(4);
    expect(row.aggression).toBe(3);
    expect(row.aggressionMultiplierPercent).toBe(145);
    expect(row.jitterPercent).toBe(6);
    expect(row.defenderRating).toBe(2);
    expect(row.attackStrength).toBe(6);
    expect(row.margin).toBe(-4);
    expect(row.source).toBe('frontier');
    expect(row.attackerOriginId).toBe('hex-frontier');
    expect(row.key).toBe('defence:hex-held');
  });

  it('renders the numbers into the row label, so the screen is not opaque', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([attack()]));
    const label = model.rows[0].label;

    expect(label).toContain('(1, 0) — FELL');
    expect(label).toContain('atk 4 × AGG 3');
    expect(label).toContain('145%');
    expect(label).toContain('jitter +6%');
    expect(label).toContain('= 6 vs bot 2');
    expect(label).toContain('margin -4');
  });

  it('marks a held defence as HELD with a positive margin', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([
        attack({
          outcome: 'held',
          defenderRating: 9,
          attackStrength: 6,
          margin: 3,
          source: 'pending',
        }),
      ]),
    );
    const row = model.rows[0];
    expect(row.outcome).toBe('held');
    expect(row.margin).toBe(3);
    expect(row.label).toContain('(1, 0) — HELD');
    expect(row.label).toContain('queued attack');
    // The one-line LAST SORTIE summary carries the same numbers: attacked hex,
    // outcome, attacker origin, force and signed margin.
    expect(row.resultLine).toBe('(1, 0) HELD ← (0, 1) force 4 margin +3');
  });

  it('renders the one-line LAST SORTIE summary for a fallen hex', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([attack()]));
    expect(model.rows[0].resultLine).toBe(
      '(1, 0) FELL ← (0, 1) force 4 margin -4',
    );
  });

  it('falls back to the raw hex ids when neither payload nor record has a coordinate', () => {
    // A partial payload with no hexes and a record whose attacker origin has no
    // finite position: the record's own ids name both endpoints.
    const model = buildDefenceReport(
      makePayload({ ring: { ringIndex: 1, hexes: [] } }),
      makeRecord([attack({ attackerOrigin: { q: Number.NaN, r: 0 } })]),
    );
    expect(model.rows[0].resultLine).toBe(
      'hex-held FELL ← hex-frontier force 4 margin -4',
    );
  });

  it('records whether the hex is still held after the tick', () => {
    const payload = makePayload();
    const model = buildDefenceReport(payload, makeRecord([attack()]));
    // `hex-held` is still marked held in this payload, so the row mirrors it.
    expect(model.rows[0].held).toBe(true);

    const lostPayload = makePayload({
      ring: {
        ringIndex: 1,
        hexes: [hex('hex-held', 1, 0), hex('hex-frontier', 0, 1)],
      },
    });
    const lost = buildDefenceReport(lostPayload, makeRecord([attack()]));
    expect(lost.rows[0].held).toBe(false);
    expect(lost.rows[0].label).toContain('· LOST');
  });
});

describe('buildDefenceReport — defending-bot skills (AH-0MVWZYJ740037EZ1)', () => {
  /** The stored skill both grants on the held hex are trained against. */
  const mawSkill = {
    id: 'maw-warded',
    name: 'Maw-warded',
    bossType: 'maw-of-ashes',
    bonus: 5,
  };

  /** A record whose hold only the skill achieved (effective ≥ attack, stored < attack). */
  function skilledHold(): HexDefenceRecord {
    return attack({
      outcome: 'held',
      defenderRating: 2,
      effectiveDefenderRating: 7,
      skillBonusTotal: 5,
      appliedSkills: [mawSkill],
      attackingForce: 4,
      attackStrength: 6,
      margin: 1,
      attackerType: 'maw-of-ashes',
    });
  }

  it('publishes the applied skill, its bonus and the effective rating used', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([skilledHold()]));
    const row = model.rows[0];

    expect(row.skillBonusTotal).toBe(5);
    expect(row.effectiveDefenderRating).toBe(7);
    expect(row.appliedSkills).toEqual([mawSkill]);
    expect(row.attackerType).toBe('maw-of-ashes');
    // The stored rating is still published unchanged beside the effective one.
    expect(row.defenderRating).toBe(2);
  });

  it('renders the skill and the effective rating into the row label', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([skilledHold()]));
    const label = model.rows[0].label;

    // The numbers that decided the hold: whose skill, how much, against what.
    expect(label).toContain('skill Maw-warded +5 vs maw-of-ashes');
    expect(label).toContain('bot 7');
    expect(label).toContain('margin +1');
    // The stored bot rating is still legible (a hold that *needed* the bonus).
    expect(label).toContain('vs bot 2');
  });

  it('adds no skill line to an unmodified row (a plain hold stays byte-identical)', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([attack()]));
    const row = model.rows[0];

    expect(row.skillBonusTotal).toBe(0);
    expect(row.appliedSkills).toEqual([]);
    expect(row.skillLine).toBeNull();
    expect(row.label).not.toContain('skill ');
  });

  // ── Run-upgrade breakdown (AH-0MWH42DWQ004SAOJ, C6) ────────────────
  //
  // The bot that defended the hex keeps the run's permanent upgrades, and the
  // report publishes them on the row: armour/firepower/systems, the upgrade
  // rating contribution and the (already shown) defender rating. The numbers
  // come from the one reducer, never a scene-local copy.

  it('publishes the defender upgrade breakdown on an upgraded row', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([
        attack({
          defenderRating: 12,
          effectiveDefenderRating: 12,
          outcome: 'held',
          margin: 6,
          attackStrength: 6,
          source: 'pending',
          upgradeSnapshot: {
            weaponLevels: [{ id: 'spread', level: 1 }],
            powerUpLevels: [{ id: 'shield', level: 1 }],
            consumablePools: [{ id: 'shield', charges: 2 }],
          },
        }),
      ]),
    );

    const row = model.rows[0];
    // The raw snapshot is published, and the derived numbers are the reducer's.
    expect(row.upgradeSnapshot).toEqual({
      weaponLevels: [{ id: 'spread', level: 1 }],
      powerUpLevels: [{ id: 'shield', level: 1 }],
      consumablePools: [{ id: 'shield', charges: 2 }],
    });
    expect(row.upgradeBreakdown).toEqual({
      armour: 3, // shield level 1 + 2 charges
      firepower: 1, // spread level 1
      systems: 0,
      ratingContribution: 11, // 3*3 + 2*1 + 2*0
    });
    // The rendered line names the buckets and the contribution; the row's
    // existing `vs bot 12` carries the total.
    expect(row.label).toContain('upgrade armour 3 · firepower 1 · systems 0 (+11)');
    expect(row.label).toContain('vs bot 12');
  });

  it('stays byte-identical for a row without a stored upgrade snapshot', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([attack()]));
    const row = model.rows[0];

    expect(row.upgradeSnapshot).toBeNull();
    expect(row.upgradeBreakdown).toBeNull();
    expect(row.label).not.toContain('upgrade armour');
  });

  it('renders a corrupt stored snapshot as a zero breakdown without throwing', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([
        attack({
          upgradeSnapshot: {
            weaponLevels: [{ id: 'spread', level: Number.NEGATIVE_INFINITY }],
            powerUpLevels: [{ id: 'shield', level: 'seven' as unknown as number }],
            consumablePools: [{ id: 'shield', charges: Number.NaN }],
          },
        }),
      ]),
    );

    const row = model.rows[0];
    expect(row.upgradeSnapshot).not.toBeNull();
    expect(row.upgradeBreakdown).toEqual({
      armour: 0,
      firepower: 0,
      systems: 0,
      ratingContribution: 0,
    });
    expect(row.label).toContain('upgrade armour 0 · firepower 0 · systems 0 (+0)');
  });

  it('names every applied skill when a hull and a modifier grant both', () => {
    const hullSkill = {
      id: 'bulwark-line-breaker',
      name: 'Line-breaker',
      bossType: 'the-dawnbreaker',
      bonus: 4,
    };
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([
        attack({
          outcome: 'held',
          effectiveDefenderRating: 11,
          skillBonusTotal: 9,
          appliedSkills: [hullSkill, mawSkill],
          attackerType: 'the-dawnbreaker',
          margin: 5,
        }),
      ]),
    );

    expect(model.rows[0].skillBonusTotal).toBe(9);
    expect(model.rows[0].label).toContain('skill Line-breaker + Maw-warded +9');
  });
});

describe('buildDefenceReport — what it would take to retake the hex', () => {
  it('names the unheld neighbour and the defender rating the same attack needs', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([attack()]));
    const { retake } = model.rows[0];

    expect(retake.originHexId).toBe('hex-frontier');
    expect(retake.origin).toEqual({ q: 0, r: 1 });
    expect(retake.originAggression).toBe(2);
    // A tie holds, so the requirement is the attack strength itself.
    expect(retake.requiredDefenderRating).toBe(6);
    expect(retake.note).toBe(
      'strike (0, 1) (AGG 2) to stop the pressure, then hold with a bot rated ≥ 6',
    );
    expect(model.rows[0].label).toContain('retake: strike (0, 1)');
  });

  it('describes a standing defence as not needing a retake', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([attack({ outcome: 'held', margin: 3 })]),
    );
    expect(model.rows[0].retake.note).toBe(
      'held — a bot rated ≥ 6 would hold it again',
    );
  });

  it('still builds a plan when the payload no longer carries the origin', () => {
    const model = buildDefenceReport(
      makePayload({
        ring: { ringIndex: 1, hexes: [hex('hex-held', 1, 0)] },
      }),
      makeRecord([attack()]),
    );
    expect(model.rows[0].retake.originHexId).toBe('hex-frontier');
    expect(model.rows[0].retake.originAggression).toBe(0);
    expect(model.rows[0].retake.note).toContain('strike (0, 1) to stop');
  });

  it('points at an unheld neighbour of the attacked hex (the answerability rule)', () => {
    const payload = makePayload();
    const model = buildDefenceReport(payload, makeRecord([attack()]));
    expect(retakeTargetIsAnswerable(payload, model.rows[0])).toBe(true);
    expect(retakeTargetHex(model)).toBe('hex-frontier');
  });
});

describe('buildDefenceReport — summary, quiet ticks and totals', () => {
  it('summarises the tick and counts held/fell', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([
        attack({ hexId: 'hex-held', outcome: 'held', margin: 3 }),
        attack({ hexId: 'hex-frontier', outcome: 'fell', margin: -2 }),
      ]),
    );
    expect(model.tickLine).toBe('TICK 4 · AGG 20/20 · 0 rose, 0 fell');
    expect(model.summaryLine).toBe('ATTACKED 2 · HELD 1 · FELL 1');
    expect(model.attackedCount).toBe(2);
    expect(model.heldCount).toBe(1);
    expect(model.fellCount).toBe(1);
    expect(model.quiet).toBe(false);
  });

  it('renders a quiet tick (a secured ring) instead of an empty screen', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([]));
    expect(model.quiet).toBe(true);
    expect(model.rows).toEqual([]);
    expect(model.summaryLine).toBe('QUIET — no hex was attacked this tick');
    expect(model.tickLine).toBe('TICK 4 · AGG 20/20 · 0 rose, 0 fell');
    // The continue action is always present, so the screen can never stall.
    expect(model.focusOrder).toEqual([DEFENCE_REPORT_CONTINUE_KEY]);
    expect(model.defaultFocusKey).toBe(DEFENCE_REPORT_CONTINUE_KEY);
  });

  it('is total for a malformed record', () => {
    const model = buildDefenceReport(makePayload(), {
      tick: Number.NaN,
      playerStrength: Number.NaN,
      aggressionBudget: -3,
      beatableCeiling: Number.NaN,
      deltas: [],
      rose: -1,
      fell: Number.NaN,
      hexIncome: Number.NaN,
      attacks: undefined as unknown as readonly HexDefenceRecord[],
    });
    expect(model.quiet).toBe(true);
    expect(model.tick).toBe(0);
    expect(model.playerStrength).toBe(0);
    expect(model.aggressionBudget).toBe(0);
  });

  it('publishes the title, continue action and the no-battle line', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([]));
    expect(model.title).toBe(DEFENCE_REPORT_TITLE);
    expect(model.continueKey).toBe(DEFENCE_REPORT_CONTINUE_KEY);
    expect(model.continueLabel).toBe(DEFENCE_REPORT_CONTINUE_LABEL);
    expect(model.noBattleLine).toBe(DEFENCE_REPORT_NO_BATTLE_LINE);
    // Nothing about a battle: the report is arithmetic over stored numbers.
    expect(model.noBattleLine).toContain('no battle was simulated');
  });

  it('honours title/continue-label overrides (gyms and captures)', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([]), {
      title: 'GYM DEFENCE REPORT',
      continueLabel: 'BACK',
    });
    expect(model.title).toBe('GYM DEFENCE REPORT');
    expect(model.continueLabel).toBe('BACK');
  });
});

describe('buildDefenceReport — pure', () => {
  it('never mutates the payload or the record', () => {
    const payload = makePayload();
    const record = makeRecord([attack()]);
    const payloadBefore = JSON.parse(JSON.stringify(payload));
    const recordBefore = JSON.parse(JSON.stringify(record));

    buildDefenceReport(payload, record);

    expect(payload).toEqual(payloadBefore);
    expect(record).toEqual(recordBefore);
  });

  it('is deterministic for the same inputs', () => {
    const payload = makePayload();
    const record = makeRecord([attack()]);
    expect(buildDefenceReport(payload, record)).toEqual(
      buildDefenceReport(payload, record),
    );
  });
});


describe('buildDefenceReport — the redistributed tick passthrough (AH-0MWBBUAUQ0038GFL)', () => {
  it('copies the tick record\'s strength, budget, ceiling and deltas unchanged', () => {
    const payload = aggressionScenario(1);
    const tick = runFrontierTick(payload);
    const model = buildDefenceReport(tick.payload, tick.record);

    expect(model.playerStrength).toBe(tick.record.playerStrength);
    expect(model.aggressionBudget).toBe(tick.record.aggressionBudget);
    expect(model.beatableCeiling).toBe(tick.record.beatableCeiling);
    expect(model.deltas).toEqual(tick.record.deltas);
    expect(model.rose).toBe(tick.record.rose);
    expect(model.fell).toBe(tick.record.fell);
  });

  it('states the ring\'s aggression against its budget and what moved', () => {
    const payload = aggressionScenario(1);
    const tick = runFrontierTick(payload);
    const model = buildDefenceReport(tick.payload, tick.record);
    expect(model.tickLine).toBe(
      `TICK ${tick.record.tick} · AGG ${tick.record.aggressionBudget}/${tick.record.aggressionBudget} · ${tick.record.rose} rose, ${tick.record.fell} fell`,
    );
  });

  it('uses the same resolvers the tick used (no second calculation)', () => {
    const payload = aggressionScenario(2);
    const tick = runFrontierTick(payload);
    const model = buildDefenceReport(tick.payload, tick.record);
    expect(model.playerStrength).toBe(resolvePlayerStrength(payload.hangar));
    expect(model.beatableCeiling).toBe(
      beatableAggressionCeiling(model.playerStrength),
    );
  });
});

describe('buildDefenceReport — the hangar assault record (AH-0MWEZZ9EB00604U0)', () => {
  /** The resolver's tuning with jitter disabled, so the arithmetic is exact. */
  const NO_JITTER: FrontierTuning = {
    ...DEFAULT_FRONTIER_TUNING,
    jitterPercent: 0,
  };

  /** A repelled, jitter-free assault (12 held defence against a massed 5). */
  function repelledAssault(): HangarAssaultResolution {
    return resolveHangarAssault(
      { defenderSum: 12, attackerBase: 5, aggression: 0, seed: 1 },
      NO_JITTER,
    );
  }

  /** A failed, jitter-free assault (3 held defence against a massed 5). */
  function fellAssault(): HangarAssaultResolution {
    return resolveHangarAssault(
      { defenderSum: 3, attackerBase: 5, aggression: 0, seed: 1 },
      NO_JITTER,
    );
  }

  it('carries every assault figure verbatim from the resolver record', () => {
    const resolution = resolveHangarAssault(
      { defenderSum: 9, attackerBase: 4, aggression: 3, seed: 7 },
    );
    const model = buildDefenceReport(makePayload(), makeRecord([]), {
      assault: resolution,
    });
    const section = model.assault;
    expect(section).not.toBeNull();
    expect(section!.outcome).toBe(resolution.outcome);
    expect(section!.defenderSum).toBe(resolution.defenderSum);
    expect(section!.attackerBase).toBe(resolution.attackerBase);
    expect(section!.aggression).toBe(resolution.aggression);
    expect(section!.aggressionMultiplierPercent).toBe(
      resolution.aggressionMultiplierPercent,
    );
    expect(section!.jitterPercent).toBe(resolution.jitterPercent);
    expect(section!.attackStrength).toBe(resolution.attackStrength);
    expect(section!.margin).toBe(resolution.margin);
    expect(model.assaultLine).toBe(section!.label);
  });

  it('renders the held-ring defender sum against the massed force, with no re-derivation', () => {
    const resolution = repelledAssault();
    const model = buildDefenceReport(makePayload(), makeRecord([]), {
      assault: resolution,
    });
    const { numbersLine } = model.assault!;

    expect(numbersLine).toContain(`defender sum ${resolution.defenderSum}`);
    expect(numbersLine).toContain(`massed ${resolution.attackerBase}`);
    expect(numbersLine).toContain(`AGG ${resolution.aggression}`);
    expect(numbersLine).toContain('100%');
    expect(numbersLine).toContain('no jitter');
    expect(numbersLine).toContain(`= ${resolution.attackStrength}`);
    expect(numbersLine).toContain(`margin +${resolution.margin}`);
    expect(numbersLine).toContain('REPELLED');
  });

  it('renders a repelled assault as the legible ring-won line', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([]), {
      assault: repelledAssault(),
    });

    expect(model.ringWon).toBe(true);
    expect(model.campaignReset).toBe(false);
    expect(model.assault!.ringWon).toBe(true);
    expect(model.assault!.campaignReset).toBe(false);
    expect(model.assault!.headline).toBe(ASSAULT_REPELLED_HEADLINE);
    expect(model.assaultLine).toContain('RING WON');
    expect(model.assaultLine).toContain('repelled');
    expect(model.assaultLine).toContain(ASSAULT_REPELLED_CONSEQUENCE);
    expect(model.assaultLine).not.toContain('FULL CAMPAIGN RESET');
  });

  it('renders a failed assault as the hangar-falls full campaign reset announcement', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([]), {
      assault: fellAssault(),
    });

    expect(model.ringWon).toBe(false);
    expect(model.campaignReset).toBe(true);
    expect(model.assault!.ringWon).toBe(false);
    expect(model.assault!.campaignReset).toBe(true);
    expect(model.assault!.headline).toBe(ASSAULT_HANGAR_FALLS_HEADLINE);
    expect(model.assaultLine).toContain('HANGAR FALLS');
    expect(model.assaultLine).toContain('FULL CAMPAIGN RESET');
    expect(model.assaultLine).toContain('wiped');
    expect(model.assaultLine).toContain(ASSAULT_HANGAR_FALLS_CONSEQUENCE);
    expect(model.assaultLine).not.toContain('RING WON');
  });

  it('renders an exact tie as a repel (margin 0 holds the line)', () => {
    const resolution = resolveHangarAssault(
      { defenderSum: 5, attackerBase: 5, aggression: 0, seed: 1 },
      NO_JITTER,
    );
    const model = buildDefenceReport(makePayload(), makeRecord([]), {
      assault: resolution,
    });

    expect(resolution.outcome).toBe('repelled');
    expect(model.assault!.outcome).toBe('repelled');
    expect(model.assault!.margin).toBe(0);
    expect(model.assault!.numbersLine).toContain('margin 0');
    expect(model.ringWon).toBe(true);
    expect(model.campaignReset).toBe(false);
  });

  it('leaves a quiet / no-assault report unchanged', () => {
    const baseline = buildDefenceReport(makePayload(), makeRecord([]));
    const explicitNull = buildDefenceReport(makePayload(), makeRecord([]), {
      assault: null,
    });

    expect(explicitNull).toEqual(baseline);
    expect(baseline.assault).toBeNull();
    expect(baseline.assaultLine).toBeNull();
    expect(baseline.ringWon).toBe(false);
    expect(baseline.campaignReset).toBe(false);
    expect(baseline.quiet).toBe(true);
    expect(baseline.summaryLine).toBe('QUIET — no hex was attacked this tick');
  });

  it('still reports the tick\'s own rows alongside the assault section', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([attack()]), {
      assault: repelledAssault(),
    });

    expect(model.rows).toHaveLength(1);
    expect(model.attackedCount).toBe(1);
    expect(model.fellCount).toBe(1);
    expect(model.summaryLine).toBe('ATTACKED 1 · HELD 0 · FELL 1');
    expect(model.assault).not.toBeNull();
  });

  it('never stalls the attract bot on an assault report', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([]), {
      assault: repelledAssault(),
    });

    // The report keeps exactly one action, focused by default.
    expect(model.focusOrder).toEqual([DEFENCE_REPORT_CONTINUE_KEY]);
    expect(model.defaultFocusKey).toBe(DEFENCE_REPORT_CONTINUE_KEY);
    expect(model.continueLabel).toBe(DEFENCE_REPORT_CONTINUE_LABEL);

    const fellModel = buildDefenceReport(makePayload(), makeRecord([]), {
      assault: fellAssault(),
    });
    expect(fellModel.focusOrder).toEqual([DEFENCE_REPORT_CONTINUE_KEY]);
  });

  it('never mutates the resolution and is deterministic', () => {
    const resolution = repelledAssault();
    const before = { ...resolution };

    const first = buildDefenceReport(makePayload(), makeRecord([]), {
      assault: resolution,
    });
    const second = buildDefenceReport(makePayload(), makeRecord([]), {
      assault: resolution,
    });

    expect(resolution).toEqual(before);
    expect(first).toEqual(second);
  });

  it('is total on a corrupt assault record', () => {
    const corrupt = {
      outcome: 'fell',
      defenderSum: Number.NaN,
      attackerBase: -4,
      aggression: Number.POSITIVE_INFINITY,
      aggressionMultiplierPercent: Number.NaN,
      jitterPercent: Number.NaN,
      attackStrength: -2,
      margin: 1.9,
    } as unknown as HangarAssaultResolution;

    const model = buildDefenceReport(makePayload(), makeRecord([]), {
      assault: corrupt,
    });
    const section = model.assault!;

    expect(section.defenderSum).toBe(0);
    expect(section.attackerBase).toBe(0);
    expect(section.aggression).toBe(0);
    expect(section.aggressionMultiplierPercent).toBe(0);
    expect(section.jitterPercent).toBe(0);
    expect(section.attackStrength).toBe(0);
    expect(section.margin).toBe(1);
    expect(section.outcome).toBe('fell');
    expect(model.campaignReset).toBe(true);
  });
});

/**
 * The banked win bonus on a winning landing (parent AH-0MWEVNBMM000QFO2,
 * producer Q3 = b, recorded 2026-11-13; test-first child AH-0MWF2PA5H008XCXW).
 *
 * A winning hangar deployment no longer presents a run-scoped reward overlay:
 * it banks a fixed mineral bonus instead and the report **announces** it before
 * the map becomes interactive, so the win reads as real progress. The report is
 * pure, so the announcement is one more line on the model
 * (`winBonusLine`) built from one more input (`winBonusMinerals`).
 *
 * **LANDED.** The announcement case was authored red under Vitest's `it.fails`
 * by the test-first child and flipped to a plain `it` when
 * AH-0MWF2Q2JC008MAJE landed the `winBonusLine` field. The no-bonus cases were
 * plain `it` throughout: an ordinary report and a lost deployment's report
 * carry no bonus line.
 */
describe('buildDefenceReport — the banked win bonus (AH-0MWF2PA5H008XCXW)', () => {
  it('announces the banked bonus as minerals before the map', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([]),
      winBonusReportOptions(40),
    );

    expect(winBonusLine(model)).toMatch(/win bonus banked:\s*\+40 minerals/i);
  });

  it('carries no bonus line on an ordinary between-sortie report', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([]));

    expect(winBonusLine(model)).toBeNull();
  });

  it('carries no bonus line for a zero or negative bonus', () => {
    expect(
      winBonusLine(
        buildDefenceReport(makePayload(), makeRecord([]), winBonusReportOptions(0)),
      ),
    ).toBeNull();
    expect(
      winBonusLine(
        buildDefenceReport(
          makePayload(),
          makeRecord([]),
          winBonusReportOptions(-5),
        ),
      ),
    ).toBeNull();
  });
});

/**
 * The banked held-hex income on the between-sortie report
 * (AH-0MWL8CDGN005878A).
 *
 * The income is banked **inside** the frontier tick, so it already travels on
 * the tick record (`FrontierTickRecord.hexIncome`) — the report derives
 * `hexIncomeLine` from it directly and adds **no** new build option (unlike the
 * win bonus's `winBonusMinerals`, which is banked by the capture path outside
 * the tick). A zero amount carries no line, mirroring `winBonusLine`.
 */
describe('buildDefenceReport — the banked held-hex income (AH-0MWL8CDGN005878A)', () => {
  it('announces the tick-banked income as minerals', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([], { hexIncome: 180 }),
    );

    expect(model.hexIncomeLine).toBe('HEX INCOME BANKED: +180 MINERALS');
  });

  it('carries no income line when the tick banked nothing (empty ring)', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([], { hexIncome: 0 }),
    );

    expect(model.hexIncomeLine).toBeNull();
  });

  it('derives the line from the record, not a build option (no double-source)', () => {
    // The amount is the record's own number; the report never re-reads the ring.
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([], { hexIncome: 40 }),
      // A win bonus is independent and must not change the income amount.
      winBonusReportOptions(250),
    );

    expect(model.hexIncomeLine).toBe('HEX INCOME BANKED: +40 MINERALS');
  });

  it('normalises a hostile record amount to a non-negative integer', () => {
    expect(
      buildDefenceReport(makePayload(), makeRecord([], { hexIncome: -20 }))
        .hexIncomeLine,
    ).toBeNull();
    expect(
      buildDefenceReport(makePayload(), makeRecord([], { hexIncome: 12.9 }))
        .hexIncomeLine,
    ).toBe('HEX INCOME BANKED: +12 MINERALS');
  });
});

/**
 * The weakened-hex announcement after a failed attack (AH-0MX2J3W6Z001X5NG).
 *
 * The shipped tick publishes the weakening additively on its record
 * (`FrontierTickRecord.weakenedHex`, AH-0MX2J3RET00715E5), so the report builds
 * the game's own `HEX WEAKENED: <hex> AGG <from> → <to>` line straight from
 * those figures and adds **no** build option and no re-derivation (the
 * `hexIncomeLine` precedent, not the win bonus's). A record that carries no
 * weakening publishes no line, so a quiet tick and a win landing stay
 * byte-identical to today.
 */
describe('buildDefenceReport — the weakened hex announcement (AH-0MX2J3W6Z001X5NG)', () => {
  it("announces the weakening from the record's own figures", () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([], {
        weakenedHex: {
          hexId: 'hex-frontier',
          attackTimeAggression: 8,
          aggression: 7,
        },
      }),
    );

    expect(model.weakenedLine).toBe('HEX WEAKENED: (0, 1) AGG 8 → 7');
  });

  it('carries no line when the record weakened nothing', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([]));

    expect(model.weakenedLine).toBeNull();
  });

  it('copies the record figures instead of re-deriving them from the payload', () => {
    // The payload's own aggression is deliberately different from the record's,
    // so a line built from the ring instead of the record would fail loudly.
    const model = buildDefenceReport(
      makePayload({
        ring: {
          ringIndex: 1,
          hexes: [
            hex('hex-held', 1, 0, { held: true, aggression: 0 }),
            hex('hex-frontier', 0, 1, { aggression: 2 }),
          ],
        },
      }),
      makeRecord([], {
        weakenedHex: {
          hexId: 'hex-frontier',
          attackTimeAggression: 9,
          aggression: 8,
        },
      }),
    );

    expect(model.weakenedLine).toBe('HEX WEAKENED: (0, 1) AGG 9 → 8');
  });

  it('is independent of the win bonus and the banked income lines', () => {
    // A single tick can bank a win bonus, bank income and weaken a hex; each
    // line is its own field, so none shadows another.
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([], {
        hexIncome: 180,
        weakenedHex: {
          hexId: 'hex-held',
          attackTimeAggression: 3,
          aggression: 2,
        },
      }),
      winBonusReportOptions(250),
    );

    expect(model.weakenedLine).toBe('HEX WEAKENED: (1, 0) AGG 3 → 2');
    expect(model.hexIncomeLine).toBe('HEX INCOME BANKED: +180 MINERALS');
    expect(model.winBonusLine).toBe('WIN BONUS BANKED: +250 MINERALS');
  });

  it('normalises hostile record figures to non-negative integers', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([], {
        weakenedHex: {
          hexId: 'hex-frontier',
          attackTimeAggression: 5.9,
          aggression: -1,
        },
      }),
    );

    expect(model.weakenedLine).toBe('HEX WEAKENED: (0, 1) AGG 5 → 0');
  });
});

/**
 * The reinforcement announcement after a failed attack (AH-0MXCHFD8W008IS7A).
 *
 * The shipped tick publishes the strategic transfer additively on its record
 * (`FrontierTickRecord.reinforcedHex`), so the report builds the game's own
 * `HEX REINFORCED: <hex> AGG <from> → <to>` line straight from those figures —
 * no build option, no re-derivation (the `weakenedLine` precedent). A record
 * that carries no transfer publishes no line, so a quiet tick, a win landing
 * and a tick with no eligible receiver stay byte-identical to today.
 */
describe('buildDefenceReport — the reinforced hex announcement (AH-0MXCHFD8W008IS7A)', () => {
  it("announces the reinforcement from the record's own figures", () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([], {
        reinforcedHex: { hexId: 'hex-frontier', from: 4, to: 5 },
      }),
    );

    expect(model.reinforcedLine).toBe(
      'HEX REINFORCED: (0, 1) AGG 4 → 5',
    );
  });

  it('carries no line when the record reinforced nothing', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([]));
    expect(model.reinforcedLine).toBeNull();
  });

  it('copies the record figures instead of re-deriving them from the payload', () => {
    // The payload's aggression is deliberately different from the record's, so
    // a line built from the ring instead of the record would fail loudly.
    const model = buildDefenceReport(
      makePayload({
        ring: {
          ringIndex: 1,
          hexes: [
            hex('hex-held', 1, 0, { held: true, aggression: 0 }),
            hex('hex-frontier', 0, 1, { aggression: 2 }),
          ],
        },
      }),
      makeRecord([], {
        reinforcedHex: { hexId: 'hex-frontier', from: 8, to: 9 },
      }),
    );

    expect(model.reinforcedLine).toBe(
      'HEX REINFORCED: (0, 1) AGG 8 → 9',
    );
  });

  it('sits beside the weakened line on the same failed sortie', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([], {
        weakenedHex: {
          hexId: 'hex-held',
          attackTimeAggression: 3,
          aggression: 2,
        },
        reinforcedHex: { hexId: 'hex-frontier', from: 4, to: 5 },
      }),
    );

    expect(model.weakenedLine).toBe('HEX WEAKENED: (1, 0) AGG 3 → 2');
    expect(model.reinforcedLine).toBe(
      'HEX REINFORCED: (0, 1) AGG 4 → 5',
    );
  });

  it('normalises hostile record figures to non-negative integers', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([], {
        reinforcedHex: { hexId: 'hex-frontier', from: 5.9, to: -1 },
      }),
    );

    expect(model.reinforcedLine).toBe(
      'HEX REINFORCED: (0, 1) AGG 5 → 0',
    );
  });
});

/**
 * The defusal announcement after a winning counter-push
 * (AH-0MWR34Q6R002JZPP, parent AH-0MWL7P5T50030229).
 *
 * A defused attack must be reported, not silently dropped: the player should
 * read that striking first worked. The tick records each cancellation on
 * `FrontierTickRecord.defusals` (child AH-0MWR34PFI008LYGQ), and the report
 * builds one `defusalLine` from those entries — the
 * `hexIncomeLine`/`weakenedLine` precedent, not a renderer-local rule. A record
 * with no defusal carries `null`, so every ordinary report stays unchanged.
 *
 * The contract these cases pin (authored red-first by AH-0MWR34J8G0023VTS and
 * flipped to plain `it` here when the field landed):
 *
 * - `DefenceReportModel.defusalLine: string | null`.
 * - One line names each defusal, `DEFUSED: struck first at <originId> — the
 *   attack on <hexId> never launched`, joined by ` · ` for multiple entries.
 * - Identical entries are de-duplicated, and the line is built from the
 *   record, never re-derived from the payload.
 * - `null` for a record with no defusal.
 */

/** A tick record carrying the given defusals. */
function makeDefusalRecord(
  defusals: readonly DefusalRecord[],
  overrides: Partial<FrontierTickRecord> = {},
): FrontierTickRecord {
  return { ...makeRecord([], overrides), defusals };
}

describe('buildDefenceReport — the defusal announcement (AH-0MWR34Q6R002JZPP)', () => {
  it('names the struck origin and the hex the attack never hit', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeDefusalRecord([
        { hexId: 'hex-held', originId: 'hex-frontier', force: 4 },
      ]),
    );

    expect(model.defusalLine).toBe(
      'DEFUSED: struck first at (0, 1) — the attack on (1, 0) never launched',
    );
  });

  it('carries no line for an ordinary record', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([]));

    expect(model.defusalLine).toBeNull();
  });

  it('names every defusal in one line without duplicating a hex', () => {
    const model = buildDefenceReport(
      makePayload({
        ring: {
          ringIndex: 1,
          hexes: [
            hex('hex-held', 1, 0, { held: true }),
            hex('hex-frontier', 0, 1),
            hex('hex-held-2', -1, 0),
            hex('hex-frontier-2', 0, -1),
          ],
        },
      }),
      makeDefusalRecord([
        { hexId: 'hex-held', originId: 'hex-frontier', force: 4 },
        { hexId: 'hex-held-2', originId: 'hex-frontier-2', force: 6 },
        // An identical repeat must not be announced twice.
        { hexId: 'hex-held', originId: 'hex-frontier', force: 4 },
      ]),
    );

    expect(model.defusalLine).toBe(
      'DEFUSED: struck first at (0, 1) — the attack on (1, 0) never launched · ' +
        'struck first at (0, -1) — the attack on (-1, 0) never launched',
    );
  });

  it('keeps the record ids when the payload carries no matching hex', () => {
    // The payload's ids are deliberately different from the record's: the ids
    // still come from the record, and with no resolvable coordinate the raw
    // id is the line's fallback rather than a throw.
    const model = buildDefenceReport(
      makePayload({
        ring: {
          ringIndex: 1,
          hexes: [
            hex('hex-held', 1, 0, { held: true, aggression: 3 }),
            hex('hex-frontier', 0, 1, { aggression: 2 }),
          ],
        },
      }),
      makeDefusalRecord([
        { hexId: 'record-target', originId: 'record-origin', force: 11 },
      ]),
    );

    expect(model.defusalLine).toBe(
      'DEFUSED: struck first at record-origin — the attack on record-target never launched',
    );
  });

  it('is total for malformed defusal entries', () => {
    // A corrupt record must not throw: unusable entries are skipped, a
    // non-array `defusals` carries no line, and the line is built only from
    // what the record names.
    const empty = buildDefenceReport(makePayload(), makeRecord([]));
    expect(empty.defusalLine).toBeNull();

    const partial = buildDefenceReport(makePayload(), {
      ...makeRecord([]),
      defusals: [
        { hexId: 'hex-held', originId: '', force: 4 },
        { hexId: 'hex-held', originId: 'hex-frontier', force: 4 },
        null,
      ],
    } as unknown as FrontierTickRecord);
    expect(partial.defusalLine).toBe(
      'DEFUSED: struck first at (0, 1) — the attack on (1, 0) never launched',
    );
  });
});

/**
 * Coordinate text in the report (AH-0MXNWPP3S007LYLU).
 *
 * Every sortie-report line that names a hex shows the axial coordinates
 * `(q, r)` the map tiles display — the attacked hex's position from the payload
 * and the retake origin from the record's own attacker-origin coordinates —
 * instead of the opaque internal id. The report stays total: a hex that cannot
 * be resolved to a finite coordinate (partial ring or corrupt record) falls
 * back to the raw id and never throws.
 */
describe('buildDefenceReport — hexes named by their (q, r) coordinates (AH-0MXNWPP3S007LYLU)', () => {
  it('formats coordinates as (q, r) and falls back to the raw id when unusable', () => {
    expect(formatHexCoordinate(1, 2)).toBe('(1, 2)');
    expect(formatHexCoordinate(-1, -2)).toBe('(-1, -2)');
    expect(hexCoordinateText({ q: 1, r: 2 }, 'hex-x')).toBe('(1, 2)');
    expect(hexCoordinateText({ q: Number.NaN, r: 2 }, 'hex-x')).toBe('hex-x');
    expect(hexCoordinateText({ q: 1 }, 'hex-x')).toBe('hex-x');
    expect(hexCoordinateText(null, 'hex-x')).toBe('hex-x');
    expect(hexCoordinateText(undefined, 'hex-x')).toBe('hex-x');
  });

  it('renders the attack-row headline with the attacked hex\'s coordinates, not its id', () => {
    const model = buildDefenceReport(makePayload(), makeRecord([attack()]));
    const headline = model.rows[0].label.split('\n')[0];

    expect(headline).toBe('(1, 0) — FELL');
    expect(headline).not.toContain('hex-held');
    // The row's own id fields stay the stable internal identity.
    expect(model.rows[0].hexId).toBe('hex-held');
    expect(model.rows[0].key).toBe('defence:hex-held');
  });

  it('renders the retake strike origin from the record\'s own attacker-origin coordinates', () => {
    // The record's coordinates deliberately differ from the payload's position
    // for the same id: the strike line reads the record's own coordinate.
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([attack({ attackerOrigin: { q: 3, r: -2 } })]),
    );

    expect(model.rows[0].retake.origin).toEqual({ q: 3, r: -2 });
    expect(model.rows[0].retake.note).toContain('strike (3, -2)');
    expect(model.rows[0].retake.note).not.toContain('hex-frontier');
    expect(model.rows[0].label).toContain('retake: strike (3, -2)');
  });

  it('renders the weakened, reinforced and defused lines with coordinates', () => {
    const model = buildDefenceReport(
      makePayload(),
      makeRecord([], {
        weakenedHex: {
          hexId: 'hex-frontier',
          attackTimeAggression: 8,
          aggression: 7,
        },
        reinforcedHex: { hexId: 'hex-held', from: 2, to: 3 },
        defusals: [{ hexId: 'hex-held', originId: 'hex-frontier', force: 4 }],
      }),
    );

    expect(model.weakenedLine).toBe('HEX WEAKENED: (0, 1) AGG 8 → 7');
    expect(model.reinforcedLine).toBe('HEX REINFORCED: (1, 0) AGG 2 → 3');
    expect(model.defusalLine).toBe(
      'DEFUSED: struck first at (0, 1) — the attack on (1, 0) never launched',
    );
  });

  it('falls back to the raw id when a partial ring cannot resolve the hex', () => {
    // Only the attacked hex remains in the ring: the origin, the weakened hex
    // and the defused pair cannot be resolved to coordinates, and the report
    // still renders every line with the raw id rather than throwing.
    const model = buildDefenceReport(
      makePayload({
        ring: {
          ringIndex: 1,
          hexes: [hex('hex-held', 1, 0, { held: true })],
        },
      }),
      makeRecord([attack()], {
        weakenedHex: {
          hexId: 'hex-frontier',
          attackTimeAggression: 4,
          aggression: 3,
        },
        reinforcedHex: { hexId: 'hex-frontier', from: 2, to: 3 },
        defusals: [{ hexId: 'hex-held', originId: 'hex-frontier', force: 4 }],
      }),
    );

    expect(model.rows[0].label.split('\n')[0]).toBe('(1, 0) — FELL');
    // The record's own attacker-origin coordinates still resolve the strike.
    expect(model.rows[0].retake.note).toContain('strike (0, 1)');
    expect(model.weakenedLine).toBe('HEX WEAKENED: hex-frontier AGG 4 → 3');
    expect(model.reinforcedLine).toBe('HEX REINFORCED: hex-frontier AGG 2 → 3');
    expect(model.defusalLine).toBe(
      'DEFUSED: struck first at hex-frontier — the attack on (1, 0) never launched',
    );
  });

  it('falls back to the raw id when the payload position is not a finite coordinate', () => {
    const model = buildDefenceReport(
      makePayload({
        ring: {
          ringIndex: 1,
          hexes: [
            hex('hex-held', Number.NaN, 0, { held: true }),
            hex('hex-frontier', 0, 1),
          ],
        },
      }),
      makeRecord([attack()]),
    );

    expect(model.rows[0].label.split('\n')[0]).toBe('hex-held — FELL');
  });

  it('falls back to the raw origin id when the record\'s origin coordinate is corrupt', () => {
    const model = buildDefenceReport(
      makePayload({
        ring: {
          ringIndex: 1,
          hexes: [
            hex('hex-held', 1, 0),
            hex('hex-frontier', Number.NaN, 1),
          ],
        },
      }),
      makeRecord([
        attack({
          attackerOrigin: { q: Number.NaN, r: 1 },
          attackerOriginId: 'hex-frontier',
        }),
      ]),
    );

    expect(model.rows[0].retake.note).toContain('strike hex-frontier (AGG 0)');
  });

  it('never throws for a corrupt payload ring', () => {
    const model = buildDefenceReport(
      { ...makePayload(), ring: {} as HangarWarPayload['ring'] },
      makeRecord([attack()], {
        weakenedHex: {
          hexId: 'hex-frontier',
          attackTimeAggression: 4,
          aggression: 3,
        },
        defusals: [{ hexId: 'hex-held', originId: 'hex-frontier', force: 4 }],
      }),
    );

    expect(model.rows[0].label.split('\n')[0]).toBe('hex-held — FELL · LOST');
    expect(model.rows[0].retake.note).toContain('strike (0, 1)');
    expect(model.weakenedLine).toBe('HEX WEAKENED: hex-frontier AGG 4 → 3');
    expect(model.defusalLine).toBe(
      'DEFUSED: struck first at hex-frontier — the attack on hex-held never launched',
    );
  });
});
