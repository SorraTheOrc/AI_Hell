/**
 * Hermetic tests for the WebM container video-frame counter
 * (AH-0MY7A8715005UJBZ).
 *
 * The walker is driven with synthetic EBML: unknown-size Segment/Cluster
 * masters (what MediaRecorder writes), a `Tracks` element declaring one video
 * and one audio track, `SimpleBlock` frames for both tracks and a
 * `BlockGroup`/`Block` frame. No browser or real recording is needed.
 *
 * @vitest-environment node
 */

import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  countWebmVideoFrames,
  createWebmFrameCounter,
} from './capture-webm-frames.mjs';

/** Encodes an EBML element ID from its raw bytes. */
function idBytes(id: number): Buffer {
  const bytes: number[] = [];
  let value = id;
  while (value > 0) {
    bytes.unshift(value & 0xff);
    value = Math.floor(value / 256);
  }
  return Buffer.from(bytes);
}

/** Encodes an EBML size VINT (1–2 bytes; `null` = the unknown-size marker). */
function sizeBytes(size: number | null): Buffer {
  if (size === null) {
    return Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  }
  if (size < 0x7f) return Buffer.from([0x80 | size]);
  return Buffer.from([0x40 | (size >> 8), size & 0xff]);
}

/** Builds one EBML element: `id`, `size` (`null` = unknown), `payload`. */
function element(id: number, size: number | null, payload: Buffer): Buffer {
  const declared = size === null ? null : size;
  return Buffer.concat([idBytes(id), sizeBytes(declared), payload]);
}

/** Builds a frame block: track-number VINT + opaque frame bytes. */
function frameBlock(track: number): Buffer {
  return Buffer.concat([Buffer.from([0x80 | track]), Buffer.from([0, 0, 0, 1, 2, 3])]);
}

/** One SimpleBlock (0xA3) for `track`. */
function simpleBlock(track: number): Buffer {
  const payload = frameBlock(track);
  return element(0xa3, payload.length, payload);
}

/** One BlockGroup (0xA0) carrying a Block (0xA1) for `track`. */
function blockGroup(track: number): Buffer {
  const payload = frameBlock(track);
  const block = element(0xa1, payload.length, payload);
  return element(0xa0, block.length, block);
}

/** A `Tracks` element declaring the given [number, type] track entries. */
function tracks(entries: Array<[number, number]>): Buffer {
  const trackEntries = entries.map(([number, type]) => {
    const numberEl = element(0xd7, 1, Buffer.from([number]));
    const typeEl = element(0x83, 1, Buffer.from([type]));
    const payload = Buffer.concat([numberEl, typeEl]);
    return element(0xae, payload.length, payload);
  });
  const payload = Buffer.concat(trackEntries);
  return element(0x1654ae6b, payload.length, payload);
}

/** A Cluster (unknown size, as MediaRecorder writes it) of child elements. */
function liveCluster(children: Buffer[]): Buffer {
  const payload = Buffer.concat([element(0xe7, 1, Buffer.from([0])), ...children]);
  return element(0x1f43b675, null, payload);
}

/** A whole synthetic live-recorded WebM with the given clusters. */
function syntheticWebm(clusters: Buffer[]): Buffer {
  const header = element(0x1a45dfa3, 0, Buffer.alloc(0));
  const segmentPayload = Buffer.concat([tracks([[1, 1], [2, 2]]), ...clusters]);
  // The Segment is unknown-size, like a MediaRecorder recording.
  return Buffer.concat([header, element(0x18538067, null, segmentPayload)]);
}

describe('createWebmFrameCounter', () => {
  it('counts the video track SimpleBlocks and ignores audio blocks', () => {
    const webm = syntheticWebm([
      liveCluster([simpleBlock(1), simpleBlock(2), simpleBlock(1)]),
      liveCluster([simpleBlock(2), simpleBlock(1)]),
    ]);
    const counter = createWebmFrameCounter();
    counter.feed(webm);
    expect(counter.finish()).toBe(3);
  });

  it('counts a Block frame inside a BlockGroup', () => {
    const webm = syntheticWebm([
      liveCluster([blockGroup(1), simpleBlock(1), blockGroup(2)]),
    ]);
    const counter = createWebmFrameCounter();
    counter.feed(webm);
    expect(counter.finish()).toBe(2);
  });

  it('gives the same count however the bytes are chunked', () => {
    const webm = syntheticWebm([
      liveCluster([simpleBlock(1), simpleBlock(2), simpleBlock(1)]),
      liveCluster([blockGroup(1), simpleBlock(1)]),
    ]);
    const counter = createWebmFrameCounter();
    for (const byte of webm) counter.feed(Buffer.from([byte]));
    expect(counter.finish()).toBe(4);
  });

  it('counts every frame block when the file declares no Tracks element', () => {
    const header = element(0x1a45dfa3, 0, Buffer.alloc(0));
    const cluster = liveCluster([simpleBlock(1), simpleBlock(2)]);
    const webm = Buffer.concat([
      header,
      element(0x18538067, null, cluster),
    ]);
    const counter = createWebmFrameCounter();
    counter.feed(webm);
    expect(counter.finish()).toBe(2);
  });

  it('ignores trailing non-frame elements (Void/CRC/Info) without counting them', () => {
    const webm = syntheticWebm([
      liveCluster([element(0xec, 2, Buffer.from([0x41, 0x42])), simpleBlock(1)]),
    ]);
    const counter = createWebmFrameCounter();
    counter.feed(webm);
    expect(counter.finish()).toBe(1);
  });

  it('stops cleanly when a frame block has no declared size', () => {
    const header = element(0x1a45dfa3, 0, Buffer.alloc(0));
    const wild = element(0xa3, null, Buffer.from([0x81, 0, 0, 0]));
    const webm = Buffer.concat([
      header,
      element(0x18538067, null, Buffer.concat([simpleBlock(1), wild, simpleBlock(1)])),
    ]);
    const counter = createWebmFrameCounter();
    counter.feed(webm);
    expect(counter.finish()).toBe(1);
  });

  it('honours maxBytes', () => {
    const webm = syntheticWebm([liveCluster([simpleBlock(1), simpleBlock(1)])]);
    const counter = createWebmFrameCounter({ maxBytes: 4 });
    counter.feed(webm);
    expect(counter.finish()).toBe(0);
  });
});

describe('countWebmVideoFrames', () => {
  it('counts the video frames of a file on disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aihell-webm-frames-'));
    const file = join(dir, 'clip.webm');
    try {
      const webm = syntheticWebm([
        liveCluster([simpleBlock(1), simpleBlock(2), simpleBlock(1)]),
      ]);
      writeFileSync(file, webm);
      expect(await countWebmVideoFrames(file)).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns 0 for a missing file or a non-path (probe keeps its fallback)', async () => {
    expect(await countWebmVideoFrames('/nonexistent/aihell-clip.webm')).toBe(0);
    expect(await countWebmVideoFrames(undefined as unknown as string)).toBe(0);
    expect(await countWebmVideoFrames('')).toBe(0);
  });
});
