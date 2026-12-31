/**
 * Shared live action-intensity monitor (AH-0MY90LR3S002N3FK).
 *
 * The single live sampler for the action-intensity metric (§6/§7.1): it owns
 * the sample-rate limiter, the burst-event sliding window, the EMA state and
 * the near-miss delta baseline. It is constructed independently of any
 * telemetry recorder, so both consumers get the same live sample:
 *
 * - {@link RunTelemetry} wraps it to fold `actionIntensity` into recorded
 *   ticks (the recorded series is unchanged);
 * - the shared combat core's music path samples it per tick so the live
 *   intensity is available even when telemetry is disabled (the production
 *   default).
 *
 * @module scenes/core/actionIntensityMonitor
 */

import {
  computeActionIntensity,
  DEFAULT_ACTION_INTENSITY_CONFIG,
  EventWindowAccumulator,
  type ActionIntensityConfig,
  type ActionIntensityCounts,
  type ActionIntensityEventType,
  type ActionIntensitySample,
} from './actionIntensity';

/** Milliseconds from a monotonic clock; `Date.now()` fallback for non-DOM. */
const defaultNow = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now();

/** Optional tuning/clock seams for {@link ActionIntensityMonitor}. */
export interface ActionIntensityMonitorOptions {
  /** Action-intensity config; defaults to the documented defaults (§6.6). */
  readonly config?: ActionIntensityConfig;
  /** Monotonic clock in milliseconds; overridden in tests. */
  readonly now?: () => number;
}

/** The live per-tick input to {@link ActionIntensityMonitor.sample}. */
export interface ActionIntensityMonitorInput {
  /** Live per-category counts `n_c(t)`. */
  readonly counts: ActionIntensityCounts;
  /**
   * Cumulative near-miss count. The monitor converts it into the per-sample
   * delta; omit it when the scene does not track near misses (the sample then
   * reports `nearMisses` absent, never a fabricated zero).
   */
  readonly nearMisses?: number;
}

export class ActionIntensityMonitor {
  private readonly config: ActionIntensityConfig;
  private readonly now: () => number;
  private readonly eventWindow: EventWindowAccumulator;
  private previousSmoothed: number | undefined;
  /** Cumulative near-miss count carried by the previous sample. */
  private lastNearMissCount: number | undefined;
  private runStartedAtMs: number;
  /** Clock value (ms) of the last sample, for the rate limiter. */
  private lastSampleAtMs = Number.NEGATIVE_INFINITY;
  private lastSample: ActionIntensitySample | null = null;

  constructor(options: ActionIntensityMonitorOptions = {}) {
    this.config = options.config ?? DEFAULT_ACTION_INTENSITY_CONFIG;
    this.now = options.now ?? defaultNow;
    this.eventWindow = new EventWindowAccumulator(this.config);
    this.runStartedAtMs = this.now();
  }

  /** The most recent sample, or null before the first sample of the run. */
  get latestSample(): ActionIntensitySample | null {
    return this.lastSample;
  }

  /** Clears the accumulator, EMA state and sample for a fresh run. */
  startRun(): void {
    this.eventWindow.reset();
    this.previousSmoothed = undefined;
    this.lastNearMissCount = undefined;
    this.lastSampleAtMs = Number.NEGATIVE_INFINITY;
    this.lastSample = null;
    this.runStartedAtMs = this.now();
  }

  /** Feeds a discrete burst-layer event into the sliding window. */
  observe(type: ActionIntensityEventType): void {
    this.eventWindow.push({ type, at: this.elapsedSeconds() });
  }

  /**
   * Computes a sample at most once per `1 / sampleRateHz` seconds; between
   * samples the last value is reused (the same object identity). `null` only
   * before the first sample of the run.
   */
  sample(input: ActionIntensityMonitorInput): ActionIntensitySample | null {
    const nowMs = this.now();
    // Compare in milliseconds so exact interval multiples never miss the gate
    // through floating-point second conversion.
    if (nowMs - this.lastSampleAtMs >= 1000 / this.config.sampleRateHz) {
      const elapsed = Math.max(0, (nowMs - this.runStartedAtMs) / 1000);
      const eventScore = this.eventWindow.scoreAt(elapsed);
      // The caller supplies the cumulative near-miss count; the sample records
      // the count since the previous sample. Absent stays absent.
      let nearMisses: number | undefined;
      if (input.nearMisses !== undefined) {
        const cumulative = Math.max(0, Math.floor(input.nearMisses));
        const baseline = this.lastNearMissCount ?? 0;
        nearMisses = Math.max(0, cumulative - baseline);
        this.lastNearMissCount = cumulative;
      }
      const sample = computeActionIntensity(
        {
          counts: input.counts,
          eventScore,
          previousSmoothed: this.previousSmoothed,
          ...(nearMisses !== undefined ? { nearMisses } : {}),
        },
        this.config,
      );
      this.previousSmoothed = sample.smoothed;
      this.lastSampleAtMs = nowMs;
      this.lastSample = sample;
    }
    return this.lastSample;
  }

  /** Seconds since the run started, floored at zero. */
  private elapsedSeconds(): number {
    return Math.max(0, (this.now() - this.runStartedAtMs) / 1000);
  }
}
