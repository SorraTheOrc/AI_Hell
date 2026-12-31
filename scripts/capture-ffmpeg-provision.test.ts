/**
 * Hermetic, test-first contract suite for the pinned VP9-capable ffmpeg
 * provisioning module (AH-0MY9ME32Z000P1HT; parent AH-0MY9DHKWJ005SF73).
 *
 * This file is the **specification** the sibling implementation item
 * (`Auto-provision a pinned VP9-capable ffmpeg and resolve it`,
 * AH-0MY9ME4AH008ON77) must satisfy. It deliberately exists **before** the
 * implementation: the module's exported constants are pinned by plain
 * assertions (they are the documented contract and are final), while every
 * function assertion is wrapped in Vitest's `it.fails(...)` — the repo's
 * established test-first convention (see `scripts/compile-promo.test.ts` and
 * AH-0MVDV47VO0081VUK) — so the committed suite stays green with exactly the
 * documented number of *expected* failures (the assertions genuinely fail
 * against the placeholder stub). Each `it.fails(...)` becomes an **unexpected
 * pass** once the sibling lands the real implementation, at which point the
 * wrappers MUST be removed.
 *
 * No network: every provisioning case injects the `download` port and feeds it
 * a fixture zip archive built in-test with `zlib.deflateRawSync` (entries are
 * written with the standard local-header + central-directory + EOCD shape).
 * Every filesystem case works in a fresh temp directory.
 *
 * ## Module contract (`scripts/capture-ffmpeg-provision.mjs`)
 *
 * Constants (final, plain-asserted):
 * - `FFMPEG_REVISION` — `1013`.
 * - `FFMPEG_CDN_BASE_URL` — `https://cdn.playwright.dev/dbazure/download/playwright/builds/ffmpeg/1013/`.
 * - `PINNED_FFMPEG_ARCHIVES` — frozen table keyed `${platform}-${arch}` (Node
 *   `process.platform` / `process.arch` naming) with `{ archive, url, sha256,
 *   executable, bytes }` for the five pinned builds (linux-x64, linux-arm64,
 *   darwin-x64, darwin-arm64, win32-x64).
 *
 * Functions (asserted via `it.fails(...)` while stubbed):
 * - `pinnedArchiveFor({ platform, arch })` — the pinned entry, or `null` for
 *   an unsupported pair.
 * - `provisionedFfmpegPath({ registryDirectory, platform, arch })` —
 *   `<registryDirectory>/ffmpeg-1013/<executable>` joined with the platform's
 *   path flavour (`path.win32` on `win32`, `path.posix` otherwise), or `null`
 *   for an unsupported pair.
 * - `provisionPinnedFfmpeg({ registryDirectory, platform, arch, download,
 *   exists, archives })` — **synchronous**, failure-safe (never throws):
 *   1. resolve the pinned entry (`archives` is the test seam; defaults to
 *      `PINNED_FFMPEG_ARCHIVES`);
 *   2. cache hit: the installed executable exists and is non-empty ⇒
 *      `{ ok: true, path, cached: true, error: '' }` with **no** download;
 *   3. otherwise call `download(url, destinationPath)` (default: node HTTPS
 *      streamed to disk), verify the archive sha256 — a mismatch aborts with
 *      `{ ok: false, path: null, cached: false, error }` naming the checksum
 *      and installs nothing;
 *   4. extract the single `<executable>` entry from the zip with pure-node
 *      `zlib.inflateRawSync`, write it to a temp sibling, atomically rename it
 *      to the install path (mode 0o755 on POSIX) ⇒ `{ ok: true, path,
 *      cached: false, error: '' }`.
 *   The module only ever handles the registry directory and the pinned
 *   archive — it never opens a captured clip.
 *
 * @vitest-environment node
 */

import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import {
  FFMPEG_CDN_BASE_URL,
  FFMPEG_REVISION,
  PINNED_FFMPEG_ARCHIVES,
  pinnedArchiveFor,
  provisionPinnedFfmpeg,
  provisionedFfmpegPath,
} from './capture-ffmpeg-provision.mjs';

// ---------------------------------------------------------------------------
// Fixture zip builder (standard ZIP: local headers + central directory + EOCD)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipFixtureEntry {
  name: string;
  data: Buffer;
}

/** Builds a deflate-compressed zip archive (the shape Playwright serves). */
function makeZip(entries: ZipFixtureEntry[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const compressed = deflateRawSync(entry.data);
    const crc = crc32(entry.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    localChunks.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centralChunks.push(central, name);

    offset += local.length + name.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localChunks, centralDirectory, eocd]);
}

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/** The pinned shape for a platform, with its digest swapped for the fixture. */
function fixtureArchives(
  platformKey: string,
  archiveBytes: Buffer,
  overrides: Record<string, unknown> = {},
) {
  return {
    [platformKey]: {
      ...PINNED_FFMPEG_ARCHIVES[platformKey],
      sha256: sha256Hex(archiveBytes),
      ...overrides,
    },
  };
}

function withTempDir<T>(run: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'ffmpeg-provision-'));
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------

describe('pinned archive table — final contract', () => {
  it('pins revision 1013 and the Playwright CDN archive base URL', () => {
    expect(FFMPEG_REVISION).toBe(1013);
    expect(FFMPEG_CDN_BASE_URL).toBe(
      'https://cdn.playwright.dev/dbazure/download/playwright/builds/ffmpeg/1013/',
    );
  });

  it('pins the five per-platform archives with url, sha256, executable and bytes', () => {
    const expected: Record<string, { archive: string; executable: string; sha256: string; bytes: number }> = {
      'linux-x64': {
        archive: 'ffmpeg-linux.zip',
        executable: 'ffmpeg-linux',
        sha256: 'ee986434d158f74fb5d9c5ff1092026ceedb63f324fe90b5be89460926b7b679',
        bytes: 2302701,
      },
      'linux-arm64': {
        archive: 'ffmpeg-linux-arm64.zip',
        executable: 'ffmpeg-linux',
        sha256: '457360e803a7d8d5f8f7f5ecf562b2d338f6b4f7f86339d0c31938a451e8878b',
        bytes: 2037513,
      },
      'darwin-x64': {
        archive: 'ffmpeg-mac.zip',
        executable: 'ffmpeg-mac',
        sha256: 'ffdf08ab13def2b63e81ed9782e39debc5bd498220e8e134f9a36e984db6d9db',
        bytes: 1549708,
      },
      'darwin-arm64': {
        archive: 'ffmpeg-mac-arm64.zip',
        executable: 'ffmpeg-mac',
        sha256: '63e48ce8d4a6d9d496383e5ac557b26466e719fa29126bbbd5f5f7016ac9229c',
        bytes: 1430308,
      },
      'win32-x64': {
        archive: 'ffmpeg-win64.zip',
        executable: 'ffmpeg-win64.exe',
        sha256: '0c4ee6c694e9bffea27128ab543ae573466c5245d7d16c054e40115d7d743874',
        bytes: 1663577,
      },
    };

    expect(Object.keys(PINNED_FFMPEG_ARCHIVES).sort()).toEqual(Object.keys(expected).sort());
    for (const [key, want] of Object.entries(expected)) {
      expect(PINNED_FFMPEG_ARCHIVES[key]).toMatchObject(want);
      expect(PINNED_FFMPEG_ARCHIVES[key].url).toBe(`${FFMPEG_CDN_BASE_URL}${want.archive}`);
    }
    expect(Object.isFrozen(PINNED_FFMPEG_ARCHIVES)).toBe(true);
  });
});

describe('pinnedArchiveFor — platform/arch mapping', () => {
  it.fails('resolves a Node platform/arch pair and returns null when unsupported', () => {
    expect(pinnedArchiveFor({ platform: 'linux', arch: 'x64' })).toMatchObject({
      archive: 'ffmpeg-linux.zip',
      executable: 'ffmpeg-linux',
    });
    expect(pinnedArchiveFor({ platform: 'win32', arch: 'x64' })).toMatchObject({
      archive: 'ffmpeg-win64.zip',
      executable: 'ffmpeg-win64.exe',
    });
    expect(pinnedArchiveFor({ platform: 'darwin', arch: 'arm64' })).toMatchObject({
      archive: 'ffmpeg-mac-arm64.zip',
    });
    expect(pinnedArchiveFor({ platform: 'win32', arch: 'arm64' })).toBeNull();
    expect(pinnedArchiveFor({ platform: 'freebsd', arch: 'x64' })).toBeNull();
  });
});

describe('provisionedFfmpegPath — install location', () => {
  it.fails('installs under <registryDirectory>/ffmpeg-1013/<executable> per platform', () => {
    expect(
      provisionedFfmpegPath({ registryDirectory: '/registry', platform: 'linux', arch: 'x64' }),
    ).toBe('/registry/ffmpeg-1013/ffmpeg-linux');
    expect(
      provisionedFfmpegPath({ registryDirectory: '/registry', platform: 'darwin', arch: 'arm64' }),
    ).toBe('/registry/ffmpeg-1013/ffmpeg-mac');
    expect(
      provisionedFfmpegPath({
        registryDirectory: 'C:\\Users\\me\\AppData\\Local\\ms-playwright',
        platform: 'win32',
        arch: 'x64',
      }),
    ).toBe('C:\\Users\\me\\AppData\\Local\\ms-playwright\\ffmpeg-1013\\ffmpeg-win64.exe');
    expect(provisionedFfmpegPath({ registryDirectory: '/registry', platform: 'win32', arch: 'arm64' }))
      .toBeNull();
  });
});

describe('provisionPinnedFfmpeg — download, verify, extract, install (hermetic seams)', () => {
  const payload = Buffer.from('#!/bin/sh\necho ffmpeg-1013\n');

  it.fails('downloads the pinned URL, verifies sha256, extracts the executable and installs it', () => {
    withTempDir((registryDirectory) => {
      const zip = makeZip([
        { name: 'ffmpeg-linux', data: payload },
        { name: 'COPYING.LGPLv2.1', data: Buffer.from('LGPL') },
      ]);
      const downloads: Array<{ url: string; destination: string }> = [];

      const result = provisionPinnedFfmpeg({
        registryDirectory,
        platform: 'linux',
        arch: 'x64',
        archives: fixtureArchives('linux-x64', zip),
        download: (url, destinationPath) => {
          downloads.push({ url, destination: destinationPath });
          writeFileSync(destinationPath, zip);
          return { ok: true };
        },
      });

      const installed = join(registryDirectory, 'ffmpeg-1013', 'ffmpeg-linux');
      expect(downloads).toHaveLength(1);
      expect(downloads[0].url).toBe(PINNED_FFMPEG_ARCHIVES['linux-x64'].url);
      expect(result).toEqual({ ok: true, path: installed, cached: false, error: '' });
      expect(readFileSync(installed)).toEqual(payload);
      // Extraction picked the executable entry, not the licence file.
      expect(existsSync(join(registryDirectory, 'ffmpeg-1013', 'COPYING.LGPLv2.1'))).toBe(false);
    });
  });

  it.fails('is a cache hit with a verified binary and performs no download', () => {
    withTempDir((registryDirectory) => {
      const installedDir = join(registryDirectory, 'ffmpeg-1013');
      mkdirSync(installedDir, { recursive: true });
      const installed = join(installedDir, 'ffmpeg-linux');
      writeFileSync(installed, payload);
      let downloads = 0;

      const result = provisionPinnedFfmpeg({
        registryDirectory,
        platform: 'linux',
        arch: 'x64',
        download: () => {
          downloads += 1;
          return { ok: true };
        },
      });

      expect(result).toEqual({ ok: true, path: installed, cached: true, error: '' });
      expect(downloads).toBe(0);
    });
  });

  it.fails('aborts on a checksum mismatch without installing anything or touching a clip', () => {
    withTempDir((registryDirectory) => {
      const clip = join(registryDirectory, 'clip.webm');
      const rawClip = Buffer.from('raw-media-recorder-clip');
      writeFileSync(clip, rawClip);
      const zip = makeZip([{ name: 'ffmpeg-linux', data: payload }]);

      const result = provisionPinnedFfmpeg({
        registryDirectory,
        platform: 'linux',
        arch: 'x64',
        archives: fixtureArchives('linux-x64', zip, { sha256: '0'.repeat(64) }),
        download: (_url, destinationPath) => {
          writeFileSync(destinationPath, zip);
          return { ok: true };
        },
      });

      expect(result.ok).toBe(false);
      expect(result.path).toBeNull();
      expect(result.cached).toBe(false);
      expect(result.error).toMatch(/sha256|checksum/i);
      expect(existsSync(join(registryDirectory, 'ffmpeg-1013', 'ffmpeg-linux'))).toBe(false);
      // Nothing installed beside the clip, and the clip is byte-identical.
      expect(readdirSync(registryDirectory)).toEqual(['clip.webm']);
      expect(readFileSync(clip)).toEqual(rawClip);
    });
  });

  it.fails('reports an unsupported platform without downloading or throwing', () => {
    withTempDir((registryDirectory) => {
      let downloads = 0;
      const result = provisionPinnedFfmpeg({
        registryDirectory,
        platform: 'win32',
        arch: 'arm64',
        download: () => {
          downloads += 1;
          return { ok: true };
        },
      });
      expect(result.ok).toBe(false);
      expect(downloads).toBe(0);
      expect(result.error).toMatch(/platform|arch|unsupported/i);
    });
  });

  it.fails('never throws when the download port fails', () => {
    withTempDir((registryDirectory) => {
      const result = provisionPinnedFfmpeg({
        registryDirectory,
        platform: 'linux',
        arch: 'x64',
        archives: fixtureArchives('linux-x64', Buffer.from('unused')),
        download: () => ({ ok: false, error: 'HTTP 404' }),
      });
      expect(result.ok).toBe(false);
      expect(result.path).toBeNull();
      expect(result.error).toMatch(/HTTP 404/);
    });
  });

  it.fails('gives up cleanly on a zip that lacks the executable entry', () => {
    withTempDir((registryDirectory) => {
      const zip = makeZip([{ name: 'COPYING.LGPLv2.1', data: Buffer.from('LGPL') }]);
      const result = provisionPinnedFfmpeg({
        registryDirectory,
        platform: 'linux',
        arch: 'x64',
        archives: fixtureArchives('linux-x64', zip),
        download: (_url, destinationPath) => {
          writeFileSync(destinationPath, zip);
          return { ok: true };
        },
      });
      expect(result.ok).toBe(false);
      expect(result.path).toBeNull();
      expect(result.error).toMatch(/ffmpeg-linux|entry|extract/i);
      expect(existsSync(join(registryDirectory, 'ffmpeg-1013', 'ffmpeg-linux'))).toBe(false);
    });
  });

  it.fails('treats an empty cached binary as absent and re-provisions it', () => {
    withTempDir((registryDirectory) => {
      const installedDir = join(registryDirectory, 'ffmpeg-1013');
      mkdirSync(installedDir, { recursive: true });
      writeFileSync(join(installedDir, 'ffmpeg-linux'), Buffer.alloc(0));
      const zip = makeZip([{ name: 'ffmpeg-linux', data: payload }]);
      let downloads = 0;

      const result = provisionPinnedFfmpeg({
        registryDirectory,
        platform: 'linux',
        arch: 'x64',
        archives: fixtureArchives('linux-x64', zip),
        download: (_url, destinationPath) => {
          downloads += 1;
          writeFileSync(destinationPath, zip);
          return { ok: true };
        },
      });

      expect(downloads).toBe(1);
      expect(result.ok).toBe(true);
      expect(result.cached).toBe(false);
      expect(readFileSync(join(installedDir, 'ffmpeg-linux'))).toEqual(payload);
    });
  });
});

describe('streaming guard — provisioning never buffers a captured clip', () => {
  it('the provisioning module never references a captured clip', () => {
    const source = readFileSync(new URL('./capture-ffmpeg-provision.mjs', import.meta.url), 'utf8');
    // Only the registry directory and the pinned archive are ever touched:
    // no `.webm` clip path appears anywhere in the module.
    expect(source).not.toMatch(/\.webm\b/);
  });
});
