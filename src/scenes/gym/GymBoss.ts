/**
 * Gym scene — Boss (The Central AI, GDD §4.3) testbed.
 *
 * Renders the Boss — a large, imposing neon geometric structure with a
 * visible central core — and demonstrates all 4 attack phases:
 *
 *   Phase 1 — **Scan (Spread):** wide spread bullet pattern.
 *   Phase 2 — **Firestorm (Spiral):** spiral bullet pattern.
 *   Phase 3 — **Pulse:** screen-wide pulse wave + aimed shots.
 *   Phase 4 — **DESPERATION:** all patterns combined at higher speed;
 *              core becomes more exposed/bright.
 *
 * A 4-phase health bar is displayed at the top of the screen. Each phase
 * depletes independently and transitions to the next attack pattern.
 *
 * Standalone gym scope: player ship for combat testing, no other enemy
 * types, no HUD beyond the health bar, no power-ups.
 *
 * On-screen controls:
 *
 * - **EXPLODE** — destroys the Boss with an explosion animation.
 * - **DAMAGE** — deals one segment of damage to the Boss, advancing the
 *   health bar through phases (testing tool).
 * - **SHOOT: ON/OFF** — toggles the Boss's attack firing (simulates
 *   Level 4+ behaviour).
 * - **← INDEX** — returns to the gym index.
 *
 * This scene extends `GymFormationScene` to reuse the shared core
 * library (HUD buttons, status line, back button, bullet lifecycle)
 * and adds Boss-specific configuration, health bar rendering, and a
 * damage button. Per `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §3–§5.
 */

import Phaser from 'phaser';

import {
  Boss,
  BOSS_HIT_POINTS_PER_PHASE,
  BOSS_PHASE_COUNT,
  BossBullet,
} from '../../entities/Boss';
import {
  playerPowerScore,
  scaledEncounterHp,
} from '../../core/difficultyScaling';
import type { Player } from '../../entities/Player';
import { GAME_WIDTH, GAME_HEIGHT } from '../../core/constants';
import { loadEnemyConfig } from '../../core/enemyConfig';
import { fireForEnemy } from '../../entities/enemyFire';
import {
  createEnemyFromConfig,
  type EnemyEntity,
} from '../../entities/enemyFactory';
import { planMinionSpawns } from '../../waves/BossMinions';
import { WORMHOLE_OPEN_DURATION, startSpawnAnimation } from '../../vfx/wormholeSpawn';
import {
  applyAndPersistSpawnInterval,
  buildSpawnIntervalSlider,
} from '../../utils/gymPowerUpControl';
import { makeCollapsible } from '../../utils/gymPanel';
import { FormationOffset } from '../../utils/formations';
import {
  resolveSpawnTransitTarget,
  type SpawnTransitEntity,
} from '../core/spawnTransit';
import type { SceneSetupState } from '../core/sceneSetup';
import {
  EnemyFormationConfig,
  GymFormationScene,
  FormationSceneBullet,
} from './core/GymFormationScene';

/** Player spawn position for the Boss gym (bottom centre, same as GymFodderEnemies). */
const BOSS_PLAYER_SPAWN_X = GAME_WIDTH / 2;
const BOSS_PLAYER_SPAWN_Y = GAME_HEIGHT - 40;

/** Initial formation base position (Boss is centred). */
export const BOSS_FORMATION_START_X = GAME_WIDTH / 2;
export const BOSS_FORMATION_START_Y = GAME_HEIGHT / 2 - 30;

/** Formation spacing (unused for single Boss, but required by config). */
export const BOSS_FORMATION_SPACING_X = 0;
export const BOSS_FORMATION_SPACING_Y = 0;
/** Forward drift speed (Boss does not drift). */
export const BOSS_FORMATION_DRIFT_SPEED = 0;

/** Damage per click (one health segment = one phase). */
export const BOSS_DAMAGE_PER_CLICK = 1;

/**
 * A pulse-wave bullet wrapper so the base class can track pulse rings.
 * Pulse waves are managed directly by the Boss entity, not by the
 * base class bullet collection.
 */
export interface PulseWaveBullet extends FormationSceneBullet {
  readonly isPulseWave: true;
}

const BOSS_CONFIG: EnemyFormationConfig<
  Boss | EnemyEntity,
  BossBullet | PulseWaveBullet
> = {
  sceneKey: 'GymBoss',
  buildOffsets: () => [{ row: 0, col: 0 }],
  count: 1,
  spacingX: BOSS_FORMATION_SPACING_X,
  spacingY: BOSS_FORMATION_SPACING_Y,
  driftSpeed: BOSS_FORMATION_DRIFT_SPEED,
  startX: BOSS_FORMATION_START_X,
  startY: BOSS_FORMATION_START_Y,
  statusLabel: 'boss',
  hintText: 'Boss (Central AI) gym — 4-phase health & attack patterns',
  player: {
    x: BOSS_PLAYER_SPAWN_X,
    y: BOSS_PLAYER_SPAWN_Y,
  },
  // Opt-in power-up layer: one drop at a time on the rules interval,
  // weighted-random ID (Shield–Magnet plus weapon drops) and
  // boss/player-avoiding placement.
  powerUps: {},
  createEntity: (
    scene: Phaser.Scene,
    x: number,
    y: number,
    formationOffset: FormationOffset,
    setup?: SceneSetupState | null,
  ): Boss => {
    // D1 parity (docs/GYM_PARITY.md): `PlayScene.spawnBoss` scales the boss's
    // per-phase pool with the player's permanent upgrades through the shared
    // pure `playerPowerScore`/`scaledEncounterHp` helpers. The gym resolves the
    // same pool from the same live player (created, with its setup applied,
    // before the formation — see `GymFormationScene.create`). Only the pool
    // construction changes: the formula, constants and balance are the game's.
    const player = (scene as unknown as { getPlayer(): Player | null }).getPlayer();
    const powerScore = playerPowerScore(
      player?.getWeaponLevels() ?? [],
      player?.getPowerUpLevels() ?? [],
    );
    return new Boss(scene, {
      x,
      y,
      formationOffset,
      // Dev-gated capture preview (AH-0MVRMFPXF008BG77): the setup's
      // `bossHitsRemaining` is the boss's existing `initialHp` seam, so a
      // scripted scene starts the boss close to death and its death lands on
      // camera. Absent ⇒ the full `BOSS_PHASE_COUNT` pool, exactly as before;
      // the pool itself is never changed by the preview. Like
      // `PlayScene.spawnBoss`, an explicit `initialHp` pins the absolute pool
      // and therefore leaves the per-phase scaling unset.
      initialHp: setup?.bossHitsRemaining,
      hitPointsPerPhase:
        setup?.bossHitsRemaining === undefined
          ? scaledEncounterHp(BOSS_HIT_POINTS_PER_PHASE, powerScore)
          : undefined,
    });
  },
  collectBullets: (_entity, _now): (BossBullet | PulseWaveBullet)[] => []
};

/**
 * GymBoss — Boss gym scene extending the shared core library.
 *
 * Reuses the base class for HUD, navigation, and bullet lifecycle
 * management. The Boss itself advances through the shared
 * `CombatScene._advanceBoss` hook on the same `tick(dt)` path as the shipped
 * game, Teleport teleports avoid it through the shared
 * `getAdditionalTeleportBodies`, and its phase minions come from the shared
 * `planMinionSpawns` plan and advance via `onBossAdvanced`
 * (AH-0MUII3E5E006A93F, gap 6). Only Boss-specific presentation (health
 * bar, damage button, telegraph cues) remains scene-side.
 */
export class GymBoss extends GymFormationScene<
  Boss | EnemyEntity,
  BossBullet | PulseWaveBullet
> {
  private damageButton!: Phaser.GameObjects.Text;
  private panel: HTMLDivElement | null = null;
  /**
   * Phase minions summoned by the boss (GDD §4.3), tracked outside the
   * single-Boss formation so the shared formation machinery is untouched.
   * Each entry carries the formation geometry from its `planMinionSpawns`
   * descriptor so the shared formation positioning can advance it.
   */
  private minions: Array<{
    entity: EnemyEntity;
    enemyKey: string;
    startX: number;
    startY: number;
    spacingX: number;
    spacingY: number;
  }> = [];

  constructor() {
    super(BOSS_CONFIG);
  }

  /** Override create to add the damage button, panel and custom initialisation. */
  override create(): void {
    // Call the base class create to get HUD + back button.
    super.create();

    // ── Spawn-interval control panel (live-tunable power-up cadence) ──
    this._buildPanel();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.panel?.remove();
      this.panel = null;
    });

    // ── Damage button (bottom-right, alongside SHOOT/EXPLODE) ──────
    // AH-0MUAYB7O4009LWBF — positioned relative to EXPLODE (which is
    // at GAME_WIDTH - 120) so DAMAGE sits at GAME_WIDTH - 240.
    const explodeButton = this.explodeButton;
    this.damageButton = this._addButton(
      explodeButton.x - 120,
      explodeButton.y,
      'DAMAGE',
      LABEL_STYLE,
    );

    this.damageButton.on('pointerdown', () => this.damageBoss());

    // Mirror PlayScene.spawnBoss: the encounter opens with its Phase-1
    // minion wave, spawned from the shared `planMinionSpawns`
    // (AH-0MUII3E5E006A93F, AC3).
    this._spawnBossMinions(1);
    // Boss spawn drives the shared BOSS music state and the immediate
    // boss-arrival cut-in stinger (AH-0MVMH3H0D0083NQT AC1, AC5), mirroring
    // PlayScene.spawnBoss through the same shared core hook.
    this.notifyBossSpawnForMusic();

    // Update status line with initial Boss phase.
    const boss = this.formationEntities[0] as Boss;
    this.statusText.setText(
      `SCORE: n/a — boss: ${this.aliveCount} | Phase ${boss.getPhaseNumber()}/${BOSS_PHASE_COUNT}`,
    );
  }

  // ── Shared boss integration (AH-0MUII3E5E006A93F, gaps 1 & 6) ───

  /**
   * The scene's boss for the shared boss hooks. `GymBoss` hosts exactly
   * one formation entity — the Boss.
   */
  protected override getBoss(): Boss | null {
    return (this.entities[0] as Boss | undefined) ?? null;
  }

  /**
   * Advances the phase minions after the shared boss advance, on the same
   * `tick(dt)` path (AH-0MUII3E5E006A93F, AC1). Minions are positioned
   * from their `planMinionSpawns` formation geometry and fire through the
   * shared archetype dispatcher, so their cadence is clock-driven rather
   * than frame-count based.
   */
  protected override onBossAdvanced(dt: number): void {
    const player = this.getPlayer();
    for (const minion of this.minions) {
      const { entity } = minion;
      if (!entity.alive) continue;
      entity.applyFormationPosition(
        minion.startX,
        minion.startY,
        dt,
        minion.spacingX,
        minion.spacingY,
      );
      if (player) {
        (
          entity as { setAimTarget?(x: number, y: number): void }
        ).setAimTarget?.(player.x, player.y);
      }
      this.bullets.push(
        ...fireForEnemy<BossBullet | PulseWaveBullet>(
          entity,
          minion.enemyKey,
          this.time.now,
        ),
      );
    }
  }

  /**
   * Includes the phase minions in the shared collision pass, so player
   * bullets and rams destroy them exactly as in the game
   * (AH-0MUII3E5E006A93F, gap 6).
   */
  protected override getEnemyEntities(): readonly (Boss | EnemyEntity)[] {
    return [...this.entities, ...this.minions.map((m) => m.entity)];
  }

  /**
   * Spawns the minion wave for `phase` through the shared `planMinionSpawns`
   * (GDD §4.3), mirroring `PlayScene._spawnMinions` on the shared tick path
   * (AH-0MUII3E5E006A93F, AC3).
   */
  private _spawnBossMinions(phase: number): void {
    for (const spawn of planMinionSpawns(phase)) {
      const cfg = loadEnemyConfig(spawn.enemyKey);
      const entity = createEnemyFromConfig(
        this,
        cfg,
        spawn.x,
        spawn.y,
        spawn.offset,
      );
      entity.shootEnabled = spawn.shootEnabled;
      // Game parity (AH-0MV8BSMXC0097KLW): `PlayScene._spawnMinions` spawns
      // each minion through `_spawnEnemy(spawn)`, so a minion grows from 1 px
      // in place and is spawn-protected while it emerges — it is not part of
      // the wave's wormhole entry, so no destination is supplied. The shared
      // spawn-animation pass advances it because `getEnemyEntities()` includes
      // the minions. The in-place exemption is asked of the shared transit seam
      // (`transit: false`, AH-0MVRMHQC9003VDNN), not re-implemented here.
      const transitTarget = resolveSpawnTransitTarget({
        entity: entity as unknown as SpawnTransitEntity,
        transit: false,
        base: { x: spawn.x, y: spawn.y },
        offset: spawn.offset,
        spacingX: spawn.spacingX,
        spacingY: spawn.spacingY,
      });
      startSpawnAnimation(
        entity,
        entity.scaleX,
        WORMHOLE_OPEN_DURATION,
        transitTarget ? () => transitTarget : undefined,
      );
      entity.setSpawning(true);
      this.add.existing(entity);
      this.minions.push({
        entity,
        enemyKey: spawn.enemyKey,
        startX: spawn.startX,
        startY: spawn.startY,
        spacingX: spawn.spacingX,
        spacingY: spawn.spacingY,
      });
    }
  }

  /** Destroys and forgets every phase minion. */
  private _clearMinions(): void {
    for (const minion of this.minions) minion.entity.destroy(true);
    this.minions = [];
  }

  /** A formation respawn rebuilds the encounter, so the minions go with it. */
  protected override respawnFormation(): void {
    this._clearMinions();
    super.respawnFormation();
  }

  /** Clears the minion run state on restart. */
  protected override resetRunState(): void {
    super.resetRunState();
    this.minions = [];
  }

  /** Destroys the minion objects on shutdown. */
  protected override teardownRunState(): void {
    super.teardownRunState();
    this._clearMinions();
  }

  // ── Spawn-interval control panel ────────────────────────────────

  /** Builds the plain-DOM spawn-interval slider (removed on SHUTDOWN). */
  private _buildPanel(): void {
    const host = document.querySelector('#game-container') ?? document.body;
    // Remove a stale panel left behind by a previous test/game instance.
    document.getElementById('boss-gym-panel')?.remove();

    const panel = document.createElement('div');
    panel.id = 'boss-gym-panel';
    panel.className = 'gym-panel';

    const control = buildSpawnIntervalSlider((seconds) => {
      this.setPowerUpSpawnInterval(seconds);
      applyAndPersistSpawnInterval(seconds);
    });
    panel.appendChild(control.row);

    // Wrap the control in a collapsible body + header (AH-0MUDYFMUX007Q0W3).
    makeCollapsible({ panel, title: 'Boss Config' });

    host.appendChild(panel);
    this.panel = panel;
  }

  // ── Damage button handler ───────────────────────────────────────

  /**
   * Deals one hit of damage to the Boss. Reward gating mirrors
   * `PlayScene._damageBoss()` (AH-0MUUJEB1D000GPX0): the next phase's
   * minions are summoned only when the hit depletes the current phase
   * (`phaseAdvanced`, GDD §4.3).
   */
  damageBoss(): void {
    const boss = this.formationBoss;
    if (!boss.alive) return;

    const result = boss.takeDamage();

    if (result.destroyed) {
      // Boss destroyed — the run-end coda matches the game's boss-victory
      // path (AH-0MVMH3MP20008CZ8 AC1): the shared core requests RESOLVE and
      // fires the victory stinger, and the gym's shared tick advances it.
      this.notifyRunEndForMusic(true);
      this.statusText.setText(
        `Boss destroyed! — boss: ${this.aliveCount}`,
      );
      return;
    }

    // Update the status line with the new phase.
    if (result.phaseAdvanced) {
      // Phase advanced: summon that phase's minion wave through the shared
      // planner, mirroring `PlayScene._damageBoss` (AC3), and fire the shared
      // boss-phase-shift music stinger (AH-0MVMH3H0D0083NQT AC1, AC5).
      this.notifyBossPhaseShiftForMusic(boss.getPhaseNumber());
      this._spawnBossMinions(boss.getPhaseNumber());
    }
    this.statusText.setText(
      `DAMAGED — Phase ${boss.getPhaseNumber()}/${BOSS_PHASE_COUNT} | boss: ${this.aliveCount}`,
    );
  }

  // ── Public test accessors ───────────────────────────────────────

  /** Live phase minions (test seam for the shared minion plan). */
  getMinions(): EnemyEntity[] {
    return this.minions.map((m) => m.entity);
  }

  // ── Public test accessors ───────────────────────────────────────

  /** The Boss entity in the scene. */
  get formationBoss(): Boss {
    return this.formationEntities[0] as Boss;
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
