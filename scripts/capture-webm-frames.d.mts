/**
 * Type declarations for the WebM container video-frame counter
 * (`scripts/capture-webm-frames.mjs`, AH-0MY7A8715005UJBZ).
 */

export interface WebmFrameCounter {
  feed(chunk: Buffer): void;
  finish(): number;
}

export function createWebmFrameCounter(options?: {
  maxBytes?: number;
}): WebmFrameCounter;

export function countWebmVideoFrames(
  filePath: string,
  options?: { maxBytes?: number },
): Promise<number>;
