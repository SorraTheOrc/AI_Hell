/**
 * End-to-end tests for content-adaptive configuration
 * (AH-0MUY08X98002TRHT, AC1–AC5).
 *
 * These prove the acceptance criteria through the public seams:
 *
 * - AC1/AC2 — the shipped registry describes every kind of game content.
 * - AC3 — a **synthetic** enemy / asteroid-like hazard / drop registered only
 *   as a config entry is handled by the brain with no core change.
 * - AC4 — unknown content falls back to a documented default.
 * - AC5 — the lookup and synthetic-content paths are covered here.
 */

import { describe, expect, it } from 'vitest';

import { createBotContent, EMPTY_BOT_CONTENT } from '../content';
import { buildBotWorld } from '../worldModel';
import { drop, enemy, makeSnapshot } from '../testFixtures';
import { POWER_UP_CATALOGUE, WEAPON_DROP_IDS } from '../../../powerups/types';
import { COMPETENT_BOT_CONTENT, SECURE_LIFE_DROP_ID } from './content';
import { bestWeightedTarget, COMPETENT_GOAL_IDS, enemyTargets } from './goals';
import { createCompetentBotBrain } from './index';
import { COMPETENT_BOT_TUNABLES } from './tunables';
import { botWrapWorld } from '../wrapGeometry';

const PLAYER = { x: 480, y: 270, vx: 0, vy: 0 };

/** The archetypes `createEnemyFromConfig` can spawn. */
const SHIPPED_ENEMY_ARCHETYPES = [
  'asteroid',
  'harvester',
  'diver',
  'tank',
  'phaser',
  'swarm',
  'scout',
  // The boss (final boss and per-level mini-bosses alike) is spawned by its
  // own layer rather than `createEnemyFromConfig`, but it reaches the bot as
  // content, so it needs a shipped profile too (AH-0MVBMESIE003YQ68 · AC1).
  'boss',
] as const;

describe('shipped content registry (AC1/AC2)', () => {
  it('describes every enemy archetype the factory can spawn', () => {
    for (const archetype of SHIPPED_ENEMY_ARCHETYPES) {
      expect(COMPETENT_BOT_CONTENT.hasEnemy(archetype)).toBe(true);
    }
  });

  it('describes every power-up and weapon drop the game can spawn', () => {
    const powerUpIds = Object.keys(POWER_UP_CATALOGUE);
    for (const id of [...powerUpIds, ...WEAPON_DROP_IDS]) {
      expect(COMPETENT_BOT_CONTENT.hasDrop(id)).toBe(true);
    }
  });

  it('flags the asteroid archetype as an asteroid-like hazard (AC1)', () => {
    expect(COMPETENT_BOT_CONTENT.isAsteroidLike('asteroid')).toBe(true);
    expect(COMPETENT_BOT_CONTENT.isAsteroidLike('scout')).toBe(false);
  });

  it('single-sources the secure-life drop id from the Extra Life catalogue entry (AH-0MV03GXZQ00801T4 · AC3)', () => {
    expect(SECURE_LIFE_DROP_ID).toBe(POWER_UP_CATALOGUE.extra_life.id);
    expect(COMPETENT_BOT_CONTENT.hasDrop(SECURE_LIFE_DROP_ID)).toBe(true);
  });
});

/**
 * Seam-awareness content flag (AH-0MXROBKRU0035UDM).
 *
 * `wrapAware` lives on the enemy content profile, defaults to `true`, and is
 * `false` for the bounded `march` archetype — the single source the shared
 * decision layer reads.
 */
describe('wrapAware content profile (AH-0MXROBKRU0035UDM)', () => {
  it('profiles march as bounded (wrapAware: false)', () => {
    expect(COMPETENT_BOT_CONTENT.hasEnemy('march')).toBe(true);
    expect(COMPETENT_BOT_CONTENT.resolveEnemy('march').wrapAware).toBe(false);
    expect(COMPETENT_BOT_CONTENT.isWrapAware('march')).toBe(false);
  });

  it('keeps the seam-aware default for listed and unlisted archetypes', () => {
    expect(COMPETENT_BOT_CONTENT.resolveEnemy('scout').wrapAware).toBe(true);
    expect(COMPETENT_BOT_CONTENT.isWrapAware('scout')).toBe(true);
    expect(COMPETENT_BOT_CONTENT.resolveEnemy('brand_new').wrapAware).toBe(true);
    expect(COMPETENT_BOT_CONTENT.isWrapAware('brand_new')).toBe(true);
    expect(COMPETENT_BOT_CONTENT.isWrapAware('mystery')).toBe(true);
  });

  it('defaults an omitted flag to true on a synthetic profile', () => {
    const content = createBotContent({
      enemies: [
        { id: 'new_archetype', threat: 1, aim: 'direct', asteroidLike: false },
      ],
    });
    expect(content.resolveEnemy('new_archetype').wrapAware).toBe(true);
    expect(content.isWrapAware('new_archetype')).toBe(true);
  });
});

/**
 * Bounded hazards judged on a reachable route (AH-0MXROBKRU0035UDM).
 *
 * The shipped march body never crosses a seam, so its true raw route must not
 * be out-ranked by a seam-crossing shortcut: a raw-distant march across the
 * border does not pull the ship over the edge ahead of a nearer body.
 */
describe('bounded hazard judged on its reachable route (AH-0MXROBKRU0035UDM)', () => {
  const player = { x: 20, y: 270, vx: 0, vy: 0 };

  it('does not let a bounded hazard across the seam out-rank a nearer target', () => {
    // march at x=940 is 40 px across the left seam on the torus, but 920 px
    // along its true raw route. The scout at x=200 is 180 px on the raw route.
    const snapshot = makeSnapshot({
      player,
      enemies: [enemy(940, 270, 'march'), enemy(200, 270, 'scout')],
    });
    const world = buildBotWorld(snapshot, undefined, COMPETENT_BOT_CONTENT);
    const targets = enemyTargets(world, COMPETENT_BOT_CONTENT);
    const threat = (target: { contentId: string }): number =>
      COMPETENT_BOT_CONTENT.resolveEnemy(target.contentId).threat;
    const best = bestWeightedTarget(
      targets,
      player,
      threat,
      botWrapWorld(COMPETENT_BOT_TUNABLES),
    );
    expect(best?.point.contentId).toBe('scout');
    expect(best?.distance).toBeCloseTo(180, 6);
  });

  it('steers the shipped brain at the nearer raw target, not the bounded body over the edge', () => {
    const brain = createCompetentBotBrain();
    const intent = brain.decide(
      makeSnapshot({
        player,
        enemies: [enemy(940, 270, 'march'), enemy(200, 270, 'scout')],
      }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
    expect(intent.dirX).toBeGreaterThan(0);
  });
});

/**
 * Boss focus fire, content half (AH-0MVBMESIE003YQ68 · AC1).
 *
 * **TEST-FIRST.** Authored red under Vitest's `it.fails` (the repo's
 * red-before/green-after convention — see `src/core/levelScaling.test.ts`),
 * then flipped to `it` by the implementation item (AH-0MVRMYU3G001YPLT) once
 * the `boss` profile landed. A leftover `it.fails` fails the suite, so the
 * flip is deliberate: these assertions are green against the shipped
 * registry.
 *
 * The boss weight is a shipped content entry — twice the neutral enemy weight
 * (`1`), aimed directly and not partitioned as an asteroid-like hazard — so a
 * boss encounter is delivered by config rather than framework logic.
 */
describe('boss content profile (AH-0MVBMESIE003YQ68 · AC1)', () => {
  it('ships a boss profile weighted twice the neutral enemy weight', () => {
    const profile = COMPETENT_BOT_CONTENT.resolveEnemy('boss');
    expect(profile.threat).toBe(2);
    expect(profile.aim).toBe('direct');
    expect(profile.asteroidLike).toBe(false);
  });

  it('does not treat the boss as an asteroid-like hazard', () => {
    // The unknown-content fallback is also non-asteroid-like, so this stays
    // green on pre-change HEAD; it guards the shipped profile against an
    // accidental `asteroidLike: true` that would partition the boss into the
    // asteroid band.
    expect(COMPETENT_BOT_CONTENT.isAsteroidLike('boss')).toBe(false);
  });

  it('keeps the unknown-archetype fallback neutral', () => {
    const fallback = COMPETENT_BOT_CONTENT.resolveEnemy('unregistered_archetype');
    expect(fallback.threat).toBe(1);
    expect(fallback.aim).toBe('direct');
    expect(fallback.asteroidLike).toBe(false);
  });
});

describe('synthetic content needs only a config entry (AC3)', () => {
  it('engages a synthetic enemy archetype', () => {
    const content = createBotContent({
      enemies: [
        {
          id: 'sapper',
          threat: 1.4,
          engagementRange: 300,
          aim: 'direct',
          asteroidLike: false,
        },
      ],
    });

    const world = buildBotWorld(
      makeSnapshot({ player: PLAYER, enemies: [enemy(680, 270, 'sapper')] }),
      undefined,
      content,
    );
    expect(world.liveEnemies.map((e) => e.archetype)).toEqual(['sapper']);
    expect(world.liveAsteroids).toHaveLength(0);

    const brain = createCompetentBotBrain({ content, fallback: null });
    const intent = brain.decide(
      makeSnapshot({ player: PLAYER, enemies: [enemy(680, 270, 'sapper')] }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
    // 200 px away, inside the synthetic 300 px engagement range -> hold aim
    // and coast (the default 140 px range would have had it thrust).
    expect(intent.dirX).toBeCloseTo(1, 3);
    expect(intent.thrust).toBe(false);
  });

  it('partition and engage a synthetic asteroid-like hazard', () => {
    const content = createBotContent({
      enemies: [
        { id: 'void_rock', threat: 1, aim: 'direct', asteroidLike: true },
      ],
    });

    const world = buildBotWorld(
      makeSnapshot({
        player: PLAYER,
        enemies: [enemy(680, 270, 'void_rock')],
      }),
      undefined,
      content,
    );
    expect(world.liveAsteroids.map((e) => e.archetype)).toEqual(['void_rock']);
    expect(world.liveEnemies).toHaveLength(0);

    const brain = createCompetentBotBrain({ content, fallback: null });
    brain.decide(
      makeSnapshot({ player: PLAYER, enemies: [enemy(680, 270, 'void_rock')] }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageAsteroid);
  });

  it('collects a synthetic high-value drop ahead of a nearer normal one (AC2)', () => {
    const content = createBotContent({
      drops: [{ id: 'quantum_core', value: 1.5 }],
    });
    // A normal drop 200 px to the left, a synthetic one 250 px to the right:
    // the synthetic drop's higher value wins despite being farther away.
    const snapshot = makeSnapshot({
      player: PLAYER,
      drops: [drop(280, 270, 'spread'), drop(730, 270, 'quantum_core')],
    });

    const brain = createCompetentBotBrain({ content, fallback: null });
    const intent = brain.decide(snapshot, 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectPowerUp);
    expect(intent.dirX).toBeGreaterThan(0);

    // With the neutral default value (1) the nearer drop wins instead, so the
    // desirability is genuinely consumed.
    const neutral = createCompetentBotBrain({
      content: EMPTY_BOT_CONTENT,
      fallback: null,
    });
    const neutralIntent = neutral.decide(snapshot, 0.1);
    expect(neutralIntent.dirX).toBeLessThan(0);
  });
});

describe('unknown content degrades gracefully (AC4)', () => {
  it('treats an unknown archetype as a neutral combat target', () => {
    const brain = createCompetentBotBrain({
      content: EMPTY_BOT_CONTENT,
      fallback: null,
    });
    brain.decide(
      makeSnapshot({ player: PLAYER, enemies: [enemy(680, 270, 'mystery')] }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
  });

  it('collects an unknown drop like a neutral power-up', () => {
    const brain = createCompetentBotBrain({
      content: EMPTY_BOT_CONTENT,
      fallback: null,
    });
    brain.decide(
      makeSnapshot({ player: PLAYER, drops: [drop(280, 270, 'mystery')] }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectPowerUp);
  });
});
