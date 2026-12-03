/**
 * Structure and frame-math tests for the dip-to-black composition
 * (AH-0MX8091QB005Q5YC).
 *
 * The composition is only *renderable* if the frame arithmetic lines up: the
 * black filler must be exactly `2 × fade + hold` frames so the two overlapping
 * `xfade`s leave the intended pure-black hold. These tests pin that arithmetic
 * and the document shape; the gated `vidc` acceptance lives in
 * `dip-to-black.e2e.test.ts` (real-binary work runs in the e2e project).
 *
 * No browser, no network, no media: the document is a pure function of the
 * fixture constants.
 */

import { describe, expect, it } from 'vitest';

import {
  DIP_TO_BLACK_BLACK_SOURCE_FRAMES,
  DIP_TO_BLACK_CLIP_FRAMES,
  DIP_TO_BLACK_CLIP_SOURCE_FRAMES,
  DIP_TO_BLACK_FADE_FRAMES,
  DIP_TO_BLACK_FILLER_FRAMES,
  DIP_TO_BLACK_HOLD_FRAMES,
  DIP_TO_BLACK_HOLD_SECONDS,
  DIP_TO_BLACK_RATE,
  buildDipToBlackDocument,
  dipToBlackMediaBasenames,
} from './dip-to-black-fixture.mjs';
import type {
  DipClip,
  DipTimelineDocument,
  DipTrack,
  DipTransition,
} from './dip-to-black-fixture.mjs';
import { OTIO_SCHEMA_LABELS } from './otio-write.mjs';

/** Second of timeline represented by *frames* whole frames. */
function seconds(frames: number): number {
  return frames / DIP_TO_BLACK_RATE;
}

/** The single video track of the fixture document. */
function videoTrack(document: DipTimelineDocument): DipTrack {
  return document.tracks.children[0]!;
}

/** The clips of the fixture document, in track order. */
function clipsOf(document: DipTimelineDocument): DipClip[] {
  return videoTrack(document).children.filter(
    (child): child is DipClip => child.OTIO_SCHEMA === OTIO_SCHEMA_LABELS.clip,
  );
}

/** The transitions of the fixture document, in track order. */
function transitionsOf(document: DipTimelineDocument): DipTransition[] {
  return videoTrack(document).children.filter(
    (child): child is DipTransition => child.OTIO_SCHEMA === OTIO_SCHEMA_LABELS.transition,
  );
}

describe('dip-to-black fixture — frame arithmetic (AH-0MX8091QB005Q5YC)', () => {
  it('sizes the filler as two fades plus the hold', () => {
    expect(DIP_TO_BLACK_RATE).toBe(30);
    expect(DIP_TO_BLACK_FADE_FRAMES).toBe(10);
    expect(DIP_TO_BLACK_HOLD_FRAMES).toBe(8);
    expect(DIP_TO_BLACK_FILLER_FRAMES).toBe(
      DIP_TO_BLACK_HOLD_FRAMES + 2 * DIP_TO_BLACK_FADE_FRAMES,
    );
    expect(DIP_TO_BLACK_FILLER_FRAMES).toBe(28);
  });

  it('converts each side to 333 ms and the hold to ~250 ms within one frame', () => {
    // Each transition (one side) is 10 frames = 333.3 ms.
    expect(seconds(DIP_TO_BLACK_FADE_FRAMES)).toBeCloseTo(0.3333, 3);
    // The hold is what the two overlapping fades leave visible.
    expect(DIP_TO_BLACK_HOLD_SECONDS).toBeCloseTo(0.26667, 4);
    const oneFrame = 1 / DIP_TO_BLACK_RATE;
    expect(Math.abs(DIP_TO_BLACK_HOLD_SECONDS - 0.25)).toBeLessThanOrEqual(oneFrame);
    // Derived directly from the composition, the hold is the leftover:
    expect(seconds(DIP_TO_BLACK_FILLER_FRAMES) - 2 * seconds(DIP_TO_BLACK_FADE_FRAMES)).toBeCloseTo(
      DIP_TO_BLACK_HOLD_SECONDS,
      9,
    );
  });
});

describe('dip-to-black fixture — document shape (AH-0MX8091QB005Q5YC)', () => {
  it('is a Timeline.1 / Stack.1 / Track.1 / Clip.1 document with one video track', () => {
    const document = buildDipToBlackDocument();
    expect(document.OTIO_SCHEMA).toBe(OTIO_SCHEMA_LABELS.timeline);
    expect(document.global_start_time).toBeNull();
    expect(document.tracks.OTIO_SCHEMA).toBe(OTIO_SCHEMA_LABELS.stack);
    expect(document.tracks.children).toHaveLength(1);
    const track = videoTrack(document);
    expect(track.kind).toBe('Video');
    expect(track.enabled).toBe(true);
  });

  it('orders the track as before, fade, black, fade, after', () => {
    const children = videoTrack(buildDipToBlackDocument()).children;
    expect(children.map((child) => child.OTIO_SCHEMA)).toEqual([
      OTIO_SCHEMA_LABELS.clip,
      OTIO_SCHEMA_LABELS.transition,
      OTIO_SCHEMA_LABELS.clip,
      OTIO_SCHEMA_LABELS.transition,
      OTIO_SCHEMA_LABELS.clip,
    ]);
    // ...never a trailing transition, which the reader rejects as a junction
    // with no incoming clip.
    expect(children.at(-1)!.OTIO_SCHEMA).toBe(OTIO_SCHEMA_LABELS.clip);
  });

  it('declares two fade transitions of 10 frames, split 5 / 5', () => {
    const joins = transitionsOf(buildDipToBlackDocument());
    expect(joins).toHaveLength(2);
    for (const join of joins) {
      expect(join).toMatchObject({ transition_type: 'fade', enabled: true });
      expect(join.in_offset.value).toBe(5);
      expect(join.out_offset.value).toBe(5);
      expect(join.in_offset.value + join.out_offset.value).toBe(DIP_TO_BLACK_FADE_FRAMES);
      expect(join.in_offset.rate).toBe(DIP_TO_BLACK_RATE);
    }
  });

  it('trims each clip so vidc renders exactly the declared frames', () => {
    const [before, black, after] = clipsOf(buildDipToBlackDocument());
    expect(before!.source_range.duration.value).toBe(DIP_TO_BLACK_CLIP_FRAMES);
    expect(black!.source_range.duration.value).toBe(DIP_TO_BLACK_FILLER_FRAMES);
    expect(after!.source_range.duration.value).toBe(DIP_TO_BLACK_CLIP_FRAMES);

    // The filler is a pure-black source longer than the trimmed filler, so its
    // source_range differs from available_range and vidc carries explicit
    // bounds (rendering the trimmed length, not the whole file).
    expect(black!.media_reference.available_range.duration.value).toBe(
      DIP_TO_BLACK_BLACK_SOURCE_FRAMES,
    );
    expect(black!.media_reference.available_range).not.toEqual(black!.source_range);
    expect(black!.metadata.vidc).toMatchObject({ role: 'black-filler', pure_black: true });

    // The outer clips are trimmed windows of a longer capture, like the arc
    // planner's windows.
    for (const clip of [before!, after!]) {
      expect(clip.media_reference.available_range.duration.value).toBe(
        DIP_TO_BLACK_CLIP_SOURCE_FRAMES,
      );
      expect(clip.source_range).not.toEqual(clip.media_reference.available_range);
    }
  });

  it('names every target_url as a bare basename', () => {
    const names = dipToBlackMediaBasenames();
    expect(names).toEqual(['before.webm', 'black.webm', 'after.webm']);
    for (const name of names) {
      expect(name).not.toMatch(/[/\\:]/);
    }
    // Every clip's target_url is one of the exported basenames.
    for (const clip of clipsOf(buildDipToBlackDocument())) {
      expect(names).toContain(clip.media_reference.target_url);
    }
  });

  it('records the composition parameters in the project metadata', () => {
    const doc = buildDipToBlackDocument();
    const block = doc.metadata.vidc as Record<string, unknown>;
    expect(block.otio_schema_version).toBe('0.16.0');
    expect(block.clip_count).toBe(3);
    expect(block.dip_to_black).toEqual({
      rate: DIP_TO_BLACK_RATE,
      fade_frames: DIP_TO_BLACK_FADE_FRAMES,
      hold_frames: DIP_TO_BLACK_HOLD_FRAMES,
      filler_frames: DIP_TO_BLACK_FILLER_FRAMES,
    });
  });

  it('round-trips through JSON.parse unchanged (serialisable)', () => {
    const document = buildDipToBlackDocument();
    expect(JSON.parse(JSON.stringify(document))).toEqual(document);
  });
});
