/**
 * Type declarations for the dependency-free `scripts/bot-churn.mjs` shell
 * (AH-0MWXMI93200916Z7 · AC1/AC6). The implementation is plain JS so the CLI
 * runs under Node without a TypeScript loader; these declarations let the
 * TypeScript test suite type-check against it.
 */

export interface ParsedBotChurnArgs {
  /** Seeds `1..seeds`. */
  seeds: number;
  /** Ticks per run; `null` → the batch campaign window (18 000). */
  ticks: number | null;
  /** Fly the pre-change arm through the two kill switches. */
  preChange: boolean;
  /** Compare against a saved `churn-report.json` instead of running. */
  compare: string | null;
  /** Directory to write `churn-report.json` into, or `null`. */
  out: string | null;
  json: boolean;
  help: boolean;
}

/** One counter family's pooled figures (subset of the core's report shape). */
export interface BotChurnPooledLike {
  readonly collection: {
    readonly powerUps: number;
    readonly enemiesDestroyed: number;
    readonly avoidableHits: number;
    readonly minerals: number;
    readonly mineralsPerMinute: number;
  };
  readonly purposefulness: {
    readonly goalSwitchRate: number;
    readonly meanHoldSeconds: number;
    readonly goalSwitches: number;
  };
  readonly turnChurn: {
    readonly turnDutyCycle: number;
    readonly turnFlips: number;
    readonly turnReversals: number;
    readonly forwardToggles: number;
    readonly reversePresses: number;
  };
}

/** The report shape the shell writes and compares. */
export interface BotChurnReportLike {
  readonly seeds: readonly number[];
  readonly ticks: number;
  readonly dt: number;
  readonly runs: readonly unknown[];
  readonly pooled: BotChurnPooledLike;
}

/** One AC6 counter that regressed (shape of the core's `churnRegressions`). */
export interface BotChurnRegressionLike {
  readonly group: 'collection' | 'purposefulness' | 'turnChurn';
  readonly key: string;
  readonly baseline: number;
  readonly candidate: number;
}

export const USAGE: string;

export function parseBotChurnArgs(argv?: string[]): ParsedBotChurnArgs;
export function formatBotChurnTable(
  report: BotChurnReportLike,
  armLabel: string,
): string;
export function compareBotChurnReports(
  baselineReport: BotChurnReportLike,
  candidateReport: BotChurnReportLike,
  regressionsOf: (
    baseline: BotChurnPooledLike,
    candidate: BotChurnPooledLike,
  ) => BotChurnRegressionLike[],
): { regressions: BotChurnRegressionLike[] };
export function main(argv: string[]): Promise<number>;
