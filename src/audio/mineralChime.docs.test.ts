/**
 * Docs guard for the player mineral pickup chime (AH-0MWNMRER0009385Y,
 * AH-0MWW37JET002PLJE).
 *
 * The chime is only documented correctly if the prose an author edits names the
 * shipped cue, recipe, seed, playback mapping, flag and tuning constants. This
 * is a deliberate docs grep (the `src/audio/*.docs.test.ts` precedent) so a
 * later doc edit cannot silently drop the entry, quote a retuned constant or
 * fall back to describing only the old streak behaviour:
 *
 * - both `docs/AUDIO_TONEFORGE_CUE_MAPPING.md` tables carry the cue/recipe row
 *   with the reserved seed, the fill-based mapping and the flag, and the cue is
 *   filed as a **player** pickup cue (never an enemy cue);
 * - the baked recipe is tagged player/mineral/pickup with no enemy tag and its
 *   seed is the next free game seed, and its header documents the new playback
 *   mapping;
 * - GDD §7.3 and the mineral Collection material (§4.4.1) describe the
 *   **fill-based** pitch (`mineralChimeStepForFill`, `hullFillMineralChime`,
 *   fixed endpoints, post-credit state) plus the flag-OFF streak fallback, and
 *   §4.5 records the audible pickup feedback;
 * - the README names the cue, the fill-based mapping, the flag and the single
 *   shared dispatch;
 * - the values quoted in prose are the ones exported by
 *   `src/audio/mineralChime.ts` (not a stale copy).
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { CUE_MANIFEST } from './cueManifest';
import {
  MINERAL_CHIME_RESET_GAP_MS,
  MINERAL_CHIME_SEMITONES,
  mineralChimeStepForFill,
} from './mineralChime';

const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');

const CUE = 'playMineralCollectChimeSound';
const RECIPE = 'aihell-mineral-chime';

/** The reserved seed for the cue (next free game seed after 32291). */
const SEED = 32292;

/** The shipped fill → step mapping function, quoted verbatim in the prose. */
const FILL_MAPPING = mineralChimeStepForFill.name;

/** The persisted flag that gates the fill-based mapping (ON by default). */
const FLAG = 'hullFillMineralChime';

/** The cue-mapping table row, or `undefined` when no row exists. */
function cueMappingRow(doc: string): string | undefined {
  return doc
    .split('\n')
    .find((line) => line.startsWith(`| \`${CUE}\``));
}

describe('mineral pickup chime documentation (AH-0MWNMRER0009385Y)', () => {
  it('is one dedicated baked cue with the reserved seed, not the UFO tinkle', () => {
    const entry = CUE_MANIFEST.find((candidate) => candidate.cue === CUE);
    const tinkle = CUE_MANIFEST.find(
      (candidate) => candidate.cue === 'playMineralTinkleSound',
    );

    expect(entry?.recipe).toBe(RECIPE);
    expect(entry?.delivery).toBe('baked');
    expect(entry?.seeds).toEqual([SEED]);
    // Sharing the spill cue would make a pickup indistinguishable from a spill.
    expect(entry?.recipe).not.toBe(tinkle?.recipe);
    expect(entry?.seeds).not.toEqual(tinkle?.seeds);
  });

  it('is filed as a player pickup cue in the recipe, never an enemy cue', () => {
    const recipe = read(`audio/toneforge/recipes/${RECIPE}.yaml`);
    const tags = recipe.match(/tags:\n((?:\s+- .+\n)+)/)?.[1] ?? '';
    expect(tags).toMatch(/- player/);
    expect(tags).toMatch(/- mineral/);
    expect(tags).toMatch(/- pickup/);
    expect(tags).not.toMatch(/- enemy/);
    // The enemy-balance catalogue analyses enemy cues only: a player cue must
    // never be filed there.
    expect(read('docs/AUDIO_ENEMY_BALANCE.md')).not.toContain(RECIPE);
  });

  it('records the cue in both AUDIO_TONEFORGE_CUE_MAPPING tables', () => {
    const doc = read('docs/AUDIO_TONEFORGE_CUE_MAPPING.md');

    // Cue → recipe mapping table row (cue, character, trigger, seam, disp.,
    // recipe).
    const row = cueMappingRow(doc);
    expect(row, `no \`${CUE}\` row in the cue-to-recipe table`).toBeDefined();
    expect(row).toMatch(/mineral pickup/i);
    expect(row).toMatch(/player/i);
    expect(row).toContain(`\`${RECIPE}\``);
    expect(row).toMatch(/\| new \|/);
    expect(row).toMatch(/≤ 0\.2/);
    // The playback mapping is documented as fill-based, names the shipped
    // mapping function and the flag, not only the old streak ladder.
    expect(row).toMatch(/fill-based/i);
    expect(row).toContain(FILL_MAPPING);
    expect(row).toContain(FLAG);

    // New-recipes table row (recipe, cue, character, seed).
    expect(doc).toMatch(
      new RegExp(
        `\\| \`${RECIPE}\` \\| \`${CUE}\`[^\\n]*\\| ${SEED} \\|`,
      ),
    );
    // The seed block prose must not claim a maximum below the newest seed
    // (bumped to 32304 by the enemy weapon-variety destruction/hit cues,
    // AH-0MXCCKKOS005GRWU, after the hex-matchup impact pair).
    expect(doc).toMatch(/live game seeds now run to \*\*32304\*\*/);
  });

  it('maps the recipe row to the fill-based rule with the unchanged seed', () => {
    const doc = read('docs/AUDIO_TONEFORGE_CUE_MAPPING.md');
    const row = doc
      .split('\n')
      .find((line) => line.startsWith(`| \`${RECIPE}\` |`));

    expect(row, `no \`${RECIPE}\` row in the new-recipes table`).toBeDefined();
    expect(row).toContain(`\`${CUE}\``);
    // The asset was not re-baked: the reserved seed is unchanged.
    expect(row).toContain(String(SEED));
    expect(row).toMatch(/fill-based/i);
    expect(row).toContain(FILL_MAPPING);
    expect(row).toContain(FLAG);
    expect(row).toMatch(/≤ 0\.2/);
  });

  it('recipe header documents the fill-based playback mapping', () => {
    const recipe = read(`audio/toneforge/recipes/${RECIPE}.yaml`);

    expect(recipe).toMatch(/fill-based/i);
    expect(recipe).toContain(FILL_MAPPING);
    expect(recipe).toContain(FLAG);
    // Playback mapping only: the asset and its seed stay untouched.
    expect(recipe).toContain('32292');
    expect(recipe).toMatch(/unchanged|untouched|not re-baked/i);
  });

  it('GDD §7.3 lists the quiet chime with its ladder and reset gap', () => {
    const gdd = read('docs/Game Design Document.md');
    const catalog = gdd.slice(
      gdd.indexOf('#### SFX Event Catalog'),
      gdd.indexOf('#### SFX mix trim'),
    );
    const row = catalog
      .split('\n')
      .find((line) => /^\|.*Mineral pickup/.test(line));
    expect(row, 'no mineral pickup row in the §7.3 catalogue').toBeDefined();
    expect(row).toContain(`playMineralCollectChimeSound()`);
    expect(row).toContain(`\`${RECIPE}\``);
    expect(row).toMatch(/≤ 0\.2/);
    expect(row).toMatch(/A-minor/i);
    expect(row).toMatch(/one octave|octave cap/i);
    // Fill-based pitch: the shipped default, its mapping function and flag.
    expect(row).toMatch(/fill-based/i);
    expect(row).toContain(FILL_MAPPING);
    expect(row).toContain(FLAG);
    expect(row).toMatch(/first mineral/i);
    expect(row).toMatch(/full hold/i);
    expect(row).toMatch(/post-credit/i);
    // The streak ladder / 1.5 s reset is the flag-OFF fallback only.
    expect(row).toMatch(/flag[^|]*OFF/i);
    expect(row).toContain('MINERAL_CHIME_RESET_GAP_MS');
    expect(row).toMatch(/1\.5 s/);
    expect(row).toMatch(/game time/i);
  });

  it('GDD collection material records the audible pickup feedback', () => {
    const gdd = read('docs/Game Design Document.md');
    const section = gdd.slice(
      gdd.indexOf('#### 4.4.1 Minerals'),
      gdd.indexOf('#### 4.4.2'),
    );
    expect(section).not.toBe('');
    expect(section).toContain(`playMineralCollectChimeSound()`);
    expect(section).toContain(`\`${RECIPE}\``);
    // Fill-based pitch by default, with the shipped mapping function and flag.
    expect(section).toMatch(/fill-based/i);
    expect(section).toContain(FILL_MAPPING);
    expect(section).toContain(FLAG);
    expect(section).toMatch(/defaults? (?:to )?ON|ON by default/i);
    expect(section).toMatch(/first mineral/i);
    expect(section).toMatch(/base note/i);
    expect(section).toMatch(/full hold/i);
    expect(section).toMatch(/top note/i);
    expect(section).toMatch(/post-credit/i);
    expect(section).toContain('MINERAL_CHIME_SEMITONES');
    expect(section).toContain(
      `[${MINERAL_CHIME_SEMITONES.join(', ')}]`,
    );
    // The streak ladder and its game-time reset are the flag-OFF behaviour.
    expect(section).toMatch(/With `?hullFillMineralChime`? OFF/i);
    expect(section).toMatch(/one scale degree per pickup/i);
    expect(section).toContain('MINERAL_CHIME_RESET_GAP_MS');
    expect(section).toContain(String(MINERAL_CHIME_RESET_GAP_MS));
    expect(section).toMatch(/game time/i);
    expect(section).toContain('aihell-mineral-tinkle');

    // §4.5 is the scoring/collection material named by the acceptance
    // criterion: the pickup awards no points but is audibly confirmed.
    const scoring = gdd.slice(
      gdd.indexOf('### 4.5 Scoring System'),
      gdd.indexOf('### 4.6'),
    );
    expect(scoring).toMatch(/mineral pickup/i);
    expect(scoring).toContain(`playMineralCollectChimeSound()`);
  });

  it('README names the cue, the recipe and the single shared dispatch', () => {
    const readme = read('README.md');
    expect(readme).toContain(CUE);
    expect(readme).toContain(RECIPE);
    // Fill-based mapping, its flag and the flag-OFF fallback are documented.
    expect(readme).toMatch(/fill-based/i);
    expect(readme).toContain(FILL_MAPPING);
    expect(readme).toContain(FLAG);
    expect(readme).toMatch(/defaults? (?:to )?ON|ON by default/i);
    // One shared dispatch in the combat core — gym↔game parity.
    expect(readme).toContain('noteMineralCollected');
    expect(readme).toContain('MINERAL_CHIME_RESET_GAP_MS');
  });

  it('quotes the shipped tuning constants exactly', () => {
    const gdd = read('docs/Game Design Document.md');
    const mapping = read('docs/AUDIO_TONEFORGE_CUE_MAPPING.md');
    // The ladder and reset gap in prose are the exported values.
    expect(gdd).toContain(`[${MINERAL_CHIME_SEMITONES.join(', ')}]`);
    expect(gdd).toContain(String(MINERAL_CHIME_RESET_GAP_MS));
    expect(mapping).toContain(`[${MINERAL_CHIME_SEMITONES.join(', ')}]`);
    expect(mapping).toContain('MINERAL_CHIME_RESET_GAP_MS');
  });
});
