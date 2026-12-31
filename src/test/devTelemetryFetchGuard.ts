/**
 * Hermetic dev telemetry upload fetch guard for the happy-dom (integration)
 * test project (AH-0MY822PAN008MSSO).
 *
 * At run end (and on every streamed telemetry batch) the game POSTs its run
 * telemetry to the **relative** dev endpoint `/api/telemetry/upload`. In the
 * happy-dom integration project that relative URL resolves against the
 * happy-dom origin (`http://localhost:3000`) — so an un-mocked upload leaves
 * the process over the network to whatever answers there (a stray dev server,
 * or nothing at all, producing hundreds of 404/EPIPE log lines). The in-flight
 * request is then aborted at worker teardown, where its late console output
 * races vitest's worker RPC (`EnvironmentTeardownError: Closing rpc while
 * "onUserConsoleLog" was pending`) and turns an all-green suite into exit 1.
 *
 * {@link installDevTelemetryFetchGuard} (called from `src/test/setup.ts` for
 * the integration project) wraps `globalThis.fetch` **on top of** the CSV
 * guard:
 *
 * - non-telemetry requests pass through unchanged;
 * - an **absolute** telemetry upload URL names its target deliberately (e.g. a
 *   test's own ephemeral server) and passes through unchanged;
 * - otherwise a **relative** upload fetch rejects loudly — naming the calling
 *   test file and this helper — **without any network I/O**, so no request is
 *   ever in flight at teardown.
 *
 * Tests that replace `fetch` themselves (`vi.stubGlobal('fetch', …)`) keep
 * working: their stub is the global, so the guard is never consulted.
 * `vi.unstubAllGlobals()` restores the guard, because vitest recorded the
 * already-installed guard as the value to restore. A test of the uploader
 * itself can also inject its `fetchImpl` seam instead of touching the global.
 *
 * @module test/devTelemetryFetchGuard
 */

import { DEV_TELEMETRY_UPLOAD_ENDPOINT } from '../telemetry/devUpload';

/** The native fetch captured before any guard is installed. */
const nativeFetch: typeof fetch = globalThis.fetch.bind(globalThis);

/** The URL of any fetch input, as a string. */
function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

/**
 * The telemetry upload path inside a request URL (relative, absolute or with a
 * query string), or `null` for any other request.
 */
export function telemetryUploadPathOf(url: string): string | null {
  const index = url.indexOf(DEV_TELEMETRY_UPLOAD_ENDPOINT);
  if (index === -1) return null;
  const rest = url.slice(index + DEV_TELEMETRY_UPLOAD_ENDPOINT.length);
  // Only the exact endpoint (optionally with a query/hash/trailing path) —
  // not a different route that merely shares the prefix.
  if (rest !== '' && !rest.startsWith('?') && !rest.startsWith('#') && !rest.startsWith('/')) {
    return null;
  }
  return url.slice(index);
}

/** The test file that triggered a refused fetch, best effort from the stack. */
function callingTestFile(): string {
  const stack = new Error().stack ?? '';
  const match = stack.match(/([^\s()]+\.test\.tsx?)/);
  return match ? match[1] : 'an unidentified test file';
}

/** Actionable message for an un-mocked telemetry upload fetch. */
function unmockedMessage(url: string): string {
  return (
    `Refusing unmocked dev telemetry upload fetch ${JSON.stringify(url)} from ` +
    `${callingTestFile()}: relative "${DEV_TELEMETRY_UPLOAD_ENDPOINT}" requests resolve ` +
    'against the happy-dom origin (http://localhost:3000), leaving network I/O in flight ' +
    'into worker teardown (AH-0MY822PAN008MSSO). Inject the uploader\'s `fetchImpl` seam, ' +
    "mock the store, or stub fetch with `vi.stubGlobal('fetch', ...)`."
  );
}

/**
 * True when `url` names its target explicitly (a scheme, or a protocol-relative
 * `//host/...` URL) rather than resolving against the page origin.
 *
 * Only a *relative* upload request can silently reach whatever answers on the
 * happy-dom origin; an absolute URL is a deliberate target (a test's own
 * ephemeral server) and must not be refused.
 */
function isAbsoluteUrl(url: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//');
}

/**
 * Build a fetch implementation that refuses un-mocked **relative** dev
 * telemetry upload requests.
 *
 * @param base — the fetch to forward every other request to (defaults to the
 *   native fetch captured at module load; injectable so the guard's behaviour
 *   is unit-testable without any network).
 */
export function createDevTelemetryFetchGuard(
  base: typeof fetch = nativeFetch,
): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input);
    if (telemetryUploadPathOf(url) === null || isAbsoluteUrl(url)) return base(input, init);
    // Reject without I/O (a rejected promise, like a failed fetch — never a
    // synchronous throw), so nothing is in flight at worker teardown.
    return Promise.reject(new Error(unmockedMessage(url)));
  }) as typeof fetch;
}

let guardInstalled = false;

/**
 * Install the default dev telemetry upload fetch guard on `globalThis.fetch`
 * (idempotent).
 *
 * Called from `src/test/setup.ts` for the integration project, **after** the
 * CSV guard, so the telemetry guard sits on top of the current global and both
 * stay in the chain. Safe to call more than once; the first installation wins.
 *
 * @returns the fetch implementation now installed as the global.
 */
export function installDevTelemetryFetchGuard(): typeof fetch {
  if (!guardInstalled) {
    guardInstalled = true;
    // Base on the *current* global so an already-installed guard (the CSV
    // fetch guard) stays in the chain.
    globalThis.fetch = createDevTelemetryFetchGuard(globalThis.fetch.bind(globalThis));
  }
  return globalThis.fetch;
}
