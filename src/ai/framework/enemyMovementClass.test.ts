/**
 * Unit tests for the bot-side archetype → movement-class map
 * (AH-0MWM0C6OW006G5SE · Feature 1 of the hazard motion-model epic).
 *
 * The map is a static literal inside the bot layer — never a config-store
 * lookup on the decision path — so the only thing that can go wrong is drift
 * from the shipped CSV. These tests therefore read
 * `src/data/enemy-configs.csv` directly and assert every archetype's
 * `movementClass` column matches the map, in both directions.
 */

import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseCsvRows } from '../../core/csv';
import {
  DEFAULT_BOT_ENEMY_MOVEMENT_CLASS,
  ENEMY_MOVEMENT_CLASS_BY_ARCHETYPE,
  isAnchoredHazardArchetype,
  resolveEnemyMovementClass,
} from './enemyMovementClass';
import {
  FREE_PATH_ARCHETYPE_PATH_ID,
  FREE_PATH_ARCHETYPES,
} from '../../scenes/core/movementPaths';

const ENEMY_CSV = path.join(process.cwd(), 'src/data/enemy-configs.csv');

/** The committed CSV's rows, keyed by archetype. */
function csvMovementClasses(): Map<string, string> {
  const csv = fs.readFileSync(ENEMY_CSV, 'utf8');
  const rows = parseCsvRows(csv);
  expect(rows.length).toBeGreaterThan(0);
  return new Map(rows.map((row) => [row.key, row.movementClass]));
}

describe('ENEMY_MOVEMENT_CLASS_BY_ARCHETYPE — CSV drift guard', () => {
  it('maps every CSV archetype to its committed movementClass', () => {
    for (const [archetype, movementClass] of csvMovementClasses()) {
      expect(resolveEnemyMovementClass(archetype)).toBe(movementClass);
    }
  });

  it('has no archetype the CSV does not ship (stale entries drift too)', () => {
    const csv = csvMovementClasses();
    for (const archetype of Object.keys(ENEMY_MOVEMENT_CLASS_BY_ARCHETYPE)) {
      expect(csv.get(archetype)).toBe(
        ENEMY_MOVEMENT_CLASS_BY_ARCHETYPE[archetype],
      );
    }
  });

  it('is frozen so no runtime path can mutate it', () => {
    expect(Object.isFrozen(ENEMY_MOVEMENT_CLASS_BY_ARCHETYPE)).toBe(true);
  });
});

describe('resolveEnemyMovementClass', () => {
  it('resolves the five movement classes from their archetypes', () => {
    expect(resolveEnemyMovementClass('scout')).toBe('formation');
    expect(resolveEnemyMovementClass('diver')).toBe('diver');
    expect(resolveEnemyMovementClass('ghost-chase')).toBe('chaser');
    expect(resolveEnemyMovementClass('raider')).toBe('patroller');
    expect(resolveEnemyMovementClass('asteroid')).toBe('roamer');
  });

  it('falls back to roamer for an unknown archetype', () => {
    expect(resolveEnemyMovementClass('no-such-archetype')).toBe('roamer');
  });

  it('falls back to roamer for an absent archetype', () => {
    expect(resolveEnemyMovementClass(undefined)).toBe('roamer');
    expect(resolveEnemyMovementClass('')).toBe('roamer');
    expect(DEFAULT_BOT_ENEMY_MOVEMENT_CLASS).toBe('roamer');
  });

  it('does not resolve inherited object properties as archetypes', () => {
    expect(resolveEnemyMovementClass('constructor')).toBe('roamer');
    expect(resolveEnemyMovementClass('__proto__')).toBe('roamer');
  });
});

// ── Free-path (anchored) archetypes (AH-0MYAIN37B0072UMH) ──────────

describe('isAnchoredHazardArchetype', () => {
  it('marks exactly the five free-path archetypes as anchored', () => {
    expect([...FREE_PATH_ARCHETYPES].sort()).toEqual(
      ['phaser', 'scout', 'sine-waver', 'swarm', 'tank'],
    );
    for (const archetype of FREE_PATH_ARCHETYPES) {
      expect(isAnchoredHazardArchetype(archetype), archetype).toBe(true);
    }
  });

  it('leaves the tethered and out-of-scope archetypes drifting (unchanged)', () => {
    // march, swooper and looper stay tethered to their formation slot; every
    // roamer / steerer / boss archetype owns its own motion and is untouched.
    for (const archetype of [
      'march',
      'swooper',
      'looper',
      'diver',
      'raider',
      'asteroid',
      'boss',
      'ghost-chase',
      'lane-traffic',
    ]) {
      expect(isAnchoredHazardArchetype(archetype), archetype).toBe(false);
    }
  });

  it('keeps the CSV movement class untouched for the anchored archetypes', () => {
    // The anchored model is an extra bot-side dimension, never a class change:
    // the CSV `movementClass` drives wave balance (R1–R4) and stays `formation`.
    for (const archetype of FREE_PATH_ARCHETYPES) {
      expect(resolveEnemyMovementClass(archetype), archetype).toBe('formation');
      expect(Object.keys(FREE_PATH_ARCHETYPE_PATH_ID)).toContain(archetype);
    }
  });

  it('is false for absent, empty and unknown archetypes', () => {
    expect(isAnchoredHazardArchetype(undefined)).toBe(false);
    expect(isAnchoredHazardArchetype(null)).toBe(false);
    expect(isAnchoredHazardArchetype('')).toBe(false);
    expect(isAnchoredHazardArchetype('no-such-archetype')).toBe(false);
    expect(isAnchoredHazardArchetype('constructor')).toBe(false);
  });

  it('anchors exactly the five free-path archetypes across the whole shipped roster', () => {
    // Completeness guard for the out-of-scope promise (AH-0MYAIN37B0072UMH
    // AC4): every archetype the CSV ships is either one of the five free-path
    // archetypes or anchored by nothing — the boss, the roamers, the steerers
    // and the tethered formation archetypes all keep their existing model.
    // A wave's mini-boss is a composition of shipped archetypes, so covering
    // the roster covers it too.
    const anchored: string[] = [];
    for (const archetype of csvMovementClasses().keys()) {
      expect(isAnchoredHazardArchetype(archetype), archetype).toBe(
        FREE_PATH_ARCHETYPES.includes(archetype as never),
      );
      if (isAnchoredHazardArchetype(archetype)) anchored.push(archetype);
    }

    expect(anchored.sort()).toEqual([...FREE_PATH_ARCHETYPES].sort());
    // The roster really is broader than the five (the guard would be vacuous
    // if the CSV only shipped free-path archetypes).
    expect(csvMovementClasses().size).toBeGreaterThan(FREE_PATH_ARCHETYPES.length);
    expect(isAnchoredHazardArchetype('boss')).toBe(false);
  });
});
