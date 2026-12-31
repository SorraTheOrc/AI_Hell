/**
 * Tests for the hermetic dev telemetry upload fetch guard
 * (AH-0MY822PAN008MSSO).
 *
 * Runs in happy-dom so it exercises the real integration-project setup: the
 * default guards installed by `src/test/setup.ts` are the active `fetch`
 * unless a test stubs it.
 *
 * @vitest-environment happy-dom
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

// Loading the integration project's setup installs the default guards (and,
// via `INTEGRATION_MODULES` in `vitest.projects.ts`, classifies this file into
// the integration project — the only place the guards run).
import './setup';

import {
  createDevTelemetryFetchGuard,
  installDevTelemetryFetchGuard,
  telemetryUploadPathOf,
} from './devTelemetryFetchGuard';
import {
  DEV_TELEMETRY_UPLOAD_ENDPOINT,
  uploadDevTelemetry,
} from '../telemetry/devUpload';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('telemetryUploadPathOf', () => {
  it('detects the upload endpoint in relative, absolute and query URLs', () => {
    expect(telemetryUploadPathOf(DEV_TELEMETRY_UPLOAD_ENDPOINT)).toBe(
      DEV_TELEMETRY_UPLOAD_ENDPOINT,
    );
    expect(telemetryUploadPathOf(`http://localhost:3000${DEV_TELEMETRY_UPLOAD_ENDPOINT}`)).toBe(
      DEV_TELEMETRY_UPLOAD_ENDPOINT,
    );
    expect(telemetryUploadPathOf(`${DEV_TELEMETRY_UPLOAD_ENDPOINT}?run=1`)).toBe(
      `${DEV_TELEMETRY_UPLOAD_ENDPOINT}?run=1`,
    );
  });

  it('ignores other paths that merely share a prefix', () => {
    expect(telemetryUploadPathOf(`${DEV_TELEMETRY_UPLOAD_ENDPOINT}-report`)).toBeNull();
    expect(telemetryUploadPathOf('/api/csv/ship-config.csv')).toBeNull();
    expect(telemetryUploadPathOf('https://example.test/telemetry')).toBeNull();
  });
});

describe('default guard (installed by src/test/setup.ts)', () => {
  it('refuses an unmocked relative telemetry upload fetch, naming the file and the remedy', async () => {
    const error = await fetch(DEV_TELEMETRY_UPLOAD_ENDPOINT, { method: 'POST' }).then(
      () => null,
      (err: unknown) => err as Error,
    );

    expect(error).toBeInstanceOf(Error);
    expect(error!.message).toContain('Refusing unmocked dev telemetry upload fetch');
    expect(error!.message).toContain('devTelemetryFetchGuard.test.ts');
    expect(error!.message).toContain('fetchImpl');
  });

  it('lets a test replace fetch with its own stub (the stub wins)', async () => {
    const stub = vi.fn(async () => new Response('mocked'));
    vi.stubGlobal('fetch', stub);

    const res = await fetch(DEV_TELEMETRY_UPLOAD_ENDPOINT, { method: 'POST' });

    expect(await res.text()).toBe('mocked');
    expect(stub).toHaveBeenCalledTimes(1);
  });

  it('keeps the CSV fetch guard installed underneath', async () => {
    await expect(fetch('/api/csv/ship-config.csv')).rejects.toThrow(
      /Refusing un-bridged CSV fetch/,
    );
  });
});

describe('createDevTelemetryFetchGuard', () => {
  it('performs no network I/O for an unmocked telemetry upload request', async () => {
    const base = vi.fn(async () => new Response('nope'));
    const guard = createDevTelemetryFetchGuard(base as unknown as typeof fetch);

    await expect(guard(DEV_TELEMETRY_UPLOAD_ENDPOINT, { method: 'POST' })).rejects.toThrow(
      /Refusing unmocked dev telemetry upload fetch/,
    );
    expect(base).not.toHaveBeenCalled();
  });

  it('passes non-telemetry requests through to the base fetch unchanged', async () => {
    const base = vi.fn(async () => new Response('ok'));
    const guard = createDevTelemetryFetchGuard(base as unknown as typeof fetch);

    const response = await guard('https://example.test/telemetry');

    expect(await response.text()).toBe('ok');
    expect(base).toHaveBeenCalledWith('https://example.test/telemetry', undefined);
  });

  it('does not refuse an absolute upload URL — it names its target deliberately', async () => {
    const base = vi.fn(async () => new Response('sent'));
    const guard = createDevTelemetryFetchGuard(base as unknown as typeof fetch);
    const absolute = `http://127.0.0.1:4321${DEV_TELEMETRY_UPLOAD_ENDPOINT}`;

    const response = await guard(absolute, { method: 'POST' });

    expect(await response.text()).toBe('sent');
    expect(base).toHaveBeenCalledWith(absolute, { method: 'POST' });
  });

  it('is idempotent and restores after vi.unstubAllGlobals()', () => {
    const installed = installDevTelemetryFetchGuard();
    expect(installDevTelemetryFetchGuard()).toBe(installed);

    vi.stubGlobal('fetch', vi.fn(async () => new Response('stub')));
    vi.unstubAllGlobals();

    expect(globalThis.fetch).toBe(installed);
  });
});

describe('dev telemetry uploader under the default guard', () => {
  it('resolves false and reports the refusal without any network I/O', async () => {
    const onError = vi.fn();

    const uploaded = await uploadDevTelemetry({
      env: { DEV: true },
      setting: { shareTelemetryDev: true },
      readSink: () => '{"event":"run_start"}\n',
      onError,
    });

    expect(uploaded).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
    const error = onError.mock.calls[0]![0] as Error;
    expect(error.message).toContain('Refusing unmocked dev telemetry upload fetch');
  });
});
