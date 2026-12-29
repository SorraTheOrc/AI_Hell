/**
 * Tests for the telemetry recorder (AH-0MUY08VJ9006BHJO, AC4/AC6).
 *
 * These exercise the observable pipeline behaviour: the run header carries
 * the seed/schema/build, records round-trip through the JSONL sink, the ring
 * buffer stays bounded, batch flushing is serialised but non-blocking, ticks
 * are sampled, and payloads are redacted before reaching the sink.
 */

import { describe, expect, it } from 'vitest';

import type { TelemetryConfig } from './config';
import { TELEMETRY_REDACTED, sanitiseTelemetryValue } from './redact';
import {
  BufferedTelemetryRecorder,
  DEFAULT_TELEMETRY_BUILD,
  createTelemetryRecorder,
} from './recorder';
import {
  TELEMETRY_SCHEMA_VERSION,
  isTelemetryRecord,
  type TelemetryRecord,
} from './schema';
import { createMemoryLineWriter, type TelemetrySink } from './sinks';

/** A sink that records the batches it receives. */
class CapturingSink implements TelemetrySink {
  readonly name = 'capture';
  readonly batches: TelemetryRecord[][] = [];

  get records(): TelemetryRecord[] {
    return this.batches.flat();
  }

  async write(records: readonly TelemetryRecord[]): Promise<void> {
    this.batches.push([...records]);
  }
}

/** An enabled config; individual tests override what they exercise. */
function enabledConfig(overrides: Partial<TelemetryConfig> = {}): TelemetryConfig {
  return {
    enabled: true,
    consent: false,
    sink: 'jsonl',
    production: false,
    endpoint: undefined,
    sampleRate: 1,
    bufferCapacity: 16,
    batchSize: 4,
    devCollection: false,
    recording: true,
    maxRetainedMessageBytes: 16 * 1024 * 1024,
    ...overrides,
  };
}

describe('telemetry recorder — disabled is a strict no-op (AC3/AC6)', () => {
  it('records and flushes nothing when recording is disabled', async () => {
    const writer = createMemoryLineWriter();
    const recorder = createTelemetryRecorder(
      enabledConfig({ enabled: false, recording: false, sink: 'none' }),
      { lineWriter: writer },
    );

    recorder.startRun({ runSeed: 1 });
    recorder.recordTick({ x: 1 }, { thrust: true });
    recorder.recordEvent('enemy_killed');
    await recorder.flush();
    await recorder.close();

    expect(recorder.enabled).toBe(false);
    expect(writer.lines).toEqual([]);
    expect(recorder.stats).toEqual({
      recorded: 0,
      dropped: 0,
      skipped: 0,
      flushedBatches: 0,
      flushedRecords: 0,
      failedBatches: 0,
    });
  });
});

describe('telemetry recorder — run header and schema version (AC1/AC6)', () => {
  it('writes a run header carrying seed, schema version and build', async () => {
    const sink = new CapturingSink();
    const recorder = createTelemetryRecorder(enabledConfig(), { sink, now: () => 1234 });

    recorder.startRun({ runSeed: 99, build: { commit: 'deadbeef' } });
    recorder.recordTick({ player: { x: 1, y: 2 } }, { thrust: true });
    await recorder.flush();

    expect(sink.records[0]).toEqual({
      kind: 'run_header',
      schemaVersion: TELEMETRY_SCHEMA_VERSION,
      runSeed: 99,
      build: { appVersion: DEFAULT_TELEMETRY_BUILD.appVersion, commit: 'deadbeef' },
      startedAt: 1234,
    });
    expect(sink.records[1]).toMatchObject({
      kind: 'tick',
      schemaVersion: TELEMETRY_SCHEMA_VERSION,
      tick: 0,
      state: { player: { x: 1, y: 2 } },
      input: { thrust: true },
      // The tick's own wall clock (epoch ms) — the series exporter derives its
      // `t` axis from it (AH-0MVFI5OQN008XGBV).
      recordedAt: 1234,
    });
  });

  it('stamps each tick with its own wall-clock time', async () => {
    const sink = new CapturingSink();
    let clock = 5_000;
    const recorder = createTelemetryRecorder(enabledConfig(), {
      sink,
      now: () => clock,
    });

    recorder.startRun({ runSeed: 1 });
    recorder.recordTick({}, {});
    clock = 5_120;
    recorder.recordTick({}, {});
    await recorder.flush();

    const ticks = sink.records.filter((record) => record.kind === 'tick');
    expect(ticks.map((record) => record.recordedAt)).toEqual([5_000, 5_120]);
    expect(sink.records[0]).toMatchObject({ kind: 'run_header', startedAt: 5_000 });
  });

  it('resets the tick counter when a new run starts', async () => {
    const sink = new CapturingSink();
    const recorder = createTelemetryRecorder(enabledConfig(), { sink });

    recorder.startRun({ runSeed: 1 });
    recorder.recordTick({}, {});
    recorder.recordEvent('wave_start');
    // A run's records are run-scoped (AC2): settle run 1 before starting the
    // next so its records reach the sink first.
    await recorder.flush();
    recorder.startRun({ runSeed: 2 });
    recorder.recordTick({}, {});
    await recorder.flush();

    expect(sink.records.map((record) => record.kind)).toEqual([
      'run_header',
      'tick',
      'event',
      'run_header',
      'tick',
    ]);
    const ticks = sink.records.filter((record) => record.kind === 'tick');
    expect(ticks.map((record) => record.tick)).toEqual([0, 0]);
  });

  it('starts each run with a clean in-memory buffer: run 2 alone uploads (AC1/AC2)', async () => {
    const recorder = createTelemetryRecorder(enabledConfig(), { now: () => 1 });

    // Run 1: header + tick + event, flushed into the buffer.
    recorder.startRun({ runSeed: 1 });
    recorder.recordTick({ x: 1 }, { thrust: true });
    recorder.recordEvent('enemy_killed', { archetype: 'scout' });
    await recorder.flush();

    const first = recorder.readBuffer();
    expect(first).toContain('"runSeed":1');
    expect(first!.trimEnd().split('\n')).toHaveLength(3);

    // Run 2: `startRun` resets the buffer, so the second upload carries only
    // this run's records — exactly one run_header and no run-1 leftovers.
    recorder.startRun({ runSeed: 2 });
    recorder.recordTick({ x: 2 }, { thrust: false });
    await recorder.flush();

    const second = recorder.readBuffer();
    const lines = second!.trimEnd().split('\n');
    expect(lines).toHaveLength(2); // run_header + tick
    expect(second).toContain('"runSeed":2');
    expect(second).not.toContain('"runSeed":1');
    expect(second).not.toContain('enemy_killed');
  });

  it('reports a null buffer from a sink that does not buffer', async () => {
    const recorder = createTelemetryRecorder(enabledConfig(), { sink: new CapturingSink() });
    recorder.startRun({ runSeed: 1 });
    recorder.recordTick({}, {});
    await recorder.flush();

    expect(recorder.readBuffer()).toBeNull();
  });

  it('exposes the windowed read/drain seam over a retaining sink', async () => {
    const writer = createMemoryLineWriter({ maxRetainedBytes: 16 * 1024 });
    const recorder = createTelemetryRecorder(enabledConfig({ batchSize: 2 }), {
      lineWriter: writer,
      now: () => 1,
    });

    recorder.startRun({ runSeed: 7 });
    recorder.recordTick({ x: 1 }, { thrust: true });
    recorder.recordEvent('enemy_killed', { archetype: 'scout' });
    await recorder.flush();

    // The whole retained run is windowed from absolute zero, byte-identical
    // to readBuffer() (the dev CLI / `window.__aiHellTelemetry` contract).
    const window = recorder.readWindow(0)!;
    expect(window.fromRecord).toBe(0);
    expect(window.nextRecord).toBe(3);
    expect(`${window.lines.join('\n')}\n`).toBe(recorder.readBuffer());

    // A records ceiling cuts the window without dropping anything.
    const cut = recorder.readWindow(0, { maxBytes: 16 * 1024, maxRecords: 2 })!;
    expect(cut.lines).toHaveLength(2);
    expect(cut.nextRecord).toBe(2);

    // Confirming records below the cap only marks them: the retained run
    // stays byte-identical (eviction is the over-cap final bound, pinned by
    // the sink seam tests), and the seam never throws.
    recorder.dropConfirmed(2);
    expect(recorder.readBuffer()).toBe(`${window.lines.join('\n')}\n`);
  });

  it('keeps the run header readable past ring capacity and the retention cap (AH-0MY7KUFU50063YV2)', async () => {
    // A long promo run (>50 s): far more records than the default 512-record
    // ring capacity, and far past a small retention cap, so the run's first
    // run_header record would once have been evicted from the retained
    // buffer — leaving the exported series with runSeed/startedAt null.
    const writer = createMemoryLineWriter({ maxRetainedBytes: 8 * 1024 });
    const recorder = createTelemetryRecorder(
      enabledConfig({ bufferCapacity: 512, batchSize: 64, maxRetainedMessageBytes: 8 * 1024 }),
      { lineWriter: writer, now: () => 1_700_000_000_000 },
    );

    recorder.startRun({ runSeed: 4242, startedAt: 1_700_000_000_000 });
    for (let tick = 0; tick < 800; tick += 1) {
      recorder.recordTick({ x: tick, padding: 'p'.repeat(64) }, { thrust: true });
    }
    await recorder.flush();

    const buffer = recorder.readBuffer()!;
    const lines = buffer.trimEnd().split('\n');
    // The pinned run_header is still the buffer's first record, so the
    // exported series keeps its runSeed/startedAt identity.
    expect(lines[0]).toContain('"kind":"run_header"');
    expect(lines[0]).toContain('"runSeed":4242');
    expect(lines[0]).toContain('"startedAt":1700000000000');
    // Bounded memory: the retained body stays at the cap plus the one pinned
    // header line (a couple of hundred bytes) — the guarantee is unchanged.
    expect(recorder.readByteLength()!).toBeLessThanOrEqual(8 * 1024 + 512);
  });

  it('returns null windows from a sink that does not retain', async () => {
    const recorder = createTelemetryRecorder(enabledConfig(), { sink: new CapturingSink() });
    recorder.startRun({ runSeed: 1 });
    recorder.recordTick({}, {});
    await recorder.flush();

    expect(recorder.readWindow(0)).toBeNull();
    expect(recorder.readWindow(0, { maxBytes: 1024, maxRecords: 16 })).toBeNull();
    expect(() => recorder.dropConfirmed(1)).not.toThrow();
  });

  it('reports the buffered byte count without re-serialising (AH-0MW2DC20A007TAVY)', async () => {
    const recorder = createTelemetryRecorder(enabledConfig({ batchSize: 2 }), {
      lineWriter: createMemoryLineWriter(),
      now: () => 1,
    });

    recorder.startRun({ runSeed: 7 });
    recorder.recordTick({ x: 1 }, { forward: true });
    await recorder.flush();

    const body = recorder.readBuffer()!;
    expect(recorder.readByteLength()).toBe(new TextEncoder().encode(body).length);

    // A non-buffering sink has no byte count to offer.
    const transportRecorder = createTelemetryRecorder(enabledConfig(), {
      sink: new CapturingSink(),
    });
    expect(transportRecorder.readByteLength()).toBeNull();
  });
});

describe('telemetry recorder — JSONL round-trip (AC2/AC6)', () => {
  it('round-trips header, ticks and events through the JSONL sink', async () => {
    const writer = createMemoryLineWriter();
    const recorder = createTelemetryRecorder(enabledConfig(), {
      lineWriter: writer,
      now: () => 1,
    });

    recorder.startRun({ runSeed: 5 });
    recorder.recordTick({ x: 1 }, { left: false });
    recorder.recordEvent('enemy_killed', { archetype: 'scout' });
    await recorder.close();

    const decoded = writer.lines.map((line) => JSON.parse(line));
    expect(decoded.every(isTelemetryRecord)).toBe(true);
    expect(decoded.map((record) => record.kind)).toEqual(['run_header', 'tick', 'event']);
    expect(decoded[2]).toMatchObject({
      schemaVersion: TELEMETRY_SCHEMA_VERSION,
      event: 'enemy_killed',
      payload: { archetype: 'scout' },
    });
  });
});

describe('telemetry recorder — batching and backpressure (AC4)', () => {
  it('flushes in batches once the batch size is reached', async () => {
    const sink = new CapturingSink();
    const recorder = createTelemetryRecorder(enabledConfig({ batchSize: 2 }), { sink });

    recorder.recordTick({}, {});
    recorder.recordTick({}, {});
    recorder.recordTick({}, {});
    await recorder.flush();

    expect(sink.batches.map((batch) => batch.length)).toEqual([2, 1]);
    expect(recorder.stats.flushedBatches).toBe(2);
    expect(recorder.stats.flushedRecords).toBe(3);
  });

  it('overwrites the oldest records when the ring buffer is full', async () => {
    const sink = new CapturingSink();
    const recorder = new BufferedTelemetryRecorder(sink, {
      capacity: 3,
      batchSize: 100,
      sampleRate: 1,
    });

    for (let index = 0; index < 5; index += 1) recorder.recordTick({ index }, {});
    await recorder.flush();

    expect(recorder.stats.recorded).toBe(5);
    expect(recorder.stats.dropped).toBe(2);
    expect(sink.records.map((record) => (record.kind === 'tick' ? record.tick : -1))).toEqual([
      2, 3, 4,
    ]);
  });

  it('never blocks recording on a slow sink', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slowSink: TelemetrySink = { name: 'slow', write: () => gate };
    const recorder = createTelemetryRecorder(
      enabledConfig({ bufferCapacity: 8, batchSize: 4 }),
      { sink: slowSink },
    );

    for (let index = 0; index < 8; index += 1) recorder.recordTick({ index }, {});

    // All calls returned while the sink is still pending; nothing was dropped.
    expect(recorder.stats.recorded).toBe(8);
    expect(recorder.stats.dropped).toBe(0);

    release();
    await recorder.flush();
    expect(recorder.stats.flushedRecords).toBe(8);
  });
});

describe('telemetry recorder — sampling (AC4)', () => {
  it('skips sampled-out ticks but always records events, keeping tick alignment', async () => {
    const sink = new CapturingSink();
    const recorder = new BufferedTelemetryRecorder(sink, {
      capacity: 16,
      batchSize: 16,
      sampleRate: 0.5,
      random: () => 0.9,
    });

    recorder.recordTick({ a: 1 }, {});
    recorder.recordTick({ a: 2 }, {});
    recorder.recordEvent('wave_start');
    await recorder.flush();

    expect(recorder.stats.skipped).toBe(2);
    expect(sink.records).toEqual([
      {
        kind: 'event',
        schemaVersion: TELEMETRY_SCHEMA_VERSION,
        tick: 2,
        event: 'wave_start',
        payload: null,
      },
    ]);
  });

  it('records every tick when the sample rate is 1', async () => {
    const sink = new CapturingSink();
    const recorder = new BufferedTelemetryRecorder(sink, {
      capacity: 16,
      batchSize: 16,
      sampleRate: 1,
    });

    recorder.recordTick({ a: 1 }, {});
    recorder.recordTick({ a: 2 }, {});
    await recorder.flush();

    expect(recorder.stats.skipped).toBe(0);
    expect(sink.records).toHaveLength(2);
  });
});

describe('telemetry recorder — privacy (AC5)', () => {
  it('redacts sensitive payload fields before they reach a sink', async () => {
    const sink = new CapturingSink();
    const recorder = createTelemetryRecorder(enabledConfig(), { sink });

    recorder.recordTick({ email: 'player@example.com', score: 10 }, { token: 'abc' });
    await recorder.flush();

    expect(sink.records[0]).toMatchObject({
      state: { email: TELEMETRY_REDACTED, score: 10 },
      input: { token: TELEMETRY_REDACTED },
    });
  });

  it('sanitises values passed directly to the redaction helper', () => {
    expect(sanitiseTelemetryValue({ password: 'x' })).toEqual({ password: TELEMETRY_REDACTED });
  });
});

describe('telemetry recorder — close (AC6)', () => {
  it('flushes pending records on close and ignores later ones', async () => {
    const sink = new CapturingSink();
    const recorder = createTelemetryRecorder(enabledConfig(), { sink });

    recorder.recordEvent('pending');
    await recorder.close();
    recorder.recordEvent('after_close');
    await recorder.flush();

    expect(sink.records).toHaveLength(1);
    expect(sink.records[0]).toMatchObject({ event: 'pending' });
  });
});
