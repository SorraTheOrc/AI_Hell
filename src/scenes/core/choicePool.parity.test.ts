/**
 * Hold-full choice pool — game ↔ gym parity (AH-0MVI4KTD8000FBJ7 AC2).
 *
 * The hold-full choice pool (`CHOICE_POOL`) was widened to every power-up and
 * weapon drop except the `reset` utility. This file boots the real
 * `PlayScene` and the real `GymMinerals` formation gym, grants each newly
 * pooled id through the same `MineralChoiceScene` → `applyMineralChoiceReward`
 * path, and compares the observable effect state.
 *
 * Both launchers consume the one shared pool and the one shared reward seam,
 * so a divergence here would mean a per-scene copy crept in (gym↔game parity,
 * AH-0MUGZDTFX004RBD1).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import { collectProductionSourceFiles } from '../../test/duplicateBodyGuard';
import { availableDropIdsAtRing } from '../../core/hangarWar/availability';
import type { EffectsRegistry } from '../../powerups/effects';
import {
  buildChoiceCandidates,
  toChoiceOption,
  CHOICE_POOL,
  type ChoiceContext,
  type ChoiceOption,
} from '../../powerups/choice';
import type { Player } from '../../entities/Player';
import {
  POWER_UP_CATALOGUE,
  WEAPON_DROP_IDS,
  type DropId,
} from '../../powerups/types';
import type { WeaponId } from '../../utils/weapons';
import { PlayScene } from '../PlayScene';
import { MineralChoiceScene } from '../MineralChoiceScene';
import { GameOverScene } from '../GameOverScene';
import { MenuScene } from '../MenuScene';
import { GymMinerals } from '../gym/GymMinerals';

/** Two Phaser games are booted per parity test — give the file headroom. */
vi.setConfig({ testTimeout: 60000 });

/** Power-ups that were missing from the hold-full pool. */
const NEW_POWER_UP_IDS = [
  'frenzy',
  'chrono',
  'thorns',
  'salvage',
  'strike',
] as const;

/** Weapons that were missing from the hold-full pool. */
const NEW_WEAPON_IDS = [
  'rear_guard',
  'broadside',
  'railgun',
  'shard_swarm',
  'heavy_slug',
] as const;

/** The observable effect state one grant produces in a booted launcher. */
interface GrantState {
  /** Permanent level of the granted drop in the player's run-scoped store. */
  level: number;
  /** Whether the permanent effect is live in the shared effects registry. */
  effectActive: boolean;
}

/**
 * Reads the shared observable state for a granted drop — the same accessors
 * the game and every gym read, so equality is meaningful.
 */
function observe(
  registry: EffectsRegistry,
  player: Player,
  id: string,
): GrantState {
  switch (id) {
    case 'frenzy':
      return { level: player.getPowerUpLevel('frenzy'), effectActive: registry.frenzyBonusHits() > 0 };
    case 'chrono':
      return { level: player.getPowerUpLevel('chrono'), effectActive: registry.enemyBulletTimeScale() < 1 };
    case 'thorns':
      return { level: player.getPowerUpLevel('thorns'), effectActive: registry.hasThornsRam() };
    case 'salvage':
      return { level: player.getPowerUpLevel('salvage'), effectActive: registry.salvageBonusMinerals() > 0 };
    case 'strike':
      return { level: player.getPowerUpLevel('strike'), effectActive: registry.isStrikePermanent() };
    default:
      return {
        level: player.getWeaponLevel(id as WeaponId),
        effectActive: registry.hasWeapon(id as WeaponId),
      };
  }
}

/** The launcher surface shared by `PlayScene` and `GymFormationScene`. */
interface ChoiceLauncher {
  setMineralChoiceStrategy(strategy: {
    choose: () => ChoiceOption[];
  }): void;
  openMineralChoice(): ChoiceOption[];
  selectMineralChoice(index: number): ChoiceOption | null;
  getPlayer(): Player | null;
  getEffectsRegistry(): EffectsRegistry;
}

/**
 * Grants every newly pooled drop through the launcher's real hold-full choice
 * path and records the observable state each grant produces.
 */
function grantEveryNewDrop(launcher: ChoiceLauncher): Record<string, GrantState> {
  const player = launcher.getPlayer();
  expect(player).not.toBeNull();
  const registry = launcher.getEffectsRegistry();
  const states: Record<string, GrantState> = {};

  for (const id of [...NEW_POWER_UP_IDS, ...NEW_WEAPON_IDS]) {
    const option = toChoiceOption(id);
    launcher.setMineralChoiceStrategy({ choose: () => [option] });
    const offered = launcher.openMineralChoice();
    expect(offered.map((o) => o.id), id).toEqual([id]);
    const chosen = launcher.selectMineralChoice(0);
    expect(chosen?.id, id).toBe(id);
    states[id] = observe(registry, player!, id);
  }

  return states;
}

describe('hold-full choice pool — game ↔ gym parity (AH-0MVI4KTD8000FBJ7 AC2)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.restoreAllMocks();
  });

  it('grants every newly pooled drop identically in PlayScene and a formation gym', async () => {
    // ── Game ──
    booted = await bootScene([
      PlayScene,
      MineralChoiceScene,
      GameOverScene,
      MenuScene,
    ]);
    const gameStates = grantEveryNewDrop(booted.scene as unknown as ChoiceLauncher);

    // ── Gym ──
    booted.game.destroy(true);
    booted = await bootScene([GymMinerals, MineralChoiceScene]);
    const gymStates = grantEveryNewDrop(booted.scene as unknown as ChoiceLauncher);

    // Every new id is granted identically in both launchers. A **consumable**
    // hold-full reward adds a charge instead of a level (parent
    // AH-0MVTQMREN009DSFW AC1), so thorns stays level 0 (values are compared
    // for parity between the game and the gym rather than pinned here).
    for (const id of [...NEW_POWER_UP_IDS, ...NEW_WEAPON_IDS]) {
      if (id !== 'thorns') {
        expect(gameStates[id], id).toEqual({ level: 1, effectActive: true });
      } else {
        expect(gameStates[id].level, id).toBe(0);
      }
      expect(gymStates[id], id).toEqual(gameStates[id]);
    }
  });
});

// ── Deliberate Extra Life exclusion (AH-0MW3MLSTW007U8BD) ───────────
//
// Extra Life leaves every **reward surface** (parent AH-0MW10ZVLH005IJRM AC4)
// while staying a field pickup, so the shared pool is the catalogue minus two
// deliberate, documented exclusions: the `reset` utility and `extra_life`.
// Both are spelled out here — the catalogue-derived guard is **not** weakened
// to "whatever happens to ship" — so a genuinely missing power-up or weapon
// still fails the assertion.
//
// Both launchers (`PlayScene` and every gym) consume this one pool through
// `buildChoiceCandidates` and the shared strategy, so pinning the pool here is
// also the game ↔ gym parity assertion for the exclusion: no scene can offer
// or drop Extra Life separately.
describe('hold-full pool — deliberate Extra Life exclusion (AH-0MW3MLSTW007U8BD)', () => {
  // Activated (plain `it`) once the exclusion landed — implementation
  // AH-0MW3MLV2V001NWBR; the assertions are unchanged.
  it(
    'is the catalogue minus the reset utility and the documented Extra Life exclusion',
    () => {
      const catalogue = new Set<DropId>([
        ...(Object.keys(POWER_UP_CATALOGUE) as DropId[]),
        ...WEAPON_DROP_IDS,
      ]);
      // `reset` removes weapons rather than granting one.
      catalogue.delete('reset');
      // Extra Life is reward-surface-only now: excluded by name, so the guard
      // keeps catching a genuinely missing entry.
      catalogue.delete('extra_life');

      expect([...CHOICE_POOL].sort()).toEqual([...catalogue].sort());
      expect(CHOICE_POOL).not.toContain('reset');
      expect(CHOICE_POOL).not.toContain('extra_life');
    },
  );
});

// ── 75 % category guarantee — one shared implementation ─────────────
//
// The one-from-each-category rule belongs to the shared hold-full choice
// policy (`src/powerups/categoryDraw.ts`, consumed by `choice.ts`). PlayScene
// and every gym consume that policy rather than copying it, so no launcher can
// diverge from the game (gym↔game parity, AH-0MUGZDTFX004RBD1).
// ── Ring-gated reward surfaces — Hex War only ────────────────────
//
// The ring gate is a Hangar War deployment rule (parent AH-0MXCGXMUC009G97Q):
// `PlayScene` supplies the run's ring-eligible set and the shared
// `buildChoiceCandidates` filters the base pool with it. Every gym has no
// deployment, so no gym passes a set and its candidate list is unchanged —
// that is the gym↔game parity boundary for this feature.
describe('ring-gated reward surfaces — Hex War only (AH-0MXCJOBDU002NG0I)', () => {
  it('passes the ring-eligible set from PlayScene only; no gym passes one', () => {
    const read = (path: string) =>
      readFileSync(resolve(process.cwd(), path), 'utf8');
    expect(read('src/scenes/PlayScene.ts')).toContain('ringEligibleIds');

    // Every production gym file (including the generic base and nested
    // helpers) must pass no ring input and import no ring-availability helper:
    // gyms have no deployment, so they keep the shared no-ring path.
    const gymFiles = collectProductionSourceFiles(
      resolve(process.cwd(), 'src/scenes/gym'),
    );
    expect(gymFiles.length).toBeGreaterThan(0);
    for (const file of gymFiles) {
      const source = readFileSync(file, 'utf8');
      const label = file.replace(/\\/g, '/');
      expect(source, label).not.toContain('ringEligibleIds');
      expect(source, label).not.toContain('availableDropIdsAtRing');
      expect(source, label).not.toContain('isDropAvailableAtRing');
    }
  });

  it('no-ring gym reward path matches the Skirmish path through the shared builder (AH-0MXCJOE78002JG9F AC4)', async () => {
    const contexts: Array<ChoiceContext | undefined> = [];
    const recordingStrategy = {
      choose: (
        _count: number,
        _rng: (() => number) | undefined,
        context?: ChoiceContext,
      ): ChoiceOption[] => {
        contexts.push(context);
        return buildChoiceCandidates(CHOICE_POOL, context);
      },
    };
    interface ChoiceLauncher {
      setMineralChoiceStrategy(strategy: typeof recordingStrategy): void;
      openMineralChoice(): ChoiceOption[];
    }

    // Skirmish PlayScene (no hangarWar deployment).
    const playBoot = await bootScene(
      [PlayScene, MineralChoiceScene, GameOverScene, MenuScene],
      'ring-parity-play-host',
    );
    const playScene = playBoot.scene as unknown as ChoiceLauncher & {
      isHangarWarRun(): boolean;
    };
    let skirmishOptions: ChoiceOption[];
    try {
      expect(playScene.isHangarWarRun()).toBe(false);
      playScene.setMineralChoiceStrategy(recordingStrategy);
      skirmishOptions = playScene.openMineralChoice();
    } finally {
      playBoot.game.destroy(true);
    }

    // Formation gym (no deployment / no ring input).
    const gymBoot = await bootScene(
      [GymMinerals, MineralChoiceScene],
      'ring-parity-gym-host',
    );
    let gymOptions: ChoiceOption[];
    try {
      const gym = gymBoot.scene as unknown as ChoiceLauncher;
      gym.setMineralChoiceStrategy(recordingStrategy);
      gymOptions = gym.openMineralChoice();
    } finally {
      gymBoot.game.destroy(true);
    }

    // Both launchers pass no ring set and offer the identical shared list.
    expect(contexts).toHaveLength(2);
    const [skirmishContext, gymContext] = contexts;
    expect(skirmishContext?.ringEligibleIds).toBeUndefined();
    expect(gymContext?.ringEligibleIds).toBeUndefined();
    expect(gymOptions.map((option) => option.id)).toEqual(
      skirmishOptions.map((option) => option.id),
    );
    expect(gymOptions.map((option) => option.id)).toEqual(
      buildChoiceCandidates(CHOICE_POOL, gymContext).map((option) => option.id),
    );
    // The no-ring pool is unfiltered: it still contains ring-2-only kinds.
    const ring1 = availableDropIdsAtRing(1);
    expect(skirmishOptions.some((option) => !ring1.has(option.id))).toBe(true);
  });
});

describe('hold-full category guarantee — shared-code parity (AH-0MXF0K6XG008WR7Z)', () => {
  it('lives once in the shared powerups module and is consumed by PlayScene and every gym', () => {
    const read = (path: string) =>
      readFileSync(resolve(process.cwd(), path), 'utf8');
    const choice = read('src/powerups/choice.ts');
    expect(choice).toMatch(/from '\.\/categoryDraw'/);

    const launchers = [
      'src/scenes/PlayScene.ts',
      'src/scenes/gym/core/GymFormationScene.ts',
      'src/scenes/gym/GymLevel.ts',
      'src/scenes/gym/GymWeaponLeveling.ts',
      'src/scenes/gym/GymPowerUpLeveling.ts',
    ];
    for (const file of launchers) {
      const source = read(file);
      expect(source, file).not.toContain('categoryDraw');
      expect(source, file).not.toContain('CATEGORY_GUARANTEE');
      expect(source, file).toMatch(/from ['"].*powerups\/choice['"]/);
    }
  });
});
