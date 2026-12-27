/**
 * Unit tests for the world model / predictor layer (AC3).
 *
 * The predictor is a pure function of the snapshot, so it is exercised in
 * isolation here: partitioning, proximity, and — most importantly —
 * incoming-fire prediction, including whether player motion changes the
 * predicted closest approach (a dodge).
 */

import { describe, expect, it } from 'vitest';

import {
  BOT_WORLD_TUNABLES,
  BotWorldModel,
  buildBotWorld,
  buildPulseHazard,
  computeThreatPressure,
  farthestSpawnRegion,
  predictIncomingFire,
  resolveLifecycleState,
  spawnRegionCandidates,
} from './worldModel';
import {
  bullet,
  enemy,
  boss,
  makeSnapshot,
  makeThrusterSnapshot,
  DEFAULT_THRUSTER_CONFIG,
  mineral,
} from './testFixtures';
import { COMPETENT_BOT_CONTENT } from './competent/content';
import { enemyHazardKey, trackHazardVelocities } from './hazardVelocity';
import { createBotMemory } from './memory';

describe('buildBotWorld', () => {
  it('partitions live enemies from asteroids and excludes dead ones', () => {
    const world = buildBotWorld(
      makeSnapshot({
        enemies: [
          enemy(100, 100, 'scout', true),
          enemy(200, 200, 'asteroid', true),
          enemy(300, 300, 'scout', false),
        ],
      }),
    );

    expect(world.liveEnemies.map((e) => e.archetype)).toEqual(['scout']);
    expect(world.liveAsteroids.map((e) => e.archetype)).toEqual(['asteroid']);
    expect(world.hazards).toHaveLength(2);
  });

  it('includes a live boss in hazards but drops a dead one', () => {
    const snapshot = makeSnapshot({
      boss: { x: 10, y: 20, alive: true, phase: 1 },
    });
    expect(buildBotWorld(snapshot).boss).toEqual(snapshot.boss);
    expect(buildBotWorld(snapshot).hazards).toContainEqual({
      x: 10,
      y: 20,
      movementClass: 'formation',
      curvature: 0,
    });

    const dead = makeSnapshot({
      boss: { x: 10, y: 20, alive: false, phase: 1 },
    });
    expect(buildBotWorld(dead).boss).toBeNull();
    expect(buildBotWorld(dead).hazards).toHaveLength(0);
  });

  it('carries minerals and drops through unchanged', () => {
    const snapshot = makeSnapshot({
      minerals: [mineral(1, 2)],
    });
    expect(buildBotWorld(snapshot).minerals).toEqual([mineral(1, 2)]);
    expect(buildBotWorld(snapshot).drops).toEqual([]);
  });

  it('computes nearest live non-asteroid enemy distance', () => {
    const world = buildBotWorld(
      makeSnapshot({
        player: { x: 400, y: 300, vx: 0, vy: 0 },
        enemies: [
          enemy(400, 200, 'scout', true), // 100 px
          enemy(400, 290, 'asteroid', true), // ignored (asteroid)
        ],
      }),
    );
    expect(world.nearestEnemyDistance).toBeCloseTo(100);
  });

  it('measures nearest enemy distance on the torus (AH-0MVT2W10L003VV1U)', () => {
    const world = buildBotWorld(
      makeSnapshot({
        player: { x: 100, y: 270, vx: 0, vy: 0 },
        // 800 px away on the raw line, but 160 px away across the left seam.
        enemies: [enemy(900, 270, 'scout', true)],
      }),
    );
    expect(world.nearestEnemyDistance).toBeCloseTo(160, 6);
  });

  it('judges a bounded enemy on its raw route and carries the flag on the hazard (AH-0MXROBKRU0035UDM)', () => {
    const snapshot = makeSnapshot({
      player: { x: 100, y: 270, vx: 0, vy: 0 },
      enemies: [enemy(900, 270, 'march', true)],
    });
    const world = buildBotWorld(snapshot, undefined, COMPETENT_BOT_CONTENT);
    expect(world.hazards[0].wrapAware).toBe(false);
    expect(world.nearestEnemyDistance).toBeCloseTo(800, 6);
  });

  it('returns Infinity when there is no live enemy and no player', () => {
    expect(buildBotWorld(makeSnapshot()).nearestEnemyDistance).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(
      buildBotWorld(makeSnapshot({ player: null })).nearestEnemyDistance,
    ).toBe(Number.POSITIVE_INFINITY);
  });

  it('derives wave pressure from the active timed wave', () => {
    expect(
      buildBotWorld(
        makeSnapshot({
          wave: { active: true, timeRemaining: 5, timeLimit: 10 },
        }),
      ).wavePressure,
    ).toBeCloseTo(0.5);
    expect(
      buildBotWorld(
        makeSnapshot({
          wave: { active: false, timeRemaining: 0, timeLimit: 10 },
        }),
      ).wavePressure,
    ).toBe(0);
    expect(
      buildBotWorld(
        makeSnapshot({
          wave: { active: true, timeRemaining: 0, timeLimit: 10 },
        }),
      ).wavePressure,
    ).toBe(1);
  });

  it('BotWorldModel.observe matches the pure builder', () => {
    const snapshot = makeSnapshot({ minerals: [mineral(3, 4)] });
    expect(new BotWorldModel().observe(snapshot)).toEqual(
      buildBotWorld(snapshot),
    );
  });

  it('carries the live thruster config on BotWorld.player unchanged (AH-0MV85WFWD0029DL7)', () => {
    const snapshot = makeThrusterSnapshot(DEFAULT_THRUSTER_CONFIG, {
      player: { x: 400, y: 300, vx: 175, vy: 0 },
    });

    const world = buildBotWorld(snapshot);

    // No re-derivation: the decision layer receives the exact snapshot player.
    expect(world.player).toEqual(snapshot.player);
    expect(world.player!.thruster).toEqual(DEFAULT_THRUSTER_CONFIG);
  });
});

/**
 * Enemy threat pressure (AH-0MWXMI93200916Z7 · AC3).
 *
 * The signal is a content-`threat`-weighted count of the live screen (plus a
 * boss term), independent of the wave clock. These cases pin the empty screen,
 * neutral and strong archetypes, the boss term, saturation/monotonicity, the
 * asteroid partition and wave independence.
 */
describe('threat pressure (AH-0MWXMI93200916Z7)', () => {
  const player = { x: 480, y: 270, vx: 0, vy: 0 };
  const content = COMPETENT_BOT_CONTENT;
  const worldOf = (enemies = [] as ReturnType<typeof enemy>[], extra: Parameters<typeof makeSnapshot>[0] = {}) =>
    buildBotWorld(
      makeSnapshot({ player, enemies, ...extra }),
      undefined,
      content,
    );

  it('is zero on an empty screen', () => {
    expect(worldOf().threatPressure).toBe(0);
  });

  it('rises with neutral-threat enemies up to saturation', () => {
    const one = worldOf([enemy(200, 200, 'scout')]).threatPressure;
    const two = worldOf([
      enemy(200, 200, 'scout'),
      enemy(300, 200, 'scout'),
    ]).threatPressure;
    const four = worldOf([
      enemy(200, 200, 'scout'),
      enemy(300, 200, 'scout'),
      enemy(400, 200, 'scout'),
      enemy(500, 200, 'scout'),
    ]).threatPressure;
    expect(one).toBeCloseTo(1 / 6);
    expect(two).toBeCloseTo(2 / 6);
    expect(four).toBeCloseTo(4 / 6);
    expect(one).toBeLessThan(two);
    expect(two).toBeLessThan(four);
  });

  it('weighs strong archetypes above neutral ones at equal count', () => {
    const scouts = worldOf([
      enemy(200, 200, 'scout'),
      enemy(300, 200, 'scout'),
    ]).threatPressure;
    const tanks = worldOf([
      enemy(200, 200, 'tank'),
      enemy(300, 200, 'tank'),
    ]).threatPressure;
    // tank threat 1.4, scout threat 1.0 (COMPETENT_BOT_CONTENT).
    expect(tanks).toBeGreaterThan(scouts);
  });

  it('saturates rather than exceeding 1 for a heavy screen', () => {
    const tanks = Array.from({ length: 10 }, (_, i) =>
      enemy(100 + i * 20, 200, 'tank'),
    );
    expect(worldOf(tanks).threatPressure).toBe(1);
  });

  it('adds a live boss as its own term and ignores a dead one', () => {
    const live = worldOf([], { boss: { x: 480, y: 100, alive: true, phase: 1 } });
    const dead = worldOf([], { boss: { x: 480, y: 100, alive: false, phase: 1 } });
    expect(live.threatPressure).toBe(1);
    expect(dead.threatPressure).toBe(0);
  });

  it('excludes asteroids from the threat-weighted screen', () => {
    const asteroids = Array.from({ length: 6 }, (_, i) =>
      enemy(100 + i * 20, 200, 'asteroid'),
    );
    expect(worldOf(asteroids).threatPressure).toBe(0);
  });

  it('is independent of the wave clock', () => {
    const enemies = [enemy(200, 200, 'scout'), enemy(300, 200, 'scout')];
    const early = worldOf(enemies, {
      wave: { active: true, timeRemaining: 100, timeLimit: 100 },
    });
    const late = worldOf(enemies, {
      wave: { active: true, timeRemaining: 5, timeLimit: 100 },
    });
    expect(early.threatPressure).toBeCloseTo(late.threatPressure);
    expect(late.wavePressure).toBeGreaterThan(early.wavePressure);
  });

  it('is a pure function of its inputs', () => {
    const enemies = [enemy(200, 200, 'diver')];
    const a = computeThreatPressure(
      enemies,
      null,
      content,
      BOT_WORLD_TUNABLES,
    );
    const b = computeThreatPressure(
      enemies,
      null,
      content,
      BOT_WORLD_TUNABLES,
    );
    expect(a).toBe(b);
  });
});

describe('predictIncomingFire', () => {
  const player = { x: 400, y: 300, vx: 0, vy: 0 };

  it('classifies a bullet aimed straight at the player', () => {
    const snapshot = makeSnapshot({
      player,
      enemyBullets: [bullet(400, 250, 0, 100)],
    });
    const [threat] = predictIncomingFire(snapshot);

    expect(threat.closing).toBe(true);
    expect(threat.threatens).toBe(true);
    expect(threat.timeToClosest).toBeCloseTo(0.5);
    expect(threat.closestDistance).toBeCloseTo(0);
  });

  it('does not flag a receding, distant bullet as a threat', () => {
    const snapshot = makeSnapshot({
      player,
      enemyBullets: [bullet(400, 100, 0, -100)],
    });
    const [threat] = predictIncomingFire(snapshot);

    expect(threat.closing).toBe(false);
    expect(threat.threatens).toBe(false);
  });

  it('flags a shot already inside the threat radius even when receding', () => {
    const snapshot = makeSnapshot({
      player,
      enemyBullets: [bullet(400, 250, 100, 0)],
    });
    const [threat] = predictIncomingFire(snapshot);

    // The shot is currently 50 px away (inside the 55 px threat radius) but
    // travelling right, away from the ship's line — a reactive threat.
    expect(threat.closing).toBe(false);
    expect(threat.threatens).toBe(true);
  });

  it('accounts for player motion: a dodge changes the predicted hit', () => {
    const stationary = makeSnapshot({
      player: { x: 100, y: 100, vx: 0, vy: 0 },
      enemyBullets: [bullet(100, 0, 0, 200)],
    });
    const dodging = makeSnapshot({
      player: { x: 100, y: 100, vx: 200, vy: 0 },
      enemyBullets: [bullet(100, 0, 0, 200)],
    });

    const [hit] = predictIncomingFire(stationary);
    const [miss] = predictIncomingFire(dodging);

    expect(hit.threatens).toBe(true);
    expect(hit.closestDistance).toBeCloseTo(0);
    expect(miss.threatens).toBe(false);
    expect(miss.closestDistance).toBeGreaterThan(
      BOT_WORLD_TUNABLES.threatRadius,
    );
  });

  it('models a fire-tell shot as an estimated shot at the player', () => {
    const snapshot = makeSnapshot({
      player,
      enemies: [enemy(400, 100, 'scout', true, true)],
    });
    const [threat] = predictIncomingFire(snapshot);

    expect(threat.threatens).toBe(true);
    expect(threat.closing).toBe(true);
    expect(threat.velocity).toEqual({
      x: 0,
      y: BOT_WORLD_TUNABLES.assumedBulletSpeed,
    });
  });

  it('ignores enemies that are not inside a fire tell', () => {
    const snapshot = makeSnapshot({
      player,
      enemies: [enemy(400, 100, 'scout', true, false)],
    });
    expect(predictIncomingFire(snapshot)).toHaveLength(0);
  });

  it('returns nothing when there is no player', () => {
    const snapshot = makeSnapshot({
      player: null,
      enemyBullets: [bullet(400, 250, 0, 100)],
    });
    expect(predictIncomingFire(snapshot)).toHaveLength(0);
  });

  it('honours a tunable horizon', () => {
    const snapshot = makeSnapshot({
      player,
      enemyBullets: [bullet(400, 250, 0, 100)],
    });
    const [threat] = predictIncomingFire(snapshot, { horizon: 0.1 });
    expect(threat.timeToClosest).toBeCloseTo(0.1);
  });

  it('classifies a shot arriving across a seam as threatening (AH-0MVT2W2D9002BOHO)', () => {
    // Player just inside the left edge; a bullet just outside the right edge
    // travelling right will wrap and cross the player. On the raw line it is
    // 940 px to the right and receding; on the torus it is 20 px away and
    // closing.
    const seamPlayer = { x: 10, y: 300, vx: 0, vy: 0 };
    const snapshot = makeSnapshot({
      player: seamPlayer,
      enemyBullets: [bullet(950, 300, 100, 0)],
    });
    const [threat] = predictIncomingFire(snapshot);

    // The raw-line view would miss it entirely.
    expect(Math.hypot(950 - seamPlayer.x, 300 - seamPlayer.y)).toBe(940);

    expect(threat.closing).toBe(true);
    expect(threat.threatens).toBe(true);
    expect(threat.closestDistance).toBeCloseTo(0, 6);
    expect(threat.timeToClosest).toBeCloseTo(0.2, 6);
  });

  it('classifies a same-side shot exactly as the raw model did (regression)', () => {
    // Own-side geometry: raw and wrapped agree, so the prediction is unchanged.
    const snapshot = makeSnapshot({
      player: { x: 400, y: 300, vx: 0, vy: 0 },
      enemyBullets: [bullet(400, 250, 0, 100)],
    });
    const [threat] = predictIncomingFire(snapshot);
    expect(threat.timeToClosest).toBeCloseTo(0.5);
    expect(threat.closestDistance).toBeCloseTo(0);
    expect(threat.threatens).toBe(true);
  });

  it('models a fire tell that will fire across the seam', () => {
    // Enemy just outside the right edge, player just inside the left edge: the
    // tell aims across the seam (rightwards), not along the raw leftward line.
    const snapshot = makeSnapshot({
      player: { x: 10, y: 300, vx: 0, vy: 0 },
      enemies: [enemy(950, 300, 'scout', true, true)],
    });
    const [threat] = predictIncomingFire(snapshot);
    expect(threat.velocity.x).toBeGreaterThan(0);
    expect(threat.closing).toBe(true);
    expect(threat.threatens).toBe(true);
  });
});

describe('buildBotWorld — hazard movement class (AH-0MWM0C6OW006G5SE)', () => {
  it('carries the resolved movement class on every enemy hazard', () => {
    const world = buildBotWorld(
      makeSnapshot({
        enemies: [
          enemy(100, 100, 'scout', true),
          enemy(200, 200, 'diver', true),
          enemy(300, 300, 'ghost-chase', true),
          enemy(400, 400, 'raider', true),
          enemy(500, 500, 'asteroid', true),
        ],
      }),
    );

    expect(world.hazards.map((hazard) => hazard.movementClass)).toEqual([
      'formation',
      'diver',
      'chaser',
      'patroller',
      'roamer',
    ]);
  });

  it('falls back to roamer for an unknown archetype', () => {
    const world = buildBotWorld(
      makeSnapshot({ enemies: [enemy(1, 2, 'brand-new-archetype', true)] }),
    );
    expect(world.hazards[0].movementClass).toBe('roamer');
  });

  it('carries the class the snapshot already resolved', () => {
    const resolved = {
      ...enemy(1, 2, 'gym-only-hazard', true),
      movementClass: 'diver' as const,
    };
    const world = buildBotWorld(makeSnapshot({ enemies: [resolved] }));
    expect(world.hazards[0].movementClass).toBe('diver');
  });

  it('resolves the boss hazard to formation', () => {
    const world = buildBotWorld(
      makeSnapshot({ boss: { x: 10, y: 20, alive: true, phase: 1 } }),
    );
    expect(world.hazards).toHaveLength(1);
    expect(world.hazards[0].movementClass).toBe('formation');
  });
});

describe('hazard curvature (AH-0MWM0C7ZR001YJRE · AC3)', () => {
  it('carries the fitted turn rate onto the hazard point', () => {
    const snapshot = makeSnapshot({
      enemies: [{ ...enemy(100, 100, 'ghost-chase'), id: 1 }],
    });
    const world = buildBotWorld(
      snapshot,
      undefined,
      undefined,
      new Map([[enemyHazardKey(1), { x: 120, y: 0, curvature: 1.5 }]]),
    );
    expect(world.hazards[0].curvature).toBe(1.5);
    expect(world.hazards[0].vx).toBe(120);
    expect(world.hazards[0].vy).toBe(0);
  });

  it('reports zero curvature for a straight-line hazard and without a motion estimate', () => {
    const snapshot = makeSnapshot({
      enemies: [{ ...enemy(1, 2), id: 1 }],
    });
    // No motion lookup at all: stationary/positional behaviour, curvature 0.
    expect(buildBotWorld(snapshot).hazards[0].curvature).toBe(0);
    // A straight-line estimate: velocity present, curvature exactly 0.
    const straight = buildBotWorld(
      snapshot,
      undefined,
      undefined,
      new Map([[enemyHazardKey(1), { x: 120, y: 0, curvature: 0 }]]),
    );
    expect(straight.hazards[0].curvature).toBe(0);
    expect(straight.hazards[0].vx).toBe(120);
  });

  it('reports zero curvature for a cold-start and a stationary hazard through the tracker', () => {
    const memory = createBotMemory();
    const snapshot = makeSnapshot({ enemies: [{ ...enemy(300, 200), id: 1 }] });
    // Cold start: the tracker has no history yet.
    const cold = buildBotWorld(
      snapshot,
      undefined,
      undefined,
      trackHazardVelocities(memory, snapshot, 1 / 60),
    );
    expect(cold.hazards[0].curvature).toBe(0);

    // Two more stationary ticks: the window is full but there is no turn.
    memory.ticks += 1;
    trackHazardVelocities(memory, snapshot, 1 / 60);
    memory.ticks += 1;
    const stationary = buildBotWorld(
      snapshot,
      undefined,
      undefined,
      trackHazardVelocities(memory, snapshot, 1 / 60),
    );
    expect(stationary.hazards[0].curvature).toBe(0);
  });
});

// ── Boss pulse-ring hazard (AH-0MX2HTNV3004IKEV · AC3) ─────────────

describe('boss pulse-ring hazard (AH-0MX2HTNV3004IKEV AC3)', () => {
  const PLAYER = { x: 480, y: 270, vx: 0, vy: 0 };
  const HORIZON = BOT_WORLD_TUNABLES.horizon;

  /** A snapshot with a live boss carrying the supplied pulse ring. */
  function pulseSnapshot(pulse: {
    x: number;
    y: number;
    radius: number;
    speed: number;
    harmful: boolean;
  }, bossPhase = 3) {
    return makeSnapshot({
      player: PLAYER,
      boss: { ...boss(pulse.x, pulse.y, bossPhase), pulse },
    });
  }

  it('returns null when no pulse wave is in flight', () => {
    const world = buildBotWorld(
      makeSnapshot({ player: PLAYER, boss: boss(680, 270) }),
    );
    expect(world.pulse).toBeNull();
  });

  it('classifies a harmful ring crossing the ship as threatening', () => {
    // Centre 100 px left of the ship, radius 90 growing at 300 px/s: the front
    // reaches the ship in ~0.033 s, well inside the look-ahead horizon.
    const world = buildBotWorld(
      pulseSnapshot({ x: 380, y: 270, radius: 90, speed: 300, harmful: true }),
    );
    expect(world.pulse).not.toBeNull();
    expect(world.pulse!.outside).toBe(true);
    expect(world.pulse!.threatens).toBe(true);
    expect(world.pulse!.timeToFront).toBeCloseTo((100 - 90) / 300, 6);
  });

  it('classifies the same crossing ring as harmless when the flag is off (shipped visual-only ring)', () => {
    const world = buildBotWorld(
      pulseSnapshot({ x: 380, y: 270, radius: 90, speed: 300, harmful: false }),
    );
    expect(world.pulse).not.toBeNull();
    expect(world.pulse!.harmful).toBe(false);
    expect(world.pulse!.threatens).toBe(false);
  });

  it('does not threaten a ring the ship is already inside', () => {
    const world = buildBotWorld(
      pulseSnapshot({ x: 380, y: 270, radius: 150, speed: 300, harmful: true }),
    );
    expect(world.pulse!.outside).toBe(false);
    expect(world.pulse!.threatens).toBe(false);
  });

  it('does not threaten a harmful front beyond the look-ahead horizon', () => {
    const world = buildBotWorld(
      pulseSnapshot({ x: 10, y: 270, radius: 50, speed: 300, harmful: true }),
    );
    expect(world.pulse!.timeToFront).toBeGreaterThan(HORIZON);
    expect(world.pulse!.threatens).toBe(false);
  });

  it('carries the centre, radius and growth on the classified hazard', () => {
    const world = buildBotWorld(
      pulseSnapshot({ x: 400, y: 250, radius: 60, speed: 220, harmful: true }),
    );
    expect(world.pulse).toMatchObject({
      x: 400,
      y: 250,
      radius: 60,
      speed: 220,
      harmful: true,
    });
  });

  it('is a pure function of the snapshot and tunables', () => {
    const snapshot = pulseSnapshot({
      x: 380,
      y: 270,
      radius: 90,
      speed: 300,
      harmful: true,
    });
    expect(buildPulseHazard(snapshot, BOT_WORLD_TUNABLES)).toEqual(
      buildPulseHazard(snapshot, BOT_WORLD_TUNABLES),
    );
    expect(buildPulseHazard(makeSnapshot({ player: PLAYER }), BOT_WORLD_TUNABLES)).toBeNull();
  });
});

describe('run-lifecycle state (AH-0MX8U1UHA008Y0OQ)', () => {
  it('reports no lifecycle when the source has no wave at all', () => {
    // The headless skirmish and older gym fixtures report `wave: null`; the
    // posture must keep the pre-change centre drift there.
    const state = resolveLifecycleState(makeSnapshot({ wave: null }));
    expect(state).toEqual({
      reported: false,
      waveActive: false,
      waveTimeRemaining: 0,
      spawning: false,
      gap: false,
    });
  });

  it('flags the inter-wave / transition gap when the wave clock is stopped', () => {
    const state = resolveLifecycleState(
      makeSnapshot({
        wave: { active: false, timeRemaining: 0, timeLimit: 30 },
      }),
    );
    expect(state.reported).toBe(true);
    expect(state.waveActive).toBe(false);
    expect(state.gap).toBe(true);
  });

  it('flags the spawn window while the wave is running but enemies are growing', () => {
    const state = resolveLifecycleState(
      makeSnapshot({
        wave: {
          active: true,
          timeRemaining: 25,
          timeLimit: 30,
          spawning: true,
        },
      }),
    );
    expect(state.spawning).toBe(true);
    expect(state.waveTimeRemaining).toBe(25);
    expect(state.gap).toBe(true);
  });

  it('is not a gap during an ordinary running wave', () => {
    const world = buildBotWorld(
      makeSnapshot({
        wave: { active: true, timeRemaining: 20, timeLimit: 30 },
      }),
    );
    expect(world.lifecycle).toEqual({
      reported: true,
      waveActive: true,
      waveTimeRemaining: 20,
      spawning: false,
      gap: false,
    });
  });
});

describe('next spawn region estimate (AH-0MX8U1UHA008Y0OQ)', () => {
  it('samples the four quadrant centres in a fixed order', () => {
    expect(spawnRegionCandidates(960, 540)).toEqual([
      { x: 240, y: 135 },
      { x: 720, y: 135 },
      { x: 240, y: 405 },
      { x: 720, y: 405 },
    ]);
  });

  it('picks the quadrant with the greatest clearance from the ship', () => {
    // Ship in the top-left quadrant: the portal rule puts the next wave in the
    // farthest region, which is the bottom-right quadrant centre.
    expect(farthestSpawnRegion({ x: 240, y: 135 }, { width: 960, height: 540 }))
      .toEqual({ x: 720, y: 405 });
    expect(farthestSpawnRegion({ x: 720, y: 405 }, { width: 960, height: 540 }))
      .toEqual({ x: 240, y: 135 });
  });

  it('is deterministic and seam-aware (ties resolve to the first candidate)', () => {
    // Dead centre: every quadrant centre is equally wrapped-distant, so the
    // fixed candidate order decides.
    const centre = farthestSpawnRegion({ x: 480, y: 270 }, { width: 960, height: 540 });
    expect(centre).toEqual({ x: 240, y: 135 });
    expect(
      farthestSpawnRegion({ x: 480, y: 270 }, { width: 960, height: 540 }),
    ).toEqual(centre);
    // A ship hugging the left seam is farthest from the right-hand quadrants.
    const acrossSeam = farthestSpawnRegion(
      { x: 5, y: 250 },
      { width: 960, height: 540 },
    );
    expect(acrossSeam.x).toBe(720);
  });
});
