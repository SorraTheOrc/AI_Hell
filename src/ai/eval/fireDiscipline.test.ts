/**
 * Fire-discipline A/B tests (AH-0MWPOET5A002IPTP · fire-discipline
 * remediation, reframed by AH-0MX5DHSYB004ZYXR).
 *
 * The producer's original rejection was behavioural: the bot "will sometimes
 * appear to be firing at nothing". AH-0MX5DHSYB004ZYXR reverses the shipped
 * default — the fire-discipline gate is now the opt-in bot-tuning field
 * `fireDisciplineEnabled` (off by default), so the bot fires like a player.
 *
 * These tests still make both postures a number by flying the same documented
 * scenario matrix twice — the shipped default (gate off, fire like a player)
 * and the opt-in discipline (gate on) — and pin that the gate-on arm is
 * provably quiet without losing hits. The gate-off arm is now the accepted
 * trade-off (shots into empty space while the bot repositions), not a defect.
 * The recorded before/after shots-fired / hit-rate / shots-at-nothing numbers
 * live in `docs/BOT_FRAMEWORK.md` §9.14.
 */
import { describe, expect, it } from 'vitest';
import { runFireDiscipline, type FireDisciplineReport } from './aimAccuracy';

/**
 * The matrix is the aim-accuracy scenario set (5 classes × 3 seeds), flown
 * twice (gate off and on). It runs the live competent brain, the real governor
 * and the arena's ship physics, so it is a measured comparison rather than a
 * unit mock — hence the generous budget, matching the sibling accuracy harness.
 */
const report: FireDisciplineReport = runFireDiscipline();

describe('fire discipline A/B (AH-0MWPOET5A002IPTP)', () => {
  it('fires nothing at nothing when the gate is on', () => {
    for (const row of report.rows) {
      expect(
        row.gated.shotsAtNothing,
        `${row.movementClass}: gated arm fired at nothing`,
      ).toBe(0);
    }
    expect(report.gated.shotsAtNothing).toBe(0);
  });

  it('the shipped default (gate off) fires at nothing — the accepted trade-off', () => {
    // The full matrix must show the default posture firing off-target somewhere
    // (a player holding the trigger does exactly this while repositioning).
    expect(
      report.ungated.shotsAtNothing,
      'the shipped fire-like-a-player default should fire off-target somewhere',
    ).toBeGreaterThan(0);
  });

  it('the gate only removes shots, never adds them', () => {
    for (const row of report.rows) {
      expect(row.gated.shotsFired).toBeLessThanOrEqual(row.ungated.shotsFired);
    }
    expect(report.gated.shotsFired).toBeLessThanOrEqual(
      report.ungated.shotsFired,
    );
  });

  it('the gate does not cost hits (hit rate is not worse)', () => {
    // Every gated-away shot had no live body in reach on its line, so it could
    // not have connected with the body it was aimed at. The measured gate must
    // therefore keep at least the ungated hit rate.
    expect(
      report.gated.hitRate,
      `gated ${report.gated.hitRate} vs ungated ${report.ungated.hitRate}`,
    ).toBeGreaterThanOrEqual(report.ungated.hitRate);
  }, 900_000);

  it('is deterministic across two runs', () => {
    const repeated = runFireDiscipline();
    expect(repeated).toEqual(report);
  }, 1_800_000);
});
