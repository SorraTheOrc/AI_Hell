/**
 * Proven dip-to-black composition fixture (AH-0MX8091QB005Q5YC).
 *
 * This module is the *tracer-bullet* output of that spike: it builds the exact
 * OpenTimelineIO (`.otio`) document `vidc` was shown to accept and render as
 * fade-out → hold pure black → fade-in. It is **fixture/test-only** — nothing
 * in the shipped `capture:promo` path imports it. It exists so the proof can be
 * re-run by the unit suite (structure + frame math) and the gated e2e suite
 * (real `vidc compile` / `vidc analyze`), and so the "Implement dip-to-black
 * transitions" child can lift the structure verbatim instead of rediscovering
 * it.
 *
 * ## Why a filler clip, not a native fade
 *
 * `vidc`'s transition kinds (`cut | fade | dissolve | wipe | zoom | glitch`)
 * all overlap two clips (`xfade`); none can fade to a held black. A
 * dip-to-black is therefore composed as three clips on one video track:
 *
 *     [before] --fade(333 ms)--> [pure black filler] --fade(333 ms)--> [after]
 *
 * Each `fade` transition cross-dissolves its two neighbours, so the join with
 * the black clip reads as a fade-out and the join out of it reads as a fade-in.
 * The filler's **total** duration is the two fade overlaps plus the hold:
 *
 *     filler = 2 × fade + hold
 *
 * The two `xfade`s consume `fade` from each edge of the filler, leaving
 * `hold` of untouched, fully black frames on screen. At 30 fps the frame-snapped
 * numbers are:
 *
 *     fade  = 10 frames = 333.3 ms   (in_offset 5 + out_offset 5)
 *     hold  =  8 frames = 266.7 ms   (≈ the target 250 ms, within one frame)
 *     filler= 28 frames = 933.3 ms
 *
 * ## Why the filler is trimmed
 *
 * The black clip's `source_range` is 28 frames while its media
 * `available_range` is 60 frames (a 2 s black source). `vidc` reads a clip
 * whose `source_range` equals its `available_range` as "this clip spans its
 * whole source" and renders the file untrimmed; trimming to 28 frames makes it
 * carry explicit `inFrames`/`outFrames` bounds, so the hold is exact no matter
 * how long the black source is. The outer clips are trimmed too, matching the
 * arc planner's windows.
 *
 * ## What was verified (2026-12-03, `vidc` 0.2.0)
 *
 * - `vidc compile --json` exit 0, plan `transitions` = two `fade`s (0.333 s),
 *   `afterClipIndex` 0 and 1, and the black clip `outFrames` 28.
 * - `vidc analyze --json` exit 0, clips 3, transitions 2.
 * - `vidc render --dry-run` emitted
 *   `xfade=transition=fade:duration=0.333:offset=2.667` then
 *   `xfade=transition=fade:duration=0.333:offset=3.275`, i.e. a 0.267 s span of
 *   untouched black between the two overlaps. A real render sampled
 *   (1,0,2) RGB through that span (pure black) with red outside it before and
 *   blue after.
 *
 * See `AH-0MX8091QB005Q5YC` for the full recorded structure and evidence.
 *
 * @module scripts/dip-to-black-fixture
 */

import { DEFAULT_OTIO_RATE, OTIO_SCHEMA_LABELS } from './otio-write.mjs';

/** Frame rate every time in the fixture is expressed in (whole frames). */
export const DIP_TO_BLACK_RATE = DEFAULT_OTIO_RATE;

/**
 * One side's fade overlap, in frames — the length of each `fade` transition.
 *
 * 10 frames at 30 fps is 333.3 ms, the work item's "333 ms on each side".
 */
export const DIP_TO_BLACK_FADE_FRAMES = 10;

/** Frames of untouched black the two fades leave on screen: 8 ≈ 266.7 ms. */
export const DIP_TO_BLACK_HOLD_FRAMES = 8;

/**
 * Total black filler length: the two fade overlaps plus the hold.
 *
 * `2 × 10 + 8 = 28` frames (933.3 ms). The two `xfade`s consume 10 frames from
 * each edge, leaving exactly {@link DIP_TO_BLACK_HOLD_FRAMES} visible.
 */
export const DIP_TO_BLACK_FILLER_FRAMES =
  DIP_TO_BLACK_HOLD_FRAMES + 2 * DIP_TO_BLACK_FADE_FRAMES;

/** The black source's own length (2 s), longer than the trimmed filler. */
export const DIP_TO_BLACK_BLACK_SOURCE_FRAMES = 60;

/** Trimmed duration of each outer (before/after) clip: 3 s of gameplay. */
export const DIP_TO_BLACK_CLIP_FRAMES = 90;

/** Source length of each outer clip (4 s), longer than its 3 s window. */
export const DIP_TO_BLACK_CLIP_SOURCE_FRAMES = 120;

/** Visible black hold in seconds — the whole point of the composition. */
export const DIP_TO_BLACK_HOLD_SECONDS = DIP_TO_BLACK_HOLD_FRAMES / DIP_TO_BLACK_RATE;

/** A `RationalTime.1` value at {@link DIP_TO_BLACK_RATE}. */
function rationalTime(value) {
  return {
    OTIO_SCHEMA: OTIO_SCHEMA_LABELS.rationalTime,
    rate: DIP_TO_BLACK_RATE,
    value,
  };
}

/** A `TimeRange.1` spanning `durationFrames` from `startFrames`. */
function timeRange(startFrames, durationFrames) {
  return {
    OTIO_SCHEMA: OTIO_SCHEMA_LABELS.timeRange,
    duration: rationalTime(durationFrames),
    start_time: rationalTime(startFrames),
  };
}

/**
 * One trimmed clip with an external media reference.
 *
 * @param {{ name: string, startFrames: number, durationFrames: number, availableFrames: number, extraMetadata?: Record<string, unknown> }} spec
 */
function dipClip({ name, startFrames, durationFrames, availableFrames, extraMetadata = {} }) {
  return {
    OTIO_SCHEMA: OTIO_SCHEMA_LABELS.clip,
    metadata: {
      vidc: {
        duration_seconds: durationFrames / DIP_TO_BLACK_RATE,
        frame_rate: DIP_TO_BLACK_RATE,
        has_audio: false,
        ...extraMetadata,
      },
    },
    name,
    source_range: timeRange(startFrames, durationFrames),
    effects: [],
    markers: [],
    enabled: true,
    media_reference: {
      OTIO_SCHEMA: OTIO_SCHEMA_LABELS.externalReference,
      metadata: {},
      name,
      available_range: timeRange(0, availableFrames),
      available_image_bounds: null,
      target_url: name,
    },
    active_media_reference_key: 'DEFAULT_MEDIA',
  };
}

/**
 * One `fade` transition of {@link DIP_TO_BLACK_FADE_FRAMES} frames.
 *
 * The odd/even split mirrors `vidc` (`src/commands/transition.ts`): the odd
 * frame goes to the incoming clip. Ten frames split 5 / 5.
 */
function dipFadeTransition() {
  const inFrames = Math.floor(DIP_TO_BLACK_FADE_FRAMES / 2);
  return {
    OTIO_SCHEMA: OTIO_SCHEMA_LABELS.transition,
    metadata: {},
    name: 'fade',
    effects: [],
    markers: [],
    enabled: true,
    transition_type: 'fade',
    in_offset: rationalTime(inFrames),
    out_offset: rationalTime(DIP_TO_BLACK_FADE_FRAMES - inFrames),
  };
}

/**
 * Build the proven dip-to-black `Timeline.1` document.
 *
 * One video track (`V1`) with five children in document order:
 * `before`, `fade`, `black`, `fade`, `after`. Every clip is trimmed so `vidc`
 * renders exactly the declared frames, and the two `fade`s cross-dissolve
 * `before → black` and `black → after`.
 *
 * @param {{ name?: string }} [options]
 * @returns {{ OTIO_SCHEMA: string, metadata: Record<string, unknown>, name: string, global_start_time: null, tracks: Record<string, unknown> }}
 */
export function buildDipToBlackDocument(options = {}) {
  const name = options.name ?? 'Dip to black fixture';
  const before = 'before.webm';
  const black = 'black.webm';
  const after = 'after.webm';

  return {
    OTIO_SCHEMA: OTIO_SCHEMA_LABELS.timeline,
    metadata: {
      vidc: {
        // The schema pin is the first field of the block, matching vidc's writer.
        otio_schema_version: '0.16.0',
        generator: 'ai-hell/spike:dip-to-black (AH-0MX8091QB005Q5YC)',
        clip_count: 3,
        dip_to_black: {
          rate: DIP_TO_BLACK_RATE,
          fade_frames: DIP_TO_BLACK_FADE_FRAMES,
          hold_frames: DIP_TO_BLACK_HOLD_FRAMES,
          filler_frames: DIP_TO_BLACK_FILLER_FRAMES,
        },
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
          children: [
            dipClip({
              name: before,
              startFrames: 0,
              durationFrames: DIP_TO_BLACK_CLIP_FRAMES,
              availableFrames: DIP_TO_BLACK_CLIP_SOURCE_FRAMES,
              extraMetadata: { role: 'before' },
            }),
            dipFadeTransition(),
            dipClip({
              name: black,
              startFrames: 0,
              durationFrames: DIP_TO_BLACK_FILLER_FRAMES,
              availableFrames: DIP_TO_BLACK_BLACK_SOURCE_FRAMES,
              extraMetadata: { role: 'black-filler', pure_black: true },
            }),
            dipFadeTransition(),
            dipClip({
              name: after,
              startFrames: 0,
              durationFrames: DIP_TO_BLACK_CLIP_FRAMES,
              availableFrames: DIP_TO_BLACK_CLIP_SOURCE_FRAMES,
              extraMetadata: { role: 'after' },
            }),
          ],
        },
      ],
    },
  };
}

/**
 * The media basenames the fixture document references, in document order and
 * de-duplicated — what an e2e caller must place beside the `.otio` file.
 *
 * @returns {string[]}
 */
export function dipToBlackMediaBasenames() {
  const document = buildDipToBlackDocument();
  const track = document.tracks.children[0];
  const urls = track.children
    .filter((child) => child.OTIO_SCHEMA === OTIO_SCHEMA_LABELS.clip)
    .map((clip) => clip.media_reference.target_url);
  return [...new Set(urls)];
}
