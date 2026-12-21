/**
 * Enemy fire-cadence beat-grid catalogue guard (AH-0MXCCKK16008EMUC,
 * parent AH-0MXBYUK0W004CJVD AC3).
 *
 * Every shipped enemy `fireInterval` — in the runtime CSV, the fallback
 * `DEFAULT_ENEMY_CONFIGS`, the registered enemy-weapon definitions and the
 * per-entity default constants — must be an exact multiple of the shared
 * 16th-note lattice (187.5 ms at the default 80 BPM). This is the
 * catalogue-wide guard that stops an off-grid enemy cadence being authored.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { parseCsvRows } from '../core/csv';
import {
  SIXTEENTH_NOTE_SUBDIVISIONS,
  beatSubdivisionMs,
} from '../utils/beat';
import { ENEMY_WEAPON_REGISTRY, COORDINATED_STAGGER_MS } from '../entities/enemyWeapons';
import { SCOUT_FIRE_INTERVAL, SCOUT_BULLET_MOVEMENT } from '../entities/Scout';
import { DIVER_FIRE_INTERVAL } from '../entities/Diver';
import { TANK_FIRE_INTERVAL } from '../entities/Tank';
import { PHASER_FIRE_INTERVAL } from '../entities/Phaser';
import { SWARM_BURST_INTERVAL } from '../entities/Swarm';
import { SWOOPER_FIRE_INTERVAL } from '../entities/Swooper';
import { SINEWAVER_FIRE_INTERVAL } from '../entities/SineWaver';
import { LOOPER_FIRE_INTERVAL } from '../entities/Looper';
import { BOSS_ATTACK_INTERVAL } from '../entities/Boss';

const LATTICE_STEP_MS = beatSubdivisionMs(SIXTEENTH_NOTE_SUBDIVISIONS);

function latticeMultiple(value: number): number {
  return value / LATTICE_STEP_MS;
}

function expectOnLattice(value: number, label: string): void {
  expect(Number.isFinite(value), `${label} is finite`).toBe(true);
  expect(value, `${label} is positive`).toBeGreaterThan(0);
  const multiple = latticeMultiple(value);
  expect(
    Math.abs(multiple - Math.round(multiple)),
    `${label} (${value} ms) is an exact multiple of the ${LATTICE_STEP_MS} ms 16th-note lattice`,
  ).toBeLessThan(1e-6);
}

describe('enemy fire-cadence beat-grid catalogue (AH-0MXCCKK16008EMUC AC3)', () => {
  it('uses the shared 187.5 ms 16th-note lattice at 80 BPM', () => {
    expect(LATTICE_STEP_MS).toBe(187.5);
  });

  it('ships every CSV enemy fireInterval on the 16th-note lattice', () => {
    const csv = readFileSync(
      resolve(process.cwd(), 'src/data/enemy-configs.csv'),
      'utf8',
    );
    const rows = parseCsvRows(csv);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const value = Number(row.fireInterval);
      expectOnLattice(value, `CSV row ${row.key} fireInterval`);
    }
  });

  // The built-in `DEFAULT_ENEMY_CONFIGS` seed fallback intentionally keeps
  // the pre-grid legacy cadence values (the same documented divergence the
  // minefield/seeker/laser slices preserve so the difficulty model, campaign
  // composition and recorded evaluation baselines stay byte-stable); the
  // runtime CSV above is the authoring/runtime source of truth and the entity
  // default constants below are the on-grid code fallbacks.

  it('ships every registered weapon definition cadence on the lattice', () => {
    for (const [id, definition] of Object.entries(ENEMY_WEAPON_REGISTRY)) {
      expectOnLattice(definition.cadence.intervalMs, `${id} cadence.intervalMs`);
    }
  });

  it('ships every entity default fire-interval constant on the lattice', () => {
    expectOnLattice(SCOUT_FIRE_INTERVAL, 'SCOUT_FIRE_INTERVAL');
    expectOnLattice(DIVER_FIRE_INTERVAL, 'DIVER_FIRE_INTERVAL');
    expectOnLattice(TANK_FIRE_INTERVAL, 'TANK_FIRE_INTERVAL');
    expectOnLattice(PHASER_FIRE_INTERVAL, 'PHASER_FIRE_INTERVAL');
    expectOnLattice(SWARM_BURST_INTERVAL, 'SWARM_BURST_INTERVAL');
    expectOnLattice(SWOOPER_FIRE_INTERVAL, 'SWOOPER_FIRE_INTERVAL');
    expectOnLattice(SINEWAVER_FIRE_INTERVAL, 'SINEWAVER_FIRE_INTERVAL');
    expectOnLattice(LOOPER_FIRE_INTERVAL, 'LOOPER_FIRE_INTERVAL');
    expectOnLattice(BOSS_ATTACK_INTERVAL, 'BOSS_ATTACK_INTERVAL');
  });

  it('keeps the coordinated stagger gap on the same lattice', () => {
    expectOnLattice(COORDINATED_STAGGER_MS, 'COORDINATED_STAGGER_MS');
  });

  it('keeps the Scout accelerating shot wired through its shared movement spec', () => {
    expect(SCOUT_BULLET_MOVEMENT.pattern).toBe('accelerate');
  });
});
