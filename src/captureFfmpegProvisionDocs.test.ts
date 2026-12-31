/**
 * Docs guard for the automatic, pinned VP9-capable ffmpeg provisioning
 * (AH-0MY9ME4WC008WHHD, parent AH-0MY9DHKWJ005SF73 AC6).
 *
 * Every captured clip is made seekable automatically by a pinned Playwright
 * ffmpeg build (revision `1013`, sha256-verified, installed under
 * `<registryDirectory>/ffmpeg-1013/`) with no system ffmpeg — provisioned by
 * `npm run capture:install` or lazily at the finalise seam. This guard pins the
 * documents of record (`docs/dev/gameplay-capture.md` and `README.md`) to that
 * shipped state: the prerequisute table row can no longer imply the bundled
 * `ffmpeg-1011` performs the VP9 remux, the "No MP4 output (ffmpeg)" section
 * must describe the automatic provisioning, and the `NOT seekable` warning is
 * retained as the last-resort fallback.
 *
 * It follows the sibling docs-grep convention (`captureStreamingDocs.test.ts`):
 * assertions target headings, ids and the live constants, never prose wording.
 *
 * Acceptance criteria validated:
 *
 * - AC1: the "Seekable output (fast-forward and scrubbing)" section documents
 *   revision `1013`, sha256 verification, `<registryDirectory>/ffmpeg-1013/`,
 *   `capture:install` + lazy provisioning and the deterministic resolution
 *   order.
 * - AC2: the Playwright prerequisite table row no longer implies the bundled
 *   `ffmpeg-1011` can perform the VP9 remux.
 * - AC3: "No MP4 output (ffmpeg)" describes automatic provisioning and retains
 *   the warning as the last-resort fallback.
 * - AC4: the README capture notes describe seekable output/provisioning.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { FFMPEG_REVISION } from '../scripts/capture-ffmpeg-provision.mjs';

const DOC_PATH = path.resolve(process.cwd(), 'docs/dev/gameplay-capture.md');
const README_PATH = path.resolve(process.cwd(), 'README.md');

const captureDoc = fs.readFileSync(DOC_PATH, 'utf8');
const readme = fs.readFileSync(README_PATH, 'utf8');

/** Slices a markdown document between two headings, asserting both exist. */
function slice(doc: string, start: string, end: string): string {
  const from = doc.indexOf(start);
  expect(from, `missing section: ${start}`).toBeGreaterThanOrEqual(0);
  const to = doc.indexOf(end, from + start.length);
  expect(to, `missing section end: ${end}`).toBeGreaterThan(from);
  return doc.slice(from, to);
}

const seekableSection = slice(
  captureDoc,
  '### Seekable output (fast-forward and scrubbing)',
  '### Dev telemetry upload cap',
);

const noMp4Section = slice(
  captureDoc,
  '### No MP4 output (ffmpeg)',
  '### Rejected fallback',
);

/** The Playwright row of the "Exact tooling & versions" table. */
const playwrightRow = (() => {
  const row = captureDoc
    .split('\n')
    .find((line) => line.startsWith('| Playwright (npm) |'));
  expect(row, 'missing Playwright prerequisite table row').toBeDefined();
  return row as string;
})();

describe('Automatic VP9-capable ffmpeg provisioning is documented (AH-0MY9ME4WC008WHHD)', () => {
  it('documents the pinned build, digest check, cache path and provisioning entry points (AC1)', () => {
    expect(seekableSection).toContain(String(FFMPEG_REVISION));
    expect(seekableSection).toContain(`ffmpeg-${FFMPEG_REVISION}`);
    // sha256 verification of the downloaded archive.
    expect(seekableSection).toMatch(/sha256/i);
    // Cache location beside the Playwright browsers.
    expect(seekableSection).toContain(
      `<registryDirectory>/ffmpeg-${FFMPEG_REVISION}/`,
    );
    // The documented install command and lazy provisioning at the finalise seam.
    expect(seekableSection).toContain('capture:install');
    expect(seekableSection).toMatch(/lazi/i);
  });

  it('documents the deterministic resolution order (AC1)', () => {
    // `FFMPEG_BIN` → provisioned pinned → Playwright-bundled → `PATH`.
    expect(seekableSection).toMatch(
      /1\.\s+`FFMPEG_BIN`[\s\S]*?2\.[^\n]*ffmpeg-1013[\s\S]*?3\.[^\n]*Playwright[\s\S]*?4\.[^\n]*`PATH`/,
    );
  });

  it('retains the unseekable warning as the last-resort fallback (AC3)', () => {
    expect(seekableSection).toContain('WARNING: clip is NOT seekable');
    expect(seekableSection).toMatch(/last-resort/i);
  });

  it('no longer implies the Playwright-bundled ffmpeg-1011 performs the VP9 remux (AC2)', () => {
    expect(playwrightRow).toMatch(/ffmpeg/i);
    expect(playwrightRow).toContain(String(FFMPEG_REVISION));
    expect(playwrightRow).toMatch(/cannot|can not|can\u2019t|lacks/i);
  });

  it('describes automatic provisioning in the No MP4 output (ffmpeg) section (AC3)', () => {
    expect(noMp4Section).toContain(String(FFMPEG_REVISION));
    expect(noMp4Section).toMatch(/provision/i);
    // The old preference for the bundled binary is gone.
    expect(noMp4Section).not.toContain('It prefers the Playwright-bundled binary');
    // The warning remains the documented fallback.
    expect(noMp4Section).toMatch(/warning/i);
    expect(noMp4Section).toMatch(/last-resort/i);
  });

  it('updates the README capture notes (AC4)', () => {
    const captureSection = slice(
      readme,
      '#### Automated gameplay capture (dev tooling)',
      '#### Frame-time performance measurement (dev tooling)',
    );
    expect(captureSection).toMatch(/seekable/i);
    expect(captureSection).toContain('capture:install');
    expect(captureSection).toContain(String(FFMPEG_REVISION));
  });
});
