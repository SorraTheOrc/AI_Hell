/**
 * Red-first ring-gating tests for the `PlayScene` reward surfaces
 * (AH-0MXCJO73L000WWB7, parent AH-0MXCGXMUC009G97Q).
 *
 * These pin F4's contract (`AH-0MXCJOBDU002NG0I`):
 * - the hold-full choice offers only ring-eligible base options in a ring-1
 *   deployment and still offers the ring-2 kinds in ring 2;
 * - the mini-boss wheel and its empty-owned fallback only pay out ring-eligible
 *   kinds in ring 1 and keep the ring-2 kinds in ring 2;
 * - the forced capture reward is injected only when ring-eligible, and still
 *   yields three distinct ring-eligible options when it is dropped;
 * - a Skirmish (no deployment) offers the byte-identical no-ring choice list.
 *
 * Expected sets are read from `availableDropIdsAtRing` (never a hard-coded ring
 * list — AC5). F4 (`AH-0MXCJOBDU002NG0I`) flipped the red-first ring-1
 * assertions to plain `it`; the assertions are unchanged.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Player } from '../entities/Player';
import {
  CHOICE_POOL,
  buildChoiceCandidates,
  buildLevelUpOption,
  type ChoiceStrategy,
} from '../powerups/choice';
import {
  isWeaponDrop,
  type DropId,
  type PowerUpId,
} from '../powerups/types';
import type { WeaponId } from '../utils/weapons';
import { RULES_STORAGE_KEY } from '../core/rules';
import { advanceGame, bootScene, type BootedGame } from '../test/gameHarness';
import {
  RING_1_ELIGIBLE,
  RING_2_ELIGIBLE,
  RING_2_ONLY_IDS,
  deploymentAtRing,
} from '../test/ringGatingFixtures';
import { GameOverScene } from './GameOverScene';
import { MenuScene } from './MenuScene';
import { PlayScene, type MiniBossDefeatContext } from './PlayScene';

const SEED = 20261225;
const bootedGames: BootedGame[] = [];

/** A minimal, well-formed mini-boss defeat context for reward lookups. */
const MINI_BOSS_CONTEXT: MiniBossDefeatContext = {
  level: 5,
  waveNumber: 5,
  miniBossName: 'fixture mini-boss',
  isFinalLevel: false,
};

/**
 * A strategy that returns the full candidate list for the context the scene
 * supplies, so every offered base option is observable (the same seam the
 * six-slot parity suite uses).
 */
const ALL_CANDIDATES_STRATEGY: ChoiceStrategy = {
  choose: (_count, _rng, context) =>
    buildChoiceCandidates(CHOICE_POOL, context),
};

/** The first ring-1-only owned kind that the reward surfaces can level up. */
function ring1OwnedKind(): DropId {
  const id = CHOICE_POOL.find(
    (candidate) =>
      RING_1_ELIGIBLE.has(candidate) &&
      buildLevelUpOption(candidate, 1) !== undefined,
  );
  expect(id).toBeDefined();
  return id!;
}

/** The first ring-2-only owned kind that the reward surfaces can level up. */
function ring2OnlyOwnedKind(): DropId {
  const id = RING_2_ONLY_IDS.find(
    (candidate) => buildLevelUpOption(candidate, 1) !== undefined,
  );
  expect(id).toBeDefined();
  return id!;
}

/** A ring-2-only shipped drop id for forced-reward injection. */
function ring2OnlyForcedReward(): DropId {
  const id = RING_2_ONLY_IDS[0];
  expect(id).toBeDefined();
  return id;
}

/** Grants one permanent owned kind through the run's player stores. */
function grantOwned(player: Player, id: DropId): void {
  if (isWeaponDrop(id)) {
    player.equipWeapon(id as unknown as WeaponId, true);
  } else {
    player.getPowerUpLevelStore().collect(id as PowerUpId, true);
  }
}

beforeEach(() => {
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

/** Asserts every offered option id is within `eligible`. */
function expectAllEligible(
  options: ReadonlyArray<{ id: DropId }>,
  eligible: ReadonlySet<DropId>,
  label: string,
): void {
  expect(options.length, `${label} offered nothing`).toBeGreaterThan(0);
  const invalid = options.filter((option) => !eligible.has(option.id));
  expect(
    invalid.map((option) => option.id),
    `${label} offered out-of-ring ids`,
  ).toEqual([]);
}

describe('PlayScene — ring-gated reward surfaces (AH-0MXCJO73L000WWB7)', () => {
  it(
    'AC3 — a ring-1 hold-full choice offers only ring-1 eligible base options',
    async () => {
      const scene = await bootPlay({
        hangarWar: deploymentAtRing(1, SEED),
      });
      scene.setMineralChoiceStrategy(ALL_CANDIDATES_STRATEGY);
      const options = scene.openMineralChoice();
      expectAllEligible(options, RING_1_ELIGIBLE, 'ring-1 hold-full choice');
    },
  );

  it('AC3 — a ring-2 hold-full choice offers the ring-2 kinds', async () => {
    const scene = await bootPlay({
      hangarWar: deploymentAtRing(2, SEED),
    });
    scene.setMineralChoiceStrategy(ALL_CANDIDATES_STRATEGY);
    const options = scene.openMineralChoice();
    expectAllEligible(options, RING_2_ELIGIBLE, 'ring-2 hold-full choice');
    const optionIds = options.map((option) => option.id);
    for (const id of RING_2_ONLY_IDS) {
      expect(optionIds, `ring-2 choice omitted ${id}`).toContain(id);
    }
  });

  it(
    'AC3 — a ring-1 mini-boss wheel omits an owned ring-2-only kind',
    async () => {
      const scene = await bootPlay({
        hangarWar: deploymentAtRing(1, SEED),
      });
      const player = scene.getPlayer()!;
      grantOwned(player, ring1OwnedKind());
      grantOwned(player, ring2OnlyOwnedKind());
      scene.openMiniBossReward(MINI_BOSS_CONTEXT);
      const kindIds = scene
        .getMiniBossWheelWedges()
        .filter((wedge) => wedge.kind === 'kind')
        .map((wedge) => wedge.id as DropId);
      expect(kindIds.length, 'ring-1 wheel had no owned wedges').toBeGreaterThan(
        0,
      );
      const outOfRing = kindIds.filter((id) => !RING_1_ELIGIBLE.has(id));
      expect(outOfRing, 'ring-1 wheel wedged out-of-ring kinds').toEqual([]);
    },
  );

  it('AC3 — a ring-2 mini-boss wheel keeps the owned ring-2-only kind', async () => {
    const scene = await bootPlay({
      hangarWar: deploymentAtRing(2, SEED),
    });
    const player = scene.getPlayer()!;
    const ring2OnlyKind = ring2OnlyOwnedKind();
    grantOwned(player, ring1OwnedKind());
    grantOwned(player, ring2OnlyKind);
    scene.openMiniBossReward(MINI_BOSS_CONTEXT);
    const kindIds = scene
      .getMiniBossWheelWedges()
      .filter((wedge) => wedge.kind === 'kind')
      .map((wedge) => wedge.id as DropId);
    expect(kindIds).toContain(ring2OnlyKind);
    for (const id of kindIds) {
      expect(RING_2_ELIGIBLE.has(id), `${id} is not ring-2 eligible`).toBe(
        true,
      );
    }
  });

  it(
    'AC3 — a ring-1 mini-boss empty-owned fallback offers only ring-1 eligible options',
    async () => {
      const scene = await bootPlay({
        hangarWar: deploymentAtRing(1, SEED),
      });
      scene.setMineralChoiceStrategy(ALL_CANDIDATES_STRATEGY);
      const options = scene.openMiniBossReward(MINI_BOSS_CONTEXT);
      expectAllEligible(
        options,
        RING_1_ELIGIBLE,
        'ring-1 mini-boss fallback',
      );
    },
  );

  it('AC3 — a ring-2 mini-boss empty-owned fallback offers the ring-2 kinds', async () => {
    const scene = await bootPlay({
      hangarWar: deploymentAtRing(2, SEED),
    });
    scene.setMineralChoiceStrategy(ALL_CANDIDATES_STRATEGY);
    const options = scene.openMiniBossReward(MINI_BOSS_CONTEXT);
    expectAllEligible(options, RING_2_ELIGIBLE, 'ring-2 mini-boss fallback');
    const optionIds = options.map((option) => option.id);
    expect(optionIds).toContain(RING_2_ONLY_IDS[0]);
  });

  it(
    'AC3 — a ring-1 hold-full choice drops an out-of-ring forced capture reward',
    async () => {
      const forced = ring2OnlyForcedReward();
      const scene = await bootPlay({
        hangarWar: deploymentAtRing(1, SEED),
        setup: { mineralReward: forced },
      });
      const options = scene.openMineralChoice();
      const optionIds = options.map((option) => option.id);
      expect(optionIds, 'out-of-ring forced reward was injected').not.toContain(
        forced,
      );
      expect(options).toHaveLength(3);
      expect(new Set(optionIds).size).toBe(3);
      expectAllEligible(options, RING_1_ELIGIBLE, 'ring-1 forced-reward choice');
    },
  );

  it('AC3 — a ring-2 hold-full choice injects an in-ring forced capture reward', async () => {
    const forced = ring2OnlyForcedReward();
    const scene = await bootPlay({
      hangarWar: deploymentAtRing(2, SEED),
      setup: { mineralReward: forced },
    });
    const options = scene.openMineralChoice();
    const optionIds = options.map((option) => option.id);
    expect(optionIds).toContain(forced);
    expect(options.length).toBeGreaterThanOrEqual(3);
    expect(new Set(optionIds).size).toBe(options.length);
    expectAllEligible(options, RING_2_ELIGIBLE, 'ring-2 forced-reward choice');
  });

  it('AC6 — a Skirmish (no deployment) offers the byte-identical no-ring choice list', async () => {
    const scene = await bootPlay();
    const player = scene.getPlayer()!;
    scene.setMineralChoiceStrategy(ALL_CANDIDATES_STRATEGY);
    const options = scene.openMineralChoice();
    const expected = buildChoiceCandidates(CHOICE_POOL, {
      weaponLevels: player.getWeaponLevels(),
      powerUpLevels: player.getPowerUpLevels(),
      tempPowerUpIds: player.getTempPowerUpIds(),
      tempWeaponIds: player.getTempWeaponIds(),
    });
    expect(options.map((option) => option.id)).toEqual(
      expected.map((option) => option.id),
    );
    // The Skirmish pool is not ring-filtered: ring-2 kinds remain offered.
    expect(
      options.some((option) => RING_2_ONLY_IDS.includes(option.id)),
    ).toBe(true);
  });
});
