/**
 * Entity seam tests for the shared `playDestructionAudio?()` destruction audio
 * mapping (AH-0MXCCKKOS005GRWU, parent AH-0MXBYUK0W004CJVD AC4).
 *
 * Every `BaseEnemy` implements the seam through the centralised mapping, so a
 * kill in `PlayScene` or any gym resolves the same family cue with no
 * per-scene branch. The weapon-identity override is exercised through the
 * seam context; with no context the entity resolves its own archetype and
 * configured weapon.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { bootScene, BootedGame } from '../../test/gameHarness';
import * as effectsModule from '../../audio/effects';
import { Diver } from '../Diver';
import { Scout } from '../Scout';
import { Tank } from '../Tank';
import { Raider } from '../Raider';
import { PhaserEntity } from '../Phaser';

class HarnessScene extends Phaser.Scene {
  constructor() {
    super('EnemyDestructionSeamHarness');
  }
}

const OFFSET = { row: 0, col: 0 };

describe('enemy destruction audio seam (AH-0MXCCKKOS005GRWU)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.restoreAllMocks();
  });

  async function scene(): Promise<Phaser.Scene> {
    booted = await bootScene([HarnessScene]);
    return booted.scene;
  }

  it('gives every BaseEnemy subclass the shared seam', async () => {
    const s = await scene();
    for (const entity of [
      new Diver(s, { x: 10, y: 10, formationOffset: OFFSET }),
      new Scout(s, { x: 10, y: 10, formationOffset: OFFSET }),
      new Tank(s, { x: 10, y: 10, formationOffset: OFFSET }),
      new Raider(s, { x: 10, y: 10, formationOffset: OFFSET }),
      new PhaserEntity(s, { x: 10, y: 10, formationOffset: OFFSET }),
    ]) {
      expect(typeof entity.playDestructionAudio).toBe('function');
    }
  });

  it('resolves the configured archetype default when no context is supplied', async () => {
    const s = await scene();
    const diverCue = vi
      .spyOn(effectsModule, 'playDiverDestructionSound')
      .mockImplementation(() => {});
    const genericCue = vi
      .spyOn(effectsModule, 'playDestructionSound')
      .mockImplementation(() => {});

    // Built-in defaults carry the legacy `spread` weapon on the Diver, so its
    // archetype fallback selects the existing Diver cue.
    new Diver(s, { x: 10, y: 10, formationOffset: OFFSET }).playDestructionAudio();
    expect(diverCue).toHaveBeenCalledTimes(1);
    expect(genericCue).not.toHaveBeenCalled();

    new Scout(s, { x: 10, y: 10, formationOffset: OFFSET }).playDestructionAudio();
    expect(genericCue).toHaveBeenCalledTimes(1);
  });

  it('lets the resolved weapon identity select the net-new destruction families', async () => {
    const s = await scene();
    const mine = vi
      .spyOn(effectsModule, 'playMineDestructionSound')
      .mockImplementation(() => {});
    const seeker = vi
      .spyOn(effectsModule, 'playSeekerDestructionSound')
      .mockImplementation(() => {});
    const laser = vi
      .spyOn(effectsModule, 'playLaserDestructionSound')
      .mockImplementation(() => {});

    const tank = new Tank(s, { x: 10, y: 10, formationOffset: OFFSET });
    tank.playDestructionAudio({ weaponId: 'minefield' });
    tank.playDestructionAudio({ weaponId: 'seeker' });
    tank.playDestructionAudio({ weaponId: 'laser' });

    expect(mine).toHaveBeenCalledTimes(1);
    expect(seeker).toHaveBeenCalledTimes(1);
    expect(laser).toHaveBeenCalledTimes(1);
  });

  it('does not play destruction audio from destroySelf (the scene owns timing)', async () => {
    const s = await scene();
    const mine = vi
      .spyOn(effectsModule, 'playMineDestructionSound')
      .mockImplementation(() => {});
    const generic = vi
      .spyOn(effectsModule, 'playDestructionSound')
      .mockImplementation(() => {});

    const diver = new Diver(s, { x: 10, y: 10, formationOffset: OFFSET });
    diver.destroySelf();

    expect(mine).not.toHaveBeenCalled();
    expect(generic).not.toHaveBeenCalled();
  });
});
