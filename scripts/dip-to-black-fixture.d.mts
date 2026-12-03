/**
 * Type declarations for the dip-to-black composition fixture
 * (AH-0MX8091QB005Q5YC).
 *
 * The implementation is plain ESM JavaScript so the Node scripts run it without
 * a TypeScript loader; these declarations let the Vitest suites consume it
 * without `any` leaks. The shapes mirror the `video_compiler` OTIO model
 * (`src/otio/model.ts`), the consumer's source of truth.
 */

/** A point in time, in frames at `rate`. */
export interface DipRationalTime {
  OTIO_SCHEMA: 'RationalTime.1';
  rate: number;
  value: number;
}

/** A span of time: `start_time` for `duration`. */
export interface DipTimeRange {
  OTIO_SCHEMA: 'TimeRange.1';
  duration: DipRationalTime;
  start_time: DipRationalTime;
}

/** One clip's external media reference (document-relative `target_url`). */
export interface DipExternalReference {
  OTIO_SCHEMA: 'ExternalReference.1';
  metadata: Record<string, unknown>;
  name: string;
  available_range: DipTimeRange;
  available_image_bounds: null;
  target_url: string;
}

/** One clip (a before/after window, or the pure-black filler). */
export interface DipClip {
  OTIO_SCHEMA: 'Clip.1';
  metadata: Record<string, unknown>;
  name: string;
  source_range: DipTimeRange;
  effects: readonly unknown[];
  markers: readonly unknown[];
  enabled: true;
  media_reference: DipExternalReference;
  active_media_reference_key: string;
}

/** A `fade` transition joining the filler to a neighbour. */
export interface DipTransition {
  OTIO_SCHEMA: 'Transition.1';
  metadata: Record<string, unknown>;
  name: string;
  effects: readonly unknown[];
  markers: readonly unknown[];
  enabled: true;
  transition_type: 'fade';
  in_offset: DipRationalTime;
  out_offset: DipRationalTime;
}

/** A video track. */
export interface DipTrack {
  OTIO_SCHEMA: 'Track.1';
  metadata: Record<string, unknown>;
  name: string;
  source_range: null;
  effects: readonly unknown[];
  markers: readonly unknown[];
  enabled: true;
  kind: 'Video';
  children: ReadonlyArray<DipClip | DipTransition>;
}

/** The timeline's tracks stack. */
export interface DipStack {
  OTIO_SCHEMA: 'Stack.1';
  metadata: Record<string, unknown>;
  name: string;
  source_range: null;
  effects: readonly unknown[];
  markers: readonly unknown[];
  enabled: true;
  children: readonly DipTrack[];
}

/** The root `.otio` document: an OTIO `Timeline.1` object. */
export interface DipTimelineDocument {
  OTIO_SCHEMA: 'Timeline.1';
  metadata: Record<string, unknown>;
  name: string;
  global_start_time: null;
  tracks: DipStack;
}

/** Frame rate every time in the fixture uses. */
export const DIP_TO_BLACK_RATE: number;
/** One side's fade overlap, in frames (333.3 ms at 30 fps). */
export const DIP_TO_BLACK_FADE_FRAMES: number;
/** Frames of untouched black left on screen (8 ≈ 266.7 ms). */
export const DIP_TO_BLACK_HOLD_FRAMES: number;
/** Total black filler length: two fades plus the hold (28 frames). */
export const DIP_TO_BLACK_FILLER_FRAMES: number;
/** The black source's own length (2 s, 60 frames). */
export const DIP_TO_BLACK_BLACK_SOURCE_FRAMES: number;
/** Trimmed duration of each outer clip (3 s, 90 frames). */
export const DIP_TO_BLACK_CLIP_FRAMES: number;
/** Source length of each outer clip (4 s, 120 frames). */
export const DIP_TO_BLACK_CLIP_SOURCE_FRAMES: number;
/** Visible black hold in seconds. */
export const DIP_TO_BLACK_HOLD_SECONDS: number;

/** Build the proven dip-to-black `Timeline.1` document. */
export function buildDipToBlackDocument(options?: { name?: string }): DipTimelineDocument;

/** The media basenames the fixture references, de-duplicated, in document order. */
export function dipToBlackMediaBasenames(): string[];
