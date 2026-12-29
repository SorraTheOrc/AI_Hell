export interface OrphanDirSummary {
  name: string;
  bytes: number;
}

export interface CacheHygieneReport {
  cacheDir: string;
  exists: boolean;
  readOnly: true;
  tempCount: number;
  tempBytes: number;
  orphanDirs: OrphanDirSummary[];
  preserved: string[];
  other: string[];
}

export function reportCacheHygiene(options?: {
  cacheDir?: string;
}): CacheHygieneReport;

export function parseArgs(argv: string[]): {
  cacheDir: string;
  json: boolean;
  help: boolean;
};

export function main(
  argv?: string[],
  options?: { logger?: Console },
): number;
