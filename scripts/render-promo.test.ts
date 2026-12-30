/**
 * Tests for `capture:promo` as an arc-planned document source
 * (AH-0MWPD4VV300828HE).
 *
 * The command's contract is narrow on purpose: it plans the intensity arc,
 * writes the `.otio`, and hands **that document** to `vidc render`. There is no
 * flag that selects or disables the arc, and nothing forwards `--dir` to
 * `vidc`'s own discovery. These tests pin exactly that seam plus the surviving
 * option surface, the rewritten document and the unchanged missing-binary
 * remediation.
 *
 * Everything runs against in-memory captures built through the canonical
 * serialisers and a mocked spawn: no browser, no footage, no real subprocess.
 *
 * Naming note: the plan's segments are called `cut` in *code* here, never
 * `window` — `vitest.projects.ts` classifies a file as `integration` when its
 * code mentions a DOM global, and this is a pure-Node `unit` suite.
 */

import { describe, expect, it, vi } from 'vitest';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

import {
  FIXTURE_RUN_STARTED_AT_EPOCH_MS,
  buildFixtureAnchor,
  serialiseCaptureAnchor,
  serialisePlateauSeries,
} from './intensity-arc-fixtures.mjs';
import {
  DEFAULT_INTENSITY_ARC_CONFIG,
  IntensityArcIngestError,
  IntensityArcShortfallError,
} from './intensity-arc.mjs';
import {
  BLACK_FILLER_ASSET_RELATIVE_PATH,
  DEFAULT_CAPTURE_DIR,
  DEFAULT_FADE_DURATION,
  DEFAULT_HOLD_DURATION,
  DEFAULT_PROMO_MAX_RUNS,
  DEFAULT_PROMO_MAX_WALL_CLOCK_MS,
  DEFAULT_PROMO_PATTERN,
  PROMO_FILL_SCENARIOS,
  UsageError,
  blackFillerAssetPath,
  buildVidcArgv,
  classifyRecordedRuns,
  copyBlackFiller,
  discoverCandidates,
  fillIntensityArc,
  formatArcPlan,
  inspectRecordedClip,
  main,
  parseArgs,
  planFillCaptures,
  PROMO_FILL_SNAPSHOT_MARGIN_MS,
  PROMO_FILL_TAIL_MS,
  fillCaptureArgv,
  planPromo,
  resolveOutputPaths,
  runVidc,
  shortfallsAreUnchanged,
  uniqueCaptureOutputBase,
} from './render-promo.mjs';
import { listCaptureScenarios } from './capture-scenarios.mjs';
import type { RecordRunsArgs } from './render-promo.mjs';
import {
  DEFAULT_CAPTURE_TAIL_MS,
  DEMO_GAME_OVER_DWELL_MS,
  resolveDemoGameOverDwellMs,
} from './capture-run-lifecycle.mjs';

/** One plateau per band, each comfortably above its 10/8/8/10 s target. */
const FULL_ARC_PLATEAUS = [
  { fromT: 0, toT: 8000, intensity: 0.46 },
  { fromT: 8000, toT: 16000, intensity: 0.6 },
  { fromT: 16000, toT: 27000, intensity: 0.7 },
  { fromT: 27000, toT: 38000, intensity: 0.82 },
];

/** A capture directory that exists only in memory. */
function fakeCaptureDir(stems: string[], extraFiles: string[] = []) {
  const files = new Map<string, string>();
  for (const stem of stems) {
    files.set(`${stem}.action.jsonl`, serialisePlateauSeries(FULL_ARC_PLATEAUS));
    files.set(
      `${stem}.capture.json`,
      serialiseCaptureAnchor(
        buildFixtureAnchor({
          runStartedAtEpochMs: FIXTURE_RUN_STARTED_AT_EPOCH_MS,
          captureStartedAtEpochMs: FIXTURE_RUN_STARTED_AT_EPOCH_MS,
        }),
      ),
    );
  }
  const names = [
    ...stems.map((stem) => `${stem}.webm`),
    ...stems.flatMap((stem) => [`${stem}.action.jsonl`, `${stem}.capture.json`]),
    ...extraFiles,
  ];
  return {
    files,
    deps: {
      readdirSyncImpl: () =>
        names.map((name) => ({ name, isFile: () => true })),
      readFile: (filePath: string) => {
        const name = filePath.split('/').pop() as string;
        const text = files.get(name);
        if (text === undefined) {
          const error = Object.assign(new Error(`ENOENT: ${filePath}`), {
            code: 'ENOENT',
          });
          throw error;
        }
        return text;
      },
    },
  };
}

function okResult(status = 0) {
  return { status, error: null, signal: null };
}

/**
 * A capture directory that starts **missing or empty** and becomes a full-arc
 * corpus once the injected runner records a run — the fresh-machine shape
 * (`capture-output/` absent on a clean checkout). No disk is touched.
 */
function growingCaptureDir({ startsMissing }: { startsMissing: boolean }) {
  const files = new Map<string, string>();
  let exists = !startsMissing;
  const deps = {
    readdirSyncImpl: () => {
      if (!exists) {
        throw Object.assign(new Error('ENOENT: no such file or directory'), {
          code: 'ENOENT',
        });
      }
      return [...files.keys()]
        .filter((name) => name.endsWith('.webm'))
        .map((name) => ({ name, isFile: () => true }));
    },
    readFile: (filePath: string) => {
      const name = filePath.split('/').pop() as string;
      const text = files.get(name);
      if (text === undefined) {
        throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' });
      }
      return text;
    },
  };
  const recordRuns = vi.fn(async ({ count }: { count: number }) => {
    exists = true;
    files.set('promo-fill-1.webm', '');
    files.set('promo-fill-1.action.jsonl', serialisePlateauSeries(FULL_ARC_PLATEAUS));
    files.set(
      'promo-fill-1.capture.json',
      serialiseCaptureAnchor(
        buildFixtureAnchor({
          runStartedAtEpochMs: FIXTURE_RUN_STARTED_AT_EPOCH_MS,
          captureStartedAtEpochMs: FIXTURE_RUN_STARTED_AT_EPOCH_MS,
        }),
      ),
    );
    return count;
  });
  return { deps, recordRuns };
}

function capture() {
  let text = '';
  return {
    stream: {
      write: (chunk: string) => {
        text += chunk;
        return true;
      },
    },
    read: () => text,
  };
}

describe('capture:promo argument surface (AH-0MWPD4VV300828HE)', () => {
  it('defaults to the capture directory, vidc on PATH and the dip-to-black geometry', () => {
    const options = parseArgs([]);
    expect(options.dir).toBe(DEFAULT_CAPTURE_DIR);
    expect(options.output).toBeNull();
    expect(options.pattern).toBeNull();
    expect(options.formats).toEqual([]);
    expect(options.fadeDuration).toBe(DEFAULT_FADE_DURATION);
    expect(options.holdDuration).toBe(DEFAULT_HOLD_DURATION);
    // The defaults are the planner's own, so the geometry the document declares
    // is exactly the geometry the planner accounts for.
    expect(DEFAULT_FADE_DURATION).toBe(
      String(Math.round(DEFAULT_INTENSITY_ARC_CONFIG.fadeSeconds * 1000)),
    );
    expect(DEFAULT_FADE_DURATION).toBe('333');
    expect(DEFAULT_HOLD_DURATION).toBe(
      String(Math.round(DEFAULT_INTENSITY_ARC_CONFIG.holdSeconds * 1000)),
    );
    expect(DEFAULT_HOLD_DURATION).toBe('250');
    expect(options.vidc).toBe(process.env.VIDC_BIN || 'vidc');
    expect(options.help).toBe(false);
    // The fill loop is bounded out of the box (AH-0MX2I9R9I003RJZB).
    expect(options.maxRuns).toBe(DEFAULT_PROMO_MAX_RUNS);
    expect(options.maxWallClockMs).toBe(DEFAULT_PROMO_MAX_WALL_CLOCK_MS);
  });

  it('parses every surviving override', () => {
    const options = parseArgs([
      '--dir', 'clips',
      '--output', 'out/promo.mp4',
      '--pattern', '^clip.*\\.webm$',
      '--format', '16:9',
      '--format', 'tiktok',
      '--resolution', '1280x720',
      '--fps', '60',
      '--fade-duration', '450',
      '--hold-duration', '300',
      '--max-runs', '4',
      '--max-wall-clock', '900000',
      '--overwrite',
      '--dry-run',
      '--json',
      '--vidc', '/opt/vidc',
    ]);
    expect(options).toMatchObject({
      dir: 'clips',
      output: 'out/promo.mp4',
      pattern: '^clip.*\\.webm$',
      formats: ['16:9', 'tiktok'],
      resolution: '1280x720',
      fps: '60',
      fadeDuration: '450',
      holdDuration: '300',
      maxRuns: 4,
      maxWallClockMs: 900000,
      overwrite: true,
      dryRun: true,
      json: true,
      vidc: '/opt/vidc',
    });
  });

  it('rejects any flag that would select or disable the arc', () => {
    for (const flag of ['--intensity-arc', '--arc', '--no-arc']) {
      expect(() => parseArgs([flag])).toThrow(UsageError);
      expect(() => parseArgs([flag])).toThrow(/Unknown argument/);
    }
    // `--recursive` was a vidc-discovery flag; discovery is this script's job.
    expect(() => parseArgs(['--recursive'])).toThrow(UsageError);
  });

  it('rejects an unknown argument, a missing value and an invalid pattern or fade', () => {
    expect(() => parseArgs(['--nope'])).toThrow(/Unknown argument: --nope/);
    expect(() => parseArgs(['--dir'])).toThrow(/Missing value for --dir/);
    expect(() => parseArgs(['--output', '--json'])).toThrow(/Missing value for --output/);
    expect(() => parseArgs(['--pattern', '['])).toThrow(/Invalid --pattern/);
    expect(() => parseArgs(['--fade-duration', 'fast'])).toThrow(/Invalid --fade-duration/);
    expect(() => parseArgs(['--fade-duration', '-5'])).toThrow(/Invalid --fade-duration/);
    expect(() => parseArgs(['--hold-duration', 'fast'])).toThrow(/Invalid --hold-duration/);
    expect(() => parseArgs(['--hold-duration', '-1'])).toThrow(/Invalid --hold-duration/);
    // A junction longer than the packaged black filler source is rejected.
    expect(() => parseArgs(['--fade-duration', '6000'])).toThrow(
      /does not fit inside the 300-frame/,
    );
    // Zero fades and zero hold are valid: a plain hard cut.
    expect(parseArgs(['--fade-duration', '0', '--hold-duration', '0']).holdDuration).toBe('0');
    // The fill-loop budget must be a non-negative quantity.
    expect(() => parseArgs(['--max-runs', '-1'])).toThrow(/Invalid --max-runs/);
    expect(() => parseArgs(['--max-runs', 'many'])).toThrow(/Invalid --max-runs/);
    expect(() => parseArgs(['--max-wall-clock', '-1'])).toThrow(/Invalid --max-wall-clock/);
    expect(() => parseArgs(['--max-wall-clock', 'soon'])).toThrow(/Invalid --max-wall-clock/);
    // Zero is a valid budget: it forbids recording and lets the shortfall
    // surface unchanged (used by the budget-exhaustion path).
    expect(parseArgs(['--max-runs', '0']).maxRuns).toBe(0);
    expect(parseArgs(['--max-wall-clock', '0']).maxWallClockMs).toBe(0);
  });
});

describe('capture:promo vidc handoff (AH-0MWPD4VV300828HE)', () => {
  it('always passes the .otio document as the source and never a discovery flag', () => {
    const argv = buildVidcArgv(parseArgs([]));
    expect(argv).toEqual([
      'vidc', 'render',
      '--timeline', 'capture-output/promo.otio',
      '--output', 'capture-output/promo.mp4',
      '--fade-duration', DEFAULT_FADE_DURATION,
    ]);
    for (const flag of ['--dir', '--pattern', '--recursive']) {
      expect(argv).not.toContain(flag);
    }
    // The document source is explicit, never vidc's auto-detected path.
    expect(argv).toContain('--timeline');
  });

  it('invents no vidc default other than the explicit fade duration', () => {
    // AC2: resolution, frame rate and output format are vidc's own defaults
    // until the caller selects them, so a render never silently re-encodes to a
    // geometry this repo picked. The one default this driver *does* set is the
    // cross-fade — explicit, and present exactly once (AC1).
    const argv = buildVidcArgv(parseArgs([]));
    for (const flag of ['--resolution', '--fps', '--format']) {
      expect(argv).not.toContain(flag);
    }
    expect(argv.filter((entry) => entry === '--fade-duration')).toHaveLength(1);
    expect(argv[argv.indexOf('--fade-duration') + 1]).toBe(DEFAULT_FADE_DURATION);

    // ...and a selected value is forwarded rather than dropped.
    const selected = buildVidcArgv(
      parseArgs(['--resolution', '1280x720', '--fps', '60', '--format', '16:9']),
    );
    expect(selected[selected.indexOf('--resolution') + 1]).toBe('1280x720');
    expect(selected[selected.indexOf('--fps') + 1]).toBe('60');
    expect(selected[selected.indexOf('--format') + 1]).toBe('16:9');
    // The fade default is still on the command line alongside the selections.
    expect(selected.filter((entry) => entry === '--fade-duration')).toHaveLength(1);
  });

  it('derives the document name from the output stem and keeps it beside the captures', () => {
    const options = parseArgs(['--dir', 'clips', '--output', 'clips/final-cut.mp4']);
    expect(resolveOutputPaths(options)).toEqual({
      mp4Path: 'clips/final-cut.mp4',
      otioPath: 'clips/final-cut.otio',
    });
    const argv = buildVidcArgv(options);
    expect(argv).toContain('clips/final-cut.otio');
    expect(argv).toContain('clips/final-cut.mp4');
  });

  it('forwards the surviving optional flags and nothing else', () => {
    const argv = buildVidcArgv(
      parseArgs([
        '--dir', 'clips',
        '--format', '16:9',
        '--format', 'tiktok',
        '--resolution', '1280x720',
        '--fps', '60',
        '--fade-duration', '450',
        '--overwrite',
        '--json',
        '--vidc', '/opt/vidc',
      ]),
    );
    expect(argv).toEqual([
      '/opt/vidc', 'render',
      '--timeline', 'clips/promo.otio',
      '--output', 'clips/promo.mp4',
      '--format', '16:9',
      '--format', 'tiktok',
      '--resolution', '1280x720',
      '--fps', '60',
      '--fade-duration', '450',
      '--overwrite',
      '--json',
    ]);
  });

  it('filters the capture inputs by the default pattern', () => {
    const filter = new RegExp(DEFAULT_PROMO_PATTERN);
    expect(filter.test('gameplay-1.webm')).toBe(true);
    expect(filter.test('gameplay-1.seekable.webm')).toBe(true);
    expect(filter.test('gameplay-1.partial.webm')).toBe(false);
    expect(filter.test('gameplay-1.action.jsonl')).toBe(false);

    const dir = fakeCaptureDir(['gameplay-2', 'gameplay-10'], [
      'gameplay-2.seekable.webm',
      'gameplay-2.partial.webm',
    ]);
    // The seekable remux (the renderable input) wins over the raw clip for the
    // same base stem; the salvage `.partial.webm` is never a candidate.
    expect(discoverCandidates('capture-output', DEFAULT_PROMO_PATTERN, dir.deps)).toEqual([
      'gameplay-2.seekable.webm',
      'gameplay-10.webm',
    ]);
    expect(
      discoverCandidates('capture-output', '^gameplay-10\\.webm$', dir.deps),
    ).toEqual(['gameplay-10.webm']);
  });
});

describe('capture:promo planning seam (AH-0MWPD4VV300828HE)', () => {
  it('plans the 34.4 s arc and builds a dip-to-black document from the recorded series', () => {
    const dir = fakeCaptureDir(['gameplay-1']);
    const planned = planPromo(parseArgs([]), dir.deps);

    expect(planned.captures).toHaveLength(1);
    expect(planned.plan.map((cut) => cut.band)).toEqual([
      'high',
      'medium',
      'medium+',
      'very high',
    ]);
    // Retuned arc (AH-0MY69WT6J003XRCY): 8.4 + 8 + 8 + 10 = 34.4 s of gameplay
    // plus one 250 ms black hold per junction (3 × 0.25 s) = 35.15 s rendered.
    expect(planned.totals.footageSeconds).toBeCloseTo(34.4, 6);
    expect(planned.totals.renderedSeconds).toBeCloseTo(35.15, 6);
    expect(planned.document.OTIO_SCHEMA).toBe('Timeline.1');
    expect(planned.document.metadata.vidc.intensity_arc.rendered_seconds).toBeCloseTo(
      35.15,
      6,
    );
    expect(planned.document.metadata.vidc.dip_to_black.junctions).toBe(3);
    // The document is what will be written, and it is stable.
    expect(planned.text).toBe(planPromo(parseArgs([]), dir.deps).text);
  });

  it('renders the seekable remux and names it in the document (AH-0MX0RJJJ7003C44O)', () => {
    const dir = fakeCaptureDir(['gameplay-1'], ['gameplay-1.seekable.webm']);
    const planned = planPromo(parseArgs([]), dir.deps);

    // The duration-bearing remux is the candidate, not the raw clip.
    expect(planned.candidates).toEqual(['gameplay-1.seekable.webm']);
    for (const cut of planned.plan) {
      expect(cut.sourceClip).toBe('gameplay-1.seekable.webm');
    }
    const document = planned.document as unknown as {
      tracks: { children: Array<{ children: Array<{ OTIO_SCHEMA: string; metadata: { vidc?: { intensity_band?: string } }; media_reference: { target_url: string } }> }> };
    };
    const clips = document.tracks.children
      .flatMap((track) => track.children)
      .filter((child) => child.OTIO_SCHEMA === 'Clip.1')
      .filter((child) => child.metadata.vidc?.intensity_band !== undefined);
    expect(clips.length).toBe(planned.plan.length);
    for (const clip of clips) {
      expect(clip.media_reference.target_url).toBe('gameplay-1.seekable.webm');
    }
  });

  it('declares the CLI fade and hold it was given, without growing the footage', () => {
    const dir = fakeCaptureDir(['gameplay-1']);
    const planned = planPromo(
      parseArgs(['--fade-duration', '500', '--hold-duration', '400']),
      dir.deps,
    );

    expect(planned.config.fadeSeconds).toBe(0.5);
    expect(planned.config.holdSeconds).toBe(0.4);
    // The fades overlap the black filler, so a longer fade changes no footage —
    // only the holds extend the rendered timeline (3 × 0.4 s).
    expect(planned.totals.footageSeconds).toBeCloseTo(34.4, 6);
    expect(planned.totals.fadeSeconds).toBeCloseTo(
      (planned.plan.length - 1) * 2 * 0.5,
      9,
    );
    expect(planned.totals.renderedSeconds).toBeCloseTo(35.6, 6);
    expect(planned.document.metadata.vidc.dip_to_black.fade_frames).toBe(15);
    expect(planned.document.metadata.vidc.dip_to_black.hold_frames).toBe(12);
  });

  it('fails with the ingest error when no capture has a usable series', () => {
    const dir = fakeCaptureDir([]);
    const warn = vi.fn();
    let captured: unknown;
    try {
      planPromo(parseArgs([]), { ...dir.deps, warn });
    } catch (error) {
      captured = error;
    }
    expect(captured).toBeInstanceOf(IntensityArcIngestError);
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns once per capture that cannot join to its video', () => {
    const dir = fakeCaptureDir(
      ['gameplay-1'],
      [],
    );
    // Drop the very-high stretch so the arc cannot be filled, and drop an
    // anchor so a second capture is skipped with exactly one warning.
    dir.files.set(
      'gameplay-2.action.jsonl',
      serialisePlateauSeries([{ fromT: 0, toT: 4000, intensity: 0.82 }]),
    );
    dir.files.set('gameplay-2.webm', '');
    const names = ['gameplay-1.webm', 'gameplay-2.webm'];
    const deps = {
      readdirSyncImpl: () =>
        names.map((name) => ({ name, isFile: () => true })),
      readFile: (filePath: string) => {
        const name = filePath.split('/').pop() as string;
        const text = dir.files.get(name);
        if (text === undefined) {
          throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' });
        }
        return text;
      },
      warn: vi.fn(),
    };
    const planned = planPromo(parseArgs([]), deps);
    expect(planned.skipped).toHaveLength(1);
    expect(planned.skipped[0].reason).toBe('missing-anchor');
    expect(deps.warn).toHaveBeenCalledTimes(1);
  });

  it('surfaces a band shortfall as an arc error', () => {
    const dir = fakeCaptureDir(['gameplay-1']);
    // Truncate the very-high stretch to 5 s.
    dir.files.set(
      'gameplay-1.action.jsonl',
      serialisePlateauSeries(FULL_ARC_PLATEAUS.map((plateau) =>
        plateau.intensity === 0.82 ? { ...plateau, toT: 32000 } : plateau,
      )),
    );
    let captured: unknown;
    try {
      planPromo(parseArgs([]), dir.deps);
    } catch (error) {
      captured = error;
    }
    expect(captured).toBeInstanceOf(IntensityArcShortfallError);
    expect((captured as Error).message).toMatch(/very high/);
  });
});

describe('capture:promo black filler (AH-0MX8097QJ005LUUV)', () => {
  it('ships the pure-black filler asset the document references', () => {
    const assetPath = blackFillerAssetPath();
    expect(assetPath.endsWith(join(...BLACK_FILLER_ASSET_RELATIVE_PATH.split('/')))).toBe(true);
    expect(existsSync(assetPath)).toBe(true);
    // A VP9 black frame is tiny; an empty or truncated asset would not decode.
    expect(statSync(assetPath).size).toBeGreaterThan(1000);
  });

  it('copies the packaged filler next to the document, by bare basename', () => {
    const copies: Array<[string, string]> = [];
    const result = copyBlackFiller({
      dir: 'capture-output',
      windowCount: 4,
      config: DEFAULT_INTENSITY_ARC_CONFIG,
      rate: 30,
      exists: () => true,
      copyFile: (source, destination) => copies.push([source, destination]),
    });

    expect(result).toEqual({
      path: "capture-output/promo-black.webm",
      copied: true,
      error: null,
    });
    expect(copies).toHaveLength(1);
    expect(copies[0]![0]).toBe(blackFillerAssetPath());
    expect(copies[0]![1]).toBe('capture-output/promo-black.webm');
  });

  it('copies nothing when there is no junction (single window or hard cuts)', () => {
    const copyFile = () => {
      throw new Error('must not copy');
    };
    expect(
      copyBlackFiller({ dir: 'd', windowCount: 1, exists: () => true, copyFile }),
    ).toEqual({ path: null, copied: false, error: null });
    expect(
      copyBlackFiller({
        dir: 'd',
        windowCount: 4,
        config: { ...DEFAULT_INTENSITY_ARC_CONFIG, fadeSeconds: 0, holdSeconds: 0 },
        exists: () => true,
        copyFile,
      }),
    ).toEqual({ path: null, copied: false, error: null });
  });

  it('reports a missing packaged asset with actionable remediation', () => {
    const result = copyBlackFiller({
      dir: 'capture-output',
      windowCount: 4,
      exists: () => false,
      copyFile: () => {
        throw new Error('must not copy');
      },
    });

    expect(result.copied).toBe(false);
    expect(result.error).toMatch(/packaged pure-black filler is missing/);
    expect(result.error).toMatch(/public\/assets\/promo\/black-filler\.webm/);
  });

  it('reports a failed copy instead of rendering against missing media', () => {
    const result = copyBlackFiller({
      dir: 'capture-output',
      windowCount: 4,
      exists: () => true,
      copyFile: () => {
        throw new Error('EACCES: permission denied');
      },
    });

    expect(result.copied).toBe(false);
    expect(result.error).toMatch(/Could not copy the pure-black filler/);
    expect(result.error).toContain('EACCES');
  });

  it('fails the run (exit 1) when the filler cannot be staged', async () => {
    const dir = fakeCaptureDir(['gameplay-1']);
    const written: string[] = [];
    const err = capture();
    const code = await main([], {
      ...dir.deps,
      spawnSyncImpl: vi.fn(() => okResult(0)),
      writeFile: (path) => written.push(path),
      makeDir: () => {},
      copyBlackFiller: () => ({
        path: 'capture-output/promo-black.webm',
        copied: false,
        error: 'The packaged pure-black filler is missing.',
      }),
      stderr: err.stream,
    });

    expect(code).toBe(1);
    expect(err.read()).toContain('packaged pure-black filler is missing');
    // The document is not written and vidc never runs without its media.
    expect(written).toEqual([]);
  });

  it('stages the filler for the planned junctions before writing the document', async () => {
    const dir = fakeCaptureDir(['gameplay-1']);
    const calls: unknown[] = [];
    const order: string[] = [];
    const code = await main([], {
      ...dir.deps,
      spawnSyncImpl: vi.fn(() => okResult(0)),
      writeFile: (path) => order.push(`write:${path}`),
      makeDir: () => {},
      copyBlackFiller: (args) => {
        calls.push(args);
        order.push('copy-filler');
        return { path: 'capture-output/promo-black.webm', copied: true, error: null };
      },
      stderr: capture().stream,
    });

    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      dir: 'capture-output',
      windowCount: 4,
      rate: 30,
      config: expect.objectContaining({ fadeSeconds: 0.333, holdSeconds: 0.25 }),
    });
    // The media is in place before the document that references it is written.
    expect(order).toEqual(['copy-filler', 'write:capture-output/promo.otio']);
  });
});

describe('capture:promo CLI (AH-0MWPD4VV300828HE)', () => {
  it('prints usage and exits 0 for --help without planning or spawning vidc', async () => {
    const spawnSyncImpl = vi.fn();
    const out = capture();
    const code = await main(['--help'], { spawnSyncImpl, stdout: out.stream });
    expect(code).toBe(0);
    expect(spawnSyncImpl).not.toHaveBeenCalled();
    expect(out.read()).toContain('node scripts/render-promo.mjs');
    // The help describes the arc and advertises no arc flag.
    expect(out.read()).toMatch(/intensity arc/i);
    expect(out.read()).not.toContain('--intensity-arc');
    expect(out.read()).not.toContain('--arc ');
    // The help documents the dip-to-black and both geometry flags.
    expect(out.read()).toMatch(/dip-to-black/i);
    expect(out.read()).toContain('--fade-duration <ms>');
    expect(out.read()).toContain('--hold-duration <ms>');
    expect(out.read()).toContain('333');
    expect(out.read()).toContain('250');
  });

  it('prints the usage text and exits 2 for a rejected flag', async () => {
    const spawnSyncImpl = vi.fn();
    const err = capture();
    const code = await main(['--intensity-arc'], { spawnSyncImpl, stderr: err.stream });
    expect(code).toBe(2);
    expect(spawnSyncImpl).not.toHaveBeenCalled();
    expect(err.read()).toContain('Unknown argument: --intensity-arc');
    expect(err.read()).toContain('Usage:');
  });

  it('writes the document and renders it, propagating vidc the exit code', async () => {
    const dir = fakeCaptureDir(['gameplay-1']);
    const spawnSyncImpl = vi.fn(() => okResult(7));
    const written: Array<{ path: string; text: string }> = [];
    const err = capture();
    const code = await main(['--json'], {
      ...dir.deps,
      spawnSyncImpl,
      writeFile: (path, text) => written.push({ path, text }),
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stderr: err.stream,
    });

    expect(code).toBe(7);
    expect(written).toHaveLength(1);
    expect(written[0].path).toBe('capture-output/promo.otio');
    expect(JSON.parse(written[0].text).OTIO_SCHEMA).toBe('Timeline.1');
    expect(spawnSyncImpl).toHaveBeenCalledTimes(1);
    const [command, args] = spawnSyncImpl.mock.calls[0] as unknown as [string, string[]];
    expect(command).toBe('vidc');
    expect(args).toContain('--timeline');
    expect(args[args.indexOf('--timeline') + 1]).toBe('capture-output/promo.otio');
    expect(args[args.indexOf('--output') + 1]).toBe('capture-output/promo.mp4');
    expect(args).not.toContain('--dir');
    expect(args).not.toContain('--pattern');
    expect(err.read()).toBe('');
  });

  it('rewrites a stale document instead of letting it drive the render', async () => {
    const dir = fakeCaptureDir(['gameplay-1']);
    const written: Array<{ path: string; text: string }> = [];
    await main([], {
      ...dir.deps,
      spawnSyncImpl: vi.fn(() => okResult(0)),
      writeFile: (path, text) => written.push({ path, text }),
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stderr: capture().stream,
    });
    // A pre-existing (stale) document on disk is simply replaced: the plan is
    // written unconditionally before the render.
    expect(written[0].text).not.toContain('stale');
    const fresh = planPromo(parseArgs([]), dir.deps).text;
    expect(written[0].text).toBe(fresh);
  });

  it('prints the arc plan and the vidc argv for --dry-run without writing or spawning', async () => {
    const dir = fakeCaptureDir(['gameplay-1']);
    const spawnSyncImpl = vi.fn();
    const writeFile = vi.fn();
    const out = capture();
    const code = await main(['--dry-run'], {
      ...dir.deps,
      spawnSyncImpl,
      writeFile,
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stdout: out.stream,
      stderr: capture().stream,
    });

    expect(code).toBe(0);
    expect(spawnSyncImpl).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    const text = out.read();
    expect(text).toContain('Intensity arc plan');
    expect(text).toContain('high');
    expect(text).toContain('very high');
    expect(text).toContain('rendered 35.15s');
    expect(text).toContain('dip-to-black');
    expect(text).toContain('"render"');
    expect(text).toContain('promo.otio');
  });

  it('an empty capture directory records rather than failing when budget allows (fresh machine)', async () => {
    const { deps, recordRuns } = growingCaptureDir({ startsMissing: false });
    const spawnSyncImpl = vi.fn(() => okResult(0));
    const writeFile = vi.fn();
    const err = capture();
    const code = await main([], {
      ...deps,
      recordRuns,
      spawnSyncImpl,
      writeFile,
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stderr: err.stream,
      now: () => 1736899200000,
    });

    expect(code).toBe(0);
    // The empty dir is a full-corpus shortfall: every band at 0 s.
    expect(err.read()).toMatch(
      /very high\s+needs 10\.000s, longest available 0\.000s, deficit 10\.000s/,
    );
    expect(err.read()).not.toContain('No usable capture remains');
    expect(recordRuns).toHaveBeenCalledTimes(1);
    // One run per missing band on a fresh machine (all four bands are short).
    expect(recordRuns).toHaveBeenCalledWith(
      expect.objectContaining({ count: 4, attempt: 1 }),
    );
    expect(spawnSyncImpl).toHaveBeenCalledTimes(1);
    expect(writeFile).toHaveBeenCalledTimes(1);
  });

  it('fails with the per-band shortfall when an empty directory cannot record (budget 0)', async () => {
    const dir = fakeCaptureDir([]);
    const spawnSyncImpl = vi.fn();
    const writeFile = vi.fn();
    const recordRuns = vi.fn();
    const err = capture();
    const code = await main(['--max-runs', '0'], {
      ...dir.deps,
      recordRuns,
      spawnSyncImpl,
      writeFile,
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stderr: err.stream,
    });

    expect(code).toBe(1);
    expect(recordRuns).not.toHaveBeenCalled();
    expect(spawnSyncImpl).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(err.read()).toMatch(/very high: needs 10s, longest available 0s/);
  });

  it('keeps the missing-vidc remediation (exit 127)', async () => {
    const dir = fakeCaptureDir(['gameplay-1']);
    const error = Object.assign(new Error('spawn vidc ENOENT'), { code: 'ENOENT' });
    const spawnSyncImpl = vi.fn(() => ({ status: null, error, signal: null }));
    const err = capture();
    const code = await main([], {
      ...dir.deps,
      spawnSyncImpl,
      writeFile: () => {},
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stderr: err.stream,
    });
    expect(code).toBe(127);
    expect(err.read()).toContain('vidc executable not found');
    expect(err.read()).toContain('video_compiler repository');
  });
});

describe('capture:promo subprocess seam (AH-0MWPD4VV300828HE)', () => {
  it('forwards the vidc exit code and inherits stdio', () => {
    const spawnSyncImpl = vi.fn(() => okResult(7));
    const result = runVidc(['vidc', 'render', '--output', 'x.mp4'], {
      spawnSyncImpl,
      platform: 'linux',
    });
    expect(result).toEqual({ code: 7, error: null });
    expect(spawnSyncImpl).toHaveBeenCalledWith('vidc', ['render', '--output', 'x.mp4'], {
      stdio: 'inherit',
    });
  });

  it('reports a signal termination as a failure', () => {
    const spawnSyncImpl = vi.fn(() => ({ status: null, error: null, signal: 'SIGKILL' }));
    const result = runVidc(['vidc', 'render'], { spawnSyncImpl, platform: 'linux' });
    expect(result.code).toBe(1);
    expect(result.error).toContain('SIGKILL');
  });

  it('resolves an npm-linked vidc.cmd shim from PATH on Windows and quotes arguments (AH-0MYAHDP16007FIME)', () => {
    const spawnSyncImpl = vi.fn(() => okResult(0));
    const npmDir = 'C:\\Users\\Ross Smith\\AppData\\Roaming\\npm';
    const vidcCmd = `${npmDir}\\vidc.cmd`;
    const existsSyncImpl = vi.fn(
      (candidate: string) => candidate.toLowerCase() === vidcCmd.toLowerCase(),
    );
    const result = runVidc(
      [
        'vidc',
        'render',
        '--timeline',
        'C:\\Users\\Ross Smith\\proj\\promo.otio',
        '--output',
        'out.mp4',
      ],
      {
        spawnSyncImpl,
        platform: 'win32',
        env: { Path: npmDir, PATHEXT: '.COM;.EXE;.BAT;.CMD' },
        existsSyncImpl,
      },
    );
    expect(result).toEqual({ code: 0, error: null });
    expect(spawnSyncImpl).toHaveBeenCalledTimes(1);
    const [command, args, options] = spawnSyncImpl.mock.calls[0] as unknown as [
      string,
      string[],
      { stdio: string },
    ];
    expect(command).toBe('cmd.exe');
    expect(options).toEqual({ stdio: 'inherit' });
    expect(args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    // PATHEXT spells the extension `.CMD`; Windows paths are case-insensitive,
    // so compare the resolved command line case-insensitively.
    expect(args[3]!.toLowerCase()).toBe(
      `""${vidcCmd}" render --timeline "C:\\Users\\Ross Smith\\proj\\promo.otio" --output out.mp4"`.toLowerCase(),
    );
  });

  it('resolves an explicit --vidc shim path on Windows (AH-0MYAHDP16007FIME)', () => {
    const spawnSyncImpl = vi.fn(() => okResult(0));
    const vidcCmd = 'D:\\tools\\video_compiler\\vidc.cmd';
    const result = runVidc([vidcCmd, 'render'], {
      spawnSyncImpl,
      platform: 'win32',
      env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
      existsSyncImpl: (candidate: string) => candidate.toLowerCase() === vidcCmd.toLowerCase(),
    });
    expect(result).toEqual({ code: 0, error: null });
    const [command, args] = spawnSyncImpl.mock.calls[0] as unknown as [string, string[]];
    expect(command).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(args[args.length - 1]).toBe(`""${vidcCmd}" render"`);
  });

  it('keeps the exit-127 install hint on Windows when no shim resolves (AH-0MYAHDP16007FIME)', () => {
    const spawnSyncImpl = vi.fn();
    const result = runVidc(['vidc', 'render'], {
      spawnSyncImpl,
      platform: 'win32',
      env: { Path: 'C:\\empty', PATHEXT: '.EXE;.CMD' },
      existsSyncImpl: () => false,
    });
    expect(result.code).toBe(127);
    expect(result.error).toContain('vidc executable not found');
    expect(result.error).toContain('video_compiler repository');
    expect(spawnSyncImpl).not.toHaveBeenCalled();
  });

  it('renders the plan text with per-band achieved seconds', () => {
    const dir = fakeCaptureDir(['gameplay-1']);
    const options = parseArgs([]);
    const planned = planPromo(options, dir.deps);
    const text = formatArcPlan(planned, options, buildVidcArgv(options));
    for (const band of DEFAULT_INTENSITY_ARC_CONFIG.bands) {
      expect(text).toContain(band.name);
      expect(text).toContain(`target ${String(band.targetSeconds).padStart(2)}s`);
    }
    expect(text).toContain('4 cuts from 1 capture(s)');
  });
});

describe('capture:promo fill loop (AH-0MX2I9R9I003RJZB)', () => {
  /**
   * The full-arc corpus with its very-high plateau truncated to 5 s — the
   * committed `short-band` fixture's shape, so the planner reports a single
   * `very high` shortfall (needs 10 s, longest available 5 s).
   */
  function shortVeryHighCorpus() {
    const dir = fakeCaptureDir(['gameplay-1']);
    dir.files.set(
      'gameplay-1.action.jsonl',
      grownSeries(32000),
    );
    return dir;
  }

  /** The full-arc plateaus with the very-high plateau ending at `toT`. */
  function grownSeries(veryHighToT: number) {
    return serialisePlateauSeries(
      FULL_ARC_PLATEAUS.map((plateau) =>
        plateau.intensity === 0.82 ? { ...plateau, toT: veryHighToT } : plateau,
      ),
    );
  }

  /** A capture runner that grows the very-high plateau by 4 s per batch. */
  function growingRunner(
    dir: ReturnType<typeof fakeCaptureDir>,
    events: string[] = [],
  ) {
    let veryHighToT = 32000;
    return vi.fn(async ({ count }: { count: number }) => {
      events.push(`record:${count}`);
      veryHighToT += 4000;
      dir.files.set('gameplay-1.action.jsonl', grownSeries(veryHighToT));
      return count;
    });
  }

  it('records nothing when the corpus already fills the arc (AC1)', async () => {
    const dir = fakeCaptureDir(['gameplay-1']);
    const recordRuns = vi.fn();
    const report = await fillIntensityArc(parseArgs([]), {
      ...dir.deps,
      recordRuns,
      stderr: capture().stream,
      now: () => 1736899200000,
    });

    expect(report.status).toBe('filled');
    expect(report.runsRecorded).toBe(0);
    expect(recordRuns).not.toHaveBeenCalled();
  });

  it('propagates a non-corpus planning error instead of recording', async () => {
    const recordRuns = vi.fn();
    const boom = new Error('unexpected planning failure');
    await expect(
      fillIntensityArc(parseArgs([]), {
        plan: () => {
          throw boom;
        },
        recordRuns,
        stderr: capture().stream,
      }),
    ).rejects.toBe(boom);
    // Only the "no usable corpus yet" errors start a recording; anything else
    // is a genuine failure the operator must see.
    expect(recordRuns).not.toHaveBeenCalled();
  });

  it('records, re-plans after each batch and only then fills (AC2)', async () => {
    const dir = shortVeryHighCorpus();
    const events: string[] = [];
    const recordRuns = growingRunner(dir, events);
    let planCalls = 0;
    const plan = vi.fn((opts: ReturnType<typeof parseArgs>) => {
      planCalls += 1;
      return planPromo(opts, dir.deps);
    });

    const report = await fillIntensityArc(parseArgs([]), {
      ...dir.deps,
      plan,
      recordRuns,
      stderr: capture().stream,
      now: () => 1736899200000,
    });

    expect(report.status).toBe('filled');
    // Two batches were needed: 5 s -> 9 s (still short) -> 13 s (filled).
    expect(recordRuns).toHaveBeenCalledTimes(2);
    expect(report.runsRecorded).toBe(2);
    // One plan per batch plus the final, successful plan.
    expect(planCalls).toBe(3);
    // Batch size is one run per short band.
    expect(events).toEqual(['record:1', 'record:1']);
  });

  it('spawns vidc exactly once, after the last recorded batch (AC2)', async () => {
    const dir = shortVeryHighCorpus();
    const events: string[] = [];
    const recordRuns = growingRunner(dir, events);
    const spawnSyncImpl = vi.fn(() => {
      events.push('render');
      return okResult(0);
    });

    const code = await main([], {
      ...dir.deps,
      recordRuns,
      spawnSyncImpl,
      writeFile: () => {},
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stderr: capture().stream,
      now: () => 1736899200000,
    });

    expect(code).toBe(0);
    expect(spawnSyncImpl).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['record:1', 'record:1', 'render']);
  });

  it('fails with the per-band detail and renders nothing when the run budget is spent (AC3)', async () => {
    const dir = shortVeryHighCorpus();
    const recordRuns = vi.fn(async () => {}); // never grows the corpus
    const spawnSyncImpl = vi.fn();
    const writeFile = vi.fn();
    const err = capture();

    const code = await main(['--max-runs', '2'], {
      ...dir.deps,
      recordRuns,
      spawnSyncImpl,
      writeFile,
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stderr: err.stream,
      now: () => 1736899200000,
    });

    expect(code).toBe(1);
    expect(recordRuns).toHaveBeenCalledTimes(2);
    expect(spawnSyncImpl).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(err.read()).toMatch(/very high: needs 10s, longest available 5s/);
  });

  it('fails without recording when the wall-clock budget is already spent (AC3)', async () => {
    const dir = shortVeryHighCorpus();
    const recordRuns = vi.fn(async () => {});
    const err = capture();

    const code = await main(['--max-wall-clock', '0'], {
      ...dir.deps,
      recordRuns,
      spawnSyncImpl: vi.fn(),
      writeFile: vi.fn(),
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stderr: err.stream,
      now: () => 1736899200000,
    });

    expect(code).toBe(1);
    expect(recordRuns).not.toHaveBeenCalled();
    expect(err.read()).toMatch(/very high: needs 10s, longest available 5s/);
  });

  it('prints per-band required, longest available and deficit on every attempt (AC6)', async () => {
    const dir = shortVeryHighCorpus();
    const err = capture();

    await main(['--max-runs', '1'], {
      ...dir.deps,
      recordRuns: vi.fn(async () => {}),
      spawnSyncImpl: vi.fn(),
      writeFile: vi.fn(),
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stderr: err.stream,
      now: () => 1736899200000,
    });

    expect(err.read()).toMatch(
      /very high\s+needs 10\.000s, longest available 5\.000s, deficit 5\.000s/,
    );
  });

  it('reports the deficits and the first batch size for --dry-run without recording, writing or spawning (AC5)', async () => {
    const dir = shortVeryHighCorpus();
    const recordRuns = vi.fn();
    const spawnSyncImpl = vi.fn();
    const writeFile = vi.fn();
    const out = capture();

    const code = await main(['--dry-run'], {
      ...dir.deps,
      recordRuns,
      spawnSyncImpl,
      writeFile,
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stdout: out.stream,
      stderr: capture().stream,
      now: () => 1736899200000,
    });

    expect(code).toBe(0);
    expect(recordRuns).not.toHaveBeenCalled();
    expect(spawnSyncImpl).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    const text = out.read();
    expect(text).toContain('Intensity arc fill (dry run)');
    expect(text).toMatch(
      /very high\s+needs 10\.000s, longest available 5\.000s, deficit 5\.000s/,
    );
    expect(text).toMatch(/Would record up to 1 run/);
    expect(text).toContain('vidc not spawned');
  });

  it('records from a missing capture directory instead of exiting with the old remediation (fresh machine)', async () => {
    const { deps, recordRuns } = growingCaptureDir({ startsMissing: true });
    const events: string[] = [];
    const spawnSyncImpl = vi.fn(() => {
      events.push('render');
      return okResult(0);
    });
    const err = capture();
    const code = await main([], {
      ...deps,
      recordRuns: vi.fn(async (args) => {
        events.push('record');
        return recordRuns(args);
      }),
      spawnSyncImpl,
      writeFile: () => {},
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stderr: err.stream,
      now: () => 1736899200000,
    });

    expect(code).toBe(0);
    // The old exit is gone: a missing dir is a corpus with no footage.
    expect(err.read()).not.toContain('Capture directory not found');
    expect(err.read()).toMatch(/very high\s+needs 10\.000s, longest available 0\.000s/);
    expect(recordRuns).toHaveBeenCalledTimes(1);
    expect(spawnSyncImpl).toHaveBeenCalledTimes(1);
    // Recording happens before the single render.
    expect(events).toEqual(['record', 'render']);
  });

  it('reports a missing directory as a full-corpus shortfall for --dry-run (AC5)', async () => {
    const { deps, recordRuns } = growingCaptureDir({ startsMissing: true });
    const spawnSyncImpl = vi.fn();
    const writeFile = vi.fn();
    const out = capture();
    const code = await main(['--dry-run'], {
      ...deps,
      recordRuns,
      spawnSyncImpl,
      writeFile,
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stdout: out.stream,
      stderr: capture().stream,
    });

    expect(code).toBe(0);
    expect(recordRuns).not.toHaveBeenCalled();
    expect(spawnSyncImpl).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    const text = out.read();
    expect(text).toContain('Intensity arc fill (dry run)');
    expect(text).toMatch(
      /very high\s+needs 10\.000s, longest available 0\.000s, deficit 10\.000s/,
    );
    expect(text).toMatch(/Would record up to 4 run/);
    expect(text).toContain('vidc not spawned');
  });

  it('never overwrites an existing timestamped stem (AC4)', () => {
    const base = 'capture-output/promo-fill-2026-11-30T14-00-00-000Z-a1.webm';
    const taken = new Set([base]);
    const unique = uniqueCaptureOutputBase(base, 1, {
      exists: (path) => taken.has(path),
    });
    expect(unique).not.toBe(base);
    expect(taken.has(unique)).toBe(false);
    // A free base is returned untouched.
    expect(uniqueCaptureOutputBase(base, 1)).toBe(base);

    // A multi-run batch checks every path it would write, not just the first.
    const batchBase = 'capture-output/promo-fill-2026-11-30T14-00-00-000Z-a2.webm';
    const batchPaths = (candidate: string) => [
      candidate.replace(/\.webm$/, '-1.webm'),
      candidate.replace(/\.webm$/, '-2.webm'),
    ];
    const takenBatch = new Set(batchPaths(batchBase));
    const uniqueBatch = uniqueCaptureOutputBase(batchBase, 2, {
      exists: (path) => takenBatch.has(path),
      resolveOutputPaths: (candidate) => batchPaths(candidate),
    });
    expect(batchPaths(uniqueBatch).some((path) => takenBatch.has(path))).toBe(false);
  });

  it('records the crafted promo scenarios, not the weak-start demo (audit fix)', () => {
    // The manual audit found the demo never sustains the arc's very-high band,
    // so the fill loop must record the hand-authored promo catalogue instead.
    const promoScenarios = listCaptureScenarios()
      .filter((scenario) => scenario.kind === 'promo')
      .map((scenario) => scenario.name);
    expect(promoScenarios.length).toBeGreaterThan(0);
    expect([...PROMO_FILL_SCENARIOS]).toEqual(promoScenarios);
    // Dense/high-tier showcases lead the rotation, so the first batch aims at
    // the hardest bands first.
    expect(PROMO_FILL_SCENARIOS[0]).toBe('promo-blitz-hook');
  });

  it('rotates the promo scenario catalogue across batches', () => {
    const scenarios = ['a', 'b', 'c'];
    expect(planFillCaptures(2, 0, scenarios)).toEqual(['a', 'b']);
    // The next batch continues where the last one stopped rather than repeating.
    expect(planFillCaptures(2, 2, scenarios)).toEqual(['c', 'a']);
    // A negative/oversized offset is normalised, never an out-of-range index.
    expect(planFillCaptures(2, -1, scenarios)).toEqual(['c', 'a']);
    expect(planFillCaptures(2, 5, scenarios)).toEqual(['c', 'a']);
    // Everything is cycled exactly: three runs cover the whole catalogue once.
    expect(planFillCaptures(3, 0, scenarios)).toEqual(['a', 'b', 'c']);
    // An empty catalogue (no promo build) falls back to the plain demo (null).
    expect(planFillCaptures(2, 0, [])).toEqual([null, null]);
    // Zero/negative counts plan nothing.
    expect(planFillCaptures(0, 0, scenarios)).toEqual([]);
    expect(planFillCaptures(-1, 0, scenarios)).toEqual([]);
  });

  it('advances scenarioOffset by the batch size so batches keep rotating', async () => {
    const dir = shortVeryHighCorpus();
    const calls: Array<{ count: number; scenarioOffset: number }> = [];
    const recordRuns = vi.fn(async ({ count, scenarioOffset }: {
      count: number;
      scenarioOffset: number;
    }) => {
      calls.push({ count, scenarioOffset });
      return count;
    });

    await fillIntensityArc(parseArgs(['--max-runs', '2']), {
      ...dir.deps,
      recordRuns,
      stderr: capture().stream,
      now: () => 1736899200000,
    }).catch(() => {});

    // One run per short band, and each batch starts where the previous ended.
    expect(calls).toEqual([
      { count: 1, scenarioOffset: 0 },
      { count: 1, scenarioOffset: 1 },
    ]);
  });

  it('bounds a fill attempt generously so it is not over after three attempts', () => {
    // The manual audit found the earlier default (10 runs, one per short band)
    // spent the budget in three attempts. The cap now sits well above a normal
    // fill and the wall-clock budget is the real guard.
    expect(DEFAULT_PROMO_MAX_RUNS).toBeGreaterThanOrEqual(40);
    expect(DEFAULT_PROMO_MAX_WALL_CLOCK_MS).toBeGreaterThanOrEqual(30 * 60 * 1000);
  });
});

describe('capture:promo fill loop observes its own captures (AH-0MXQ4DSHX002RCEZ)', () => {
  /**
   * The 21-attempt failure this item fixes: every recorded run ends in the
   * salvage path, so no `<stem>.webm` ever joins the corpus and the planner's
   * shortfall is identical on every attempt.
   */
  function failedClipRecord(overrides: Record<string, unknown> = {}) {
    return {
      ok: false,
      index: 1,
      output: 'capture-output/promo-fill-a1-1.webm',
      scenario: 'promo-blitz-hook',
      error: 'ERR_STRING_TOO_LONG',
      salvagedBytes: 335894591,
      partialPath: 'capture-output/promo-fill-a1-1.partial.webm',
      salvageMessage: 'Salvaged 335894591 B at capture-output/promo-fill-a1-1.partial.webm',
      ...overrides,
    };
  }

  function usableClipRecord(output: string) {
    return { ok: true, index: 1, output, scenario: 'promo-blitz-hook' };
  }

  /** A CLI harness: no vidc, no document write, captured stderr. */
  function cliHarness(
    argv: readonly string[],
    recordRuns: (args: RecordRunsArgs) => Promise<unknown>,
  ) {
    const dir = shortVeryHighCorpusForFailure();
    const spawnSyncImpl = vi.fn(() => okResult(0));
    const writeFile = vi.fn();
    const err = capture();
    const run = () =>
      main(argv, {
        ...dir.deps,
        recordRuns,
        spawnSyncImpl,
        writeFile,
        makeDir: () => {},
        copyBlackFiller: () => ({ path: null, copied: false, error: null }),
        stderr: err.stream,
        now: () => 1736899200000,
      });
    return { dir, spawnSyncImpl, writeFile, err, run };
  }

  /** The short-corpus fixture, re-declared so this suite stays self-contained. */
  function shortVeryHighCorpusForFailure() {
    const dir = fakeCaptureDir(['gameplay-1']);
    dir.files.set(
      'gameplay-1.action.jsonl',
      serialisePlateauSeries(
        FULL_ARC_PLATEAUS.map((plateau) =>
          plateau.intensity === 0.82 ? { ...plateau, toT: 32000 } : plateau,
        ),
      ),
    );
    return dir;
  }

  it('stops on a failed capture and never renders (AC1)', async () => {
    const recordRuns = vi.fn(async () => [failedClipRecord()]);
    const { spawnSyncImpl, writeFile, err, run } = cliHarness([], recordRuns);

    const code = await run();

    expect(code).toBe(1);
    // Exactly one recording attempt: the loop no longer re-records a run that
    // cannot produce footage.
    expect(recordRuns).toHaveBeenCalledTimes(1);
    expect(spawnSyncImpl).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    const text = err.read();
    expect(text).toMatch(/usable capture/i);
    expect(text).toContain('ERR_STRING_TOO_LONG');
    expect(text).toContain('promo-fill-a1-1.partial.webm');
  });

  it('never blames the arc for a capture failure (AC3)', async () => {
    const recordRuns = vi.fn(async () => [failedClipRecord()]);
    const { err, run } = cliHarness([], recordRuns);

    await run();

    const text = err.read();
    // The shortfall's own remediation ("retune DEFAULT_INTENSITY_ARC_CONFIG")
    // is advice for footage that exists; here the footage never landed.
    expect(text).not.toMatch(/DEFAULT_INTENSITY_ARC_CONFIG/);
    expect(text).not.toMatch(/retune/i);
  });

  it('exposes the failed clip on the thrown error (AC1)', async () => {
    const recordRuns = vi.fn(async () => [failedClipRecord()]);
    const dir = shortVeryHighCorpusForFailure();

    await expect(
      fillIntensityArc(parseArgs([]), {
        ...dir.deps,
        recordRuns,
        stderr: capture().stream,
        now: () => 1736899200000,
      }),
    ).rejects.toMatchObject({
      name: 'PromoCaptureFailureError',
      partialPath: 'capture-output/promo-fill-a1-1.partial.webm',
      reason: 'ERR_STRING_TOO_LONG',
    });
  });

  it('reports a salvage-only clip (no usable file) as a failure (AC1)', async () => {
    // runCapture can also report success for a clip whose `.webm` never landed
    // (the salvage path renames `<stem>.partial.webm` only on success), so the
    // loop verifies the artefact rather than trusting the flag alone.
    const inspected = inspectRecordedClip(
      { ok: true, output: 'capture-output/x.webm' },
      ['capture-output/x.webm'],
      { exists: (path: string) => path.endsWith('.partial.webm') },
    );
    expect(inspected.ok).toBe(false);
    expect(inspected.partialPath).toBe('capture-output/x.partial.webm');

    const landed = inspectRecordedClip(
      { ok: true, output: 'capture-output/x.webm' },
      ['capture-output/x.webm'],
      { exists: (path: string) => path === 'capture-output/x.webm' },
    );
    expect(landed.ok).toBe(true);
    expect(landed.partialPath).toBeNull();
  });

  it('rotates through the whole promo catalogue before the non-improving stop (AH-0MY8UJUFL004OCJB AC1, AC2)', async () => {
    const recordRuns = vi.fn(async (_args: { count: number; scenarioOffset: number }) => [
      usableClipRecord('capture-output/promo-fill-a1-1.webm'),
    ]);
    const { spawnSyncImpl, writeFile, err, run } = cliHarness(
      ['--max-runs', '60'],
      recordRuns,
    );

    const code = await run();

    expect(code).toBe(1);
    // One batch per scenario while only one band is short: the guard waits for
    // one full catalogue rotation of non-improving batches before declaring the
    // footage unhelpful, recording every untried scenario in the meantime.
    expect(recordRuns).toHaveBeenCalledTimes(PROMO_FILL_SCENARIOS.length);
    expect(recordRuns.mock.calls.map(([args]) => args.scenarioOffset)).toEqual(
      PROMO_FILL_SCENARIOS.map((_, index) => index),
    );
    expect(spawnSyncImpl).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    const text = err.read();
    expect(text).toMatch(/added no usable footage/i);
    // The per-band detail survives the stop (AH-0MXQ4DSHX002RCEZ AC3), and the
    // message is honest about how many catalogue scenarios were tried (AC4).
    expect(text).toMatch(/very high: needs 10\.000s, longest available 5\.000s/);
    expect(text).toContain(
      `Tried ${PROMO_FILL_SCENARIOS.length} promo-catalogue scenario(s)`,
    );
  });

  it('stops after a single non-improving batch when the promo catalogue is empty (AH-0MY8UJUFL004OCJB AC2)', async () => {
    // The plain-demo fallback has no catalogue to rotate through, so the
    // original one-non-improving-batch stop is the correct bound there.
    const dir = shortVeryHighCorpusForFailure();
    const recordRuns = vi.fn(async () => [
      usableClipRecord('capture-output/promo-fill-a1-1.webm'),
    ]);
    const err = capture();

    await expect(
      fillIntensityArc(parseArgs(['--max-runs', '60']), {
        ...dir.deps,
        scenarios: [],
        recordRuns,
        stderr: err.stream,
        now: () => 1736899200000,
      }),
    ).rejects.toMatchObject({
      name: 'PromoFillNoProgressError',
      nonImproving: true,
      message: expect.stringMatching(/added no usable footage/i),
    });

    expect(recordRuns).toHaveBeenCalledTimes(1);
  });

  it('resets the tried-scenario tracking when a batch improves a short band (AH-0MY8UJUFL004OCJB AC3)', async () => {
    const shortfallAt = (seconds: number) =>
      new IntensityArcShortfallError(
        `Intensity arc cannot be filled — very high: needs 10s, longest available ${seconds}s.`,
        [
          {
            band: 'very high',
            requiredSeconds: 10,
            longestAvailableSeconds: seconds,
            satisfiable: false,
          },
        ],
      );
    const dir = shortVeryHighCorpusForFailure();
    // Batch 1 lands the band at 5 s, batch 2 improves it to 8 s, and from then
    // on the band plateaus: every further batch is usable but non-improving.
    const errors = [
      shortfallAt(5),
      shortfallAt(8),
      ...Array.from({ length: 60 }, () => shortfallAt(8)),
    ];
    let planIndex = 0;
    const recordRuns = vi.fn(async () => [
      usableClipRecord('capture-output/promo-fill-a1-1.webm'),
    ]);
    const err = capture();

    await expect(
      fillIntensityArc(parseArgs(['--max-runs', '60']), {
        ...dir.deps,
        plan: () => {
          const error = errors[Math.min(planIndex, errors.length - 1)] as Error;
          planIndex += 1;
          throw error;
        },
        recordRuns,
        stderr: err.stream,
        now: () => 1736899200000,
      }),
    ).rejects.toMatchObject({
      name: 'PromoFillNoProgressError',
      nonImproving: true,
      message: expect.stringContaining(
        `Tried ${PROMO_FILL_SCENARIOS.length} promo-catalogue scenario(s)`,
      ),
    });

    // The improving batch resets the rotation, so the plateau after it again
    // gets one full rotation of untried scenarios before the guard fires:
    // 1 recorded batch (the initial 5 s one), then the full rotated catalogue.
    expect(recordRuns).toHaveBeenCalledTimes(1 + PROMO_FILL_SCENARIOS.length);
  });

  it('classifies a recorded batch without guessing (AC3)', () => {
    expect(classifyRecordedRuns(undefined).outcome).toBe('unknown');
    // A bare run count (the shape an injected legacy runner returns) carries no
    // per-clip outcome, so the early-stop guard must not act on it.
    expect(classifyRecordedRuns(2).outcome).toBe('unknown');
    expect(classifyRecordedRuns([]).outcome).toBe('unknown');

    expect(classifyRecordedRuns([usableClipRecord('a.webm')]).outcome).toBe('usable');
    expect(classifyRecordedRuns([failedClipRecord()]).outcome).toBe('failed');
    // One failed clip in an otherwise good batch is still a failure.
    const mixed = classifyRecordedRuns([
      usableClipRecord('a.webm'),
      failedClipRecord({ output: 'b.webm' }),
    ]);
    expect(mixed.outcome).toBe('failed');
    expect(mixed.usableCount).toBe(1);
    expect(mixed.failures).toHaveLength(1);
    // A `runCapture` batch summary is normalised to its iterations.
    expect(
      classifyRecordedRuns({
        count: 1,
        succeeded: 0,
        failed: 1,
        iterations: [failedClipRecord()],
      }).outcome,
    ).toBe('failed');
  });

  it('detects a non-improving batch from the per-band availability (AC2)', () => {
    const before = [
      { band: 'very high', requiredSeconds: 10, longestAvailableSeconds: 5 },
    ];
    expect(shortfallsAreUnchanged(before, before)).toBe(true);
    expect(
      shortfallsAreUnchanged(before, [
        { band: 'very high', requiredSeconds: 10, longestAvailableSeconds: 9 },
      ]),
    ).toBe(false);
    // A band that got filled disappears from the shortfall list.
    expect(shortfallsAreUnchanged(before, [])).toBe(false);
    expect(shortfallsAreUnchanged(null, before)).toBe(false);
  });

  it('keeps recording when the batch outcome is unknown (AC6)', async () => {
    // An injected runner that reports nothing must not trip the early stop:
    // the loop cannot tell an unlucky run from a broken capture.
    const dir = shortVeryHighCorpusForFailure();
    const recordRuns = vi.fn(async () => {});
    const err = capture();

    const code = await main(['--max-runs', '2'], {
      ...dir.deps,
      recordRuns,
      spawnSyncImpl: vi.fn(),
      writeFile: vi.fn(),
      makeDir: () => {},
      copyBlackFiller: () => ({ path: null, copied: false, error: null }),
      stderr: err.stream,
      now: () => 1736899200000,
    });

    expect(code).toBe(1);
    expect(recordRuns).toHaveBeenCalledTimes(2);
    expect(err.read()).toMatch(/very high: needs 10s, longest available 5s/);
  });
});

describe('capture:promo fill tail beats the defeat-restart dwell (AH-0MY7T2BC90075QP8)', () => {
  /**
   * The race this pins shut: the fill loop recorded with the default 5 000 ms
   * tail, so `snapshotTelemetry` ran only after the game's ≈5.0 s
   * defeat-restart dwell had already reset `window.__aiHellTelemetry` —
   * every fill batch came out header-only / unusable. The fill tail must stay
   * strictly below the dwell so the snapshot always reads the finished run.
   */
  it('derives the fill tail from the defeat dwell minus a safety margin', () => {
    expect(PROMO_FILL_SNAPSHOT_MARGIN_MS).toBeGreaterThan(0);
    expect(PROMO_FILL_TAIL_MS).toBe(
      DEMO_GAME_OVER_DWELL_MS - PROMO_FILL_SNAPSHOT_MARGIN_MS,
    );
  });

  it('snapshots before the game restarts the demo run (tail < dwell)', () => {
    expect(PROMO_FILL_TAIL_MS).toBeLessThan(DEMO_GAME_OVER_DWELL_MS);
    expect(PROMO_FILL_TAIL_MS).toBeLessThan(resolveDemoGameOverDwellMs());
    expect(PROMO_FILL_TAIL_MS).toBeLessThan(DEFAULT_CAPTURE_TAIL_MS);
  });

  it('keeps the corpus-proven 3 000 ms fill tail', () => {
    // `--tail 3000` recorded the clean 12-scenario corpus for the arc retune
    // (AH-0MY3921WF0058GGX); a change here needs fresh corpus evidence.
    expect(PROMO_FILL_TAIL_MS).toBe(3_000);
  });

  it('passes the fill tail in every fill batch capture argv', () => {
    expect(fillCaptureArgv('promo-march-columns')).toEqual([
      '--tail',
      String(PROMO_FILL_TAIL_MS),
      '--scenario',
      'promo-march-columns',
    ]);
    expect(fillCaptureArgv(null)).toEqual(['--tail', String(PROMO_FILL_TAIL_MS)]);
    const tail = Number(fillCaptureArgv('promo-blitz-hook')[1]);
    expect(Number.isInteger(tail)).toBe(true);
    expect(tail).toBeLessThan(DEMO_GAME_OVER_DWELL_MS);
  });
});

