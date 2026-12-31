/**
 * Pinned VP9-capable ffmpeg provisioning module
 * (AH-0MY9ME4AH008ON77, parent AH-0MY9DHKWJ005SF73).
 *
 * The Playwright-bundled ffmpeg (revision 1011) has an empty bitstream-filter
 * list, so it cannot remux VP9 with `-c copy` (`Unknown bitstream filter
 * 'vp9_superframe'`). The Playwright CDN still serves the later revision
 * `1013`, which can. This module pins that revision's per-platform archives
 * (URL + sha256 + executable name, verified against the CDN on 2026-12-30),
 * downloads the archive, verifies its digest, extracts the executable with a
 * pure-node zip reader (`zlib.inflateRawSync`, no new dependency) and installs
 * it beside the Playwright browsers at
 * `<registryDirectory>/ffmpeg-1013/<executable>` via temp → verify → atomic
 * rename.
 *
 * The public functions are **synchronous** (the capture `finalise` seam is
 * synchronous) and failure-safe: `provisionPinnedFfmpeg` never throws into the
 * capture — every failure is reported as `{ ok: false, path: null, cached:
 * false, error }`. A verified cache hit is idempotent and performs no
 * download. The module only handles the registry directory and the pinned
 * archive; it never opens or buffers a captured clip. The archive download is
 * streamed to disk in a child node process, so node memory stays O(1).
 *
 * The pinned table and both resolution helpers are exported so
 * `scripts/capture-seekable.mjs` and the `npm run capture:install` CLI share
 * one source of truth.
 *
 * @module scripts/capture-ffmpeg-provision
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { createRequire } from 'node:module';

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

/** Path flavour for a Node platform (`win32` vs POSIX). */
function pathFlavour(platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

/** Looks a platform/arch pair up in an archive table (or `null`). */
function lookupArchive(archives, platform, arch) {
  const key = `${platform}-${arch}`;
  const table = archives ?? PINNED_FFMPEG_ARCHIVES;
  if (!table || !Object.prototype.hasOwnProperty.call(table, key)) return null;
  return table[key] ?? null;
}

/** Error text from an unknown thrown value. */
function errorMessage(error) {
  if (error && typeof error === 'object' && 'message' in error) return String(error.message);
  return String(error ?? 'unknown error');
}

/**
 * Resolves the Playwright browsers registry directory, matching Playwright's
 * own resolution: the installed Playwright module's `registryDirectory` when
 * available, else `PLAYWRIGHT_BROWSERS_PATH` / the platform cache default.
 */
export function resolvePlaywrightRegistryDirectory(options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  try {
    const require = createRequire(import.meta.url);
    const registryModule = require('playwright-core/lib/server/registry/index');
    if (typeof registryModule?.registryDirectory === 'string' && registryModule.registryDirectory) {
      return registryModule.registryDirectory;
    }
  } catch {
    // Playwright is not installed — fall through to the documented default.
  }
  const envDefined = env?.PLAYWRIGHT_BROWSERS_PATH;
  if (envDefined === '0') return null;
  if (typeof envDefined === 'string' && envDefined) return path.resolve(envDefined);
  const home = homedir();
  let cacheDirectory;
  if (platform === 'linux') {
    cacheDirectory = env?.XDG_CACHE_HOME || path.join(home, '.cache');
  } else if (platform === 'darwin') {
    cacheDirectory = path.join(home, 'Library', 'Caches');
  } else if (platform === 'win32') {
    cacheDirectory = env?.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  } else {
    return null;
  }
  return path.join(cacheDirectory, 'ms-playwright');
}

/**
 * Resolves the pinned archive for a Node platform/arch pair (or `null`).
 *
 * @param {{ platform?: string, arch?: string }} [target]
 * @returns {null | { archive: string, url: string, sha256: string, executable: string, bytes: number }}
 */
export function pinnedArchiveFor(target = {}) {
  const platform = target?.platform ?? process.platform;
  const arch = target?.arch ?? process.arch;
  return lookupArchive(PINNED_FFMPEG_ARCHIVES, platform, arch);
}

/**
 * The installed path of the pinned executable under `registryDirectory`.
 *
 * @param {{ registryDirectory: string, platform?: string, arch?: string }} params
 * @returns {string|null}
 */
export function provisionedFfmpegPath(params = {}) {
  const registryDirectory = params?.registryDirectory;
  const platform = params?.platform ?? process.platform;
  const arch = params?.arch ?? process.arch;
  if (typeof registryDirectory !== 'string' || !registryDirectory) return null;
  const entry = pinnedArchiveFor({ platform, arch });
  if (!entry) return null;
  return pathFlavour(platform).join(
    registryDirectory,
    `ffmpeg-${FFMPEG_REVISION}`,
    entry.executable,
  );
}

/** True when `exists` says the path is present and it is non-empty on disk. */
function isNonEmptyFile(exists, filePath) {
  try {
    if (!exists(filePath)) return false;
    return statSync(filePath).size > 0;
  } catch {
    return false;
  }
}

/**
 * Extracts one entry from a ZIP archive buffer using only node built-ins.
 *
 * Reads the central directory (EOCD → central entries → local header) and
 * inflates a deflate-compressed entry with `zlib.inflateRawSync`. Returns
 * `null` when the archive is malformed or lacks the entry.
 */
function extractZipEntry(archiveBuffer, entryName) {
  const EOCD_SIGNATURE = 0x06054b50;
  const CENTRAL_SIGNATURE = 0x02014b50;
  const LOCAL_SIGNATURE = 0x04034b50;
  if (!archiveBuffer || archiveBuffer.length < 22) return null;

  let eocd = -1;
  const minEocd = Math.max(0, archiveBuffer.length - 22 - 0xffff);
  for (let offset = archiveBuffer.length - 22; offset >= minEocd; offset -= 1) {
    if (archiveBuffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) return null;

  const entryCount = archiveBuffer.readUInt16LE(eocd + 10);
  const centralOffset = archiveBuffer.readUInt32LE(eocd + 16);
  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > archiveBuffer.length || archiveBuffer.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) {
      return null;
    }
    const method = archiveBuffer.readUInt16LE(cursor + 10);
    const compressedSize = archiveBuffer.readUInt32LE(cursor + 20);
    const nameLength = archiveBuffer.readUInt16LE(cursor + 28);
    const extraLength = archiveBuffer.readUInt16LE(cursor + 30);
    const commentLength = archiveBuffer.readUInt16LE(cursor + 32);
    const localOffset = archiveBuffer.readUInt32LE(cursor + 42);
    const nameEnd = cursor + 46 + nameLength;
    if (nameEnd > archiveBuffer.length) return null;
    const name = archiveBuffer.subarray(cursor + 46, nameEnd).toString('utf8');

    if (name === entryName || name.endsWith(`/${entryName}`)) {
      if (localOffset + 30 > archiveBuffer.length || archiveBuffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) {
        return null;
      }
      const localNameLength = archiveBuffer.readUInt16LE(localOffset + 26);
      const localExtraLength = archiveBuffer.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > archiveBuffer.length || dataStart < 0) return null;
      const compressed = archiveBuffer.subarray(dataStart, dataEnd);
      if (method === 0) return Buffer.from(compressed);
      if (method === 8) return inflateRawSync(compressed);
      return null;
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

/**
 * Default synchronous download port: streams the archive to disk in a child
 * node process (global `fetch` → `WriteStream`), so node memory stays O(1)
 * without adding a dependency.
 */
function defaultDownload(url, destinationPath) {
  const script = [
    "import { createWriteStream } from 'node:fs';",
    "import { Readable } from 'node:stream';",
    "import { pipeline } from 'node:stream/promises';",
    'const [url, destination] = process.argv.slice(1);',
    "const response = await fetch(url, { redirect: 'follow' });",
    'if (!response.ok || !response.body) {',
    "  console.error(`HTTP ${response.status} ${response.statusText}`);",
    '  process.exit(1);',
    '}',
    'await pipeline(Readable.fromWeb(response.body), createWriteStream(destination));',
  ].join('\n');
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', script, url, destinationPath],
    { encoding: 'utf8' },
  );
  if (result?.error) return { ok: false, error: errorMessage(result.error) };
  if (result?.status !== 0) {
    const detail = String(result?.stderr ?? '')
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean);
    return { ok: false, error: detail || `download exited with ${result?.status}` };
  }
  return { ok: true };
}

/**
 * Downloads, verifies, extracts and installs the pinned ffmpeg build.
 * Synchronous and failure-safe: never throws into the capture.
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
  const {
    registryDirectory,
    platform = process.platform,
    arch = process.arch,
    download = defaultDownload,
    exists = existsSync,
    archives = PINNED_FFMPEG_ARCHIVES,
  } = params ?? {};
  const fail = (error) => ({
    ok: false,
    path: null,
    cached: false,
    error: String(error || 'provisioning failed'),
  });

  try {
    if (typeof registryDirectory !== 'string' || !registryDirectory) {
      return fail(`unsupported platform/arch ${platform}-${arch}: registry directory unavailable`);
    }
    const entry = lookupArchive(archives, platform, arch);
    const installPath = provisionedFfmpegPath({ registryDirectory, platform, arch });
    if (!entry || !installPath) {
      return fail(`unsupported platform/arch ${platform}-${arch}`);
    }

    // Verified cache hit: an existing, non-empty executable needs no download.
    if (isNonEmptyFile(exists, installPath)) {
      return { ok: true, path: installPath, cached: true, error: '' };
    }

    const tempDir = mkdtempSync(path.join(tmpdir(), 'ffmpeg-provision-'));
    try {
      const archivePath = path.join(tempDir, entry.archive || 'ffmpeg-archive.zip');
      let downloadResult;
      try {
        downloadResult = download(entry.url, archivePath);
      } catch (error) {
        return fail(`download failed: ${errorMessage(error)}`);
      }
      if (downloadResult && downloadResult.ok === false) {
        return fail(`download failed: ${downloadResult.error || 'unknown error'}`);
      }
      if (!existsSync(archivePath)) {
        return fail('download failed: archive was not written to disk');
      }

      const archiveBuffer = readFileSync(archivePath);
      const actualSha256 = createHash('sha256').update(archiveBuffer).digest('hex');
      const expectedSha256 = String(entry.sha256 ?? '').toLowerCase();
      if (actualSha256 !== expectedSha256) {
        return fail(`sha256 mismatch: expected ${expectedSha256}, got ${actualSha256}`);
      }

      const executableData = extractZipEntry(archiveBuffer, entry.executable);
      if (!executableData) {
        return fail(`extract failed: entry ${entry.executable} not found in archive`);
      }

      const flavour = pathFlavour(platform);
      const installDir = flavour.dirname(installPath);
      mkdirSync(installDir, { recursive: true });
      const tempExecutable = flavour.join(
        installDir,
        `.${entry.executable}.tmp-${process.pid}-${Date.now()}`,
      );
      try {
        writeFileSync(tempExecutable, executableData, {
          mode: platform === 'win32' ? 0o666 : 0o755,
        });
        if (platform !== 'win32') {
          try {
            chmodSync(tempExecutable, 0o755);
          } catch {
            // Best-effort mode; the write above already requested 0o755.
          }
        }
        try {
          renameSync(tempExecutable, installPath);
        } catch {
          rmSync(installPath, { force: true });
          renameSync(tempExecutable, installPath);
        }
      } catch (error) {
        rmSync(tempExecutable, { force: true });
        return fail(`install failed: ${errorMessage(error)}`);
      }

      return { ok: true, path: installPath, cached: false, error: '' };
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  } catch (error) {
    return fail(errorMessage(error));
  }
}

/** True when this module is the node entry point (`node scripts/...`). */
function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(entry).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const registryDirectory = resolvePlaywrightRegistryDirectory();
  const result = provisionPinnedFfmpeg({ registryDirectory });
  if (result.ok) {
    console.log(
      `[capture] pinned ffmpeg ${FFMPEG_REVISION} `
      + `${result.cached ? 'cached at' : 'installed at'} ${result.path}`,
    );
  } else {
    console.warn(
      `[capture] WARNING: could not provision pinned ffmpeg ${FFMPEG_REVISION}: ${result.error}`,
    );
  }
}
