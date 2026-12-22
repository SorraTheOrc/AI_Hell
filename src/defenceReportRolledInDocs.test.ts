/**
 * Docs guard: the between-sortie defence report is documented as **rolled into
 * the hex map** (attack arrows + the `HIGHLIGHT HEX` section's attack row),
 * never as a standalone
 * screen (AH-0MWEXJ7VJ007XTCQ, parent AH-0MWDC3L9I008INDP).
 *
 * The report screen was removed from the shipped scene array and its content
 * moved onto `HexMapScene`; a document that still names the old screen would
 * send a reader looking for a transition that no longer exists. These are
 * deliberate docs greps — structure and required terms only, never prose
 * wording — serving the same purpose as `src/outerLoopCandidatesDocs.test.ts`
 * and `src/scenes/core/gymParityDocs.test.ts`.
 *
 * It also guards the docs for the failed-attack weakening rule (the partial
 * progress promise, AH-0MX2J43SD0089YEB): the `HEX WEAKENED: <hex> AGG <from>
 * → <to>` news line and the `max(0, attackTimeAggression − 1)` rule (next-tick
 * reading, floor `0`, transient input, no RNG/wall clock) are pinned in the
 * GDD, the Candidate D document, `docs/GYM_PARITY.md` and the README
 * announcement list, so the wording cannot drift from the shipped tick.
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { HEX_INCOME_MINERALS_PER_AGGRESSION } from './core/hangarWar/hexDefence';

const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');

const README = read('README.md');
const GDD = read('docs/Game Design Document.md');
const OUTER_LOOP = read('docs/OUTER_LOOP_CANDIDATES.md');
const GYM_PARITY = read('docs/GYM_PARITY.md');
const GAMEPLAY_CAPTURE = read('docs/dev/gameplay-capture.md');

/** The docs that described the removed standalone report screen. */
const ROLLED_IN_DOCS: ReadonlyArray<[string, string]> = [
  ['README.md', README],
  ['docs/Game Design Document.md', GDD],
  ['docs/OUTER_LOOP_CANDIDATES.md', OUTER_LOOP],
  ['docs/GYM_PARITY.md', GYM_PARITY],
  ['docs/dev/gameplay-capture.md', GAMEPLAY_CAPTURE],
];

/** The §8.2 section body for `#### The defence resolver and the frontier tick` (up to the next `####`). */
const gddFrontierTickSection = (): string => {
  const heading = /^####\s+The defence resolver and the frontier tick\s*$/im.exec(GDD);
  if (!heading || heading.index === undefined) return '';
  const rest = GDD.slice(heading.index + heading[0].length);
  const nextHeading = /\n####\s/.exec(rest);
  return nextHeading ? rest.slice(0, nextHeading.index) : rest;
};

/** Candidate D's `### States` body (up to the next `###`). */
const candidateDStatesSection = (): string => {
  const candidate = /^##\s+Candidate D\s*[—–-]\s*Hangar War\s*$/im.exec(OUTER_LOOP);
  if (!candidate || candidate.index === undefined) return '';
  const candidateRest = OUTER_LOOP.slice(candidate.index + candidate[0].length);
  const nextCandidate = /\n##\s+/.exec(candidateRest);
  const body = nextCandidate
    ? candidateRest.slice(0, nextCandidate.index)
    : candidateRest;
  const heading = /^###\s+States\s*$/im.exec(body);
  if (!heading || heading.index === undefined) return '';
  const rest = body.slice(heading.index + heading[0].length);
  const nextHeading = /\n###\s/.exec(rest);
  return nextHeading ? rest.slice(0, nextHeading.index) : rest;
};

/** The §8.2 section body for `#### The defence report` (up to the next `####`). */
const gddDefenceReportSection = (): string => {
  const heading = /^####\s+The defence report\s*$/im.exec(GDD);
  if (!heading || heading.index === undefined) return '';
  const rest = GDD.slice(heading.index + heading[0].length);
  const nextHeading = /\n####\s/.exec(rest);
  return nextHeading ? rest.slice(0, nextHeading.index) : rest;
};

/** Candidate D's `### UI / scene surface` body (up to the next `###`). */
const candidateDSurfaceSection = (): string => {
  const candidate = /^##\s+Candidate D\s*[—–-]\s*Hangar War\s*$/im.exec(OUTER_LOOP);
  if (!candidate || candidate.index === undefined) return '';
  const bodyStart = candidate.index + candidate[0].length;
  const candidateRest = OUTER_LOOP.slice(bodyStart);
  const nextCandidate = /\n##\s+/.exec(candidateRest);
  const body = nextCandidate
    ? candidateRest.slice(0, nextCandidate.index)
    : candidateRest;
  const heading = /^###\s+UI \/ scene surface\s*$/im.exec(body);
  if (!heading || heading.index === undefined) return '';
  const rest = body.slice(heading.index + heading[0].length);
  const nextHeading = /\n###\s/.exec(rest);
  return nextHeading ? rest.slice(0, nextHeading.index) : rest;
};

describe('the between-sortie report is documented as rolled into the map (AH-0MWEXJ7VJ007XTCQ)', () => {
  it.each(ROLLED_IN_DOCS)(
    '%s no longer names a standalone `DefenceReportScene`',
    (_label, doc) => {
      expect(doc).not.toContain('DefenceReportScene');
    },
  );

  it('README describes the map carrying the report, not a report scene', () => {
    // The scene list keeps `HexMapScene` and states the report sits on it.
    expect(README).toMatch(/`HexMapScene`[^\n]*between-sortie defence report/);
    expect(README).toMatch(/no separate report screen/i);
    // The old standalone bullet is gone: the scene list is one entry shorter.
    expect(README).not.toMatch(/^- `DefenceReportScene`/m);
  });

  it('GDD §8.2 describes the map-integrated report surface', () => {
    const section = gddDefenceReportSection();
    expect(section.trim().length).toBeGreaterThan(0);
    // The surface: rolled into the map, arrows on the ring, and the attack
    // numbers as the `HIGHLIGHT HEX` section's attack row — the panel is no
    // longer a separate left-hand band (sectioned map AH-0MWL4QCVD007WOAM).
    expect(section).toMatch(/rolled into the hex map/i);
    expect(section).toContain('HexMapScene');
    expect(section).toMatch(/attack arrow/i);
    expect(section).toMatch(/`HIGHLIGHT HEX` section's attack row/i);
    // The record is carried as transient launch data, not persisted.
    expect(section).toMatch(/transient launch data/i);
    // The no-battle rule survives the move.
    expect(section).toMatch(/no battle was\s+simulated/i);
  });

  it('GDD §8.2 documents the two-tone arrows, the tooltips and the legend key', () => {
    // One arrow per attack is not enough any more: the section must name both
    // kinds, their non-colour discriminator, the hover tooltip carrying the
    // attack's own numbers and the `CONTROLS` legend key
    // (AH-0MXCHSUB60010V8J).
    const section = gddDefenceReportSection();
    expect(section).toMatch(/red `PAST` arrow/i);
    expect(section).toMatch(/green `INCOMING` arrow/i);
    expect(section).toMatch(/queued\s+against a held hex/i);
    // Colour is never the only encoding: the glyph discriminator is named.
    expect(section).toMatch(/(non-colour|redundant) discriminator/i);
    expect(section).toMatch(/glyph/i);
    // Each arrow's own numbers arrive in a hover tooltip, copied verbatim.
    expect(section).toMatch(/tooltip/i);
    expect(section).toMatch(/verbatim/i);
    // The `CONTROLS` footer's `READ THE MAP` legend carries the key.
    expect(section).toMatch(/`CONTROLS`/);
    expect(section).toMatch(/`READ THE MAP` legend/i);
    // The hover band never steals a tile's activation.
    expect(section).toMatch(/pointer-transparent/i);
    // The `PENDING ATTACK:` text block is gone: the section says so.
    expect(section).toMatch(
      /no longer printed as a\s+`PENDING ATTACK:` text block/i,
    );
    // The frontier tick telegraphs its opened attacks into `pendingAttacks`,
    // so the green arrows are reachable in real play (producer answers
    // 2026-12-14; AH-0MXCHSUB60010V8J).
    expect(section).toMatch(/telegraph/i);
    expect(section).toMatch(/pendingAttacks/);
  });

  it('GDD lists two Hangar War screens and lands the report on the map', () => {
    expect(GDD).toMatch(/runs\nthrough two screens/);
    expect(GDD).not.toMatch(/`DefenceReportScene`/);
    // A winning deployment's order is defeat → map (with the report and the
    // banked-bonus announcement on it), and **no** reward overlay
    // (AH-0MWEVNBMM000QFO2, producer Q1 = c / Q3 = b, recorded 2026-11-13).
    expect(GDD).toMatch(/mini-boss defeat → \*\*`HexMapScene`\*\*/);
    expect(GDD).toMatch(/No reward overlay on the win path/);
    expect(GDD).toMatch(/WIN BONUS BANKED: \+N MINERALS/);
    // The held-hex income is announced beside the win bonus
    // (AH-0MWL8CDGN005878A) — the third persistent-mineral source.
    expect(GDD).toMatch(/HEX INCOME BANKED: \+N MINERALS/);
    expect(GDD).not.toMatch(/mini-boss \*\*reward\*\* overlay[\s\S]{0,220}?`HexMapScene`/);
  });

  it('OUTER_LOOP Candidate D describes the report rolled into the ring map', () => {
    const surface = candidateDSurfaceSection();
    expect(surface.trim().length).toBeGreaterThan(0);
    expect(surface).toMatch(/rolled into the hex ring map/i);
    expect(surface).toMatch(/attack arrow/i);
    expect(surface).toMatch(/left-hand attack panel/i);
    // The two-tone arrows, their tooltips and the removed `PENDING ATTACK:`
    // text block are part of the candidate's surface (AH-0MXCHSUB60010V8J).
    expect(surface).toMatch(/red `PAST` attack arrow/i);
    expect(surface).toMatch(/green `INCOMING` attack arrow/i);
    expect(surface).toMatch(/tooltip/i);
    expect(surface).toMatch(/`CONTROLS` key/i);
    expect(surface).toMatch(/never a\s+`PENDING ATTACK:` text block/i);
    // The attract bot has no report step to auto-advance.
    expect(OUTER_LOOP).toMatch(/no report step to auto-advance/i);
  });

  it('documents the held-hex income rule and its balance knob (AH-0MWL8CDGN005878A)', () => {
    // README and the GDD name the income line; the GDD §8.2 economy section and
    // Candidate D describe the rule and flag `N × aggression` a balance knob,
    // where `N` is derived from the shipped constant so the docs assertion
    // cannot drift from the code (AH-0MX2GWXO0006Q7NZ).
    const ratePattern = new RegExp(
      `${HEX_INCOME_MINERALS_PER_AGGRESSION} × (its |hex )?aggression`,
      'i',
    );
    expect(README).toContain('HEX INCOME BANKED: +N MINERALS');
    expect(GDD).toMatch(/HEX INCOME BANKED: \+N MINERALS/);
    expect(GDD).toMatch(ratePattern);
    expect(GDD).toMatch(/balance knob/i);
    expect(OUTER_LOOP).toMatch(/per-tick arithmetic rule over the region's holdings/i);
    expect(OUTER_LOOP).toMatch(ratePattern);
  });

  it('README lists the failed-attack weakening line in the LAST SORTIE news', () => {
    // The announcement list names the line the map draws verbatim.
    expect(README).toContain('HEX WEAKENED: <hex> AGG <from> → <to>');
  });

  it('GDD §8.2 records the failed-attack weakening rule (next tick, floor, transient, pure)', () => {
    const section = gddFrontierTickSection();
    expect(section.trim().length).toBeGreaterThan(0);
    // The rule: exactly one point off the attack-time aggression, floor at 0.
    expect(section).toMatch(/max\(0, attackTimeAggression − 1\)/);
    expect(section).toMatch(/attack-time/i);
    expect(section).toMatch(/floor/i);
    // The promise is a next-tick reading, not persisted attrition.
    expect(section).toMatch(/following tick/i);
    // The input is transient: no payload field, no persistence-schema change.
    expect(section).toMatch(/transient/i);
    expect(section).toMatch(/no (new )?persistence-schema change/i);
    // No RNG and no wall clock keeps the seeded stream/replay exact.
    expect(section).toMatch(/no RNG/i);
    expect(section).toMatch(/no wall clock/i);
    // Assumption A1 is recorded as an accepted approximation.
    expect(section).toMatch(/accepted approximation \(assumption A1\)/i);
    // The local cap's one-tick budget departure is recorded, not glossed over.
    expect(section).toMatch(/rebalances nothing/i);
    expect(section).toMatch(/restores the ring's strength-derived budget/i);
  });

  it('GDD §8.2 documents the HEX WEAKENED news line on the rolled-in report', () => {
    const section = gddDefenceReportSection();
    expect(section).toContain('HEX WEAKENED: <hex> AGG <from> → <to>');
  });

  it('OUTER_LOOP Candidate D *States* records the shipped partial-progress rule', () => {
    const states = candidateDStatesSection();
    expect(states.trim().length).toBeGreaterThan(0);
    expect(states).toMatch(/max\(0, attackTimeAggression − 1\)/);
    expect(states).toMatch(/following tick/i);
    expect(states).toMatch(/floor/i);
    expect(states).toContain('HEX WEAKENED: <hex> AGG <from> → <to>');
    expect(states).toMatch(/restores the ring's strength-derived budget/i);
  });

  it('OUTER_LOOP Candidate D *New systems required* names the weakening in the frontier clock', () => {
    // The frontier-aggression-clock row owns the per-tick rule.
    expect(OUTER_LOOP).toMatch(
      /\| \*\*Frontier aggression clock\*\* \|[^\n]*failed-attack weakening/i,
    );
    expect(OUTER_LOOP).toMatch(
      /\| \*\*Frontier aggression clock\*\* \|[^\n]*max\(0, attackTimeAggression − 1\)/,
    );
  });

  it('GYM_PARITY records the weakened-hex rule, its floor and the line', () => {
    expect(GYM_PARITY).toMatch(/max\(0, attackTimeAggression − 1\)/);
    expect(GYM_PARITY).toMatch(/floor/i);
    expect(GYM_PARITY).toContain('HEX WEAKENED: <hex> AGG <from> → <to>');
  });

  it('README lists the strategic reinforcement line in the LAST SORTIE news', () => {
    expect(README).toContain('HEX REINFORCED: <hex> AGG <from> → <to>');
  });

  it('GDD §8.2 records the strategic reinforcement rule (selection, transfer, floor)', () => {
    const section = gddFrontierTickSection();
    expect(section.trim().length).toBeGreaterThan(0);
    // The receiver rule: most player-facing borders, tie-breaks by aggression/id.
    expect(section).toMatch(/most edges bordering player-held hexes/i);
    expect(section).toMatch(/highest aggression/i);
    expect(section).toMatch(/ascending hex id/i);
    // The shared helper, the fixed one-point transfer and the Q3 = B floor case.
    expect(section).toContain('selectReinforcedHex');
    expect(section).toMatch(/exactly one point/i);
    expect(section).toMatch(/receiver still gains one/i);
    // The transfer is gated on the cap actually removing a point (parent AC2):
    // a hex the clock already took to or below its cap transfers nothing.
    expect(section).toMatch(/actually removed a point/i);
    // No RNG / wall clock keeps the seeded stream and every replay exact.
    expect(section).toMatch(/no RNG/i);
    expect(section).toMatch(/no wall clock/i);
    // The announcement line is named.
    expect(section).toContain('HEX REINFORCED: <hex> AGG <from> → <to>');
  });

  it('GDD §8.2 documents the HEX REINFORCED news line on the rolled-in report', () => {
    const section = gddDefenceReportSection();
    expect(section).toContain('HEX REINFORCED: <hex> AGG <from> → <to>');
  });

  it('OUTER_LOOP Candidate D *States* records the shipped reinforcement rule', () => {
    const states = candidateDStatesSection();
    expect(states.trim().length).toBeGreaterThan(0);
    expect(states).toContain('selectReinforcedHex');
    expect(states).toMatch(/most\s+edges bordering player-held hexes/i);
    expect(states).toMatch(/exactly one point/i);
    expect(states).toContain('HEX REINFORCED: <hex> AGG <from> → <to>');
    expect(states).toMatch(/restores the ring's strength-derived budget/i);
    // The gate: no transfer when the loss removed no point (parent AC2).
    expect(states).toMatch(/actually removed a point/i);
  });

  it('GYM_PARITY records the strategic reinforcement rule and line', () => {
    expect(GYM_PARITY).toContain('HEX REINFORCED: <hex> AGG <from> → <to>');
    expect(GYM_PARITY).toContain('selectReinforcedHex');
    expect(GYM_PARITY).toMatch(/most edges bordering player-held hexes/i);
    expect(GYM_PARITY).toMatch(/exactly one point/i);
  });

  it('gameplay-capture documents two Hangar War capture targets and the map landing', () => {
    expect(GAMEPLAY_CAPTURE).toMatch(/The two screens are registered in/);
    // The map is named as the post-deployment capture surface.
    expect(GAMEPLAY_CAPTURE).toMatch(/lands on `HexMapScene`/);
    // The old three-screen list is gone.
    expect(GAMEPLAY_CAPTURE).not.toMatch(/`HangarScene`\/`HexMapScene`\/`DefenceReportScene`/);
  });
});

/**
 * Docs guard for the strategic AI target-selection rule (AH-0MXCHFD8W008IS7A,
 * producer clarification 2026-12-14): a telegraphed frontier wave attacks the
 * most strategic held hex — fewest player-held borders, then weakest defender,
 * then ascending id — through the shared `rankAttackTargets` helper, not a
 * uniform random draw. The rule is pinned in GDD §8.2, Candidate D,
 * `docs/GYM_PARITY.md` and the README so the docs cannot drift from the tick.
 */
describe('docs: strategic AI target selection is documented (AH-0MXCHFD8W008IS7A)', () => {
  it('GDD §8.2 documents the rankAttackTargets target-selection rule', () => {
    const section = gddFrontierTickSection();
    expect(section.trim().length).toBeGreaterThan(0);
    expect(section).toContain('rankAttackTargets');
    expect(section).toMatch(/fewest edges bordering other\s+player-held hexes/i);
    expect(section).toMatch(/weakest defending bot/i);
    expect(section).toMatch(/ascending hex id/i);
    expect(section).toMatch(/no RNG draw/i);
  });

  it('OUTER_LOOP Candidate D *States* records the strategic targeting rule', () => {
    const states = candidateDStatesSection();
    expect(states.trim().length).toBeGreaterThan(0);
    expect(states).toContain('rankAttackTargets');
    expect(states).toMatch(/fewest edges bordering other player-held hexes/i);
    expect(states).toMatch(/weakest defending bot/i);
    expect(states).toMatch(/ascending hex id/i);
    expect(states).toMatch(/no RNG draw/i);
  });

  it('OUTER_LOOP Candidate D names strategic targeting in the frontier clock row', () => {
    expect(OUTER_LOOP).toMatch(
      /\| \*\*Frontier aggression clock\*\* \|[^\n]*strategically[^\n]*rankAttackTargets/,
    );
  });

  it('GYM_PARITY records the strategic target-selection parity', () => {
    expect(GYM_PARITY).toContain('rankAttackTargets');
    expect(GYM_PARITY).toMatch(/fewest edges bordering other player-held hexes/i);
    expect(GYM_PARITY).toMatch(/weakest defending bot/i);
  });

  it('README announces the strategic AI targeting rule', () => {
    expect(README).toContain('rankAttackTargets');
    expect(README).toMatch(/fewest edges bordering other player-held hexes/i);
    expect(README).toMatch(/weakest defending bot/i);
    expect(README).toMatch(/no RNG draw/i);
  });
});
