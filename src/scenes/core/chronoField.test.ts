import { describe, expect, it, vi } from 'vitest';

import {
  NORMAL_BULLET_TIME_SCALE,
  createChronoResolverFor,
  createChronoTimeScaleResolver,
  resolveChronoTimeScale,
  type ChronoFieldSource,
} from './chronoField';

/** A bullet whose position lives on its view, like every shipped bullet. */
interface MutableFieldBullet {
  graphics: { x: number; y: number };
}

function bulletAt(x: number, y: number): MutableFieldBullet {
  return { graphics: { x, y } };
}

/** A controllable `ChronoFieldSource` double. */
function makeSource(
  scale: number,
  radius: number,
): ChronoFieldSource & {
  enemyBulletTimeScale: ReturnType<typeof vi.fn>;
  chronoFieldRadius: ReturnType<typeof vi.fn>;
} {
  return {
    enemyBulletTimeScale: vi.fn(() => scale),
    chronoFieldRadius: vi.fn(() => radius),
  };
}

describe('resolveChronoTimeScale — ship-centred inclusive membership (AH-0MWWDSB0B000XH7R)', () => {
  const SHIP_X = 100;
  const SHIP_Y = 200;
  const RADIUS = 150;
  const RADIUS_SQ = RADIUS * RADIUS;
  const SLOW = 0.75;

  function resolve(x: number, y: number): number {
    return resolveChronoTimeScale(
      bulletAt(x, y),
      SHIP_X,
      SHIP_Y,
      RADIUS_SQ,
      SLOW,
    );
  }

  it('returns the slowed scale for a bullet inside the field', () => {
    expect(resolve(SHIP_X, SHIP_Y)).toBe(SLOW);
    expect(resolve(SHIP_X + 90, SHIP_Y)).toBe(SLOW);
    expect(resolve(SHIP_X, SHIP_Y - 120)).toBe(SLOW);
    // 90² + 120² = 150² — a diagonal hit exactly on the radius.
    expect(resolve(SHIP_X + 90, SHIP_Y + 120)).toBe(SLOW);
  });

  it('returns exactly 1.0 for a bullet outside the field', () => {
    expect(resolve(SHIP_X + RADIUS + 1, SHIP_Y)).toBe(
      NORMAL_BULLET_TIME_SCALE,
    );
    expect(resolve(SHIP_X, SHIP_Y - RADIUS - 1)).toBe(
      NORMAL_BULLET_TIME_SCALE,
    );
    expect(resolve(0, 0)).toBe(1);
    expect(resolve(SHIP_X + 1000, SHIP_Y + 1000)).toBe(1);
  });

  it('counts a bullet exactly on the radius as inside (inclusive boundary)', () => {
    // Both axes and the diagonal: distance is exactly 150 px.
    expect(resolve(SHIP_X + RADIUS, SHIP_Y)).toBe(SLOW);
    expect(resolve(SHIP_X - RADIUS, SHIP_Y)).toBe(SLOW);
    expect(resolve(SHIP_X, SHIP_Y + RADIUS)).toBe(SLOW);
    expect(resolve(SHIP_X + 90, SHIP_Y - 120)).toBe(SLOW);
  });

  it('has no easing or hysteresis at the boundary', () => {
    // One pixel beyond the radius is normal immediately, and back inside is
    // slowed immediately — each call is a fresh comparison.
    expect(resolve(SHIP_X + RADIUS, SHIP_Y)).toBe(SLOW);
    expect(resolve(SHIP_X + RADIUS + 0.001, SHIP_Y)).toBe(
      NORMAL_BULLET_TIME_SCALE,
    );
    expect(resolve(SHIP_X + RADIUS, SHIP_Y)).toBe(SLOW);
    // Repeated identical calls are stable — no accumulated state.
    for (let i = 0; i < 5; i += 1) {
      expect(resolve(SHIP_X + RADIUS + 1, SHIP_Y)).toBe(1);
    }
  });

  it('re-evaluates membership from the current position every call', () => {
    const bullet = bulletAt(SHIP_X + RADIUS + 1, SHIP_Y);
    expect(resolveChronoTimeScale(bullet, SHIP_X, SHIP_Y, RADIUS_SQ, SLOW)).toBe(
      1,
    );
    // Move the same bullet inside — the very next call slows it.
    bullet.graphics = { x: SHIP_X + 10, y: SHIP_Y };
    expect(resolveChronoTimeScale(bullet, SHIP_X, SHIP_Y, RADIUS_SQ, SLOW)).toBe(
      SLOW,
    );
    // …and back outside — normal again, with no sticky scale.
    bullet.graphics = { x: SHIP_X + RADIUS + 1, y: SHIP_Y };
    expect(resolveChronoTimeScale(bullet, SHIP_X, SHIP_Y, RADIUS_SQ, SLOW)).toBe(
      1,
    );
  });

  it('is pure: it does not mutate the bullet or its view', () => {
    const bullet = bulletAt(123, 456);
    const view = bullet.graphics;
    resolveChronoTimeScale(bullet, SHIP_X, SHIP_Y, RADIUS_SQ, SLOW);
    expect(bullet.graphics).toBe(view);
    expect(view.x).toBe(123);
    expect(view.y).toBe(456);
  });
});

describe('createChronoTimeScaleResolver — per-bullet resolver for the shared seam', () => {
  it('judges each bullet in a list independently in the same pass', () => {
    const resolver = createChronoTimeScaleResolver(480, 270, 150, 0.75);
    const inside = bulletAt(480 + 100, 270);
    const outside = bulletAt(480 + 400, 270);
    const boundary = bulletAt(480 - 150, 270);

    expect(resolver(inside)).toBe(0.75);
    expect(resolver(outside)).toBe(1);
    expect(resolver(boundary)).toBe(0.75);
    // Calling one bullet never changes another's outcome.
    expect(resolver(inside)).toBe(0.75);
    expect(resolver(outside)).toBe(1);
  });

  it('composes multiplicatively with an outer time scale', () => {
    const dt = 0.1;
    const outerWorldScale = 0.25; // e.g. the teleport beat
    const resolver = createChronoTimeScaleResolver(480, 270, 150, 0.75);

    const insideStep = dt * outerWorldScale * resolver(bulletAt(500, 270));
    const outsideStep = dt * outerWorldScale * resolver(bulletAt(900, 270));

    expect(insideStep).toBeCloseTo(dt * outerWorldScale * 0.75, 12);
    expect(outsideStep).toBeCloseTo(dt * outerWorldScale, 12);
  });

  it('captures the ship position once, so mid-frame moves cannot split a frame', () => {
    const ship = { x: 100, y: 100 };
    // 0.625 is the shipped Chrono scale at the upgrade cap
    // (AH-0MWWDSA6P003RILE); the fixture never uses the removed 0.5 axis.
    const SHIPPED_CAP_SCALE = 0.625;
    const resolver = createChronoTimeScaleResolver(
      ship.x,
      ship.y,
      150,
      SHIPPED_CAP_SCALE,
    );
    const bullet = bulletAt(100 + 149, 100);

    expect(resolver(bullet)).toBe(SHIPPED_CAP_SCALE);
    // The caller's ship object may move after the resolver is built; the
    // frame's bullets must still be judged against the captured position.
    ship.x = 900;
    expect(resolver(bullet)).toBe(SHIPPED_CAP_SCALE);
  });
});

describe('createChronoResolverFor — scene wiring helper (AH-0MWWDSB0B000XH7R)', () => {
  const ship = { x: 480, y: 270 };

  it('returns undefined when there is no live ship', () => {
    const source = makeSource(0.75, 150);
    expect(createChronoResolverFor(source, null)).toBeUndefined();
    // The uniform path must not pay for a radius lookup either.
    expect(source.enemyBulletTimeScale).not.toHaveBeenCalled();
    expect(source.chronoFieldRadius).not.toHaveBeenCalled();
  });

  it('returns undefined on the inactive fast path (scale 1, no radius read)', () => {
    const source = makeSource(1, 150);
    expect(createChronoResolverFor(source, ship)).toBeUndefined();
    expect(source.chronoFieldRadius).not.toHaveBeenCalled();
  });

  it('builds a resolver from the registry radius and scale while active', () => {
    const source = makeSource(0.625, 300);
    const resolver = createChronoResolverFor(source, ship);
    expect(resolver).toBeTypeOf('function');
    expect(source.enemyBulletTimeScale).toHaveBeenCalledTimes(1);
    expect(source.chronoFieldRadius).toHaveBeenCalledTimes(1);

    // Radius 300: 200 px inside, 400 px outside, exactly 300 px is inside.
    expect(resolver!(bulletAt(ship.x + 200, ship.y))).toBe(0.625);
    expect(resolver!(bulletAt(ship.x + 400, ship.y))).toBe(1);
    expect(resolver!(bulletAt(ship.x + 300, ship.y))).toBe(0.625);
  });
});
