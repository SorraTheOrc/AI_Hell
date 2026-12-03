/**
 * Game telemetry instrumentation: per-tick state + input and discrete events
 * (AH-0MUY08VVQ007HSSH, child 3 of epic AH-0MUY089KR003F8S4).
 *
 * The generic telemetry framework (`src/telemetry`, AH-0MUY08VJ9006BHJO)
 * deliberately keeps the `state`, `input` and `payload` shapes **opaque** —
 * it owns the framed, versioned envelope, the bounded/batched pipeline and
 * the PII sanitiser. This module owns the **concrete game shape** on top of
 * it and is the single instrumentation layer shared by the shipped
 * `PlayScene` and any gym that opts in (AC4):
 *
 * - {@link buildRunTelemetryState} — a compact, versioned state vector built
 *   from the existing read-only {@link BotSnapshot} (AC1) plus the fields the
 *   snapshot does not carry (player heading, lives, invulnerability, the
 *   mineral hold and the run-scoped weapon/power-up levels).
 * - {@link serialiseTelemetryInput} — the scheme-tagged input actually
 *   applied for the tick (AC2).
 * - {@link RunTelemetry} — a thin, strictly no-op-unless-enabled wrapper over
 *   a {@link TelemetryRecorder} that names the discrete events (AC3) and
 *   tags every state/event with a concrete version (AC6).
 *
 * ## Versioning (AC6)
 *
 * Two versions are in play:
 *
 * 1. The framework's `schemaVersion` is written onto **every** record by the
 *    recorder (see `src/telemetry/schema.ts`). Consumers key migrations off
 *    it.
 * 2. {@link RUN_TELEMETRY_STATE_VERSION} / {@link RUN_TELEMETRY_EVENT_VERSION}
 *    version the **concrete** state and event payload shapes this module
 *    owns, so the payload can evolve independently of the envelope.
 *
 * The per-tick state also carries the run seed ({@link BotSnapshot.runSeed}),
 * so a single tick line is self-describing even when read out of order.
 *
 * ## Disabled by default (AC5)
 *
 * {@link RunTelemetry} checks `recorder.enabled` before doing any work, so a
 * disabled run performs only a boolean check per tick — no snapshots, no
 * serialisation, zero records. The framework's `NoopTelemetryRecorder` is
 * used when telemetry is off.
 *
 * @module scenes/core/runTelemetry
 */

import type { BotSnapshot } from '../../ai/botSnapshot';
import {
  computeActionIntensity,
  DEFAULT_ACTION_INTENSITY_CONFIG,
  EventWindowAccumulator,
  type ActionIntensityConfig,
  type ActionIntensityCounts,
  type ActionIntensityEventType,
  type ActionIntensitySample,
} from './actionIntensity';
import type { ControlInput } from '../../utils/movementModel';
import {
  NoopTelemetryRecorder,
  type RetainedWindow,
  type RetainedWindowLimits,
  type TelemetryBuildInfo,
  type TelemetryJson,
  type TelemetryRecorder,
} from '../../telemetry';

/** Concrete state-vector version (AC6); bump on a breaking shape change. */
export const RUN_TELEMETRY_STATE_VERSION = 1;

/** Concrete event-payload version (AC6); bump on a breaking shape change. */
export const RUN_TELEMETRY_EVENT_VERSION = 1;

/**
 * Every discrete event this instrumentation can emit (AC3). Exported as a
 * frozen list so consumers/tests can assert the closed set.
 */
export const RUN_TELEMETRY_EVENTS = [
  /** Run started; payload `{ v, seed }`. */
  'run_start',
  /** Run ended (win or lose); payload `{ v, won, score }`. */
  'run_end',
  /** A hit cost the ship a life; payload `{ v, lives }`. */
  'player_hit',
  /** A shield absorbed a hit (no life lost); payload `{ v }`. */
  'player_hit_absorbed',
  /** The ship ran out of lives; payload `{ v }`. */
  'player_death',
  /** An enemy/asteroid was destroyed; payload `{ v, archetype, x, y }`. */
  'enemy_killed',
  /** A power-up/weapon was collected; payload `{ v, kind, id }`. */
  'pickup',
  /** A mineral was collected into the hold; payload `{ v, total }`. */
  'mineral_collected',
  /** The hold filled and the choice opened; payload `{ v, options }`. */
  'hold_full',
  /** The hold-full choice was resolved; payload `{ v, index, id }`. */
  'choice_selected',
  /** A wave started; payload `{ v, level, waveNumber, waveCount }`. */
  'wave_start',
  /** A wave was cleared; payload `{ v, level, waveNumber }` (the now-current next wave). */
  'wave_cleared',
  /** A level was cleared; payload `{ v, level }` (the now-current next level). */
  'level_cleared',
  /** The campaign triggered the boss encounter; payload `{ v }`. */
  'boss_triggered',
  /** The boss encounter began; payload `{ v }`. */
  'boss_spawn',
  /** The boss advanced a phase; payload `{ v, phase }`. */
  'boss_phase',
  /** The boss was destroyed (victory); payload `{ v }`. */
  'boss_defeated',
] as const;

/** A discriminator from {@link RUN_TELEMETRY_EVENTS}. */
export type RunTelemetryEvent = (typeof RUN_TELEMETRY_EVENTS)[number];

/**
 * Maps the instrumentation's discrete events (AC3) to the action-intensity
 * burst-layer events (§6.2). Events with no burst-layer counterpart (e.g.
 * `wave_start`, `mineral_collected`, `hold_full`) are intentionally absent,
 * so they never inflate the metric's event score.
 */
const RUN_TELEMETRY_TO_ACTION_INTENSITY: Partial<
  Record<RunTelemetryEvent, ActionIntensityEventType>
> = {
  run_start: 'run_started',
  run_end: 'run_ended',
  player_hit: 'player_hit',
  player_death: 'life_lost',
  enemy_killed: 'enemy_killed',
  pickup: 'powerup_collected',
  wave_cleared: 'wave_clear',
  level_cleared: 'level_clear',
  boss_phase: 'boss_phase',
};

// ── Concrete state vector (AC1) ──────────────────────────────────────

/** Player fields the state vector carries (AC1: position, velocity, heading). */
export interface RunTelemetryPlayer {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  /** Ship heading in radians (0 = right, positive = clockwise). */
  readonly heading: number;
  /** Remaining lives. */
  readonly lives: number;
  /** Whether the ship is currently invulnerable after a hit. */
  readonly invulnerable: boolean;
}

/** The mineral hold (AC1: hold). */
export interface RunTelemetryHold {
  readonly minerals: number;
  readonly capacity: number;
}

/** A run-scoped level entry (AC1: levels). */
export interface RunTelemetryLevel {
  readonly id: string;
  readonly level: number;
}

/** The run-scoped weapon/power-up levels (AC1: levels). */
export interface RunTelemetryLevels {
  readonly weapons: readonly RunTelemetryLevel[];
  readonly powerUps: readonly RunTelemetryLevel[];
}

/** The versioned per-tick state vector (AC1). */
export interface RunTelemetryState {
  /** Concrete state-vector version ({@link RUN_TELEMETRY_STATE_VERSION}). */
  readonly v: number;
  /** The per-run RNG seed, so a tick is self-describing (AC6). */
  readonly runSeed: number;
  readonly player: RunTelemetryPlayer | null;
  readonly hold: RunTelemetryHold;
  readonly levels: RunTelemetryLevels;
  readonly enemies: readonly {
    readonly x: number;
    readonly y: number;
    readonly alive: boolean;
    readonly archetype: string;
  }[];
  readonly playerBullets: readonly {
    readonly x: number;
    readonly y: number;
    readonly vx: number;
    readonly vy: number;
  }[];
  readonly enemyBullets: readonly {
    readonly x: number;
    readonly y: number;
    readonly vx: number;
    readonly vy: number;
  }[];
  readonly drops: readonly {
    readonly x: number;
    readonly y: number;
    readonly type: string;
  }[];
  readonly minerals: readonly {
    readonly x: number;
    readonly y: number;
    readonly type: string;
  }[];
  readonly boss: {
    readonly x: number;
    readonly y: number;
    readonly alive: boolean;
    readonly phase: number;
  } | null;
  readonly aliveCount: number;
  readonly wave: {
    readonly active: boolean;
    readonly timeRemaining: number;
    readonly timeLimit: number;
  } | null;
  /**
   * Live per-kind explosion-VFX counts (§6.1 `enemyExplosions`,
   * `bossExplosions`, `playerExplosions`), read from the single shared VFX
   * registry (AH-0MUZQGRQR0086NP6, AC7) so a category is never double-counted.
   */
  readonly explosions: {
    readonly enemy: number;
    readonly boss: number;
    readonly player: number;
  };
  /**
   * Cumulative near misses credited this run (AH-0MX5BJWVE008B7W1). Optional;
   * absent means the recording seam predates the near-miss signal. The
   * telemetry recorder turns the cumulative count into a per-sample delta, so
   * the recorded series carries a near-miss measure, never a weighted
   * category.
   */
  readonly nearMisses?: number;
  /**
   * Per-tick action-intensity metric (§7.1 of
   * `docs/dev/action-intensity.md`).
   *
   * `null` in a freshly built state; {@link RunTelemetry.recordTick} folds in
   * the sample it computes for the tick (AH-0MUZQEDW9002KHRN, AC3). It is
   * never computed at all when telemetry is disabled.
   */
  readonly actionIntensity: ActionIntensitySample | null;
}

/**
 * The extra, non-snapshot fields the state vector carries (AC1): the read-only
 * {@link BotSnapshot} has position/velocity/enemies/etc, but not the
 * authoritative run state (lives, hold, levels) or the ship heading.
 */
export interface RunTelemetryExtras {
  readonly heading: number;
  readonly lives: number;
  readonly invulnerable: boolean;
  readonly minerals: number;
  readonly mineralCapacity: number;
  readonly weaponLevels: readonly RunTelemetryLevel[];
  readonly powerUpLevels: readonly RunTelemetryLevel[];
  /**
   * Live explosion-VFX counts from the shared registry
   * (`getExplosionVfxCounts()`, AH-0MUZQGRQR0086NP6). Optional; absent means
   * zero, so call sites that predate the registry keep working.
   */
  readonly enemyExplosions?: number;
  readonly bossExplosions?: number;
  readonly playerExplosions?: number;
  /**
   * Near misses credited so far this run (`getGrazeCount()`). Optional; absent
   * when the caller has no near-miss source, so the recorded series reports
   * the measure as absent rather than a fabricated zero.
   */
  readonly nearMisses?: number;
}

/**
 * Builds the versioned state vector from a read-only {@link BotSnapshot}
 * (AC1, reusing the existing builder) plus {@link RunTelemetryExtras}.
 *
 * Pure: it never touches the scene and returns a fresh plain-JSON object, so
 * it is directly unit-testable (AC6) and shared by the game and any gym that
 * opts in (AC4).
 *
 * @param snapshot - A snapshot from `buildBotSnapshot(scene)`.
 * @param extras - The run state the snapshot does not carry.
 */
export function buildRunTelemetryState(
  snapshot: BotSnapshot,
  extras: RunTelemetryExtras,
): RunTelemetryState {
  return {
    v: RUN_TELEMETRY_STATE_VERSION,
    runSeed: snapshot.runSeed,
    player: snapshot.player
      ? {
          x: snapshot.player.x,
          y: snapshot.player.y,
          vx: snapshot.player.vx,
          vy: snapshot.player.vy,
          heading: extras.heading,
          lives: extras.lives,
          invulnerable: extras.invulnerable,
        }
      : null,
    hold: {
      minerals: extras.minerals,
      capacity: extras.mineralCapacity,
    },
    levels: {
      weapons: copyLevels(extras.weaponLevels),
      powerUps: copyLevels(extras.powerUpLevels),
    },
    enemies: snapshot.enemies.map((enemy) => ({
      x: enemy.x,
      y: enemy.y,
      alive: enemy.alive,
      archetype: enemy.archetype,
    })),
    playerBullets: snapshot.playerBullets.map((bullet) => ({
      x: bullet.x,
      y: bullet.y,
      vx: bullet.vx,
      vy: bullet.vy,
    })),
    enemyBullets: snapshot.enemyBullets.map((bullet) => ({
      x: bullet.x,
      y: bullet.y,
      vx: bullet.vx,
      vy: bullet.vy,
    })),
    drops: snapshot.drops.map((drop) => ({
      x: drop.x,
      y: drop.y,
      type: drop.type,
    })),
    minerals: snapshot.minerals.map((mineral) => ({
      x: mineral.x,
      y: mineral.y,
      type: mineral.type,
    })),
    boss: snapshot.boss
      ? {
          x: snapshot.boss.x,
          y: snapshot.boss.y,
          alive: snapshot.boss.alive,
          phase: snapshot.boss.phase,
        }
      : null,
    aliveCount: snapshot.aliveCount,
    wave: snapshot.wave
      ? {
          active: snapshot.wave.active,
          timeRemaining: snapshot.wave.timeRemaining,
          timeLimit: snapshot.wave.timeLimit,
        }
      : null,
    explosions: {
      enemy: extras.enemyExplosions ?? 0,
      boss: extras.bossExplosions ?? 0,
      player: extras.playerExplosions ?? 0,
    },
    ...(extras.nearMisses !== undefined
      ? { nearMisses: extras.nearMisses }
      : {}),
    actionIntensity: null,
  };
}

/** Copies a run-scoped level list into fresh plain-JSON entries. */
function copyLevels(levels: readonly RunTelemetryLevel[]): RunTelemetryLevel[] {
  return levels.map((entry) => ({ id: entry.id, level: entry.level }));
}

/**
 * Derives the action-intensity per-category counts (§6.1) from the per-tick
 * state vector, reusing the registries the {@link BotSnapshot} builder copied
 * in. Asteroids are split out of the enemy list by archetype so they are not
 * double-counted at the enemy weight.
 *
 * Explosion-VFX categories are not yet exposed on the state vector — the
 * parity child (AH-0MUZQGRQR0086NP6) adds the shared registry — so they are
 * reported as zero here.
 *
 * @param state - The per-tick state vector from {@link buildRunTelemetryState}.
 */
export function actionIntensityCountsFromState(
  state: RunTelemetryState,
): ActionIntensityCounts {
  let enemies = 0;
  let asteroids = 0;
  for (const enemy of state.enemies) {
    if (!enemy.alive) continue;
    if (enemy.archetype === 'asteroid') asteroids += 1;
    else enemies += 1;
  }
  return {
    playerBullets: state.playerBullets.length,
    enemyBullets: state.enemyBullets.length,
    enemies,
    asteroids,
    drops: state.drops.length,
    enemyExplosions: state.explosions.enemy,
    bossExplosions: state.explosions.boss,
    playerExplosions: state.explosions.player,
    bosses: state.boss?.alive ? 1 : 0,
  };
}

// ── Input serialisation (AC2) ────────────────────────────────────────

/**
 * Serialises the control input actually applied for the tick into plain JSON
 * (AC2). The shape is tagged with its control scheme, so a recorded run is
 * self-describing across the Asteroids and 4-directional schemes; `null`
 * (no player / no input) is recorded as JSON `null`.
 *
 * @param input - The input the ship flew with this tick.
 */
export function serialiseTelemetryInput(input: ControlInput | null): TelemetryJson {
  if (!input) return null;
  if ('forward' in input) {
    return {
      scheme: 'asteroids',
      forward: input.forward,
      turnLeft: input.turnLeft,
      turnRight: input.turnRight,
    };
  }
  return {
    scheme: 'fourDirectional',
    up: input.up,
    down: input.down,
    left: input.left,
    right: input.right,
  };
}

// ── RunTelemetry wrapper (AC2–AC6) ───────────────────────────────────

/** Milliseconds from a monotonic clock; `Date.now()` fallback for non-DOM. */
const defaultNow = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now();

/** Optional tuning/clock seams for {@link RunTelemetry}. */
export interface RunTelemetryOptions {
  /** Action-intensity config; defaults to the documented defaults (§6.6). */
  readonly config?: ActionIntensityConfig;
  /** Monotonic clock in milliseconds; overridden in tests. */
  readonly now?: () => number;
  /**
   * Wall clock in epoch milliseconds, used for the run header's `startedAt` and
   * the dev streaming run key; defaults to `Date.now`.
   */
  readonly wallClock?: () => number;
}

/**
 * The identity the run header carries (AH-0MW6NI6BW003RJWH). The dev streaming
 * uploader derives its run key from these two values, so a run's parts can
 * never be mixed into another run's session file.
 */
export interface RunTelemetryIdentity {
  /** The per-run RNG seed. */
  readonly runSeed: number;
  /** The run's start timestamp, epoch ms (the value written to the header). */
  readonly startedAt: number;
}

/**
 * The instrumentation wrapper over a {@link TelemetryRecorder}. It names the
 * discrete events (AC3), tags every payload with
 * {@link RUN_TELEMETRY_EVENT_VERSION} and short-circuits to a strict no-op
 * when the recorder is disabled (AC5).
 *
 * It also owns the per-run action-intensity metric (AH-0MUZQEDW9002KHRN,
 * AC3/AC4): it observes the discrete events it records, computes a sample from
 * the tick state's own registries at the configured sample rate, and folds it
 * into `state.actionIntensity` before the recorder sees the tick.
 */
export class RunTelemetry {
  /**
   * @param recorder - The framework recorder. Pass a disabled recorder
   *   (e.g. `NoopTelemetryRecorder`) to make every method a no-op.
   * @param options - Optional action-intensity tuning and clock seam; tests
   *   override these, production uses the documented defaults.
   */
  constructor(
    private readonly recorder: TelemetryRecorder,
    options: RunTelemetryOptions = {},
  ) {
    this.actionIntensityConfig =
      options.config ?? DEFAULT_ACTION_INTENSITY_CONFIG;
    this.now = options.now ?? defaultNow;
    this.wallClock = options.wallClock ?? (() => Date.now());
    this.eventWindow = new EventWindowAccumulator(this.actionIntensityConfig);
    this.runStartedAtMs = this.now();
  }

  private readonly actionIntensityConfig: ActionIntensityConfig;
  private readonly now: () => number;
  private readonly wallClock: () => number;
  private runIdentityValue: RunTelemetryIdentity | null = null;
  private readonly eventWindow: EventWindowAccumulator;
  private previousSmoothed: number | undefined;
  /**
   * Cumulative near-miss count carried by the previous sample, so the sample's
   * `nearMisses` is the count since the previous sample (AH-0MX5BJWVE008B7W1).
   * `undefined` until the first sample carries the field.
   */
  private lastNearMissCount: number | undefined;
  private runStartedAtMs: number;
  private lastSampleAtSeconds = Number.NEGATIVE_INFINITY;
  private lastSample: ActionIntensitySample | null = null;

  /** A run telemetry instance with recording disabled (strict no-op). */
  static noop(): RunTelemetry {
    return new RunTelemetry(new NoopTelemetryRecorder());
  }

  /** `false` when the underlying recorder is disabled (AC5). */
  get enabled(): boolean {
    return this.recorder.enabled;
  }

  /**
   * The current run's identity (seed + start time), or `null` before
   * {@link startRun}. The dev streaming uploader derives its run key from it,
   * so the key always matches the run header that is actually stored
   * (AH-0MW6NI6BW003RJWH).
   */
  get runIdentity(): RunTelemetryIdentity | null {
    return this.runIdentityValue;
  }

  /**
   * The current run's buffered NDJSON content (the dev sink's in-memory
   * buffer), or `null` when the recorder buffers nothing. Used by the run-end
   * upload and by the dev-gated `window.__aiHellTelemetry` accessor
   * (AH-0MVIRYGD1000JVY3).
   */
  readBuffer(): string | null {
    return this.recorder.readBuffer();
  }

  /**
   * The current run's buffered size in UTF-8 bytes, measured without building
   * the buffer (AH-0MW2DC20A007TAVY, AC1); `null` when nothing is
   * byte-metered. The run-end whole-file upload refuses an over-cap run from
   * this number, so a payload that would be discarded is never serialised.
   */
  readByteLength(): number | null {
    return this.recorder.readByteLength();
  }

  /**
   * Reads a bounded window of the dev sink's retained buffer from an absolute
   * record offset (AH-0MWDGPZL8005QU13), or `null` when the recorder retains
   * no windowed buffer. The streaming uploader uses this instead of reading
   * and re-joining the whole buffer, so an over-cap backlog never reaches a
   * whole-buffer `linesToNdjson` join.
   */
  readWindow(fromRecord: number, limits?: RetainedWindowLimits): RetainedWindow | null {
    return this.recorder.readWindow(fromRecord, limits);
  }

  /**
   * Marks records below `absoluteCount` as confirmed/finally-skipped, so the
   * dev sink's retention cap drops them first (AH-0MWDGPZL8005QU13).
   */
  dropConfirmed(absoluteCount: number): void {
    this.recorder.dropConfirmed(absoluteCount);
  }

  /**
   * Starts the run: writes the run header (seed + build) and a `run_start`
   * event (AC3, AC6). A no-op when disabled.
   *
   * @param runSeed - The run's RNG seed.
   * @param build - Optional build metadata override.
   */
  startRun(runSeed: number, build?: Partial<TelemetryBuildInfo>): void {
    if (!this.enabled) return;
    this.resetActionIntensity();
    // One wall-clock read feeds both the stored run header and the streaming
    // run key, so the two can never disagree (AH-0MW6NI6BW003RJWH).
    const startedAt = this.wallClock();
    this.recorder.startRun({ runSeed, build, startedAt });
    this.runIdentityValue = { runSeed, startedAt };
    this.recordEvent('run_start', { seed: runSeed });
  }

  /**
   * Records the per-tick state + applied input (AC1/AC2), folding in the
   * action-intensity sample computed for the tick (§7.1; AC3). The metric
   * reuses the state's own registries and the discrete events observed since
   * the run started and is sampled at the configured rate (§6.5). A strict
   * no-op when disabled: no sample is computed and no record is written.
   */
  recordTick(state: RunTelemetryState, input: TelemetryJson): void {
    if (!this.enabled) return;
    this.recorder.recordTick(
      { ...state, actionIntensity: this.sampleActionIntensity(state) },
      input,
    );
  }

  /** Records a hit that cost a life. */
  playerHit(lives: number): void {
    this.recordEvent('player_hit', { lives });
  }

  /** Records a hit fully absorbed by a shield (no life lost). */
  playerHitAbsorbed(): void {
    this.recordEvent('player_hit_absorbed', {});
  }

  /** Records the ship running out of lives. */
  playerDeath(): void {
    this.recordEvent('player_death', {});
  }

  /** Records a destroyed enemy/asteroid. */
  enemyKilled(archetype: string, x: number, y: number): void {
    this.recordEvent('enemy_killed', { archetype, x, y });
  }

  /** Records a power-up/weapon pickup (AC3: pickups). */
  pickup(kind: 'powerUp' | 'weapon', id: string): void {
    this.recordEvent('pickup', { kind, id });
  }

  /** Records a mineral added to the hold. */
  mineralCollected(total: number): void {
    this.recordEvent('mineral_collected', { total });
  }

  /** Records the hold filling and the choice opening (AC3). */
  holdFull(options: readonly string[]): void {
    this.recordEvent('hold_full', { options: [...options] });
  }

  /** Records the hold-full choice resolution (AC3). */
  choiceSelected(index: number, id: string): void {
    this.recordEvent('choice_selected', { index, id });
  }

  /** Records a wave starting. */
  waveStart(level: number, waveNumber: number, waveCount: number): void {
    this.recordEvent('wave_start', { level, waveNumber, waveCount });
  }

  /**
   * Records a wave being cleared. `level`/`waveNumber` are read after the
   * WaveManager has advanced, i.e. they identify the now-current (next) wave.
   */
  waveCleared(level: number, waveNumber: number): void {
    this.recordEvent('wave_cleared', { level, waveNumber });
  }

  /**
   * Records a level being cleared. `level` is read after the WaveManager has
   * advanced, i.e. it identifies the now-current (next) level.
   */
  levelCleared(level: number): void {
    this.recordEvent('level_cleared', { level });
  }

  /** Records the campaign triggering the boss encounter. */
  bossTriggered(): void {
    this.recordEvent('boss_triggered', {});
  }

  /** Records the boss spawning. */
  bossSpawn(): void {
    this.recordEvent('boss_spawn', {});
  }

  /** Records a boss phase advance. */
  bossPhase(phase: number): void {
    this.recordEvent('boss_phase', { phase });
  }

  /** Records the boss being destroyed (victory). */
  bossDefeated(): void {
    this.recordEvent('boss_defeated', {});
  }

  /** Records the run ending (AC3: win/lose). */
  runEnd(won: boolean, score: number): void {
    this.recordEvent('run_end', { won, score });
  }

  /** Drains the recorder's buffer and awaits its sink. No-op if disabled. */
  async flush(): Promise<void> {
    if (!this.enabled) return;
    await this.recorder.flush();
  }

  /**
   * Records one discrete event with the concrete event version prepended. A
   * no-op when disabled, so event call sites need no guard.
   */
  private recordEvent(
    event: RunTelemetryEvent,
    payload: Record<string, TelemetryJson>,
  ): void {
    if (!this.enabled) return;
    this.recorder.recordEvent(event, {
      v: RUN_TELEMETRY_EVENT_VERSION,
      ...payload,
    });
    this.observeActionIntensityEvent(event);
  }

  /**
   * Computes the action-intensity sample for a tick, reusing the EMA state
   * from the previous sample. Computed at most once per
   * `1 / sampleRateHz` seconds so the recorded series matches §6.5; between
   * samples the last value is reused. `null` only before the first sample.
   */
  private sampleActionIntensity(
    state: RunTelemetryState,
  ): ActionIntensitySample | null {
    const elapsed = this.elapsedSeconds();
    if (
      elapsed - this.lastSampleAtSeconds >=
      1 / this.actionIntensityConfig.sampleRateHz
    ) {
      const eventScore = this.eventWindow.scoreAt(elapsed);
      // The state carries the cumulative near-miss count; the sample records
      // the count since the previous sample, so summing a window's samples
      // yields its near-miss density. Absent stays absent (never a fake zero).
      let nearMisses: number | undefined;
      if (state.nearMisses !== undefined) {
        const cumulative = Math.max(0, Math.floor(state.nearMisses));
        const baseline = this.lastNearMissCount ?? 0;
        nearMisses = Math.max(0, cumulative - baseline);
        this.lastNearMissCount = cumulative;
      }
      const sample = computeActionIntensity(
        {
          counts: actionIntensityCountsFromState(state),
          eventScore,
          previousSmoothed: this.previousSmoothed,
          ...(nearMisses !== undefined ? { nearMisses } : {}),
        },
        this.actionIntensityConfig,
      );
      this.previousSmoothed = sample.smoothed;
      this.lastSampleAtSeconds = elapsed;
      this.lastSample = sample;
    }
    return this.lastSample;
  }

  /**
   * Feeds a discrete telemetry event into the burst-layer window when it maps
   * to an action-intensity event (AC4). Events are stamped with the current
   * run-relative time so the window shares the clock used for the samples.
   */
  private observeActionIntensityEvent(event: RunTelemetryEvent): void {
    const type = RUN_TELEMETRY_TO_ACTION_INTENSITY[event];
    if (!type) return;
    this.eventWindow.push({ type, at: this.elapsedSeconds() });
  }

  /** Seconds since the run header was written, floored at zero. */
  private elapsedSeconds(): number {
    return Math.max(0, (this.now() - this.runStartedAtMs) / 1000);
  }

  /** Clears the action-intensity accumulator and EMA state for a new run. */
  private resetActionIntensity(): void {
    this.eventWindow.reset();
    this.previousSmoothed = undefined;
    this.lastNearMissCount = undefined;
    this.lastSampleAtSeconds = Number.NEGATIVE_INFINITY;
    this.lastSample = null;
    this.runStartedAtMs = this.now();
  }
}
