/**
 * Contract stub for the pinned VP9-capable ffmpeg provisioning module
 * (AH-0MY9ME32Z000P1HT, test-first; parent AH-0MY9DHKWJ005SF73).
 *
 * This file is a **placeholder only** — it exists so the hermetic test-first
 * suite (`capture-ffmpeg-provision.test.ts`) can import the module and
 * type-check while the item stays green under the repo's build → test → commit
 * gate. The exported **constants** are the documented, final contract: the
 * pinned Playwright ffmpeg revision (`1013`) and the per-platform archive
 * table (URL + sha256 + executable name + archive bytes, verified against the
 * Playwright CDN on 2026-12-30). Every **function** throws — the genuinely-red
 * part of the contract: the test suite wraps each function assertion in
 * Vitest's `it.fails(...)` (the repo's established test-first convention, see
 * `scripts/compile-promo.test.ts` and AH-0MVDV47VO0081VUK) so the suite
 * reports exactly the documented number of *expected* failures.
 *
 * The sibling implementation item *Auto-provision a pinned VP9-capable ffmpeg
 * and resolve it* (AH-0MY9ME4AH008ON77) **replaces this stub**: it implements
 * every throwing function below and removes the matching `it.fails(...)`
 * wrappers in the test suite, which then pass as plain assertions.
 *
 * ## Contract (what AH-0MY9ME4AH008ON77 implements)
 *
 * - `pinnedArchiveFor({ platform, arch })` — maps a Node `process.platform` +
 *   `process.arch` pair to its `PINNED_FFMPEG_ARCHIVES` entry (or `null` when
 *   the pair has no pinned build). Keys are `${platform}-${arch}`.
 * - `provisionedFfmpegPath({ registryDirectory, platform, arch })` — returns
 *   `<registryDirectory>/ffmpeg-1013/<executable>` (joined with the
 *   platform's path flavour: `path.win32` for `win32`, `path.posix`
 *   otherwise), or `null` for an unsupported platform/arch pair.
 * - `provisionPinnedFfmpeg({ registryDirectory, platform, arch, download,
 *   exists, archives })` — **synchronous** (the capture `finalise` seam is
 *   synchronous), failure-safe (never throws into the capture):
 *   1. resolve the pinned entry (injected `archives` seam defaults to
 *      `PINNED_FFMPEG_ARCHIVES`; hermetic tests substitute a fixture zip's
 *      digest);
 *   2. cache hit: the installed executable exists and is non-empty ⇒
 *      `{ ok: true, path, cached: true, error: '' }` with **no** download;
 *   3. otherwise stream the archive to a temp file via the injected
 *      `download(url, destinationPath)` port (default: node HTTPS → file),
 *      verify the sha256 digest — a mismatch aborts with `{ ok: false,
 *      path: null, cached: false, error }` naming the checksum, installing
 *      nothing;
 *   4. extract the single `<executable>` entry from the zip archive with
 *      pure-node `zlib.inflateRawSync` (no new dependency), write it to a
 *      temp sibling, then atomically rename it into
 *      `<registryDirectory>/ffmpeg-1013/<executable>` (mode 0o755 on POSIX).
 *   The module never touches a captured clip (it only handles the registry
 *   directory and the pinned archive).
 *
 * @module scripts/capture-ffmpeg-provision
 */

/** The pinned Playwright ffmpeg build revision (`1013`). */
export const FFMPEG_REVISION = 1013;

/** The Playwright CDN base URL for the pinned revision's archives. */
export const FFMPEG_CDN_BASE_URL =
  'https://cdn.playwright.dev/dbazure/download/playwright/builds/ffmpeg/1013/';

/**
 * The pinned per-platform archive table. Keyed by `${platform}-${arch}`
 * using Node's `process.platform` / `process.arch` naming. Every value is
 * final (verified reachable on the Playwright CDN on 2026-12-30).
 */
export const PINNED_FFMPEG_ARCHIVES = Object.freeze({
  'linux-x64': Object.freeze({
    archive: 'ffmpeg-linux.zip',
    url: `${FFMPEG_CDN_BASE_URL}ffmpeg-linux.zip`,
    sha256: 'ee986434d158f74fb5d9c5ff1092026ceedb63f324fe90b5be89460926b7b679',
    executable: 'ffmpeg-linux',
    bytes: 2302701,
  }),
  'linux-arm64': Object.freeze({
    archive: 'ffmpeg-linux-arm64.zip',
    url: `${FFMPEG_CDN_BASE_URL}ffmpeg-linux-arm64.zip`,
    sha256: '457360e803a7d8d5f8f7f5ecf562b2d338f6b4f7f86339d0c31938a451e8878b',
    executable: 'ffmpeg-linux',
    bytes: 2037513,
  }),
  'darwin-x64': Object.freeze({
    archive: 'ffmpeg-mac.zip',
    url: `${FFMPEG_CDN_BASE_URL}ffmpeg-mac.zip`,
    sha256: 'ffdf08ab13def2b63e81ed9782e39debc5bd498220e8e134f9a36e984db6d9db',
    executable: 'ffmpeg-mac',
    bytes: 1549708,
  }),
  'darwin-arm64': Object.freeze({
    archive: 'ffmpeg-mac-arm64.zip',
    url: `${FFMPEG_CDN_BASE_URL}ffmpeg-mac-arm64.zip`,
    sha256: '63e48ce8d4a6d9d496383e5ac557b26466e719fa29126bbbd5f5f7016ac9229c',
    executable: 'ffmpeg-mac',
    bytes: 1430308,
  }),
  'win32-x64': Object.freeze({
    archive: 'ffmpeg-win64.zip',
    url: `${FFMPEG_CDN_BASE_URL}ffmpeg-win64.zip`,
    sha256: '0c4ee6c694e9bffea27128ab543ae573466c5245d7d16c054e40115d7d743874',
    executable: 'ffmpeg-win64.exe',
    bytes: 1663577,
  }),
});

/** Throws until the sibling implementation (AH-0MY9ME4AH008ON77) lands. */
function notImplemented(name) {
  throw new Error(
    `scripts/capture-ffmpeg-provision.mjs: ${name} is not implemented yet `
    + '(owned by AH-0MY9ME4AH008ON77)',
  );
}

/**
 * Resolves the pinned archive for a Node platform/arch pair (or `null`).
 *
 * @param {{ platform?: string, arch?: string }} [target]
 * @returns {null | { archive: string, url: string, sha256: string, executable: string, bytes: number }}
 */
export function pinnedArchiveFor(target = {}) {
  void target;
  return notImplemented('pinnedArchiveFor');
}

/**
 * The installed path of the pinned executable under `registryDirectory`.
 *
 * @param {{ registryDirectory: string, platform?: string, arch?: string }} params
 * @returns {string|null}
 */
export function provisionedFfmpegPath(params = {}) {
  void params;
  return notImplemented('provisionedFfmpegPath');
}

/**
 * Downloads, verifies, extracts and installs the pinned ffmpeg build.
 *
 * @param {{
 *   registryDirectory: string,
 *   platform?: string,
 *   arch?: string,
 *   download?: (url: string, destinationPath: string) => { ok?: boolean, error?: string }|void,
 *   exists?: (path: string) => boolean,
 *   archives?: Record<string, { archive: string, url: string, sha256: string, executable: string, bytes: number }>,
 * }} [params]
 * @returns {{ ok: boolean, path: string|null, cached: boolean, error: string }}
 */
export function provisionPinnedFfmpeg(params = {}) {
  void params;
  return notImplemented('provisionPinnedFfmpeg');
}
