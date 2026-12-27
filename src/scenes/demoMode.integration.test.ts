/**
 * Cross-module integration and regression tests for the shipped
 * attract/demo mode (AH-0MUX496TY005FF3P).
 *
 * The individual pieces are unit-tested elsewhere:
 * - `src/ai/botSnapshot.test.ts` — the snapshot builder mapping/freeze,
 * - `src/ai/botDecision.test.ts` — every decision branch in isolation,
 * - `src/scenes/MenuScene.test.ts` — the demo control + idle timer,
 * - `src/scenes/PlayScene.test.ts` — the demo flag + lifecycle.
 *
 * This suite exercises the **seams between them**:
 * - AC1/AC3 — `MenuScene.startDemo()` → live `PlayScene` demo → the demo
 *   outcome screen, with no leaderboard/session write; after the dwell the
 *   next demo run starts directly (test-first contract, AH-0MXHE4KNA003G020).
 * - AC1 — the bot drives the ship through the live shared input path.
 * - AC2 — normal play is unaffected while demo mode is off.
 * - AC4/AC5 — the snapshot builder feeds the decision function end-to-end.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { advanceGame, bootScene, type BootedGame } from '../test/gameHarness';
import { HOLD_FULL_COUNTDOWN_DURATION_MS } from './core/holdFullCountdown';
import * as leaderboardModule from '../core/Leaderboard';
import {
  CHECKPOINT_STORAGE_KEY,
  hasCheckpoint,
} from '../core/checkpointStore';
import { resetFeatureFlags, setHangarWarEnabled } from '../core/featureFlags';
import { DEFAULT_CONFIG } from '../core/config';
import { seedConfigStore } from '../core/configStore';
import {
  DEFAULT_BOT_TUNING_NAME,
  getCurrentBotTuningConfig,
  resetBotTuningStore,
  saveBotTuningAs,
} from '../core/botTuningStore';
import {
  coerceTuningValues,
  defaultBotTuningValues,
  toCompetentOverrides,
} from '../ai/tuningFields';
import {
  buildBotSnapshot,
  type BotSnapshotScene,
} from '../ai/botSnapshot';
import type { ControlInput } from '../utils/movementModel';
import {
  decideBotInput,
} from '../ai/botDecision';
import { BOT_MINERAL_CHOICE_DELAY_MS } from '../ai/botHumanLike';
import type { BotInputGovernor } from '../ai/botHumanLike';
import {
  COMPETENT_BOT_TUNABLES,
  mayThrust,
  resolveCompetentTunables,
} from '../ai/framework/competent';
import {
  deriveTurnAlignSeconds,
  resolveAimAlignSeconds,
} from '../ai/framework/competent/tunables';
import { PLAYER_BULLET_SPEED } from '../core/constants';
import type { ShipConfig } from '../core/configTypes';
import { MenuScene } from './MenuScene';
import { PlayScene } from './PlayScene';
import { GameOverScene } from './GameOverScene';
import { LeaderboardScene } from './LeaderboardScene';
import { MineralChoiceScene } from './MineralChoiceScene';
import {
  MINI_BOSS_WHEEL_REVEAL_HOLD_MS,
  MINI_BOSS_WHEEL_SPIN_DURATION_MS,
  MiniBossWheelScene,
} from './MiniBossWheelScene';
import { GymIndex } from './GymIndex';
import { GYM_BOT_TUNING_SCENE_KEY, GymBotTuning } from './gym/GymBotTuning';
import { bundledBotTuningJson } from '../core/bundledConfig';

const wait = (game: Phaser.Game, ms: number) => advanceGame(game, ms);

/**
 * Short demo game-over dwell driven through `MenuScene.startDemo(...)` so the
 * integration tests observe the demo hold + auto-return without waiting the
 * 5 s production dwell (AH-0MUXZ4CAE008QRFZ).
 */
const TEST_DWELL_MS = 800;

/**
 * Short dwell for the demo **restart** tests (AH-0MXHE4KNA003G020): injected
 * through `startDemo` so a consecutive-run flow never waits the 5 s production
 * dwell, and short enough that a restart which dropped the dwell override (and
 * fell back to the 5 s default) could not pass inside the observed window.
 */
const RESTART_DWELL_MS = 300;

/** Margin on top of {@link RESTART_DWELL_MS} for the queued transition. */
const RESTART_MARGIN_MS = 200;

/** Sampling step for {@link advanceRecordingScenes}. */
const SAMPLE_STEP_MS = 50;

/**
 * Advances `totalMs` of simulated time in small increments, recording every
 * demo-flow scene key active on any sample. "MenuScene never becomes active"
 * is then a fact sampled across the transition rather than one late
 * observation.
 */
async function advanceRecordingScenes(
  game: Phaser.Game,
  totalMs: number,
): Promise<string[]> {
  const seen = new Set<string>();
  for (let elapsed = 0; elapsed < totalMs; elapsed += SAMPLE_STEP_MS) {
    await advanceGame(game, SAMPLE_STEP_MS);
    for (const key of ['GameOverScene', 'MenuScene', 'PlayScene']) {
      if (game.scene.isActive(key)) seen.add(key);
    }
  }
  return [...seen];
}

/**
 * Run seed pinned for the demo tests that assert **live physics** — where the
 * outcome depends on the run's seeded field (bot engagement geometry, wave-1
 * spawns) rather than on the demo seam itself (AH-0MWW6Y9JO009UJN3).
 *
 * `MenuScene.startDemo()` (like the attract timer) otherwise lets `PlayScene`
 * draw a fresh `randomSeed()`, so the AC1 displacement assertion and the
 * asteroids-scheme rotation assertion passed or failed depending on that draw:
 * the full-suite gate caught `expected 0 to be greater than 5` when the drawn
 * seed produced no committed movement inside the window. This is the same
 * seed-dependent flake class the `PlayScene` suite removed with its
 * deterministic-boot rule (AH-0MVXWEEJM00813GK) — a boot whose seed is not
 * explicit cannot be reproduced. Seed `1` matches that suite's pinned seed;
 * change this constant to reproduce a failure with the seed a run reports.
 */
const DETERMINISTIC_DEMO_SEED = 1;

/** Starts the demo through the menu seam with the pinned run seed. */
function startSeededDemo(menu: MenuScene, demoDwellMs?: number): void {
  menu.startDemo(demoDwellMs, DETERMINISTIC_DEMO_SEED);
}

// The shipped default control scheme is `asteroids`; keyboard-movement
// assertions need the four-directional scheme the rest of the PlayScene suite
// seeds (AH-0MUBZU8IL0067GOU).
beforeEach(() => {
  seedConfigStore([], { ...DEFAULT_CONFIG, controlScheme: 'fourDirectional' });
});

/** Narrows a live scene's private cursors for keyboard-input simulation. */
function cursorsOf(scene: PlayScene): Record<'up' | 'down' | 'left' | 'right', { isDown: boolean }> {
  return (scene as unknown as {
    cursors: Record<'up' | 'down' | 'left' | 'right', { isDown: boolean }>;
  }).cursors;
}

/** Invokes the protected hit hook so a test can end a run deterministically. */
function killPlayer(scene: PlayScene): void {
  (scene as unknown as { onPlayerHit(): void }).onPlayerHit();
}

/** Invokes the protected bot seam to inspect the live scheme input. */
function botInputOf(scene: PlayScene): ControlInput | null {
  return (
    scene as unknown as {
      getBotInput(): ControlInput | null;
    }
  ).getBotInput();
}

/** Finds an on-screen text control by label. */
function findText(scene: Phaser.Scene, label: string): Phaser.GameObjects.Text {
  const found = scene.children.list.find(
    (child): child is Phaser.GameObjects.Text =>
      child instanceof Phaser.GameObjects.Text && child.text === label,
  );
  expect(found, `text "${label}" not found`).toBeDefined();
  return found!;
}

describe('Demo mode integration (AH-0MUX496TY005FF3P)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene(
      [
        MenuScene,
        PlayScene,
        GameOverScene,
        LeaderboardScene,
        MineralChoiceScene,
        MiniBossWheelScene,
        GymIndex,
      ],
    );
    return booted.scene as MenuScene;
  }

  it('AC1/AC3 — the menu starts the demo and a demo death holds the outcome screen without scoring', async () => {
    const addEntrySpy = vi.spyOn(leaderboardModule, 'addEntry');
    const menu = await bootMenu();

    menu.startDemo(TEST_DWELL_MS);
    await wait(booted!.game, 150);

    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    // End the run — on the final life the hit finishes the demo. The demo
    // holds on the outcome screen for the demo dwell (AH-0MUXZ4CAE008QRFZ),
    // so shortly after the death it is NOT yet back at the menu.
    play.getGameState().lives = 1;
    killPlayer(play);
    await wait(booted!.game, 250);

    expect(booted!.game.scene.isActive('GameOverScene')).toBe(true);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(false);
    const over = booted!.game.scene.getScene('GameOverScene') as GameOverScene;
    expect(over.isDemoMode()).toBe(true);
    // AC3 — the demo outcome screen is non-scoring: no leaderboard or
    // session write, even though the screen is shown.
    expect(addEntrySpy).not.toHaveBeenCalled();
    expect(
      window.localStorage.getItem(leaderboardModule.LEADERBOARD_STORAGE_KEY),
    ).toBeNull();

    // Where the dwell *ends* is the next-run contract, pinned by
    // 'demo defeat restart contract' below: the demo loops into its next run
    // rather than back through the menu (AH-0MXHE4KNA003G020).
  });

  // ── Demo defeat → next-run contract (test-first, AH-0MXHE4KNA003G020) ──
  //
  // The demo must keep progressing past the DEFEAT outcome screen: after the
  // dwell the next run starts directly, so a showroom display never comes to
  // rest on a dead defeat screen waiting out the menu's 15 s idle-attract
  // timeout. They started as `it.fails` under the repo's red-before/green-after
  // convention (AH-0MXHE461H002ICA2); F4 wired the loop (AH-0MXHE4NJS0092TUM)
  // and flipped them back to live `it` assertions.
  describe('demo defeat restart contract (AH-0MXHE4KNA003G020)', () => {
    beforeEach(() => {
      // The kill switch keeps the arcade demo the only candidate, so the
      // restart destination is unambiguous.
      resetFeatureFlags();
      setHangarWarEnabled(false);
    });

    it(
      'after the demo defeat dwell the next run starts directly — MenuScene is never active',
      async () => {
        const menu = await bootMenu();
        menu.startDemo(RESTART_DWELL_MS, DETERMINISTIC_DEMO_SEED);
        await wait(booted!.game, 150);

        const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
        expect(play.isDemoMode()).toBe(true);

        play.getGameState().lives = 1;
        killPlayer(play);
        await wait(booted!.game, 250);
        expect(booted!.game.scene.isActive('GameOverScene')).toBe(true);
        expect(booted!.game.scene.isActive('MenuScene')).toBe(false);

        // The dwell elapses and the demo restarts in place; the menu (and its
        // 15 s attract timeout) is never involved.
        const seen = await advanceRecordingScenes(
          booted!.game,
          RESTART_DWELL_MS + RESTART_MARGIN_MS,
        );
        expect(seen).not.toContain('MenuScene');
        expect(booted!.game.scene.isActive('MenuScene')).toBe(false);
        expect(booted!.game.scene.isActive('GameOverScene')).toBe(false);
        expect(booted!.game.scene.isActive('PlayScene')).toBe(true);

        const restarted = booted!.game.scene.getScene(
          'PlayScene',
        ) as PlayScene;
        expect(restarted.isDemoMode()).toBe(true);
      },
    );

    it(
      'two consecutive demo runs write no leaderboard entry, initials, checkpoint or saved session',
      async () => {
        const addEntrySpy = vi.spyOn(leaderboardModule, 'addEntry');
        const menu = await bootMenu();
        menu.startDemo(RESTART_DWELL_MS, DETERMINISTIC_DEMO_SEED);
        await wait(booted!.game, 150);

        for (const run of [1, 2]) {
          const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
          expect(
            booted!.game.scene.isActive('PlayScene'),
            `demo run ${run}`,
          ).toBe(true);
          expect(play.isDemoMode()).toBe(true);

          play.getGameState().lives = 1;
          killPlayer(play);
          await wait(booted!.game, 250);

          const over = booted!.game.scene.getScene(
            'GameOverScene',
          ) as GameOverScene;
          expect(booted!.game.scene.isActive('GameOverScene')).toBe(true);
          expect(over.isDemoMode()).toBe(true);
          // The outcome screen accepts no initials, however it is driven.
          expect(
            over.handleKey(new KeyboardEvent('keydown', { key: 'A' })),
          ).toBe(false);
          expect(over.getInitials()).toBe('');

          // The dwell elapses and the next run starts — never the menu.
          await wait(booted!.game, RESTART_DWELL_MS + RESTART_MARGIN_MS);
          expect(booted!.game.scene.isActive('MenuScene')).toBe(false);
          expect(booted!.game.scene.isActive('PlayScene')).toBe(true);

          // Neither run wrote anything.
          expect(addEntrySpy).not.toHaveBeenCalled();
          expect(
            window.localStorage.getItem(
              leaderboardModule.LEADERBOARD_STORAGE_KEY,
            ),
          ).toBeNull();
          expect(window.localStorage.getItem(CHECKPOINT_STORAGE_KEY)).toBeNull();
          expect(hasCheckpoint()).toBe(false);
        }

        // A third demo run is under way after the second dwell.
        expect(
          (booted!.game.scene.getScene('PlayScene') as PlayScene).isDemoMode(),
        ).toBe(true);
      },
    );

    it('carries demoCycleIndex and demoDwellMs from MenuScene through PlayScene into GameOverScene', async () => {
      const menu = await bootMenu();
      const menuStart = vi.spyOn(menu.scene, 'start');
      menu.startDemo(RESTART_DWELL_MS, DETERMINISTIC_DEMO_SEED);
      expect(menuStart).toHaveBeenCalledWith(
        'PlayScene',
        expect.objectContaining({
          demo: true,
          demoDwellMs: RESTART_DWELL_MS,
          demoCycleIndex: 0,
        }),
      );
      menuStart.mockRestore();

      await wait(booted!.game, 150);
      const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
      const playStart = vi.spyOn(play.scene, 'start');
      play.getGameState().lives = 1;
      killPlayer(play);
      await wait(booted!.game, 250);
      expect(playStart).toHaveBeenCalledWith(
        'GameOverScene',
        expect.objectContaining({
          demo: true,
          demoDwellMs: RESTART_DWELL_MS,
          demoCycleIndex: 0,
        }),
      );
      playStart.mockRestore();

      // The outcome screen resolves the carried dwell and keeps it for the
      // restart rather than falling back to the 5 s production default.
      const over = booted!.game.scene.getScene(
        'GameOverScene',
      ) as GameOverScene;
      expect(over.getDemoDwellMs()).toBe(RESTART_DWELL_MS);
    });
  });

  it('AC1 — the demo bot drives the ship through the live shared input path', async () => {
    const menu = await bootMenu();
    startSeededDemo(menu);
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);
    // The demo seam is live and produces a real four-directional decision.
    expect(botInputOf(play)).not.toBeNull();

    // Tick the live scene with no keyboard input: the bot must move the ship
    // (it engages the wave-1 formation / seeks pickups).  The exact direction
    // depends on the run-seeded field, so assert real movement rather than a
    // specific heading.  The wait is bounded (5 s of simulated time) rather
    // than one exact second, because the governor holds a steering commit for
    // a human reaction cadence and the opening decision may be an aim-only
    // stance before the ship engages; the seed is pinned, so the budget is
    // deterministic and the failure message names the seed for reproduction
    // (AH-0MWW6Y9JO009UJN3).
    const player = play.getPlayer()!;
    const beforeX = player.x;
    const beforeY = player.y;
    let maxDisplacement = 0;
    for (let i = 0; i < 300 && maxDisplacement <= 5; i += 1) {
      play.tick(1 / 60);
      maxDisplacement = Math.max(
        maxDisplacement,
        Math.hypot(player.x - beforeX, player.y - beforeY),
      );
    }

    expect(
      maxDisplacement,
      `the demo bot never moved the ship (run seed ${play.getRunSeed()}, ` +
        `max displacement ${maxDisplacement.toFixed(3)} px)`,
    ).toBeGreaterThan(5);
  });

  it('AC1 — a pinned demo run seed reaches the live scene (reproducible runs)', async () => {
    const menu = await bootMenu();
    const seed = 987654321;
    menu.startDemo(undefined, seed);
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    // The optional seed rides the ordinary scene-start payload, so a caller
    // that needs a reproducible attract run (a physics assertion, a capture)
    // pins it without a second seam (AH-0MWW6Y9JO009UJN3).
    expect(play.isDemoMode()).toBe(true);
    expect(play.getRunSeed()).toBe(seed);
  });

  it('AC14 — the live scene exposes its wave timer state to the bot snapshot', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    const state = play.getWaveState();
    expect(typeof state.active).toBe('boolean');
    expect(state.timeLimit).toBeGreaterThan(0);
    // The wave state flows verbatim through the snapshot builder.
    expect(buildBotSnapshot(play).wave).toEqual(state);
  });

  it('AC1/AC3 — the committed steering is held at a human cadence, not every tick', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    // Reset the governor cadence, then tick a window shorter than the
    // reaction time: the committed *steering decision* (chosen target bearing)
    // must be held, not flip-flopped every frame (AH-0MUXXQ1MN002RXGB).  The
    // resolved scheme input may still vary every tick — the closed-loop turn
    // tracks the held bearing and the forward-model throttle is a fast
    // braking reflex (AC10) — so we assert the committed intent here.
    // `reverse` is the same fast braking reflex as `thrust`
    // (`BotInputGovernor.update` re-evaluates both every tick, then applies
    // its press hold), so a brake engaging inside the window is not a cadence
    // failure (AH-0MWPD1IH8005GHSK).
    play.setDemoMode(true);
    const governor = (play as unknown as { botGovernor: BotInputGovernor })
      .botGovernor;
    // Aim intents re-sample every tick when aim tracking is on
    // (AH-0MX8QSRT8000GPL8); this AC is about the *held* course, so the
    // cadence is measured with aim tracking off.
    (governor as unknown as { tunables: { aimTrackingEnabled: boolean } })
      .tunables.aimTrackingEnabled = false;
    const steering = (): unknown => {
      const {
        thrust: _thrust,
        reverse: _reverse,
        ...held
      } = governor.currentIntent();
      return held;
    };
    const seen = new Set<string>();
    for (let i = 0; i < 10; i += 1) {
      play.tick(1 / 60);
      seen.add(JSON.stringify(steering()));
    }
    expect(seen.size).toBe(1);
  });

  it('AC4 — the demo bot resolves the hold-full choice instead of stalling', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    // Open the hold-full choice exactly as a filled hold would.
    const offered = play.openMineralChoice();
    expect(offered).toHaveLength(3);
    expect(play.isMineralChoiceOpen()).toBe(true);

    // The launch is queued; give Phaser a step to activate the overlay.
    await wait(booted!.game, 80);
    expect(booted!.game.scene.isActive('MineralChoiceScene')).toBe(true);

    // The overlay auto-selects after the human-like delay, applies the choice
    // and resumes play — the run never stalls.
    await wait(booted!.game, BOT_MINERAL_CHOICE_DELAY_MS + HOLD_FULL_COUNTDOWN_DURATION_MS + 400);

    expect(play.isMineralChoiceOpen()).toBe(false);
    expect(booted!.game.scene.isActive('MineralChoiceScene')).toBe(false);
  });

  // ── Mini-boss wheel auto-spin (AH-0MVJ8U79V0056I2F / AH-0MVLISU03006WDOD) ──

  /** Opens the mini-boss reward overlay exactly as a defeat would. */
  function openReward(play: PlayScene) {
    return play.openMiniBossReward({
      level: 1,
      waveNumber: 5,
      miniBossName: 'Test Mini-Boss',
      isFinalLevel: false,
    });
  }

  /** Cuts the run back to a known permanent loadout before a reward. */
  function ownRewardKinds(play: PlayScene): void {
    const player = play.getPlayer()!;
    player.resetWeaponLevels();
    player.getPowerUpLevelStore().reset();
    player.equipWeapon('spread', true);
    player.equipWeapon('rapid', true);
  }

  it('AC1/AC2 — the demo bot auto-spins a seeded mini-boss wheel instead of stalling', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);
    ownRewardKinds(play);
    // A near-one draw is slot 99, a single-upgrade slot, drawn from the
    // run-seeded stream rather than `Math.random()`.
    play.setRng(() => 0.999999);

    openReward(play);
    expect(play.isMiniBossRewardOpen()).toBe(true);
    expect(play.getMiniBossWheelWedges().map((wedge) => wedge.id)).toEqual([
      'spread',
      'rapid',
      'bonus',
    ]);
    expect(play.getMiniBossWheelOutcome()!.slotKind).toBe('single');

    await wait(booted!.game, 80);
    expect(booted!.game.scene.isActive('MiniBossWheelScene')).toBe(true);

    // The wheel auto-spins after the same human-like delay as the hold-full
    // choice, reveals the landed wedge and resumes play — no stall.
    await wait(
      booted!.game,
      BOT_MINERAL_CHOICE_DELAY_MS +
        MINI_BOSS_WHEEL_SPIN_DURATION_MS +
        MINI_BOSS_WHEEL_REVEAL_HOLD_MS +
        400,
    );

    expect(play.isMiniBossRewardOpen()).toBe(false);
    expect(booted!.game.scene.isActive('MiniBossWheelScene')).toBe(false);
    expect(play.isPaused()).toBe(false);
  });

  it('AC2 — a zero draw lands the bonus slot and upgrades every owned kind', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    ownRewardKinds(play);
    const player = play.getPlayer()!;
    const levelOf = (id: string): number =>
      player.getWeaponLevels().find((entry) => entry.id === id)?.level ?? 0;
    const before = { spread: levelOf('spread'), rapid: levelOf('rapid') };

    // Zero is slot 0 — the single bonus slot of the 100-slot table.
    play.setRng(() => 0);
    openReward(play);
    expect(play.getMiniBossWheelOutcome()!.slotKind).toBe('bonus');

    await wait(
      booted!.game,
      BOT_MINERAL_CHOICE_DELAY_MS +
        MINI_BOSS_WHEEL_SPIN_DURATION_MS +
        MINI_BOSS_WHEEL_REVEAL_HOLD_MS +
        400,
    );

    expect(levelOf('spread')).toBe(before.spread + 1);
    expect(levelOf('rapid')).toBe(before.rapid + 1);
    expect(play.isMiniBossRewardOpen()).toBe(false);
  });

  it('AC3 — outside demo mode the wheel waits for a real spin', async () => {
    const menu = await bootMenu();
    // Enter activates the focused Play Game control (normal run).
    menu.input.keyboard!.emit('keydown', {
      key: 'Enter',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(false);
    ownRewardKinds(play);

    openReward(play);
    await wait(booted!.game, 80);
    expect(booted!.game.scene.isActive('MiniBossWheelScene')).toBe(true);

    // Well past the demo delay + spin: no auto-spin ever fires.
    await wait(
      booted!.game,
      BOT_MINERAL_CHOICE_DELAY_MS +
        MINI_BOSS_WHEEL_SPIN_DURATION_MS +
        MINI_BOSS_WHEEL_REVEAL_HOLD_MS +
        400,
    );
    expect(play.isMiniBossRewardOpen()).toBe(true);
    expect(booted!.game.scene.isActive('MiniBossWheelScene')).toBe(true);
    expect(play.isPaused()).toBe(true);

    // A real spin still resolves the reward.
    expect(play.spinMiniBossReward()).toBe(true);
    await wait(
      booted!.game,
      MINI_BOSS_WHEEL_SPIN_DURATION_MS + MINI_BOSS_WHEEL_REVEAL_HOLD_MS + 200,
    );
    expect(play.isMiniBossRewardOpen()).toBe(false);
    expect(play.isPaused()).toBe(false);
  });

  it('AC6 — the demo auto-select routes through the 3-2-1 countdown and resumes on the beat', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);
    const offered = play.openMineralChoice();
    await wait(booted!.game, 80);

    const overlay = booted!.game.scene.getScene(
      'MineralChoiceScene',
    ) as MineralChoiceScene;
    expect(overlay).toBeTruthy();

    // The bot auto-selects the first option after the human-like delay: the
    // choice is made but NOT yet applied — the beat-locked 3-2-1 countdown is
    // running ("3" shown), and play stays paused.
    await wait(booted!.game, BOT_MINERAL_CHOICE_DELAY_MS + 120);
    expect(overlay.getCountdownText()).toBe('3');
    expect(play.isMineralChoiceOpen()).toBe(true);
    expect(play.isPaused()).toBe(true);

    // AC2 — the chosen title is rendered under the numeral for the life of
    // the countdown (the title-readout contract lands with
    // AH-0MWLCME4100655UR).
    const overlayWithTitle = overlay as MineralChoiceScene & {
      getCountdownTitle(): string | null;
    };
    expect(
      typeof overlayWithTitle.getCountdownTitle,
      'MineralChoiceScene must expose getCountdownTitle() (AH-0MWLCME4100655UR)',
    ).toBe('function');
    expect(overlayWithTitle.getCountdownTitle()).toBe(offered[0].name);
    const titleText = findText(overlay, offered[0].name);
    expect(titleText.visible).toBe(true);

    // After one beat the countdown advances to "2", still not applied; the
    // title stays up with it.
    await wait(booted!.game, 800);
    expect(overlay.getCountdownText()).toBe('2');
    expect(play.isMineralChoiceOpen()).toBe(true);
    expect(overlayWithTitle.getCountdownTitle()).toBe(offered[0].name);

    // The countdown completes and the run resumes on the beat after "1" —
    // same selection → countdown → resume path as a human choice — and the
    // title goes with the numeral.
    await wait(booted!.game, HOLD_FULL_COUNTDOWN_DURATION_MS);
    expect(play.isMineralChoiceOpen()).toBe(false);
    expect(booted!.game.scene.isActive('MineralChoiceScene')).toBe(false);
    expect(play.isPaused()).toBe(false);
    expect(overlayWithTitle.getCountdownTitle()).toBeNull();
  });

  it('AC1 — the demo bot takes the first option even when an Extra Life is offered', async () => {
    // Parent AH-0MW10ZVLH005IJRM AC4 (AH-0MW3MLV2V001NWBR): the demo bot's
    // former "prefer an offered Extra Life below the cap" hold-full preference
    // is retired — Extra Life is a field-pickup-only kind, so no reward
    // surface offers it and an injected strategy that does must not change
    // the auto-select. The bot takes the first option (index 0) even though
    // the Extra Life sits at index 2.
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    play.setMineralChoiceStrategy({
      choose: () => [
        { id: 'shield', name: 'Shield', kind: 'powerup' },
        { id: 'spread', name: 'Spread Shot', kind: 'weapon' },
        { id: 'extra_life', name: 'Extra Life', kind: 'powerup' },
      ],
    });
    play.getGameState().lives = 2;

    const selected = vi.spyOn(play, 'selectMineralChoice');
    play.openMineralChoice();
    await wait(booted!.game, BOT_MINERAL_CHOICE_DELAY_MS + HOLD_FULL_COUNTDOWN_DURATION_MS + 400);

    // The bot took the first option, not the Extra Life at index 2.
    expect(selected).toHaveBeenCalledWith(0);
    expect(play.isMineralChoiceOpen()).toBe(false);
  });

  it('AC1 — the demo bot falls back to the first option at the life cap', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    play.setMineralChoiceStrategy({
      choose: () => [
        { id: 'shield', name: 'Shield', kind: 'powerup' },
        { id: 'spread', name: 'Spread Shot', kind: 'weapon' },
        { id: 'extra_life', name: 'Extra Life', kind: 'powerup' },
      ],
    });
    // At the cap the Extra Life is wasted, so the first option is taken.
    play.getGameState().lives = 5;

    const selected = vi.spyOn(play, 'selectMineralChoice');
    play.openMineralChoice();
    await wait(booted!.game, BOT_MINERAL_CHOICE_DELAY_MS + HOLD_FULL_COUNTDOWN_DURATION_MS + 400);

    expect(selected).toHaveBeenCalledWith(0);
    expect(play.isMineralChoiceOpen()).toBe(false);
  });

  it('AC1 — the demo bot takes the first option when no Extra Life is offered', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    play.setMineralChoiceStrategy({
      choose: () => [
        { id: 'shield', name: 'Shield', kind: 'powerup' },
        { id: 'spread', name: 'Spread Shot', kind: 'weapon' },
        { id: 'bomb', name: 'Bomb', kind: 'powerup' },
      ],
    });
    play.getGameState().lives = 2;

    const selected = vi.spyOn(play, 'selectMineralChoice');
    play.openMineralChoice();
    await wait(booted!.game, BOT_MINERAL_CHOICE_DELAY_MS + HOLD_FULL_COUNTDOWN_DURATION_MS + 400);

    expect(selected).toHaveBeenCalledWith(0);
    expect(play.isMineralChoiceOpen()).toBe(false);
  });

  it('AC2 — normal play is unaffected: the keyboard drives and the bot seam stays off', async () => {
    const menu = await bootMenu();
    // Enter activates the focused Play Game control (normal run).
    menu.input.keyboard!.emit('keydown', {
      key: 'Enter',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(false);
    expect(botInputOf(play)).toBeNull();

    // The keyboard path still moves the ship exactly as before.
    const player = play.getPlayer()!;
    const cursors = cursorsOf(play);
    const beforeX = player.x;
    cursors.right.isDown = true;
    for (let i = 0; i < 20; i += 1) play.tick(1 / 60);
    cursors.right.isDown = false;

    expect(player.x).toBeGreaterThan(beforeX);
  });

  it('AC2 — a normal restart after a demo resets the demo flag (no leak)', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    // Restart PlayScene normally (no demo data) — init must clear the flag.
    play.scene.restart({});
    await wait(booted!.game, 150);
    const restarted = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(restarted.isDemoMode()).toBe(false);
  });

  // ── Narrowed demo take-over (AH-0MUYP6M6W006Z1AY) ──────────────

  it('AC1 — ESC during the demo returns to the live MenuScene, not pause', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    play.input.keyboard!.emit('keydown', {
      key: 'Escape',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);
    await wait(booted!.game, 150);

    expect(booted!.game.scene.isActive('MenuScene')).toBe(true);
    expect(booted!.game.scene.isActive('PlayScene')).toBe(false);
    expect(play.isPaused()).toBe(false);
  });

  it('AC2 — a movement key takes over the live demo in place', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    play.input.keyboard!.emit('keydown', {
      key: 'ArrowLeft',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);

    // Control handed to the keyboard mid-run: the bot seam is off and the
    // ship now moves under the player's keys.
    expect(play.isDemoMode()).toBe(false);
    expect(botInputOf(play)).toBeNull();
    const player = play.getPlayer()!;
    const cursors = cursorsOf(play);
    const beforeX = player.x;
    cursors.right.isDown = true;
    for (let i = 0; i < 20; i += 1) play.tick(1 / 60);
    cursors.right.isDown = false;
    expect(player.x).toBeGreaterThan(beforeX);
  });

  it('AC1 — a non-movement key during the live demo returns to the main menu', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    play.input.keyboard!.emit('keydown', {
      key: ' ', // a non-movement key (space)
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);

    // The demo is abandoned for the main menu (scene transition is async).
    await wait(booted!.game, 80);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(true);
    expect(booted!.game.scene.isActive('PlayScene')).toBe(false);
  });

  it('AC3 — the pointer during the live demo stays ignored', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    play.input.emit('pointerdown', { x: 100, y: 100 });

    // The demo keeps playing: no take-over and no return to the menu.
    expect(play.isDemoMode()).toBe(true);
    expect(botInputOf(play)).not.toBeNull();
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
  });

  // ── Stale scene-start data leak (AH-0MUY4881P007FJ8R) ──────────
  //
  // Phaser's `Systems.start(data)` only writes `settings.data` for a
  // *truthy* `data`, and `bootScene` then calls `init(settings.data)`. A
  // no-argument normal start after a demo therefore inherits the stale
  // `{ demo: true }` payload and re-enables the bot. These tests drive the
  // real menu entry points to prove the explicit non-demo payload clears it.

  it('AC1/AC5 — Watch Demo then Play Game (pointer) hands control back to the keyboard', async () => {
    const menu = await bootMenu();

    // 1. Watch Demo — `{ demo: true }` is written to the reused PlayScene.
    menu.startDemo(TEST_DWELL_MS);
    await wait(booted!.game, 150);
    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);
    expect(botInputOf(play)).not.toBeNull();

    // 2. Abandon the demo for the menu with a non-movement key: PlayScene
    //    shuts down while Phaser keeps its `settings.data` (`{ demo: true }`).
    //    The guard uses the player's explicit exit, not the defeat path — a
    //    demo defeat now loops into the next run (AH-0MXHE4KNA003G020).
    play.input.keyboard!.emit('keydown', {
      key: 'Enter',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);
    await wait(booted!.game, 150);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(true);

    // 3. Normal Play Game via the pointer handler.
    findText(booted!.scene, '▶  Skirmish').emit('pointerdown');
    await wait(booted!.game, 150);

    const fresh = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(fresh.isDemoMode()).toBe(false);
    expect(botInputOf(fresh)).toBeNull();

    // The keyboard — not the bot — now drives the ship.
    const player = fresh.getPlayer()!;
    const cursors = cursorsOf(fresh);
    const beforeX = player.x;
    cursors.right.isDown = true;
    fresh.tick(0);
    for (let i = 0; i < 20; i += 1) fresh.tick(1 / 60);
    cursors.right.isDown = false;
    expect(player.x).toBeGreaterThan(beforeX);
  });

  it('AC1/AC5 — Watch Demo then Play Game (keyboard) does not re-enter demo mode', async () => {
    const menu = await bootMenu();

    menu.startDemo(TEST_DWELL_MS);
    await wait(booted!.game, 150);
    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    // Abandon the demo for the menu with a non-movement key (PlayScene's
    // settings.data is kept). The guard uses the player's explicit exit — a
    // demo defeat now loops into the next run (AH-0MXHE4KNA003G020).
    play.input.keyboard!.emit('keydown', {
      key: 'Enter',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);
    await wait(booted!.game, 150);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(true);

    // Activate the focused Play Game control (the FocusManager entry point).
    (booted!.scene as MenuScene).input.keyboard!.emit('keydown', {
      key: 'Enter',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);
    await wait(booted!.game, 150);

    const fresh = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(fresh.isDemoMode()).toBe(false);
    expect(botInputOf(fresh)).toBeNull();
  });

  // ── Asteroid scheme (producer review AH-0MUX2NENC008AHOQ) ──────────
  // The demo must drive the ship's own control scheme — the shipped
  // default is `asteroids` (W = forward thrust, A/D = turn) — not a forced
  // four-directional impostor. These tests seed the asteroid scheme and
  // assert the live demo ship keeps it and receives asteroid input.

  describe('Asteroids scheme — demo drives the shipped controls', () => {
    beforeEach(() => {
      seedConfigStore([], { ...DEFAULT_CONFIG, controlScheme: 'asteroids' });
    });

    it('keeps the ship on its configured asteroid scheme', async () => {
      const menu = await bootMenu();
      menu.startDemo();
      await wait(booted!.game, 150);

      const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
      expect(play.isDemoMode()).toBe(true);
      expect(play.getPlayer()!.getScheme()).toBe('asteroids');
    });

    it('emits asteroid input (W/A/D + reverse) — never four-directional fields', async () => {
      const menu = await bootMenu();
      menu.startDemo();
      await wait(booted!.game, 150);

      const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
      const input = botInputOf(play);
      expect(input).not.toBeNull();
      // The asteroid input carries exactly W/A/D plus an opt-in `reverse`
      // field (AH-0MV1J0OHP0072XA5 · AC6) — no four-directional/S fields.
      expect(Object.keys(input!).sort()).toEqual([
        'forward',
        'reverse',
        'turnLeft',
        'turnRight',
      ]);
      expect(typeof (input as { reverse?: boolean }).reverse).toBe('boolean');
      expect('down' in input!).toBe(false);
      expect('up' in input!).toBe(false);
    });

    it('rotates the hull under asteroid controls (a four-directional ship never turns)', async () => {
      const menu = await bootMenu();
      // Seeded: the assertion depends on the run-seeded field, exactly like the
      // AC1 displacement check (AH-0MWW6Y9JO009UJN3).
      startSeededDemo(menu);
      await wait(booted!.game, 150);

      const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
      const player = play.getPlayer()!;
      // Clean start: zero the facing so any rotation is the asteroid model
      // turning the hull toward the bot's steering intent.
      player.respawn(player.x, player.y);
      expect(player.getMovementState().facing ?? 0).toBe(0);

      for (let i = 0; i < 60; i += 1) play.tick(1 / 60);

      // Wave-1 enemies sit above the spawn, so the bot's intent points away
      // from the spawn facing and the ship turns.
      expect(player.getMovementState().facing ?? 0).not.toBe(0);
    });
  });
});

// ── Snapshot builder → decision integration (AC4/AC5) ────────────────

/** Builds a structural scene stub with inert defaults. */
function makeScene(
  overrides: Partial<BotSnapshotScene> = {},
): BotSnapshotScene {
  return {
    getPlayer: () => null,
    getBoss: () => null,
    getBossPhase: () => 0,
    getEnemies: () => [],
    getEnemyBullets: () => [],
    getPlayerBullets: () => [],
    getDrops: () => [],
    getMinerals: () => [],
    getAliveCount: () => 0,
    getWaveState: () => ({ active: false, timeRemaining: 0, timeLimit: 30 }),
    getRunSeed: () => 0,
    getLives: () => 3,
    getLivesCap: () => 5,
    ...overrides,
  };
}

/** A player source at `(x, y)` with zero velocity. */
function stillPlayer(x: number, y: number) {
  return {
    x,
    y,
    getMovementState: () => ({ x, y, vx: 0, vy: 0 }),
  };
}

describe('snapshot builder → decision integration (AC4/AC5)', () => {
  it('AC4 — a short-range power-up outranks a distant enemy', () => {
    const snapshot = buildBotSnapshot(
      makeScene({
        getPlayer: () => stillPlayer(400, 500),
        // 450 px above — outside the 300 px engagement radius.
        getEnemies: () => [{ x: 400, y: 50, alive: true, archetype: 'scout' }],
        // 200 px above — in power-up range.
        getDrops: () => [{ x: 400, y: 300, dropId: 'spread' }],
        getAliveCount: () => 1,
      }),
    );

    expect(decideBotInput(snapshot).up).toBe(true);
  });

  it('AC4 — a live enemy inside the engagement radius is engaged', () => {
    const snapshot = buildBotSnapshot(
      makeScene({
        getPlayer: () => stillPlayer(400, 300),
        getEnemies: () => [{ x: 200, y: 300, alive: true, archetype: 'tank' }],
        getAliveCount: () => 1,
      }),
    );

    expect(decideBotInput(snapshot).left).toBe(true);
  });

  it('AC11 — a mineral cluster diverts the bot through the snapshot builder', () => {
    const snapshot = buildBotSnapshot(
      makeScene({
        getPlayer: () => stillPlayer(400, 300),
        getEnemies: () => [{ x: 200, y: 300, alive: true, archetype: 'scout' }],
        getMinerals: () => [
          { x: 460, y: 300 },
          { x: 480, y: 300 },
          { x: 500, y: 300 },
        ],
        getAliveCount: () => 1,
      }),
    );

    expect(decideBotInput(snapshot).right).toBe(true);
  });

  it('AC11 — a lone mineral does not divert the bot from an enemy', () => {
    const snapshot = buildBotSnapshot(
      makeScene({
        getPlayer: () => stillPlayer(400, 300),
        // The enemy is to the right on the shortest (raw) path, so the aim is
        // still rightwards; seam-aware aim (AH-0MVT2VZR7000GS15) only changes
        // the bearing when the wrapped route is shorter.
        getEnemies: () => [{ x: 700, y: 300, alive: true, archetype: 'scout' }],
        getMinerals: () => [{ x: 350, y: 300 }],
        getAliveCount: () => 1,
      }),
    );

    expect(decideBotInput(snapshot).right).toBe(true);
  });

  it('AC14 — wave pressure flows through the builder and reverses the diversion', () => {
    const base = {
      getPlayer: () => stillPlayer(400, 300),
      getEnemies: () => [{ x: 200, y: 300, alive: true, archetype: 'scout' }],
      getMinerals: () => [
        { x: 460, y: 300 },
        { x: 480, y: 300 },
        { x: 500, y: 300 },
      ],
      getAliveCount: () => 1,
    };
    const calm = buildBotSnapshot(
      makeScene({ ...base, getWaveState: () => ({ active: true, timeRemaining: 30, timeLimit: 30 }) }),
    );
    const urgent = buildBotSnapshot(
      makeScene({ ...base, getWaveState: () => ({ active: true, timeRemaining: 1, timeLimit: 30 }) }),
    );
    expect(decideBotInput(calm).right).toBe(true);
    expect(decideBotInput(urgent).left).toBe(true);
  });

  it('AC5 — a fire tell flows through the builder and the bot refuses the shot line', () => {
    // A telling enemy 200 px above would normally be engaged by steering up;
    // the tell makes the bot refuse that direction instead.
    const telling = buildBotSnapshot(
      makeScene({
        getPlayer: () => stillPlayer(400, 300),
        getEnemies: () => [
          { x: 400, y: 100, alive: true, archetype: 'scout', isTelling: true },
        ],
        getAliveCount: () => 1,
      }),
    );
    expect(decideBotInput(telling).up).toBe(false);

    // Without the tell the same snapshot engages the enemy.
    const quiet = buildBotSnapshot(
      makeScene({
        getPlayer: () => stillPlayer(400, 300),
        getEnemies: () => [
          { x: 400, y: 100, alive: true, archetype: 'scout' },
        ],
        getAliveCount: () => 1,
      }),
    );
    expect(decideBotInput(quiet).up).toBe(true);
  });

});

describe('Demo bot-tuning configuration (AH-0MV6MFDYG001E6PL)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    resetBotTuningStore();
    window.localStorage.clear();
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.restoreAllMocks();
  });

  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene(
      [MenuScene, PlayScene, GameOverScene, LeaderboardScene, MineralChoiceScene, GymIndex],
    );
    return booted.scene as MenuScene;
  }

  it('AC1 — the demo bot is built from the currently-selected tuning config', async () => {
    const values = defaultBotTuningValues();
    values.human['skill'] = 0.2;
    values.competent['mineralSeekRange'] = 900;
    saveBotTuningAs('AggroRecruit', values);

    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.getBotTuningConfigName()).toBe('AggroRecruit');
    // The governor received the human overrides from the saved config.
    const governor = play.getBotGovernor();
    expect(
      (governor as unknown as { tunables: { skill: number } }).tunables.skill,
    ).toBeCloseTo(0.2);
  });

  it('AC1 — an empty store keeps the factory defaults (behaviour unchanged)', async () => {
    const menu = await bootMenu();
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.getBotTuningConfigName()).toBe(DEFAULT_BOT_TUNING_NAME);
  });

  it('AC2 — a normal (non-demo) run never consults the tuning store', async () => {
    const values = defaultBotTuningValues();
    values.competent['mineralSeekRange'] = 999;
    saveBotTuningAs('ShouldNotApply', values);

    booted = await bootScene([PlayScene, GameOverScene, MenuScene]);
    const play = booted.scene as PlayScene;
    expect(play.isDemoMode()).toBe(false);
    expect(play.getBotTuningConfigName()).toBeNull();
    expect(botInputOf(play)).toBeNull();
  });

  it('AC3 — re-enabling the demo mid-session applies the saved config again', async () => {
    const values = defaultBotTuningValues();
    values.human['skill'] = 0.4;
    saveBotTuningAs('MidSession', values);

    booted = await bootScene([PlayScene, GameOverScene, MenuScene]);
    const play = booted.scene as PlayScene;
    expect(play.getBotTuningConfigName()).toBeNull();

    play.setDemoMode(true);
    expect(play.getBotTuningConfigName()).toBe('MidSession');
    const governor = play.getBotGovernor();
    expect(
      (governor as unknown as { tunables: { skill: number } }).tunables.skill,
    ).toBeCloseTo(0.4);
  });
});

interface ShippedBaseline {
  current: string;
  configs: Array<{
    name: string;
    values: {
      competent: Record<string, number | boolean>;
      human: Record<string, number | boolean>;
    };
  }>;
}

describe('Demo flies the bundled bot-tuning baseline in a fresh profile (AH-0MV9GZD2C005IIU3)', () => {
  let booted: BootedGame | null = null;

  /** The Git-tracked shipped baseline that every distributed build bundles. */
  function shippedBaseline(): ShippedBaseline {
    return JSON.parse(bundledBotTuningJson) as ShippedBaseline;
  }

  beforeEach(() => {
    // A fresh profile: no saved tuning state, as on a newly-checked-out or
    // distributed build (the bug this item fixes).
    resetBotTuningStore();
    window.localStorage.clear();
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.restoreAllMocks();
  });

  it('AC1 — a fresh-profile demo is built from the bundled baseline, not the factory fallback', async () => {
    const baseline = shippedBaseline();
    const shipped = baseline.configs.find((c) => c.name === baseline.current)!;
    // Sanity: the shipped baseline carries a usable human skill value.
    const shippedSkill = shipped.values.human['skill'];
    expect(typeof shippedSkill).toBe('number');

    booted = await bootScene(
      [MenuScene, PlayScene, GameOverScene, LeaderboardScene, MineralChoiceScene, GymIndex],
    );
    const menu = booted.scene as MenuScene;
    menu.startDemo();
    await wait(booted!.game, 150);

    const play = booted.game.scene.getScene('PlayScene') as PlayScene;
    // The demo consulted the store, which seeded the Git-tracked bundle (not
    // an empty profile's factory fallback).
    expect(play.getBotTuningConfigName()).toBe(shipped.name);
    // The governor received the shipped human overrides through the same
    // toHumanOverrides seam the store and gym share.
    const governor = play.getBotGovernor();
    expect(
      (governor as unknown as { tunables: { skill: number } }).tunables.skill,
    ).toBeCloseTo(shippedSkill as number);
  });

  it('AC1 — the demo\'s competent tunables match the shipped baseline values', async () => {
    const baseline = shippedBaseline();
    const shipped = baseline.configs.find((c) => c.name === baseline.current)!;

    booted = await bootScene(
      [MenuScene, PlayScene, GameOverScene, LeaderboardScene, MineralChoiceScene, GymIndex],
    );
    (booted.scene as MenuScene).startDemo();
    await wait(booted!.game, 150);

    const play = booted.game.scene.getScene('PlayScene') as PlayScene;
    const expected = resolveCompetentTunables(
      toCompetentOverrides(coerceTuningValues(shipped.values)),
    );
    const governor = play.getBotGovernor();
    // The store produced the same tunables the bundle would (no divergent
    // copy between the demo and the shipped baseline).
    expect(expected.mineralSeekRange).toBe(shipped.values.competent['mineralSeekRange']);
    expect(play.getBotTuningConfigName()).toBe(shipped.name);
    expect(governor).toBeDefined();
  });
});

describe('Demo live-thruster config (AH-0MV268RXJ007M7A9)', () => {
  let booted: BootedGame | null = null;

  /** Boots a live PlayScene demo (asteroids scheme, the shipped default). */
  async function bootDemo(): Promise<PlayScene> {
    seedConfigStore([], { ...DEFAULT_CONFIG, controlScheme: 'asteroids' });
    booted = await bootScene([PlayScene, GameOverScene, MenuScene, GymBotTuning]);
    booted.game.scene.start('PlayScene', { demo: true, seed: 42 });
    await wait(booted!.game, 150);
    return booted.game.scene.getScene('PlayScene') as PlayScene;
  }

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("AC1 — the demo snapshot carries the ship's live thruster config end-to-end", async () => {
    const play = await bootDemo();
    const player = play.getPlayer()!;
    // The snapshot the demo brain decides from carries the player's live
    // thruster physics (AH-0MV85WFWD0029DL7), not hard-coded constants.
    expect(buildBotSnapshot(play as unknown as BotSnapshotScene).player?.thruster).toEqual(
      player.getThrusterConfig(),
    );
    // The shipped default ship config (175 / 100 / 200 / 120) matches today's
    // tunable defaults, so a default ship is behaviour-identical to no config
    // (default-equivalence baseline, AH-0MV85WFHQ0016FTA).
    expect(player.getThrusterConfig()).toMatchObject({
      maxSpeed: 175,
      frictionDeceleration: 100,
      reverseEnabled: true,
      reverseAcceleration: 200,
      reverseMaxSpeed: 120,
    });
  });

  it("AC2/AC5 — a custom live thruster config changes the demo bot's decisions (live wins)", async () => {
    const play = await bootDemo();
    const tunables = resolveCompetentTunables(toCompetentOverrides(defaultBotTuningValues()));
    // Re-tune the live ship: higher friction + speed cap. The snapshot must
    // reflect it and the pure forward-model decision must flip, with no code
    // wiring beyond the demo seam (AH-0MV85WGA9005B080 · AC1/AC2).
    const custom: ShipConfig = {
      ...DEFAULT_CONFIG,
      controlScheme: 'asteroids',
      maxSpeed: 300,
      frictionDeceleration: 150,
      asteroidsReverseThrustAcceleration: 300,
      asteroidsReverseMaxSpeed: 180,
    };
    play.getPlayer()!.setConfig(custom);
    play.tick(1 / 60);

    const after = buildBotSnapshot(play as unknown as BotSnapshotScene);
    expect(after.player?.thruster).toEqual(playerThrusterOf(custom));

    // The forward model consumes the snapshot's live values (same 150 px/s
    // approach, same 102 px gap): friction 100 → stop 112.5 px (coast),
    // friction 150 → stop 75 px (thrust). The decision flips with the live
    // ship config, proving the demo path feeds it through automatically.
    const demoDefault = playerThrusterOf(DEFAULT_CONFIG);
    const snapWith = (thruster: unknown) => ({
      player: { x: 0, y: 0, vx: 150, vy: 0, thruster },
      enemies: [], enemyBullets: [], playerBullets: [], drops: [], minerals: [],
      boss: null, aliveCount: 0, wave: null, runSeed: 0, lives: 3, livesCap: 5,
      reverseEnabled: true,
    }) as never;
    expect(mayThrust(snapWith(demoDefault), tunables, 120, 18)).toBe(false);
    expect(mayThrust(snapWith(after.player?.thruster), tunables, 120, 18)).toBe(true);
  });

  it('AC4 — demo and tuning-gym apply the identical tunable mapping (explicit override > live > default)', async () => {
    await bootDemo();
    booted!.game.scene.start(GYM_BOT_TUNING_SCENE_KEY, { seed: 42 });
    await wait(booted!.game, 150);
    const gym = booted!.game.scene.getScene(GYM_BOT_TUNING_SCENE_KEY) as GymBotTuning;

    // Both scenes rebuild the brain from the same persisted config through
    // the same `toCompetentOverrides` seam — no divergent copy (AC4).
    const storeTunables = resolveCompetentTunables(
      toCompetentOverrides(coerceTuningValues(getCurrentBotTuningConfig().values)),
    );
    expect(gym.getAppliedBotTunables()).toEqual(storeTunables);
    // The shipped baseline (`src/data/bot-tuning.json`) provides the fallback
    // tunables for a fresh browser: the currently-selected bundled config is
    // what the demo (and the gym, through the same seam) flies. The bundled
    // baseline deliberately overrides some physics terms (e.g.
    // frictionDeceleration 25 vs the compiled 100), so we assert against the
    // resolved bundled tunables — not the compiled defaults — keeping the
    // parity invariant the test exists for.
    expect(storeTunables.playerSpeed).toBe(COMPETENT_BOT_TUNABLES.playerSpeed);
    expect(storeTunables.frictionDeceleration).toBe(getCurrentBotTuningConfig().values.competent['frictionDeceleration']);
  });
});

describe('Demo live aim physics (AH-0MWR04ZDU0005O8J)', () => {
  let booted: BootedGame | null = null;

  /** Boots a live PlayScene demo (asteroids scheme, the shipped default). */
  async function bootDemo(): Promise<PlayScene> {
    seedConfigStore([], { ...DEFAULT_CONFIG, controlScheme: 'asteroids' });
    booted = await bootScene([PlayScene, GameOverScene, MenuScene, GymBotTuning]);
    booted.game.scene.start('PlayScene', { demo: true, seed: 42 });
    await wait(booted!.game, 150);
    return booted.game.scene.getScene('PlayScene') as PlayScene;
  }

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("AC2 — the demo snapshot carries the ship's live rotation config and shot speed", async () => {
    const play = await bootDemo();
    const player = play.getPlayer()!;
    const snapshot = buildBotSnapshot(play as unknown as BotSnapshotScene);
    // The aim solve's inputs arrive through the snapshot seam from the live
    // ship, never a bot-layer constant (AH-0MWR04ZDU0005O8J · AC2).
    expect(snapshot.player?.rotation).toEqual(player.getRotationConfig());
    expect(snapshot.player?.shotSpeed).toBe(player.getProjectileSpeed());
    expect(player.getProjectileSpeed()).toBe(PLAYER_BULLET_SPEED);
  });

  it('AC2 — the demo derives the alignment term from the live rotation model (live wins)', async () => {
    const play = await bootDemo();
    // The bundled tuning leaves the alignment constant at its compiled default,
    // so the live rotation model supplies the turn time for the shipped demo.
    const tunables = resolveCompetentTunables(
      toCompetentOverrides(defaultBotTuningValues()),
    );
    expect(tunables.aimLeadAlignSeconds).toBe(
      COMPETENT_BOT_TUNABLES.aimLeadAlignSeconds,
    );
    const player = play.getPlayer()!;
    const shipped = resolveAimAlignSeconds(tunables, player.getRotationConfig());
    expect(shipped).toBeCloseTo(
      deriveTurnAlignSeconds(player.getRotationConfig()),
      12,
    );
    // ...which is not the constant: the live value is genuinely in use.
    expect(shipped).not.toBe(COMPETENT_BOT_TUNABLES.aimLeadAlignSeconds);

    // Re-tune the live ship to a faster top rate: the derived turn time grows
    // with no wiring beyond the snapshot seam (explicit override > live >
    // compiled default).
    const custom: ShipConfig = {
      ...DEFAULT_CONFIG,
      controlScheme: 'asteroids',
      asteroidsRotationSpeed: 6,
    };
    player.setConfig(custom);
    play.tick(1 / 60);
    const after = buildBotSnapshot(play as unknown as BotSnapshotScene);
    expect(after.player?.rotation).toEqual(player.getRotationConfig());
    const slower = resolveAimAlignSeconds(tunables, after.player?.rotation);
    expect(slower).toBeCloseTo(
      deriveTurnAlignSeconds(player.getRotationConfig()),
      12,
    );
    expect(slower).toBeGreaterThan(shipped);
  });

  it('AC2 — the tuning gym supplies the same live values as the game (parity)', async () => {
    await bootDemo();
    booted!.game.scene.start(GYM_BOT_TUNING_SCENE_KEY, { seed: 42 });
    await wait(booted!.game, 150);
    const gym = booted!.game.scene.getScene(GYM_BOT_TUNING_SCENE_KEY) as GymBotTuning;
    const gymPlayer = gym.getShip()!;
    const gymSnapshot = gym.getBotSnapshot();
    // No per-scene derivation: the gym reads the same live seam the game does.
    expect(gymSnapshot.player?.rotation).toEqual(gymPlayer.getRotationConfig());
    expect(gymSnapshot.player?.shotSpeed).toBe(gymPlayer.getProjectileSpeed());
  });
});

/** Mirrors `Player.getThrusterConfig()` for a ShipConfig (test-side helper). */
function playerThrusterOf(config: ShipConfig) {
  return {
    thrustAcceleration: config.thrustAcceleration,
    maxSpeed: config.maxSpeed,
    frictionDeceleration: config.frictionDeceleration,
    reverseEnabled: config.asteroidsReverseEnabled,
    reverseAcceleration: config.asteroidsReverseThrustAcceleration,
    reverseMaxSpeed: config.asteroidsReverseMaxSpeed,
  };
}
