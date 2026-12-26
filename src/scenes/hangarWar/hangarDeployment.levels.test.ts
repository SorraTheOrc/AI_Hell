/**
 * Hangar buy-to-upgrade: every priced ladder step raises the **deployed run**.
 *
 * Regression guard for AH-0MWKV6F26008X1T3 (the first bought permanent level
 * bought nothing). The hangar ladder used to record the base level `1` on the
 * first purchase while an unupgraded kind already deployed at `1`, so the first
 * 100-mineral step was inert. The fix starts the curve at the base: a kind with
 * no bought row is priced and raised from level `1`, so the first purchase
 * records `2` and
 *
 *   `buyHangarUpgrade` → `buildHangarDeployment` → `applyHangarWarDeployment`
 *
 * raises `Player.getWeaponLevels()` / `getPowerUpLevels()` by exactly one per
 * purchase, all the way to `MAX_PERMANENT_LEVEL`.
 *
 * Everything runs through the shipped seams (the real purchase rule, the real
 * launch-data builder and the real permanent-grant path), so the assertion is
 * about what the run actually flies, not about a re-derived number.
 *
 * @module src/scenes/hangarWar/hangarDeployment.levels.test
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene } from '../../test/gameHarness';
import type { HangarWarPayload } from '../../core/hangarWar/types';
import {
  MAX_PERMANENT_LEVEL,
  consumeDeployedShip,
  resolveActiveLoadout,
} from '../../core/hangarWar/hangarEconomy';
import {
  buyHangarUpgrade,
  createDefaultPayload,
} from '../../core/hangarWar/hangarWarStore';
import { EffectsRegistry } from '../../powerups/effects';
import { Player } from '../../entities/Player';
import {
  applyHangarWarDeployment,
  buildHangarDeployment,
  readHangarWarDeployment,
} from './hangarDeployment';
import { MAX_LEVEL } from '../../core/GameState';

/** A bare scene: the player entity only needs a display list to attach to. */
class BareScene extends Phaser.Scene {
  constructor() {
    super({ key: 'HangarDeploymentLevelsScene' });
  }

  create(): void {
    // Empty on purpose.
  }
}

describe('hangar deployment permanent levels — every purchase is effective (AH-0MWKV6F26008X1T3)', () => {
  let booted: Phaser.Game | null = null;

  afterEach(() => {
    booted?.destroy(true);
    booted = null;
  });

  /**
   * A funded war whose fleet fields its starting weapon — the state a player
   * buys an upgrade and then deploys from.
   */
  function fieldedWar(): HangarWarPayload {
    const payload = createDefaultPayload(11);
    payload.hangar.bankedMinerals = 5_000;
    payload.hangar.bankedCores = 20;
    // Model the legacy `spread` starter explicitly (parent AH-0MWW69GDL002OQV6):
    // `spread` is the war's starter and owned, so the level ladder below
    // upgrades it from the base.
    payload.hangar.unlockedWeapons = ['spread'];
    payload.hangar.starterWeaponId = 'spread';
    payload.hangar.activeLoadout = {
      ...payload.hangar.activeLoadout,
      startingWeapons: ['spread'],
    };
    return payload;
  }

  /**
   * Deploys `payload` onto a fresh player through the shipped launch-data and
   * grant seams, returning what the run can read back.
   */
  async function deployFresh(payload: HangarWarPayload): Promise<{
    player: Player;
    weaponLevels: ReadonlyArray<{ id: string; level: number }>;
  }> {
    const { game, scene } = await bootScene([BareScene]);
    booted = game;
    const player = new Player(scene, { x: 0, y: 0 });
    scene.add.existing(player);
    const registry = new EffectsRegistry(player.getPowerUpLevelStore());

    const deployment = buildHangarDeployment(payload);
    applyHangarWarDeployment(
      { getPlayer: () => player, getEffectsRegistry: () => registry },
      deployment,
    );
    return { player, weaponLevels: deployment.weaponLevels };
  }

  it('raises the deployed weapon level by exactly one per purchase, from the base', async () => {
    const hangarLevel = async (payload: HangarWarPayload): Promise<number> => {
      const { player } = await deployFresh(payload);
      const row = player.getWeaponLevels().find((entry) => entry.id === 'spread');
      expect(row, 'spread must be deployed permanently').toBeDefined();
      return row!.level;
    };

    // The unupgraded fleet already flies the weapon at base level 1: no bought
    // row, no extra grant.
    const base = await deployFresh(fieldedWar());
    expect(base.weaponLevels).toEqual([{ id: 'spread', level: 1 }]);
    expect(base.player.getWeaponLevels()).toEqual([{ id: 'spread', level: 1 }]);

    let payload = fieldedWar();
    let previous = 1;
    // Every purchase on the ladder must move the deployed run on by exactly one
    // — the first one included. Four purchases reach the shared ceiling.
    for (let step = 1; step < MAX_PERMANENT_LEVEL; step += 1) {
      const bought = buyHangarUpgrade(payload, 'spread', { ringIndex: 1 });
      expect(bought.ok, `purchase ${step}`).toBe(true);
      payload = bought.payload;

      const level = await hangarLevel(payload);
      expect(level, `purchase ${step} must raise the deployed level`).toBe(
        previous + 1,
      );
      previous = level;
    }
    expect(previous).toBe(MAX_PERMANENT_LEVEL);

    // At the ceiling there is no step left to sell.
    const capped = buyHangarUpgrade(payload, 'spread', { ringIndex: 1 });
    expect(capped.ok).toBe(false);
    expect(capped.reason).toBe('capped');
  });

  it('raises the deployed power-up level by exactly one per purchase', async () => {
    const owned = fieldedWar();
    // A power-up level row is both its ownership record and its current level.
    owned.hangar.powerUpLevels = [{ id: 'bomb', level: 1 }];

    const base = await deployFresh(owned);
    expect(base.player.getPowerUpLevels()).toEqual([{ id: 'bomb', level: 1 }]);

    const bought = buyHangarUpgrade(owned, 'bomb', { ringIndex: 1 });
    expect(bought.ok).toBe(true);
    // The first purchase records base + 1, not the base again.
    expect(bought.payload.hangar.powerUpLevels).toEqual([
      { id: 'bomb', level: 2 },
    ]);

    const upgraded = await deployFresh(bought.payload);
    expect(upgraded.player.getPowerUpLevels()).toEqual([
      { id: 'bomb', level: 2 },
    ]);
    // No temporary stack is opened by a purchase or a deploy grant.
    expect(upgraded.player.getTempPowerUpIds()).toEqual([]);
  });

  /**
   * A war that flew a levelled `wave_laser` and lost it: the sortie spends the
   * weapon (ownership leaves the set) but its bought level row survives.
   */
  function lostLevelledLaser(): HangarWarPayload {
    const payload = createDefaultPayload(11);
    payload.hangar.bankedMinerals = 5_000;
    payload.hangar.bankedCores = 20;
    payload.hangar.unlockedWeapons = ['spread', 'wave_laser'];
    payload.hangar.weaponLevels = [
      { id: 'wave_laser', level: 3 },
      { id: 'spread', level: 1 },
    ];
    payload.hangar.activeLoadout = {
      startingWeapons: ['wave_laser'],
      modifiers: [],
    };
    const consumed = consumeDeployedShip(payload.hangar, {
      hullId: payload.hangar.activeHull,
      startingWeapons: ['wave_laser'],
      modifiers: [],
    });
    return { ...payload, hangar: consumed };
  }

  /**
   * Re-fits `wave_laser` for the next sortie. A plan is bought **once**; its
   * build is re-fitted each sortie by the separate equip action (child
   * AH-0MX7OU0OA002NAGQ). This fixture models that re-fit's **effect** — the
   * surviving plan re-owns the build and flies it again at its retained level.
   */
  function refitLaser(payload: HangarWarPayload): HangarWarPayload {
    const hangar = payload.hangar;
    return {
      ...payload,
      hangar: {
        ...hangar,
        unlockedWeapons: hangar.unlockedWeapons.includes('wave_laser')
          ? hangar.unlockedWeapons
          : [...hangar.unlockedWeapons, 'wave_laser'],
        activeLoadout: {
          ...hangar.activeLoadout,
          startingWeapons: hangar.activeLoadout.startingWeapons.includes(
            'wave_laser',
          )
            ? hangar.activeLoadout.startingWeapons
            : [...hangar.activeLoadout.startingWeapons, 'wave_laser'],
        },
      },
    };
  }

  it('deploys a re-fitted weapon at its retained permanent level (AC2)', async () => {
    const payload = refitLaser(lostLevelledLaser());

    // Re-fitting re-owns the build (the plan is what survived the sortie), and
    // the loadout resolves it again.
    expect(payload.hangar.unlockedWeapons).toContain('wave_laser');
    expect(resolveActiveLoadout(payload.hangar).startingWeapons).toContain(
      'wave_laser',
    );

    // The shipped launch-data seam carries the retained level ...
    const deployment = buildHangarDeployment(payload);
    expect(deployment.weaponLevels).toContainEqual({
      id: 'wave_laser',
      level: 3,
    });

    // ... and the real grant path puts it on the run at level 3.
    const { player } = await deployFresh(payload);
    expect(
      player.getWeaponLevels().find((row) => row.id === 'wave_laser')?.level,
    ).toBe(3);
  });

  it('never installs a consumed id whose level row survives (AH-0MWWGH60O008WG8Y)', async () => {
    const payload = lostLevelledLaser();
    // A stale persisted selection still names the spent weapon.
    payload.hangar.activeLoadout.startingWeapons = ['wave_laser'];

    // Ownership is the sole authority: the retained row is not installed by
    // the loadout resolver or the deployment, and the run is never granted it.
    expect(resolveActiveLoadout(payload.hangar).startingWeapons).not.toContain(
      'wave_laser',
    );
    const deployment = buildHangarDeployment(payload);
    expect(deployment.startingWeapons).not.toContain('wave_laser');
    expect(deployment.weaponLevels.some((row) => row.id === 'wave_laser')).toBe(
      false,
    );

    const { player } = await deployFresh(payload);
    expect(player.getWeaponLevels().some((row) => row.id === 'wave_laser')).toBe(
      false,
    );
  });

  it('the launch-data reader keeps a grant-raised level above the purchase ceiling (AH-0MXWT7FDM000Q2DH)', () => {
    // A hex-grant repeat raises the level above the purchase ladder
    // (MAX_PERMANENT_LEVEL); the deployment's launch-data reader shares the
    // economy normaliser, so the row survives the boundary at the storage
    // bound (the campaign MAX_LEVEL) instead of clamping back to 5.
    const payload = fieldedWar();
    payload.hangar.weaponLevels = [{ id: 'spread', level: 7 }];

    const deployment = buildHangarDeployment(payload);
    // The launch data crosses a scene boundary: read it back the way the
    // shipped path does (a serialised `hangarWar` scene-start value).
    const reloaded = readHangarWarDeployment(
      JSON.parse(JSON.stringify(deployment)),
    );
    expect(reloaded).not.toBeNull();
    expect(
      reloaded!.weaponLevels.find((row) => row.id === 'spread')?.level,
    ).toBe(7);

    // ... and a corrupt launch-data row still clamps down to MAX_LEVEL.
    const corrupt = readHangarWarDeployment({
      ...JSON.parse(JSON.stringify(deployment)),
      weaponLevels: [{ id: 'spread', level: MAX_LEVEL + 5 }],
    });
    expect(
      corrupt!.weaponLevels.find((row) => row.id === 'spread')?.level,
    ).toBe(MAX_LEVEL);
  });
});
