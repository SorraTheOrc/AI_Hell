/**
 * Docs guard for the end-of-run victory/defeat treatment
 * (parent AH-0MUTV7632000ZWCB, child AH-0MUTYKXEB0027NCP, AC4/AC5).
 *
 * The victory celebration and defeat signal must be documented in the GDD
 * §7.2 (visual style / juice) and §7.3 (SFX catalogue + Player Audio
 * Character), including the shared module, the two composition entry points,
 * the two cues, the tunable/toggle convention and the gym-parity decision.
 *
 * Like the sibling `aoeDocs.test.ts`, this is a deliberate docs grep: it
 * asserts the canonical documentation text (the acceptance criterion), not
 * source behaviour, so the docs cannot silently drift from the implementation.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const GDD_PATH = path.resolve(process.cwd(), 'docs/Game Design Document.md');

describe('End-of-run victory/defeat treatment is documented (AC4/AC5)', () => {
  const gdd = fs.readFileSync(GDD_PATH, 'utf8');

  it('GDD §7.2 names the shared module and its composition entry points', () => {
    expect(gdd).toContain('src/vfx/endOfRunJuice.ts');
    expect(gdd).toContain('spawnVictoryJuice');
    expect(gdd).toContain('spawnDefeatScreenJuice');
    expect(gdd).toContain('resolveEndOfRunJuiceParams');
  });

  it('GDD §7.2 documents the victory and defeat layers and their tunables', () => {
    // Victory celebration layers.
    expect(gdd).toMatch(/confetti/i);
    expect(gdd).toMatch(/ENDOFRUN_VICTORY_PARTICLE_COUNT/);
    expect(gdd).toMatch(/ENDOFRUN_VICTORY_RING_COUNT/);
    // Defeat treatment layers.
    expect(gdd).toMatch(/vignette/i);
    expect(gdd).toMatch(/glitch/i);
    expect(gdd).toMatch(/ENDOFRUN_DEFEAT_RED/);
    expect(gdd).toMatch(/ENDOFRUN_DEFEAT_GRAY/);
    // Per-layer toggles and registry teardown.
    expect(gdd).toMatch(/ENDOFRUN_ENABLE_/);
    expect(gdd).toMatch(/SHUTDOWN/);
  });

  it('GDD §7.2 records the removal of the sustained victory fireworks (AH-0MX5EBPGL0027CMH)', () => {
    // The firework planner/renderer and its tunables are gone from the GDD.
    expect(gdd).not.toContain('spawnVictoryFireworks');
    expect(gdd).not.toContain('planVictoryFireworks');
    expect(gdd).not.toMatch(/ENDOFRUN_ENABLE_VICTORY_FIREWORKS/);
    expect(gdd).not.toMatch(/ENDOFRUN_VICTORY_FIREWORKS_DURATION_MS/);
    expect(gdd).not.toContain('spawnVictoryBurstGlow');
    expect(gdd).not.toContain('spawnVictorySparkShards');
    expect(gdd).not.toContain('spawnVictoryRays');
    expect(gdd).not.toContain('playVictoryFireworkCue');
    // The removal is documented and the Skirmish celebration still lands.
    expect(gdd).toMatch(/firework/i);
    expect(gdd).toMatch(/removed/i);
    expect(gdd).toContain('spawnVictoryJuice');
  });

  it('GDD §7.3 keeps the victory explosion cue for the mini-boss sweep finale', () => {
    expect(gdd).toContain('playVictoryExplosionSound');
    expect(gdd).toMatch(/MINI_BOSS_SWEEP_SFX_FINALE_CUE/);
    expect(gdd).not.toContain('playVictoryCrackSound');
    expect(gdd).not.toContain('playVictoryPopSound');
    expect(gdd).not.toContain('playVictorySparkleSound');
  });

  it('GDD §7.2 records the gym-parity decision (no gym run-end screen)', () => {
    expect(gdd).toMatch(/GameOverScene` is reached only from `PlayScene/);
    expect(gdd).toMatch(/no gym scene has a run-end screen/i);
  });

  it('GDD §7.3 catalogs the victory fanfare and defeat sting cues', () => {
    expect(gdd).toContain('playVictoryFanfareSound');
    expect(gdd).toContain('playDefeatStingSound');
    // Contours from the Player Audio Character table / bullet.
    expect(gdd).toContain('VICTORY_ARPEGGIO_FREQS');
    expect(gdd).toContain('VICTORY_CHORD_FREQS');
    expect(gdd).toContain('DEFEAT_STING_FREQS');
    expect(gdd).toContain('DEFEAT_STING_TAIL_FILTER_HZ');
    // The ≤ 0.2 player-cue ceiling and the no-op guarantee.
    expect(gdd).toMatch(/≤ 0\.2/);
    expect(gdd).toMatch(/safe no-op without an `AudioContext`/);
  });

  it('GDD §7.3 states the defeat sting is distinct from the player-destruction cue', () => {
    expect(gdd).toMatch(/distinct from `playPlayerDestructionSound\(\)`/);
    expect(gdd).toMatch(/low-pass/);
    expect(gdd).toMatch(/rumble wash/);
  });
});
