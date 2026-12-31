/**
 * Hermetic tests for the churn-measurement shell
 * (AH-0MWXMI93200916Z7 · AC1/AC6). The arena/SSR pipeline is not booted here;
 * only the argument parsing, the table renderer and the same-sweep guard are
 * exercised.
 *
 * @vitest-environment node
 */

import { describe, expect, it } from 'vitest';

import {
  compareBotChurnReports,
  formatBotChurnTable,
  parseBotChurnArgs,
  type BotChurnRegressionLike,
} from './bot-churn.mjs';

/** A minimal report fixture with recognisable figures. */
function report(overrides = {}) {
  return {
    seeds: [1, 2, 3],
    ticks: 18_000,
    dt: 1 / 60,
    runs: [
      {
        seed: 1,
        collection: { powerUps: 25, enemiesDestroyed: 263, avoidableHits: 0, minerals: 469, mineralsPerMinute: 93.8 },
        purposefulness: { goalSwitchRate: 0.07, meanHoldSeconds: 13.6, goalSwitches: 21 },
        turnChurn: {
          turnDutyCycle: 0.64, turnFlips: 19, turnReversals: 190, forwardToggles: 713,
          reversePresses: 0, turnPresses: 520, turnPressMeanSeconds: 0.35,
          turnPressMinSeconds: 0.02, shortTurnPresses: 40, shortTurnPressThresholdMs: 100,
        },
      },
    ],
    pooled: {
      collection: { powerUps: 23.67, enemiesDestroyed: 234.33, avoidableHits: 0, minerals: 404.67, mineralsPerMinute: 80.94 },
      purposefulness: { goalSwitchRate: 0.07, meanHoldSeconds: 13.8, goalSwitches: 21.33 },
      turnChurn: { turnDutyCycle: 0.64, turnFlips: 19.33, turnReversals: 153.33, forwardToggles: 747, reversePresses: 0 },
      press: { turnPresses: 500, turnPressMeanSeconds: 0.4, turnPressMinSeconds: 0.15, turnShortPresses: 0 },
    },
    ...overrides,
  };
}

describe('parseBotChurnArgs', () => {
  it('applies the documented defaults', () => {
    expect(parseBotChurnArgs([])).toEqual({
      seeds: 3,
      ticks: null,
      preChange: false,
      tunables: {},
      compare: null,
      humanPreset: null,
      preset: null,
      waveClock: false,
      out: null,
      json: false,
      help: false,
    });
  });

  it('parses the documented flags', () => {
    expect(
      parseBotChurnArgs([
        '--seeds', '5',
        '--ticks', '900',
        '--pre-change',
        '--tunable', 'onRouteDiversionWeight=0',
        '--preset', 'Default',
        '--wave-clock',
        '--out', 'eval-output/churn',
        '--json',
      ]),
    ).toMatchObject({
      seeds: 5,
      ticks: 900,
      preChange: true,
      tunables: { onRouteDiversionWeight: 0 },
      preset: 'Default',
      waveClock: true,
      out: 'eval-output/churn',
      json: true,
    });
    expect(parseBotChurnArgs(['--compare', 'base/churn-report.json'])).toMatchObject({
      compare: 'base/churn-report.json',
    });
  });

  it('rejects invalid input', () => {
    expect(() => parseBotChurnArgs(['--seeds', '0'])).toThrow('--seeds');
    expect(() => parseBotChurnArgs(['--ticks', '1.5'])).toThrow('--ticks');
    expect(() => parseBotChurnArgs(['--unknown'])).toThrow('Unknown option');
    expect(() => parseBotChurnArgs(['--seeds'])).toThrow('requires a value');
    expect(() => parseBotChurnArgs(['--tunable', 'onRouteDiversionWeight'])).toThrow(
      '--tunable',
    );
    expect(() => parseBotChurnArgs(['--tunable', '=1'])).toThrow('--tunable');
    expect(() => parseBotChurnArgs(['--tunable', 'x=abc'])).toThrow('--tunable');
  });
});

describe('formatBotChurnTable', () => {
  it('renders every AC6 counter and the seed rows', () => {
    const table = formatBotChurnTable(report(), 'shipped');
    expect(table).toContain('Churn report — shipped — seeds 1,2,3 × 18000 ticks');
    expect(table).toContain('power-ups            23.67');
    expect(table).toContain('minerals / minute    80.94');
    expect(table).toContain('goal switch rate     0.07');
    expect(table).toContain('mean hold (s)        13.8');
    expect(table).toContain('turn duty cycle      0.64');
    expect(table).toContain('turn reversals       153.33');
    expect(table).toContain('forward toggles      747');
    expect(table).toContain('reverse presses      0');
    expect(table).toContain('turn presses         500');
    expect(table).toContain('mean press (s)       0.4');
    expect(table).toContain('shortest press (s)   0.15');
    expect(table).toContain('short presses        0');
    expect(table).toContain('seed 1: powerUps 25');
  });
});

describe('compareBotChurnReports', () => {
  /** The injected comparator shape (the SSR core's `churnRegressions`). */
  const regressionsOf = (): BotChurnRegressionLike[] => [
    { group: 'turnChurn', key: 'turnReversals', baseline: 100, candidate: 200 },
  ];

  it('refuses to compare different sweeps', () => {
    expect(() =>
      compareBotChurnReports(report(), report({ ticks: 900 }), regressionsOf),
    ).toThrow('different sweeps: ticks');
    expect(() =>
      compareBotChurnReports(report(), report({ seeds: [1, 2] }), regressionsOf),
    ).toThrow('different sweeps: seeds');
  });

  it('returns the regression list for a comparable sweep', () => {
    const { regressions } = compareBotChurnReports(report(), report(), regressionsOf);
    expect(regressions).toHaveLength(1);
    expect(regressions[0].key).toBe('turnReversals');
  });
});
