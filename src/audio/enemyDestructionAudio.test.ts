/**
 * Unit tests for the centralised enemy destruction audio mapping
 * (AH-0MXCCKKOS005GRWU, parent AH-0MXBYUK0W004CJVD AC4).
 *
 * The mapping must be data-driven (weapon identity wins, archetype fallback,
 * generic default), centralised (no per-scene cue branch) and dispatch
 * exactly one family cue per kill. Each family cue is also cross-checked
 * against the cue manifest and the effects export surface so the table can
 * never drift from the audio contract.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import * as effects from './effects';
import { CUE_MANIFEST } from './cueManifest';
import {
  ENEMY_DESTRUCTION_FAMILY_BY_ARCHETYPE,
  ENEMY_DESTRUCTION_FAMILY_BY_WEAPON,
  ENEMY_DESTRUCTION_FAMILY_CUES,
  playEnemyDestructionSound,
  resolveEnemyDestructionCue,
  resolveEnemyDestructionFamily,
} from './enemyDestructionAudio';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('enemy destruction audio mapping (AH-0MXCCKKOS005GRWU)', () => {
  it('maps each net-new enemy weapon to its own destruction family', () => {
    expect(ENEMY_DESTRUCTION_FAMILY_BY_WEAPON).toEqual({
      minefield: 'mine',
      seeker: 'seeker',
      laser: 'laser',
    });
    expect(resolveEnemyDestructionFamily({ weaponId: 'minefield' })).toBe(
      'mine',
    );
    expect(resolveEnemyDestructionFamily({ weaponId: 'seeker' })).toBe(
      'seeker',
    );
    expect(resolveEnemyDestructionFamily({ weaponId: 'laser' })).toBe('laser');
    // Weapon identity wins over the archetype fallback (a Diver carrying the
    // shipped CSV minefield weapon gets the mine family).
    expect(
      resolveEnemyDestructionFamily({
        archetype: 'diver',
        weaponId: 'minefield',
      }),
    ).toBe('mine');
  });

  it('falls back from weapon to archetype to the generic family', () => {
    expect(ENEMY_DESTRUCTION_FAMILY_BY_ARCHETYPE).toEqual({
      diver: 'diver',
      boss: 'boss',
    });
    expect(
      resolveEnemyDestructionFamily({ archetype: 'diver', weaponId: 'spread' }),
    ).toBe('diver');
    expect(
      resolveEnemyDestructionFamily({ archetype: 'boss', weaponId: '' }),
    ).toBe('boss');
    expect(
      resolveEnemyDestructionFamily({ archetype: 'scout', weaponId: 'aimed' }),
    ).toBe('generic');
    expect(
      resolveEnemyDestructionFamily({ archetype: 'unknown-xyz', weaponId: 'custom' }),
    ).toBe('generic');
    expect(resolveEnemyDestructionFamily({})).toBe('generic');
  });

  it('resolves the cue export name for each family', () => {
    expect(resolveEnemyDestructionCue({ weaponId: 'minefield' })).toBe(
      'playMineDestructionSound',
    );
    expect(resolveEnemyDestructionCue({ weaponId: 'seeker' })).toBe(
      'playSeekerDestructionSound',
    );
    expect(resolveEnemyDestructionCue({ weaponId: 'laser' })).toBe(
      'playLaserDestructionSound',
    );
    expect(resolveEnemyDestructionCue({ archetype: 'diver' })).toBe(
      'playDiverDestructionSound',
    );
    expect(resolveEnemyDestructionCue({ archetype: 'boss' })).toBe(
      'playBossDestructionSound',
    );
    expect(resolveEnemyDestructionCue({ archetype: 'scout' })).toBe(
      'playDestructionSound',
    );
  });

  it('keeps every family cue callable and registered in the cue manifest', () => {
    const exportsSurface = effects as unknown as Record<string, unknown>;
    const manifestCues = new Set(CUE_MANIFEST.map((entry) => entry.cue));
    for (const [family, cue] of Object.entries(ENEMY_DESTRUCTION_FAMILY_CUES)) {
      expect(
        typeof exportsSurface[cue],
        `family ${family} cue ${cue} is not a callable export`,
      ).toBe('function');
      expect(manifestCues.has(cue), `${cue} is missing from CUE_MANIFEST`).toBe(
        true,
      );
    }
    // The three net-new families are distinct from each other and from the
    // existing generic/Diver/Boss cues.
    const newCues = [
      ENEMY_DESTRUCTION_FAMILY_CUES.mine,
      ENEMY_DESTRUCTION_FAMILY_CUES.seeker,
      ENEMY_DESTRUCTION_FAMILY_CUES.laser,
    ];
    expect(new Set(newCues).size).toBe(3);
    for (const existing of [
      ENEMY_DESTRUCTION_FAMILY_CUES.generic,
      ENEMY_DESTRUCTION_FAMILY_CUES.diver,
      ENEMY_DESTRUCTION_FAMILY_CUES.boss,
    ]) {
      expect(newCues).not.toContain(existing);
    }
  });

  it('dispatches exactly one cue for the resolved family', () => {
    const spies = {
      mine: vi
        .spyOn(effects, 'playMineDestructionSound')
        .mockImplementation(() => {}),
      seeker: vi
        .spyOn(effects, 'playSeekerDestructionSound')
        .mockImplementation(() => {}),
      laser: vi
        .spyOn(effects, 'playLaserDestructionSound')
        .mockImplementation(() => {}),
      diver: vi
        .spyOn(effects, 'playDiverDestructionSound')
        .mockImplementation(() => {}),
      boss: vi
        .spyOn(effects, 'playBossDestructionSound')
        .mockImplementation(() => {}),
      generic: vi
        .spyOn(effects, 'playDestructionSound')
        .mockImplementation(() => {}),
    };

    playEnemyDestructionSound({ weaponId: 'minefield' });
    expect(spies.mine).toHaveBeenCalledTimes(1);
    expect(spies.seeker).not.toHaveBeenCalled();
    expect(spies.laser).not.toHaveBeenCalled();
    expect(spies.generic).not.toHaveBeenCalled();

    playEnemyDestructionSound({ archetype: 'raider', weaponId: 'seeker' });
    expect(spies.seeker).toHaveBeenCalledTimes(1);

    playEnemyDestructionSound({ archetype: 'phaser', weaponId: 'laser' });
    expect(spies.laser).toHaveBeenCalledTimes(1);

    playEnemyDestructionSound({ archetype: 'diver', weaponId: 'spread' });
    expect(spies.diver).toHaveBeenCalledTimes(1);

    playEnemyDestructionSound({ archetype: 'boss' });
    expect(spies.boss).toHaveBeenCalledTimes(1);

    playEnemyDestructionSound({ archetype: 'scout', weaponId: 'aimed' });
    expect(spies.generic).toHaveBeenCalledTimes(1);
  });
});
