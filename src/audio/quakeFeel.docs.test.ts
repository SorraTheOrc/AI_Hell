/**
 * Quake feel package — audio/docs guard (F3, parent AH-0MXEIDMD40018VSV).
 *
 * Quake is the new area weapon: an `onFire` expanding ground-wave ring with a
 * larger radius than Nova for the same low 1-hit damage and a low-register
 * bass-drum sound. This guard pins the baked cue entries, their reserved seeds,
 * the cue-to-docs mapping and that the two cues are distinct assets from Nova's
 * pair (no aliasing).
 *
 * Behavioural coverage lives in `effects.test.ts` (dispatch/assets),
 * `src/scenes/core/AoeWeapons.test.ts` (shared onFire seam ring + radius +
 * impact cue), `src/utils/weapons.test.ts` (metadata) and
 * `src/utils/weaponLevels.test.ts` (authored ladder).
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { CUE_MANIFEST } from './cueManifest';
import * as effects from './effects';

const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');

const FIRE_CUE = 'playQuakeFireSound';
const IMPACT_CUE = 'playQuakeImpactSound';
const FIRE_RECIPE = 'aihell-quake-fire';
const IMPACT_RECIPE = 'aihell-quake-impact';

describe('Quake feel package — audio catalogue', () => {
  it('bakes both cues with their reserved seeds', () => {
    const fire = CUE_MANIFEST.find((entry) => entry.cue === FIRE_CUE);
    const impact = CUE_MANIFEST.find((entry) => entry.cue === IMPACT_CUE);
    expect(fire?.recipe).toBe(FIRE_RECIPE);
    expect(fire?.delivery).toBe('baked');
    expect(fire?.seeds).toEqual([32297]);
    expect(impact?.recipe).toBe(IMPACT_RECIPE);
    expect(impact?.delivery).toBe('baked');
    expect(impact?.seeds).toEqual([32298]);
  });

  it('exports both cues and registers the impact cue in the player registry (AC3)', () => {
    expect(typeof effects.playQuakeFireSound).toBe('function');
    expect(typeof effects.playQuakeImpactSound).toBe('function');
    expect(effects.isPlayerWeaponImpactCue(IMPACT_CUE)).toBe(true);
  });

  it('is a different asset from Nova — no shared fire/impact aliasing', () => {
    const fire = CUE_MANIFEST.find((entry) => entry.cue === FIRE_CUE)!;
    const impact = CUE_MANIFEST.find((entry) => entry.cue === IMPACT_CUE)!;
    const novaFire = CUE_MANIFEST.find(
      (entry) => entry.cue === 'playNovaFireSound',
    )!;
    const novaImpact = CUE_MANIFEST.find(
      (entry) => entry.cue === 'playNovaImpactSound',
    )!;
    expect(fire.recipe).not.toBe(novaFire.recipe);
    expect(impact.recipe).not.toBe(novaImpact.recipe);
    expect(fire.seeds).not.toEqual(novaFire.seeds);
    expect(impact.seeds).not.toEqual(novaImpact.seeds);
  });

  it('is low-register: both recipes use a bass-drum fundamental below Nova’s fire', () => {
    const fire = read(`audio/toneforge/recipes/${FIRE_RECIPE}.yaml`);
    const impact = read(`audio/toneforge/recipes/${IMPACT_RECIPE}.yaml`);
    const firstFrequency = (recipe: string): number => {
      const match = /kind: oscillator[\s\S]*?frequency: ([\d.]+)/.exec(recipe);
      if (!match) throw new Error('recipe has no oscillator');
      return Number(match[1]);
    };
    const novaFire = read('audio/toneforge/recipes/aihell-nova-fire.yaml');
    expect(firstFrequency(fire)).toBeLessThan(firstFrequency(novaFire));
    expect(firstFrequency(impact)).toBeLessThan(200);
    expect(fire).toContain('bass-drum');
    expect(impact).toContain('low');
  });
});

describe('Quake feel package — documentation', () => {
  it('records both cues in both AUDIO_TONEFORGE_CUE_MAPPING tables', () => {
    const doc = read('docs/AUDIO_TONEFORGE_CUE_MAPPING.md');
    expect(doc).toContain(`| \`${FIRE_CUE}\``);
    expect(doc).toContain(`| \`${IMPACT_CUE}\``);
    expect(doc).toMatch(
      new RegExp(`\\| \`${FIRE_RECIPE}\` \\| \`${FIRE_CUE}\`[^\\n]*\\| 32297 \\|`),
    );
    expect(doc).toMatch(
      new RegExp(`\\| \`${IMPACT_RECIPE}\` \\| \`${IMPACT_CUE}\`[^\\n]*\\| 32298 \\|`),
    );
  });

  it('reserves both seeds in the ToneForge README table', () => {
    const readme = read('audio/toneforge/README.md');
    expect(readme).toMatch(
      new RegExp(`\\| \`${FIRE_RECIPE}\\.yaml\` \\| \`${FIRE_CUE}\`[^\\n]*\\| 32297 \\|`),
    );
    expect(readme).toMatch(
      new RegExp(
        `\\| \`${IMPACT_RECIPE}\\.yaml\` \\| \`${IMPACT_CUE}\`[^\\n]*\\| 32298 \\|`,
      ),
    );
  });

  it('records the Quake rows in the GDD and README', () => {
    const gdd = read('docs/Game Design Document.md');
    expect(gdd).toContain('**Quake**');
    expect(gdd).toContain('| Quake fire |');
    expect(gdd).toContain('| Quake impact |');
    const readme = read('README.md');
    expect(readme).toContain('`quake`');
    expect(readme).toContain('playQuakeImpactSound');
  });
});
