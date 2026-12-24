/**
 * Seeking missiles weapon slice (AH-0MXCCKIO3004O9HA, parent
 * AH-0MXBYUK0W004CJVD AC2b).
 *
 * Pins the registered `seeker` weapon: a fair two-phase launch tell (≥ 500 ms),
 * a bounded-turn-rate homing missile whose lifetime is weapon-owned and finite
 * (so out-turning or outlasting it is real counterplay), hard caps on the
 * volley and on concurrent missiles, and the distinct in-flight missile
 * identity + launch SFX. The shared dispatcher reaches the weapon through its
 * dedicated `tryFireSeeker` method (implemented by the Raider's attack-run
 * gate; absent elsewhere so any archetype can still carry the weapon by
 * config).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import * as effectsModule from '../../audio/effects';
import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import {
  MAX_CONCURRENT_SEEKERS,
  MAX_SEEKERS_PER_VOLLEY,
  MAX_SEEKER_LIFETIME_SECONDS,
  MAX_SEEKER_TURN_RATE_RAD_PER_S,
  SEEKER_LIFETIME_SECONDS,
  SEEKER_TELL_MS,
  SEEKER_TURN_RATE_RAD_PER_S,
  fireEnemyWeapon,
  resolveEnemyWeapon,
  type EnemyWeaponHost,
} from '../enemyWeapons';
import {
  MIN_BULLET_TELEGRAPH_MS,
  type BulletBehaviourHandle,
} from '../../scenes/core/bulletBehaviour';
import {
  advanceWrappingBullets,
  type WrappingBullet,
} from '../../scenes/core/bulletLifecycle';

class SeekerHarnessScene extends Phaser.Scene {
  constructor() {
    super('SeekerWeaponHarness');
  }
}

interface SeekerBullet extends WrappingBullet {
  behaviour?: BulletBehaviourHandle;
  color: number;
  graphics: Phaser.GameObjects.Image;
}

const NOW = 1_000_000;
const TELL_MS = SEEKER_TELL_MS;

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
    fireInterval: 1800,
    shotProbability: 1,
    rng: () => 0,
    bulletSpeed: 150,
    bulletLifetime: 1.4,
    burstCount: 1,
    bulletColor: 0xffb347,
    bulletSize: 5,
    target: { x: 440, y: 180 },
    cadence: { lastFireTime: 0, isTelling: false, tellStartTime: 0 },
    wrapAware: true,
    ...overrides,
  };
}

describe('seeker weapon — registry, tell and launch (AH-0MXCCKIO3004O9HA)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.restoreAllMocks();
  });

  async function makeScene(): Promise<Phaser.Scene> {
    booted = await bootScene([SeekerHarnessScene]);
    return booted.scene;
  }

  it('registers seeker as an implemented homing weapon with a dedicated dispatch method', () => {
    const definition = resolveEnemyWeapon('seeker');
    expect(definition.id).toBe('seeker');
    expect(definition.implemented).toBe(true);
    expect(definition.behaviour).toBe('homing');
    expect(definition.perFrame.update).toBe('homing');
    expect(definition.perFrame.collision).toBe(true);
    expect(definition.visual).toBe('seeker');
    expect(definition.telegraph.durationMs).toBeGreaterThanOrEqual(
      MIN_BULLET_TELEGRAPH_MS,
    );
    expect(definition.telegraph.durationMs).toBe(SEEKER_TELL_MS);
    expect(definition.sfx.fire).not.toBeNull();
    expect(definition.sfx.advance).not.toBeNull();
    expect(definition.legacyMethod).toBe('tryFireSeeker');
  });

  it('telegraphs for ≥ 500 ms then launches a homing missile aimed at the live target', async () => {
    const scene = await makeScene();
    const advanceCue = vi.spyOn(effectsModule, 'playTankAdvanceCue');
    const fireCue = vi.spyOn(effectsModule, 'playScoutFireSound');
    const host = makeHost(scene);

    // Tell phase: no missile yet, advance cue plays once.
    expect(fireEnemyWeapon('seeker', host, NOW)).toHaveLength(0);
    expect(host.cadence!.isTelling).toBe(true);
    expect(advanceCue).toHaveBeenCalledTimes(1);
    expect(fireCue).not.toHaveBeenCalled();

    // Still inside the tell window: nothing launched.
    expect(fireEnemyWeapon('seeker', host, NOW + TELL_MS - 1)).toHaveLength(0);

    const bullets = fireEnemyWeapon(
      'seeker',
      host,
      NOW + TELL_MS,
    ) as SeekerBullet[];
    expect(bullets).toHaveLength(1);
    expect(host.cadence!.isTelling).toBe(false);
    expect(fireCue).toHaveBeenCalledTimes(1);

    const [missile] = bullets;
    const behaviour = missile.behaviour!;
    expect(behaviour.kind).toBe('homing');
    expect(behaviour.turnRate).toBe(SEEKER_TURN_RATE_RAD_PER_S);
    expect(behaviour.turnRate).toBeLessThanOrEqual(
      MAX_SEEKER_TURN_RATE_RAD_PER_S,
    );
    expect(missile.lifetime).toBe(SEEKER_LIFETIME_SECONDS);
    expect(missile.lifetime).toBeLessThanOrEqual(MAX_SEEKER_LIFETIME_SECONDS);
    expect(missile.color).toBe(0xffb347);
    // Aimed at the target to the right (+x).
    expect(missile.vx).toBeCloseTo(150, 6);
    expect(missile.vy).toBeCloseTo(0, 6);
    // Distinct cached-texture missile identity + launch pop metadata.
    expect(
      missile.graphics.texture.key.startsWith('bullet-missile-ffb347-5-'),
    ).toBe(true);
    expect(missile.redraw).toBeUndefined();
  });

  it('a failed probability roll consumes the cycle without entering a tell', async () => {
    const scene = await makeScene();
    let roll = 1;
    const host = makeHost(scene, { rng: () => roll });
    const advanceCue = vi.spyOn(effectsModule, 'playTankAdvanceCue');

    expect(fireEnemyWeapon('seeker', host, NOW)).toHaveLength(0);
    expect(host.cadence!.isTelling).toBe(false);
    expect(advanceCue).not.toHaveBeenCalled();

    // The cycle was consumed: a call inside the interval does nothing even
    // once the next roll would succeed.
    roll = 0;
    expect(fireEnemyWeapon('seeker', host, NOW + 100)).toHaveLength(0);
    expect(host.cadence!.isTelling).toBe(false);

    // The next cycle starts the tell, then launches.
    expect(fireEnemyWeapon('seeker', host, NOW + 1800)).toHaveLength(0);
    expect(host.cadence!.isTelling).toBe(true);
    const bullets = fireEnemyWeapon('seeker', host, NOW + 1800 + TELL_MS);
    expect(bullets).toHaveLength(1);
  });

  it('respects the existing fire gate (shootEnabled / alive)', async () => {
    const scene = await makeScene();
    const disabled = makeHost(scene, { shootEnabled: false });
    expect(fireEnemyWeapon('seeker', disabled, NOW)).toHaveLength(0);
    expect(disabled.cadence!.isTelling).toBe(false);

    const dead = makeHost(scene, { alive: false });
    expect(fireEnemyWeapon('seeker', dead, NOW)).toHaveLength(0);
    expect(dead.cadence!.isTelling).toBe(false);
  });

  it('caps one volley and clamps the bounding turn-rate / lifetime overrides', async () => {
    const scene = await makeScene();
    const host = makeHost(scene, {
      burstCount: 99,
      seekerTurnRate: 999,
      seekerLifetimeSeconds: 999,
    });
    fireEnemyWeapon('seeker', host, NOW);
    const bullets = fireEnemyWeapon(
      'seeker',
      host,
      NOW + TELL_MS,
    ) as SeekerBullet[];

    expect(bullets).toHaveLength(MAX_SEEKERS_PER_VOLLEY);
    for (const bullet of bullets) {
      expect(bullet.behaviour!.turnRate).toBe(MAX_SEEKER_TURN_RATE_RAD_PER_S);
      expect(bullet.lifetime).toBe(MAX_SEEKER_LIFETIME_SECONDS);
    }

    const tuned = makeHost(scene, {
      burstCount: 1,
      seekerTurnRate: 1.2,
      seekerLifetimeSeconds: 2.5,
    });
    fireEnemyWeapon('seeker', tuned, NOW);
    const [tunedBullet] = fireEnemyWeapon(
      'seeker',
      tuned,
      NOW + TELL_MS,
    ) as SeekerBullet[];
    expect(tunedBullet.behaviour!.turnRate).toBe(1.2);
    expect(tunedBullet.lifetime).toBe(2.5);
  });

  it('homes on the live target with a bounded turn rate and never overshoots', async () => {
    const scene = await makeScene();
    const host = makeHost(scene);
    fireEnemyWeapon('seeker', host, NOW);
    const [missile] = fireEnemyWeapon(
      'seeker',
      host,
      NOW + TELL_MS,
    ) as SeekerBullet[];

    // Target directly north of the bullet: the missile starts east.
    const north = {
      x: missile.graphics.x,
      y: missile.graphics.y - 100,
    };
    advanceWrappingBullets([missile], 0.1, GAME_WIDTH, GAME_HEIGHT, undefined, north);
    const turnRate = SEEKER_TURN_RATE_RAD_PER_S;
    expect(Math.atan2(missile.vy, missile.vx)).toBeCloseTo(-turnRate * 0.1, 6);
    expect(Math.hypot(missile.vx, missile.vy)).toBeCloseTo(150, 6);
    expect(missile.graphics.x).toBeGreaterThan(240);

    // Moving the target to the opposite side cannot flip the heading any
    // faster than the bounded turn rate (out-turning is real counterplay).
    const before = Math.atan2(missile.vy, missile.vx);
    const south = {
      x: missile.graphics.x,
      y: missile.graphics.y + 100,
    };
    advanceWrappingBullets([missile], 0.1, GAME_WIDTH, GAME_HEIGHT, undefined, south);
    const after = Math.atan2(missile.vy, missile.vx);
    // It turned further toward the south target, by at most the bounded step.
    expect(after).toBeGreaterThan(before - 1e-9);
    expect(after - before).toBeLessThanOrEqual(turnRate * 0.1 + 1e-6);

    // A target within the turn budget is reached exactly, never overshot.
    const freshHost = makeHost(scene);
    fireEnemyWeapon('seeker', freshHost, NOW + 20_000);
    const [fresh] = fireEnemyWeapon(
      'seeker',
      freshHost,
      NOW + 20_000 + TELL_MS,
    ) as SeekerBullet[];
    advanceWrappingBullets(
      [fresh],
      1,
      GAME_WIDTH,
      GAME_HEIGHT,
      undefined,
      { x: fresh.graphics.x, y: fresh.graphics.y - 10 },
    );
    expect(Math.atan2(fresh.vy, fresh.vx)).toBeCloseTo(-Math.PI / 2, 6);
  });

  it('expires harmlessly once the bounded lifetime elapses (outlasting it)', async () => {
    const scene = await makeScene();
    const host = makeHost(scene);
    fireEnemyWeapon('seeker', host, NOW);
    const bullets = fireEnemyWeapon(
      'seeker',
      host,
      NOW + TELL_MS,
    ) as SeekerBullet[];
    const [missile] = bullets;
    const destroySpy = vi.spyOn(missile.graphics, 'destroy');

    advanceWrappingBullets(
      bullets,
      SEEKER_LIFETIME_SECONDS - 0.01,
      GAME_WIDTH,
      GAME_HEIGHT,
      undefined,
      { x: missile.graphics.x + 100, y: missile.graphics.y },
    );
    expect(bullets).toHaveLength(1);

    advanceWrappingBullets(
      bullets,
      0.02,
      GAME_WIDTH,
      GAME_HEIGHT,
      undefined,
      { x: missile.graphics.x + 100, y: missile.graphics.y },
    );
    expect(bullets).toHaveLength(0);
    expect(destroySpy).toHaveBeenCalled();
  });

  it('hard-caps concurrent missiles per scene, freeing slots once the lifetime elapses', async () => {
    const scene = await makeScene();
    const host = makeHost(scene, {
      fireInterval: 0,
      burstCount: 99,
      shotProbability: 1,
    });

    const spawned: SeekerBullet[] = [];
    for (let cycle = 0; cycle < 4; cycle += 1) {
      const tellAt = NOW + cycle * 1000;
      expect(fireEnemyWeapon('seeker', host, tellAt)).toHaveLength(0);
      spawned.push(
        ...(fireEnemyWeapon('seeker', host, tellAt + TELL_MS) as SeekerBullet[]),
      );
    }
    expect(spawned).toHaveLength(MAX_CONCURRENT_SEEKERS);
    expect(MAX_CONCURRENT_SEEKERS).toBeGreaterThanOrEqual(
      MAX_SEEKERS_PER_VOLLEY * 2,
    );

    // Once the earlier missiles would have expired, the budget frees again.
    const laterTell = NOW + 10_000;
    expect(fireEnemyWeapon('seeker', host, laterTell)).toHaveLength(0);
    const later = fireEnemyWeapon(
      'seeker',
      host,
      laterTell + TELL_MS,
    ) as SeekerBullet[];
    expect(later).toHaveLength(MAX_SEEKERS_PER_VOLLEY);
  });
});
