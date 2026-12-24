/**
 * Minefield weapon slice (AH-0MXCCKHYY004C4PR, parent AH-0MXBYUK0W004CJVD AC2a).
 *
 * Pins the registered `minefield` weapon: a fair two-phase deploy tell
 * (≥ 500 ms), a hard-capped downward mine fan, weapon-owned linger lifetime,
 * the shared `mine` per-frame behaviour (arm delay + proximity trigger) and
 * the readable armed-state pulse. The shared dispatcher must reach the weapon
 * through its dedicated legacy method (no entity class implements a mine-fire
 * body), so any archetype can carry it via config.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import * as effectsModule from '../../audio/effects';
import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import {
  MAX_MINES_PER_VOLLEY,
  MINE_ARM_DELAY_MS,
  MINE_LINGER_SECONDS,
  MINE_TRIGGER_RADIUS_PX,
  fireEnemyWeapon,
  resolveEnemyWeapon,
  type EnemyWeaponHost,
} from '../enemyWeapons';
import type { BulletBehaviourHandle } from '../../scenes/core/bulletBehaviour';
import { MIN_BULLET_TELEGRAPH_MS } from '../../scenes/core/bulletBehaviour';
import {
  advanceWrappingBullets,
  type WrappingBullet,
} from '../../scenes/core/bulletLifecycle';

class MineHarnessScene extends Phaser.Scene {
  constructor() {
    super('MinefieldWeaponHarness');
  }
}

interface MineBullet extends WrappingBullet {
  behaviour?: BulletBehaviourHandle;
  color: number;
  graphics: Phaser.GameObjects.Image;
}

const NOW = 1_000_000;
const TELL_MS = 600;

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
    fireInterval: 2600,
    shotProbability: 1,
    rng: () => 0,
    bulletSpeed: 110,
    bulletLifetime: 1.5,
    burstCount: 3,
    bulletColor: 0xff5544,
    bulletSize: 5,
    target: { x: 240, y: 420 },
    cadence: { lastFireTime: 0, isTelling: false, tellStartTime: 0 },
    wrapAware: true,
    ...overrides,
  };
}

describe('minefield weapon — registry, tell and deployment (AH-0MXCCKHYY004C4PR)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.restoreAllMocks();
  });

  async function makeScene(): Promise<Phaser.Scene> {
    booted = await bootScene([MineHarnessScene]);
    return booted.scene;
  }

  it('registers minefield as an implemented mine weapon with a dedicated dispatch method', () => {
    const definition = resolveEnemyWeapon('minefield');
    expect(definition.id).toBe('minefield');
    expect(definition.implemented).toBe(true);
    expect(definition.behaviour).toBe('mine');
    expect(definition.visual).toBe('mine');
    expect(definition.telegraph.durationMs).toBeGreaterThanOrEqual(
      MIN_BULLET_TELEGRAPH_MS,
    );
    expect(definition.sfx.fire).not.toBeNull();
    expect(definition.sfx.advance).not.toBeNull();
    // No entity class implements a mine-fire body: the dedicated method name
    // is deliberately absent so the shared dispatcher fires `construct`.
    expect(definition.legacyMethod).toBe('tryFireMinefield');
  });

  it('telegraphs for ≥ 500 ms, then deploys a capped downward mine fan', async () => {
    const scene = await makeScene();
    const advanceCue = vi.spyOn(effectsModule, 'playTankAdvanceCue');
    const fireCue = vi.spyOn(effectsModule, 'playDiverFireSound');
    const host = makeHost(scene, { burstCount: 99 });

    // Tell phase: no mine yet, advance cue plays once.
    expect(fireEnemyWeapon('minefield', host, NOW)).toHaveLength(0);
    expect(host.cadence!.isTelling).toBe(true);
    expect(advanceCue).toHaveBeenCalledTimes(1);

    // Still inside the tell window: nothing deployed.
    expect(fireEnemyWeapon('minefield', host, NOW + TELL_MS - 1)).toHaveLength(0);

    const bullets = fireEnemyWeapon('minefield', host, NOW + TELL_MS) as MineBullet[];
    expect(bullets).toHaveLength(MAX_MINES_PER_VOLLEY);
    expect(host.cadence!.isTelling).toBe(false);
    expect(fireCue).toHaveBeenCalledTimes(1);

    for (const bullet of bullets) {
      const behaviour = bullet.behaviour!;
      expect(behaviour.kind).toBe('mine');
      expect(behaviour.armed).toBe(false);
      expect(behaviour.triggered).toBe(false);
      expect(behaviour.armDelayMs).toBe(MINE_ARM_DELAY_MS);
      expect(behaviour.armDelayMs).toBeGreaterThanOrEqual(
        MIN_BULLET_TELEGRAPH_MS,
      );
      expect(behaviour.triggerRadius).toBe(MINE_TRIGGER_RADIUS_PX);
      expect(bullet.lifetime).toBe(MINE_LINGER_SECONDS);
      expect(bullet.color).toBe(0xff5544);
      expect(bullet.redraw).toBeTypeOf('function');
      expect(bullet.graphics.texture.key.startsWith('bullet-mine-ff5544-5-')).toBe(
        true,
      );
      // Downward fan: every mine drifts away from the enemy (vy > 0) and
      // the fan spreads left/centre/right.
      expect(bullet.vy).toBeGreaterThan(0);
    }
    expect(bullets[0].vx).toBeGreaterThan(0);
    expect(bullets[1].vx).toBeCloseTo(0, 6);
    expect(bullets[2].vx).toBeLessThan(0);
  });

  it('a failed probability roll consumes the cycle without entering a tell', async () => {
    const scene = await makeScene();
    let roll = 1;
    const host = makeHost(scene, { rng: () => roll });
    const advanceCue = vi.spyOn(effectsModule, 'playTankAdvanceCue');

    expect(fireEnemyWeapon('minefield', host, NOW)).toHaveLength(0);
    expect(host.cadence!.isTelling).toBe(false);
    expect(advanceCue).not.toHaveBeenCalled();

    // The cycle was consumed: a call inside the interval does nothing even
    // once the next roll would succeed.
    roll = 0;
    expect(fireEnemyWeapon('minefield', host, NOW + 100)).toHaveLength(0);
    expect(host.cadence!.isTelling).toBe(false);

    // The next cycle starts the tell, then deploys.
    expect(fireEnemyWeapon('minefield', host, NOW + 2600)).toHaveLength(0);
    expect(host.cadence!.isTelling).toBe(true);
    const bullets = fireEnemyWeapon('minefield', host, NOW + 2600 + TELL_MS);
    expect(bullets).toHaveLength(3);
  });

  it('clamps host overrides to the fair telegraph floor and honours linger/radius overrides', async () => {
    const scene = await makeScene();
    const host = makeHost(scene, {
      burstCount: 1,
      mineArmDelayMs: 100,
      mineTriggerRadius: 72,
      mineLingerSeconds: 2.5,
    });
    fireEnemyWeapon('minefield', host, NOW);
    const [bullet] = fireEnemyWeapon('minefield', host, NOW + TELL_MS) as MineBullet[];

    expect(bullet.behaviour!.armDelayMs).toBe(MIN_BULLET_TELEGRAPH_MS);
    expect(bullet.behaviour!.triggerRadius).toBe(72);
    expect(bullet.lifetime).toBe(2.5);
  });

  it('arms after the delay, triggers on armed proximity and reads differently when armed', async () => {
    const scene = await makeScene();
    const host = makeHost(scene, { burstCount: 1 });
    fireEnemyWeapon('minefield', host, NOW);
    const [mine] = fireEnemyWeapon('minefield', host, NOW + TELL_MS) as MineBullet[];
    const behaviour = mine.behaviour!;

    // Unarmed: far target keeps it harmless; the redraw shows the dim arming
    // blink.
    const far = { x: mine.graphics.x + 400, y: mine.graphics.y };
    advanceWrappingBullets([mine], 0.3, GAME_WIDTH, GAME_HEIGHT, undefined, far);
    expect(behaviour.armed).toBe(false);
    expect(behaviour.triggered).toBe(false);
    const unarmedAlpha = mine.graphics.alpha;

    // Arm delay elapses → armed, still not triggered; the pulse is brighter.
    advanceWrappingBullets([mine], 0.4, GAME_WIDTH, GAME_HEIGHT, undefined, far);
    expect(behaviour.armed).toBe(true);
    expect(behaviour.triggered).toBe(false);
    const armedAlpha = mine.graphics.alpha;
    expect(armedAlpha).toBeGreaterThan(unarmedAlpha);

    // Target enters the trigger radius: latches triggered/live.
    advanceWrappingBullets(
      [mine],
      0.01,
      GAME_WIDTH,
      GAME_HEIGHT,
      undefined,
      { x: mine.graphics.x + 10, y: mine.graphics.y },
    );
    expect(behaviour.triggered).toBe(true);
    expect(behaviour.live).toBe(true);
  });

  it('expires harmlessly after the weapon-owned linger lifetime', async () => {
    const scene = await makeScene();
    const host = makeHost(scene, { burstCount: 1, mineLingerSeconds: 0.5 });
    fireEnemyWeapon('minefield', host, NOW);
    const bullets = fireEnemyWeapon('minefield', host, NOW + TELL_MS) as MineBullet[];
    const [mine] = bullets;
    const destroySpy = vi.spyOn(mine.graphics, 'destroy');

    advanceWrappingBullets(
      bullets,
      0.4,
      GAME_WIDTH,
      GAME_HEIGHT,
      undefined,
      { x: 0, y: 0 },
    );
    expect(bullets).toHaveLength(1);
    advanceWrappingBullets(
      bullets,
      0.2,
      GAME_WIDTH,
      GAME_HEIGHT,
      undefined,
      { x: 0, y: 0 },
    );
    expect(bullets).toHaveLength(0);
    expect(destroySpy).toHaveBeenCalled();
  });
});
