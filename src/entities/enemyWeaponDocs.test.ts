/**
 * Docs contract guard for the enemy-weapon layer documentation
 * (AH-0MXCCKMQB0078FH4, parent AH-0MXBYUK0W004CJVD AC5).
 *
 * Every fact this suite asserts is derived from the source module that owns
 * it — the registry, the CSV, the beat lattice, the destruction-audio mapping
 * and the ToneForge manifest — so the docs cannot restate a stale value.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import manifest from '../../audio/toneforge/manifest.json';
import { parseCsvRows } from '../core/csv';
import { ENEMY_WEAPON_IDS } from '../core/enemyWeaponIds';
import {
  SIXTEENTH_NOTE_SUBDIVISIONS,
  beatSubdivisionMs,
} from '../utils/beat';
import { ENEMY_WEAPON_REGISTRY } from './enemyWeapons';
import { ENEMY_DESTRUCTION_FAMILY_CUES } from '../audio/enemyDestructionAudio';

const read = (file: string): string =>
  readFileSync(resolve(process.cwd(), file), 'utf8');

const GUIDE = read('docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md');
const GDD = read('docs/Game Design Document.md');
const PARITY = read('docs/GYM_PARITY.md');
const CUE_MAPPING = read('docs/AUDIO_TONEFORGE_CUE_MAPPING.md');
const AUDIO_BALANCE = read('docs/AUDIO_ENEMY_BALANCE.md');
const BALANCING = read('docs/BALANCING.md');
const README = read('README.md');
const ENEMY_CSV = read('src/data/enemy-configs.csv');

const LATTICE_MS = beatSubdivisionMs(SIXTEENTH_NOTE_SUBDIVISIONS);
const LATTICE_LABEL = `${LATTICE_MS} ms`;
const NET_NEW_WEAPONS = ['minefield', 'seeker', 'laser'] as const;

/** Body of a markdown section from `heading` up to the next same-or-higher heading. */
function section(source: string, heading: string, level: number): string {
  const start = source.indexOf(heading);
  if (start === -1) return '';
  const rest = source.slice(start + heading.length);
  const marker = `\n${'#'.repeat(level)} `;
  const next = rest.indexOf(marker);
  return next === -1 ? rest : rest.slice(0, next);
}

const shipped = parseCsvRows(ENEMY_CSV);

describe('enemy weapon layer documentation (AH-0MXCCKMQB0078FH4)', () => {
  it('the enemy guide §8.7 documents the registry, every registered id and the recipe', () => {
    const guide = section(GUIDE, '### 8.7 Enemy weapon layer (`weaponId`)', 3);
    expect(guide.length).toBeGreaterThan(0);
    expect(guide).toContain('ENEMY_WEAPON_REGISTRY');
    expect(guide).toContain('src/core/enemyWeaponIds.ts');
    expect(guide).toContain('src/data/enemy-configs.csv');
    expect(guide).toContain('src/data/enemyCadenceLattice.test.ts');
    for (const id of ENEMY_WEAPON_IDS) {
      expect(guide, `guide §8.7 documents registered weapon '${id}'`).toContain(
        `\`${id}\``,
      );
    }
    // Every registered definition carries a lattice-exact cadence, quoted by
    // the guide from the owning beat module (not a hard-coded stale copy).
    for (const id of Object.keys(ENEMY_WEAPON_REGISTRY)) {
      expect(ENEMY_WEAPON_IDS).toContain(id);
    }
    expect(guide).toContain(LATTICE_LABEL);
    expect(guide).toContain('#### Adding an enemy weapon (recipe)');
    // The recipe names the owning modules for each extension point.
    const recipe = section(guide, '#### Adding an enemy weapon (recipe)', 4);
    for (const ref of [
      'src/core/enemyWeaponIds.ts',
      'src/entities/enemyWeapons.ts',
      'src/utils/bulletVisuals.ts',
      'src/scenes/core/bulletBehaviour.ts',
      'src/data/enemy-configs.csv',
      'src/audio/enemyDestructionAudio.ts',
      'audio/toneforge/manifest.json',
    ]) {
      expect(recipe, `recipe names ${ref}`).toContain(ref);
    }
  });

  it('the enemy guide §5.1 records the shared weapon layer parity rule', () => {
    const parity = section(GUIDE, '### 5.1 Gym parity', 3);
    expect(parity).toContain('ENEMY_WEAPON_REGISTRY');
    expect(parity).toContain('src/entities/enemyWeapons.ts');
    expect(parity).toContain('docs/GYM_PARITY.md');
  });

  it('docs/GYM_PARITY.md records the shared enemy-weapon layer and its guards', () => {
    const layer = section(
      PARITY,
      '## Shared enemy-weapon layer (parent AH-0MXBYUK0W004CJVD)',
      2,
    );
    expect(layer.length).toBeGreaterThan(0);
    expect(layer).toContain('src/entities/enemyWeapons.ts');
    expect(layer).toContain('src/entities/enemyFire.ts');
    expect(layer).toContain('ENEMY_WEAPON_REGISTRY');
    for (const id of NET_NEW_WEAPONS) {
      expect(layer).toContain(`**${id}**`);
    }
    expect(layer).toContain(LATTICE_LABEL);
    expect(layer).toContain('src/data/enemyCadenceLattice.test.ts');
    expect(layer).toContain('GymFodderEnemies');
  });

  it('the GDD §2.4/§2.5/§4.1/§4.3 describes the new threats and varied weapons', () => {
    const s24 = section(GDD, '### 2.4 The "Enemies Are the Bullets" Design', 3);
    const s25 = section(
      GDD,
      '### 2.5 Enemy-Fired Projectiles (Levels 4–10 and Boss)',
      3,
    );
    const s41 = section(GDD, '### 4.1 Enemy Types', 3);
    const s43 = section(GDD, '### 4.3 Boss Design', 3);

    expect(s24).toContain('weaponId');
    expect(s24).toContain('minefield');
    for (const id of NET_NEW_WEAPONS) {
      expect(s25, `GDD §2.5 describes ${id}`).toContain(id);
    }
    expect(s25).toContain('accelerating');
    expect(s25).toContain('staggered');
    expect(s25).toContain(LATTICE_LABEL);

    expect(s41).toContain('accelerate');
    expect(s41).toContain('rotating/spiral');
    expect(s41).toContain('staggered');
    expect(s41).toContain('weaponId: minefield');
    expect(s41).toContain('weaponId: laser');
    expect(s41).toContain('weaponId: seeker');

    expect(s43).toContain('constructBossWeaponVolley');
    expect(s43).toContain('enemyDestructionAudio');
  });

  it('the shipped CSV weapon assignments are the ones the game docs describe', () => {
    const assigned = shipped.filter(
      (row) => (row.weaponId ?? '').trim() !== '',
    );
    expect(assigned.length).toBeGreaterThan(0);
    const s41 = section(GDD, '### 4.1 Enemy Types', 3);
    for (const row of assigned) {
      const id = row.weaponId.trim();
      expect(ENEMY_WEAPON_IDS, `${row.key} weaponId is registered`).toContain(
        id,
      );
      expect(GUIDE, `guide mentions ${row.key} → ${id}`).toContain(id);
    }
    // The three configuration-only net-new weapon swaps are called out in the
    // GDD §4.1 roster (the other rows keep their pattern-default weapon).
    const netNewAssignments = assigned.filter((row) =>
      (NET_NEW_WEAPONS as readonly string[]).includes(row.weaponId.trim()),
    );
    expect(netNewAssignments.map((row) => row.key).sort()).toEqual([
      'diver',
      'phaser',
      'raider',
    ]);
    for (const row of netNewAssignments) {
      const id = row.weaponId.trim();
      const expected =
        row.key === 'raider' ? 'Raider fires the seeker' : `weaponId: ${id}`;
      expect(s41, `GDD §4.1 mentions ${row.key} → ${id}`).toContain(expected);
    }
  });

  it('README, BALANCING and the audio docs record the new weapons, cues and beat grid', () => {
    for (const id of NET_NEW_WEAPONS) {
      expect(README, `README mentions ${id}`).toContain(id);
    }
    expect(README).toContain('weaponId');
    expect(README).toContain('ENEMY_WEAPON_REGISTRY');
    expect(README).toContain('§8.7');
    expect(README).toContain(LATTICE_LABEL);

    expect(BALANCING).toContain(LATTICE_LABEL);
    expect(BALANCING).toContain('src/data/enemyCadenceLattice.test.ts');

    // Cue names and recipes come from the manifest and the destruction-audio
    // mapping, so the docs cannot drift from the audio contract.
    const manifestCues = manifest.cues as ReadonlyArray<{
      cue: string;
      recipe: string;
    }>;
    const newCues = [
      ...Object.values(ENEMY_DESTRUCTION_FAMILY_CUES).filter((cue) =>
        [
          'playMineDestructionSound',
          'playSeekerDestructionSound',
          'playLaserDestructionSound',
        ].includes(cue),
      ),
      'playEnemyHitSound',
    ];
    expect(newCues).toHaveLength(4);
    for (const cue of newCues) {
      const entry = manifestCues.find((e) => e.cue === cue);
      expect(entry, `${cue} is registered in the manifest`).toBeDefined();
      expect(CUE_MAPPING, `cue mapping mentions ${cue}`).toContain(cue);
      expect(
        CUE_MAPPING,
        `cue mapping mentions recipe ${entry!.recipe}`,
      ).toContain(entry!.recipe);
      expect(AUDIO_BALANCE, `audio balance mentions ${cue}`).toContain(cue);
    }
  });
});
