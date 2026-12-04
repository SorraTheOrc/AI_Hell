/**
 * `.otio` document writer tests for the intensity-arc promo (AH-0MWPD4U3M003YG5M).
 *
 * The writer is pure: a plan in, a `Timeline.1` document and its canonical
 * bytes out. Everything here is asserted against the schema `vidc` reads
 * (`video_compiler` `src/otio/model.ts`) and against the planner's own config
 * and totals, so the document can never record values the plan did not use.
 *
 * No browser, no network, no footage: the plans come from synthetic captures
 * built through the canonical serialisers. The end-to-end `vidc timeline` /
 * `vidc render` acceptance is a documented manual step on the work item (the
 * binary is not available in this environment).
 *
 * Naming note: this file keeps every DOM-global-looking identifier out of its
 * *code* (the plan's segments are `cut`), because `vitest.projects.ts`
 * classifies a file as `integration` when its code mentions one — and this is a
 * pure-Node `unit` suite.
 */

import { describe, expect, it } from 'vitest';

import {
  FIXTURE_RUN_STARTED_AT_EPOCH_MS,
  buildFixtureAnchor,
  serialiseCaptureAnchor,
  serialisePlateauSeries,
} from './intensity-arc-fixtures.mjs';
import {
  DEFAULT_INTENSITY_ARC_CONFIG,
  loadIntensityCorpus,
  planIntensityArc,
  planTotals,
} from './intensity-arc.mjs';
import type {
  IntensityArcCapture,
  IntensityArcConfig,
  IntensityArcPlanWindow,
} from './intensity-arc.mjs';
import {
  BLACK_FILLER_BASENAME,
  BLACK_FILLER_SOURCE_SECONDS,
  DEFAULT_OTIO_RATE,
  OTIO_GENERATOR,
  OTIO_SCHEMA_LABELS,
  OTIO_SCHEMA_VERSION,
  OtioWriteError,
  buildOtioDocument,
  defaultClipFileName,
  dipToBlackGeometry,
  durationToFrames,
  isMediaBasename,
  renderOtioDocument,
  serialiseOtioDocument,
  startToFrames,
} from './otio-write.mjs';
import type {
  OtioClip,
  OtioTimelineDocument,
  OtioTransition,
} from './otio-write.mjs';

/** One half-open, constant-intensity stretch of a synthetic series. */
type Plateau = { fromT: number; toT: number; intensity: number };

/** One plateau per band, each comfortably above its 10/8/8/10 s target. */
const FULL_ARC_PLATEAUS: Plateau[] = [
  { fromT: 0, toT: 8000, intensity: 0.46 },
  { fromT: 8000, toT: 16000, intensity: 0.6 },
  { fromT: 16000, toT: 27000, intensity: 0.7 },
  { fromT: 27000, toT: 38000, intensity: 0.82 },
];

/**
 * A zero-join-offset synthetic corpus (see `intensity-arc.test.ts` for why the
 * committed fixtures' capture-start offset makes them arc-unsatisfiable).
 */
function syntheticCorpus(
  specs: ReadonlyArray<{ stem: string; plateaus: Plateau[] }>,
): IntensityArcCapture[] {
  const files = new Map<string, string>();
  for (const spec of specs) {
    files.set(`${spec.stem}.action.jsonl`, serialisePlateauSeries(spec.plateaus));
    files.set(
      `${spec.stem}.capture.json`,
      serialiseCaptureAnchor(
        buildFixtureAnchor({
          runStartedAtEpochMs: FIXTURE_RUN_STARTED_AT_EPOCH_MS,
          captureStartedAtEpochMs: FIXTURE_RUN_STARTED_AT_EPOCH_MS,
        }),
      ),
    );
  }
  const { captures } = loadIntensityCorpus(
    specs.map((spec) => spec.stem),
    {
      readFile: (fileName) => {
        const text = files.get(fileName);
        if (text === undefined) throw new Error(`synthetic corpus has no ${fileName}`);
        return text;
      },
      warn: () => {},
    },
  );
  return captures;
}

/** The single-capture plan every shape test starts from. */
function plannedArc(): IntensityArcPlanWindow[] {
  return planIntensityArc(syntheticCorpus([{ stem: 'clip-a', plateaus: FULL_ARC_PLATEAUS }]));
}

/** Every clip in the document, in track order. */
function clipsOf(document: OtioTimelineDocument): OtioClip[] {
  return document.tracks.children.flatMap((track) =>
    track.children.filter((child): child is OtioClip => child.OTIO_SCHEMA === OTIO_SCHEMA_LABELS.clip),
  );
}

/** True when a clip is the pure-black dip-to-black filler. */
function isBlackFiller(clip: OtioClip): boolean {
  return (clip.metadata.vidc as { pure_black?: boolean } | undefined)?.pure_black === true;
}

/** The planned gameplay clips, in arc order (the black fillers removed). */
function gameplayClipsOf(document: OtioTimelineDocument): OtioClip[] {
  return clipsOf(document).filter((clip) => !isBlackFiller(clip));
}

/** The pure-black filler clips, in track order. */
function blackClipsOf(document: OtioTimelineDocument): OtioClip[] {
  return clipsOf(document).filter(isBlackFiller);
}

/** Every transition in the document, in track order. */
function transitionsOf(document: OtioTimelineDocument): OtioTransition[] {
  return document.tracks.children.flatMap((track) =>
    track.children.filter(
      (child): child is OtioTransition => child.OTIO_SCHEMA === OTIO_SCHEMA_LABELS.transition,
    ),
  );
}

describe('.otio writer — schema pin and labels (AH-0MWPD4U3M003YG5M)', () => {
  it('mirrors the OpenTimelineIO 0.16.0 labels and the vidc default rate', () => {
    expect(OTIO_SCHEMA_VERSION).toBe('0.16.0');
    expect(DEFAULT_OTIO_RATE).toBe(30);
    expect(OTIO_SCHEMA_LABELS).toEqual({
      timeline: 'Timeline.1',
      stack: 'Stack.1',
      track: 'Track.1',
      clip: 'Clip.1',
      transition: 'Transition.1',
      timeRange: 'TimeRange.1',
      rationalTime: 'RationalTime.1',
      externalReference: 'ExternalReference.1',
    });
  });

  it('records the schema pin, generator and clip count in the project block', () => {
    const plan = plannedArc();
    const document = buildOtioDocument(plan);
    expect(document.metadata.vidc.otio_schema_version).toBe(OTIO_SCHEMA_VERSION);
    expect(document.metadata.vidc.generator).toBe(OTIO_GENERATOR);
    expect(document.metadata.vidc.clip_count).toBe(plan.length);
    // The pin is the first key of the block, matching video_compiler's writer.
    expect(Object.keys(document.metadata.vidc)[0]).toBe('otio_schema_version');
  });
});

describe('.otio writer — document shape (AH-0MWPD4U3M003YG5M)', () => {
  it('emits a Timeline.1 / Stack.1 / Track.1 / Clip.1 document with one video track', () => {
    const plan = plannedArc();
    const document = buildOtioDocument(plan);

    expect(document.OTIO_SCHEMA).toBe(OTIO_SCHEMA_LABELS.timeline);
    expect(document.global_start_time).toBeNull();
    expect(document.tracks.OTIO_SCHEMA).toBe(OTIO_SCHEMA_LABELS.stack);
    expect(document.tracks.children).toHaveLength(1);
    const track = document.tracks.children[0]!;
    expect(track.OTIO_SCHEMA).toBe(OTIO_SCHEMA_LABELS.track);
    expect(track.kind).toBe('Video');
    expect(track.enabled).toBe(true);
    // One clip per window, in arc order, joined by a dip-to-black (two fades
    // around a pure-black filler clip).
    const clips = clipsOf(document);
    const gameplay = clips.filter(
      (clip) => (clip.metadata.vidc as { pure_black?: boolean } | undefined)?.pure_black !== true,
    );
    expect(
      gameplay.map(
        (clip) => (clip.metadata.vidc as { intensity_band?: string } | undefined)?.intensity_band,
      ),
    ).toEqual(plan.map((cut) => cut.band));
    expect(gameplay).toHaveLength(plan.length);
    const joins = transitionsOf(document);
    expect(joins).toHaveLength((plan.length - 1) * 2);
    for (const transition of joins) {
      expect(transition).toMatchObject({ transition_type: 'fade', enabled: true });
    }
  });

  it('carries one clip per window with the planned in point and duration in frames', () => {
    const plan = plannedArc();
    const document = buildOtioDocument(plan);
    const clips = gameplayClipsOf(document);

    for (const [index, cut] of plan.entries()) {
      const range = clips[index]!.source_range;
      expect(range.OTIO_SCHEMA).toBe(OTIO_SCHEMA_LABELS.timeRange);
      expect(range.start_time.OTIO_SCHEMA).toBe(OTIO_SCHEMA_LABELS.rationalTime);
      expect(range.start_time.rate).toBe(30);
      expect(range.duration.rate).toBe(30);
      expect(range.start_time.value).toBe(Math.round(cut.inSeconds * 30));
      expect(range.duration.value).toBe(Math.round(cut.durationSeconds * 30));
      expect(clips[index]!.active_media_reference_key).toBe('DEFAULT_MEDIA');
    }
  });

  it('quantises every cut point to within one frame of the planned window', () => {
    const plan = plannedArc();
    const clips = gameplayClipsOf(buildOtioDocument(plan));
    const frame = 1 / DEFAULT_OTIO_RATE;

    for (const [index, cut] of plan.entries()) {
      const range = clips[index]!.source_range;
      const startSeconds = range.start_time.value / range.start_time.rate;
      const durationSeconds = range.duration.value / range.duration.rate;
      // Half a frame of rounding each, documented on durationToFrames: the
      // ±100 ms per-band acceptance tolerance stays reachable.
      expect(Math.abs(startSeconds - cut.inSeconds)).toBeLessThanOrEqual(frame / 2 + 1e-9);
      expect(Math.abs(durationSeconds - cut.durationSeconds)).toBeLessThanOrEqual(frame / 2 + 1e-9);
      // ...and the clip is never empty.
      expect(range.duration.value).toBeGreaterThanOrEqual(1);
    }

    expect(durationToFrames(7.225, 30)).toBe(217);
    expect(durationToFrames(0, 30)).toBe(1);
    expect(startToFrames(16, 30)).toBe(480);
    expect(startToFrames(0, 30)).toBe(0);
  });
});

describe('.otio writer — document-relative media (AH-0MWPD4U3M003YG5M)', () => {
  it('names every target_url as a bare basename', () => {
    const plan = plannedArc();
    const clips = gameplayClipsOf(buildOtioDocument(plan));

    for (const [index, clip] of clips.entries()) {
      expect(clip.media_reference.target_url).toBe(`${plan[index]!.sourceStem}.webm`);
      expect(isMediaBasename(clip.media_reference.target_url)).toBe(true);
      expect(clip.media_reference.target_url).not.toMatch(/[/\\:]/);
      expect(clip.name).toBe(clip.media_reference.target_url);
    }
    expect(defaultClipFileName(plan[0]!)).toBe(`${plan[0]!.sourceStem}.webm`);
  });

  it('spans two captures with one basename each when the plan is pooled', () => {
    const captures = syntheticCorpus([
      {
        stem: 'gameplay-2',
        plateaus: [
          { fromT: 0, toT: 10000, intensity: 0.46 },
          { fromT: 10000, toT: 18000, intensity: 0.7 },
        ],
      },
      {
        stem: 'gameplay-10',
        plateaus: [
          { fromT: 0, toT: 10000, intensity: 0.6 },
          { fromT: 10000, toT: 19000, intensity: 0.7 },
          { fromT: 19000, toT: 30000, intensity: 0.82 },
        ],
      },
    ]);
    const plan = planIntensityArc(captures);
    const clips = gameplayClipsOf(buildOtioDocument(plan));

    const urls = clips.map((clip) => clip.media_reference.target_url);
    expect(new Set(urls)).toEqual(new Set(['gameplay-2.webm', 'gameplay-10.webm']));
    for (const url of urls) expect(isMediaBasename(url)).toBe(true);
  });

  it('rejects a target_url with a path component instead of silently mangling it', () => {
    const plan = plannedArc();
    expect(() =>
      buildOtioDocument(plan, { clipFileName: (cut) => `capture-output/${cut.sourceStem}.webm` }),
    ).toThrow(OtioWriteError);
    expect(() =>
      buildOtioDocument(plan, { clipFileName: (cut) => `/abs/${cut.sourceStem}.webm` }),
    ).toThrow(/bare basename/);
    expect(isMediaBasename('capture-output/a.webm')).toBe(false);
    expect(isMediaBasename('/abs/a.webm')).toBe(false);
    expect(isMediaBasename('..')).toBe(false);
    expect(isMediaBasename('')).toBe(false);
  });
});

describe('.otio writer — clip bounds reach vidc (AH-0MX6DN1KH003XTW6)', () => {
  it('describes the known media extent as the available range, never the window', () => {
    const plan = plannedArc();
    const clips = gameplayClipsOf(buildOtioDocument(plan));

    for (const [index, cut] of plan.entries()) {
      const range = clips[index]!.source_range;
      const available = clips[index]!.media_reference.available_range;
      expect(available).not.toBeNull();
      // The media starts at its first frame...
      expect(available!.start_time.value).toBe(0);
      // ...and spans the footage the series describes (the plan window's
      // `sourceDurationSeconds`), not the window the planner cut from it.
      expect(available!.duration.value).toBe(
        Math.round(cut.sourceDurationSeconds * DEFAULT_OTIO_RATE),
      );
      // vidc reads `source_range === available_range` as "the clip spans its
      // whole source" and renders the file untrimmed, so a trimmed window must
      // never restate its own range as the media extent.
      expect(available).not.toEqual(range);
      expect(range.start_time.value + range.duration.value).toBeLessThanOrEqual(
        available!.duration.value,
      );
    }
  });

  it('bounds a window that starts at frame 0 too', () => {
    const plan = plannedArc();
    // The synthetic arc opens the medium band at 0 s: with no media extent a
    // zero in point is the one window vidc cannot tell from an untrimmed clip.
    const zeroStart = plan.findIndex((cut) => cut.inSeconds === 0);
    expect(zeroStart).toBeGreaterThanOrEqual(0);
    const clip = gameplayClipsOf(buildOtioDocument(plan))[zeroStart]!;

    expect(clip.source_range.start_time.value).toBe(0);
    expect(clip.media_reference.available_range!.duration.value).toBeGreaterThan(
      clip.source_range.duration.value,
    );
  });

  it('joins consecutive clips with a dip-to-black: fade, black filler, fade', () => {
    const plan = plannedArc();
    const document = buildOtioDocument(plan);
    const geometry = dipToBlackGeometry();

    // clip, fade, black, fade, clip, … — never a trailing transition, which
    // the reader rejects as a junction with no incoming clip.
    const track = document.tracks.children[0]!;
    expect(track.children).toHaveLength(plan.length + 3 * (plan.length - 1));
    expect(track.children.at(-1)!.OTIO_SCHEMA).toBe(OTIO_SCHEMA_LABELS.clip);
    // …and the last clip is gameplay, not a dangling black filler.
    expect(isBlackFiller(track.children.at(-1) as OtioClip)).toBe(false);

    // One filler per junction, each exactly 2 × fade + hold frames long.
    const blacks = blackClipsOf(document);
    expect(blacks).toHaveLength(plan.length - 1);
    for (const black of blacks) {
      expect(black.name).toBe(BLACK_FILLER_BASENAME);
      expect(black.media_reference.target_url).toBe(BLACK_FILLER_BASENAME);
      expect(isMediaBasename(black.media_reference.target_url)).toBe(true);
      expect(black.source_range.duration.value).toBe(geometry.fillerFrames);
      expect(black.source_range.start_time.value).toBe(0);
      // Trimmed from a longer black source so vidc carries explicit bounds.
      expect(black.media_reference.available_range.duration.value).toBe(
        geometry.blackSourceFrames,
      );
      expect(black.media_reference.available_range.duration.value).toBeGreaterThan(
        black.source_range.duration.value,
      );
      // No audio: the soundtrack dips with the picture.
      expect((black.metadata.vidc as { has_audio?: boolean }).has_audio).toBe(false);
      expect((black.metadata.vidc as { pure_black?: boolean }).pure_black).toBe(true);
    }

    // Two fades per junction, each `fadeSeconds` long (frame-snapped) and split
    // exactly as vidc splits an odd frame.
    const joins = transitionsOf(document);
    expect(joins).toHaveLength((plan.length - 1) * 2);
    for (const join of joins) {
      expect(join.transition_type).toBe('fade');
      expect(join.in_offset.value).toBe(Math.floor(geometry.fadeFrames / 2));
      expect(join.out_offset.value).toBe(
        geometry.fadeFrames - Math.floor(geometry.fadeFrames / 2),
      );
      expect(join.in_offset.value + join.out_offset.value).toBe(geometry.fadeFrames);
    }
    // The two fades leave exactly the hold visible between them.
    expect(geometry.fillerFrames - 2 * geometry.fadeFrames).toBe(geometry.holdFrames);
  });

  it('keeps the junction geometry in sync with the planner config', () => {
    const geometry = dipToBlackGeometry();
    const config = DEFAULT_INTENSITY_ARC_CONFIG;

    // 0.333 s and 0.25 s at 30 fps: 10 fade frames per side, 8 hold frames
    // (250 ms rounds up to 8), 28 filler frames — the tracer-bullet numbers.
    expect(geometry.fadeFrames).toBe(10);
    expect(geometry.holdFrames).toBe(8);
    expect(geometry.fillerFrames).toBe(28);
    expect(geometry.blackSourceFrames).toBe(
      Math.round(BLACK_FILLER_SOURCE_SECONDS * DEFAULT_OTIO_RATE),
    );
    expect(geometry.fadeSeconds).toBeCloseTo(config.fadeSeconds, 3);
    expect(geometry.holdSeconds).toBeCloseTo(0.2667, 4);
    expect(geometry.fillerSeconds).toBeCloseTo(0.9333, 4);
  });

  it('gives an odd fade frame to the incoming clip, as vidc does', () => {
    const plan = plannedArc();
    const config: IntensityArcConfig = { ...DEFAULT_INTENSITY_ARC_CONFIG, fadeSeconds: 0.5 };
    const joins = transitionsOf(buildOtioDocument(plan, { config }));

    // 0.5 s at 30 fps is 15 frames: 7 before the cut, 8 after it.
    expect(joins.length).toBeGreaterThan(0);
    for (const join of joins) {
      expect(join.in_offset.value).toBe(7);
      expect(join.out_offset.value).toBe(8);
    }
  });

  it('emits no junction for a single-window plan', () => {
    const single = plannedArc().slice(0, 1);
    const document = buildOtioDocument(single);

    expect(transitionsOf(document)).toEqual([]);
    expect(blackClipsOf(document)).toEqual([]);
    expect(document.tracks.children[0]!.children).toHaveLength(1);
  });

  it('emits no junction when fades and hold are zero (hard cuts)', () => {
    const config: IntensityArcConfig = {
      ...DEFAULT_INTENSITY_ARC_CONFIG,
      fadeSeconds: 0,
      holdSeconds: 0,
    };
    const document = buildOtioDocument(plannedArc(), { config });

    expect(transitionsOf(document)).toEqual([]);
    expect(blackClipsOf(document)).toEqual([]);
    expect(document.tracks.children[0]!.children).toHaveLength(plannedArc().length);
  });

  it('emits a black clip but no fade when only the hold is configured', () => {
    const config: IntensityArcConfig = {
      ...DEFAULT_INTENSITY_ARC_CONFIG,
      fadeSeconds: 0,
      holdSeconds: 0.25,
    };
    const plan = plannedArc();
    const document = buildOtioDocument(plan, { config });

    // A hard cut to black, held, then a hard cut back.
    expect(transitionsOf(document)).toEqual([]);
    expect(blackClipsOf(document)).toHaveLength(plan.length - 1);
    for (const black of blackClipsOf(document)) {
      expect(black.source_range.duration.value).toBe(8);
    }
  });
});

describe('.otio writer — auditable planner metadata (AH-0MWPD4U3M003YG5M)', () => {
  it('echoes the planner config object exactly', () => {
    const plan = plannedArc();
    const arc = buildOtioDocument(plan).metadata.vidc.intensity_arc;
    const config = DEFAULT_INTENSITY_ARC_CONFIG;

    expect(arc.bands).toEqual(
      config.bands.map((band) => ({
        name: band.name,
        min: band.min,
        max: band.max,
        target_seconds: band.targetSeconds,
      })),
    );
    expect(arc.min_window_seconds).toBe(config.minWindowSeconds);
    expect(arc.fade_seconds).toBe(config.fadeSeconds);
    expect(arc.hold_seconds).toBe(config.holdSeconds);
    expect(arc.sample_rate_hz).toBe(config.sampleRateHz);
    expect(arc.edge_nudge_seconds).toBe(config.edgeNudgeSeconds);
    // The seeded A/C strategy input is recorded for auditability
    // (AH-0MX5BJWVE008B7W1).
    expect(arc.seed).toBe(config.seed);
  });

  it('records the plan totals the planner computed, per band and overall', () => {
    const plan = plannedArc();
    const arc = buildOtioDocument(plan).metadata.vidc.intensity_arc;
    const totals = planTotals(plan);

    expect(arc.achieved_seconds).toEqual(totals.byBand);
    expect(arc.footage_seconds).toBeCloseTo(totals.footageSeconds, 9);
    expect(arc.fade_overlap_seconds).toBeCloseTo(totals.fadeSeconds, 9);
    expect(arc.hold_total_seconds).toBeCloseTo(totals.holdSeconds, 9);
    expect(arc.black_filler_seconds).toBeCloseTo(totals.fillerSeconds, 9);
    expect(arc.rendered_seconds).toBeCloseTo(totals.renderedSeconds, 9);
    // The recorded arithmetic closes: footage − both fades + the fillers
    // (which carry the fades) = the rendered total.
    expect(
      arc.footage_seconds - arc.fade_overlap_seconds + arc.black_filler_seconds,
    ).toBeCloseTo(arc.rendered_seconds, 9);
    expect(arc.windows).toEqual(
      plan.map((cut) => ({
        band: cut.band,
        source_stem: cut.sourceStem,
        in_seconds: cut.inSeconds,
        duration_seconds: cut.durationSeconds,
        strategy: cut.strategy,
        near_miss_density: cut.nearMissDensity,
      })),
    );
  });

  it('records the dip-to-black junction geometry the document actually emits', () => {
    const plan = plannedArc();
    const dip = buildOtioDocument(plan).metadata.vidc.dip_to_black;
    const geometry = dipToBlackGeometry();

    expect(dip).toEqual({
      fade_seconds: geometry.fadeSeconds,
      hold_seconds: geometry.holdSeconds,
      filler_seconds: geometry.fillerSeconds,
      fade_frames: geometry.fadeFrames,
      hold_frames: geometry.holdFrames,
      filler_frames: geometry.fillerFrames,
      black_source_frames: geometry.blackSourceFrames,
      rate: DEFAULT_OTIO_RATE,
      junctions: plan.length - 1,
      black_clip: BLACK_FILLER_BASENAME,
    });
  });

  it('records a retuned config, never the default', () => {
    const plan = plannedArc();
    const config: IntensityArcConfig = {
      ...DEFAULT_INTENSITY_ARC_CONFIG,
      fadeSeconds: 0.5,
      holdSeconds: 0.4,
    };
    const arc = buildOtioDocument(plan, { config }).metadata.vidc.intensity_arc;

    expect(arc.fade_seconds).toBe(0.5);
    expect(arc.hold_seconds).toBe(0.4);
    expect(arc.achieved_seconds).toEqual(planTotals(plan, config).byBand);
  });
});

describe('.otio writer — byte-stable serialisation (AH-0MWPD4U3M003YG5M)', () => {
  it('serialises the same plan to byte-identical text on a double run', () => {
    const first = renderOtioDocument(plannedArc());
    const second = renderOtioDocument(plannedArc());
    expect(second.text).toBe(first.text);
    // ...and from a re-planned corpus built independently, too.
    expect(renderOtioDocument(planIntensityArc(syntheticCorpus([
      { stem: 'clip-a', plateaus: FULL_ARC_PLATEAUS },
    ]))).text).toBe(first.text);
  });

  it('writes two-space indented JSON with one trailing newline', () => {
    const { text } = renderOtioDocument(plannedArc());
    expect(text.endsWith('\n')).toBe(true);
    expect(text.endsWith('\n\n')).toBe(false);
    expect(text).toMatch(/^\{\n {2}"OTIO_SCHEMA": "Timeline\.1",\n/);
    // The text round-trips through JSON.parse to the same document.
    expect(JSON.parse(text)).toEqual(renderOtioDocument(plannedArc()).document);
  });

  it('refuses a document whose root is not a Timeline.1 object', () => {
    expect(() =>
      serialiseOtioDocument({ OTIO_SCHEMA: 'Clip.1' } as unknown as OtioTimelineDocument),
    ).toThrow(OtioWriteError);
    expect(() => serialiseOtioDocument(null as unknown as OtioTimelineDocument)).toThrow(
      OtioWriteError,
    );
  });

  it('rejects a non-finite duration or in point rather than emitting null', () => {
    expect(() => durationToFrames(Number.NaN)).toThrow(OtioWriteError);
    expect(() => startToFrames(Number.POSITIVE_INFINITY)).toThrow(OtioWriteError);
  });

  it('builds an empty document for an empty plan', () => {
    const document = buildOtioDocument([]);
    expect(clipsOf(document)).toEqual([]);
    expect(transitionsOf(document)).toEqual([]);
    expect(document.metadata.vidc.clip_count).toBe(0);
    expect(document.metadata.vidc.intensity_arc.rendered_seconds).toBe(0);
    expect(serialiseOtioDocument(document)).toMatch(/"children": \[\]/);
  });
});
