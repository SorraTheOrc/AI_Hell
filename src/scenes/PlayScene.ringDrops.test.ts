/**
 * Red-first ring-gating tests for `PlayScene` field drops
 * (AH-0MXCJO73L000WWB7, parent AH-0MXCGXMUC009G97Q).
 *
 * These pin the field-drop surfaces end-to-end (F3 `AH-0MXCJO9F0002K66D`):
 * both the per-kill draw and the elite guaranteed drop of a real `PlayScene`
 * in a ring-1 Hangar War deployment only yield `availableDropIdsAtRing(1)`; a
 * ring-2 deployment can yield a ring-2-only kind; and a Skirmish (no
 * deployment) draws the byte-identical shipped sequence from today's pool.
 *
 * The expected sets are read from `availableDropIdsAtRing` (never a hard-coded
 * ring list — AC5). F3 (`AH-0MXCJO9F0002K66D`) flipped the red-first ring-1
 * assertions to plain `it` and added the six-slot cap intersection test.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { powerUpDropChance } from '../core/levelScaling';
import { RULES_STORAGE_KEY, loadRules } from '../core/rules';
import type { Player } from '../entities/Player';
import {
  isWeaponDrop,
  type DropId,
  type PowerUpId,
} from '../powerups/types';
import {
  isWithinSlotPool,
  resolvePlayerSlotState,
} from '../powerups/slots';
import type { WeaponId } from '../utils/weapons';
import { advanceGame, bootScene, type BootedGame } from '../test/gameHarness';
import {
  RING_1_ELIGIBLE,
  RING_2_ELIGIBLE,
  RING_2_ONLY_IDS,
  RING_GATE_DROP_POOL,
  deploymentAtRing,
  seededRng,
} from '../test/ringGatingFixtures';
import { buildDefaultDropSpawner } from './core/dropLayer';
import { GameOverScene } from './GameOverScene';
import { MenuScene } from './MenuScene';
import { PlayScene } from './PlayScene';

/** The private per-kill draw seam the shipped scene drives. */
interface PlayDropDriver {
  _maybeDropPowerUp(x: number, y: number, guaranteed?: boolean): void;
}

const SEED = 20261225;
const bootedGames: BootedGame[] = [];

beforeEach(() => {
  // Deterministic static campaign (no sequenced-wave replacement of level 1).
  localStorage.setItem(
    RULES_STORAGE_KEY,
    JSON.stringify({ sequencedWavesEnabled: false }),
  );
});

afterEach(() => {
  for (const booted of bootedGames.splice(0)) booted.game.destroy(true);
  vi.restoreAllMocks();
  localStorage.clear();
});

/** Boots a real `PlayScene` with optional launch data (deployment/setup). */
async function bootPlay(
  data?: Record<string, unknown>,
): Promise<PlayScene> {
  const booted = await bootScene([PlayScene, GameOverScene, MenuScene]);
  bootedGames.push(booted);
  const scene = booted.scene as PlayScene;
  scene.setAsteroidSpawnerEnabled(false);
  if (data) {
    scene.scene.restart({ demo: false, ...data });
    await advanceGame(scene.game, 200);
  }
  return scene;
}

/**
 * Drives the scene's real drop path with a seeded RNG and returns the drawn
 * ids in order (the spawn seam is stubbed so no drop objects are created).
 */
function driveFieldDrops(
  scene: PlayScene,
  seed: number,
  calls: number,
  guaranteed = false,
): DropId[] {
  scene.setRng(seededRng(seed));
  const spawn = vi.spyOn(scene, 'spawnPowerUpDrop').mockReturnValue(null);
  const driver = scene as unknown as PlayDropDriver;
  try {
    for (let i = 0; i < calls; i += 1) {
      driver._maybeDropPowerUp(120, 160, guaranteed);
    }
    return spawn.mock.calls.map(([id]) => id as DropId);
  } finally {
    spawn.mockRestore();
  }
}

/** Grants one permanent owned kind through the run's player stores. */
function grantOwned(player: Player, id: DropId): void {
  if (isWeaponDrop(id)) {
    player.equipWeapon(id as unknown as WeaponId, true);
  } else {
    player.getPowerUpLevelStore().collect(id as PowerUpId, true);
  }
}

describe('PlayScene — ring-gated field drops (AH-0MXCJO73L000WWB7)', () => {
  it(
    'AC2 — a ring-1 deployment per-kill draw only yields ring-1 eligible ids',
    async () => {
      const scene = await bootPlay({
        hangarWar: deploymentAtRing(1, SEED),
      });
      expect(scene.isHangarWarRun()).toBe(true);
      const drawn = driveFieldDrops(scene, SEED, 3000);
      expect(drawn.length).toBeGreaterThan(0);
      const outOfRing = drawn.filter((id) => !RING_1_ELIGIBLE.has(id));
      expect(
        outOfRing,
        `out-of-ring draws: ${[...new Set(outOfRing)].join(', ')}`,
      ).toEqual([]);
    },
  );

  it(
    'AC2 — a ring-1 deployment elite guaranteed drop only yields ring-1 eligible ids',
    async () => {
      const scene = await bootPlay({
        hangarWar: deploymentAtRing(1, SEED),
      });
      const drawn = driveFieldDrops(scene, SEED, 120, true);
      expect(drawn.length).toBeGreaterThan(0);
      const outOfRing = drawn.filter((id) => !RING_1_ELIGIBLE.has(id));
      expect(
        outOfRing,
        `out-of-ring elite draws: ${[...new Set(outOfRing)].join(', ')}`,
      ).toEqual([]);
    },
  );

  it('AC2 — a ring-2 deployment can yield a minRing: 2 kind', async () => {
    const scene = await bootPlay({
      hangarWar: deploymentAtRing(2, SEED),
    });
    const drawn = driveFieldDrops(scene, SEED, 3000);
    expect(drawn.length).toBeGreaterThan(0);
    expect(
      drawn.some((id) => RING_2_ONLY_IDS.includes(id)),
      'ring-2 deployment never yielded a ring-2-only kind',
    ).toBe(true);
    for (const id of drawn) {
      expect(RING_2_ELIGIBLE.has(id), `${id} is not ring-2 eligible`).toBe(
        true,
      );
    }
  });

  it('AC2/AC6 — a Skirmish (no deployment) draws the byte-identical shipped sequence', async () => {
    const scene = await bootPlay();
    expect(scene.isHangarWarRun()).toBe(false);
    const calls = 600;
    const drawn = driveFieldDrops(scene, SEED, calls);

    // Rebuild today's unfiltered shipped draw from the same seeded stream:
    // one drop-chance roll per call, then a weighted spawner draw on success.
    const rules = loadRules();
    const level = scene.getWaveManager().currentLevel()?.level ?? 1;
    const chance = powerUpDropChance(level, rules);
    const referenceRng = seededRng(SEED);
    const referenceSpawner = buildDefaultDropSpawner(
      rules.powerUpWeights,
      rules.weaponWeights,
      referenceRng,
    );
    const expected: DropId[] = [];
    for (let i = 0; i < calls; i += 1) {
      if (referenceRng() > chance) continue;
      expected.push(referenceSpawner.next());
    }

    expect(drawn).toEqual(expected);
    // The Skirmish pool is not ring-filtered: it still includes ring-2 kinds.
    expect(expected.some((id) => RING_2_ONLY_IDS.includes(id))).toBe(true);
    expect(expected.every((id) => RING_GATE_DROP_POOL.includes(id))).toBe(
      true,
    );
  });

  it('AC2/AC6 — at the six-slot cap a ring-1 deployment draws only ring ∩ slot-eligible ids', async () => {
    const scene = await bootPlay({
      hangarWar: deploymentAtRing(1, SEED),
    });
    const player = (
      scene as unknown as { getPlayer(): Player | null }
    ).getPlayer();
    expect(player).not.toBeNull();
    // Build a real six-slot full state holding four ring-1 power-ups, one
    // ring-2-only kind and one ring-1 weapon (mirrors the drop-layer fixture).
    const ring1PowerUps = RING_GATE_DROP_POOL.filter(
      (id) => RING_1_ELIGIBLE.has(id) && !isWeaponDrop(id),
    ).slice(0, 4) as PowerUpId[];
    const ring1Weapon = RING_GATE_DROP_POOL.find(
      (id) =>
        RING_1_ELIGIBLE.has(id) && isWeaponDrop(id) && id !== 'reset',
    ) as unknown as WeaponId;
    const ring2OnlyHeldId = RING_2_ONLY_IDS.find((id) => !isWeaponDrop(id));
    expect(ring1PowerUps).toHaveLength(4);
    expect(ring1Weapon).toBeDefined();
    expect(ring2OnlyHeldId).toBeDefined();
    for (const id of ring1PowerUps) grantOwned(player!, id);
    grantOwned(player!, ring2OnlyHeldId!);
    grantOwned(player!, ring1Weapon as unknown as DropId);
    const state = resolvePlayerSlotState(player);
    expect(state.isFull).toBe(true);
    const allowed = new Set(
      RING_GATE_DROP_POOL.filter(
        (id) => RING_1_ELIGIBLE.has(id) && isWithinSlotPool(id, state),
      ),
    );
    expect(allowed.size).toBeGreaterThan(0);

    const drawn = driveFieldDrops(scene, SEED, 1200);
    expect(drawn.length).toBeGreaterThan(0);
    const invalid = drawn.filter((id) => !allowed.has(id));
    expect(
      invalid,
      `non-(ring ∩ slot) draws: ${[...new Set(invalid)].join(', ')}`,
    ).toEqual([]);
  });
});
