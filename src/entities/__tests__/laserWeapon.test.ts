/**
 * Laser beam weapon slice (AH-0MXCCKJD8007AVNT, parent AH-0MXBYUK0W004CJVD
 * AC2c).
 *
 * Pins the registered `laser` weapon: a fair charge tell (≥ 500 ms), a
 * bounded-duration stationary beam hazard drawn from the shared
 * `enemyBeamHazard` layer (damage once per activation, no wrap, expiry),
 * cooldown/duration semantics, the data-driven Phaser wiring, the distinct
 * emitter identity and the charge/fire SFX hooks.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import * as effectsModule from '../../audio/effects';
import { GAME_WIDTH } from '../../core/constants';
import {
  LASER_BEAM_LENGTH_PX,
  LASER_BEAM_WIDTH_PX,
  LASER_DURATION_MS,
  LASER_TELL_MS,
  MAX_LASER_BEAM_WIDTH_PX,
  MAX_LASER_DURATION_MS,
  fireEnemyWeapon,
  resolveEnemyWeapon,
  type EnemyWeaponHost,
} from '../enemyWeapons';
import { MIN_BULLET_TELEGRAPH_MS } from '../../scenes/core/bulletBehaviour';
import { advanceWrappingBullets } from '../../scenes/core/bulletLifecycle';
import type { EnemyBeamHazardHandle } from '../../scenes/core/enemyBeamHazard';

class LaserHarnessScene extends Phaser.Scene {
  constructor() {
    super('LaserWeaponHarness');
  }
}

interface LaserBullet {
  graphics: Phaser.GameObjects.Image;
  vx: number;
  vy: number;
  lifetime: number;
  elapsed: number;
  color: number;
  beamHazard?: EnemyBeamHazardHandle;
  redraw?: (elapsed: number) => void;
  beamVfx?: { destroyed: boolean };
}

const NOW = 1_000_000;

function makeHost(
  scene: Phaser.Scene,
  overrides: Partial<EnemyWeaponHost> = {},
): EnemyWeaponHost {
  return {
    scene,
    x: 240,
    y: 180,
    shootEnabled: true,
    alive: true,
    fireInterval: 2000,
    shotProbability: 1,
    rng: () => 0,
    bulletSpeed: 90,
    bulletLifetime: 1.75,
    burstCount: 1,
    bulletColor: 0x9b5cff,
    bulletSize: 5,
    target: { x: 440, y: 180 },
    cadence: { lastFireTime: 0, isTelling: false, tellStartTime: 0 },
    wrapAware: true,
    ...overrides,
  };
}

describe('laser weapon — registry, telegraph and beam hazard (AH-0MXCCKJD8007AVNT)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.restoreAllMocks();
  });

  async function makeScene(): Promise<Phaser.Scene> {
    booted = await bootScene([LaserHarnessScene]);
    return booted.scene;
  }

  it('registers laser as an implemented beam weapon with a fair telegraph and charge/fire SFX', () => {
    const definition = resolveEnemyWeapon('laser');
    expect(definition.id).toBe('laser');
    expect(definition.implemented).toBe(true);
    expect(definition.behaviour).toBe('beam');
    expect(definition.perFrame.update).toBe('beam');
    expect(definition.perFrame.collision).toBe(true);
    expect(definition.visual).toBe('laser');
    expect(definition.telegraph.durationMs).toBeGreaterThanOrEqual(
      MIN_BULLET_TELEGRAPH_MS,
    );
    expect(definition.telegraph.durationMs).toBe(LASER_TELL_MS);
    expect(definition.cadence.intervalMs).toBe(2062.5);
    expect(definition.sfx.fire).not.toBeNull();
    expect(definition.sfx.advance).not.toBeNull();
    expect(definition.legacyMethod).toBe('tryFireLaser');
  });

  it('spawns a telegraphed beam hazard aimed along the direct line with charge/fire cues', async () => {
    const scene = await makeScene();
    const advanceCue = vi.spyOn(effectsModule, 'playPhaserAdvanceCue');
    const fireCue = vi.spyOn(effectsModule, 'playPhaserFireSound');
    const host = makeHost(scene);

    const bullets = fireEnemyWeapon('laser', host, NOW) as unknown as LaserBullet[];
    expect(bullets).toHaveLength(1);
    expect(advanceCue).toHaveBeenCalledTimes(1);
    expect(fireCue).toHaveBeenCalledTimes(1);

    const [bullet] = bullets;
    const hazard = bullet.beamHazard!;
    expect(hazard.originX).toBe(240);
    expect(hazard.originY).toBe(180);
    // Target due right (+x).
    expect(hazard.angle).toBeCloseTo(0, 9);
    expect(hazard.length).toBe(LASER_BEAM_LENGTH_PX);
    expect(hazard.length).toBeGreaterThan(GAME_WIDTH);
    expect(hazard.width).toBe(LASER_BEAM_WIDTH_PX);
    expect(hazard.telegraphMs).toBe(LASER_TELL_MS);
    expect(hazard.durationMs).toBe(LASER_DURATION_MS);
    expect(hazard.armed).toBe(false);
    expect(hazard.live).toBe(false);
    expect(hazard.expired).toBe(false);
    expect(bullet.lifetime).toBeCloseTo(
      (LASER_TELL_MS + LASER_DURATION_MS) / 1000,
      9,
    );
    // Station-keeping marker bullet: zero velocity, distinct emitter visual.
    expect(bullet.vx).toBe(0);
    expect(bullet.vy).toBe(0);
    expect(bullet.graphics.texture.key.startsWith('bullet-spark-9b5cff-5-')).toBe(true);
    expect(bullet.redraw).toBeTypeOf('function');
  });

  it('aims directly (no wrap) even when the target is wrapped across the seam', async () => {
    const scene = await makeScene();
    const host = makeHost(scene, {
      x: 50,
      y: 100,
      target: { x: 920, y: 100 },
      wrapAware: true,
    });
    const [bullet] = fireEnemyWeapon(
      'laser',
      host,
      NOW,
    ) as unknown as LaserBullet[];
    const hazard = bullet.beamHazard!;
    // Direct bearing to the right is 0, not the torus-shortest left bearing π.
    expect(hazard.angle).toBeCloseTo(0, 9);
    expect(hazard.endX).toBeCloseTo(50 + LASER_BEAM_LENGTH_PX, 9);
    expect(hazard.endX).toBeGreaterThan(GAME_WIDTH);
  });

  it('is inert during the charge tell, live for the bounded duration, then expires (damage once)', async () => {
    const scene = await makeScene();
    const host = makeHost(scene);
    const [bullet] = fireEnemyWeapon(
      'laser',
      host,
      NOW,
    ) as unknown as LaserBullet[];
    const hazard = bullet.beamHazard!;
    const bullets = [bullet];

    // Charging: not live and cannot hit.
    advanceWrappingBullets(bullets, 0.3, GAME_WIDTH, 540, undefined, {
      x: 440,
      y: 180,
    });
    expect(hazard.armed).toBe(false);
    expect(hazard.live).toBe(false);
    expect(hazard.tryConsumeHit(440, 180, 8)).toBe(false);

    // Telegraph complete → live; target on the line takes exactly one hit.
    advanceWrappingBullets(bullets, 0.31, GAME_WIDTH, 540, undefined, {
      x: 440,
      y: 180,
    });
    expect(hazard.armed).toBe(true);
    expect(hazard.live).toBe(true);
    expect(hazard.tryConsumeHit(440, 180, 8)).toBe(true);
    expect(hazard.hitConsumed).toBe(true);
    expect(hazard.tryConsumeHit(440, 180, 8)).toBe(false);

    // Live window ends and the marker bullet expires with the hazard.
    advanceWrappingBullets(bullets, 0.35, GAME_WIDTH, 540, undefined, {
      x: 440,
      y: 180,
    });
    expect(hazard.expired).toBe(true);
    expect(hazard.live).toBe(false);
    expect(hazard.tryConsumeHit(440, 180, 8)).toBe(false);
    expect(bullets).toHaveLength(0);
  });

  it('enforces the fireInterval cooldown from activation start', async () => {
    const scene = await makeScene();
    const host = makeHost(scene, { fireInterval: 2000 });

    expect(fireEnemyWeapon('laser', host, NOW)).toHaveLength(1);
    expect(fireEnemyWeapon('laser', host, NOW + 1999)).toHaveLength(0);
    expect(fireEnemyWeapon('laser', host, NOW + 2000)).toHaveLength(1);
  });

  it('a failed probability roll consumes the cycle without spawning a beam', async () => {
    const scene = await makeScene();
    let roll = 1;
    const host = makeHost(scene, { rng: () => roll });
    const advanceCue = vi.spyOn(effectsModule, 'playPhaserAdvanceCue');

    expect(fireEnemyWeapon('laser', host, NOW)).toHaveLength(0);
    expect(advanceCue).not.toHaveBeenCalled();

    roll = 0;
    // Inside the interval: still nothing.
    expect(fireEnemyWeapon('laser', host, NOW + 100)).toHaveLength(0);
    // Next cycle starts a beam.
    expect(fireEnemyWeapon('laser', host, NOW + 2000)).toHaveLength(1);
  });

  it('respects the existing level fire gate (shootEnabled / alive)', async () => {
    const scene = await makeScene();
    const disabled = makeHost(scene, { shootEnabled: false });
    expect(fireEnemyWeapon('laser', disabled, NOW)).toHaveLength(0);

    const dead = makeHost(scene, { alive: false });
    expect(fireEnemyWeapon('laser', dead, NOW)).toHaveLength(0);
  });

  it('clamps duration, width and telegraph overrides to the fairness bounds', async () => {
    const scene = await makeScene();
    const host = makeHost(scene, {
      tellDurationMs: 100,
      laserDurationMs: 99_999,
      laserWidthPx: 99_999,
    });
    const [bullet] = fireEnemyWeapon(
      'laser',
      host,
      NOW,
    ) as unknown as LaserBullet[];
    const hazard = bullet.beamHazard!;
    expect(hazard.telegraphMs).toBe(MIN_BULLET_TELEGRAPH_MS);
    expect(hazard.durationMs).toBe(MAX_LASER_DURATION_MS);
    expect(hazard.width).toBe(MAX_LASER_BEAM_WIDTH_PX);

    const tuned = makeHost(scene, {
      tellDurationMs: 700,
      laserDurationMs: 250,
      laserWidthPx: 16,
    });
    const [tunedBullet] = fireEnemyWeapon(
      'laser',
      tuned,
      NOW,
    ) as unknown as LaserBullet[];
    expect(tunedBullet.beamHazard!.telegraphMs).toBe(700);
    expect(tunedBullet.beamHazard!.durationMs).toBe(250);
    expect(tunedBullet.beamHazard!.width).toBe(16);
  });

  it('tears the beam VFX down when the marker bullet is destroyed', async () => {
    const scene = await makeScene();
    const host = makeHost(scene);
    const [bullet] = fireEnemyWeapon(
      'laser',
      host,
      NOW,
    ) as unknown as LaserBullet[];
    expect(bullet.beamVfx).toBeDefined();
    expect(bullet.beamVfx!.destroyed).toBe(false);
    bullet.graphics.destroy();
    expect(bullet.beamVfx!.destroyed).toBe(true);
  });
});
