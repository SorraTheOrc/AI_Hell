/**
 * Docs guard for the existing-weapon variety pass (AH-0MXCCKK16008EMUC,
 * parent AH-0MXBYUK0W004CJVD AC3/AC5).
 *
 * The pass changes three shipped enemy behaviours and the beat-grid rule for
 * every enemy cadence; the docs of record (`docs/BALANCING.md` and the enemy
 * guide) must keep naming each behaviour and the catalogue-wide guard.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string): string =>
  readFileSync(resolve(process.cwd(), file), 'utf8');

describe('existing-weapon variety pass documentation (AH-0MXCCKK16008EMUC)', () => {
  const balancing = read('docs/BALANCING.md');
  const guide = read('docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md');

  it('docs/BALANCING.md records the variety pass tuning, beat-grid rule and measured evidence', () => {
    expect(balancing).toContain('Existing-weapon variety pass — tuning and evidence (AH-0MXCCKK16008EMUC');
    expect(balancing).toContain('`scout`');
    expect(balancing).toContain('`tank`');
    expect(balancing).toContain('`swarm`');
    expect(balancing).toContain('COORDINATED_STAGGER_MS');
    expect(balancing).toContain('RADIAL_RING_ROTATION_STEP_RAD');
    expect(balancing).toContain('187.5 ms');
    expect(balancing).toContain('src/data/enemyCadenceLattice.test.ts');
    // Measured before/after evidence table.
    expect(balancing).toContain('Full campaign before');
    expect(balancing).toContain('440.40');
  });

  it('the enemy guide documents each changed archetype and the beat-grid guard', () => {
    expect(guide).toContain('Existing-weapon variety pass (AH-0MXCCKK16008EMUC)');
    expect(guide).toContain('accelerating');
    expect(guide).toContain('rotating/spiral');
    expect(guide).toContain('staggered');
    expect(guide).toContain('accelerate');
    expect(guide).toContain('src/data/enemyCadenceLattice.test.ts');
    // The bullet movement table carries the new shared pattern.
    expect(guide).toContain('| `accelerate` |');
  });
});
