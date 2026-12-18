/**
 * Depth Charge feel package — audio/docs guard (F4, parent AH-0MXEIDMD40018VSV).
 *
 * Depth Charge is the second new area weapon: an `onRandom` pair of small
 * low-damage detonations sampled within range, with a low-register bass-drum
 * sound. This guard pins the baked cue entries, their reserved seeds, the
 * cue-to-docs mapping and that the two cues are distinct assets from Quake's
 * pair (no aliasing).
 *
 * Behavioural coverage lives in `effects.test.ts` (dispatch/assets),
 * `src/scenes/core/AoeWeapons.test.ts` (shared onRandom seam pair + radius +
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

const FIRE_CUE = 'playDepthChargeFireSound';
const IMPACT_CUE = 'playDepthChargeImpactSound';
const FIRE_RECIPE = 'aihell-depth-charge-fire';
const IMPACT_RECIPE = 'aihell-depth-charge-impact';

describe('Depth Charge feel package — audio catalogue', () => {
  it('bakes both cues with their reserved seeds', () => {
    const fire = CUE_MANIFEST.find((entry) => entry.cue === FIRE_CUE);
    const impact = CUE_MANIFEST.find((entry) => entry.cue === IMPACT_CUE);
    expect(fire?.recipe).toBe(FIRE_RECIPE);
    expect(fire?.delivery).toBe('baked');
    expect(fire?.seeds).toEqual([32299]);
    expect(impact?.recipe).toBe(IMPACT_RECIPE);
    expect(impact?.delivery).toBe('baked');
    expect(impact?.seeds).toEqual([32300]);
  });

  it('exports both cues and registers the impact cue in the player registry (AC3)', () => {
    expect(typeof effects.playDepthChargeFireSound).toBe('function');
    expect(typeof effects.playDepthChargeImpactSound).toBe('function');
    expect(effects.isPlayerWeaponImpactCue(IMPACT_CUE)).toBe(true);
  });

  it('is a different asset from Quake and Nova — no shared fire/impact aliasing', () => {
    const fire = CUE_MANIFEST.find((entry) => entry.cue === FIRE_CUE)!;
    const impact = CUE_MANIFEST.find((entry) => entry.cue === IMPACT_CUE)!;
    for (const sibling of ['playQuakeFireSound', 'playNovaFireSound']) {
      const other = CUE_MANIFEST.find((entry) => entry.cue === sibling)!;
      expect(fire.recipe).not.toBe(other.recipe);
      expect(fire.seeds).not.toEqual(other.seeds);
    }
    for (const sibling of ['playQuakeImpactSound', 'playNovaImpactSound']) {
      const other = CUE_MANIFEST.find((entry) => entry.cue === sibling)!;
      expect(impact.recipe).not.toBe(other.recipe);
      expect(impact.seeds).not.toEqual(other.seeds);
    }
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

describe('Depth Charge feel package — documentation', () => {
  it('records both cues in both AUDIO_TONEFORGE_CUE_MAPPING tables', () => {
    const doc = read('docs/AUDIO_TONEFORGE_CUE_MAPPING.md');
    expect(doc).toContain(`| \`${FIRE_CUE}\``);
    expect(doc).toContain(`| \`${IMPACT_CUE}\``);
    expect(doc).toMatch(
      new RegExp(`\\| \`${FIRE_RECIPE}\` \\| \`${FIRE_CUE}\`[^\\n]*\\| 32299 \\|`),
    );
    expect(doc).toMatch(
      new RegExp(`\\| \`${IMPACT_RECIPE}\` \\| \`${IMPACT_CUE}\`[^\\n]*\\| 32300 \\|`),
    );
  });

  it('reserves both seeds in the ToneForge README table', () => {
    const readme = read('audio/toneforge/README.md');
    expect(readme).toMatch(
      new RegExp(`\\| \`${FIRE_RECIPE}\\.yaml\` \\| \`${FIRE_CUE}\`[^\\n]*\\| 32299 \\|`),
    );
    expect(readme).toMatch(
      new RegExp(
        `\\| \`${IMPACT_RECIPE}\\.yaml\` \\| \`${IMPACT_CUE}\`[^\\n]*\\| 32300 \\|`,
      ),
    );
  });

  it('records the Depth Charge rows in the GDD and README', () => {
    const gdd = read('docs/Game Design Document.md');
    expect(gdd).toContain('**Depth Charge**');
    expect(gdd).toContain('| Depth Charge fire |');
    expect(gdd).toContain('| Depth Charge impact |');
    const readme = read('README.md');
    expect(readme).toContain('`depth_charge`');
    expect(readme).toContain('playDepthChargeImpactSound');
  });
});
