/**
 * Hermetic tests for the capture browser's GPU launch + SwiftShader fallback
 * (AH-0MY7A8715005UJBZ).
 *
 * These cover the pure launch-arg construction, the renderer classification
 * and the fallback decision — no browser or GPU is booted.
 *
 * @vitest-environment node
 */

import { describe, expect, it } from 'vitest';

import {
  buildCaptureLaunchArgs,
  classifyCaptureRenderer,
  inPageRendererProbe,
  launchCaptureBrowserWithFallback,
  probeRenderer,
} from './capture-launch.mjs';

const HARDWARE_RENDERER =
  'ANGLE (AMD, Vulkan 1.4.335 (AMD Radeon Graphics (RADV RENOIR)), radv)';
const SOFTWARE_RENDERER =
  'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)';

function fakeGl({
  unmasked = null,
  masked = 'WebKit WebGL',
  hasExtension = true,
}: { unmasked?: string | null; masked?: string; hasExtension?: boolean }) {
  return {
    getExtension: (name: string) =>
      hasExtension && name === 'WEBGL_debug_renderer_info'
        ? { UNMASKED_RENDERER_WEBGL: 0x9246 }
        : null,
    getParameter: (param: number) => (param === 0x9246 ? unmasked : masked),
  };
}

function fakeDocument(gl: unknown) {
  return {
    createElement: () => ({ getContext: () => gl }),
  } as unknown as Document;
}

describe('buildCaptureLaunchArgs', () => {
  it('defaults to the hardware GPU (ANGLE Vulkan) backend', () => {
    const args = buildCaptureLaunchArgs();
    expect(args).toContain('--use-gl=angle');
    expect(args).toContain('--use-angle=vulkan');
    expect(args).toContain('--ignore-gpu-blocklist');
    // The software switch must not be requested alongside the GPU backend.
    expect(args).not.toContain('--enable-unsafe-swiftshader');
  });

  it('keeps the sandbox and background-throttling switches the capture relies on', () => {
    for (const args of [buildCaptureLaunchArgs(), buildCaptureLaunchArgs({ gpu: false })]) {
      expect(args).toContain('--no-sandbox');
      expect(args).toContain('--disable-background-timer-throttling');
      expect(args).toContain('--disable-backgrounding-occluded-windows');
      expect(args).toContain('--disable-renderer-backgrounding');
    }
  });

  it('builds the documented SwiftShader fallback args when gpu is disabled', () => {
    const args = buildCaptureLaunchArgs({ gpu: false });
    expect(args).toContain('--enable-unsafe-swiftshader');
    expect(args).not.toContain('--use-gl=angle');
    expect(args).not.toContain('--use-angle=vulkan');
  });
});

describe('classifyCaptureRenderer', () => {
  it('classifies a RENOIR/RADV renderer as hardware', () => {
    expect(classifyCaptureRenderer(HARDWARE_RENDERER)).toBe('hardware');
  });

  it('classifies a SwiftShader renderer as software', () => {
    expect(classifyCaptureRenderer(SOFTWARE_RENDERER)).toBe('software');
  });

  it('reports unknown when no renderer string was read', () => {
    expect(classifyCaptureRenderer('')).toBe('unknown');
    expect(classifyCaptureRenderer(null)).toBe('unknown');
    expect(classifyCaptureRenderer(undefined)).toBe('unknown');
  });
});

describe('inPageRendererProbe', () => {
  it('prefers the unmasked WEBGL_debug_renderer_info string', () => {
    const doc = fakeDocument(fakeGl({ unmasked: HARDWARE_RENDERER }));
    expect(inPageRendererProbe(doc)).toBe(HARDWARE_RENDERER);
  });

  it('falls back to the masked gl.RENDERER when the debug extension is missing', () => {
    const doc = fakeDocument(fakeGl({ hasExtension: false, masked: 'WebKit WebGL' }));
    expect(inPageRendererProbe(doc)).toBe('WebKit WebGL');
  });

  it('returns an empty string when the page has no WebGL context', () => {
    expect(inPageRendererProbe(fakeDocument(null))).toBe('');
  });

  it('returns an empty string when creating the context throws', () => {
    const doc = {
      createElement: () => {
        throw new Error('no canvas');
      },
    } as unknown as Document;
    expect(inPageRendererProbe(doc)).toBe('');
  });
});

describe('probeRenderer', () => {
  it('evaluates the in-page probe and returns the renderer string', async () => {
    const page = { evaluate: async () => HARDWARE_RENDERER };
    expect(await probeRenderer(page)).toBe(HARDWARE_RENDERER);
  });

  it('reports an empty string when the page has no evaluate or it throws', async () => {
    expect(await probeRenderer(null)).toBe('');
    expect(await probeRenderer({})).toBe('');
    expect(
      await probeRenderer({
        evaluate: async () => {
          throw new Error('navigated away');
        },
      }),
    ).toBe('');
  });
});

describe('launchCaptureBrowserWithFallback', () => {
  it('keeps the hardware launch when the probed renderer is hardware', async () => {
    const launches: Array<{ headless: boolean; args: string[] }> = [];
    const closed: string[] = [];
    const hardwareBrowser = {
      newPage: async () => ({
        evaluate: async () => HARDWARE_RENDERER,
        close: async () => {},
      }),
      close: async () => {
        closed.push('hardware');
      },
    };
    const fallbacks: string[] = [];

    const result = await launchCaptureBrowserWithFallback({
      launchBrowser: async (options: any) => {
        launches.push(options);
        return hardwareBrowser;
      },
      onFallback: (reason: string) => fallbacks.push(reason),
    });

    expect(launches).toHaveLength(1);
    expect(launches[0].args).toContain('--use-angle=vulkan');
    expect(result.gpu).toBe(true);
    expect(result.backend).toBe('hardware');
    expect(result.renderer).toBe(HARDWARE_RENDERER);
    expect(result.fallbackReason).toBeNull();
    expect(fallbacks).toEqual([]);
    expect(closed).toEqual([]);
  });

  it('falls back to SwiftShader when the GPU launch throws, and reports why', async () => {
    const launches: Array<{ headless: boolean; args: string[] }> = [];
    const softwareBrowser = {
      newPage: async () => ({
        evaluate: async () => SOFTWARE_RENDERER,
        close: async () => {},
      }),
      close: async () => {},
    };
    const fallbacks: string[] = [];

    const result = await launchCaptureBrowserWithFallback({
      launchBrowser: async (options: any) => {
        launches.push(options);
        if (launches.length === 1) throw new Error('GPU process crashed');
        return softwareBrowser;
      },
      onFallback: (reason: string) => fallbacks.push(reason),
    });

    expect(launches).toHaveLength(2);
    expect(launches[0].args).toContain('--use-angle=vulkan');
    expect(launches[1].args).toContain('--enable-unsafe-swiftshader');
    expect(result.browser).toBe(softwareBrowser);
    expect(result.gpu).toBe(false);
    expect(result.backend).toBe('software');
    expect(result.fallbackReason).toContain('GPU process crashed');
    expect(fallbacks).toHaveLength(1);
    expect(fallbacks[0]).toContain('GPU process crashed');
  });

  it('closes the hardware browser and falls back when the renderer is SwiftShader', async () => {
    const launches: Array<{ headless: boolean; args: string[] }> = [];
    const closed: string[] = [];
    const hardwareBrowser = {
      newPage: async () => ({
        evaluate: async () => SOFTWARE_RENDERER,
        close: async () => {},
      }),
      close: async () => {
        closed.push('hardware');
      },
    };
    const softwareBrowser = {
      newPage: async () => ({
        evaluate: async () => SOFTWARE_RENDERER,
        close: async () => {},
      }),
      close: async () => {},
    };
    const fallbacks: string[] = [];

    const result = await launchCaptureBrowserWithFallback({
      launchBrowser: async (options: any) => {
        launches.push(options);
        return launches.length === 1 ? hardwareBrowser : softwareBrowser;
      },
      onFallback: (reason: string) => fallbacks.push(reason),
    });

    expect(launches).toHaveLength(2);
    expect(launches.every((l) => l.args.length > 0)).toBe(true);
    expect(closed).toEqual(['hardware']);
    expect(result.browser).toBe(softwareBrowser);
    expect(result.gpu).toBe(false);
    expect(result.fallbackReason).toContain('SwiftShader');
    expect(fallbacks).toHaveLength(1);
  });

  it('falls back when the GPU launch exposes no WebGL renderer at all', async () => {
    const launches: Array<{ args: string[] }> = [];
    const result = await launchCaptureBrowserWithFallback({
      launchBrowser: async (options: any) => {
        launches.push(options);
        return {
          newPage: async () => ({ evaluate: async () => '', close: async () => {} }),
          close: async () => {},
        };
      },
    });

    expect(launches).toHaveLength(2);
    expect(result.gpu).toBe(false);
    expect(result.backend).toBe('unknown');
    expect(result.fallbackReason).toContain('no WebGL renderer');
  });

  it('closes the probe page on both attempts', async () => {
    let closedPages = 0;
    const page = {
      evaluate: async () => HARDWARE_RENDERER,
      close: async () => {
        closedPages += 1;
      },
    };
    await launchCaptureBrowserWithFallback({
      launchBrowser: async () => ({
        newPage: async () => page,
        close: async () => {},
      }),
    });
    expect(closedPages).toBe(1);
  });

  it('propagates the software launch failure instead of masking both failures', async () => {
    await expect(
      launchCaptureBrowserWithFallback({
        launchBrowser: async () => {
          throw new Error('no browser at all');
        },
      }),
    ).rejects.toThrow('no browser at all');
  });
});
