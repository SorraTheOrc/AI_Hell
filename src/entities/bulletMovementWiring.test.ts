/**
 * Bullet movement wiring tests (AH-0MXC4421N000KJ76).
 *
 * Proves the config surface (AC2) and seeded determinism (AC5) at the entity
 * level: SineWaver fires `sine` shots and Swooper fires `weave` shots by
 * default, any enemy can select any registered pattern through its
 * `bulletMovement` config, and the shipped straight shooters stay
 * behaviour-preserving (no movement handle ⇒ `constant`, no extra rng draw).
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, type BootedGame } from '../test/gameHarness';
import { createSeededRng } from '../core/rng';
import { advanceWrappingBullets } from '../scenes/core/bulletLifecycle';
import {
  BULLET_ACCELERATE_ID,
  BULLET_CONSTANT_ID,
  BULLET_SINE_ID,
  BULLET_WEAVE_ID,
  type BulletMovementHandle,
} from '../scenes/core/bulletMovement';
import { Scout, type ScoutBullet, type ScoutConfig } from './Scout';
import { SineWaver, type SineWaverConfig } from './SineWaver';
import { Swooper, type SwooperConfig } from './Swooper';
import { Tank } from './Tank';

class HarnessScene extends Phaser.Scene {
  constructor() {
    super('BulletMovementWiringScene');
  }
}

const OFFSET = { row: 0, col: 0 };

describe('enemy bullet movement wiring (AH-0MXC4421N000KJ76)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  /** Fires one aimed shot through the shared Scout tell/fire seam. */
  function fireAimed(entity: Scout): ScoutBullet {
    entity.shootEnabled = true;
    const t0 = 1_000_000;
    expect(entity.tryFireAimedBullet(t0)).toBeNull(); // starts the tell
    const bullet = entity.tryFireAimedBullet(t0 + 600);
    expect(bullet).not.toBeNull();
    return bullet!;
  }

  function makeSineWaver(seed: number, extra: Partial<SineWaverConfig> = {}): SineWaver {
    return new SineWaver(booted!.scene, {
      x: 100,
      y: 80,
      formationOffset: OFFSET,
      rng: createSeededRng(seed),
      ...extra,
    });
  }

  function makeSwooper(seed: number, extra: Partial<SwooperConfig> = {}): Swooper {
    return new Swooper(booted!.scene, {
      x: 100,
      y: 80,
      formationOffset: OFFSET,
      rng: createSeededRng(seed),
      ...extra,
    });
  }

  function makeScout(seed: number, extra: Partial<ScoutConfig> = {}): Scout {
    return new Scout(booted!.scene, {
      x: 100,
      y: 80,
      formationOffset: OFFSET,
      rng: createSeededRng(seed),
      ...extra,
    });
  }

  /** Advances a copy of the movement handle for `frames` at 1/60 s. */
  function trajectory(movement: BulletMovementHandle, frames = 90): number[] {
    const xs: number[] = [];
    let x = 0;
    for (let i = 0; i < frames; i++) {
      x += movement.step(1 / 60).x;
      xs.push(x);
    }
    return xs;
  }

  it('SineWaver fires a seeded `sine` bullet', async () => {
    booted = await bootScene([HarnessScene]);
    const a = makeSineWaver(7);
    const b = makeSineWaver(7);
    const c = makeSineWaver(8);

    const bulletA = fireAimed(a);
    const bulletB = fireAimed(b);
    const bulletC = fireAimed(c);

    expect(bulletA.movement?.componentId).toBe(BULLET_SINE_ID);
    expect(bulletB.movement?.componentId).toBe(BULLET_SINE_ID);
    expect(trajectory(bulletA.movement!)).toEqual(trajectory(bulletB.movement!));
    expect(trajectory(bulletA.movement!)).not.toEqual(trajectory(bulletC.movement!));

    a.destroy();
    b.destroy();
    c.destroy();
  });

  it('Swooper fires a seeded `weave` bullet', async () => {
    booted = await bootScene([HarnessScene]);
    const a = makeSwooper(13);
    const b = makeSwooper(13);

    const bulletA = fireAimed(a);
    const bulletB = fireAimed(b);

    expect(bulletA.movement?.componentId).toBe(BULLET_WEAVE_ID);
    expect(trajectory(bulletA.movement!)).toEqual(trajectory(bulletB.movement!));

    a.destroy();
    b.destroy();
  });

  it('SineWaver/Swooper accept an explicit bulletMovement override', async () => {
    booted = await bootScene([HarnessScene]);
    const waver = makeSineWaver(3, {
      bulletMovement: { pattern: BULLET_WEAVE_ID, params: { phase: 0 } },
    });
    const swooper = makeSwooper(3, {
      bulletMovement: { pattern: BULLET_SINE_ID, params: { phase: 0 } },
    });

    expect(fireAimed(waver).movement?.componentId).toBe(BULLET_WEAVE_ID);
    expect(fireAimed(swooper).movement?.componentId).toBe(BULLET_SINE_ID);

    waver.destroy();
    swooper.destroy();
  });

  it('any enemy can select a registered pattern via config (Scout weave)', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = makeScout(5, {
      bulletMovement: { pattern: BULLET_WEAVE_ID, params: { amplitude: 20 } },
    });
    const bullet = fireAimed(scout);

    expect(bullet.movement?.componentId).toBe(BULLET_WEAVE_ID);

    // The shared lifecycle actually curves the shot.
    const live = [bullet];
    for (let i = 0; i < 60; i++) advanceWrappingBullets(live, 1 / 60);
    expect(bullet.graphics.x).not.toBeCloseTo(100, 1);

    scout.destroy();
  });

  it('Scout fires the accelerating pellet (variety pass, AH-0MXCCKK16008EMUC)', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = makeScout(11);
    const bullet = fireAimed(scout);

    expect(bullet.movement?.componentId).toBe(BULLET_ACCELERATE_ID);
    const launchSpeed = Math.hypot(bullet.vx, bullet.vy);
    // The shared lifecycle advances the accelerating shot: speed increases.
    const live = [bullet];
    const start = { x: bullet.graphics.x, y: bullet.graphics.y };
    for (let i = 0; i < 60; i++) advanceWrappingBullets(live, 1 / 60);
    expect(bullet.movement?.state['speed']).toBeGreaterThan(launchSpeed);
    expect(bullet.graphics.x).not.toBe(start.x);
    expect(bullet.graphics.y).not.toBe(start.y);

    scout.destroy();
  });

  it('an explicit constant bulletMovement override keeps the straight aimed shot', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = makeScout(11, {
      bulletMovement: { pattern: BULLET_CONSTANT_ID },
    });
    const bullet = fireAimed(scout);
    expect(bullet.movement?.componentId).toBe(BULLET_CONSTANT_ID);
    scout.destroy();
  });

  it('Tank attaches the configured pattern to every shell in the burst', async () => {
    booted = await bootScene([HarnessScene]);
    const tank = new Tank(booted.scene, {
      x: 100,
      y: 80,
      formationOffset: OFFSET,
      rng: createSeededRng(9),
      burstCount: 3,
      bulletMovement: { pattern: BULLET_SINE_ID },
    });
    tank.shootEnabled = true;
    const shells = tank.tryFireRadialBurst(1_000_000);

    expect(shells).toHaveLength(3);
    for (const shell of shells) {
      expect(shell.movement?.componentId).toBe(BULLET_SINE_ID);
    }
    tank.destroy();
  });
});
