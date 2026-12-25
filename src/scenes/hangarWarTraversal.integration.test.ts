/**
 * Hangar War attract-traversal integration test (AH-0MVUXCBBK004EJIP).
 *
 * Epic AC10 / this item's AC2–AC3: **attract mode never stalls.** This suite
 * drives the whole new surface with the bot — menu → map → **config** →
 * (weakest hex) deployment → map → hangar — and asserts that:
 *
 * - every screen advances within a bounded time (the traversal dwell) with no
 *   player input;
 * - the map opens the **config screen** pre-targeted at the weakest adjacent
 *   hex, the config buys the cheapest useful unlock, and then deploys at the
 *   carried target (AH-0MWMT4S5U001EGDF: `map → config → deployment`);
 * - the between-sortie tick record is carried onto the hex map, so the numbers
 *   behind every hold/fall arrive on the map (the separate report screen is
 *   gone, AH-0MWEXHODJ0067PSJ);
 * - **no defence battle is ever simulated** — after a deployment ends the map
 *   is the next screen (no second run scene, no report);
 * - the demo never writes the player's war (the seeded payload is unchanged in
 *   `localStorage`).
 *
 * The between-sortie hop used to be a separate report screen
 * (`menu → map → deployment → report → map`). Every route assertion below pins
 * the post-change surface — a deployment ends straight on the map — so a
 * regression that reintroduces a report hop (or stalls the traversal at the run
 * end) fails here.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  advanceGame,
  bootScene,
  stepGameUntil,
  type BootedGame,
} from '../test/gameHarness';
import { DEFAULT_CONFIG } from '../core/config';
import { seedConfigStore } from '../core/configStore';
import {
  createDefaultPayload,
  loadHangarWarPayload,
  saveHangarWarPayload,
} from '../core/hangarWar/hangarWarStore';
import {
  materialiseRing,
  resolveHexCapture,
} from '../core/hangarWar/captureCycle';
import { authoredRingBaseMass } from '../core/hangarWar/hexDefence';
import {
  createRingState,
  ringDefinitionsFor,
} from '../core/hangarWar/hexRing';
import { buildHexMapModel, pickAttractHex } from '../core/hangarWar/hexIntel';
import { runSalvageFromRun } from '../core/hangarWar/salvageBanking';
import type { HangarWarPayload } from '../core/hangarWar/types';
import { GENERATED_RING_DEFINITIONS } from '../core/hangarWar/__fixtures__/generatedRings';
import { HANGAR_WAR_TRAVERSAL_DWELL_MS } from '../ai/hangarWarTraversal';
import {
  injectMiniBossCampaign,
  winLiveDeployment,
} from '../test/hangarWarWinHarness';
import { MenuScene } from './MenuScene';
import { HexMapScene } from './HexMapScene';
import { HangarScene } from './HangarScene';
import { PlayScene } from './PlayScene';
import {
  MINI_BOSS_WHEEL_SCENE_KEY,
  MiniBossWheelScene,
} from './MiniBossWheelScene';
import { GameOverScene } from './GameOverScene';
import { LeaderboardScene } from './LeaderboardScene';
import { MineralChoiceScene } from './MineralChoiceScene';

// Every test here boots a full Phaser game and walks the whole attract
// surface (menu → map → deployment → map, and the mini-boss win path), so the
// per-test work is real scene-graph boot plus simulated stepping — several
// seconds even on a quiet host. Under full-suite parallel load that work
// drifts past the Vitest 5 s default and the test is killed with
// `Test timed out in 5000ms` and no assertion failure (AH-0MWMNFAHM006UOYF,
// environmental-saturation family AH-0MVSBEIVK003XAFB). The traversal bounds
// below (`STEP_FRAMES`, `until`) stay the behavioural contract — this budget
// is only the wall-clock bound, with headroom that still fails a genuine hang.
// See docs/dev/test-suite-timing.md, "Per-file timing budgets".
vi.setConfig({ testTimeout: 30000 });

/** Short per-screen dwell so the traversal runs in test time, not wall time. */
const DWELL_MS = 80;

/**
 * Frame budget for one screen change (~3 s of simulated time at 60 fps).
 *
 * A screen change lands a few frames after the dwell timer fires (Phaser
 * applies a queued scene start on the next frame), so the budget is generous
 * against the 80 ms test dwell and still a hard, failing bound: a traversal
 * that stalls throws instead of leaving the suite waiting.
 */
const STEP_FRAMES = 180;

/** A war with an unheld ring 1 and salvage for exactly one cheap unlock. */
function demoPayload(): HangarWarPayload {
  const ring = createRingState(1, GENERATED_RING_DEFINITIONS);
  return {
    version: 1,
    seed: 0x5eed_1234,
    hangar: {
      bankedMinerals: 100,
      bankedCores: 1,
      unlockedHulls: ['hull-1'],
      unlockedWeapons: ['spread'],
      ownedModifiers: [],
      activeHull: 'hull-1',
      activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
    },
    ring: { ringIndex: ring.ringIndex, hexes: ring.hexes },
    pendingAttacks: [],
    bestScore: 0,
  };
}

/** Ends the live run deterministically on its final life. */
function killPlayer(scene: PlayScene): void {
  scene.getGameState().lives = 1;
  (scene as unknown as { onPlayerHit(): void }).onPlayerHit();
}

describe('Hangar War attract traversal (AH-0MVUXCBBK004EJIP)', () => {
  let booted: BootedGame | null = null;
  let seeded: HangarWarPayload;

  beforeEach(() => {
    // The demo bot flies the four-directional scheme the demo suites seed.
    seedConfigStore([], { ...DEFAULT_CONFIG, controlScheme: 'fourDirectional' });
    seeded = demoPayload();
    saveHangarWarPayload(seeded);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
  });

  /** Boots the whole surface and returns the live menu. */
  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene([
      MenuScene,
      HexMapScene,
      HangarScene,
      PlayScene,
      GameOverScene,
      LeaderboardScene,
      MineralChoiceScene,
      MiniBossWheelScene,
    ]);
    return booted.scene as MenuScene;
  }

/** The shared hold-full/mini-boss choice overlay (`HexMapScene`'s own key). */
const MINERAL_CHOICE_SCENE_KEY = 'MineralChoiceScene';

  const active = (key: string): boolean => booted!.game.scene.isActive(key);
  const sceneOf = <T>(key: string): T =>
    booted!.game.scene.getScene(key) as T;

  /**
   * Steps the stopped game, frame by frame, until `predicate` holds.
   *
   * Throws once `STEP_FRAMES` frames are spent, so "the traversal advances" is
   * asserted against a bound rather than a fixed sleep: the screen may appear
   * on any frame after its dwell timer fires.
   */
  const until = (label: string, predicate: () => boolean): void =>
    stepGameUntil(booted!.game, label, predicate, STEP_FRAMES);

  /** The scene-start payload a screen was entered with (Phaser keeps it). */
  const dataOf = (scene: Phaser.Scene): Record<string, unknown> =>
    (scene.sys.settings.data ?? {}) as Record<string, unknown>;

  it(
    'drives menu → map → config → deployment → map → hangar without a report screen',
    async () => {
      const menu = await bootMenu();
      expect(menu.sys.isActive()).toBe(true);

      // ── menu → map ────────────────────────────────────────────────
      menu.startHangarWarDemo(DWELL_MS);
      until('the map is shown', () => active('HexMapScene'));
      const mapOnEntry = sceneOf<HexMapScene>('HexMapScene');
      expect(mapOnEntry.isDemo()).toBe(true);
      // The attract cycle index and the dwell are carried into the traversal
      // (AH-0MXHE4NJS0092TUM).
      expect(dataOf(mapOnEntry)).toMatchObject({
        demoCycleIndex: 0,
        demoDwellMs: DWELL_MS,
      });

      // ── map → config (the weakest adjacent hex is carried as the target) ──
      until('the config screen is shown', () => active('HangarScene'));
      const config = sceneOf<HangarScene>('HangarScene');
      expect(config.isDemo()).toBe(true);
      expect(dataOf(config)).toMatchObject({
        demoCycleIndex: 0,
        demoDwellMs: DWELL_MS,
      });
      const targetHex = pickAttractHex(seeded);
      expect(config.getModel().deployRow.hexId).toBe(targetHex);

      // ── config: buy the cheapest useful unlock, then deploy there ──
      until('the config buys the cheapest useful unlock', () =>
        sceneOf<HangarScene>('HangarScene')
          .getPayload()
          .hangar.ownedModifiers.includes('hardened_plating'),
      );
      expect(
        sceneOf<HangarScene>('HangarScene').getPayload().hangar.bankedMinerals,
      ).toBe(20);

      // The config screen's own bounded demo advance deploys at the carried
      // target, so no hex battle starts without the config screen first.
      until('the deployment starts', () => active('PlayScene'));
      expect(active('PlayScene')).toBe(true);
      const play = sceneOf<PlayScene>('PlayScene');
      expect(play.isDemoMode()).toBe(true);
      expect(play.isHangarWarRun()).toBe(true);
      expect(dataOf(play)).toMatchObject({
        demoCycleIndex: 0,
        demoDwellMs: DWELL_MS,
      });
      const deployment = play.getHangarWarDeployment()!;
      expect(deployment.hexId).toBe(targetHex);
      // Nothing has simulated a defence: this is the normal bot-flown run.

      // ── deployment → map (the between-sortie report is rolled in) ─
      killPlayer(play);
      until('the map is shown after the run', () => active('HexMapScene'));
      // The run scene is gone: the map is reached without a second battle or
      // a report hop between sorties.
      expect(active('PlayScene')).toBe(false);
      const map = sceneOf<HexMapScene>('HexMapScene');
      // The map carries the ticked war forward: tick 0 was applied and the
      // payload now sits at tick 1.
      expect(map.getPayload().frontierTick).toBe(1);
      // The PlayScene → HexMapScene return keeps the attract cycle index and
      // the dwell override, so a later demo decision cannot drift
      // (AH-0MXHE4NJS0092TUM).
      expect(dataOf(map)).toMatchObject({
        demoCycleIndex: 0,
        demoDwellMs: DWELL_MS,
      });

      // ── map → hangar (the bot shops after a run) ─────────────────
      until('the hangar is shown', () => active('HangarScene'));
      const hangar = sceneOf<HangarScene>('HangarScene');
      expect(hangar.isDemo()).toBe(true);

      // ── hangar: the config purchase already happened this cycle, so the
      //    bounded shopping ends and it deploys at the shipped default ──
      until('the hangar deploys', () => active('PlayScene'));
      expect(sceneOf<PlayScene>('PlayScene').isHangarWarRun()).toBe(true);
      // Entered with no carried hex, the hangar targets the weakest unheld hex.
      expect(hangar.getModel().deployRow.hexId).toBe(
        pickAttractHex(map.getPayload()),
      );

      // ── and the loop keeps going: the next landing is tick 2 ──────
      killPlayer(sceneOf<PlayScene>('PlayScene'));
      stepGameUntil(
        booted!.game,
        'the map is shown for the second run',
        () => {
          const staged = sceneOf<HexMapScene>('HexMapScene').getPayload();
          return active('HexMapScene') && (staged.frontierTick ?? 0) >= 2;
        },
        600,
      );
      expect(
        sceneOf<HexMapScene>('HexMapScene').getPayload().frontierTick,
      ).toBe(2);
    },
  );

  it(
    'lands a winning demo deployment on a live map with no reward overlay',
    async () => {
      const menu = await bootMenu();
      menu.startHangarWarDemo(DWELL_MS);
      until('the map is shown', () => active('HexMapScene'));

      // Shorten the demo deployment: the compact mini-boss campaign is injected
      // before the run starts (the injected campaign survives `create()`).
      injectMiniBossCampaign(sceneOf<PlayScene>('PlayScene'));
      until('the deployment starts', () => active('PlayScene'));

      // Win through the shipped mini-boss path (real defeat, real sweep).
      winLiveDeployment(sceneOf<PlayScene>('PlayScene'));

      // The traversal must never stall, and a winning deployment presents **no**
      // reward overlay: the win banks a fixed mineral bonus instead (parent
      // AH-0MWEVNBMM000QFO2, producer Q1 = c / Q2 = a / Q3 = b, recorded
      // 2026-11-13). The demo therefore lands on a **live** map — no
      // paused-map-under-the-wheel beat, which is what the old wheel-on-win
      // ordering showed.
      let rewardSeen = false;
      stepGameUntil(
        booted!.game,
        'the winning demo deployment lands on the live map',
        () => {
          if (
            active(MINI_BOSS_WHEEL_SCENE_KEY) ||
            active(MINERAL_CHOICE_SCENE_KEY)
          ) {
            rewardSeen = true;
          }
          return active('HexMapScene');
        },
        900,
      );
      expect(rewardSeen).toBe(false);
      expect(booted!.game.scene.isActive('HexMapScene')).toBe(true);
      expect(booted!.game.scene.isPaused('HexMapScene')).toBe(false);
    },
  );

  it(
    'never simulates a defence battle or shows a report anywhere in the traversal',
    async () => {
      const menu = await bootMenu();
      menu.startHangarWarDemo(DWELL_MS);

      // Sample the surface in slices shorter than the dwell so a screen that is
      // up for one dwell cannot be stepped over between two observations, and
      // record every active scene. Each deployment is ended by the player's
      // death — the demo bot flies the run, so the test ends it deterministically
      // instead of waiting for the bot to die. The loop is bounded: the traversal
      // has to reach all three screens inside the budget, and the between-sortie
      // hop must be a map landing (no second battle, no report screen).
      const seen = new Set<string>();
      let landings = 0;
      let awaitingLanding = false;
      const sampleMs = Math.max(1, Math.floor(DWELL_MS / 4));
      // The loop runs until two between-sortie landings on the map (the
      // traversal must complete a full sortie cycle), bounded so a stall throws.
      for (let step = 0; step < 400 && landings < 2; step += 1) {
        await advanceGame(booted!.game, sampleMs);
        if (active('PlayScene')) {
          // Kill each deployment once. The `PlayScene` instance is reused
          // across `scene.start`s, so a per-instance marker would only ever
          // end the first sortie; `awaitingLanding` resets on each map landing
          // and therefore ends every subsequent deployment too.
          if (!awaitingLanding) {
            killPlayer(sceneOf<PlayScene>('PlayScene'));
            awaitingLanding = true;
          }
        } else if (awaitingLanding && active('HexMapScene')) {
          // A landed map after a deployment: the run scene is gone, so no
          // defence battle is running behind the map.
          awaitingLanding = false;
          landings += 1;
        }
        const activeKeys = booted!.game.scene.scenes
          .filter((scene) => scene.sys.isActive())
          .map((scene) => scene.sys.settings.key);
        for (const key of activeKeys) {
          seen.add(key);
        }
      }

      // Every screen the design names was demonstrated by the bot.
      expect(seen).toContain('HexMapScene');
      expect(seen).toContain('PlayScene');
      expect(seen).toContain('HangarScene');
      // No unexpected scene was ever started (the report is gone).
      expect(
        [...seen].sort(),
      ).toEqual(
        ['HangarScene', 'HexMapScene', 'PlayScene'].sort(),
      );
      // The loop completed between-sortie landings on the map.
      expect(landings).toBeGreaterThanOrEqual(2);
    },
  );

  it(
    'leaves the player’s stored war untouched (a demo is not progress)',
    async () => {
      const menu = await bootMenu();
      menu.startHangarWarDemo(DWELL_MS);

      // Drive a full cycle: deploy, finish the run, and let the map tick.
      until('the deployment starts', () => active('PlayScene'));
      killPlayer(sceneOf<PlayScene>('PlayScene'));
      until('the map is shown after the run', () => active('HexMapScene'));

      // The seeded save is byte-identical: no capture, tick, purchase or ring
      // change from the demo reached the versioned store.
      expect(loadHangarWarPayload()).toEqual(seeded);
    },
  );

  it('exposes the shared traversal dwell (one source of truth for the pacing)', () => {
    // The scenes and this test read the same constant, so a pacing change is a
    // one-line change rather than a hunt through the screens.
    expect(HANGAR_WAR_TRAVERSAL_DWELL_MS).toBeGreaterThan(0);
    expect(DWELL_MS).toBeLessThanOrEqual(HANGAR_WAR_TRAVERSAL_DWELL_MS);
  });
});


/**
 * On-demand materialisation integration (AH-0MWLE7628003D0V5).
 *
 * The authored table stops at ring 2; the frontier must not. This walks a
 * fresh war from ring 1 to ring 4 through the shipped capture cycle (no
 * authored ring definitions injected anywhere), then proves the generated
 * ring-4 hexes are displayable, tagged with generated intel and capturable.
 */
describe('on-demand ring materialisation — ring 4 reachable end to end (AH-0MWLE7628003D0V5)', () => {
  const SEED = 0x5eed_1234;

  function capstoneOf(ringIndex: number) {
    const definition = ringDefinitionsFor(SEED, ringIndex).find(
      (entry) => entry.weaponHex === true,
    );
    if (!definition) throw new Error(`ring ${ringIndex} has no capstone`);
    return definition;
  }

  it('rushes ring 1 → 2 → 3 → 4, then displays, tags and captures a ring-4 hex', () => {
    // A fresh war is materialised from its seed — the authored table is not
    // injected anywhere in this flow.
    let payload = materialiseRing(createDefaultPayload(SEED));
    expect(payload.ring.ringIndex).toBe(1);
    expect(payload.ring.hexes).toHaveLength(6);

    // Rush each ring: capturing only its weapon hex opens the next ring.
    for (let ringIndex = 1; ringIndex <= 3; ringIndex += 1) {
      const capstone = capstoneOf(ringIndex);
      const result = resolveHexCapture(payload, {
        hexId: capstone.id,
        defenderHullId: 'hull-1',
        salvage: runSalvageFromRun({
          runId: `rush-ring-${ringIndex}`,
          checkpointId: 'boss-victory',
          minerals: 0,
          cores: 0,
        }),
      });

      expect(result.ok, `ring ${ringIndex} rush`).toBe(true);
      expect(result.grant, `ring ${ringIndex} generated grant`).not.toBeNull();
      expect(result.ringAdvanced, `ring ${ringIndex} advance`).toBe(true);
      expect(result.ringIndex).toBe(ringIndex + 1);
      payload = result.payload;
    }

    expect(payload.ring.ringIndex).toBe(4);
    const definitions = ringDefinitionsFor(SEED, 4);
    expect(
      payload.ring.hexes.filter((state) => state.id.startsWith('hex-r4-')),
    ).toHaveLength(24);

    // The ring-4 map is displayable and tagged with the generated intel.
    const model = buildHexMapModel(payload);
    expect(model.ringIndex).toBe(4);
    const ringFour = model.hexes.filter((hex) => hex.ringIndex === 4);
    expect(ringFour.map((hex) => hex.id)).toEqual(
      definitions.map((definition) => definition.id),
    );
    for (const intel of ringFour) {
      const definition = definitions.find((entry) => entry.id === intel.id)!;
      expect(intel.boss).toBe(definition.boss);
      expect(intel.grants).toBe(definition.grants);
      expect(intel.strengths).toEqual(definition.strengths);
      expect(intel.weaknesses).toEqual(definition.weaknesses);
      expect(intel.weaponHex).toBe(definition.weaponHex);
      expect(intel.isSpecialMission).toBe(definition.isSpecialMission === true);
    }
    // The ring's generated special-mission offer is published on the model.
    expect(model.specialOffer).not.toBeNull();
    expect(definitions.some((entry) => entry.id === model.specialOffer?.hexId)).toBe(
      true,
    );

    // At least one ring-4 hex is reachable (displayed) past the rushed front,
    // and it is capturable through the shipped capture cycle.
    const displayed = ringFour.filter((hex) => hex.displayed);
    expect(displayed.length).toBeGreaterThan(0);
    const target = displayed.find((hex) =>
      definitions.some((entry) => entry.id === hex.id),
    )!;
    expect(target).toBeDefined();
    const targetDefinition = definitions.find((entry) => entry.id === target.id)!;
    const capture = resolveHexCapture(payload, {
      hexId: target.id,
      defenderHullId: 'hull-1',
      salvage: runSalvageFromRun({
        runId: 'ring-4-capture',
        checkpointId: 'boss-victory',
        minerals: 20,
        cores: 1,
      }),
    });

    expect(capture.ok).toBe(true);
    expect(capture.payload.ring.ringIndex).toBe(4);
    const captured = capture.payload.ring.hexes.find(
      (state) => state.id === target.id,
    )!;
    expect(captured.held).toBe(true);
    if (targetDefinition.landmark === 'cache') {
      expect(capture.cachePayout).not.toBeNull();
    } else {
      expect(capture.grant).not.toBeNull();
      expect(capture.grant?.grantId).toBe(targetDefinition.grants);
      expect(captured.grantedWeapon).toBe(targetDefinition.grants);
    }

    // The captured payload renders the held ring-4 hex on the same map, and
    // the ring's base mass is the generated ring's base mass.
    const after = buildHexMapModel(capture.payload);
    expect(after.hexes.find((hex) => hex.id === target.id)?.held).toBe(true);
    // The rushed-past rings are carried in the payload, so the seed-derived
    // base mass is the generated base masses of rings 1–4 together.
    const carriedRingsMass = [1, 2, 3, 4].reduce(
      (total, ring) =>
        total +
        ringDefinitionsFor(SEED, ring).reduce(
          (sum, entry) => sum + entry.baseAggression,
          0,
        ),
      0,
    );
    expect(authoredRingBaseMass(payload.ring, payload.seed)).toBe(
      carriedRingsMass,
    );
  });
});
