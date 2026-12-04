/**
 * Type declarations for the pure `.otio` writer (AH-0MWPD4U3M003YG5M).
 *
 * The implementation is plain ESM JavaScript so the Node scripts run it without
 * a TypeScript loader; these declarations let the Vitest suite and the
 * `capture:promo` CLI consume it without `any` leaks.
 *
 * The shapes mirror the `video_compiler` OTIO model (`src/otio/model.ts`), which
 * is the consumer's source of truth.
 */

import type {
  IntensityArcConfig,
  IntensityArcPlanWindow,
} from './intensity-arc.mjs';

/** A point in time, in frames at `rate`. */
export interface OtioRationalTime {
  OTIO_SCHEMA: 'RationalTime.1';
  rate: number;
  value: number;
}

/** A span of time: `start_time` for `duration`. */
export interface OtioTimeRange {
  OTIO_SCHEMA: 'TimeRange.1';
  duration: OtioRationalTime;
  start_time: OtioRationalTime;
}

/** One clip's external media reference (document-relative `target_url`). */
export interface OtioExternalReference {
  OTIO_SCHEMA: 'ExternalReference.1';
  metadata: Record<string, unknown>;
  name: string;
  available_range: OtioTimeRange;
  available_image_bounds: null;
  target_url: string;
}

/** One clip (a planned footage window). */
export interface OtioClip {
  OTIO_SCHEMA: 'Clip.1';
  metadata: Record<string, unknown>;
  name: string;
  source_range: OtioTimeRange;
  effects: readonly unknown[];
  markers: readonly unknown[];
  enabled: true;
  media_reference: OtioExternalReference;
  active_media_reference_key: string;
}

/** A declared transition (the two `fade`s of a dip-to-black junction). */
export interface OtioTransition {
  OTIO_SCHEMA: 'Transition.1';
  metadata: Record<string, unknown>;
  name: string;
  effects: readonly unknown[];
  markers: readonly unknown[];
  enabled: true;
  transition_type: 'fade';
  in_offset: OtioRationalTime;
  out_offset: OtioRationalTime;
}

/** A video track. */
export interface OtioTrack {
  OTIO_SCHEMA: 'Track.1';
  metadata: Record<string, unknown>;
  name: string;
  source_range: null;
  effects: readonly unknown[];
  markers: readonly unknown[];
  enabled: true;
  kind: 'Video';
  children: ReadonlyArray<OtioClip | OtioTransition>;
}

/** The timeline's tracks stack. */
export interface OtioStack {
  OTIO_SCHEMA: 'Stack.1';
  metadata: Record<string, unknown>;
  name: string;
  source_range: null;
  effects: readonly unknown[];
  markers: readonly unknown[];
  enabled: true;
  children: readonly OtioTrack[];
}

/** The auditable planner-input record echoed at `metadata.vidc.intensity_arc`. */
export interface OtioArcMetadata {
  bands: ReadonlyArray<{
    name: string;
    min: number;
    max: number | null;
    target_seconds: number;
  }>;
  min_window_seconds: number;
  fade_seconds: number;
  hold_seconds: number;
  sample_rate_hz: number;
  edge_nudge_seconds: number;
  /** Seed for the per-selection A/C strategy choice (AH-0MX5BJWVE008B7W1). */
  seed: number;
  achieved_seconds: Record<string, number>;
  footage_seconds: number;
  /** Total time spent in fades (both sides of every junction). */
  fade_overlap_seconds: number;
  /** Total pure-black hold across the junctions. */
  hold_total_seconds: number;
  /** Total pure-black filler footage the document carries. */
  black_filler_seconds: number;
  rendered_seconds: number;
  windows: ReadonlyArray<{
    band: string;
    source_stem: string;
    in_seconds: number;
    duration_seconds: number;
    /** Which seeded strategy chose the window (A/C), or null for a bare plan. */
    strategy: 'A' | 'C' | null;
    /** Near-miss density of the chosen slice, or null for a bare plan. */
    near_miss_density: number | null;
  }>;
}

/** The auditable record of the composed dip-to-black junctions. */
export interface OtioDipToBlackMetadata {
  fade_seconds: number;
  hold_seconds: number;
  filler_seconds: number;
  fade_frames: number;
  hold_frames: number;
  filler_frames: number;
  black_source_frames: number;
  rate: number;
  junctions: number;
  black_clip: string;
}

/** The root `.otio` document: an OTIO `Timeline.1` object. */
export interface OtioTimelineDocument {
  OTIO_SCHEMA: 'Timeline.1';
  metadata: {
    vidc: {
      otio_schema_version: string;
      generator: string;
      clip_count: number;
      intensity_arc: OtioArcMetadata;
      dip_to_black: OtioDipToBlackMetadata;
    };
  };
  name: string;
  global_start_time: null;
  tracks: OtioStack;
}

/** The frame-exact geometry of one dip-to-black junction. */
export interface DipToBlackGeometry {
  fadeFrames: number;
  holdFrames: number;
  fillerFrames: number;
  blackSourceFrames: number;
  fadeSeconds: number;
  holdSeconds: number;
  fillerSeconds: number;
  blackSourceSeconds: number;
}

/** Options for `buildOtioDocument`. */
export interface BuildOtioDocumentOptions {
  /** The config the plan was produced with (recorded in the metadata). */
  config?: IntensityArcConfig;
  /** The frame rate every `RationalTime` is expressed in (default 30). */
  rate?: number;
  /** The timeline's name. */
  name?: string;
  /** Maps a planned window to its document-relative media basename. */
  clipFileName?: (window: IntensityArcPlanWindow) => string;
  /** The document-relative basename of the pure-black filler clip. */
  blackClipFileName?: string;
}

/** The OpenTimelineIO release the labels are validated against. */
export const OTIO_SCHEMA_VERSION: '0.16.0';
/** The frame rate every `RationalTime` uses (vidc's `DEFAULT_OTIO_RATE`). */
export const DEFAULT_OTIO_RATE: 30;
/** OTIO type labels, mirrored from the `video_compiler` OTIO model. */
export const OTIO_SCHEMA_LABELS: Readonly<{
  timeline: 'Timeline.1';
  stack: 'Stack.1';
  track: 'Track.1';
  clip: 'Clip.1';
  transition: 'Transition.1';
  timeRange: 'TimeRange.1';
  rationalTime: 'RationalTime.1';
  externalReference: 'ExternalReference.1';
}>;
/** The producer recorded at `metadata.vidc.generator`. */
export const OTIO_GENERATOR: string;
/** The pure-black filler clip's document-relative basename. */
export const BLACK_FILLER_BASENAME: string;
/** The minimum black source length, in seconds (the filler is trimmed from it). */
export const BLACK_FILLER_SOURCE_SECONDS: number;

/** Thrown when a document cannot be built faithfully. */
export class OtioWriteError extends Error {}

/** Seconds → whole frames (at least 1). */
export function durationToFrames(seconds: number, rate?: number): number;
/** Seconds → whole frames (at least 0). */
export function startToFrames(seconds: number, rate?: number): number;
/** True when `name` is a bare file name (no directory, no scheme). */
export function isMediaBasename(name: unknown): boolean;
/** The default document-relative media name: `<sourceStem>.webm`. */
export function defaultClipFileName(window: IntensityArcPlanWindow): string;

/** The frame-exact geometry of one dip-to-black junction at `rate`. */
export function dipToBlackGeometry(
  config?: IntensityArcConfig,
  rate?: number,
): DipToBlackGeometry;

/** Builds the OTIO document for a planned arc. */
export function buildOtioDocument(
  plan: ReadonlyArray<IntensityArcPlanWindow>,
  options?: BuildOtioDocumentOptions,
): OtioTimelineDocument;

/** Serialises a document to canonical bytes (2-space JSON + trailing newline). */
export function serialiseOtioDocument(document: OtioTimelineDocument): string;

/** Builds and serialises in one call. */
export function renderOtioDocument(
  plan: ReadonlyArray<IntensityArcPlanWindow>,
  options?: BuildOtioDocumentOptions,
): { document: OtioTimelineDocument; text: string };
