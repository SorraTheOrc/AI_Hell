/**
 * Bullet movement-component tests (AH-0MXC4421N000KJ76).
 *
 * The refactor makes a projectile's path a shared `MovementComponent`
 * (the same pure, seeded `step(state, dt)` contract enemy movement uses)
 * consumed by the one shared bullet lifecycle. These tests pin:
 *
 * - the registry (`constant`, `weave`, `sine`; fail-loud unknown pattern);
 * - the `constant` component is bit-identical to the old `vx * dt`
 *   integration and draws no rng (behaviour-preservation, AC3);
 * - `weave` and `sine` curve deterministically from a seeded phase (AC5),
 *   preserve the launch heading/speed, and are proven to cross to the
 *   player's side of the arena through the shared lifecycle (AC2);
 * - wrap, lifetime expiry and the final shrink window are unchanged for a
 *   patterned bullet (AC3);
 * - the lifecycle drives both a game-shaped and a gym-shaped bullet through
 *   the same component seam (AC4).
 *
 * No Phaser boot: the lifecycle is structural and the views are plain doubles.
 */

import { describe, expect, it, vi } from 'vitest';

import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import { createSeededRng } from '../../core/rng';
import {
  BULLET_ACCELERATE_ID,
  BULLET_ACCELERATE_ACCELERATION_PX_S2,
  BULLET_CONSTANT_ID,
  BULLET_MOVEMENT_PATTERN_IDS,
  BULLET_MOVEMENT_REGISTRY,
  BULLET_SINE_ID,
  BULLET_WEAVE_ID,
  BULLET_WEAVE_AMPLITUDE_PX,
  BULLET_WEAVE_FREQUENCY_RAD_PER_SECOND,
  BULLET_SINE_AMPLITUDE_RAD,
  BULLET_SINE_FREQUENCY_RAD_PER_SECOND,
  createBulletMovement,
  type BulletMovementHandle,
  type BulletMovementSpec,
} from './bulletMovement';
import {
  advanceWrappingBullets,
  type BulletView,
  type WrappingBullet,
} from './bulletLifecycle';

/** Minimal plain `BulletView` double (no Phaser needed). */
class PlainView implements BulletView {
  x: number;
  y: number;
  scale = 1;
  destroyed = false;

  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  setScale(value: number): void {
    this.scale = value;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

function makeBullet(
  x: number,
  y: number,
  vx: number,
  vy: number,
  lifetime = 10,
  extra: Partial<WrappingBullet> = {},
): WrappingBullet {
  return {
    graphics: new PlainView(x, y),
    vx,
    vy,
    lifetime,
    elapsed: 0,
    ...extra,
  };
}

/** Total distance travelled from the launch point (unwrapped). */
function pathOf(
  movement: BulletMovementHandle,
  dt: number,
  frames: number,
): { xs: number[]; ys: number[] } {
  let x = 0;
  let y = 0;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < frames; i++) {
    const delta = movement.step(dt);
    x += delta.x;
    y += delta.y;
    xs.push(x);
    ys.push(y);
  }
  return { xs, ys };
}

describe('bullet movement registry', () => {
  it('registers constant, weave, sine and accelerate', () => {
    expect(BULLET_MOVEMENT_PATTERN_IDS).toEqual([
      BULLET_CONSTANT_ID,
      BULLET_WEAVE_ID,
      BULLET_SINE_ID,
      BULLET_ACCELERATE_ID,
    ]);
    for (const id of BULLET_MOVEMENT_PATTERN_IDS) {
      expect(BULLET_MOVEMENT_REGISTRY.get(id)?.id).toBe(id);
    }
  });

  it('fails loud for an unregistered pattern', () => {
    expect(() =>
      createBulletMovement({ pattern: 'not-a-pattern' }, { vx: 1, vy: 0 }),
    ).toThrow(/not-a-pattern/);
  });

  it('defaults to constant when no spec is supplied', () => {
    const movement = createBulletMovement(undefined, { vx: 30, vy: -20 });
    expect(movement.componentId).toBe(BULLET_CONSTANT_ID);
    const delta = movement.step(0.5);
    expect(delta.x).toBe(15);
    expect(delta.y).toBe(-10);
  });
});

describe('constant bullet movement (AC3 behaviour preservation)', () => {
  it('returns exactly vx * dt, vy * dt', () => {
    const movement = createBulletMovement(
      { pattern: BULLET_CONSTANT_ID },
      { vx: 123.5, vy: -77.25 },
    );
    const delta = movement.step(0.016);
    expect(delta.x).toBe(123.5 * 0.016);
    expect(delta.y).toBe(-77.25 * 0.016);
  });

  it('never draws from the rng', () => {
    const rng = vi.fn(() => 0.42);
    createBulletMovement({ pattern: BULLET_CONSTANT_ID }, { vx: 10, vy: 0 }, rng);
    expect(rng).not.toHaveBeenCalled();
  });

  it('through the lifecycle is bit-identical to the old vx/vy integration', () => {
    const bullet = makeBullet(100, 200, 50, -30, 3);
    advanceWrappingBullets([bullet], 0.5);
    expect(bullet.graphics.x).toBeCloseTo(125, 10);
    expect(bullet.graphics.y).toBeCloseTo(185, 10);
    expect(bullet.elapsed).toBeCloseTo(0.5, 10);
  });
});

describe('weave bullet movement', () => {
  const spec: BulletMovementSpec = {
    pattern: BULLET_WEAVE_ID,
    params: { amplitude: 40, frequency: 6 },
  };

  it('is deterministic for a seeded rng and varies with the seed', () => {
    const a = createBulletMovement(spec, { vx: 0, vy: 100 }, createSeededRng(7));
    const b = createBulletMovement(spec, { vx: 0, vy: 100 }, createSeededRng(7));
    const c = createBulletMovement(spec, { vx: 0, vy: 100 }, createSeededRng(8));

    const pathA = pathOf(a, 1 / 60, 120);
    const pathB = pathOf(b, 1 / 60, 120);
    const pathC = pathOf(c, 1 / 60, 120);

    expect(pathA).toEqual(pathB);
    expect(pathA.xs).not.toEqual(pathC.xs);
  });

  it('seeds the phase from the rng when params.phase is omitted (one draw)', () => {
    const rng = vi.fn(() => 0.25);
    createBulletMovement(spec, { vx: 0, vy: 100 }, rng);
    expect(rng).toHaveBeenCalledTimes(1);
  });

  it('does not draw the rng when an explicit phase is configured', () => {
    const rng = vi.fn(() => 0.25);
    createBulletMovement(
      { pattern: BULLET_WEAVE_ID, params: { phase: 0.3 } },
      { vx: 0, vy: 100 },
      rng,
    );
    expect(rng).not.toHaveBeenCalled();
  });

  it('travels forward at launch speed and deviates laterally within the amplitude band', () => {
    const movement = createBulletMovement(spec, { vx: 0, vy: 100 }, createSeededRng(3));
    const path = pathOf(movement, 1 / 60, 240);

    // Forward progress down the launch heading is exactly speed * t.
    expect(path.ys[239]).toBeCloseTo(100 * (240 / 60), 6);
    // Lateral displacement weaves but stays bounded by 2 × amplitude.
    const maxLateral = Math.max(...path.xs.map((x) => Math.abs(x)));
    expect(maxLateral).toBeGreaterThan(1);
    expect(maxLateral).toBeLessThanOrEqual(2 * 40 + 1e-6);
  });

  it('starts on the launch line (no first-frame lateral jump)', () => {
    // Heading straight down: x is the lateral axis. The weave's lateral
    // displacement grows smoothly from 0 (amplitude·(sin phase − sin phase₀)),
    // so a tiny first step moves only a proportional O(dt) distance laterally —
    // never an instantaneous offset jump.
    const movement = createBulletMovement(spec, { vx: 0, vy: 100 }, createSeededRng(5));
    const delta = movement.step(1e-6);
    expect(Math.abs(delta.x)).toBeLessThan(1e-3);
    expect(delta.y).toBeGreaterThan(0);
  });

  it('uses the documented default amplitude/frequency when params are omitted', () => {
    const movement = createBulletMovement(
      { pattern: BULLET_WEAVE_ID },
      { vx: 0, vy: 100 },
      createSeededRng(11),
    );
    expect(movement.state['amplitude']).toBe(BULLET_WEAVE_AMPLITUDE_PX);
    expect(movement.state['frequency']).toBe(BULLET_WEAVE_FREQUENCY_RAD_PER_SECOND);
  });
});

describe('sine bullet movement', () => {
  const spec: BulletMovementSpec = {
    pattern: BULLET_SINE_ID,
    params: { amplitude: 0.5, frequency: 5 },
  };

  it('is deterministic for a seeded rng and varies with the seed', () => {
    const a = createBulletMovement(spec, { vx: 0, vy: 100 }, createSeededRng(21));
    const b = createBulletMovement(spec, { vx: 0, vy: 100 }, createSeededRng(21));
    const c = createBulletMovement(spec, { vx: 0, vy: 100 }, createSeededRng(22));

    const pathA = pathOf(a, 1 / 60, 120);
    const pathB = pathOf(b, 1 / 60, 120);
    const pathC = pathOf(c, 1 / 60, 120);

    expect(pathA).toEqual(pathB);
    expect(pathA.xs).not.toEqual(pathC.xs);
  });

  it('keeps the launch speed and heading at t = 0, then curves', () => {
    const movement = createBulletMovement(spec, { vx: 100, vy: 0 }, createSeededRng(9));
    // Every step has constant magnitude (speed * dt).
    for (let i = 0; i < 60; i++) {
      const delta = movement.step(1 / 60);
      expect(Math.hypot(delta.x, delta.y)).toBeCloseTo(100 * (1 / 60), 6);
    }
    // Starts along the launch heading (first tiny step).
    const fresh = createBulletMovement(spec, { vx: 100, vy: 0 }, createSeededRng(9));
    const first = fresh.step(1e-6);
    expect(Math.abs(Math.atan2(first.y, first.x))).toBeLessThan(1e-4);

    const path = pathOf(movement, 1 / 60, 240);
    expect(Math.max(...path.ys.map((y) => Math.abs(y)))).toBeGreaterThan(1);
  });

  it('uses the documented default amplitude/frequency when params are omitted', () => {
    const movement = createBulletMovement(
      { pattern: BULLET_SINE_ID },
      { vx: 0, vy: 100 },
      createSeededRng(13),
    );
    expect(movement.state['amplitude']).toBe(BULLET_SINE_AMPLITUDE_RAD);
    expect(movement.state['frequency']).toBe(BULLET_SINE_FREQUENCY_RAD_PER_SECOND);
  });
});

describe('accelerate bullet movement (AH-0MXCCKK16008EMUC variety pass)', () => {
  const spec: BulletMovementSpec = {
    pattern: BULLET_ACCELERATE_ID,
    params: { acceleration: 60, maxSpeed: 180 },
  };

  it('keeps the launch heading and ramps speed up to the configured ceiling', () => {
    const movement = createBulletMovement(spec, { vx: 0, vy: 90 });
    // Launch speed is the initial step; the first step is already faster.
    const first = movement.step(1 / 60);
    expect(first.x).toBeCloseTo(0, 6);
    expect(first.y).toBeGreaterThan(90 / 60);

    // Every step moves further along the launch heading than the last ...
    let previousDistance = Math.hypot(first.x, first.y);
    let lastDistance = previousDistance;
    for (let i = 0; i < 240; i++) {
      const delta = movement.step(1 / 60);
      expect(delta.x).toBeCloseTo(0, 6);
      expect(delta.y).toBeGreaterThan(0);
      const distance = Math.hypot(delta.x, delta.y);
      expect(distance).toBeGreaterThanOrEqual(previousDistance - 1e-9);
      previousDistance = distance;
      lastDistance = distance;
    }
    // Bounded by the speed ceiling (no unbounded runaway).
    expect(lastDistance).toBeLessThanOrEqual((180 / 60) + 1e-6);
    expect(movement.state['speed']).toBeLessThanOrEqual(180 + 1e-6);
  });

  it('is deterministic and draws no rng (straight launch heading, no phase)', () => {
    const rng = vi.fn(() => 0.42);
    const a = createBulletMovement(spec, { vx: 50, vy: 0 }, rng);
    const b = createBulletMovement(spec, { vx: 50, vy: 0 }, rng);
    expect(rng).not.toHaveBeenCalled();
    for (let i = 0; i < 30; i++) {
      expect(a.step(1 / 60)).toEqual(b.step(1 / 60));
    }
  });

  it('uses the documented default acceleration and launch × 2 ceiling', () => {
    const movement = createBulletMovement(
      { pattern: BULLET_ACCELERATE_ID },
      { vx: 30, vy: 40 },
    );
    expect(movement.state['acceleration']).toBe(
      BULLET_ACCELERATE_ACCELERATION_PX_S2,
    );
    expect(movement.state['maxSpeed']).toBe(100);
  });
});

describe('shared lifecycle consumes the bullet movement component (AC1–AC4)', () => {
  /** Steps a bullet through the shared lifecycle for `seconds` at 60 FPS. */
  function run(bullet: WrappingBullet, seconds: number): void {
    const frames = Math.round(seconds * 60);
    for (let i = 0; i < frames; i++) {
      advanceWrappingBullets([bullet], 1 / 60);
    }
  }

  it('a bullet with no movement handle lazily uses constant and keeps straight motion', () => {
    const bullet = makeBullet(480, 60, 0, 120, 5);
    run(bullet, 1);
    expect(bullet.movement?.componentId).toBe(BULLET_CONSTANT_ID);
    expect(bullet.graphics.x).toBeCloseTo(480, 6);
    expect(bullet.graphics.y).toBeCloseTo(180, 6);
  });

  for (const pattern of [BULLET_WEAVE_ID, BULLET_SINE_ID] as const) {
    it(`a seeded ${pattern} enemy bullet reaches the player's side of the arena and curves`, () => {
      const startX = GAME_WIDTH / 2;
      const startY = 40;
      const movement = createBulletMovement(
        { pattern, params: { amplitude: pattern === 'weave' ? 30 : 0.5, frequency: 5 } },
        { vx: 0, vy: 160 },
        createSeededRng(4),
      );
      const bullet = makeBullet(startX, startY, 0, 160, 2.6, { movement });

      run(bullet, 2.5);

      // Reached the player's side (lower half of the arena).
      expect(bullet.graphics.y).toBeGreaterThan(GAME_HEIGHT / 2);
      // Curved away from the straight launch line.
      expect(Math.abs(bullet.graphics.x - startX)).toBeGreaterThan(1);
      // Still on screen (four-edge wrap kept it inside the playfield).
      expect(bullet.graphics.x).toBeGreaterThanOrEqual(0);
      expect(bullet.graphics.x).toBeLessThan(GAME_WIDTH);
      expect(bullet.graphics.y).toBeGreaterThanOrEqual(0);
      expect(bullet.graphics.y).toBeLessThan(GAME_HEIGHT);
    });

    it(`a ${pattern} bullet keeps wrap, lifetime expiry and the fade window (AC3)`, () => {
      const movement = createBulletMovement(
        { pattern },
        { vx: 0, vy: 120 },
        createSeededRng(2),
      );
      const bullet = makeBullet(480, 100, 0, 120, 1.0, { movement });
      const live = [bullet];

      // Deep in the last-20 % fade window (0.9 s) — alive, scaled down.
      advanceWrappingBullets(live, 0.9);
      expect(live).toContain(bullet);
      expect(bullet.graphics.scale).toBeLessThan(1);
      expect(bullet.graphics.scale).toBeGreaterThan(0);

      // Past lifetime — destroyed and spliced out.
      advanceWrappingBullets(live, 0.2);
      expect(live).toHaveLength(0);
      expect((bullet.graphics as PlainView).destroyed).toBe(true);
    });
  }

  it('defaults deterministically for a plain bullet that only sets movementPattern', () => {
    const a = makeBullet(480, 100, 0, 120, 5, { movementPattern: BULLET_WEAVE_ID });
    const b = makeBullet(480, 100, 0, 120, 5, { movementPattern: BULLET_WEAVE_ID });
    run(a, 1);
    run(b, 1);
    expect(a.movement?.componentId).toBe(BULLET_WEAVE_ID);
    expect(a.graphics.x).toBe(b.graphics.x);
    expect(a.graphics.y).toBe(b.graphics.y);
    expect(a.graphics.x).not.toBeCloseTo(480, 3);
  });

  it('fails loud when a bullet sets an unregistered movementPattern', () => {
    const bullet = makeBullet(480, 100, 0, 120, 5, { movementPattern: 'nope' });
    expect(() => advanceWrappingBullets([bullet], 1 / 60)).toThrow(/nope/);
  });

  it('game-shaped and gym-shaped bullets follow the identical path (AC4)', () => {
    // PlayScene's bullet and a gym's `FormationSceneBullet` both flow through
    // `advanceWrappingBullets`; same launch + same seeded pattern ⇒ same path.
    const makeGameBullet = (): WrappingBullet => ({
      graphics: new PlainView(100, 80),
      vx: 40,
      vy: 120,
      lifetime: 3,
      elapsed: 0,
      redraw: undefined,
      movement: createBulletMovement(
        { pattern: BULLET_WEAVE_ID, params: { amplitude: 20, frequency: 4 } },
        { vx: 40, vy: 120 },
        createSeededRng(17),
      ),
    });
    const makeGymBullet = (): WrappingBullet => ({
      graphics: new PlainView(100, 80),
      vx: 40,
      vy: 120,
      lifetime: 3,
      elapsed: 0,
      movement: createBulletMovement(
        { pattern: BULLET_WEAVE_ID, params: { amplitude: 20, frequency: 4 } },
        { vx: 40, vy: 120 },
        createSeededRng(17),
      ),
    });

    const gameBullet = makeGameBullet();
    const gymBullet = makeGymBullet();
    run(gameBullet, 1.2);
    run(gymBullet, 1.2);

    expect(gymBullet.graphics.x).toBe(gameBullet.graphics.x);
    expect(gymBullet.graphics.y).toBe(gameBullet.graphics.y);
    expect(gymBullet.elapsed).toBe(gameBullet.elapsed);
  });
});
