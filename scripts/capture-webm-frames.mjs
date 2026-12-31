/**
 * Counts the video frames in a recorded WebM file (AH-0MY7A8715005UJBZ).
 *
 * The clip's effective frame rate (`effectiveFps` = frames ÷ clip duration,
 * `MIN_EFFECTIVE_FPS` = 15) is the capture's stalled-take guard. It used to be
 * derived from the page's `<video>.getVideoPlaybackQuality().totalVideoFrames`
 * after the probe's seeks — but that counts only the frames the decoder
 * happened to decode around those seek points, not the frames in the file. A
 * healthy 256 s hardware-GPU demo clip (14,131 video frames, ≈55 fps, proven
 * with `ffprobe -count_packets`) was reported as 366 frames / 1.4 fps and
 * rejected as stalled, so the verdict could not be trusted.
 *
 * This module counts the frames where they actually are: the `SimpleBlock`
 * (0xA3) and `Block` (0xA1) elements of the recorded WebM's clusters whose
 * track number is the video track declared in the file's `Tracks` element
 * (the recording carries one video track and one Opus audio track). It is a
 * streaming EBML walk (the chunk sink writes the file as chunks arrive), it
 * handles the unknown-size `Segment`/`Cluster` masters MediaRecorder writes,
 * and it never holds the whole file in memory.
 *
 * The count agrees with `ffprobe -select_streams v:0 -count_packets
 * -show_entries stream=nb_read_packets` for a capture recording.
 */

import { createReadStream } from 'node:fs';

/** MBAP/EBML master elements the walker descends into, with their level. */
const MASTER_LEVELS = new Map([
  [0x1a45dfa3, 0], // EBML header
  [0x18538067, 1], // Segment (unknown size in live recordings)
  [0x1654ae6b, 2], // Tracks
  [0x1f43b675, 2], // Cluster (unknown size in live recordings)
  [0xae, 3], // TrackEntry
  [0xa0, 3], // BlockGroup
]);

/** Elements that carry one frame each, prefixed by their track number. */
const FRAME_ELEMENTS = new Set([
  0xa3, // SimpleBlock
  0xa1, // Block (inside a BlockGroup)
]);

/** TrackEntry children the walker reads (`TrackerType` 1 = video). */
const TRACK_NUMBER_ID = 0xd7; // TrackNumber
const TRACK_TYPE_ID = 0x83; // TrackType
const VIDEO_TRACK_TYPE = 1;
/** TrackEntry integer payloads are at most 8 bytes. */
const MAX_TRACK_INT_BYTES = 8;

/**
 * Reads an EBML element ID (marker bits kept, 1–4 bytes) at the start of a
 * buffer.
 *
 * @param {Buffer} buf
 * @param {number} offset
 * @returns {{ value: number, length: number } | null} `null` when the buffer
 *   does not yet hold the whole ID (or it is not a valid ID)
 */
function readElementId(buf, offset) {
  if (buf.length <= offset) return null;
  const first = buf[offset];
  let length = 1;
  while (length <= 4 && (first & (0x80 >> (length - 1))) === 0) length += 1;
  if (length > 4 || buf.length < offset + length) return null;
  let value = 0;
  for (let i = 0; i < length; i += 1) value = value * 256 + buf[offset + i];
  return { value, length };
}

/**
 * Reads an EBML size VINT (marker bit stripped, 1–8 bytes). An all-ones value
 * is the EBML "unknown size" marker.
 *
 * @param {Buffer} buf
 * @param {number} offset
 * @returns {{ value: number, length: number, unknown: boolean } | null} `null`
 *   when the buffer does not yet hold the whole size field
 */
function readVint(buf, offset) {
  if (buf.length <= offset) return null;
  const first = buf[offset];
  let length = 1;
  while (length <= 8 && (first & (0x80 >> (length - 1))) === 0) length += 1;
  if (length > 8 || buf.length < offset + length) return null;
  const mask = 0xff >> length;
  let value = first & mask;
  let allOnes = value === mask;
  for (let i = 1; i < length; i += 1) {
    const byte = buf[offset + i];
    value = value * 256 + byte;
    allOnes = allOnes && byte === 0xff;
  }
  return { value, length, unknown: allOnes };
}

/** Reads a big-endian unsigned integer from a byte slice. */
function readUint(buf) {
  let value = 0;
  for (let i = 0; i < buf.length; i += 1) value = value * 256 + buf[i];
  return value;
}

/**
 * Creates an incremental WebM video-frame counter. Feed it the file's bytes
 * in any chunking with {@link feed}, then call {@link finish} for the count.
 *
 * @param {{ maxBytes?: number }} [options] — `maxBytes` bounds how many file
 *   bytes are inspected (default: the whole stream)
 * @returns {{ feed: (chunk: Buffer) => void, finish: () => number }}
 */
export function createWebmFrameCounter({ maxBytes = Infinity } = {}) {
  let pending = Buffer.alloc(0);
  // Stream offset of `pending[0]`, so a master's declared end can be compared
  // against the cursor across chunks.
  let cursor = 0;
  let consumed = 0;
  let count = 0;
  let skip = 0; // payload bytes of a non-master element still to drop
  let stopped = false;
  /** @type {Array<{ level: number, end: number | null }>} */
  const stack = [];
  /** Track numbers whose `TrackType` is video (empty = unknown, count all). */
  const videoTracks = new Set();
  let currentTrackNumber = null;
  let currentTrackType = null;

  const drop = (n) => {
    const m = Math.min(n, pending.length);
    pending = pending.subarray(m);
    cursor += m;
    consumed += m;
    return m;
  };

  const process = () => {
    if (stopped) return;
    for (;;) {
      if (skip > 0) {
        const dropped = drop(skip);
        skip -= dropped;
        if (skip > 0) return; // need more bytes to skip
      }
      // Close sized masters whose declared end has been reached.
      while (stack.length > 0) {
        const top = stack[stack.length - 1];
        if (top.end !== null && top.end <= cursor) {
          stack.pop();
          continue;
        }
        break;
      }
      if (pending.length < 2) return;
      const id = readElementId(pending, 0);
      if (!id) return;
      const size = readVint(pending, id.length);
      if (!size) return;
      const headerLength = id.length + size.length;

      const level = MASTER_LEVELS.get(id.value);
      if (level !== undefined) {
        // An unknown-size master (MediaRecorder writes a live Cluster with no
        // size, and a Segment with no size) ends when the next master at the
        // same or a shallower level starts.
        while (stack.length > 0) {
          const top = stack[stack.length - 1];
          if (top.end === null && top.level >= level) {
            stack.pop();
            continue;
          }
          break;
        }
        drop(headerLength);
        stack.push({ level, end: size.unknown ? null : cursor + size.value });
        if (id.value === 0xae) {
          currentTrackNumber = null;
          currentTrackType = null;
        }
        continue;
      }

      // TrackNumber / TrackType: small integers inside a TrackEntry.
      if (id.value === TRACK_NUMBER_ID || id.value === TRACK_TYPE_ID) {
        if (size.unknown || size.value > MAX_TRACK_INT_BYTES) {
          stopped = true;
          return;
        }
        if (pending.length < headerLength + size.value) return; // wait for it
        const payload = pending.subarray(
          headerLength,
          headerLength + size.value,
        );
        const value = readUint(payload);
        drop(headerLength + size.value);
        if (id.value === TRACK_NUMBER_ID) {
          currentTrackNumber = value;
        } else {
          currentTrackType = value;
        }
        if (
          currentTrackNumber !== null &&
          currentTrackType === VIDEO_TRACK_TYPE
        ) {
          videoTracks.add(currentTrackNumber);
        }
        continue;
      }

      if (FRAME_ELEMENTS.has(id.value)) {
        if (size.unknown) {
          // A frame block with no size cannot be skipped; stop, keeping the
          // frames counted so far.
          stopped = true;
          return;
        }
        // A frame block starts with its track number as a VINT; only video
        // track blocks count as frames (the audio track's blocks do not).
        const track = readVint(pending, headerLength);
        if (!track) return; // wait for the track number bytes
        const isVideo =
          videoTracks.size === 0 || videoTracks.has(track.value);
        if (isVideo) count += 1;
        drop(headerLength);
        skip = size.value;
        continue;
      }

      drop(headerLength);
      if (size.unknown) {
        // A leaf element with no size cannot be skipped; stop, keeping the
        // frames counted so far.
        stopped = true;
        return;
      }
      skip = size.value;
    }
  };

  return {
    feed(chunk) {
      if (stopped) return;
      if (!chunk || chunk.length === 0) return;
      const remaining = maxBytes - consumed;
      if (remaining <= 0) {
        stopped = true;
        return;
      }
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      pending = pending.length === 0 ? slice : Buffer.concat([pending, slice]);
      process();
      if (consumed >= maxBytes) stopped = true;
    },
    finish() {
      return count;
    },
  };
}

/**
 * Counts the video frames in a WebM file on disk, streaming it.
 *
 * @param {string} filePath
 * @param {{ maxBytes?: number }} [options]
 * @returns {Promise<number>} the frame count, or `0` when the file cannot be
 *   read or holds no frames (the probe then keeps its decoded-frame fallback)
 */
export async function countWebmVideoFrames(filePath, options = {}) {
  if (typeof filePath !== 'string' || filePath === '') return 0;
  const counter = createWebmFrameCounter(options);
  try {
    await new Promise((resolvePromise, reject) => {
      const stream = createReadStream(filePath);
      stream.on('data', (chunk) => counter.feed(chunk));
      stream.on('error', reject);
      stream.on('end', resolvePromise);
    });
  } catch {
    return 0;
  }
  return counter.finish();
}
