/**
 * Type declarations for the capture-launch module
 * (`scripts/capture-launch.mjs`, AH-0MY7A8715005UJBZ).
 *
 * The module stays plain ESM so the capture tool runs with `node` without a
 * TypeScript loader; these declarations give its documented surface types for
 * the unit tests (`scripts/capture-launch.test.ts`).
 */

export type CaptureRendererBackend = 'hardware' | 'software' | 'unknown';

export function buildCaptureLaunchArgs(options?: { gpu?: boolean }): string[];

export function classifyCaptureRenderer(
  renderer: string | null | undefined,
): CaptureRendererBackend;

export function inPageRendererProbe(doc?: Document): string;

export function probeRenderer(
  page: { evaluate?: (fn: Function) => Promise<unknown> } | null,
): Promise<string>;

export interface CaptureLaunchResult {
  browser: any;
  gpu: boolean;
  renderer: string;
  backend: CaptureRendererBackend;
  fallbackReason: string | null;
}

export function launchCaptureBrowserWithFallback(params: {
  launchBrowser: (options: { headless: boolean; args: string[] }) => Promise<any>;
  headless?: boolean;
  openProbePage?: (browser: any) => Promise<any>;
  probe?: (page: any) => Promise<string>;
  onFallback?: (reason: string) => void;
}): Promise<CaptureLaunchResult>;
