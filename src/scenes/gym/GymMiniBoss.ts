/**
 * Gym scene — MiniBoss (config-driven multi-phase encounter).
 *
 * The gym is the canonical parity reference for the mini-boss family
 * (epic AH-0MVCC8XSS007P01Z, AH-0MVCRAYSH0014BQJ AC3). It boots exactly one
 * {@link MiniBoss} through the shared {@link GymFormationScene} /
 * `CombatScene` core, so the shared `_advanceBoss` tick, collision pass,
 * teleport avoidance, bullet lifecycle and player combat are the *same code*
 * the shipped game will run when PlayScene spawns a mini-boss.
 *
 * The demo config exercises every config-driven axis:
 *
 * - **pattern set** — phase 1 spread, phase 2 spiral, phase 3 pulse;
 * - **HP** — 5 hits per phase (fast iteration on the DAMAGE button);
 * - **colour** — violet body, lighter final-phase tint;
 * - **optional minions** — scouts join phase 1, divers join phase 2 (spawned
 *   and advanced by the entity through the shared planner/factory/fire seam).
 *
 * On-screen controls mirror `GymBoss`:
 *
 * - **DAMAGE** — applies one hit, advancing phases at the configured HP.
 * - **EXPLODE** — defeats the mini-boss through the **same** shared death
 *   sweep the game runs (`spawnMiniBossDeathSweep`, AH-0MVROEMUO007Z3RY): the
 *   mini-boss's live minions are captured before the teardown, swept with the
 *   staggered cascade, and the status line reports the sweep's completion.
 * - **SHOOT: ON/OFF** — toggles the mini-boss's volleys.
 * - **REWARD** — opens the shared mini-boss wheel overlay with a deterministic
 *   gym-seeded outcome, so the reward can be exercised end-to-end through the
 *   same distribution/resolver/reward-application modules the game uses
 *   (parent AH-0MVLISU03006WDOD, parity child AH-0MVSF68QS006C8V0).
 * - **HEX: OFF/ON** — toggles the deployed (hex-profile) encounter. ON boots
 *   the same mini-boss through the shared `hexMiniBossConfigForLevel` mapping
 *   the game uses for a Hangar War deployment (`PlayScene.miniBossConfigFor`),
 *   with the deployment definition resolved from the **seeded generator** for
 *   the selected payload's seed and ring index (`ringWeaponHex`): the ring's
 *   generated weapon hex supplies the body colour and the phase-1 catalogue
 *   volley (Rule 2 — the encounter demonstrates the reward), never a gym-only
 *   hex fixture. OFF (the default) is the arcade per-level design path.
 * - **MATCHUP: AUTO/▲/●/▼** — forces the effective / neutral / resisted
 *   verdict for every weapon, or AUTO restores the encounter's authored
 *   lookup (AH-0MWL8965R008K588), so the shared charge, cue and impact spec
 *   are watchable on the same seam the game runs.
 * - **← INDEX** — returns to the gym index.
 */

import Phaser from 'phaser';

import {
  MiniBoss,
  type MiniBossConfig,
  type MiniBossPhaseConfig,
  type MiniBossMinionWaveConfig,
} from '../../entities/MiniBoss';
import {
  MINI_BOSS_DESIGN_LEVELS,
  hexMiniBossConfigForLevel,
  miniBossConfigForLevel,
  miniBossDesignForLevel,
  type MiniBossSpawnOptions,
} from '../../waves/miniBossDesigns';
import {
  buildHexBossProfile,
  type HexBossProfile,
} from '../../core/hangarWar/hexBoss';
import type { WeaponVerdictLookup } from '../../core/hangarWar/hexMatchup';
import {
  MATCHUP_GLYPHS,
  type HexMatchupVerdict,
} from '../../core/hangarWar/hexMatchup';
import { WEAPON_CATALOGUE } from '../../utils/weapons';
import { ringWeaponHex } from '../../core/hangarWar/hexRing';
import { createSampleHexWarPayload } from '../../core/hangarWar/__fixtures__/ringFixtures';
import type { HangarWarPayload } from '../../core/hangarWar/types';
import type { BossBullet } from '../../entities/Boss';
import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import type { EnemyEntity } from '../../entities/enemyFactory';
import type { FormationOffset } from '../../utils/formations';
import type { SceneSetupState } from '../core/sceneSetup';
import { loadEnemyConfig } from '../../core/enemyConfig';
import { createSeededRng } from '../../core/rng';
import {
  MINI_BOSS_WHEEL_SLOT_COUNT,
  applyWheelOutcome,
  buildWheelWedges,
  drawWheelOutcome,
  type MiniBossWheelOutcome,
  type MiniBossWheelWedge,
} from '../../powerups/miniBossWheel';
import { resolvePlayerSlotState } from '../../powerups/slots';
import {
  MINI_BOSS_WHEEL_SCENE_KEY,
  type MiniBossWheelScene,
} from '../MiniBossWheelScene';
import {
  collectSweepTargets,
  spawnMiniBossDeathSweep,
  type MiniBossDeathSweepHandle,
  type MiniBossSweepTarget,
} from '../core/miniBossDeathSweep';
import { spawnGuaranteedMiniBossExtraLife } from '../core/miniBossDrops';
import {
  EnemyFormationConfig,
  GymFormationScene,
} from './core/GymFormationScene';

/** Player spawn position for the mini-boss gym (bottom centre). */
const MINI_BOSS_PLAYER_SPAWN_X = GAME_WIDTH / 2;
const MINI_BOSS_PLAYER_SPAWN_Y = GAME_HEIGHT - 40;

/** Formation anchor (single centred entity). */
export const MINI_BOSS_FORMATION_START_X = GAME_WIDTH / 2;
export const MINI_BOSS_FORMATION_START_Y = GAME_HEIGHT / 2 - 30;
export const MINI_BOSS_FORMATION_SPACING_X = 0;
export const MINI_BOSS_FORMATION_SPACING_Y = 0;
export const MINI_BOSS_FORMATION_DRIFT_SPEED = 0;

/** The design level the dedicated gym row boots (level 1's bespoke design). */
export const MINI_BOSS_GYM_LEVEL = 1;
/**
 * Gym-only hit pool. The designs' real escalation pool is used in the game;
 * the gym keeps a small pool so a tester can step through every phase quickly
 * on the DAMAGE button (patterns/colours/minions/name still come from the
 * real design).
 */
export const MINI_BOSS_GYM_HP_PER_PHASE = 5;

/**
 * Fixed seed for the gym's death sweep (AH-0MVROEMUO007Z3RY). The game uses
 * the run seed; the gym has no run, so a constant keeps every repetition of
 * the EXPLODE display — and every parity assertion — identical.
 */
export const MINI_BOSS_GYM_SWEEP_SEED = 0x5eed_1b05;

/**
 * Fixed seed for the gym's wheel-reward exercise (parent AH-0MVLISU03006WDOD
 * AC6, parity child AH-0MVSF68QS006C8V0). Gyms have no run, so — exactly like
 * {@link MINI_BOSS_GYM_SWEEP_SEED} — a constant seed keeps every repetition of
 * the reward (and every parity assertion) identical while still drawing the
 * slot index from the shared seeded-RNG seam the game uses.
 */
export const MINI_BOSS_GYM_REWARD_SEED = 0x5eed_beef;

/**
 * Pinned content seed for the gym's default hex-mode payload. Seed 105
 * generates ring 1's weapon hex granting `wave_laser`, preserving the
 * demonstrated Wave Laser encounter from the seed-aware generator.
 */
export const MINI_BOSS_GYM_HEX_SEED = 105;

/** The ring index the gym's default hex-mode payload deploys on. */
export const MINI_BOSS_GYM_HEX_RING_INDEX = 1;

/**
 * The default war payload the gym's HEX mode deploys on: the same shared
 * sample `GymHexWar` renders, built from the generator for its seed and ring
 * index. The HEX control resolves its deployment definition from this
 * payload's own `seed` and `ring.ringIndex` through {@link ringWeaponHex}.
 */
export const MINI_BOSS_GYM_HEX_PAYLOAD: HangarWarPayload =
  createSampleHexWarPayload(
    MINI_BOSS_GYM_HEX_SEED,
    MINI_BOSS_GYM_HEX_RING_INDEX,
  );

/**
 * The ring's weapon-hex definition for `payload`'s seed and ring index
 * (AH-0MWLE79AF0014AHJ): the generated hex the HEX control deploys on. A
 * generated ring always carries exactly one `weaponHex`, so the lookup is the
 * deployment's definition — never a hard-coded fixture hex id.
 */
export function gymMiniBossHexDefinitionFor(
  payload: HangarWarPayload,
): ReturnType<typeof ringWeaponHex> {
  return ringWeaponHex(payload.seed, payload.ring.ringIndex);
}

/**
 * The hex profile the gym's HEX mode runs for `payload`: built through the
 * **same** pure `buildHexBossProfile` the game calls for a deployment, from
 * the ring's generated weapon hex for the payload's seed and ring index. The
 * generated definition supplies the grant, identity and aggression, so the
 * body colour and opening volley come from the generated weapon hex.
 */
export function gymMiniBossHexProfileFor(
  payload: HangarWarPayload,
): HexBossProfile {
  const definition = gymMiniBossHexDefinitionFor(payload);
  return buildHexBossProfile(
    {
      id: definition?.id ?? '',
      aggression: definition?.baseAggression ?? 0,
    },
    definition,
  );
}

/** The default sample's generated weapon-hex definition. */
const GYM_HEX_DEFINITION = gymMiniBossHexDefinitionFor(
  MINI_BOSS_GYM_HEX_PAYLOAD,
);

/**
 * The default sample's weapon-hex id (derived from the generator — the ring's
 * `weaponHex` — never a hard-coded fixture literal).
 */
export const MINI_BOSS_GYM_HEX_ID = GYM_HEX_DEFINITION?.id ?? 'hex-unknown';

/** The sample hex's aggression (the generated definition's own value). */
export const MINI_BOSS_GYM_HEX_AGGRESSION =
  GYM_HEX_DEFINITION?.baseAggression ?? 0;

/**
 * The hex profile the gym's default HEX mode demonstrates, built through the
 * **same** pure `buildHexBossProfile` the game calls for a deployment. The
 * generated ring definition supplies the grant/identity; its aggression drives
 * the shipped difficulty mapping.
 */
export const MINI_BOSS_GYM_HEX_PROFILE: HexBossProfile =
  gymMiniBossHexProfileFor(MINI_BOSS_GYM_HEX_PAYLOAD);

/**
 * The war payload the HEX control resolves its deployment definition for
 * (defaults to {@link MINI_BOSS_GYM_HEX_PAYLOAD}). Module-level — the same
 * shape as {@link hexProfileEnabled} — so the HEX toggle's scene restart and
 * the parity tests read one selection.
 */
let selectedHexPayload: HangarWarPayload = MINI_BOSS_GYM_HEX_PAYLOAD;

/**
 * Selects the war payload the HEX control deploys on (its `seed` and
 * `ring.ringIndex` choose the generated ring's weapon hex).
 *
 * @param payload — the war payload to resolve the deployment definition for.
 * @returns the payload now selected.
 */
export function selectGymMiniBossHexPayload(
  payload: HangarWarPayload,
): HangarWarPayload {
  selectedHexPayload = payload;
  return selectedHexPayload;
}

/** The war payload the HEX control will deploy on next. */
export function getGymMiniBossHexPayload(): HangarWarPayload {
  return selectedHexPayload;
}

/** The hex profile the HEX control will boot next (resolved for the payload). */
export function selectedGymMiniBossHexProfile(): HexBossProfile {
  return gymMiniBossHexProfileFor(selectedHexPayload);
}

/**
 * Whether the gym boots the deployed (hex-profile) encounter instead of the
 * arcade per-level design. **Off by default**: the arcade design path is the
 * gym's canonical row, and the HEX control opts into the deployment variant.
 */
let hexProfileEnabled = false;

/** Selects whether the gym boots the hex-profile (deployed) encounter. */
export function selectGymMiniBossHexProfile(enabled: boolean): boolean {
  hexProfileEnabled = enabled === true;
  return hexProfileEnabled;
}

/** Whether the gym will boot the hex-profile encounter next. */
export function isGymMiniBossHexProfileEnabled(): boolean {
  return hexProfileEnabled;
}

/**
 * The verdicts the gym's matchup toggle can force (AH-0MWL8965R008K588).
 *
 * A tester selects one and watches **any** weapon connect in that state, so the
 * three-state presentation (charge, cue, impact spec) is observable on the
 * shared seam without re-authoring a hex per state.
 */
export const GYM_MINI_BOSS_MATCHUP_STATES = [
  'effective',
  'neutral',
  'resisted',
] as const;

/** One forced matchup verdict (or `null` for the authored behaviour). */
export type GymMiniBossMatchupState =
  (typeof GYM_MINI_BOSS_MATCHUP_STATES)[number];

/**
 * The forced verdict, or `null` when the encounter runs its authored lookup.
 *
 * Module-level (not per-instance) so the toggle survives the scene restart the
 * button triggers — the same shape as {@link hexProfileEnabled}, and what the
 * parity test drives without booting a UI.
 */
let forcedMatchupState: GymMiniBossMatchupState | null = null;

/**
 * Forcibly selects the matchup verdict every weapon resolves to in the gym, or
 * `null` to restore the encounter's authored behaviour.
 *
 * The override reaches the shared seam **only** as the return value of
 * {@link GymMiniBoss.getMatchupLookup} — the gym never re-derives a verdict or
 * copies the charge/cue/spec code (AGENTS.md gym↔game parity).
 *
 * @param state — the verdict to force, or `null` to restore the authored one.
 * @returns the state now in force (`null` for authored behaviour).
 */
export function selectGymMiniBossMatchupState(
  state: GymMiniBossMatchupState | null,
): GymMiniBossMatchupState | null {
  forcedMatchupState =
    state === 'effective' || state === 'neutral' || state === 'resisted'
      ? state
      : null;
  return forcedMatchupState;
}

/** The forced verdict, or `null` when the encounter runs its authored lookup. */
export function getGymMiniBossMatchupState(): GymMiniBossMatchupState | null {
  return forcedMatchupState;
}

/**
 * A verdict lookup that forces *every* catalogue weapon to one verdict.
 *
 * Built once per selection from the shipped catalogue, so the override is the
 * same data shape the authored lookup is: the shared rule reads it unchanged.
 */
function forcedMatchupLookup(
  state: GymMiniBossMatchupState,
): WeaponVerdictLookup {
  const lookup: Record<string, HexMatchupVerdict> = {};
  for (const weaponId of Object.keys(WEAPON_CATALOGUE)) {
    lookup[weaponId] = state;
  }
  return lookup;
}

/** The MATCHUP button's caption: `AUTO` or the forced state's glyph. */
function matchupButtonLabel(
  state: GymMiniBossMatchupState | null,
): string {
  return state === null ? 'AUTO' : MATCHUP_GLYPHS[state].glyph;
}

/** The MATCHUP button's cycle: AUTO → effective → neutral → resisted → AUTO. */
function nextMatchupState(
  state: GymMiniBossMatchupState | null,
): GymMiniBossMatchupState | null {
  if (state === null) return 'effective';
  if (state === 'effective') return 'neutral';
  if (state === 'neutral') return 'resisted';
  return null;
}

/**
 * Builds the config the gym hands to `new MiniBoss(...)`: the single dispatch
 * shared by the entity factory and the parity tests.
 *
 * With HEX mode on it delegates to {@link hexMiniBossConfigForLevel} — the
 * exact pure mapping `PlayScene.miniBossConfigFor()` runs for a Hangar War
 * deployment — so the body colour, hit-pool perturbation and demonstrated
 * opening volley cannot drift between the gym and the game. With it off it
 * returns the untouched arcade design ({@link miniBossConfigForLevel}).
 */
export function gymMiniBossConfigFor(
  level: number,
  options: MiniBossSpawnOptions,
): MiniBossConfig {
  if (hexProfileEnabled) {
    return hexMiniBossConfigForLevel(level, {
      ...options,
      profile: selectedGymMiniBossHexProfile(),
    });
  }
  return miniBossConfigForLevel(level, options);
}

// Level-1 design constants, surfaced for the gym's tests and the index row.
// They mirror the bespoke catalogue rather than a separate demo config, so a
// design change can never drift from what the gym exercises.
const LEVEL_ONE_DESIGN = miniBossDesignForLevel(MINI_BOSS_GYM_LEVEL);
export const MINI_BOSS_GYM_NAME = LEVEL_ONE_DESIGN.archetype;
export const MINI_BOSS_GYM_COLOR = LEVEL_ONE_DESIGN.color;
export const MINI_BOSS_GYM_DESPERATION_COLOR =
  LEVEL_ONE_DESIGN.desperationColor ?? LEVEL_ONE_DESIGN.color;
export const MINI_BOSS_GYM_PHASES: readonly MiniBossPhaseConfig[] =
  LEVEL_ONE_DESIGN.phases.map((pattern) => ({ pattern }));
export const MINI_BOSS_GYM_MINIONS: readonly MiniBossMinionWaveConfig[] =
  LEVEL_ONE_DESIGN.minions ?? [];

/**
 * The design level the gym currently exercises (1–10). The dedicated gym row
 * boots level 1; the DESIGN button cycles through the catalogue so every
 * bespoke design is exercised through the same shared entity/core code
 * (AH-0MVCRBXSS008JSV0 AC3).
 */
let selectedDesignLevel = MINI_BOSS_GYM_LEVEL;

/** Selects the design level the gym boots (used by the DESIGN button/tests). */
export function selectGymMiniBossDesign(level: number): number {
  if (!Number.isInteger(level) || level < 1 || level > MINI_BOSS_DESIGN_LEVELS) {
    throw new RangeError(
      `Mini-boss design level must be an integer 1–${MINI_BOSS_DESIGN_LEVELS} (got ${String(level)}).`,
    );
  }
  selectedDesignLevel = level;
  return selectedDesignLevel;
}

/** The design level the gym will boot next. */
export function getSelectedGymMiniBossDesign(): number {
  return selectedDesignLevel;
}

/** The design the gym will boot next (catalogue entry). */
export function selectedGymMiniBossDesign() {
  return miniBossDesignForLevel(selectedDesignLevel);
}

const MINI_BOSS_CONFIG: EnemyFormationConfig<MiniBoss | EnemyEntity, BossBullet> = {
  sceneKey: 'GymMiniBoss',
  buildOffsets: () => [{ row: 0, col: 0 }],
  count: 1,
  spacingX: MINI_BOSS_FORMATION_SPACING_X,
  spacingY: MINI_BOSS_FORMATION_SPACING_Y,
  driftSpeed: MINI_BOSS_FORMATION_DRIFT_SPEED,
  startX: MINI_BOSS_FORMATION_START_X,
  startY: MINI_BOSS_FORMATION_START_Y,
  statusLabel: 'mini-boss',
  hintText: 'MiniBoss gym — config-driven phases, patterns, colour & minions',
  player: {
    x: MINI_BOSS_PLAYER_SPAWN_X,
    y: MINI_BOSS_PLAYER_SPAWN_Y,
  },
  powerUps: {},
  createEntity: (
    scene: Phaser.Scene,
    x: number,
    y: number,
    formationOffset: FormationOffset,
    setup?: SceneSetupState | null,
  ): MiniBoss =>
    // The same config helpers the game uses, so the gym exercises the real
    // per-level design (phases, colour, minions, archetype name) — or, with
    // HEX mode on, the shared hex-profile mapping a deployment runs. The gym
    // alone overrides the hit pool so a tester can step through every phase
    // quickly on the DAMAGE button.
    new MiniBoss(
      scene,
      gymMiniBossConfigFor(selectedDesignLevel, {
        x,
        y,
        formationOffset,
        hpPerPhase: MINI_BOSS_GYM_HP_PER_PHASE,
        // Dev-gated capture preview (AH-0MVRMFPXF008BG77): the setup's
        // `bossHitsRemaining` is the entity's existing `initialHp` seam, so a
        // scripted scene starts the mini-boss close to death and its death
        // lands on camera. Absent ⇒ the full pool, exactly as before.
        initialHp: setup?.bossHitsRemaining,
      }),
    ),
  collectBullets: () => [],
};

/** GymMiniBoss — one config-driven mini-boss on the shared combat core. */
export class GymMiniBoss extends GymFormationScene<
  MiniBoss | EnemyEntity,
  BossBullet
> {
  private damageButton!: Phaser.GameObjects.Text;

  /**
   * Live handle for the in-flight mini-boss death sweep, or null between
   * defeats (AH-0MVROEMUO007Z3RY). The gym runs the *same* shared executor as
   * `PlayScene`, so what a tester verifies here is what ships (AC5).
   */
  private defeatSweep: MiniBossDeathSweepHandle | null = null;

  /** Targets captured for the current/last defeat sweep (test seam). */
  private defeatSweepTargets: readonly MiniBossSweepTarget[] = [];

  /**
   * Whether this gym lifetime has already spawned its guaranteed mini-boss
   * Extra Life (AH-0MW8178ZR0090CNY AC4). The gym can reach a defeat through
   * several controls (DAMAGE, EXPLODE, and a player bullet through the shared
   * collision pass), so the flag guarantees **exactly one** drop per defeat
   * regardless of which path lands the lethal blow.
   */
  private miniBossExtraLifeSpawned = false;

  /** The wedges of the open (or most recent) gym wheel reward. */
  private rewardWedges: MiniBossWheelWedge[] = [];
  /** The deterministic outcome of the open (or most recent) gym wheel reward. */
  private rewardOutcome: MiniBossWheelOutcome | null = null;
  /** Whether the gym wheel reward overlay is open. */
  private rewardOpen = false;
  /** How many times the gym applied a wheel outcome (exactly once by design). */
  private rewardAppliedCount = 0;

  constructor() {
    super(MINI_BOSS_CONFIG);
  }

  override create(): void {
    super.create();

    this.rewardWedges = [];
    this.rewardOutcome = null;
    this.rewardOpen = false;
    this.rewardAppliedCount = 0;
    this.miniBossExtraLifeSpawned = false;

    // DAMAGE button beside EXPLODE (mirrors GymBoss's layout).
    const explodeButton = this.explodeButton;
    this.damageButton = this._addButton(
      explodeButton.x - 120,
      explodeButton.y,
      'DAMAGE',
      LABEL_STYLE,
    );
    this.damageButton.on('pointerdown', () => this.damageMiniBoss());

    // Cycle through the ten bespoke per-level designs; restarting the scene
    // rebuilds the entity through the same shared config helper.
    this._addButton(explodeButton.x - 240, explodeButton.y, 'DESIGN', LABEL_STYLE)
      .on('pointerdown', () => {
        selectGymMiniBossDesign(
          (selectedDesignLevel % MINI_BOSS_DESIGN_LEVELS) + 1,
        );
        this.scene.restart();
      });

    // REWARD opens the same shared wheel overlay the game uses, so a tester
    // can exercise the mini-boss reward end-to-end in the gym
    // (parent AH-0MVLISU03006WDOD, parity child AH-0MVSF68QS006C8V0).
    this._addButton(explodeButton.x - 360, explodeButton.y, 'REWARD', LABEL_STYLE)
      .on('pointerdown', () => this.openMiniBossReward());

    // HEX toggles the deployed (hex-profile) encounter: ON is the same shared
    // `hexMiniBossConfigForLevel` mapping `PlayScene` runs for a Hangar War
    // deployment, so the granted weapon's colour and its opening volley are
    // watchable here; OFF keeps the arcade per-level design (the default).
    this._addButton(
      explodeButton.x - 480,
      explodeButton.y,
      hexProfileEnabled ? 'HEX: ON' : 'HEX: OFF',
      LABEL_STYLE,
    ).on('pointerdown', () => {
      selectGymMiniBossHexProfile(!hexProfileEnabled);
      this.scene.restart();
    });

    // MATCHUP cycles the forced verdict: AUTO (the encounter's authored
    // lookup) → effective → neutral → resisted → AUTO. Any weapon fired in the
    // selected state shows the shared charge, cue and impact spec, so the
    // three-state presentation is watchable here exactly as in the game
    // (AH-0MWL8965R008K588, gym↔game parity).
    this._addButton(
      explodeButton.x - 600,
      explodeButton.y,
      `MATCHUP: ${matchupButtonLabel(forcedMatchupState)}`,
      LABEL_STYLE,
    ).on('pointerdown', () => {
      selectGymMiniBossMatchupState(nextMatchupState(forcedMatchupState));
      this.scene.restart();
    });

    this._refreshStatus();
  }

  // ── Shared boss hooks ───────────────────────────────────────────

  /** The single mini-boss entity for the shared `_advanceBoss` tick. */
  protected override getBoss(): MiniBoss | null {
    return (this.entities[0] as MiniBoss | undefined) ?? null;
  }

  /**
   * The matchup verdict lookup the gym's encounters fight under. With HEX mode
   * on the gym runs the same authored profile `PlayScene` builds for a
   * deployment, so the charge it applies is the game's — one value, never
   * re-derived (AH-0MWL88REU009MO5G, gym↔game parity). With it off (the arcade
   * design row) there is no fought hex, so the shared core resolves neutral.
   */
  protected override getMatchupLookup(): WeaponVerdictLookup | null {
    // A forced verdict overrides the authored lookup for every weapon, so a
    // tester can watch any shot in any state; `null` restores the authored
    // behaviour (AH-0MWL8965R008K588).
    if (forcedMatchupState !== null) {
      return forcedMatchupLookup(forcedMatchupState);
    }
    return hexProfileEnabled ? selectedGymMiniBossHexProfile().matchup : null;
  }

  /**
   * Includes the entity's config-summoned minions in the shared collision
   * pass, exactly as `GymBoss` does for its phase minions. Minion motion and
   * fire advance inside {@link MiniBoss.update} on the shared tick.
   */
  protected override getEnemyEntities(): readonly (MiniBoss | EnemyEntity)[] {
    return [...this.entities, ...this.formationMiniBoss.getMinions()];
  }

  // ── Damage button handler ───────────────────────────────────────

  /** Applies one hit; phase advances happen at the configured HP. */
  damageMiniBoss(): void {
    const boss = this.formationMiniBoss;
    if (!boss.alive) return;

    // Capture the position the guaranteed drop spawns at before the hit can
    // move the body (AH-0MW8178ZR0090CNY AC4).
    const deathX = boss.x;
    const deathY = boss.y;
    const result = boss.takeDamage();
    if (result.destroyed) {
      // A DAMAGE-button defeat is a real defeat: it leaves the guaranteed
      // Extra Life, exactly like EXPLODE and a bullet kill.
      this._spawnGuaranteedExtraLifeOnce(deathX, deathY);
    }
    this._refreshStatus(
      result.destroyed
        ? 'MiniBoss destroyed!'
        : result.phaseAdvanced
          ? `PHASE ${result.phase}/${boss.getPhaseCount()}`
          : 'DAMAGED',
    );
  }

  /**
   * Spawns the guaranteed mini-boss Extra Life at most once per gym lifetime
   * (AH-0MW8178ZR0090CNY AC4). Independent of the life cap and the six-slot
   * pool — the drop is always placed; the existing collection gate/cap decide
   * whether picking it up helps.
   */
  private _spawnGuaranteedExtraLifeOnce(x: number, y: number): void {
    if (this.miniBossExtraLifeSpawned) return;
    this.miniBossExtraLifeSpawned = true;
    spawnGuaranteedMiniBossExtraLife(
      (id, dx, dy) => this.spawnGuaranteedDrop(id, dx, dy),
      x,
      y,
    );
  }

  /**
   * Shared destruction seam: a mini-boss killed by a player bullet through the
   * collision pass also leaves the guaranteed Extra Life. Skips non-boss
   * entities, and the once-only guard stops a second drop if another control
   * observes the same defeat.
   */
  protected override onEnemyDestroyed(
    entity: MiniBoss | EnemyEntity,
  ): void {
    super.onEnemyDestroyed(entity);
    if (entity === this.formationMiniBoss) {
      this._spawnGuaranteedExtraLifeOnce(entity.x, entity.y);
    }
  }

  // ── Defeat sweep (shared with PlayScene, AC5) ───────────────────

  /**
   * The gym's EXPLODE path (AH-0MVROEMUO007Z3RY).
   *
   * Replaces the generic "destroy one random entity" behaviour with the
   * mini-boss **defeat sweep** the game runs, through the same shared
   * `spawnMiniBossDeathSweep` helper: the mini-boss's live minions are
   * captured *before* the teardown (the entity clears them on destruction),
   * every captured target is removed cosmetically, and the staggered cascade
   * plus the scattered/anchored celebration bursts — and the mini-boss's
   * 20-burst finale, fired in pairs two every 0.25 s — play out. EXPLODE itself
   * does not open the reward: the dedicated REWARD control exercises that
   * shared wheel path, and the gym has no wave accounting, so completion only
   * reports itself on the status line — the same display the game shows, with
   * the reward available from its own button.
   */
  override explodeRandom(): void {
    const boss = this.formationMiniBoss;
    if (!boss?.alive) return;

    // Capture on this frame, before the entity is destroyed: the death
    // position the anchored bursts cluster around and the live minions the
    // entity tears down with its own body (AC1/AC5).
    const deathX = boss.x;
    const deathY = boss.y;
    const minionTargets = boss
      .getMinions()
      .map((minion) => this._sweepTargetForEntity(minion.archetype, minion));

    // The gym's wave-gating scope: any live formation enemy that is not the
    // mini-boss itself (the mini-boss plays its own boss-scale death), plus
    // the captured minions. Hazards are dropped by the shared splitter.
    const sweptEscorts = this.entities.filter(
      (entity): entity is EnemyEntity =>
        entity !== boss &&
        entity.alive &&
        typeof (entity as { archetype?: unknown }).archetype === 'string',
    );
    const targets = collectSweepTargets(
      sweptEscorts.map((entity) =>
        this._sweepTargetForEntity(entity.archetype, entity),
      ),
      minionTargets,
    );

    // Cosmetic removal: the shared silent seam marks the entity dead, then its
    // scene-level graphics are released. The burst visuals come from the sweep
    // itself, and nothing here awards score, drops or a kill roll.
    for (const entity of sweptEscorts) {
      entity.destroySilently();
      entity.destroy(true);
    }
    for (const minion of boss.getMinions()) {
      minion.destroySilently();
      minion.destroy(true);
    }

    // The mini-boss's own boss-scale death, then the shared sweep from the
    // death point the entity occupied when the blow landed. The body cue comes
    // from the entity's shared audio seam (`Boss.playDestructionAudio`), the
    // very call the base-class kill path makes when the boss dies from a hit —
    // so EXPLODE sounds exactly like a real defeat and the sweep never doubles
    // the boom (AH-0MVVEI7FD004TR2M AC1/AC4).
    boss.playDestructionAudio();
    boss.destroySelf();
    boss.destroy(true);

    // AC4 (AH-0MW8178ZR0090CNY): a mini-boss defeat leaves exactly one Extra
    // Life field pickup at the death position, in addition to the reward the
    // REWARD control exercises. EXPLODE bypasses the shared kill seam, so the
    // guarantee is spawned here too; the once-only guard keeps it to a single
    // drop across the gym's defeat paths.
    this._spawnGuaranteedExtraLifeOnce(deathX, deathY);

    this.defeatSweepTargets = targets;
    this.defeatSweep = spawnMiniBossDeathSweep(
      this,
      {
        targets,
        deathX,
        deathY,
        bounds: { x: 0, y: 0, width: GAME_WIDTH, height: GAME_HEIGHT },
        seed: MINI_BOSS_GYM_SWEEP_SEED,
      },
      {
        onComplete: () => {
          this._refreshStatus('sweep complete');
        },
      },
    );
    this._refreshStatus(`exploded — ${targets.length} swept`);
  }

  /** Captures one sweep target from a live entity (archetype size/colour). */
  private _sweepTargetForEntity(
    key: string,
    entity: EnemyEntity,
  ): MiniBossSweepTarget {
    const cfg = loadEnemyConfig(key);
    return { key, x: entity.x, y: entity.y, size: cfg.size, color: cfg.color };
  }

  /** Updates the status line with the live phase/pattern/minion state. */
  private _refreshStatus(prefix?: string): void {
    const boss = this.formationMiniBoss;
    const phase = boss.getPhaseNumber();
    const pattern =
      boss.resolvedConfig.phases[phase - 1]?.pattern ?? 'spread';
    const state = boss.alive
      ? `Phase ${phase}/${boss.getPhaseCount()} (${pattern}) | minions: ${
          boss.getMinions().length
        } | boss: ${this.aliveCount}`
      : `destroyed — boss: ${this.aliveCount}`;
    this.statusText.setText(
      `${prefix ? `${prefix} — ` : ''}${state}`,
    );
  }

  // ── Mini-boss wheel reward (game ↔ gym parity) ──────────────────

  /**
   * Seeds a small permanent loadout when the gym player owns nothing, so the
   * wheel has real wedges to exercise. Gym-only demo fixture: it uses the same
   * run-scoped player stores the game grants through, so the wheel population
   * is derived exactly as `PlayScene.openMiniBossReward` derives it.
   */
  private _ensureRewardLoadout(): void {
    if (this.player === null) return;
    if (resolvePlayerSlotState(this.player).ownedIds.size > 0) return;
    this.player.equipWeapon('spread', true);
    this.player.collectPowerUp('speed_boost', true);
    this.player.collectPowerUp('magnet', true);
  }

  /**
   * Opens the mini-boss wheel reward through the **shared** modules the game
   * uses: the wedge list and the outcome are both derived from the same
   * `resolvePlayerSlotState(player).ownedIds` snapshot, the slot index is
   * drawn from the seeded-RNG seam (fixed gym seed — no run), and the landed
   * outcome is applied through `applyWheelOutcome`.
   *
   * Mirrors `PlayScene.openMiniBossReward` for the parity reference. A gym
   * with no owned kinds keeps the empty-owned fallback (no wheel); a gym that
   * has not registered the overlay pays the outcome immediately rather than
   * pausing forever.
   */
  openMiniBossReward(): MiniBossWheelWedge[] {
    if (this.rewardOpen) return this.getMiniBossWheelWedges();
    this._ensureRewardLoadout();
    const ownedKinds = [
      ...resolvePlayerSlotState(this.player).ownedIds,
    ];
    const wedges = buildWheelWedges(ownedKinds);
    this.rewardWedges = wedges;
    this.rewardAppliedCount = 0;
    if (ownedKinds.length === 0) {
      // Empty-owned fallback (parent AC4): there is no wheel to show.
      this.rewardOutcome = null;
      return [];
    }

    const rng = createSeededRng(MINI_BOSS_GYM_REWARD_SEED);
    const slotIndex = Math.min(
      MINI_BOSS_WHEEL_SLOT_COUNT - 1,
      Math.max(0, Math.floor(rng() * MINI_BOSS_WHEEL_SLOT_COUNT)),
    );
    const outcome = drawWheelOutcome(slotIndex, ownedKinds);
    this.rewardOutcome = outcome;

    if (!this.scene.manager.getScene(MINI_BOSS_WHEEL_SCENE_KEY)) {
      // No overlay registered (isolated boot): pay out immediately so the gym
      // never pauses on a surface it cannot show.
      this._applyMiniBossWheelReward(outcome);
      return wedges;
    }

    this.rewardOpen = true;
    this.scene.pause();
    this.scene.launch(MINI_BOSS_WHEEL_SCENE_KEY, {
      origin: 'GymMiniBoss',
      wedges,
      outcome,
      // Gyms have no demo mode: the tester spins (AC3).
      onResult: (resolved: MiniBossWheelOutcome) =>
        this._applyMiniBossWheelReward(resolved),
    });
    return wedges;
  }

  /**
   * Applies a landed gym wheel outcome exactly once through the shared
   * `applyWheelOutcome` seam and resumes the scene. Guarded by `rewardOpen`,
   * so a repeated result can never apply the outcome twice.
   */
  private _applyMiniBossWheelReward(outcome: MiniBossWheelOutcome): void {
    // At most one application per reward: the overlay callback fires once and
    // the immediate-payout path runs at most once.
    if (this.rewardAppliedCount > 0) return;
    applyWheelOutcome(outcome, this.getEffectsRegistry(), this.player);
    this.rewardAppliedCount += 1;
    const wasOpen = this.rewardOpen;
    this.rewardOpen = false;
    if (wasOpen) this.scene.resume();
  }

  /** The wedges of the open (or most recent) gym wheel reward. */
  getMiniBossWheelWedges(): MiniBossWheelWedge[] {
    return this.rewardWedges.map((wedge) => ({ ...wedge }));
  }

  /** The deterministic outcome of the open (or most recent) gym wheel reward. */
  getMiniBossWheelOutcome(): MiniBossWheelOutcome | null {
    const outcome = this.rewardOutcome;
    if (outcome === null) return null;
    return {
      slotKind: outcome.slotKind,
      gains: outcome.gains.map((gain) => ({ ...gain })),
    };
  }

  /** Whether the gym wheel reward overlay is open. */
  isMiniBossRewardOpen(): boolean {
    return this.rewardOpen;
  }

  /** How many times the gym applied a wheel outcome (0 or 1 per reward). */
  getMiniBossRewardAppliedCount(): number {
    return this.rewardAppliedCount;
  }

  /**
   * Spins the open gym wheel (test seam / pointer). A repeat spin after it has
   * started or landed is a no-op, so the outcome is applied once.
   */
  spinMiniBossReward(): boolean {
    if (!this.rewardOpen) return false;
    const overlay = this.scene.manager.getScene(
      MINI_BOSS_WHEEL_SCENE_KEY,
    ) as MiniBossWheelScene | null;
    return overlay?.spin() ?? false;
  }

  // ── Public test accessors ───────────────────────────────────────

  /** The MiniBoss entity in the scene. */
  get formationMiniBoss(): MiniBoss {
    return this.formationEntities[0] as MiniBoss;
  }

  /** The DAMAGE button (test seam for pointer activation). */
  get damageLabel(): Phaser.GameObjects.Text {
    return this.damageButton;
  }

  /**
   * Test/inspection seam: whether the defeat sweep is still animating. The
   * gym mirrors `PlayScene.isMiniBossSweepActive()` so the same parity check
   * holds in both scenes (AH-0MVROEMUO007Z3RY).
   */
  isMiniBossSweepActive(): boolean {
    return this.defeatSweep !== null && !this.defeatSweep.complete;
  }

  /** Test/inspection seam: the targets captured for the defeat sweep. */
  getMiniBossSweepTargets(): readonly MiniBossSweepTarget[] {
    return [...this.defeatSweepTargets];
  }

  /** Entities in the shared collision pass (boss body + summoned minions). */
  getCollidableEnemies(): readonly (MiniBoss | EnemyEntity)[] {
    return this.getEnemyEntities();
  }

  /** Live enemy bullets (test seam for the shared tick's volley collection). */
  getLiveEnemyBullets(): readonly BossBullet[] {
    return this.getEnemyBullets();
  }
}

/** Monospace neon HUD button style (reuses the core library concept). */
const LABEL_STYLE: Phaser.Types.GameObjects.Text.TextStyle = {
  fontFamily: 'monospace',
  fontSize: '14px',
  color: '#00ff00',
  backgroundColor: '#1a1a1a',
  padding: { x: 8, y: 4 },
};
