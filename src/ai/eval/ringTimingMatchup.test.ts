/**
 * Ring-timing harness: the hex matchup model (AH-0MXHFY230007CTR8).
 *
 * The ring-timing chain plays each hex as a one-level deployment through the
 * headless arena. These tests pin the chain's half of the matchup model:
 *
 * - every deployment request carries the fought hex's authored
 *   `strengths`/`weaknesses` (so the arena never has to guess the hex);
 * - the deployment record (and therefore the JSON baseline artifact) carries
 *   the matchup verdict counts the arena reported, and omits the field when
 *   the runner reported none (a fake runner keeps the old shape);
 * - the text report says which matchups were modelled and how each verdict
 *   was charged;
 * - the shipped arena runner forwards the matchup config end-to-end: the same
 *   deployment measured with a resistor hex differs from the neutral one.
 */

import { describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 300000 });

import {
  RING_DEPLOYMENT_TICKS,
  createArenaDeploymentRunner,
  formatRingTimingReport,
  incomeDivergenceProbeRequest,
  ringTimingHexes,
  simulateRingTiming,
} from './ringTiming';
import type {
  RingDeploymentRequest,
  RingDeploymentRunner,
  RingTimingReport,
} from './ringTiming';
import { loadBalanceConfig } from './balanceConfig';

/** Records every request a simulated ring sends to its runner. */
function recordingRunner(
  result: Partial<Awaited<ReturnType<RingDeploymentRunner>>> = {},
): { runner: RingDeploymentRunner; requests: RingDeploymentRequest[] } {
  const requests: RingDeploymentRequest[] = [];
  const runner: RingDeploymentRunner = (request) => {
    requests.push(request);
    return { seconds: 300, captured: true, minerals: 18, hits: 0, ...result };
  };
  return { runner, requests };
}

describe('ring timing: the hex matchup model (AH-0MXHFY230007CTR8)', () => {
  it('passes the fought hex authored strengths/weaknesses on every deployment request', () => {
    const { runner, requests } = recordingRunner({
      matchups: { effective: 2, resisted: 3, neutral: 4 },
    });
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      runDeployment: runner,
    });
    expect(requests).toHaveLength(6);
    for (const request of requests) {
      expect(request.hexMatchup).toBeDefined();
      expect(Array.isArray(request.hexMatchup!.strengths)).toBe(true);
      expect(Array.isArray(request.hexMatchup!.weaknesses)).toBe(true);
      // The request carries the hex's authored lists, not an invention.
      const hex = reportHex(report, request.hexId);
      expect(request.hexMatchup!.strengths).toEqual(hex.strengths);
      expect(request.hexMatchup!.weaknesses).toEqual(hex.weaknesses);
    }
  });

  it('records the matchup counts the runner reported and omits them when it reported none', () => {
    const withCounts = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      runDeployment: recordingRunner({
        matchups: { effective: 2, resisted: 3, neutral: 4 },
      }).runner,
    });
    expect(withCounts.runs[0].deployments[0].matchups).toEqual({
      effective: 2,
      resisted: 3,
      neutral: 4,
    });

    const withoutCounts = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      runDeployment: recordingRunner().runner,
    });
    expect('matchups' in withoutCounts.runs[0].deployments[0]).toBe(false);
  });

  it('reports the matchups it modelled in the text report', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      runDeployment: recordingRunner({
        matchups: { effective: 2, resisted: 3, neutral: 4 },
      }).runner,
    });
    const text = formatRingTimingReport(report);
    // Six deployments per seed, each reporting the fake counts (6 × 2, 6 × 3,
    // 6 × 4) plus the distinct authored matchup names of the ring's hexes.
    expect(text).toContain('matchups');
    expect(text).toMatch(/12 effective/);
    expect(text).toMatch(/18 resisted/);
    expect(text).toMatch(/24 neutral/);
    const authored = ringMatchupNames(report);
    for (const name of authored.strengths) {
      expect(text).toContain(name);
    }
  });

  it('the divergence probe request carries the ring opener hex authored matchups', () => {
    const request = incomeDivergenceProbeRequest(1, { ticks: 5 });
    expect(request.hexMatchup).toBeDefined();
    expect(request.hexMatchup!.strengths).toEqual(expect.any(Array));
    expect(request.hexMatchup!.weaknesses).toEqual(expect.any(Array));
    // The opener's authored lists: the probe sorts weakest aggression first.
    expect(
      request.hexMatchup!.strengths.length +
        request.hexMatchup!.weaknesses.length,
    ).toBeGreaterThan(0);
  });

  it('the shipped arena runner forwards the matchup into the arena: a resistor hex measures differently', () => {
    // One real sortie on the ring-1 opener, measured neutral vs with the
    // always-mounted cannon resisted. A forwarder that dropped `hexMatchup`
    // would return byte-identical runs.
    const base = incomeDivergenceProbeRequest(1, {
      seed: 1,
      ticks: RING_DEPLOYMENT_TICKS,
      dt: 1 / 60,
      balance: loadBalanceConfig(),
    });
    const runner = createArenaDeploymentRunner();
    const neutral = runner({
      ...base,
      hexMatchup: { strengths: [], weaknesses: [] },
    });
    const resisted = runner({
      ...base,
      hexMatchup: { strengths: ['cannon'], weaknesses: [] },
    });
    expect(neutral.matchups).toBeDefined();
    expect(neutral.matchups!.neutral).toBeGreaterThan(0);
    expect(resisted.matchups!.resisted).toBeGreaterThan(0);
    expect(resisted.matchups!.effective).toBe(0);
    // Same seed, same loadout, same sortie: only the matchup differs.
    expect(
      resisted.seconds !== neutral.seconds ||
        resisted.captured !== neutral.captured ||
        resisted.minerals !== neutral.minerals,
    ).toBe(true);
  });
});

/** The authored hex the simulated report played for `hexId`. */
function reportHex(report: RingTimingReport, hexId: string) {
  return ringTimingHexOf(report.ringIndex, hexId);
}

/** Finds a generated hex by id through the ring's authored definitions. */
function ringTimingHexOf(ringIndex: number, hexId: string) {
  const hex = ringTimingHexes(ringIndex).find((entry) => entry.id === hexId);
  if (!hex) throw new Error(`no generated hex ${hexId} in ring ${ringIndex}`);
  return hex;
}

/** Every distinct authored matchup name across the played hexes. */
function ringMatchupNames(report: RingTimingReport): {
  strengths: Set<string>;
  weaknesses: Set<string>;
} {
  const strengths = new Set<string>();
  const weaknesses = new Set<string>();
  for (const run of report.runs) {
    for (const deployment of run.deployments) {
      const hex = ringTimingHexOf(report.ringIndex, deployment.hexId);
      for (const entry of hex.strengths) strengths.add(entry);
      for (const entry of hex.weaknesses) weaknesses.add(entry);
    }
  }
  return { strengths, weaknesses };
}
