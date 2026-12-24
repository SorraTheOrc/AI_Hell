/**
 * Shared enemy-fire dispatcher — behaviour tests (AH-0MUII3BBW000XZ46).
 *
 * The dispatcher is the single archetype-key → `tryFire*` mapping used by
 * `PlayScene`, `GymFodderEnemies` and `GymPowerUpsCombat`. Tests assert observable
 * behaviour: which entity method fires for each archetype, how single/array
 * results are normalised, and the unknown-key fallback — never a copy of the
 * production mapping table.
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, type BootedGame } from '../test/gameHarness';
import { DEFAULT_ENEMY_CONFIGS } from '../core/enemyConfig';
import { createEnemyFromConfig } from './enemyFactory';
import {
  DEFAULT_ENEMY_FIRE_METHOD,
  ENEMY_FIRE_METHODS,
  collectEnemyFire,
  enemyFireMethod,
  fireForEnemy,
} from './enemyFire';

class Harness extends Phaser.Scene {
  constructor() {
    super('Harness');
  }
}

interface FireSpy {
  calls: string[];
  tryFireAimedBullet(now: number): { tag: string };
  tryFireSpreadBurst(now: number): { tag: string }[];
  tryFireRadialBurst(now: number): { tag: string }[];
  tryFireRadialBullets(now: number): { tag: string }[];
  tryFireBurstBullet(now: number): { tag: string };
}

/** Spy entity that records which fire method ran and with which clock. */
function makeFireSpy(): FireSpy {
  return {
    calls: [],
    tryFireAimedBullet(now: number) {
      this.calls.push(`aimed:${now}`);
      return { tag: 'aimed' };
    },
    tryFireSpreadBurst(now: number) {
      this.calls.push(`spread:${now}`);
      return [{ tag: 'spread' }];
    },
    tryFireRadialBurst(now: number) {
      this.calls.push(`radialBurst:${now}`);
      return [{ tag: 'tank' }];
    },
    tryFireRadialBullets(now: number) {
      this.calls.push(`radial:${now}`);
      return [{ tag: 'phaser' }];
    },
    tryFireBurstBullet(now: number) {
      this.calls.push(`burst:${now}`);
      return { tag: 'swarm' };
    },
  };
}

describe('shared enemy-fire dispatcher — archetype mapping (AC1/AC3)', () => {
  it('dispatches each archetype to its own tryFire method, passing the clock', () => {
    const cases: Array<{ key: string; call: string; tag: string }> = [
      { key: 'scout', call: 'aimed:1234', tag: 'aimed' },
      { key: 'diver', call: 'spread:1234', tag: 'spread' },
      { key: 'tank', call: 'radialBurst:1234', tag: 'tank' },
      { key: 'phaser', call: 'radial:1234', tag: 'phaser' },
      { key: 'swarm', call: 'burst:1234', tag: 'swarm' },
    ];

    for (const { key, call, tag } of cases) {
      const entity = makeFireSpy();
      const result = fireForEnemy<{ tag: string }>(entity, key, 1234);
      // The mapped method ran exactly once, with the supplied clock ...
      expect(entity.calls, `${key} method`).toEqual([call]);
      // ... and its result is normalised to a bullet array.
      expect(result, `${key} bullets`).toHaveLength(1);
      expect(result[0].tag, `${key} tag`).toBe(tag);
    }
  });

  it('normalises both single bullets and arrays to an array', () => {
    const entity = makeFireSpy();
    // array-returning archetype
    expect(fireForEnemy(entity, 'diver', 1)).toHaveLength(1);
    // single-bullet archetype
    expect(fireForEnemy(entity, 'scout', 1)).toHaveLength(1);
  });

  it('covers every firing archetype with an explicit mapping entry', () => {
    // Guards against a silently-removed mapping: every firing archetype must
    // dispatch through the shared seam (the map is the one place a new
    // archetype edits). The Harvester, the Galaga capturer, the Pac-Man
    // ghosts, the Centipede, the Robotron grunt and the Missile Command
    // orbital strike are non-firing and are asserted separately below.
    const firingKeys = Object.keys(ENEMY_FIRE_METHODS).filter(
      (key) =>
        key !== 'harvester' &&
        key !== 'capturer' &&
        !key.startsWith('ghost-') &&
        key !== 'centipede' &&
        key !== 'grunt' &&
        key !== 'orbital-strike' &&
        key !== 'lane-traffic',
    );

    for (const key of firingKeys) {
      const entity = makeFireSpy();
      fireForEnemy(entity, key, 999);
      expect(entity.calls, `${key} must dispatch`).toHaveLength(1);
    }
    expect(Object.keys(ENEMY_FIRE_METHODS).sort()).toEqual([
      'capturer',
      'centipede',
      'diver',
      'ghost-ambush',
      'ghost-chase',
      'ghost-flank',
      'ghost-wander',
      'grunt',
      'harvester',
      'lane-traffic',
      'looper',
      'march',
      'orbital-strike',
      'phaser',
      'raider',
      'scout',
      'sine-waver',
      'swarm',
      'swooper',
      'tank',
    ]);
  });

  it('resolves the Harvester to no fire (never the aimed-shot fallback)', () => {
    const entity = makeFireSpy();
    expect(enemyFireMethod('harvester')).toBe('tryFireNone');
    expect(fireForEnemy(entity, 'harvester', 42)).toEqual([]);
    // The aimed fallback must not have run for the Harvester.
    expect(entity.calls).toEqual([]);
  });

  it('resolves the Galaga capturer to no fire — its beam is the hazard', () => {
    const entity = makeFireSpy();
    expect(enemyFireMethod('capturer')).toBe('tryFireNone');
    expect(fireForEnemy(entity, 'capturer', 42)).toEqual([]);
    expect(entity.calls).toEqual([]);
  });

  it('resolves every Pac-Man ghost personality to no fire (body contact only)', () => {
    const entity = makeFireSpy();
    for (const key of ['ghost-chase', 'ghost-ambush', 'ghost-flank', 'ghost-wander']) {
      expect(enemyFireMethod(key), key).toBe('tryFireNone');
      expect(fireForEnemy(entity, key, 42), key).toEqual([]);
    }
    expect(entity.calls).toEqual([]);
  });

  it('resolves the Centipede to no fire (the weaving body is the threat)', () => {
    const entity = makeFireSpy();
    expect(enemyFireMethod('centipede')).toBe('tryFireNone');
    expect(fireForEnemy(entity, 'centipede', 42)).toEqual([]);
    expect(entity.calls).toEqual([]);
  });

  it('resolves the Robotron grunt horde to no fire (the swarm of bodies is the threat)', () => {
    const entity = makeFireSpy();
    expect(enemyFireMethod('grunt')).toBe('tryFireNone');
    expect(fireForEnemy(entity, 'grunt', 42)).toEqual([]);
    expect(entity.calls).toEqual([]);
  });

  it('resolves the Missile Command orbital strike to no fire (its burst is the hazard)', () => {
    const entity = makeFireSpy();
    expect(enemyFireMethod('orbital-strike')).toBe('tryFireNone');
    expect(fireForEnemy(entity, 'orbital-strike', 42)).toEqual([]);
    expect(entity.calls).toEqual([]);
  });

  it('resolves the Frogger lane traffic to no fire (the moving lane is the threat)', () => {
    const entity = makeFireSpy();
    expect(enemyFireMethod('lane-traffic')).toBe('tryFireNone');
    expect(fireForEnemy(entity, 'lane-traffic', 42)).toEqual([]);
    expect(entity.calls).toEqual([]);
  });
});

describe('shared enemy-fire dispatcher — weapon-id override (AH-0MXCCKLDJ005BXJE)', () => {
  it('dispatches the overridden weapon instead of the archetype\u2019s configured one', () => {
    const entity = makeFireSpy();
    // `scout` resolves `aimed` by archetype, but the harness override wins.
    const result = fireForEnemy<{ tag: string }>(entity, 'scout', 1234, 'spread');
    expect(entity.calls).toEqual(['spread:1234']);
    expect(result).toEqual([{ tag: 'spread' }]);
  });

  it('falls back to the aimed weapon for an unknown override id', () => {
    const entity = makeFireSpy();
    const result = fireForEnemy<{ tag: string }>(entity, 'diver', 42, 'not-a-weapon');
    expect(entity.calls).toEqual(['aimed:42']);
    expect(result).toEqual([{ tag: 'aimed' }]);
  });

  it('emits nothing for the non-firing `none` override', () => {
    const entity = makeFireSpy();
    expect(fireForEnemy(entity, 'diver', 42, 'none')).toEqual([]);
    expect(entity.calls).toEqual([]);
  });

  it('threads the override through the allocation-free collection form', () => {
    const collected: { tag: string }[] = [];
    collectEnemyFire(makeFireSpy(), 'scout', 500, collected, 'radial');
    expect(collected).toEqual([{ tag: 'tank' }]);
  });
});

describe('shared enemy-fire dispatcher — fallback and safety (AC3)', () => {
  it('falls back to the aimed shot for an unknown/custom key', () => {
    const entity = makeFireSpy();
    const result = fireForEnemy<{ tag: string }>(entity, 'custom-enemy', 42);
    // The fallback resolves to the aimed-shot method ...
    expect(DEFAULT_ENEMY_FIRE_METHOD).toBe('tryFireAimedBullet');
    // ... and the spy records that the aimed method actually ran.
    expect(entity.calls).toEqual(['aimed:42']);
    expect(result).toEqual([{ tag: 'aimed' }]);
  });

  it('returns no bullets when the entity lacks the mapped fire method', () => {
    expect(fireForEnemy({}, 'diver', 10)).toEqual([]);
    expect(fireForEnemy(null, 'scout', 10)).toEqual([]);
  });

  it('leaves a silent method result as an empty array', () => {
    const entity = { tryFireAimedBullet: () => null };
    expect(fireForEnemy(entity, 'scout', 10)).toEqual([]);
  });
});

// ── Allocation-free collection form (AH-0MVXV0F0Y004NENT) ────────────

describe('shared enemy-fire dispatcher — allocation-free collection form', () => {
  it('appends the fired bullets to the caller\'s array, in fire order', () => {
    // The hot loop collects one frame of fire from every enemy straight into
    // the scene's live bullet list, so the helper must append (never replace)
    // and keep the per-enemy order.
    const collected: { tag: string }[] = [];
    const existing = { tag: 'already-in-flight' };
    collected.push(existing);

    for (const key of ['scout', 'diver', 'tank'] as const) {
      collectEnemyFire(makeFireSpy(), key, 500, collected);
    }

    expect(collected).toHaveLength(4);
    // The pre-existing bullet is untouched at index 0 and the new bullets
    // follow in dispatch order.
    expect(collected[0]).toBe(existing);
    expect(collected.slice(1).map((bullet) => bullet.tag)).toEqual([
      'aimed',
      'spread',
      'tank',
    ]);
  });

  it('appends nothing for the same inputs that make fireForEnemy return []', () => {
    const collected: { tag: string }[] = [];
    // Unknown archetype with no method, a null entity, a spawning enemy and a
    // non-firing archetype must all be no-ops.
    collectEnemyFire({}, 'diver', 10, collected);
    collectEnemyFire(null, 'scout', 10, collected);
    collectEnemyFire({ isSpawning: true, tryFireAimedBullet: () => ({}) }, 'scout', 10, collected);
    collectEnemyFire(makeFireSpy(), 'harvester', 10, collected);
    collectEnemyFire({ tryFireAimedBullet: () => null }, 'scout', 10, collected);
    expect(collected).toEqual([]);
  });

  it('is the same dispatch as fireForEnemy (one body, two entry points)', () => {
    // `fireForEnemy` is documented as a thin wrapper: identical inputs must
    // produce the same calls and the same bullets through both entry points.
    for (const key of Object.keys(ENEMY_FIRE_METHODS)) {
      const viaArray = makeFireSpy();
      const viaCollect = makeFireSpy();
      const allocated = fireForEnemy<{ tag: string }>(viaArray, key, 777);
      const collected: { tag: string }[] = [];
      collectEnemyFire(viaCollect, key, 777, collected);

      expect(viaCollect.calls, `${key} calls`).toEqual(viaArray.calls);
      expect(collected, `${key} bullets`).toEqual(allocated);
    }
  });
});

describe('shared enemy-fire dispatcher — real entity integration (AC4)', () => {
  let booted: BootedGame | null = null;
  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  it('fires a real Scout through the dispatcher, aimed at the live target', async () => {
    booted = await bootScene([Harness]);
    const scene = booted.scene;

    const scout = createEnemyFromConfig(
      scene,
      { ...DEFAULT_ENEMY_CONFIGS.scout, fireInterval: 1, shotProbability: 1 },
      100,
      100,
      { row: 0, col: 0 },
    ) as unknown as {
      shootEnabled: boolean;
      setAimTarget(x: number, y: number): void;
    };
    scout.shootEnabled = true;
    scout.setAimTarget(400, 100); // dead ahead (right)

    // First call starts the two-phase tell; the second (past the tell) fires.
    expect(fireForEnemy(scout, 'scout', 1_000)).toHaveLength(0);
    const bullets = fireForEnemy<{ vx: number; vy: number }>(scout, 'scout', 2_000);

    expect(bullets).toHaveLength(1);
    expect(bullets[0].vx).toBeGreaterThan(0);
    expect(Math.abs(bullets[0].vy)).toBeLessThan(Math.abs(bullets[0].vx));
  });

  it('a marching block (Space Invaders) never fires in a non-firing level', async () => {
    // L1–3 set `shootEnabled: false` on every spawn (GDD §2.4); the shared
    // dispatcher must yield no bullets for the `march` archetype too.
    booted = await bootScene([Harness]);
    const scene = booted.scene;

    const march = createEnemyFromConfig(
      scene,
      { ...DEFAULT_ENEMY_CONFIGS.march, fireInterval: 1, shotProbability: 1 },
      100,
      100,
      { row: 0, col: 0 },
    ) as unknown as {
      shootEnabled: boolean;
      setAimTarget(x: number, y: number): void;
    };
    march.shootEnabled = false;
    march.setAimTarget(400, 100);

    for (let now = 1_000; now <= 10_000; now += 1_000) {
      expect(fireForEnemy(march, 'march', now)).toEqual([]);
    }
  });

  it('suppresses fire while the enemy is spawning (AH-0MURBER4L00821RR AC4)', () => {
    // Spawning enemies cannot shoot, regardless of their fire method.
    const spawning = {
      isSpawning: true,
      tryFireAimedBullet: () => ({ vx: 1, vy: 0 }),
    };
    expect(fireForEnemy(spawning, 'scout', 1_000)).toEqual([]);
  });
});
