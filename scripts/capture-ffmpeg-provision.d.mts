/**
 * Type contract for `scripts/capture-ffmpeg-provision.mjs`
 * (AH-0MY9ME32Z000P1HT test-first; implemented by AH-0MY9ME4AH008ON77).
 */

/** The pinned Playwright ffmpeg build revision (`1013`). */
export declare const FFMPEG_REVISION: number;

/** The Playwright CDN base URL for the pinned revision's archives. */
export declare const FFMPEG_CDN_BASE_URL: string;

export interface PinnedFfmpegArchive {
  archive: string;
  url: string;
  sha256: string;
  executable: string;
  bytes: number;
}

/** Pinned per-platform archives, keyed `${platform}-${arch}` (Node naming). */
export declare const PINNED_FFMPEG_ARCHIVES: Readonly<Record<string, PinnedFfmpegArchive>>;

/** The Playwright browsers registry directory (or `null` when unresolvable). */
export declare function resolvePlaywrightRegistryDirectory(options?: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}): string | null;

/** Resolves the pinned archive for a Node platform/arch pair (or `null`). */
export declare function pinnedArchiveFor(target?: {
  platform?: string;
  arch?: string;
}): PinnedFfmpegArchive | null;

/**
 * Installed path `<registryDirectory>/ffmpeg-1013/<executable>` (platform
 * path flavour), or `null` for an unsupported platform/arch pair.
 */
export declare function provisionedFfmpegPath(params: {
  registryDirectory: string;
  platform?: string;
  arch?: string;
}): string | null;

export interface ProvisionResult {
  ok: boolean;
  path: string | null;
  cached: boolean;
  error: string;
}

/** Injected synchronous download port (writes the archive to disk). */
export type FfmpegArchiveDownload = (
  url: string,
  destinationPath: string,
) => { ok?: boolean; error?: string } | void;

export declare function provisionPinnedFfmpeg(params?: {
  registryDirectory: string;
  platform?: string;
  arch?: string;
  download?: FfmpegArchiveDownload;
  exists?: (path: string) => boolean;
  archives?: Readonly<Record<string, PinnedFfmpegArchive>>;
}): ProvisionResult;
