/**
 * Gated acceptance of the dip-to-black composition by a real `vidc`
 * (AH-0MX8091QB005Q5YC).
 *
 * The unit suite (`dip-to-black-fixture.test.ts`) pins the document shape and
 * the frame arithmetic. This file proves the thing a pure test cannot: that the
 * installed `vidc` **accepts** the composed document (`vidc compile` and
 * `vidc analyze` both exit 0) and resolves it to exactly the expected
 * two-transition graph, with the black filler trimmed to its 28-frame hold.
 *
 * Both legs are read-only and probe no media for `compile`; the placeholder
 * files keep `analyze`'s reference scan quiet. No render is performed — a full
 * render is part of `Implement dip-to-black transitions`, not this tracer
 * bullet. Gated the same way as `render-promo.e2e.test.ts`: skipped when no
 * `vidc` is installed (the documented zero-vidc environment). Run on demand:
 *
 * ```bash
 * npx vitest run --project e2e scripts/dip-to-black.e2e.test.ts
 * python3 ~/.pi/agent/skills/test/scripts/run_tests.py --type e2e
 * ```
 *
 * @vitest-environment node
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  DIP_TO_BLACK_FILLER_FRAMES,
  DIP_TO_BLACK_HOLD_SECONDS,
  DIP_TO_BLACK_RATE,
  buildDipToBlackDocument,
  dipToBlackMediaBasenames,
} from './dip-to-black-fixture.mjs';

/** The `vidc` executable, if the host has one: `VIDC_BIN` first, then `PATH`. */
const VIDC = (() => {
  const candidates = [process.env.VIDC_BIN, 'vidc'].filter(
    (candidate): candidate is string => typeof candidate === 'string' && candidate.length > 0,
  );
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['compile', '--help'], { encoding: 'utf8' });
    if (probe.error === undefined && probe.status === 0) {
      return candidate;
    }
  }
  return null;
})();

/** One clip entry in a `vidc compile --json` plan document. */
interface PlanClipEntry {
  path: string;
  timelineIndex: number;
  inSeconds?: number;
  outSeconds?: number;
  inFrames?: number;
  outFrames?: number;
}

/** One transition entry in a `vidc compile --json` plan document. */
interface PlanTransitionEntry {
  timelineIndex: number;
  afterClipIndex: number;
  type: string;
  durationSeconds: number;
}

/** The subset of a `vidc compile --json` plan this test reads. */
interface PlanDocument {
  project: string;
  clips: PlanClipEntry[];
  transitions: PlanTransitionEntry[];
  settings: { fps: number };
  diagnostics: unknown[];
}

/** The subset of a `vidc analyze --json` report this test reads. */
interface AnalysisDocument {
  clips: number | null;
  transitions: number | null;
  findings: Array<{ code: string; severity: string }>;
}

/** Run `vidc <args>` and return `{ status, stdout, stderr }`. */
function runVidc(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(VIDC!, args, { encoding: 'utf8' });
  return {
    status: result.status,
    stdout: typeof result.stdout === 'string' ? result.stdout : '',
    stderr: typeof result.stderr === 'string' ? result.stderr : '',
  };
}

describe.skipIf(!VIDC)(
  'e2e — a real vidc accepts the dip-to-black composition (AH-0MX8091QB005Q5YC)',
  () => {
    let dir: string;
    let documentPath: string;

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'dip-to-black-e2e-'));
      documentPath = join(dir, 'dip-to-black.otio');
      writeFileSync(documentPath, `${JSON.stringify(buildDipToBlackDocument(), null, 2)}\n`);
      // Placeholder media beside the document so the reference scan finds every
      // target_url; compile probes nothing and analyze degrades a failed probe
      // to an unmeasured duration, so empty files keep both legs hermetic.
      for (const name of dipToBlackMediaBasenames()) {
        writeFileSync(join(dir, name), '');
      }
    });

    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('compiles to exactly the expected two-transition graph', () => {
      const { status, stdout, stderr } = runVidc(['compile', '--json', documentPath]);
      expect(status, stderr).toBe(0);

      const plan = JSON.parse(stdout) as PlanDocument;
      expect(plan.project).toBe('Dip to black fixture');
      expect(plan.diagnostics).toEqual([]);

      // Three clips in document order: before, black filler, after.
      expect(plan.clips.map((clip) => clip.path)).toEqual([
        'before.webm',
        'black.webm',
        'after.webm',
      ]);
      // The filler is trimmed to exactly 28 frames, so the renderer plays
      // 0.933 s of black no matter how long the black source is.
      const black = plan.clips[1]!;
      expect(black.inFrames).toBe(0);
      expect(black.outFrames).toBe(DIP_TO_BLACK_FILLER_FRAMES);
      expect(black.outSeconds).toBeCloseTo(DIP_TO_BLACK_FILLER_FRAMES / DIP_TO_BLACK_RATE, 6);

      // Two fades, one after each of the first two clips, 0.333 s each.
      expect(plan.transitions.map((t) => t.afterClipIndex)).toEqual([0, 1]);
      for (const transition of plan.transitions) {
        expect(transition.type).toBe('fade');
        expect(transition.durationSeconds).toBeCloseTo(0.333, 3);
      }
      expect(plan.settings.fps).toBe(DIP_TO_BLACK_RATE);
    });

    it('leaves a ~250 ms pure-black hold between the two overlaps', () => {
      const { status, stdout, stderr } = runVidc(['compile', '--json', documentPath]);
      expect(status, stderr).toBe(0);
      const plan = JSON.parse(stdout) as PlanDocument;

      const black = plan.clips[1]!;
      expect(black.outFrames).toBeDefined();
      const fillerSeconds = (black.outFrames! - (black.inFrames ?? 0)) / plan.settings.fps;
      // Each transition overlaps the filler from one edge; what is left on
      // screen untouched is the hold.
      const overlap = plan.transitions.reduce((sum, t) => sum + t.durationSeconds, 0);
      const hold = fillerSeconds - overlap;
      expect(hold).toBeCloseTo(DIP_TO_BLACK_HOLD_SECONDS, 2);
      // Within one frame of the intended 250 ms.
      expect(Math.abs(hold - 0.25)).toBeLessThanOrEqual(1 / plan.settings.fps + 1e-9);
    });

    it('analyzes without error and counts the three clips and two transitions', () => {
      const { status, stdout, stderr } = runVidc(['analyze', '--json', documentPath]);
      expect(status, stderr).toBe(0);
      const report = JSON.parse(stdout) as AnalysisDocument;
      expect(report.clips).toBe(3);
      expect(report.transitions).toBe(2);
    });
  },
);
