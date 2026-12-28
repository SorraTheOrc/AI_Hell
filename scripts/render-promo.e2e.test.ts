/**
 * Gated end-to-end verification of the arc-planned promo
 * (AH-0MWM295HP001X1ZU AC1–AC6; parent AH-0MWLYWYGK004JR2A).
 *
 * The hermetic suite in `render-promo.test.ts` proves the argv and the
 * orchestration with injected seams. This file proves the thing a seam cannot:
 * that a **real** `vidc` accepts the `.otio` document the planner writes and
 * delivers a file whose measured duration matches the plan and whose picture
 * and sound end together.
 *
 * Two layers, deliberately:
 *
 * 1. **Always runs (no `vidc` needed).** The fixture corpus is planned through
 *    the production path (`planPromo`) and the emitted document is checked:
 *    four windows in arc order, every cut at least 8 s of gameplay, 34.4 s of
 *    gameplay plus one 250 ms black hold per junction, a `fade`/black-filler/
 *    `fade` dip-to-black at every junction, bare basenames in every
 *    `media_reference`, and a source range inside the clip. The document's own
 *    laid-out timeline length is then accounted against the plan within one
 *    10 Hz sample step (100 ms), so the plan and the document it hands to
 *    `vidc` provably describe the same ≈35.15 s arc without a render. The argv
 *    contract is pinned here too — the explicit `--fade-duration` default
 *    present exactly once, no `--hold-duration` forwarded, and no
 *    `--resolution`/`--fps`/`--format` invented.
 * 2. **Gated on real binaries *and* renderer capability.** With `vidc` (or
 *    `VIDC_BIN`) plus ffmpeg / ffprobe available, the same corpus is rendered
 *    for real and probed back: the delivered duration is within the plan's
 *    tolerance and the audio and video ends differ by at most one frame. The
 *    leg activates only for a `vidc` whose compile plan carries per-clip
 *    bounds — a renderer that drops the document's `source_range` cannot
 *    deliver a trimmed arc-plan — and until `VC-0MWNOFIBI007J8UK` lands it
 *    skips with that work item named, so the missing capability is never
 *    mistaken for a passing test nor for a failure of this project.
 *
 * Skipped when `vidc` is not installed (the documented zero-vidc environment)
 * or when ffmpeg/ffprobe are absent, exactly like `capture-seekable.e2e.test.ts`
 * skips without a remux-capable ffmpeg. Run on demand:
 *
 * ```bash
 * npx vitest run --project e2e scripts/render-promo.e2e.test.ts
 * python3 ~/.pi/agent/skills/test/scripts/run_tests.py --type e2e
 * ```
 *
 * The fixture is **one** source clip plus its recorded sidecars — one fixture,
 * one render, no extra encode passes of the deliverable.
 *
 * @vitest-environment node
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resolveFfprobe } from './capture-seekable.mjs';
import {
  buildFixtureAnchor,
  serialiseCaptureAnchor,
  serialisePlateauSeries,
} from './intensity-arc-fixtures.mjs';
import { DEFAULT_INTENSITY_ARC_CONFIG } from './intensity-arc.mjs';
import {
  DEFAULT_FADE_DURATION,
  buildVidcArgv,
  main,
  parseArgs,
  planPromo,
  resolveOutputPaths,
} from './render-promo.mjs';

/** The clip the fixture plans from — a bare basename, resolved by the `.otio`. */
const CLIP_FILE = 'clip1.webm';

/**
 * Series/video length. Every band needs its target of gameplay (8.4 + 8 + 8 +
 * 10 = 34.4 s) and the dip-to-black junctions add only black filler clips, so
 * 56 s of real footage with every plateau comfortably longer than its band target
 * leaves slack without padding the render with dead frames.
 */
const FIXTURE_SECONDS = 56;
const FIXTURE_RATE = 30;
const FIXTURE_WIDTH = 320;
const FIXTURE_HEIGHT = 180;

/** Render resolution/fps: the same as the fixture, so the render stays quick. */
const RENDER_GEOMETRY = { resolution: `${FIXTURE_WIDTH}x${FIXTURE_HEIGHT}`, fps: String(FIXTURE_RATE) };

/**
 * The recorded intensity plateaus, one per arc band, in **video** time.
 *
 * The join anchor has `offsetMs: 0` (capture start == run start), so series
 * time maps onto video time 1:1 and the four plateaus cover the whole clip.
 * The intensities sit inside their bands with room to spare: `high` 0.70
 * (0.65 ≤ I < 0.75), `medium` 0.45, `medium+` 0.60, `very high` 0.90.
 */
const PLATEAUS = [
  { fromT: 0, toT: 16_000, intensity: 0.9 },
  { fromT: 16_000, toT: 30_000, intensity: 0.7 },
  { fromT: 30_000, toT: 42_000, intensity: 0.6 },
  { fromT: 42_000, toT: 56_000, intensity: 0.45 },
];

/** The arc's gameplay total: the sum of every band target (8.4 + 8 + 8 + 10). */
const ARC_GAMEPLAY_SECONDS = 34.4;

/**
 * The arc's rendered total: the gameplay plus one 250 ms black hold per
 * junction (3 × 0.25 s) = 35.15 s.
 */
const ARC_RENDERED_SECONDS = 35.15;

/** The system ffmpeg/ffprobe used to build the fixture and probe the result. */
const FIXTURE_FFMPEG = (() => {
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' });
    return 'ffmpeg';
  } catch {
    return null;
  }
})();

const FFPROBE = resolveFfprobe();

/**
 * The `vidc` executable, if the host has one: `VIDC_BIN` first (as the CLI
 * resolves it), then `vidc` on `PATH`. `null` ⇒ the render layer is skipped.
 */
const VIDC = (() => {
  const candidates = [process.env.VIDC_BIN, 'vidc'].filter(
    (candidate): candidate is string => typeof candidate === 'string' && candidate.length > 0,
  );
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--help'], { encoding: 'utf8' });
    if (probe.error === undefined && typeof probe.stdout === 'string' && probe.stdout.includes('render')) {
      return candidate;
    }
  }
  return null;
})();

/**
 * The rendered timeline length of an emitted document, in seconds — the same
 * arithmetic `vidc` applies when it lays a track out: the sum of every clip's
 * declared span minus the span each declared transition overlaps.
 *
 * This is the document-level twin of `planTotals().renderedSeconds`. The plan
 * counts the *nominal* holds (250 ms), while the document snaps each hold to
 * whole frames (8 frames at 30 fps = 266.7 ms), so the two may differ by under
 * a frame per junction. Asserting they agree within one 10 Hz sample step is
 * what proves the plan and the document handed to `vidc` account for the same
 * timeline — without needing a real render.
 */
function documentTimelineSeconds(document: any): number {
  const children: any[] = document.tracks.children[0].children;
  let clipSeconds = 0;
  let overlapSeconds = 0;
  for (const child of children) {
    if (child.OTIO_SCHEMA === 'Clip.1') {
      const range = child.source_range;
      clipSeconds += range.duration.value / range.duration.rate;
    } else if (child.OTIO_SCHEMA === 'Transition.1') {
      const { in_offset: fadeIn, out_offset: fadeOut } = child;
      overlapSeconds += fadeIn.value / fadeIn.rate + fadeOut.value / fadeOut.rate;
    }
  }
  return clipSeconds - overlapSeconds;
}

/** Ends (start + duration) of a file's first video and first audio stream. */
function probeStreamEnds(path: string): { video: number | null; audio: number | null } {
  const json = execFileSync(
    FFPROBE!,
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,start_time,duration',
      '-of',
      'json',
      path,
    ],
    { encoding: 'utf8' },
  );
  const streams: Array<{ codec_type?: string; start_time?: string; duration?: string }> =
    JSON.parse(json).streams ?? [];
  const streamEnd = (type: string): number | null => {
    const stream = streams.find((entry) => entry.codec_type === type);
    const start = Number(stream?.start_time);
    const duration = Number(stream?.duration);
    if (!Number.isFinite(duration)) return null;
    return (Number.isFinite(start) ? start : 0) + duration;
  };
  return { video: streamEnd('video'), audio: streamEnd('audio') };
}

/**
 * Whether the installed `vidc` carries per-clip bounds from the document into
 * the plan it renders.
 *
 * `vidc compile --json` is read-only and probes no media, so it is a cheap
 * capability probe: while the compile plan lists clips with only a path and a
 * timeline index, the renderer ignores every `source_range` and a trimmed
 * arc-plan cannot be delivered. Carrying bounds there is exactly what
 * `VC-0MWNOFIBI007J8UK` ("Render integration honours clip bounds") delivers, so
 * this suite's render leg activates with that change and skips before it —
 * naming the blocker rather than failing, because the missing capability lives
 * in another project.
 */
function vidcCarriesClipBounds(
  vidcPath: string,
  documentPath: string,
): { ok: boolean; version: string } {
  const version = String(spawnSync(vidcPath, ['--version'], { encoding: 'utf8' }).stdout ?? '').trim();
  const probe = spawnSync(vidcPath, ['compile', '--json', documentPath], { encoding: 'utf8' });
  if (probe.status !== 0) return { ok: false, version };
  let plan: { clips?: Array<Record<string, unknown>> };
  try {
    plan = JSON.parse(String(probe.stdout));
  } catch {
    return { ok: false, version };
  }
  const boundKeys = [
    'in_seconds',
    'out_seconds',
    'inSeconds',
    'outSeconds',
    'source_range',
    'sourceRange',
    'trim',
    'bounds',
  ];
  const carries = (plan.clips ?? []).some((clip) =>
    boundKeys.some((key) => Object.prototype.hasOwnProperty.call(clip, key)),
  );
  return { ok: carries, version };
}

describe('capture:promo — the arc plan and the document it hands to vidc', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'render-promo-e2e-'));
    // The sidecars the planner reads; the media file itself is only needed by
    // the render layer, so a placeholder keeps this layer independent of ffmpeg.
    writeFileSync(join(dir, `${CLIP_FILE.replace(/\.webm$/, '')}.action.jsonl`), serialisePlateauSeries(PLATEAUS));
    writeFileSync(
      join(dir, 'clip1.capture.json'),
      serialiseCaptureAnchor(
        buildFixtureAnchor({
          runStartedAtEpochMs: 1_736_899_200_000,
          captureStartedAtEpochMs: 1_736_899_200_000,
        }),
      ),
    );
    writeFileSync(join(dir, CLIP_FILE), '');
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('plans 4 windows in arc order, joined by dip-to-black', { timeout: 60_000 }, () => {
    const planned = planPromo(parseArgs(['--dir', dir]));

    expect(planned.plan.map((window) => window.band)).toEqual([
      'high',
      'medium',
      'medium+',
      'very high',
    ]);
    expect(planned.totals.windows).toBe(4);
    // The rendered total is the arc's gameplay plus the black holds — the
    // junction fades overlap the filler, so no gameplay footage is consumed.
    expect(Math.abs(planned.totals.footageSeconds - ARC_GAMEPLAY_SECONDS)).toBeLessThan(0.01);
    expect(Math.abs(planned.totals.renderedSeconds - ARC_RENDERED_SECONDS)).toBeLessThan(0.01);
    expect(planned.totals.holdSeconds).toBeCloseTo(3 * 0.25, 6);
    expect(planned.totals.fadeSeconds).toBeCloseTo(
      3 * 2 * (Number(DEFAULT_FADE_DURATION) / 1000),
      6,
    );
    // Every window comes from the one fixture clip and stays inside it.
    for (const window of planned.plan) {
      expect(window.sourceStem).toBe('clip1');
      // AC: the retuned floor — every planned cut is at least 8 s of sustained
      // gameplay, and never under the planner's own configured minimum.
      expect(window.durationSeconds).toBeGreaterThanOrEqual(8);
      expect(window.durationSeconds).toBeGreaterThanOrEqual(
        DEFAULT_INTENSITY_ARC_CONFIG.minWindowSeconds,
      );
      expect(window.inSeconds).toBeGreaterThanOrEqual(0);
      expect(window.inSeconds + window.durationSeconds).toBeLessThanOrEqual(FIXTURE_SECONDS + 0.01);
    }
  });

  it('accounts the emitted document timeline within one 10 Hz sample step of the plan', { timeout: 60_000 }, () => {
    const planned = planPromo(parseArgs(['--dir', dir]));
    const timelineSeconds = documentTimelineSeconds(planned.document);

    // AC: the rendered timeline length is accurate to within one 10 Hz sample
    // step (100 ms) of the planned total, proven over the document `vidc` is
    // actually handed rather than a re-derivation of the plan's own numbers.
    const ONE_SAMPLE_STEP = 0.1;
    expect(Math.abs(timelineSeconds - planned.totals.renderedSeconds)).toBeLessThanOrEqual(
      ONE_SAMPLE_STEP,
    );
    // Both the plan and the document agree on the retuned ≈35.15 s rendered arc.
    expect(Math.abs(planned.totals.renderedSeconds - ARC_RENDERED_SECONDS)).toBeLessThan(0.01);
    expect(Math.abs(timelineSeconds - ARC_RENDERED_SECONDS)).toBeLessThanOrEqual(ONE_SAMPLE_STEP);
    // The document does not smuggle gameplay into the gap: its four gameplay
    // clips still span the whole 34.4 s of planned footage.
    const gameplaySeconds = (planned.document as any).tracks.children[0].children
      .filter((child: any) => child.OTIO_SCHEMA === 'Clip.1' && child.metadata.vidc.pure_black !== true)
      .reduce(
        (sum: number, clip: any) => sum + clip.source_range.duration.value / clip.source_range.duration.rate,
        0,
      );
    expect(Math.abs(gameplaySeconds - ARC_GAMEPLAY_SECONDS)).toBeLessThan(0.01);
  });

  it('writes a document whose clips are basenames with in-clip ranges and black fillers', { timeout: 60_000 }, () => {
    const planned = planPromo(parseArgs(['--dir', dir]));
    const track = (planned.document as any).tracks.children[0];
    const clips = track.children.filter((child: any) => child.OTIO_SCHEMA === 'Clip.1');
    const gameplay = clips.filter((clip: any) => clip.metadata.vidc.pure_black !== true);
    const blacks = clips.filter((clip: any) => clip.metadata.vidc.pure_black === true);

    expect(gameplay).toHaveLength(4);
    for (const clip of gameplay) {
      // A bare basename is what keeps the target_url resolvable against the
      // document's own directory.
      expect(clip.media_reference.target_url).toBe(CLIP_FILE);
      expect(clip.name).toBe(CLIP_FILE);
      expect(clip.metadata.vidc.has_audio).toBe(true);
      expect(clip.source_range.start_time.value).toBeGreaterThanOrEqual(0);
      expect(clip.source_range.duration.value).toBeGreaterThan(0);
      const startSeconds = clip.source_range.start_time.value / clip.source_range.start_time.rate;
      const durationSeconds = clip.source_range.duration.value / clip.source_range.duration.rate;
      expect(startSeconds + durationSeconds).toBeLessThanOrEqual(FIXTURE_SECONDS + 0.01);
    }
    // One black filler per junction, a bare basename with no audio.
    expect(blacks).toHaveLength(3);
    for (const black of blacks) {
      expect(black.media_reference.target_url).toBe('promo-black.webm');
      expect(black.metadata.vidc.has_audio).toBe(false);
      expect(black.source_range.duration.value).toBe(28);
    }
    // Two declared fades per junction — the dip out and the dip in.
    const transitions = track.children.filter(
      (child: any) => child.OTIO_SCHEMA === 'Transition.1',
    );
    expect(transitions).toHaveLength(6);
    for (const transition of transitions) expect(transition.transition_type).toBe('fade');
    expect((planned.document as any).metadata.vidc.clip_count).toBe(4);
    expect((planned.document as any).metadata.vidc.dip_to_black).toMatchObject({
      fade_frames: 10,
      hold_frames: 8,
      filler_frames: 28,
      junctions: 3,
      black_clip: 'promo-black.webm',
    });
  });

  it('forwards the explicit fade default once and invents no other vidc default', { timeout: 30_000 }, () => {
    const argv = buildVidcArgv(parseArgs(['--dir', dir]));

    expect(argv.slice(0, 2)).toEqual([process.env.VIDC_BIN || 'vidc', 'render']);
    const { otioPath, mp4Path } = resolveOutputPaths(parseArgs(['--dir', dir]));
    expect(argv).toContain('--timeline');
    expect(argv[argv.indexOf('--timeline') + 1]).toBe(otioPath);
    expect(argv[argv.indexOf('--output') + 1]).toBe(mp4Path);

    // AC: the explicit default is always on the command line, exactly once, so
    // a silent return to an inherited vidc default fails this suite.
    expect(argv.filter((entry) => entry === '--fade-duration')).toHaveLength(1);
    expect(argv[argv.indexOf('--fade-duration') + 1]).toBe(DEFAULT_FADE_DURATION);
    expect(DEFAULT_FADE_DURATION).toBe('333');
    // The hold lives in the document (no vidc flag exists for it).
    expect(argv).not.toContain('--hold-duration');

    // AC: no invented vidc defaults — only the fade duration is forwarded.
    for (const absent of ['--resolution', '--fps', '--format', '--dir', '--pattern']) {
      expect(argv).not.toContain(absent);
    }
  });

  it('forwards an explicit --fade-duration in place of the default', { timeout: 30_000 }, () => {
    const argv = buildVidcArgv(parseArgs(['--dir', dir, '--fade-duration', '400']));

    expect(argv.filter((entry) => entry === '--fade-duration')).toHaveLength(1);
    expect(argv[argv.indexOf('--fade-duration') + 1]).toBe('400');
    expect(argv).not.toContain(DEFAULT_FADE_DURATION);
  });

  it('is byte-deterministic: the same options build the same argv and document', { timeout: 30_000 }, () => {
    // An explicit fade changes only the declared fades: they overlap the black
    // filler, so the gameplay footage and the rendered total (which grows by
    // the holds alone) are unchanged.
    const first = parseArgs(['--dir', dir, '--fade-duration', '400']);
    const second = parseArgs(['--dir', dir, '--fade-duration', '400']);

    expect(buildVidcArgv(second)).toEqual(buildVidcArgv(first));
    expect(planPromo(second).text).toBe(planPromo(first).text);
    expect(planPromo(second).totals.fadeSeconds).toBeCloseTo(3 * 2 * 0.4, 6);
    expect(Math.abs(planPromo(second).totals.footageSeconds - ARC_GAMEPLAY_SECONDS)).toBeLessThan(
      0.01,
    );
    expect(Math.abs(planPromo(second).totals.renderedSeconds - ARC_RENDERED_SECONDS)).toBeLessThan(
      0.01,
    );
  });
});

describe.skipIf(!VIDC || !FIXTURE_FFMPEG || !FFPROBE)(
  'e2e — a real vidc renders the arc-planned promo (AH-0MWM295HP001X1ZU AC1–AC3)',
  () => {
    let dir: string;

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'render-promo-render-e2e-'));
      writeFileSync(join(dir, 'clip1.action.jsonl'), serialisePlateauSeries(PLATEAUS));
      // A placeholder keeps the candidate discoverable for the capability
      // probe (which only compiles the document); the real encode replaces it
      // once the render leg is known to be reachable.
      writeFileSync(join(dir, CLIP_FILE), '');
      writeFileSync(
        join(dir, 'clip1.capture.json'),
        serialiseCaptureAnchor(
          buildFixtureAnchor({
            runStartedAtEpochMs: 1_736_899_200_000,
            captureStartedAtEpochMs: 1_736_899_200_000,
          }),
        ),
      );
    }, 300_000);

    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    /** One VP9/Opus clip of the fixture length — the encoder is the fixture's. */
    function writeFixtureClip(path: string): void {
      execFileSync(
        FIXTURE_FFMPEG!,
        [
          '-y', '-hide_banner', '-loglevel', 'error',
          '-f', 'lavfi', '-i', `testsrc2=size=${FIXTURE_WIDTH}x${FIXTURE_HEIGHT}:rate=${FIXTURE_RATE}:duration=${FIXTURE_SECONDS}`,
          '-f', 'lavfi', '-i', `sine=frequency=440:duration=${FIXTURE_SECONDS}`,
          '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '44',
          '-deadline', 'realtime', '-cpu-used', '8',
          '-c:a', 'libopus', '-b:a', '64k',
          path,
        ],
        { stdio: 'ignore', timeout: 240_000 },
      );
    }

    it(
      'renders the arc: delivered duration matches the plan and audio/video end together',
      { timeout: 900_000 },
      async (ctx) => {
        // The render leg needs a `vidc` that honours the document's clip
        // bounds; skip (naming the owning work item) until it does, rather
        // than fail on a capability this project does not own.
        const capability = vidcCarriesClipBounds(
          VIDC!,
          (() => {
            const probeOptions = parseArgs(['--dir', dir]);
            const documentPath = resolveOutputPaths(probeOptions).otioPath;
            writeFileSync(documentPath, planPromo(probeOptions).text);
            return documentPath;
          })(),
        );
        if (!capability.ok) {
          return ctx.skip(
            `vidc ${capability.version || '(unknown version)'} does not carry per-clip bounds from the document ` +
              'into its render plan, so a trimmed arc-plan cannot be rendered yet — tracked by ' +
              'VC-0MWNOFIBI007J8UK (video_compiler "Render integration honours clip bounds").',
          );
        }

        writeFixtureClip(join(dir, CLIP_FILE));

        const argv = [
          '--dir', dir,
          '--output', join(dir, 'promo.mp4'),
          '--vidc', VIDC!,
          '--resolution', RENDER_GEOMETRY.resolution,
          '--fps', RENDER_GEOMETRY.fps,
          '--fade-duration', DEFAULT_FADE_DURATION,
          '--overwrite',
        ];

        // Run the real subprocess but keep its streams for the failure message.
        let vidcOutput = '';
        const spawnSyncImpl = ((command: string, args: readonly string[]) => {
          const result = spawnSync(command, args, { encoding: 'utf8' });
          vidcOutput = `${command} ${args.join(' ')}\n${result.stdout ?? ''}${result.stderr ?? ''}`;
          return result;
        }) as any;

        const stdout = { write: () => true };
        const stderrSink = { write: (chunk: string) => { vidcOutput += chunk; return true; } };
        const code = await main(argv, { stdout: stdout as any, stderr: stderrSink as any, spawnSyncImpl });

        expect(vidcOutput).toBeTruthy();
        expect(code, `vidc render failed:\n${vidcOutput}`).toBe(0);

        const planned = planPromo(parseArgs(argv));
        const mp4Path = join(dir, 'promo.mp4');
        const ends = probeStreamEnds(mp4Path);
        expect(ends.video, `no video stream in ${mp4Path}`).not.toBeNull();
        expect(ends.audio, `no audio stream in ${mp4Path}`).not.toBeNull();

        // The plan's own total, not a re-derivation: 34.4 s of gameplay plus the
        // three 250 ms holds. The document snaps each hold to 8 frames
        // (0.267 s), so allow half a sample step on top of the frame slack.
        const oneSampleStep = 0.1;
        expect(
          Math.abs(ends.video! - planned.totals.renderedSeconds),
        ).toBeLessThanOrEqual(oneSampleStep);

        // The black hold is silent, so the audio and video must still end
        // together: silence is inserted for each filler and cross-faded like
        // the picture.
        const oneFrame = 1 / FIXTURE_RATE + 1e-6;
        expect(Math.abs(ends.audio! - ends.video!)).toBeLessThanOrEqual(oneFrame);

        // The document the render consumed is the one this run planned.
        const document = JSON.parse(readFileSync(join(dir, 'promo.otio'), 'utf8'));
        expect(document.metadata.vidc.clip_count).toBe(4);
        expect(document.metadata.vidc.intensity_arc.fade_seconds).toBe(
          Number(DEFAULT_FADE_DURATION) / 1000,
        );
        expect(document.metadata.vidc.dip_to_black.hold_seconds).toBeCloseTo(0.2667, 4);
        expect(document.metadata.vidc.dip_to_black.junctions).toBe(3);
      },
    );
  },
);
