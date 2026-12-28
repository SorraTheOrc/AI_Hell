/**
 * Capture-browser launch arguments + hardware-GPU → SwiftShader fallback
 * (AH-0MY7A8715005UJBZ).
 *
 * The gameplay capture used to pin headless Chromium to the **software**
 * (SwiftShader) WebGL backend (`--enable-unsafe-swiftshader`), which on an
 * idle host still stalls at 4–10 effective fps and cannot clear the 15 fps
 * non-trivial floor (`MIN_EFFECTIVE_FPS`). The capture now asks for the
 * **hardware GPU** through ANGLE's Vulkan backend, the same switch pair the
 * frame-time harness uses (`scripts/perf-launch.mjs`), and keeps SwiftShader
 * as the documented fallback:
 *
 * - the hardware launch fails outright (browser/driver refuses the switches), or
 * - the browser launches but the page's WebGL context is a software rasteriser
 *   (`WEBGL_debug_renderer_info.UNMASKED_RENDERER_WEBGL` names SwiftShader, or
 *   no WebGL renderer can be read at all).
 *
 * Both switch sets live in `scripts/perf-launch.mjs` so the capture and the
 * performance harness can never drift apart about what "hardware GPU" means.
 */

import { buildBrowserLaunchArgs } from './perf-launch.mjs';
import { classifyWebglBackend } from './perf-report.mjs';

/**
 * Playwright `chromium.launch()` arguments for the capture browser.
 *
 * `gpu: true` (the default) requests the hardware GPU through ANGLE Vulkan;
 * `gpu: false` is the documented SwiftShader fallback. Both keep
 * `--no-sandbox` and the background-throttling switches the capture relies on.
 *
 * @param {{ gpu?: boolean }} [options]
 * @returns {string[]}
 */
export function buildCaptureLaunchArgs({ gpu = true } = {}) {
  return buildBrowserLaunchArgs({ gpu });
}

/**
 * Classifies a probed renderer string as `hardware`, `software` or `unknown`
 * (the shared software-rasteriser patterns from `scripts/perf-report.mjs`).
 *
 * @param {string|null|undefined} renderer
 * @returns {'hardware' | 'software' | 'unknown'}
 */
export function classifyCaptureRenderer(renderer) {
  return classifyWebglBackend({ renderer });
}

/**
 * Self-contained in-page probe for the WebGL renderer string.
 *
 * Playwright serialises this function into the page, so it must not reference
 * any module binding — the optional `doc` parameter exists only so the unit
 * tests can drive it with a fake document. Prefers the unmasked
 * `WEBGL_debug_renderer_info` string (`ANGLE (AMD, Vulkan … (RADV RENOIR))`
 * rather than the masked `WebKit WebGL`), and falls back to the masked
 * `gl.RENDERER` when the debug extension is unavailable.
 *
 * @param {Document} [doc]
 * @returns {string} the renderer string, or `''` when there is no WebGL context
 */
export function inPageRendererProbe(doc = globalThis.document) {
  let gl = null;
  try {
    const canvas = doc.createElement('canvas');
    gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
  } catch {
    gl = null;
  }
  if (!gl) return '';
  try {
    const ext =
      typeof gl.getExtension === 'function'
        ? gl.getExtension('WEBGL_debug_renderer_info')
        : null;
    if (ext) {
      const unmasked = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
      if (typeof unmasked === 'string' && unmasked !== '') return unmasked;
    }
  } catch {
    // Fall through to the masked renderer string.
  }
  try {
    const masked = gl.getParameter(gl.RENDERER);
    return typeof masked === 'string' ? masked : '';
  } catch {
    return '';
  }
}

/**
 * Runs {@link inPageRendererProbe} on a Playwright page, never throwing: a
 * probe that cannot run (no `evaluate`, page error) reports `''`.
 *
 * @param {{ evaluate?: (fn: Function) => Promise<unknown> } | null} page
 * @returns {Promise<string>}
 */
export async function probeRenderer(page) {
  if (!page || typeof page.evaluate !== 'function') return '';
  try {
    const renderer = await page.evaluate(inPageRendererProbe);
    return typeof renderer === 'string' ? renderer : '';
  } catch {
    return '';
  }
}

/**
 * Launches the capture browser on the hardware GPU (ANGLE Vulkan) and falls
 * back to the software (SwiftShader) backend when the GPU backend cannot be
 * obtained.
 *
 * A probe page is opened on the launched browser to read the renderer it
 * really got: asking Chromium for Vulkan does not by itself guarantee a GPU,
 * because it silently renders with SwiftShader on a host without one. The
 * probe page is closed again either way.
 *
 * @param {object} params
 * @param {(options: { headless: boolean, args: string[] }) => Promise<any>} params.launchBrowser
 * @param {boolean} [params.headless]
 * @param {(browser: any) => Promise<any>} [params.openProbePage]
 * @param {(page: any) => Promise<string>} [params.probe]
 * @param {(reason: string) => void} [params.onFallback]
 * @returns {Promise<{ browser: any, gpu: boolean, renderer: string, backend: 'hardware' | 'software' | 'unknown', fallbackReason: string | null }>}
 */
export async function launchCaptureBrowserWithFallback({
  launchBrowser,
  headless = true,
  openProbePage = (browser) => browser.newPage(),
  probe = probeRenderer,
  onFallback = () => {},
} = {}) {
  const launch = (gpu) =>
    launchBrowser({ headless, args: buildCaptureLaunchArgs({ gpu }) });

  const probeRendererOf = async (browser) => {
    let page = null;
    try {
      page = await openProbePage(browser);
      return await probe(page);
    } catch {
      return '';
    } finally {
      if (page && typeof page.close === 'function') {
        await Promise.resolve(page.close()).catch(() => {});
      }
    }
  };

  let fallbackReason = null;
  try {
    const browser = await launch(true);
    const renderer = await probeRendererOf(browser);
    if (classifyCaptureRenderer(renderer) === 'hardware') {
      return { browser, gpu: true, renderer, backend: 'hardware', fallbackReason: null };
    }
    fallbackReason =
      renderer === ''
        ? 'the GPU launch exposed no WebGL renderer'
        : `the browser fell back to a software WebGL renderer (${renderer})`;
    if (typeof browser?.close === 'function') {
      await Promise.resolve(browser.close()).catch(() => {});
    }
  } catch (error) {
    fallbackReason = `the GPU launch failed (${String(error?.message ?? error)})`;
  }

  if (typeof onFallback === 'function') onFallback(fallbackReason);

  const browser = await launch(false);
  const renderer = await probeRendererOf(browser);
  return {
    browser,
    gpu: false,
    renderer,
    backend: classifyCaptureRenderer(renderer),
    fallbackReason,
  };
}
