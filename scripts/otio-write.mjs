/**
 * OpenTimelineIO (`.otio`) document writer for the intensity-arc promo plan
 * (AH-0MWPD4U3M003YG5M).
 *
 * The promo edit is an OTIO document so it is hand-editable and reproducible:
 * a producer can open it in any OTIO editor, tweak a cut point and re-render,
 * and the same plan always serialises to the same bytes.
 *
 * ## Source of truth for the shape
 *
 * The labels, the required per-object fields and the schema pin mirror the
 * `video_compiler` project's OTIO model (`src/otio/model.ts`:
 * `OTIO_SCHEMA_LABELS`, `OTIO_SCHEMA_VERSION = '0.16.0'`,
 * `DEFAULT_OTIO_RATE = 30`). `vidc` is the consumer, so it is the source of
 * truth; this mirror is a deliberate cross-repo copy (the two projects share no
 * package) and it is pinned by the tests here plus the `vidc` acceptance step
 * recorded on the work item.
 *
 * No dependency: the document is plain JSON in the pinned schema, so it is
 * built as an object and serialised with `JSON.stringify` — never a bespoke
 * textual writer.
 *
 * ## Determinism
 *
 * - Objects are built in OTIO's declared field order (`OTIO_SCHEMA` first), so
 *   `JSON.stringify` (which follows insertion order) is byte-stable.
 * - Two-space indent, one trailing newline — the convention `video_compiler`'s
 *   writer uses, so a re-write is a minimal diff.
 * - Nothing derives from the clock, the filesystem or the environment: the
 *   document is a pure function of the plan and its config.
 * - Times are whole frames at one shared rate, so a cut point is always a
 *   frame boundary (`vidc` converts `RationalTime` as `value / rate`).
 *
 * ## Document-relative media
 *
 * `media_reference.target_url` is a **bare basename** (`gameplay-….webm`), never
 * an absolute path: the document lives next to the captures it names, so the
 * pair stays portable. A caller-supplied name that is not a basename is
 * rejected rather than silently mangled.
 *
 * Existence is guaranteed upstream, not re-checked here: the default name is
 * `<sourceStem>.webm` and a stem only reaches the plan through
 * `loadIntensityCorpus`, which read that capture's series and anchor **from the
 * directory being planned**, so every basename this writer emits is a file that
 * exists next to the document.
 *
 * @module scripts/otio-write
 */

import {
  DEFAULT_INTENSITY_ARC_CONFIG,
  planTotals,
} from './intensity-arc.mjs';

/** The OpenTimelineIO release the labels are validated against. */
export const OTIO_SCHEMA_VERSION = '0.16.0';

/**
 * The frame rate every `RationalTime` in the document is expressed in —
 * `video_compiler`'s `DEFAULT_OTIO_RATE`, the render pipeline's default target
 * rate, so a cut point never lands on a sub-frame boundary.
 */
export const DEFAULT_OTIO_RATE = 30;

/** OTIO type labels, mirrored from `video_compiler` `src/otio/model.ts`. */
export const OTIO_SCHEMA_LABELS = Object.freeze({
  timeline: 'Timeline.1',
  stack: 'Stack.1',
  track: 'Track.1',
  clip: 'Clip.1',
  transition: 'Transition.1',
  timeRange: 'TimeRange.1',
  rationalTime: 'RationalTime.1',
  externalReference: 'ExternalReference.1',
});

/** The tool that produced a document, recorded at `metadata.vidc.generator`. */
export const OTIO_GENERATOR = 'ai-hell/capture:promo intensity arc';

/**
 * The document-relative basename of the pure-black filler clip every
 * dip-to-black junction references (AH-0MX8097QJ005LUUV).
 *
 * `vidc` has no native fade-to-black with a hold: its transition kinds
 * (`cut | fade | dissolve | wipe | zoom | glitch`) all overlap two clips. The
 * writer therefore composes the dip-to-black from a black filler clip joined to
 * its neighbours by a `fade` on **each** side — the cross-dissolve *with black*
 * reads as a fade-out/fade-in and the filler's untouched middle supplies the
 * hold (recorded structure, AH-0MX8091QB005Q5YC).
 *
 * The render pipeline generates the media at this name next to the document
 * (an `.otio` resolves every `target_url` against its own directory) and the
 * default capture pattern excludes it, so it is never mistaken for footage.
 */
export const BLACK_FILLER_BASENAME = 'promo-black.webm';

/**
 * The black source's own length, in seconds — the committed
 * `public/assets/promo/black-filler.webm` asset the render pipeline copies next
 * to the document.
 *
 * `vidc` renders a clip whose `source_range` equals its `available_range`
 * untrimmed, so the filler is always trimmed from this longer black source to
 * carry explicit bounds. A junction that would not fit inside it is rejected
 * (`dipToBlackGeometry` throws) rather than emitting a clip that references
 * frames the media does not have.
 */
export const BLACK_FILLER_SOURCE_SECONDS = 10;

/** Thrown when a document cannot be built faithfully (bad plan or bad options). */
export class OtioWriteError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'OtioWriteError';
  }
}

/** Throws unless `rate` is a positive, finite frame rate. */
function assertRate(rate) {
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new OtioWriteError(
      `OTIO rate must be a positive, finite frame rate (got ${String(rate)}).`,
    );
  }
}

/**
 * Converts a duration in seconds to whole frames.
 *
 * `vidc` converts a `RationalTime` back to seconds as `value / rate`, so the
 * rounding error this introduces is at most half a frame (16.7 ms at 30 fps) —
 * well inside the acceptance tolerance for a per-band duration. A non-positive
 * duration is clamped to one frame: OTIO cannot express a zero-length clip.
 *
 * @param {number} seconds
 * @param {number} [rate]
 * @returns {number} whole frames, at least 1.
 */
export function durationToFrames(seconds, rate = DEFAULT_OTIO_RATE) {
  const value = Number(seconds);
  if (!Number.isFinite(value)) {
    throw new OtioWriteError(
      `Clip duration must be a finite number of seconds (got ${String(seconds)}).`,
    );
  }
  assertRate(rate);
  return Math.max(1, Math.round(value * rate));
}

/**
 * Converts an in point in seconds to whole frames.
 *
 * Unlike {@link durationToFrames} a start point may legitimately be frame `0`
 * (the first frame of the source clip).
 *
 * @param {number} seconds
 * @param {number} [rate]
 * @returns {number} whole frames, at least 0.
 */
export function startToFrames(seconds, rate = DEFAULT_OTIO_RATE) {
  const value = Number(seconds);
  if (!Number.isFinite(value)) {
    throw new OtioWriteError(
      `Clip in point must be a finite number of seconds (got ${String(seconds)}).`,
    );
  }
  assertRate(rate);
  return Math.max(0, Math.round(value * rate));
}

/**
 * True when `name` is a bare file name — no directory separator, no drive or
 * scheme prefix, and not a parent reference.
 *
 * A `.otio` `target_url` is resolved against the document's own directory, so
 * anything with a path component would escape it.
 *
 * @param {unknown} name
 * @returns {boolean}
 */
export function isMediaBasename(name) {
  if (typeof name !== 'string' || name.length === 0) return false;
  if (name === '.' || name === '..') return false;
  return !name.includes('/') && !name.includes('\\') && !name.includes(':');
}

/**
 * The default `target_url` for a planned window: the window's renderable
 * `sourceClip` (`<stem>.seekable.webm` — the seek-index remux `vidc` can bound,
 * AH-0MX0RJJJ7003C44O) when present, else `<sourceStem>.webm`.
 *
 * @param {{ sourceClip?: string, sourceStem?: string }} window
 * @returns {string}
 */
export function defaultClipFileName(window) {
  if (typeof window?.sourceClip === 'string' && window.sourceClip.length > 0) {
    return window.sourceClip;
  }
  const stem = typeof window?.sourceStem === 'string' ? window.sourceStem : '';
  return `${stem}.webm`;
}

/**
 * The frame-exact geometry of one dip-to-black junction at `rate`.
 *
 * A junction is a fade out, a hold on pure black and a fade in. Because the two
 * fades overlap the **black filler clip**, the filler must be
 * `2 × fade + hold` frames long: the fades consume `2 × fade` of it, leaving
 * `hold` frames of untouched black on screen. The filler is trimmed from a
 * longer black source so `source_range !== available_range` and `vidc` applies
 * the trim (AH-0MX8091QB005Q5YC).
 *
 * The shipped config snaps to whole frames at 30 fps: `fadeFrames` 10
 * (333 ms), `holdFrames` 8 (a 250 ms hold rounds to 8 frames), `fillerFrames`
 * 28 and a 300-frame (10 s) black source. The filler must fit inside the black
 * source's `available_range`, trimmed by at least one frame so `vidc` applies
 * the trim; an over-long junction throws rather than referencing frames the
 * media does not have.
 *
 * @param {import('./intensity-arc.mjs').IntensityArcConfig} [config]
 * @param {number} [rate]
 * @returns {{ fadeFrames: number, holdFrames: number, fillerFrames: number, blackSourceFrames: number, fadeSeconds: number, holdSeconds: number, fillerSeconds: number, blackSourceSeconds: number }}
 */
export function dipToBlackGeometry(
  config = DEFAULT_INTENSITY_ARC_CONFIG,
  rate = DEFAULT_OTIO_RATE,
) {
  assertRate(rate);
  const fadeFrames = Math.max(0, Math.round(Number(config.fadeSeconds) * rate));
  const holdFrames = Math.max(0, Math.round(Number(config.holdSeconds) * rate));
  const fillerFrames = holdFrames + 2 * fadeFrames;
  const blackSourceFrames = Math.round(BLACK_FILLER_SOURCE_SECONDS * rate);
  if (fillerFrames >= blackSourceFrames) {
    throw new OtioWriteError(
      `A dip-to-black junction of ${fillerFrames} frame(s) (2 × ${fadeFrames} fade + ` +
        `${holdFrames} hold at ${rate} fps) does not fit inside the ` +
        `${blackSourceFrames}-frame (${BLACK_FILLER_SOURCE_SECONDS} s) black filler ` +
        `source; lower --fade-duration / --hold-duration.`,
    );
  }
  return {
    fadeFrames,
    holdFrames,
    fillerFrames,
    blackSourceFrames,
    fadeSeconds: fadeFrames / rate,
    holdSeconds: holdFrames / rate,
    fillerSeconds: fillerFrames / rate,
    blackSourceSeconds: blackSourceFrames / rate,
  };
}

/** A `RationalTime.1` value at `rate` frames per second. */
function rationalTime(value, rate) {
  return {
    OTIO_SCHEMA: OTIO_SCHEMA_LABELS.rationalTime,
    rate,
    value,
  };
}

/** A `TimeRange.1` spanning `durationFrames` from `startFrames`. */
function timeRange(startFrames, durationFrames, rate) {
  return {
    OTIO_SCHEMA: OTIO_SCHEMA_LABELS.timeRange,
    duration: rationalTime(durationFrames, rate),
    start_time: rationalTime(startFrames, rate),
  };
}

/**
 * A `fade` transition of `fadeFrames` frames — one side of a dip-to-black.
 *
 * A transition's length is the sum of its offsets, and `vidc` gives any odd
 * frame to the incoming clip (`src/commands/transition.ts`), so the split is
 * mirrored here rather than re-derived. A declared transition is the only way a
 * document source asks `vidc` for an overlap: with a timeline source the
 * render-time `--fade-duration` is not consulted, so the dip-to-black must be
 * declared in the document (AH-0MX6DN1KH003XTW6, AH-0MX8097QJ005LUUV).
 */
function fadeTransition(fadeFrames, rate) {
  const inFrames = Math.floor(fadeFrames / 2);
  return {
    OTIO_SCHEMA: OTIO_SCHEMA_LABELS.transition,
    metadata: {},
    name: 'fade',
    effects: [],
    markers: [],
    enabled: true,
    transition_type: 'fade',
    in_offset: rationalTime(inFrames, rate),
    out_offset: rationalTime(fadeFrames - inFrames, rate),
  };
}

/**
 * One pure-black filler `Clip.1`: the visible-black hold between two fades.
 *
 * Its `source_range` is the junction's filler length and its
 * `available_range` the (longer) generated black source, so `vidc` applies the
 * trim and the hold is exact. `has_audio: false` makes `vidc` render silence
 * across the filler, which its `acrossfade` dips the soundtrack into — audio
 * dips with the picture and is silent through the black hold (parent assumption
 * R6).
 */
function blackFillerClip(geometry, rate, fileName) {
  if (!isMediaBasename(fileName)) {
    throw new OtioWriteError(
      `The black filler clip file name must be a bare basename (no directory, no absolute ` +
        `path) because a .otio target_url resolves against the document's own directory; ` +
        `got ${JSON.stringify(fileName)}.`,
    );
  }
  return {
    OTIO_SCHEMA: OTIO_SCHEMA_LABELS.clip,
    metadata: {
      vidc: {
        duration_seconds: geometry.fillerFrames / rate,
        frame_rate: rate,
        // No audio: the picture dips to black, so the sound dips to silence.
        has_audio: false,
        role: 'black-filler',
        pure_black: true,
      },
    },
    name: fileName,
    source_range: timeRange(0, geometry.fillerFrames, rate),
    effects: [],
    markers: [],
    enabled: true,
    media_reference: {
      OTIO_SCHEMA: OTIO_SCHEMA_LABELS.externalReference,
      metadata: {},
      name: fileName,
      available_range: timeRange(0, geometry.blackSourceFrames, rate),
      available_image_bounds: null,
      target_url: fileName,
    },
    active_media_reference_key: 'DEFAULT_MEDIA',
  };
}

/** One `Clip.1` for a planned footage window. */
function planClip(window, options) {
  const { rate, fileName } = options;
  if (!isMediaBasename(fileName)) {
    throw new OtioWriteError(
      `The clip file name for band ${JSON.stringify(window?.band)} must be a bare basename ` +
        `(no directory, no absolute path) because a .otio target_url resolves against the ` +
        `document's own directory; got ${JSON.stringify(fileName)}.`,
    );
  }
  const startFrames = startToFrames(window.inSeconds, rate);
  const durationFrames = durationToFrames(window.durationSeconds, rate);
  const range = timeRange(startFrames, durationFrames, rate);
  // The media reference describes the **whole source file**, never the window
  // cut from it: `vidc` reads a `source_range` equal to the declared
  // `available_range` as "this clip spans its whole source" and renders the
  // file untrimmed (AH-0MX6DN1KH003XTW6). The extent is what the capture's
  // series covers, and every window sits inside it.
  const mediaFrames = Number(window.sourceDurationSeconds) > 0
    ? Math.max(startFrames + durationFrames, durationToFrames(window.sourceDurationSeconds, rate))
    : null;
  return {
    OTIO_SCHEMA: OTIO_SCHEMA_LABELS.clip,
    metadata: {
      vidc: {
        duration_seconds: window.durationSeconds,
        frame_rate: rate,
        // The captures carry their own audio and the compile keeps it.
        has_audio: true,
        // Planner provenance: which arc band this window was cut for.
        intensity_band: window.band,
      },
    },
    name: fileName,
    source_range: range,
    effects: [],
    markers: [],
    enabled: true,
    media_reference: {
      OTIO_SCHEMA: OTIO_SCHEMA_LABELS.externalReference,
      metadata: {},
      name: fileName,
      available_range: mediaFrames === null ? null : timeRange(0, mediaFrames, rate),
      available_image_bounds: null,
      target_url: fileName,
    },
    active_media_reference_key: 'DEFAULT_MEDIA',
  };
}

/**
 * The auditable record of the planner inputs, echoed at
 * `metadata.vidc.intensity_arc` so an edit can always be traced back to the
 * thresholds, targets and totals it was made with.
 *
 * Every value comes from the **config object the plan was built with** (and
 * from `planTotals` over the plan itself), never from a re-derivation, so the
 * document cannot record values the plan did not use.
 */
function arcMetadata(plan, config) {
  const totals = planTotals(plan, config);
  return {
    bands: config.bands.map((band) => ({
      name: band.name,
      min: band.min,
      max: band.max,
      target_seconds: band.targetSeconds,
    })),
    min_window_seconds: config.minWindowSeconds,
    fade_seconds: config.fadeSeconds,
    hold_seconds: config.holdSeconds,
    sample_rate_hz: config.sampleRateHz,
    edge_nudge_seconds: config.edgeNudgeSeconds,
    // The seed drives the per-selection A/C strategy choice, so recording it
    // makes the edit auditable and reproducible (AH-0MX5BJWVE008B7W1 Q3/A7).
    seed: config.seed,
    achieved_seconds: { ...totals.byBand },
    footage_seconds: totals.footageSeconds,
    // Both fades of every junction, so the arithmetic is auditable:
    // footage − fade_overlap + black_filler = rendered.
    fade_overlap_seconds: totals.fadeSeconds,
    hold_total_seconds: totals.holdSeconds,
    black_filler_seconds: totals.fillerSeconds,
    rendered_seconds: totals.renderedSeconds,
    windows: plan.map((window) => ({
      band: window.band,
      source_stem: window.sourceStem,
      in_seconds: window.inSeconds,
      duration_seconds: window.durationSeconds,
      // Which seeded strategy chose this window, and its near-miss density.
      strategy: window.strategy ?? null,
      near_miss_density: window.nearMissDensity ?? null,
    })),
  };
}

/**
 * The auditable record of the composed dip-to-black junctions, echoed at
 * `metadata.vidc.dip_to_black` (AH-0MX8097QJ005LUUV).
 *
 * Frame values are what the document actually declares; second values are their
 * exact `frames / rate` equivalents, so a reader never has to guess how a
 * 250 ms hold was snapped.
 */
function dipToBlackMetadata(windowCount, geometry, rate, blackFileName) {
  const junctions = Math.max(0, windowCount - 1);
  return {
    fade_seconds: geometry.fadeSeconds,
    hold_seconds: geometry.holdSeconds,
    filler_seconds: geometry.fillerSeconds,
    fade_frames: geometry.fadeFrames,
    hold_frames: geometry.holdFrames,
    filler_frames: geometry.fillerFrames,
    black_source_frames: geometry.blackSourceFrames,
    rate,
    junctions,
    black_clip: blackFileName,
  };
}

/**
 * Builds the OTIO `Timeline.1` document for a planned intensity arc.
 *
 * One video track (`V1`) holds one `Clip.1` per planned window in arc order,
 * joined by a **dip-to-black**: a `fade` out, a pure-black filler clip and a
 * `fade` in (AH-0MX8097QJ005LUUV). The two fades overlap the black filler by
 * `fadeSeconds` each, so the filler's untouched middle (`holdSeconds`) is what
 * the viewer sees as the hold. Each gameplay clip's `source_range` is the
 * planned window expressed in whole frames at `options.rate`, its
 * `media_reference.available_range` is the source file's known extent, and its
 * `media_reference.target_url` is the capture basename relative to the
 * document's directory.
 *
 * A junction with neither fades nor a hold is a hard cut and emits nothing; a
 * zero fade with a hold emits the black clip alone (a hard cut to black).
 *
 * @param {ReadonlyArray<import('./intensity-arc.mjs').IntensityArcPlanWindow>} plan
 * @param {{
 *   config?: import('./intensity-arc.mjs').IntensityArcConfig,
 *   rate?: number,
 *   name?: string,
 *   clipFileName?: (window: import('./intensity-arc.mjs').IntensityArcPlanWindow) => string,
 *   blackClipFileName?: string,
 * }} [options]
 * @returns {object} the OTIO `Timeline.1` document object.
 */
export function buildOtioDocument(plan, options = {}) {
  if (!Array.isArray(plan)) {
    throw new OtioWriteError(
      'buildOtioDocument needs the planned arc (an array of windows) as its first argument.',
    );
  }
  const {
    config = DEFAULT_INTENSITY_ARC_CONFIG,
    rate = DEFAULT_OTIO_RATE,
    name = 'Intensity arc promo',
    clipFileName = defaultClipFileName,
    blackClipFileName = BLACK_FILLER_BASENAME,
  } = options;
  assertRate(rate);

  const geometry = dipToBlackGeometry(config, rate);
  const children = [];
  for (const [index, window] of plan.entries()) {
    children.push(planClip(window, { rate, fileName: clipFileName(window) }));
    // Never after the last clip: a trailing transition has no incoming clip
    // and the reader rejects it.
    if (index === plan.length - 1) continue;
    if (geometry.fadeFrames === 0 && geometry.holdFrames === 0) continue;
    if (geometry.fadeFrames > 0) children.push(fadeTransition(geometry.fadeFrames, rate));
    children.push(blackFillerClip(geometry, rate, blackClipFileName));
    if (geometry.fadeFrames > 0) children.push(fadeTransition(geometry.fadeFrames, rate));
  }

  return {
    OTIO_SCHEMA: OTIO_SCHEMA_LABELS.timeline,
    metadata: {
      vidc: {
        // The schema pin is the first field of the project block, matching
        // `video_compiler`'s writer.
        otio_schema_version: OTIO_SCHEMA_VERSION,
        generator: OTIO_GENERATOR,
        clip_count: plan.length,
        intensity_arc: arcMetadata(plan, config),
        dip_to_black: dipToBlackMetadata(plan.length, geometry, rate, blackClipFileName),
      },
    },
    name,
    global_start_time: null,
    tracks: {
      OTIO_SCHEMA: OTIO_SCHEMA_LABELS.stack,
      metadata: {},
      name: 'tracks',
      source_range: null,
      effects: [],
      markers: [],
      enabled: true,
      children: [
        {
          OTIO_SCHEMA: OTIO_SCHEMA_LABELS.track,
          metadata: {},
          name: 'V1',
          source_range: null,
          effects: [],
          markers: [],
          enabled: true,
          kind: 'Video',
          children,
        },
      ],
    },
  };
}

/**
 * Serialises a document to its canonical bytes: two-space indented JSON with a
 * single trailing newline.
 *
 * `JSON.stringify` follows the object's insertion order, and
 * {@link buildOtioDocument} builds every OTIO object in OTIO's declared field
 * order, so the same plan always produces the same bytes — the property the
 * double-run test asserts.
 *
 * @param {object} document
 * @returns {string}
 */
export function serialiseOtioDocument(document) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new OtioWriteError('serialiseOtioDocument needs a document object.');
  }
  if (document.OTIO_SCHEMA !== OTIO_SCHEMA_LABELS.timeline) {
    throw new OtioWriteError(
      `A .otio file's root must be a ${JSON.stringify(OTIO_SCHEMA_LABELS.timeline)} object; got ${JSON.stringify(document.OTIO_SCHEMA)}.`,
    );
  }
  return `${JSON.stringify(document, null, 2)}\n`;
}

/**
 * Builds and serialises in one call — the CLI's path, so the two steps can
 * never diverge.
 *
 * @param {ReadonlyArray<import('./intensity-arc.mjs').IntensityArcPlanWindow>} plan
 * @param {Parameters<typeof buildOtioDocument>[1]} [options]
 * @returns {{ document: object, text: string }}
 */
export function renderOtioDocument(plan, options = {}) {
  const document = buildOtioDocument(plan, options);
  return { document, text: serialiseOtioDocument(document) };
}
