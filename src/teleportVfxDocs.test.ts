/**
 * Docs guard for the sequenced teleport VFX/SFX (parent AH-0MWW50H0B002U6XU,
 * covers the documentation half of the parent's documentation criterion).
 *
 * Like the sibling `*Docs.test.ts` guards this is a deliberate docs grep: the
 * parent's deliverable includes the written record of the effect, so the guard
 * fails if that text is removed or drifts from the shipped code. It does not
 * re-test teleport behaviour — the tunnel, camera, label, slow-motion beat and
 * cue edges are covered by `src/vfx/teleportTunnel.test.ts`,
 * `src/scenes/core/CombatScene.test.ts`,
 * `src/scenes/core/CombatScene.equivalence.test.ts`, `src/scenes/PlayScene.test.ts`
 * and `src/vfx/phaseShiftJuice.test.ts`.
 *
 * The documented pacing/zoom/label values and the cue names are imported from
 * the live modules (the sibling docs guards' pattern), so retuning the effect
 * fails the stale doc instead of leaving the two quietly diverged — which is
 * exactly the drift this guard exists to prevent: the README once still
 * promised a flash-only carve-out after the whole Phase Shift screen
 * treatment had been suppressed (audit finding, AH-0MWW50H0B002U6XU).
 *
 * UK English throughout, per the project convention.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  TELEPORT_TUNNEL_COLLAPSE_PHASE_SECONDS,
  TELEPORT_TUNNEL_GROW_PHASE_SECONDS,
  TELEPORT_TUNNEL_LABEL_TEXT,
  TELEPORT_TUNNEL_TRANSIT_PHASE_SECONDS,
  TELEPORT_TUNNEL_ZOOM,
} from './core/constants';

const README_PATH = path.resolve(process.cwd(), 'README.md');
const GDD_PATH = path.resolve(process.cwd(), 'docs/Game Design Document.md');
const GYM_PARITY_PATH = path.resolve(process.cwd(), 'docs/GYM_PARITY.md');
const AUDIO_MAPPING_PATH = path.resolve(
  process.cwd(),
  'docs/AUDIO_TONEFORGE_CUE_MAPPING.md',
);

const read = (file: string): string =>
  fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';

/** A `~N.N s` duration label, formatted exactly as the docs write it. */
const seconds = (value: number): string => `~${value.toFixed(1)} s`;

/**
 * A tolerant duration matcher: the GDD writes `~1.0 s` while the parity doc
 * writes `~1 s` for the same constant, so only the whole-second form varies.
 */
const pacing = (value: number): RegExp => {
  const dotted = value.toFixed(1).replace('.', '\\.');
  const whole = String(value);
  const body = whole.includes('.') ? dotted : `${dotted}|${whole}`;
  return new RegExp(`[~≈] ?(${body}) s`);
};

/** The single line containing `marker` (docs rows/bullets are one line each). */
const lineContaining = (doc: string, marker: string): string =>
  doc
    .split('\n')
    .find((line) => line.includes(marker)) ?? '';

/** The body of a markdown section, from `heading` to the next heading. */
function sectionOf(doc: string, heading: string): string {
  const start = doc.indexOf(heading);
  if (start === -1) return '';
  const level = /^#+/.exec(heading)?.[0].length ?? 1;
  const rest = doc.slice(start + heading.length);
  const next = rest.search(new RegExp(`\\n#{1,${level}} `));
  return next === -1 ? rest : rest.slice(0, next);
}

const GROW = seconds(TELEPORT_TUNNEL_GROW_PHASE_SECONDS);
const TRANSIT = seconds(TELEPORT_TUNNEL_TRANSIT_PHASE_SECONDS);
const COLLAPSE = seconds(TELEPORT_TUNNEL_COLLAPSE_PHASE_SECONDS);
const ZOOM = `${TELEPORT_TUNNEL_ZOOM}×`;

describe('Sequenced teleport VFX/SFX documentation (AH-0MWW50H0B002U6XU)', () => {
  const readme = read(README_PATH);
  const gdd = read(GDD_PATH);
  const gymParity = read(GYM_PARITY_PATH);
  const audioMapping = read(AUDIO_MAPPING_PATH);

  it('README describes the sequenced warp and the whole-treatment Phase Shift carve-out', () => {
    const phaseShift = lineContaining(readme, '**Automatic Phase Shift (parent');
    expect(phaseShift).not.toBe('');

    // The shared tunnel and both cue edges are named.
    expect(phaseShift).toContain('src/vfx/teleportTunnel.ts');
    expect(phaseShift).toContain('playTeleportGrowSound()');
    expect(phaseShift).toContain('playTeleportCollapseSound()');

    // The slow-motion beat and the restored full speed are both stated.
    expect(phaseShift).toMatch(/¼ speed/);
    expect(phaseShift).toMatch(/exactly 1×/);

    // The carve-out is the *entire* screen treatment, never flash-only. This
    // assertion is the regression pin: the flash-only wording survived the
    // whole-treatment change and was caught by review.
    expect(phaseShift).toMatch(/entire screen-wide treatment/);
    expect(phaseShift).not.toMatch(/suppresses only/i);
  });

  it('GDD §4.4 Teleport row quotes the live pacing, zoom, label and cues', () => {
    const row = lineContaining(gdd, '| teleport | **Teleport**');
    expect(row).not.toBe('');

    expect(row).toContain(GROW);
    expect(row).toContain(TRANSIT);
    expect(row).toContain(COLLAPSE);
    expect(row).toContain(ZOOM);
    expect(row).toContain(TELEPORT_TUNNEL_LABEL_TEXT);
    expect(row).toContain('playTeleportGrowSound');
    expect(row).toContain('playTeleportCollapseSound');
    expect(row).toMatch(/¼ speed/);
    expect(row).toMatch(/entire screen-wide treatment is suppressed/);
    expect(row).toContain('PHASE_SHIFT_ENABLE_*');
  });

  it('GDD §7.2 records the tunnel, camera, label and the suppressed screen treatment', () => {
    const bullet = lineContaining(
      gdd,
      '- **Teleport tunnel (sequenced hyperspace warp)**',
    );
    expect(bullet).not.toBe('');

    expect(bullet).toContain('src/vfx/teleportTunnel.ts');
    expect(bullet).toContain(GROW);
    expect(bullet).toContain(TRANSIT);
    expect(bullet).toContain(COLLAPSE);
    expect(bullet).toContain(ZOOM);
    expect(bullet).toContain(TELEPORT_TUNNEL_LABEL_TEXT);
    expect(bullet).toContain('TELEPORT_TUNNEL_ENABLE_*');
    expect(bullet).toMatch(/entire screen-wide treatment/);
    expect(bullet).not.toMatch(/suppresses only/i);
  });

  it('GDD §7.3 records both teleport cues with their durations', () => {
    const grow = lineContaining(gdd, '| Teleport grow phase (sequenced warp opens)');
    const collapse = lineContaining(
      gdd,
      '| Teleport collapse phase (sequenced warp closes)',
    );

    expect(grow).toContain('playTeleportGrowSound()');
    expect(grow).toContain(`${TELEPORT_TUNNEL_GROW_PHASE_SECONDS.toFixed(1)} s`);
    expect(collapse).toContain('playTeleportCollapseSound()');
    expect(collapse).toContain(
      `${TELEPORT_TUNNEL_COLLAPSE_PHASE_SECONDS.toFixed(1)} s`,
    );
  });

  it('the cue-mapping reference lists both cues with their recipes', () => {
    const grow = lineContaining(audioMapping, '`playTeleportGrowSound`');
    const collapse = lineContaining(audioMapping, '`playTeleportCollapseSound`');

    expect(grow).toContain('aihell-teleport-grow');
    expect(grow).toContain(`${TELEPORT_TUNNEL_GROW_PHASE_SECONDS.toFixed(1)} s`);
    expect(collapse).toContain('aihell-teleport-collapse');
    expect(collapse).toContain(
      `${TELEPORT_TUNNEL_COLLAPSE_PHASE_SECONDS.toFixed(1)} s`,
    );
  });

  it('GYM_PARITY records the shared seam, the scaled boss and the carve-out', () => {
    const section = sectionOf(
      gymParity,
      '## Shared sequenced teleport seam (AH-0MWW50H0B002U6XU)',
    );
    expect(section).not.toBe('');

    // One shared seam, no divergent copies.
    expect(section).toContain('src/vfx/teleportTunnel.ts');
    expect(section).toContain('CombatCoreScene');
    expect(section).toMatch(/No scene defines its own tunnel/);

    // Pacing and the slow-motion consumers, boss included.
    for (const phase of [
      TELEPORT_TUNNEL_GROW_PHASE_SECONDS,
      TELEPORT_TUNNEL_TRANSIT_PHASE_SECONDS,
      TELEPORT_TUNNEL_COLLAPSE_PHASE_SECONDS,
    ]) {
      expect(section).toMatch(pacing(phase));
    }
    expect(section).toContain('_advanceBoss(wdt)');

    // The retained-but-suppressed Phase Shift screen treatment.
    expect(section).toContain('suppressScreenTreatment');
    expect(section).toContain('_teleportSequence !== null');
    expect(section).toContain('PHASE_SHIFT_ENABLE_*');
    expect(section).toMatch(/No divergence is introduced/);
  });
});
