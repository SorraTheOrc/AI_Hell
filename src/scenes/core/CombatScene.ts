/**
 * Shared combat core (parent AH-0MUD8E015004C4JO).
 *
 * `PlayScene` (the shipped game) and `GymFormationScene` (the gym core)
 * historically each kept their own copy of the scene-level combat and
 * player-lifecycle logic. The copies drifted, so a behaviour fix in one
 * scene did not reach the other. This abstract class extends
 * {@link CombatCoreScene} — the narrower shared base that owns the input
 * path, auto-fire and drop collection — and adds the **combat-only**
 * template methods exactly once:
 *
 * - {@link CombatScene._spawnPlayerExplosion} (inherited from the base)
 * - {@link CombatScene._clearEnemyBullets} (inherited from the base)
 * - {@link CombatScene._updateAutoDefence} / {@link CombatScene.triggerTeleport}
 * - {@link CombatScene._hitPlayer}
 * - {@link CombatScene._handleCollisions}
 *
 * Subclasses supply scene-specific behaviour through the hook contract
 * below (participant accessors + overridable hooks). The base owns the
 * state every combat scene shares: the player bullet list, the
 * player-explosion registry, the input handlers, and the post-hit
 * invulnerability window.
 *
 * @module scenes/core/CombatScene
 */

import Phaser from 'phaser';

import {
  ENEMY_FIELD_RAM_REARM_MS,
  FORCE_FIELD_COLOR,
  FORCE_FIELD_REFLECT_LIFETIME,
  GAME_HEIGHT,
  GAME_WIDTH,
  PLAYER_BULLET_RADIUS,
  PLAYER_DEATH_CLEAR_RADIUS,
  PLAYER_HIT_SCALE_PEAK,
  PLAYER_HIT_SCALE_PULSE_DURATION,
  SHIP_SIZE,
} from '../../core/constants';
import {
  playBulletDestructionSound,
  playDestructionSound,
  playEnemyHitSound,
  playForceFieldReflectSound,
  playMortarDetonationSound,
  playMortarImpactSound,
  playPhaseShiftSound,
  playWeaponImpactCue,
  playNovaImpactSound,
  playQuakeImpactSound,
  playDepthChargeImpactSound,
} from '../../audio/effects';
import { Boss } from '../../entities/Boss';
import { Player } from '../../entities/Player';
import type { PlayerBullet } from '../../entities/PlayerBullet';
import { resolveBulletVsBulletImpact, spawnBulletImpact } from '../../vfx/bulletImpact';
import { spawnMortarBurst, spawnNovaRing, spawnQuakeRing, spawnDepthChargeBurst, spawnArcChain, type ArcChainPoint } from '../../vfx/aoeEffect';
import { spawnMiningLaserBeam } from '../../vfx/miningLaserBeam';
import { spawnOrbitalStrike } from '../../vfx/orbitalStrike';
import { selectOrbitalStrikeTarget } from './strikeTargeting';
import { isPointNearSegment, selectAoETargets, selectChainTargets, selectRandomPoint } from '../../utils/aoe';
import { isEligibleAutoTarget } from '../../utils/targetEligibility';
import { SpatialHash } from '../../utils/spatialHash';
import type {
  AoEDescriptor,
  ImpactFxSpec,
  WeaponDefinition,
  WeaponId,
} from '../../utils/weapons';
import { resolveImpactStateFx } from '../../utils/weapons';
import type { HitscanTarget } from './hitscanBeam';
import type { PerformanceCounts } from '../../core/perfProbe';
import { spawnPlayerDeathJuice } from '../../vfx/playerDeathJuice';
import { resolveThornsAbsorb } from '../../vfx/thornsAbsorb';
import { EffectsRegistry } from '../../powerups/effects';
import { isInDanger } from '../../powerups/dangerDetection';
import {
  findTeleportDestination,
  type TeleportBody,
} from '../../powerups/teleport';
import {
  CombatCoreScene,
  SMART_BOMB_PULSE_COLOR,
  type CombatDrop,
  type CombatEnemyBullet,
  type CombatEnemyEntity,
} from './CombatCoreScene';
import {
  detonateWaveTimeoutSurvivors,
  WAVE_TIME_LIMIT_SECONDS,
  WAVE_TIMER_BAR_HEIGHT,
  WAVE_TIMER_BAR_WIDTH,
  WAVE_TIMER_BAR_X,
  WAVE_TIMER_BAR_Y,
} from './waveTimeout';
import { Asteroid } from '../../entities/Asteroid';
import { hitDrone } from './combatDrone';
import {
  createMatchupLedger,
  creditResistedHit,
  forgetTarget,
  resolveHexMatchup,
  type HexMatchupVerdict,
  type MatchupLedger,
  type WeaponVerdictLookup,
} from '../../core/hangarWar/hexMatchup';

// Re-export the shared contracts so existing `from './CombatScene'`
// imports keep working after they moved to the narrower base.
export type { CombatDrop, CombatEnemyBullet, CombatEnemyEntity };

/** Blink half-period (s) while the player is invulnerable after a hit. */
export const COMBAT_BLINK_INTERVAL = 0.1;

/**
 * Half-width (px) of the Arc chain bolt used to clear enemy bullets lying on
 * the bolt path between chained targets (parent AH-0MUOOB3OR001V8CD).
 */
export const ARC_CHAIN_HALF_WIDTH = 14;

/**
 * Hit points the death blast offers to each ordinary enemy inside its radius
 * (AH-0MYBO3S4K002Y7GG): far above any regular hull, so the blast destroys
 * every in-radius enemy through the shared `damageEnemyViaAoe` kill seam. The
 * boss/mini-boss is never damaged by this value — it takes the blast through
 * `onAoeHitsBoss` instead.
 */
const PLAYER_DEATH_CLEAR_DAMAGE = 100;

/** Wipe → respawn countdown (s) — visible centred text, deterministic via tick(dt). */
const RESPAWN_COUNTDOWN_SECONDS = 3;

/**
 * Cell size (px) of the shared collision broad phase
 * (AH-0MVXV0EMF001WVQ1).
 *
 * Tuned for the pass that uses it — player bullets vs enemy bullets: the query
 * radius is `PLAYER_BULLET_RADIUS + getEnemyBulletRadius()` (8 px at the
 * shipped values), so a 64 px cell keeps each query to one or two cells while
 * still rejecting the overwhelming majority of bullets. Larger cells trade
 * fewer map lookups for more narrow-phase tests; smaller cells do the reverse
 * and make a dense bullet stream pay for many empty lookups.
 */
export const COLLISION_BROAD_PHASE_CELL_SIZE = 64;

/**
 * Candidate-count diagnostics for the shared bullet-vs-bullet pass
 * (AH-0MVXV0EMF001WVQ1 AC3).
 *
 * `candidateTests` is how many (player bullet, enemy bullet) pairs the pass
 * actually handed to the narrow-phase overlap test; `naivePairTests` is the
 * `n × m` count the pre-broad-phase nested loop would have tested for the same
 * inputs. The pair exists so a test can prove the broad phase removes work
 * rather than merely reshaping it — and it is the seam that turns "the pass is
 * now cheap at high bullet density" from a claim into a measurement.
 */
export interface CollisionBroadPhaseStats {
  /** Pairs handed to the overlap test by the most recent pass. */
  candidateTests: number;
  /** Pairs an all-pairs nested loop would have tested for the same input. */
  naivePairTests: number;
}

/** Style for the centred respawn countdown overlay. */
const COUNTDOWN_STYLE: Phaser.Types.GameObjects.Text.TextStyle = {
  fontFamily: 'monospace',
  fontSize: '24px',
  color: '#ffffff',
  backgroundColor: '#000000',
  padding: { x: 12, y: 8 },
};

/**
 * Abstract shared combat scene. Parameterised by the enemy, bullet and
 * drop types so concrete subclasses keep fully-typed accessors.
 */
export abstract class CombatScene<
  TEnemy extends CombatEnemyEntity = CombatEnemyEntity,
  TBullet extends CombatEnemyBullet = CombatEnemyBullet,
  TDrop extends CombatDrop = CombatDrop,
> extends CombatCoreScene<TEnemy, TBullet, TDrop> {
  /** Live bullet-impact flash graphics (AC5, tracked for observation). */
  protected bulletImpactEffects: Phaser.GameObjects.Graphics[] = [];

  /**
   * Live AOE/vfx effect graphics (nova ring; mortar burst / arc chain in
   * F3/F4; the Orbital Strike bolt and the Mining Laser beam), tracked for
   * observation and teardown on scene shutdown
   * (parent AH-0MUOOB3OR001V8CD).
   */
  protected aoeEffects: Phaser.GameObjects.Graphics[] = [];

  /**
   * Live wormhole spawn containers, tracked for observation and teardown
   * on scene shutdown (AH-0MURBER4L00821RR).
   */
  protected wormholeEffects: Phaser.GameObjects.Container[] = [];

  /**
   * Live Thorn Field absorb bursts, tracked for observation and teardown on
   * scene shutdown (AH-0MVJ8YKR70096C6T). Spawned by the shared ram branch
   * through {@link _onThornsAbsorb}, so the game and every gym fire the same
   * burst.
   */
  protected thornsAbsorbEffects: Phaser.GameObjects.Graphics[] = [];

  /**
   * Stable per-hostile ids for the near-miss credit (AH-0MX5BJWVE008B7W1).
   * A hostile's id never changes while it lives and is never reused, so a
   * credit record can never be inherited by a different object; the WeakMap
   * lets a destroyed hostile's id be collected with it.
   */
  private readonly grazeIds = new WeakMap<object, number>();

  /** Monotonic source of {@link grazeIds}. */
  private nextGrazeId = 1;

  /**
   * The run's hex-matchup resisted-credit ledger (AH-0MWL88REU009MO5G).
   * Created once per run and reset with the rest of the run state, so a
   * resisted weapon's odd unpaired shot never carries across a restart.
   */
  private matchupLedger: MatchupLedger = createMatchupLedger();

  /**
   * Stable per-target ids for the matchup ledger (AH-0MWL88REU009MO5G). Like
   * {@link grazeIds}, an id is assigned once per object instance and never
   * reused, so a recycled hull can never inherit a dead target's half-pair.
   */
  private matchupTargetIds = new WeakMap<object, number>();

  /** Monotonic source of {@link matchupTargetIds}. */
  private nextMatchupTargetId = 1;

  /** Seconds of post-hit invulnerability remaining (blinks while > 0). */
  protected invulnerable = 0;
  protected blinkPhase = 0;
  /** Cumulative player-hit counter (exposed by both scenes). */
  protected playerHitCount = 0;

  /**
   * Candidate-pair counts for the most recent bullet-vs-bullet pass — the
   * broad-phase diagnostic surfaced by {@link getCollisionBroadPhaseStats}
   * (AH-0MVXV0EMF001WVQ1 AC3).
   */
  private collisionStats: CollisionBroadPhaseStats = {
    candidateTests: 0,
    naivePairTests: 0,
  };

  /** Reused player-bullet index for the bullet-vs-bullet broad phase. */
  private collisionBroadPhase: SpatialHash | null = null;

  /** Reused candidate scratch for {@link SpatialHash.query}. */
  private readonly collisionCandidates: number[] = [];

  /** Reused consumed-bullet markers for one bullet-vs-bullet pass. */
  private collisionConsumed = new Uint8Array(0);

  // ── Recycled survivor buffers (AH-0MVXV0F0Y004NENT) ──────────────
  // Each collision pass publishes its survivors through `setEnemyBullets` and
  // then keeps the array the scene released to write the next frame's
  // survivors into: the pass double-buffers the live list instead of building
  // a fresh `kept*` array every frame. A scene whose `setEnemyBullets` assigns
  // (every shipped scene does) therefore alternates between a fixed set of
  // three buffers per list and allocates nothing on the hot path.

  /** Survivor buffer for pass 1 (player bullets vs enemies). */
  private collisionKeptPlayerBullets: PlayerBullet[] = [];
  /** Survivor buffer for pass 2 (player bullets vs enemy bullets). */
  private collisionKeptEnemy: TBullet[] = [];
  /** Survivor buffer for pass 3 (enemy bullets vs player). */
  private collisionKeptEnemy2: TBullet[] = [];

  /**
   * Scene-clock timestamp (`this.time.now`, ms) until which an enemy force
   * field will not absorb another ram (epic AH-0MVJ8W4GE007OMNT AC2, Q6 = B).
   * One configured contact consumes exactly one field hit; a sustained
   * overlap inside this window consumes nothing, so a player holding the ram
   * position cannot drain the field frame-by-frame. Only gates enemies that
   * still carry a field — an unshielded contact keeps the both-destroyed rule.
   */
  protected enemyFieldRamReArmUntil = 0;

  // ── Shared opt-in wave-timeout + wipe→respawn lifecycle ──────────
  // (AH-0MUNR5LM1004B223) The wave-timeout and the wipe→3 s countdown→
  // respawn lifecycle live here so every combat scene (the formation gyms
  // and the combat power-up gym) runs the *same code* — a single kind of
  // scene — instead of each scene re-implementing them.

  /** Seconds remaining on the shared wave-timeout (0 when inactive). */
  protected waveTimeoutTimer = 0;
  /** Whether the shared wave-timeout is counting down. */
  protected waveTimeoutActive = false;
  /** Configured duration of the active timeout (seconds). */
  protected waveTimeoutDuration = 0;
  /** The shared wave-timeout bar graphic (created lazily when enabled). */
  protected waveTimeoutBar: Phaser.GameObjects.Graphics | null = null;

  /** Seconds remaining on the wipe→respawn countdown. */
  protected respawnCountdown = 0;
  /** Whether the wipe→respawn countdown is active. */
  protected respawnCountdownActive = false;
  /** Centred countdown overlay (created lazily; hidden when idle). */
  protected countdownText: Phaser.GameObjects.Text | null = null;

  // ── Participant contract (subclass accessors) ────────────────────

  /** The keyboard-controlled player ship (null when the scene has none). */
  protected abstract getPlayer(): Player | null;
  /** The shared active-effect registry. */
  protected abstract getEffectsRegistry(): EffectsRegistry;
  /** Live enemy entities (game: `spawned`; gym: `entities`). */
  protected abstract getEnemyEntities(): readonly TEnemy[];
  /** Live enemy bullets (game: `enemyBullets`; gym: `bullets`). */
  protected abstract getEnemyBullets(): readonly TBullet[];
  /** Replaces the enemy-bullet collection after a collision pass. */
  protected abstract setEnemyBullets(bullets: TBullet[]): void;

  /**
   * The scene's **owned** enemy-bullet array, without a protective copy.
   *
   * Only the shared collision pass uses this (AH-0MVXV0F0Y004NENT): it
   * double-buffers the live list, so it must be able to reclaim the array the
   * scene has just released instead of allocating a fresh survivor list every
   * frame. `getEnemyBullets()` stays the general accessor and may hand out a
   * copy (a scene that wants that protection keeps it there).
   *
   * Default: whatever {@link getEnemyBullets} returns, which is already the
   * owned array for scenes that do not copy.
   */
  protected getEnemyBulletStorage(): readonly TBullet[] {
    return this.getEnemyBullets();
  }

  /**
   * Live entity counts for the dev performance probe
   * (AH-0MVXV0DER009ER70, parent AH-0MVWJQUN6009IS87).
   *
   * Read by `src/core/perfProbe.ts` at a low cadence to label every
   * frame-time sample with the load that produced it, so a gym and the game
   * report the same fields from the same implementation (games↔gym parity).
   * `minerals` is `null` here because the shared core owns no minerals; a
   * scene that has them overrides this to add the count.
   */
  getPerformanceCounts(): PerformanceCounts {
    return {
      enemies: this.getEnemyEntities().length,
      enemyBullets: this.getEnemyBullets().length,
      playerBullets: this.playerBullets.length,
      minerals: null,
    };
  }

  // ── Overridable hooks (default = generic gym behaviour) ───────────

  // ── Automatic defence danger feed ──────────────────────────

  /**
   * Shared per-frame danger feed for the automatic defences (Phase Shift,
   * parent AH-0MUIYX1EE008FVS8; Teleport, AH-0MUZE4AIP009HZWC).
   *
   * Counts the live hostile bodies and enemy bullets whose centre lies
   * within `DANGER_RADIUS` of the ship (via the pure `isInDanger` helper)
   * and hands the result to the effects registry. Under one shared re-arm
   * governor the registry selects — at most once per danger episode — which
   * defence to spend from their readiness ({@link selectAutoDefence}: both
   * Phase Shift and Teleport available while ready, a uniform 50/50 when both
   * are). When it reports Phase Shift it has already
   * activated the pass-through; when it selects Teleport the scene performs
   * the warp through {@link CombatScene.triggerTeleport} (spending the single
   * ready warp and granting Phase Shift on arrival). Every combat scene calls this
   * once per frame immediately before `_handleCollisions`, so the game and
   * the gyms share one implementation and one ordering and cannot diverge.
   *
   * @param dt — frame delta (seconds); advances the shared re-arm cooldown.
   */
  protected _updateAutoDefence(dt: number): void {
    const registry = this.getEffectsRegistry();
    const player = this.getPlayer();
    if (!player) {
      // No ship: no danger, but keep the re-arm state advancing.
      registry.updateDanger(false, dt);
      return;
    }
    const bodies = this.getEnemyEntities()
      .filter((enemy) => enemy.alive)
      .map((enemy) => ({ x: enemy.x, y: enemy.y }));
    const bullets = this.getEnemyBullets().map((bullet) => ({
      x: bullet.graphics.x,
      y: bullet.graphics.y,
    }));
    const decision = registry.updateDanger(
      isInDanger(player, bodies, bullets),
      dt,
    );
    // Dedicated activation cue on every automatic Phase Shift trigger
    // (parent AH-0MUIYX1EE008FVS8). The Teleport path plays the same cue
    // inside `triggerTeleport` once the warp lands.
    if (decision === 'phase_shift') {
      playPhaseShiftSound();
    } else if (decision === 'teleport') {
      this.triggerTeleport();
    }
  }

  // ── Shared effect gating (Shield shield / Phase Shift phase) ─────────────────

  /**
   * Whether the player is Phase Shift phase-shifted and therefore immune to enemy
   * bullets and enemy body contact. Backed by the shared effects registry,
   * so every `CombatScene` subclass (including `GymFormationScene` and its
   * `GymFodderEnemies`/`GymBoss`/`GymMinerals` subclasses) inherits the same
   * gating exactly once and cannot diverge.
   */
  protected override isPlayerPhased(): boolean {
    // A sequenced teleport makes the ship intangible for the **whole** cinematic,
    // not just the arrival Phase Shift window: the ship is held in the tunnel for
    // grow + transit and must not be hit while it cannot steer (escape integrity,
    // parent AH-0MWW50H0B002U6XU). The arrival Phase Shift's own layers are
    // suppressed during the warp (the tunnel + camera is the screen-wide read).
    return this.getEffectsRegistry().isPhased || this.isTeleportSequenceActive();
  }

  /**
   * Shield shield absorbs a hit: consume one of the bubble's remaining
   * absorptions (level-resolved), run the scene-specific absorb cue
   * ({@link CombatScene.onShieldAbsorbed}), start the shared post-hit
   * invulnerability window and report the hit as absorbed. A shield with
   * absorptions to spare stays active; the last absorb pops it, after which
   * the following hit lands normally (AH-0MUVM9RAO004Y3LB).
   */
  protected override tryAbsorbPlayerHit(_player: Player): boolean {
    if (!this.getEffectsRegistry().tryAbsorbShield()) return false;
    this.onShieldAbsorbed();
    this._startInvulnerability();
    return true;
  }

  /**
   * Scene hook for the Shield shield-absorb cue. Default no-op — the generic
   * gym is silent; `PlayScene` plays its destruction sound here.
   */
  protected onShieldAbsorbed(): void {}

  /**
   * Whether the player may teleport right now. The gym gates teleports
   * on its opt-in power-up layer; the game always allows them.
   */
  protected canTeleport(): boolean {
    return true;
  }

  /** Default enemy hit radius for teleport destination avoidance (px). */
  protected getTeleportEnemyHitRadius(): number {
    return 12;
  }

  /** Default enemy-bullet hit radius for teleport avoidance (px). */
  protected getTeleportBulletHitRadius(): number {
    return 5;
  }

  /**
   * The scene's boss, or null (game: spawned after the final level; `GymBoss`: its
   * single formation entity). The shared boss hooks below use this accessor
   * so boss advancement and teleport avoidance are defined once for both
   * scenes (AH-0MUII3E5E006A93F, gap 6).
   */
  protected getBoss(): Boss | null {
    return null;
  }

  /**
   * Extra teleport-avoidance bodies (the boss when present). The default
   * derives the boss body from {@link CombatScene.getBoss}, so a Teleport
   * teleport avoids the boss identically in the game and in `GymBoss`
   * (AH-0MUII3E5E006A93F, AC2).
   */
  protected getAdditionalTeleportBodies(): TeleportBody[] {
    const boss = this.getBoss();
    if (!boss?.alive) return [];
    return [{ x: boss.x, y: boss.y, radius: boss.getHitRadius() }];
  }

  /**
   * Advances the boss state machine as part of the shared tick: attack
   * telegraphing, bullet collection, and pulse-wave expansion. Called from
   * both `PlayScene.tick` and `GymFormationScene.tick`, so a single
   * `tick(dt)` advances the boss with the same ordering relative to
   * collisions in the game and in `GymBoss` (AH-0MUII3E5E006A93F, AC1).
   *
   * Boss bullets are appended to the scene's enemy-bullet list; pulse waves
   * are managed by the Boss itself and advanced exactly once per frame inside
   * `Boss.update` (never also here — AH-0MW9MN4ZO009GFKW). A scene with no
   * boss is a no-op.
   */
  protected _advanceBoss(dt: number): void {
    const boss = this.getBoss();
    if (!boss?.alive) return;
    const player = this.getPlayer();
    if (player) boss.setAimTarget(player.x, player.y);

    const bullets = boss.update(
      this.time.now,
      dt * 1000,
      GAME_WIDTH,
      GAME_HEIGHT,
    );
    const live = this.getEnemyBullets().slice();
    for (const bullet of bullets) {
      if (!('isPulseWave' in bullet && bullet.isPulseWave)) {
        live.push(bullet as unknown as TBullet);
      }
    }
    this.setEnemyBullets(live);

    // Pulse-wave ring front collision (AH-0MX35D7AI006ZMUA): when the ring
    // is harmful (opt-in per boss) and still in flight, the ring front
    // damages the player at most once per wave. The hit is routed through
    // the shared `_hitPlayer` seam so shield / Phase Shift / invulnerability
    // behave identically to any other projectile. The invulnerability gate
    // matches the enemy-bullet pass above: a ship inside the window dodges
    // the ring front as it crosses.
    if (
      player &&
      this.invulnerable <= 0 &&
      boss.isPulseWaveHarmful() &&
      boss.getPulseWaveGraphics()
    ) {
      const playerHull = SHIP_SIZE / 2;
      if (
        boss.shouldPulseWaveHitPlayer(
          player.x,
          player.y,
          playerHull,
          GAME_WIDTH,
          GAME_HEIGHT,
        )
      ) {
        this._hitPlayer();
      }
    }

    // Scene hook for boss-adjacent work (e.g. `GymBoss` minions).
    this.onBossAdvanced(dt);
  }

  /**
   * Hook run after the shared boss advance. Default no-op; `GymBoss`
   * advances its phase minions here so they stay on the shared tick path.
   */
  protected onBossAdvanced(_dt: number): void {}

  // ── Hex matchup hit charge (AH-0MWL88REU009MO5G) ─────────────────

  /**
   * The hex matchup verdict lookup this run fights under, or `null` when the
   * run has no fought hex (the arcade run and every default gym).
   *
   * The lookup is published once on the run's {@link HexBossProfile} (built
   * from the hex's authored `strengths`/`weaknesses`) and carried onto the
   * mini-boss config through `hexMiniBossConfigForLevel`, so the game, the
   * attract run and every gym read one value rather than re-deriving it
   * (parent AC4). Default `null` — an undefined run resolves every weapon as
   * `'neutral'`, byte-for-byte today's damage.
   */
  protected getMatchupLookup(): WeaponVerdictLookup | null {
    return null;
  }

  /** The stable per-target id the matchup ledger is keyed by. */
  private matchupTargetIdOf(target: object): string {
    const existing = this.matchupTargetIds.get(target);
    if (existing !== undefined) return String(existing);
    const id = this.nextMatchupTargetId;
    this.nextMatchupTargetId += 1;
    this.matchupTargetIds.set(target, id);
    return String(id);
  }

  /**
   * The resolved matchup verdict for one connected shot at `target`.
   *
   * The single verdict lookup shared by the hit charge
   * ({@link resolveHitCharge}) and the presentation seams (impact FX for a
   * bullet / hitscan, and the boss flinch reaction), so damage and feedback
   * can never disagree about the state (AH-0MWL88YYO0053DWH).
   *
   * **Every enemy in the hex is charged** — the multi-hit elites, the
   * mini-boss and the final boss, one-hit chaff (`health` = 1) and
   * force-fielded enemies alike (AH-0MXB0M3JA008X1X2). There is deliberately
   * no eligibility guard: gating the rule on `maxHealth > 1` (the retired
   * AH-0MWL5376H001WJFZ Q2 scope) left most of a hex's enemies outside the
   * strength/weakness rule, and the guard read the hull pool, so a force
   * field could not make an enemy eligible either. A charge is paid to each
   * `takeDamage()` call the shot earns, and that seam spends the barrier
   * before the hull, so field hits cost the same charge as hull hits.
   *
   * @param target — the target the shot connected with (ledger identity and
   *   the presentation seam's shared subject; the verdict itself is the
   *   weapon's).
   * @param weaponId — the shot's weapon id, or `null`/`undefined` (neutral).
   * @param baseIds — an evolved shot's base ids (both halves), or
   *   `null`/`undefined`/empty for a non-evolved shot (single-id path)
   *   (AH-0MWXJEZET003B2IC).
   */
  protected resolveMatchupImpactState(
    target: object,
    weaponId: string | null | undefined,
    baseIds?: readonly string[] | null,
  ): HexMatchupVerdict {
    // The target is accepted (and ignored) so the charge and presentation
    // seams keep one signature: the verdict is the weapon's, and every enemy
    // carries it.
    void target;
    return resolveHexMatchup(weaponId, this.getMatchupLookup(), baseIds);
  }

  /**
   * The shared hit-charge seam — the **only** place a matchup verdict becomes
   * hit points (AH-0MWL88REU009MO5G AC2). Every player damage source
   * (ordinary bullet, damage-budget beam, AOE detonation, boss/mini-boss
   * bullet and AOE) calls this through its damage method, so the rule cannot
   * fork between sources.
   *
   * `effective` doubles the offered hit points, `resisted` pays one hit point
   * per **two** connected shots through the per-target, per-weapon ledger, and
   * `neutral` (including an ungenerated hex or a blank weapon id) leaves them
   * unchanged. Every enemy is charged — one-hit chaff and force-fielded
   * enemies included (AH-0MXB0M3JA008X1X2), so a resisted loadout needs two
   * shots per chaff and twice the hits to strip a force field.
   *
   * Deterministic and RNG-free: the ledger is a toggle, so a replay of the
   * same payload/seed lands the same hits (AC: no new randomness).
   *
   * @param target — the target the shot connected with (ledger identity).
   * @param weaponId — the shot's weapon id, or `null`/`undefined` (neutral).
   * @param points — the offered hit points (1 for an ordinary shot).
   * @param baseIds — an evolved shot's base ids (both halves), or
   *   `null`/`undefined`/empty for a non-evolved shot (AH-0MWXJEZET003B2IC).
   * @returns the hit points to apply at the seam.
   */
  protected resolveHitCharge(
    target: object,
    weaponId: string | null | undefined,
    points: number,
    baseIds?: readonly string[] | null,
  ): number {
    const base = Math.max(0, Math.floor(points));
    if (base === 0) return 0;
    const verdict = this.resolveMatchupImpactState(target, weaponId, baseIds);
    if (verdict === 'effective') return base * 2;
    if (verdict === 'resisted') {
      const targetId = this.matchupTargetIdOf(target);
      let charged = 0;
      for (let i = 0; i < base; i += 1) {
        charged += creditResistedHit(
          this.matchupLedger,
          targetId,
          weaponId ?? '',
        );
      }
      return charged;
    }
    return base;
  }

  /**
   * Drops a target's pending resisted-credit rows when it dies, so a long run
   * does not accumulate dead-target rows and a recycled hull starts a fresh
   * pair (AC4). Safe for a target that never held a pair.
   */
  protected forgetMatchupTarget(target: object): void {
    const id = this.matchupTargetIds.get(target);
    if (id === undefined) return;
    forgetTarget(this.matchupLedger, String(id));
  }

  /**
   * Player bullet hits an enemy. Default (generic gym) behaviour:
   * multi-hit entities receive `takeDamage()`; single-hit entities are
   * destroyed with their destruction audio and `onEnemyDestroyed`.
   *
   * A non-lethal multi-hit hit consumes the bullet and spawns the shared
   * bullet-impact flash at the hit point, so a durable enemy (whose body does
   * not explode) still gives immediate "that hit registered" feedback. The
   * same shared path runs in the game and the gyms, so the feedback cannot
   * diverge (parent AH-0MUI820PM0038HS2 — producer review).
   *
   * A **damage-budget** beam (`bullet.maxHitPoints > 0`, R-Type wave laser)
   * spends up to its remaining budget on the enemy (one hit point per
   * `takeDamage()`), remembers the enemy so its budget is never re-charged,
   * and — if the enemy was destroyed and budget remains — returns `false` so
   * the shared loop keeps scanning to the ships behind it. If the enemy
   * survives a partial hit or the budget is spent the bullet is consumed
   * (AH-0MV1BIUSJ0090W92, AH-0MV97RISJ002WR2S).
   *
   * @returns whether the bullet was consumed (stops the scan).
   */
  protected onPlayerBulletHitsEnemy(
    enemy: TEnemy,
    bullet: PlayerBullet,
  ): boolean {
    // Spawning enemies are invulnerable — player bullets pass through.
    if ((enemy as unknown as { isSpawning?: boolean }).isSpawning) {
      return false;
    }
    // A splitting projectile (cluster missile) does not deal a direct hit: it
    // bursts into radial warheads at the impact point, which damage enemies
    // on contact through the ordinary bullet path. The split resolves exactly
    // once and the parent shell is consumed (AH-0MV1BIVIJ007KYXU).
    if (bullet.splitWeapon) {
      this.splitProjectile(bullet);
      bullet.destroy();
      return true;
    }
    // Already spent damage on this enemy on an earlier frame — never re-charge.
    if (bullet.damagedEnemies.has(enemy)) {
      return false;
    }
    if (bullet.maxHitPoints > 0) {
      // Damage-budget beam: apply up to the remaining budget, charge the
      // enemy its actual damage and remember it. The beam passes through only
      // when it destroyed the enemy and still has budget left; an enemy that
      // survives a partial hit consumes the beam (it has nothing left to
      // spend), as does an enemy destroyed exactly at zero budget.
      bullet.damagedEnemies.add(enemy);
      const applied = this.damageEnemyWithBullet(
        enemy,
        bullet,
        bullet.maxHitPoints,
      );
      bullet.maxHitPoints = Math.max(0, bullet.maxHitPoints - applied);
      if (!enemy.alive && bullet.maxHitPoints > 0) {
        return false;
      }
      bullet.destroy();
      return true;
    }
    // Ordinary single-hit bullet: one damage instance, then consumed.
    this.damageEnemyWithBullet(enemy, bullet);
    bullet.destroy();
    return true;
  }

  /**
   * Applies player-bullet damage to `enemy` through the shared kill seam
   * **without** consuming the bullet: a multi-hit entity takes one hit point
   * per `takeDamage()` (finalised on the lethal blow, with the shared impact
   * flash on a non-lethal hit); a single-hit entity is destroyed and
   * finalised.
   *
   * `damage` is the number of hit points to attempt — 1 for an ordinary
   * bullet, the beam's remaining `maxHitPoints` budget for the R-Type wave
   * laser. The loop stops at the enemy's death, so per-enemy damage is capped
   * at its remaining HP (AH-0MV97RISJ002WR2S).
   *
   * @returns the number of damage points actually applied — the budget
   * caller deducts it from the bullet's `maxHitPoints`.
   */
  private damageEnemyWithBullet(
    enemy: TEnemy,
    bullet: PlayerBullet,
    damage = 1,
  ): number {
    const points = Math.max(0, Math.floor(damage));
    // The matchup charge applies to every shot through the one shared seam:
    // `effective` offers two hit points, `resisted` one per two connected
    // shots (ledger), `neutral` the offered points (AH-0MWL88REU009MO5G).
    const charged = this.resolveHitCharge(
      enemy,
      bullet.weaponId,
      points,
      bullet.baseIds,
    );
    let applied = 0;
    if (enemy.takeDamage) {
      // Frenzy (AH-0MVH80ZJ7009W18Z): while its window is active a single
      // ordinary-bullet contact applies its bonus hits, so multi-hit targets
      // (Harvester/mini-boss/boss) die faster. Inactive = exactly one hit,
      // unchanged. The damage-budget path applies one hit point per budget
      // point instead, bounded by the enemy's remaining HP.
      const extraHits = this.getEffectsRegistry().frenzyBonusHits();
      if (points === 1) {
        for (let hit = 0; hit < charged + extraHits && enemy.alive; hit += 1) {
          enemy.takeDamage();
          applied += 1;
          this.reportPlayerDamageApplied(enemy);
        }
      } else {
        while (applied < charged && enemy.alive) {
          enemy.takeDamage();
          applied += 1;
          this.reportPlayerDamageApplied(enemy);
        }
      }
      // Multi-hit entity: finalise the kill exactly once on the lethal blow
      // (the entity's `takeDamage()` has already run `destroySelf()` and
      // cleared `alive`). A non-lethal hit plays the shared enemy-hit cue and
      // (when the weapon declares no impactFx) flashes at the impact point so
      // the player can read that the hit registered — the per-weapon impact
      // (drawn below) layers its distinct flash on top.
      if (!enemy.alive) {
        this.finaliseEnemyKill(enemy);
      } else {
        this.resolveNonLethalEnemyHit(enemy);
        if (!bullet.impactFx) {
          spawnBulletImpact(this, bullet.x, bullet.y, {
            registry: this.bulletImpactEffects,
          });
        }
      }
    } else {
      // A single-hit entity with no hit-point model is destroyed by the first
      // hit point the charge actually pays, so the verdict still governs it:
      // a resisted shot is shrugged off and needs its ledger pair to land.
      applied = charged > 0 ? 1 : 0;
      if (applied > 0) {
        enemy.destroySelf();
        this.reportPlayerDamageApplied(enemy);
        this.finaliseEnemyKill(enemy);
      }
    }
    // Per-weapon hit feedback (cannon's distinct flash + hit cue) plays on
    // every connect through the shared impact seam — including the lethal
    // blow, which layers the shot's hit cue under the destruction audio
    // (AH-0MV8228YW0050IXS AC4). The hex matchup state selects a distinct
    // impact spec and cue at the same seam (AH-0MWL88YYO0053DWH).
    //
    // Drawn **after** the hit points land: a boss-style target spawns its own
    // generic hit flash inside `takeDamage()`, so the shot's own spec must be
    // the last (topmost) flash or the gym and the game would read differently
    // for the same verdict (AH-0MWL8965R008K588, gym↔game parity).
    this.resolveWeaponImpactFx(bullet, enemy);
    return applied;
  }

  /**
   * Resolves a bullet's per-weapon impact feedback through the shared impact
   * seam (AH-0MV8228YW0050IXS AC4): plays the weapon's baked hit cue and
   * spawns its distinct impact flash at the hit point, so the game and every
   * gym show the identical hit feedback. Bullets without `impactFx` metadata
   * are a no-op — they keep the generic bullet-impact flash only.
   *
   * When the shot's `target` is supplied the hex matchup verdict selects the
   * state's own impact spec (bright shard burst / dull spall ring) and its
   * dedicated baked cue through the same seam (AH-0MWL88YYO0053DWH). Neutral
   * resolves the weapon's own spec unchanged.
   */
  protected resolveWeaponImpactFx(
    bullet: PlayerBullet,
    target?: object,
  ): void {
    const state =
      target === undefined
        ? 'neutral'
        : this.resolveMatchupImpactState(target, bullet.weaponId, bullet.baseIds);
    this.resolveImpactFx(bullet.impactFx, bullet.x, bullet.y, state);
  }

  /**
   * The shared per-weapon impact feedback seam: plays the weapon's baked hit
   * cue (when it declares one) and spawns its distinct impact flash at
   * `(x, y)`. Bullets, AOE detonations and the wave-laser hitscan intercept
   * all resolve their feedback here, so the game and every gym show the
   * identical hit response (AH-0MV8228YW0050IXS, AH-0MVREBUJ5004HDRQ).
   *
   * `state` layers the hex matchup presentation on top: `effective`/`resisted`
   * resolve their published spec (colour **and** shape) and dedicated cue;
   * `neutral` (the default) is byte-for-byte today's per-weapon feedback.
   *
   * A spec-less hit is a no-op — the generic bullet-impact flash is the
   * caller's fallback.
   */
  protected resolveImpactFx(
    fx: ImpactFxSpec | undefined,
    x: number,
    y: number,
    state: HexMatchupVerdict = 'neutral',
  ): void {
    const resolved = resolveImpactStateFx(fx, state);
    if (!resolved) return;
    playWeaponImpactCue(resolved.cue);
    spawnBulletImpact(this, x, y, {
      registry: this.bulletImpactEffects,
      color: resolved.color,
      radius: resolved.radius,
      duration: resolved.duration,
      shape: resolved.shape,
    });
  }

  /**
   * Shared **non-lethal enemy hit** feedback seam (AH-0MXCCKKOS005GRWU, parent
   * AH-0MXBYUK0W004CJVD AC4): plays the dedicated enemy-hit cue whenever a
   * player shot lands on a surviving hull. Both shared damage seams
   * (`damageEnemyWithBullet` and `damageEnemyViaAoe`) call this, so the game
   * and every gym sound identically; the Boss keeps its own per-hit cue
   * (`playBossHitSound`) inside `Boss.takeDamage`. A hit a force field absorbs
   * is silent here — the field's own break cue owns that feedback.
   */
  protected resolveNonLethalEnemyHit(enemy: TEnemy): void {
    if (
      (enemy as unknown as { lastHitAbsorbed?: boolean }).lastHitAbsorbed ===
      true
    ) {
      return;
    }
    playEnemyHitSound();
  }

  /**
   * Play the destruction audio and notify `onEnemyDestroyed` for a killed
   * enemy — the shared single-finalisation seam used by the bullet and ram
   * paths, so destruction audio and score/drop/wave accounting happen exactly
   * once per kill.
   */
  private finaliseEnemyKill(enemy: TEnemy): void {
    if (enemy.playDestructionAudio) {
      enemy.playDestructionAudio();
    } else {
      playDestructionSound();
    }
    // Drop any half-pair the dead hull held so it never pays out on a
    // recycled target (AH-0MWL88REU009MO5G).
    this.forgetMatchupTarget(enemy);
    // Elite death behaviour (AH-0MWU665XK000ZT4S, AH-0MWZERK75006FD3B): the
    // dispatch ran earlier, from the entity's own `destroySelf()` on the
    // lethal blow — *before* the hull was hidden — so a `splitter`'s children
    // were spawned and wave-registered while the wreck was still visible and
    // the parent was still counted (the wave can never clear in the gap).
    this.onEnemyDestroyed(enemy);
  }

  /**
   * Shared AOE effect application (parent AH-0MUOOB3OR001V8CD). Resolves one
   * area effect at (x, y) from the weapon's descriptor:
   *
   * 1. damages every live enemy inside the radius through the same
   *    `takeDamage()` / `destroySelf()` + `finaliseEnemyKill` seam a player
   *    bullet uses (so destruction audio and score/drop/wave accounting run
   *    exactly once per kill),
   * 2. destroys every enemy bullet inside the radius with the shared impact
   *    feedback,
   * 3. damages the boss through the overridable {@link CombatScene.onAoeHitsBoss}
   *    hook (the `onPlayerBulletHitsBoss`-style path).
   *
   * An `'onFire'` effect calls this at the ship from
   * {@link CombatScene.onAoeFired}; an `'onRandom'` effect calls it at the
   * sampled point.
   */
  protected applyAoeEffect(def: WeaponDefinition, x: number, y: number): void {
    const aoe = def.aoe;
    if (!aoe) return;
    // The firing weapon's identity rides into the AOE seam so the hex matchup
    // charge can resolve its verdict (AH-0MWL88REU009MO5G).
    this.applyAoEDescriptor(aoe, x, y, def.id);
  }

  /**
   * Shared area-effect application from a bare {@link AoEDescriptor} — the
   * seam the AOE **weapons** and the Smart Bomb **power-up** share
   * (AH-0MV1BIWP9003EHRQ). Resolves one area effect at (x, y):
   *
   * 1. damages every live enemy inside the radius for `aoe.damage` hit points
   *    (default 1) through the same `takeDamage()` / `destroySelf()` +
   *    `finaliseEnemyKill` seam a player bullet uses,
   * 2. destroys every enemy bullet inside the radius with the shared impact
   *    feedback,
   * 3. damages the boss through {@link CombatScene.onAoeHitsBoss}.
   *
   * Keeping this the single implementation means the Smart Bomb cannot fork
   * the area-effect behaviour away from Nova/Mortar/Arc (AC5).
   */
  protected applyAoEDescriptor(
    aoe: AoEDescriptor,
    x: number,
    y: number,
    weaponId?: string | null,
  ): void {
    if (aoe.damagesEnemies) {
      // Pure target selection (utils/aoe) keeps the game and gyms identical.
      const targets = selectAoETargets(
        x,
        y,
        aoe.radius,
        this.getEnemyEntities(),
      );
      // Frenzy also strengthens area effects (same shared damage seam).
      const damage =
        Math.max(1, Math.floor(aoe.damage ?? 1)) +
        this.getEffectsRegistry().frenzyBonusHits();
      for (const enemy of targets) {
        this.damageEnemyViaAoe(enemy, damage, weaponId);
      }
    }

    if (aoe.clearsEnemyBullets) {
      const kept: TBullet[] = [];
      const baseBulletRadius = this.getEnemyBulletRadius();
      for (const bullet of this.getEnemyBullets()) {
        const { x: bx, y: by } = bullet.graphics;
        const bulletRadius = baseBulletRadius * bullet.graphics.scale;
        if (this._overlaps(x, y, aoe.radius, bx, by, bulletRadius)) {
          // Shared interception feedback (cue + flash), then destroy.
          resolveBulletVsBulletImpact(this, bx, by, {
            registry: this.bulletImpactEffects,
          });
          bullet.graphics.destroy();
        } else {
          kept.push(bullet);
        }
      }
      this.setEnemyBullets(kept);
    }

    this.onAoeHitsBoss(x, y, aoe.radius, weaponId);
  }

  /**
   * Applies one AOE damage instance to an enemy through the shared kill
   * seam: multi-hit entities take `damage` hits (and finalise on the lethal
   * blow); single-hit entities are destroyed and finalised outright. AOE
   * weapons pass the default of one hit; the Smart Bomb passes its
   * level-resolved damage (AH-0MV1BIWP9003EHRQ).
   *
   * The offered hit points pass through the shared matchup charge, so an AOE
   * detonation honours the same rule as every other source
   * (AH-0MWL88REU009MO5G).
   */
  protected damageEnemyViaAoe(
    enemy: TEnemy,
    damage = 1,
    weaponId?: string | null,
  ): void {
    if (!enemy.alive) return;
    if (enemy.takeDamage) {
      const hits = this.resolveHitCharge(
        enemy,
        weaponId,
        Math.max(1, Math.floor(damage)),
      );
      for (let i = 0; i < hits && enemy.alive; i++) {
        enemy.takeDamage();
        this.reportPlayerDamageApplied(enemy);
      }
      if (!enemy.alive) {
        this.finaliseEnemyKill(enemy);
      } else {
        this.resolveNonLethalEnemyHit(enemy);
      }
    } else {
      // A single-hit entity with no hit-point model is destroyed by the first
      // hit point the charge actually pays (see `damageEnemyWithBullet`), so a
      // resisted detonation is shrugged off rather than bypassing the rule.
      const hits = this.resolveHitCharge(
        enemy,
        weaponId,
        Math.max(1, Math.floor(damage)),
      );
      if (hits === 0) return;
      enemy.destroySelf();
      this.reportPlayerDamageApplied(enemy);
      this.finaliseEnemyKill(enemy);
    }
  }

  /**
   * Applies a wave-laser hitscan beam's single hit point (AH-0MVREBUJ5004HDRQ
   * AC2/AC7). The beam always deals **exactly one** hit point at level 0 and
   * stops at the first intercept — it never pierces, and no weapon level grows
   * it into a damage budget. The hit routes through the same shared kill seam
   * a player bullet or AOE effect uses (`takeDamage()` + `finaliseEnemyKill`),
   * so destruction audio, score/drop/wave accounting and the Frenzy damage
   * bonus behave identically for every damage source; the weapon's own impact
   * flash and baked hit cue play at the intercept point.
   *
   * `PlayScene` overrides this to route its boss-style encounters (which carry
   * their own damage path) to the same override while every ordinary enemy
   * keeps this shared implementation.
   */
  protected override applyHitscanHit(
    target: HitscanTarget,
    def: WeaponDefinition,
    x: number,
    y: number,
  ): void {
    // Per-weapon intercept feedback (the wave laser's red flash + baked cue)
    // at the point where the beam stops, through the shared impact seam. The
    // matchup state layers its own spec/cue on the same seam
    // (AH-0MWL88YYO0053DWH).
    this.resolveImpactFx(
      def.impactFx,
      x,
      y,
      this.resolveMatchupImpactState(target as unknown as object, def.id),
    );
    const damage = 1 + this.getEffectsRegistry().frenzyBonusHits();
    this.damageEnemyViaAoe(target as unknown as TEnemy, damage, def.id);
  }

  /**
   * Resolves one Orbital Strike bolt (AH-0MVH80ZJ7009W18Z; identity reworked
   * by AH-0MVS2T0VQ00973W5): picks the live enemy nearest the ship, applies
   * the level-resolved damage through the shared AOE kill seam (so
   * score/drop/wave accounting runs exactly once), and spawns the strike's own
   * descending-bolt composition ({@link spawnOrbitalStrike}) — the bolt from
   * orbit, its target reticle, the impact flash and the dedicated strike cue —
   * in place of the generic Smart Bomb nova ring.
   *
   * The target itself comes from the shared rule
   * {@link selectOrbitalStrikeTarget} (AH-0MVU3341U001B40T): the nearest live
   * **non-asteroid** enemy. Asteroids are a non-blocking world hazard, and a
   * one-hit bolt spent on rock read in play as "it fires on asteroids / does
   * nothing" (producer rejection of AH-0MVRE6N08001TE4V).
   *
   * The bolt module owns the look, the cue and their timing (the cue fires on
   * impact), so the game and every gym get identical feedback from this one
   * shared path (gym↔game parity, AH-0MUGZDTFX004RBD1) with no scene-specific
   * copy and no call site that can forget the sound. Damage is resolved at
   * trigger; the bolt's descent is visual only.
   *
   * Returns whether the bolt actually landed (AH-0MVS2T2DJ0069C0Y): `false`
   * when there is no live player or no eligible enemy — a field holding only
   * asteroids is "no enemy" — so the shared core leaves the bolt latched in
   * the registry and retries it on the next frame instead of silently wasting
   * the pickup.
   *
   * @param damage - Level-resolved strike damage (whole hits).
   * @returns True when the bolt was applied to a live enemy.
   */
  protected override onOrbitalStrike(damage: number): boolean {
    const player = this.getPlayer();
    if (!player) return false;
    const target = selectOrbitalStrikeTarget(player, this.getEnemyEntities());
    if (!target) return false;
    spawnOrbitalStrike(this, target.x, target.y, {
      registry: this.aoeEffects,
    });
    this.damageEnemyViaAoe(target, damage);
    return true;
  }

  /**
   * Resolves one Mining Laser shot (AH-0MW9QMP2P0032BWW, parent **Mining
   * laser** AH-0MW81181P007BDRU) at the asteroid the shared
   * {@link CombatCoreScene._updateMiningLaser} step selected with
   * {@link selectMiningLaserTarget} over {@link getEnemyEntities}.
   *
   * The level-resolved damage is applied through the shared kill seam
   * {@link damageEnemyViaAoe}, so destruction audio, score/drop/wave accounting
   * and mineral drops run exactly once per shot — identical to a player bullet
   * or an AOE effect. The selection step never offers a non-asteroid body, so
   * this override only ever damages rock (parent AC). The shot is an
   * **instant beam, never a travelling projectile**: the damage lands on the
   * selected asteroid in the same call, so the shot cannot collide with — or
   * ever damage — a non-asteroid enemy in flight. That is exactly why the
   * laser resolves as a hitscan rather than through the shared player-bullet
   * path (parent AC: it only ever fires at asteroids).
   *
   * The shot's feedback is spawned first, from the ship to the target's
   * **fire-time** position: `vfx/miningLaserBeam.spawnMiningLaserBeam` draws the
   * thin amber beam (wrapped-aware, so a rock across the seam is cut through the
   * edge rather than across the screen) and plays the laser's cutting tick. The
   * beam's source end **re-anchors each frame** to the ship's current position
   * while its far end stays on the rock's fire-time position — the size of the
   * shot is what got cut, so the beam does not follow a drifting asteroid
   * (AH-0MWJ8JUEF006XBLB, AC6). The module owns both the look and the cue
   * (AH-0MW9QMQ7B005WFH9), so `PlayScene` and every gym get identical feedback
   * from this one shared path and no call site can forget the sound — the
   * `spawnOrbitalStrike` precedent.
   *
   * @param target - The live asteroid the shot landed on.
   */
  protected override onMiningLaserFire(target: TEnemy): void {
    const player = this.getPlayer();
    if (player) {
      spawnMiningLaserBeam(
        this,
        // Source anchor: the ship's current position, read each frame.
        () => this.getPlayer(),
        // Destination: the rock's position at fire time, frozen inside the
        // renderer so its later drift never drags the beam.
        { x: target.x, y: target.y },
        { registry: this.aoeEffects },
      );
    }
    this.damageEnemyViaAoe(
      target,
      this.getEffectsRegistry().miningLaserDamage(),
    );
  }

  /**
   * Resolves one Smart Bomb pulse (AH-0MV1BIWP9003EHRQ): applies the
   * level-resolved {@link AoEDescriptor} through the shared AOE seam and
   * spawns the expanding-ring VFX. Defined on the concrete combat scene
   * because the enemy-damage seam ({@link CombatScene.damageEnemyViaAoe})
   * lives here; the shared {@link CombatCoreScene._updateSmartBomb} owns the
   * pulse detection so gyms cannot fork the behaviour.
   */
  protected override onSmartBombPulse(
    aoe: AoEDescriptor,
    x: number,
    y: number,
  ): void {
    this.applyAoEDescriptor(aoe, x, y);
    spawnNovaRing(this, x, y, aoe.radius, {
      registry: this.aoeEffects,
      color: SMART_BOMB_PULSE_COLOR,
    });
  }

  /**
   * AOE effect hits the boss. Default returns false (the generic core owns no
   * boss); the game overrides it to damage its multi-phase boss through the
   * same path a player bullet would use. Returning true means the boss was
   * hit.
   *
   * `weaponId` is the firing weapon's catalogue id (absent for a power-up
   * pulse such as the Smart Bomb) so the boss damage can honour the hex
   * matchup rule (AH-0MWL88REU009MO5G).
   */
  protected onAoeHitsBoss(
    _x: number,
    _y: number,
    _radius: number,
    _weaponId?: string | null,
  ): boolean {
    return false;
  }

  /**
   * Shared AOE dispatch from `_autoFire`: resolves an `'onFire'` effect at
   * the ship immediately and spawns its distinctive VFX. An `'onRandom'`
   * effect (mortar blast) resolves at random points through
   * {@link CombatScene.onAoeRandomFired}; an `'onFire'` effect calls
   * {@link CombatScene.applyAoeEffect}.
   */
  protected override onAoeFired(
    _weaponId: WeaponId,
    def: WeaponDefinition,
    x: number,
    y: number,
  ): void {
    const aoe = def.aoe;
    if (aoe?.trigger !== 'onFire') return;
    if (aoe.chains) {
      // Arc: strike the nearest **eligible** enemy, then chain to nearby
      // targets. The chain is computed once (before any damage) so the damage,
      // the along-path bullet clear and the VFX all describe the same strikes.
      //
      // Auto-targeting offence skips the inert `asteroid` world hazard
      // (AH-0MVNSIG1O0049G69): a nearer rock neither absorbs the primary bolt
      // nor consumes a chain link, and a rocks-only field resolves exactly
      // like an empty one. The rule is the shared, pure
      // `isEligibleAutoTarget`, so the game and every gym pick the same
      // targets (gym↔game parity, AH-0MUGZDTFX004RBD1).
      const chain = selectChainTargets(
        x,
        y,
        this.getEnemyEntities(),
        // The descriptor counts *additional* targets after the primary.
        aoe.chains + 1,
        aoe.radius,
        isEligibleAutoTarget,
      );
      const path: ArcChainPoint[] = [
        { x, y },
        ...chain.map((enemy) => ({ x: enemy.x, y: enemy.y })),
      ];
      this.applyArcChainEffect(aoe, x, y, chain, path, def.id);
      this.spawnArcChainVfx(path);
      // The connect feedback (impact flash at each chained target + baked hit
      // cue) rides the same shared chain seam, so the game and every gym
      // connect identically (AH-0MV822CE7004MQ14).
      this.resolveChainImpactFx(def, path);
      return;
    }
    this.applyAoeEffect(def, x, y);
    this.spawnAoeEffectVfx(def, x, y);
  }

  /**
   * Resolves a chaining (`'chains'`) `'onFire'` effect: damages the selected
   * chain targets, clears enemy bullets along the bolt path, and reports the
   * hit to the boss hook.
   *
   * `chain` is the eligibility-filtered selection from `onAoeFired`, so the
   * inert `asteroid` world hazard is never damaged and the derived `path`
   * (and therefore the along-path bullet clear) never runs through a rock
   * (AH-0MVNSIG1O0049G69).
   *
   * @param aoe - The weapon's AOE descriptor.
   * @param x - Effect origin x (the ship).
   * @param y - Effect origin y.
   * @param chain - The selected targets, in hop order.
   * @param path - The chain vertices (origin → target → …).
   */
  private applyArcChainEffect(
    aoe: NonNullable<WeaponDefinition['aoe']>,
    x: number,
    y: number,
    chain: readonly TEnemy[],
    path: readonly ArcChainPoint[],
    weaponId: string,
  ): void {
    if (aoe.damagesEnemies) {
      for (const enemy of chain) this.damageEnemyViaAoe(enemy, 1, weaponId);
    }
    if (aoe.clearsEnemyBullets) this.clearEnemyBulletsAlongPath(path);
    this.onAoeHitsBoss(x, y, aoe.radius, weaponId);
  }

  /**
   * Destroys every enemy bullet within {@link ARC_CHAIN_HALF_WIDTH} px of any
   * Arc bolt segment, playing the shared impact feedback for each.
   */
  private clearEnemyBulletsAlongPath(path: readonly ArcChainPoint[]): void {
    if (path.length < 2) return;
    const kept: TBullet[] = [];
    for (const bullet of this.getEnemyBullets()) {
      const { x: bx, y: by } = bullet.graphics;
      let onPath = false;
      for (let i = 0; i < path.length - 1; i++) {
        const a = path[i];
        const b = path[i + 1];
        if (
          isPointNearSegment(
            bx,
            by,
            a.x,
            a.y,
            b.x,
            b.y,
            ARC_CHAIN_HALF_WIDTH,
          )
        ) {
          onPath = true;
          break;
        }
      }
      if (onPath) {
        resolveBulletVsBulletImpact(this, bx, by, {
          registry: this.bulletImpactEffects,
        });
        bullet.graphics.destroy();
      } else {
        kept.push(bullet);
      }
    }
    this.setEnemyBullets(kept);
  }

  /**
   * Spawns the Arc chaining-bolt VFX for the computed chain path. The shared
   * core owns it so the game and every gym draw the identical zigzag bolts.
   */
  protected spawnArcChainVfx(path: readonly ArcChainPoint[]): void {
    if (path.length < 2) return;
    spawnArcChain(this, path, { registry: this.aoeEffects });
  }

  /**
   * Resolves the per-weapon connect feedback for a chaining AOE shot (Arc):
   * plays the weapon's baked hit cue once and spawns its distinct impact
   * flash at every chained target through the shared impact-flash seam, so
   * the game and every gym connect identically
   * (AH-0MV822CE7004MQ14). Weapons without `impactFx` metadata are a no-op
   * — the jagged bolt still draws, but no per-weapon connect feedback plays.
   */
  protected resolveChainImpactFx(
    def: WeaponDefinition,
    path: readonly ArcChainPoint[],
  ): void {
    const fx = def.impactFx;
    if (!fx || path.length < 2) return;
    playWeaponImpactCue(fx.cue);
    for (let i = 1; i < path.length; i++) {
      spawnBulletImpact(this, path[i].x, path[i].y, {
        registry: this.bulletImpactEffects,
        color: fx.color,
        radius: fx.radius,
        duration: fx.duration,
      });
    }
  }

  /**
   * Spawns the distinctive neon-vector VFX for a firing AOE weapon. Owned by
   * the shared core so the game and every gym render the identical effect
   * (parent AH-0MUOOB3OR001V8CD AC5). Nova's expanding ring is the F2
   * implementation; F3/F4 extend this with the Mortar detonation burst and
   * the Arc chain bolts.
   */
  protected spawnAoeEffectVfx(
    def: WeaponDefinition,
    x: number,
    y: number,
  ): void {
    if (def.id === 'nova' && def.aoe) {
      spawnNovaRing(this, x, y, def.aoe.radius, { registry: this.aoeEffects });
      // The shockwave connect sound plays with the ring expansion through
      // the same shared onFire AOE VFX path that spawns it (AH-0MV822BPT002GF17),
      // so the game and every gym sound the identical nova impact — mirroring
      // the Mortar detonation cue in `spawnAoeDetonationVfx`.
      playNovaImpactSound();
    } else if (def.id === 'quake' && def.aoe) {
      // Quake (F3, parent AH-0MXEIDMD40018VSV): the shared onFire seam draws
      // its expanding ground-wave ring and plays the low ground thump, so the
      // game and every gym resolve the ring through identical core code.
      spawnQuakeRing(this, x, y, def.aoe.radius, { registry: this.aoeEffects });
      playQuakeImpactSound();
    }
  }

  /**
   * Spawns the distinctive detonation VFX/cue for an AOE weapon at (x, y).
   * Mortar's radial burst is the F3 implementation; the shared core owns it so
   * the game and every gym detonate identically. The detonation **cue always
   * plays** (so an off-screen random blast is still audible), but the burst
   * **graphics are culled** when the point lies outside the play bounds — the
   * random Mortar can otherwise sample a point beyond the screen
   * (AH-0MUUF9GZV004WVT9 AC4).
   *
   * `origin` (when supplied) is the launcher's fire position, used to draw the
   * Mortar's inbound arcing shell trail from the ship into the blast point
   * (AH-0MV822C250051OVN).
   */
  protected spawnAoeDetonationVfx(
    def: WeaponDefinition,
    x: number,
    y: number,
    origin?: { x: number; y: number },
  ): void {
    if (def.id === 'mortar' && def.aoe) {
      if (this.isPointInPlayBounds(x, y)) {
        spawnMortarBurst(this, x, y, def.aoe.radius, {
          registry: this.aoeEffects,
          origin,
        });
      }
      // The shell lands (sharp impact crack) then detonates (heavy boom),
      // both through this same shared AOE seam so the game and every gym
      // sound the identical Mortar connect (AH-0MV822C250051OVN).
      playMortarImpactSound();
      playMortarDetonationSound();
    } else if (def.id === 'depth_charge' && def.aoe) {
      // Depth Charge (F4, parent AH-0MXEIDMD40018VSV): each of the pair's
      // detonations draws its small pressure-ring burst and plays the baked
      // low impact cue through the shared onRandom seam, so the game and
      // every gym resolve the pair through identical core code. Graphics are
      // culled off-screen, but the cue always plays (mirroring Mortar).
      if (this.isPointInPlayBounds(x, y)) {
        spawnDepthChargeBurst(this, x, y, def.aoe.radius, {
          registry: this.aoeEffects,
        });
      }
      playDepthChargeImpactSound();
    }
  }

  /**
   * Shared hook for an `'onRandom'` AOE weapon (parent AH-0MUUF9GZV004WVT9):
   * resolves the area effect **instantly** at one point per pattern bullet
   * (`def.offsets.length`, so `projectileCount` leveling adds detonations),
   * each sampled uniformly at random over the disc of radius
   * `projectileSpeed × bulletLifetime` centred on the ship. No travelling
   * projectile is spawned and there is no forward bias. Audio always fires;
   * VFX off-screen is culled by {@link CombatScene.spawnAoeDetonationVfx}.
   */
  protected override onAoeRandomFired(
    def: WeaponDefinition,
    x: number,
    y: number,
  ): void {
    const aoe = def.aoe;
    if (aoe?.trigger !== 'onRandom') return;
    // Effective range = existing projectile-speed × lifetime (scaled by the
    // `bulletLifetime` leveling multiplier through `def.bulletLifetime`).
    const range = (aoe.projectileSpeed ?? 0) * def.bulletLifetime;
    const detonations = Math.max(1, def.offsets.length);
    for (let i = 0; i < detonations; i++) {
      const point = selectRandomPoint(x, y, range, this.sceneRng);
      this.applyAoeEffect(def, point.x, point.y);
      // Pass the ship as the launch origin so the burst draws the inbound
      // arcing shell trail from the launcher into the blast point (visual
      // identity AH-0MV822C250051OVN).
      this.spawnAoeDetonationVfx(def, point.x, point.y, { x, y });
    }
  }

  /**
   * True when (x, y) lies inside the scene's play bounds
   * `[0, width] × [0, height]`. Used to cull off-screen AOE VFX while still
   * playing the detonation cue (AH-0MUUF9GZV004WVT9 AC4).
   */
  private isPointInPlayBounds(x: number, y: number): boolean {
    return x >= 0 && x <= this.scale.width && y >= 0 && y <= this.scale.height;
  }

  /**
   * Player bullet hits the boss. Default: no boss. The game overrides
   * this to run its multi-hit phase damage.
   *
   * @returns whether the bullet was consumed.
   */
  protected onPlayerBulletHitsBoss(_bullet: PlayerBullet): boolean {
    return false;
  }

  /**
   * Resolves per-weapon impact VFX/SFX when a ricochet bullet bounces off
   * a wall (AH-0MV822AP1006W2F9 AC4). Reuses the same impact seam as
   * enemy hits so the game and every gym show identical bounce feedback.
   */
  protected override onPlayerBulletWallBounce(bullet: PlayerBullet): void {
    this.resolveWeaponImpactFx(bullet);
  }

  /**
   * Called when an enemy is destroyed through the generic path. Default
   * no-op; the gym forwards to `config.onEntityDestroyed`.
   */
  protected onEnemyDestroyed(_enemy: TEnemy): void {}

  /**
   * Publishes one confirmed player-damage point on an enemy. Default no-op.
   *
   * The shared `damageEnemyWithBullet` and `damageEnemyViaAoe` seams call this
   * once per damage point that actually landed on the enemy's hull (a force
   * field absorbing the hit reports nothing), so the game and every
   * bot-bearing gym receive the same aim-hit signal from the one shared
   * collision path — never a per-scene counter (AH-0MWR054VE006YSLN, parent
   * AC6). `PlayScene` and `GymBotTuning` override it to forward the struck
   * enemy to their bot governor via `notifyAimHit`; with no bot present the
   * no-op leaves every existing behaviour byte-for-byte unchanged.
   */
  protected onPlayerBulletHitEnemy(_enemy: TEnemy): void {}

  /**
   * Forwards one applied hull-damage point to
   * {@link CombatScene.onPlayerBulletHitEnemy}, skipping a hit a force field
   * absorbed: the field is a durability layer in front of the hull, so no
   * damage reached the enemy and the aim-hit seam must not report it. The
   * entity sets `lastHitAbsorbed` on its own `takeDamage()` seam, so this
   * reads the production result rather than re-deriving the field rule.
   */
  private reportPlayerDamageApplied(enemy: TEnemy): void {
    if (
      (enemy as unknown as { lastHitAbsorbed?: boolean }).lastHitAbsorbed ===
      true
    ) {
      return;
    }
    this.onPlayerBulletHitEnemy(enemy);
  }

  /**
   * Player-body ram destroys an enemy. Default (generic gym): destroy
   * the entity with its own destruction audio and `onEnemyDestroyed`
   * (the generic destruction sound is played by `_hitPlayer`).
   */
  protected onPlayerRamsEnemy(enemy: TEnemy): void {
    enemy.destroySelf();
    this.finaliseEnemyKill(enemy);
  }

  /**
   * Player-body ram against the boss. Default: no boss. The game
   * overrides this to detect the boss overlap (the boss cannot be
   * killed by ramming).
   *
   * @returns whether the player rammed the boss.
   */
  protected onPlayerRamsBoss(): boolean {
    return false;
  }

  /**
   * Dedicated player-bullet vs enemy-bullet impact feedback (parent AC5).
   * The shared collision path is the single place that resolves the
   * interception for both scenes; the default implementation plays the
   * dedicated cue and spawns the small impact flash at the enemy bullet's
   * position. Scenes may override, but should delegate to
   * {@link resolveBulletVsBulletImpact} to stay on the shared path.
   */
  protected onBulletVsBulletImpact(
    enemyBullet: TBullet,
    _playerBullet: PlayerBullet,
  ): void {
    resolveBulletVsBulletImpact(
      this,
      enemyBullet.graphics.x,
      enemyBullet.graphics.y,
      {
        registry: this.bulletImpactEffects,
        // Identity-carrying shots (the Scout's pellet) tint the interception
        // flash with their own colour, so the hit reads distinct per enemy
        // while the existing per-enemy destruction cue still plays
        // (AH-0MV822CQL005R4MM). Legacy bullets keep the warm-white flash.
        color: enemyBullet.color,
      },
    );
  }

  /** Enemy-bullet hit radius for bullet and player collisions (px). */
  protected getEnemyBulletRadius(): number {
    return 5;
  }

  /**
   * Scene-specific collision stage run between the bullet-vs-bullet and
   * enemy-bullet-vs-player stages (game: mineral collection/absorption).
   * Default no-op.
   */
  protected onAfterBulletVsBullet(): void {}

  /**
   * Scene hook for the player-hit lifecycle. Default (generic gym):
   * records the hit, then runs the shared damage VFX + in-place respawn +
   * invulnerability. The game overrides this to route through its
   * shield/lives flow.
   */
  protected onPlayerHit(player: Player): void {
    this.playerHitCount += 1;
    this.applyPlayerHit(player);
  }

  // ── Teleport ─────────────────────────────────────────────────────

  /**
   * Spends the single ready Teleport warp and warps the player to the nearest
   * safe spot along the heading (granting Phase Shift on arrival via the
   * registry). The store starts the one level-derived recharge timer, so no
   * second warp can fire until it elapses. Public so tests can trigger it
   * deterministically.
   *
   * @returns true when a teleport was performed.
   */
  triggerTeleport(): boolean {
    const player = this.getPlayer();
    if (!player || !this.canTeleport()) return false;
    const registry = this.getEffectsRegistry();
    if (!registry.hasTeleport()) return false;

    const heading = player.getHeading();
    const enemies: TeleportBody[] = this.getEnemyEntities()
      .filter((entity) => entity.alive)
      .map((entity) => ({
        x: entity.x,
        y: entity.y,
        radius: entity.getHitRadius(),
      }));
    enemies.push(...this.getAdditionalTeleportBodies());
    const bullets: TeleportBody[] = this.getEnemyBullets().map((bullet) => ({
      x: bullet.graphics.x,
      y: bullet.graphics.y,
    }));

    const dest = findTeleportDestination(
      player.x,
      player.y,
      heading,
      enemies,
      bullets,
      this.scale.width,
      this.scale.height,
      {
        enemyHitRadius: this.getTeleportEnemyHitRadius(),
        bulletHitRadius: this.getTeleportBulletHitRadius(),
      },
    );

    // Spend the ready warp and grant Phase Shift at the landing spot.
    const phaseActivated = registry.consumeTeleport();
    // Direct activation also plays the dedicated cue (Q6).
    if (phaseActivated) playPhaseShiftSound();
    // Sequence the warp as a deliberate grow → transit → collapse instead of an
    // instant blink (parent AH-0MWW50H0B002U6XU, slice AH-0MWWDJ6HO006UUVE).
    // The ship is not moved here: `_startTeleportSequence` opens the tunnel and
    // the shared player tick writes the position when the transit begins.
    this._startTeleportSequence(dest);
    return true;
  }

  // ── Hit lifecycle ────────────────────────────────────────────────

  /**
   * Player hit: dispatches to the scene hooks. Shield-style absorption
   * is optional via {@link CombatCoreScene.tryAbsorbPlayerHit}; the hit
   * counter is owned by the scene's hit lifecycle (so an absorbed hit
   * need not count).
   */
  protected _hitPlayer(): void {
    const player = this.getPlayer();
    if (!player) return;
    if (this.tryAbsorbPlayerHit(player)) return;
    this.onPlayerHit(player);
  }

  /**
   * Shared damage VFX + in-place respawn + invulnerability: the composed
   * player-death juice (dedicated cue + shake + particles + flash + debris +
   * shockwave), scale-pulse tween, respawn, invuln window.
   *
   * The juice helper owns the particle burst, so this path must NOT also call
   * `_spawnPlayerExplosion()` (that would double-spawn).
   */
  protected applyPlayerHit(player: Player): void {
    spawnPlayerDeathJuice(this, player.x, player.y, 'respawn', {
      registry: this.playerDeathEffects,
    });
    this._applyPlayerDeathBlast(player.x, player.y);
    this.tweens.add({
      targets: player,
      scale: PLAYER_HIT_SCALE_PEAK,
      duration: PLAYER_HIT_SCALE_PULSE_DURATION / 2,
      yoyo: true,
      ease: 'Power2',
    });
    player.respawnInPlace();
    this._startInvulnerability();
  }

  /**
   * Shared death-blast clear around an unabsorbed life-loss point
   * (AH-0MYBO3S4K002Y7GG): destroys every enemy whose centre lies within
   * {@link PLAYER_DEATH_CLEAR_RADIUS} through the standard kill seam
   * (`damageEnemyViaAoe` → `finaliseEnemyKill`, so wave/score accounting runs
   * exactly once), clears every enemy bullet in the same radius through the
   * shared {@link CombatCoreScene._clearEnemyBulletsInRange} helper, and
   * damages a boss/mini-boss through {@link CombatScene.onAoeHitsBoss} instead
   * of instant-killing it. Player bullets are never touched.
   */
  protected _applyPlayerDeathBlast(x: number, y: number): void {
    const radius = PLAYER_DEATH_CLEAR_RADIUS;
    const targets = this.getEnemyEntities().filter(
      (enemy) =>
        enemy.alive !== false &&
        !this.isWaveTimeoutExempt(enemy) &&
        Math.hypot(enemy.x - x, enemy.y - y) <= radius,
    );
    for (const enemy of targets) {
      this.damageEnemyViaAoe(enemy, PLAYER_DEATH_CLEAR_DAMAGE);
    }
    this._clearEnemyBulletsInRange(x, y, radius);
    this.onAoeHitsBoss(x, y, radius);
  }

  /** Starts the brief post-hit invulnerability blink. */
  protected _startInvulnerability(): void {
    const player = this.getPlayer();
    if (!player) return;
    this.invulnerable = this.getInvulnerabilityDuration();
    this.blinkPhase = 0;
    player.setAlpha(1);
  }

  /** Counts down invulnerability and blinks the ship's alpha. */
  protected _updateInvulnerability(dt: number): void {
    const player = this.getPlayer();
    if (!player || this.invulnerable <= 0) return;
    this.invulnerable = Math.max(0, this.invulnerable - dt);
    this.blinkPhase += dt;
    const visible =
      Math.floor(this.blinkPhase / COMBAT_BLINK_INTERVAL) % 2 === 0;
    player.setAlpha(visible ? 1 : 0.3);
    if (this.invulnerable <= 0) player.setAlpha(1);
  }

  // ── Collisions ───────────────────────────────────────────────────

  /**
   * Resolves the shared player-bullets-vs-enemies pass (plus the boss via the
   * {@link CombatScene.onPlayerBulletHitsBoss} hook). Each live enemy is
   * scanned until the bullet is consumed; a damage-budget beam survives the
   * hit and continues scanning (see
   * {@link CombatScene.onPlayerBulletHitsEnemy}). The game and every gym run
   * this one implementation, and `GymWeapons` calls it directly so its inert
   * practice targets demonstrate the damage budget through the same code
   * (AH-0MV1BIUSJ0090W92, AH-0MV97RISJ002WR2S).
   */
  protected _resolvePlayerBulletsVsEnemies(): void {
    // The survivor buffer is recycled from the list this pass releases
    // (AH-0MVXV0F0Y004NENT): survivors keep their original order, exactly as
    // the filtered copy this replaces did, but the pass allocates nothing.
    const playerBullets = this.playerBullets;
    const keptBullets = this.collisionKeptPlayerBullets;
    let kept = 0;
    for (let index = 0; index < playerBullets.length; index += 1) {
      const pb = playerBullets[index];
      let spent = false;
      for (const enemy of this.getEnemyEntities()) {
        if (!enemy.alive) continue;
        if (
          this._overlaps(
            pb.x,
            pb.y,
            PLAYER_BULLET_RADIUS,
            enemy.x,
            enemy.y,
            enemy.getHitRadius(),
          )
        ) {
          spent = this.onPlayerBulletHitsEnemy(enemy, pb);
          if (spent) break;
        }
      }
      if (!spent) spent = this.onPlayerBulletHitsBoss(pb);
      if (!spent) keptBullets[kept++] = pb;
    }
    keptBullets.length = kept;
    this.playerBullets = keptBullets;
    this.collisionKeptPlayerBullets = playerBullets;
  }

  /**
   * Cell size (px) of the bullet-vs-bullet broad phase
   * (AH-0MVXV0EMF001WVQ1).
   *
   * A tuning point rather than a constant so the equivalence tests can
   * degenerate the grid to a **single cell** (a full scan) and compare the
   * broad-phased pass against the nested loop it replaced, for identical
   * inputs, through the same resolution code — the broad phase changes which
   * pairs are *tested*, never what happens to a pair that overlaps.
   */
  protected collisionBroadPhaseCellSize(): number {
    return COLLISION_BROAD_PHASE_CELL_SIZE;
  }

  /**
   * Candidate-pair counts from the most recent bullet-vs-bullet pass.
   *
   * Read-only diagnostics used by the broad-phase tests (AC3: assert the
   * candidate count collapses versus the all-pairs count at high bullet
   * density). Never consulted by gameplay, so it cannot affect determinism.
   */
  getCollisionBroadPhaseStats(): Readonly<CollisionBroadPhaseStats> {
    return { ...this.collisionStats };
  }

  /**
   * Rebuilds the broad-phase index for one bullet-vs-bullet pass.
   *
   * Repopulated per pass (not carried across frames) because bullets move: a
   * stale index would silently drop hits. The grid, the candidate scratch and
   * the consumed-marker buffer are all reused, so a pass with nothing to
   * resolve allocates nothing — insertion and querying are plain array pushes
   * over the live bullet count.
   */
  private rebuildPlayerBulletIndex(
    bullets: readonly PlayerBullet[],
  ): SpatialHash {
    const cellSize = this.collisionBroadPhaseCellSize();
    let grid = this.collisionBroadPhase;
    if (grid === null || grid.cellSize !== cellSize) {
      // First pass, or a scene that retuned the cell size: a fresh grid.
      grid = new SpatialHash(cellSize);
      this.collisionBroadPhase = grid;
    } else {
      grid.clear();
    }
    for (let index = 0; index < bullets.length; index += 1) {
      grid.insert(index, bullets[index].x, bullets[index].y);
    }
    return grid;
  }

  /**
   * Marks which player bullets a pass has consumed.
   *
   * A reused {@link Uint8Array} rather than a fresh one per frame so the hot
   * path stays allocation-free; it grows on demand and is zeroed up to the
   * live bullet count (never beyond, so a shorter pass never sees stale marks).
   */
  private acquireConsumedMarkers(count: number): Uint8Array {
    const markers = this.collisionConsumed;
    if (markers.length < count) {
      this.collisionConsumed = new Uint8Array(count);
      return this.collisionConsumed;
    }
    markers.fill(0, 0, count);
    return markers;
  }

  /**
   * Resolves the shared collision passes:
   *
   * 1. player bullets vs enemies (and the boss, via hook)
   * 2. player bullets vs enemy bullets (AC5 impact feedback)
   * 2b. scene-specific stage (`onAfterBulletVsBullet`, e.g. minerals)
   * 3. enemy bullets vs player
   * 4. player body vs enemy body (and the boss, via hook)
   *
   * ## Broad phase (AH-0MVXV0EMF001WVQ1)
   *
   * Pass 2 is the only genuinely quadratic pair in this method: every enemy
   * bullet used to be tested against every live player bullet, which is
   * `m`-fold redundant because a bullet only ever meets the few bullets near
   * it. It now runs against a {@link SpatialHash} of the player bullets, so a
   * query touches one or two cells instead of the whole bullet list. The hash
   * only *removes impossible pairs*: candidates are returned in ascending
   * bullet order and re-tested with the same `_overlaps` predicate, so the
   * first-hit selection, the destruction order and every hook call are
   * identical to the nested loop it replaces (pinned by
   * `CombatScene.broadPhase.test.ts`).
   *
   * The other passes are deliberately left as scans:
   *
   * - pass 1 (player bullets vs enemies) re-reads `getEnemyEntities()` for
   *   **every bullet**, and that live snapshot is part of its contract — a kill
   *   can spawn entities synchronously (an asteroid splits into children), and
   *   a later bullet in the same pass may legitimately hit one. A per-pass
   *   index would change that same-frame visibility, so it is not a candidate
   *   for a broad phase without changing behaviour.
   * - pass 3 (enemy bullets vs player) and pass 4 (player body vs enemies) are
   *   already linear: there is exactly one player bullet list owner and one
   *   player body, so a single scan is the lower bound and an index would cost
   *   more to build than it saves.
   */
  protected _handleCollisions(): void {
    const playerHull = SHIP_SIZE / 2;

    // 1. Player bullets vs enemies (and the boss) — shared pass.
    this._resolvePlayerBulletsVsEnemies();

    // 2. Player bullets vs enemy bullets — both destroyed (shared AC5 path).
    const baseBulletRadius = this.getEnemyBulletRadius();
    // Recycled survivor buffer + the scene's owned bullet list: survivors keep
    // their original order, and the array this pass releases becomes next
    // frame's buffer (AH-0MVXV0F0Y004NENT). The loop bound is captured up
    // front so a hook that *appends* a bullet mid-pass is not picked up here —
    // the same snapshot the previous `for (const eb of getEnemyBullets())`
    // over a copy saw.
    const keptEnemy = this.collisionKeptEnemy;
    let keptEnemyCount = 0;
    const enemyBullets = this.getEnemyBulletStorage();
    const enemyBulletCount = enemyBullets.length;
    const playerBullets = this.playerBullets;
    const playerBulletCount = playerBullets.length;

    // Broad phase: index the bullets once, then query per enemy bullet. An
    // empty player-bullet list (the `GymPerformance` stress gym disables
    // auto-fire) skips the index entirely, so the pass stays free there.
    const broadPhase =
      playerBullets.length > 0
        ? this.rebuildPlayerBulletIndex(playerBullets)
        : null;
    const candidates = this.collisionCandidates;
    // Consumed bullets are marked rather than spliced out so the index stays
    // valid for the whole pass; the survivors are filtered back in the original
    // order once the pass ends, exactly where `splice(i, 1)` used to leave them.
    const consumedBullets = this.acquireConsumedMarkers(playerBullets.length);
    let anyConsumed = false;
    let candidateTests = 0;

    for (let enemyIndex = 0; enemyIndex < enemyBulletCount; enemyIndex += 1) {
      const eb = enemyBullets[enemyIndex];
      // A telegraphed beam hazard (AH-0MXCCKJD8007AVNT) is a stationary
      // hazard segment, not a shootable projectile: player fire passes
      // through it and it survives to its bounded expiry.
      if (eb.beamHazard !== undefined) {
        keptEnemy[keptEnemyCount++] = eb;
        continue;
      }
      const bulletX = eb.graphics.x;
      const bulletY = eb.graphics.y;
      const bulletRadius = baseBulletRadius * eb.graphics.scale;
      let candidateCount: number;
      if (broadPhase) {
        candidateCount = broadPhase.query(
          bulletX,
          bulletY,
          PLAYER_BULLET_RADIUS + bulletRadius,
          candidates,
        );
      } else {
        candidates.length = 0;
        candidateCount = 0;
      }
      candidateTests += candidateCount;

      let consumed = false;
      for (let candidate = 0; candidate < candidateCount; candidate += 1) {
        const bulletIndex = candidates[candidate];
        if (consumedBullets[bulletIndex] === 1) continue;
        const pb = playerBullets[bulletIndex];
        if (
          this._overlaps(
            pb.x,
            pb.y,
            PLAYER_BULLET_RADIUS,
            bulletX,
            bulletY,
            bulletRadius,
          )
        ) {
          // Impact feedback fires from the shared path before the bullets
          // are destroyed (so the impact point is still readable).
          this.onBulletVsBulletImpact(eb, pb);
          // A splitting projectile bursts into warheads at the interception
          // point (AH-0MV1BIVIJ007KYXU).
          if (pb.splitWeapon) this.splitProjectile(pb);
          pb.destroy();
          consumedBullets[bulletIndex] = 1;
          anyConsumed = true;
          eb.graphics.destroy();
          consumed = true;
          break;
        }
      }
      if (!consumed) keptEnemy[keptEnemyCount++] = eb;
    }
    keptEnemy.length = keptEnemyCount;

    if (anyConsumed) {
      // Stable in-place compaction of the survivors into the live array —
      // identical to the `.filter` it replaces (order preserved, consumed
      // bullets dropped), without a per-pass array (AH-0MVXV0F0Y004NENT).
      let kept = 0;
      for (let index = 0; index < playerBullets.length; index += 1) {
        if (consumedBullets[index] === 0) playerBullets[kept++] =
          playerBullets[index];
      }
      playerBullets.length = kept;
    }
    // Updated in place: the probe reads it every frame, so a fresh object per
    // pass was another avoidable allocation. The pair counts describe the
    // pass's input state, so they use the counts captured before compaction.
    this.collisionStats.candidateTests = candidateTests;
    this.collisionStats.naivePairTests = enemyBulletCount * playerBulletCount;
    this.setEnemyBullets(keptEnemy);
    // Double-buffer: the list just released is next pass's survivor buffer.
    this.collisionKeptEnemy = enemyBullets as TBullet[];

    // 2c. Enemy ordnance and enemy bodies vs collector drones (Mystery UFO
    //     reward, AH-0MV9G113S009B37I). Only enemies can destroy a drone —
    //     the player's own fire passes through — and the spill lands as
    //     collectable minerals at the crash site. Runs before the mineral
    //     pass so a same-frame drop joins the field this frame.
    this._resolveDronesVsEnemies();

    this.onAfterBulletVsBullet();

    const player = this.getPlayer();
    if (!player || this.isPlayerPhased()) return;

    // 3. Enemy bullets vs player — the Force Field reflect branch runs first:
    //    while the bubble is active and a bullet meets it, the bullet is
    //    consumed and re-spawned as a player-owned bullet travelling back
    //    along its incoming direction (Gradius homage, AH-0MV1BIX1W006XF95).
    //    Armed reads the shared consumable pool (`isForceFieldActive`:
    //    permanently-owned, or holding a charge — parent AH-0MVTQMREN009DSFW
    //    AC3 / AH-0MVUVSW4J0009QUW), never a live timed window;
    //    `tryConsumeForceFieldReflect` then spends one charge, so an unowned
    //    pickup field pops on the last reflection. A bullet the field cannot
    //    reflect (inactive or budget spent) falls through to the normal
    //    player-hit check below.
    const keptEnemy2 = this.collisionKeptEnemy2;
    let keptEnemy2Count = 0;
    const effects = this.getEffectsRegistry();
    // Same recycled-buffer contract as pass 2 (AH-0MVXV0F0Y004NENT).
    const playerPhaseBullets = this.getEnemyBulletStorage();
    const playerPhaseBulletCount = playerPhaseBullets.length;
    for (
      let enemyIndex = 0;
      enemyIndex < playerPhaseBulletCount;
      enemyIndex += 1
    ) {
      const eb = playerPhaseBullets[enemyIndex];
      const bulletX = eb.graphics.x;
      const bulletY = eb.graphics.y;
      const bulletRadius = baseBulletRadius * eb.graphics.scale;
      // Minefield proximity hazard (AH-0MXCCKHYY004C4PR): a mine is harmless
      // until the shared `mine` behaviour latches it armed, and only
      // detonates once that behaviour has latched an armed proximity trigger.
      // Force Field defuses one charge; otherwise the blast lands through the
      // shared player-hit path (invulnerability respected). This branch lives
      // in the shared combat pass, so the game and every gym run the same
      // mine resolution with no scene-local mine logic.
      // Telegraphed enemy laser beam (AH-0MXCCKJD8007AVNT): the shared
      // `enemyBeamHazard` handle owns the charge/live/expiry clock, the
      // non-wrapping segment test and the damage-once latch. The hit lands
      // through the shared player-hit path (invulnerability respected); the
      // beam is not a reflectable projectile, so Force Field does not reflect
      // it and the hazard stays until its bounded duration expires. This
      // branch lives in the shared combat pass, so PlayScene and every gym
      // resolve the beam with no scene-local code.
      const beamHazard = eb.beamHazard;
      if (beamHazard !== undefined) {
        if (
          this.invulnerable <= 0 &&
          beamHazard.tryConsumeHit(player.x, player.y, playerHull)
        ) {
          this._hitPlayer();
        }
        keptEnemy2[keptEnemy2Count++] = eb;
        continue;
      }
      const behaviour = eb.behaviour;
      if (behaviour !== undefined && behaviour.kind === 'mine') {
        if (!behaviour.armed || !behaviour.triggered) {
          keptEnemy2[keptEnemy2Count++] = eb;
          continue;
        }
        if (
          effects.isForceFieldActive() &&
          this._overlaps(
            bulletX,
            bulletY,
            bulletRadius,
            player.x,
            player.y,
            effects.forceFieldRadius(),
          ) &&
          effects.tryConsumeForceFieldReflect()
        ) {
          spawnBulletImpact(this, bulletX, bulletY, {
            registry: this.bulletImpactEffects,
            color: FORCE_FIELD_COLOR,
          });
          playForceFieldReflectSound();
          eb.graphics.destroy();
          continue;
        }
        this._detonateMine(eb);
        eb.graphics.destroy();
        continue;
      }
      if (
        effects.isForceFieldActive() &&
        this._overlaps(
          bulletX,
          bulletY,
          bulletRadius,
          player.x,
          player.y,
          effects.forceFieldRadius(),
        ) &&
        effects.tryConsumeForceFieldReflect()
      ) {
        this._reflectEnemyBullet(eb);
        // Every intercepted bullet confirms itself at the bounce point: one
        // shared flash tinted with the Force Field colour (registered for
        // tests and teardown) plus the dedicated reflect cue. Both live in
        // this shared branch, so the game and every gym read a reflection
        // identically (AH-0MVRDMMYO002SC5V, parent AH-0MVBKT2WO001AR14).
        spawnBulletImpact(this, bulletX, bulletY, {
          registry: this.bulletImpactEffects,
          color: FORCE_FIELD_COLOR,
        });
        playForceFieldReflectSound();
        eb.graphics.destroy();
        continue;
      }
      if (
        this.invulnerable <= 0 &&
        this._overlaps(
          bulletX,
          bulletY,
          bulletRadius,
          player.x,
          player.y,
          playerHull,
        )
      ) {
        this._hitPlayer();
        // Identity-carrying shot lands on the ship: pop its distinct impact
        // flash + the existing per-enemy cue through the shared impact seam,
        // so a Scout hit reads (and sounds) distinct from a glancing shot
        // (AH-0MV822CQL005R4MM). Legacy bullets keep the plain hit behaviour.
        this._spawnEnemyBulletHitImpact(eb);
        eb.graphics.destroy();
      } else {
        keptEnemy2[keptEnemy2Count++] = eb;
      }
    }
    keptEnemy2.length = keptEnemy2Count;
    this.setEnemyBullets(keptEnemy2);
    // Double-buffer: the list just released is next pass's survivor buffer.
    this.collisionKeptEnemy2 = playerPhaseBullets as TBullet[];

    // 4. Player body vs enemy body — both are hit.
    if (this.invulnerable <= 0) {
      for (const enemy of this.getEnemyEntities()) {
        if (!enemy.alive) continue;
        // Spawning enemies are still growing — no body collision.
        if ((enemy as unknown as { isSpawning?: boolean }).isSpawning) continue;
        if (
          this._overlaps(
            player.x,
            player.y,
            playerHull,
            enemy.x,
            enemy.y,
            enemy.getHitRadius(),
          )
        ) {
          // Ram resolution order matters: both the Thorn Field and a shielded
          // enemy's force field absorb the ram, and only the branches that
          // really destroy the enemy may run `onPlayerRamsEnemy` (the shared
          // hook destroys the entity and runs the kill accounting in the game
          // and the generic gym).
          //
          // Thorn Field (AH-0MVH80ZJ7009W18Z) keeps precedence: an active
          // field absorbs the ram — the enemy still dies, but the player takes
          // no hit and the distinct absorb burst/cue fires
          // (AH-0MVJ8YKR70096C6T). A shielded enemy's shield never "steals" the
          // ram the Thorn Field already claimed (pinned by contract test
          // AH-0MVM8GTG7002IRTL).
          if (this.getEffectsRegistry().tryConsumeThornsRam()) {
            this.onPlayerRamsEnemy(enemy);
            this._onThornsAbsorb(player.x, player.y);
          } else if (this._tryEnemyFieldAbsorbRam(enemy)) {
            // Enemy force field (epic AH-0MVJ8W4GE007OMNT AC2, Q6 = B): the
            // field absorbs the ram — one field hit consumed, both sides
            // survive, no player hit and no kill accounting (the enemy was
            // not destroyed, so `onPlayerRamsEnemy` must not run).
          } else {
            this.onPlayerRamsEnemy(enemy);
            this._hitPlayer();
          }
          break;
        }
      }
      if (this.onPlayerRamsBoss()) {
        if (this.getEffectsRegistry().tryConsumeThornsRam()) {
          this._onThornsAbsorb(player.x, player.y);
        } else {
          this._hitPlayer();
        }
      }
    }

    // 5. Near-miss (graze) pass (AH-0MX5BJWVE008B7W1) — runs last so a
    //    hostile that hit the player (and was consumed above) never counts as
    //    a near miss, and only surviving hostiles are banded. The signal is
    //    player-invisible: it feeds only the promo recording path.
    this._resolveGrazePass(player, playerHull);
  }

  /**
   * The shared near-miss pass (AH-0MX5BJWVE008B7W1; retained from
   * AH-0MWL7ORK8007LXJI AC1/AC2).
   *
   * Every live hostile — enemy bullets and enemy bodies alike, asteroids and
   * lane traffic included, because they can kill on contact — is observed
   * against the graze band: outside the contact distance the collision passes
   * above use, inside `contactRadius + GRAZE_BAND`. The rule itself (band,
   * credit, hysteresis) lives in the pure `src/core/graze.ts`; this method only
   * feeds it, so the game and every gym resolve identical values (gym↔game
   * parity, AH-0MUGZDTFX004RBD1). Nothing is drawn, sounded or scored.
   *
   * Judged on the shared collision centre and radii, never sprite bounds.
   */
  protected _resolveGrazePass(player: Player, playerHull: number): void {
    const tracker = this.grazeTracker;
    tracker.beginPass();

    const baseBulletRadius = this.getEnemyBulletRadius();
    for (const bullet of this.getEnemyBullets()) {
      const x = bullet.graphics.x;
      const y = bullet.graphics.y;
      const radius = baseBulletRadius * bullet.graphics.scale;
      const distance = Math.hypot(player.x - x, player.y - y);
      const contactRadius = playerHull + radius;
      tracker.observe(this._grazeIdOf(bullet), distance, contactRadius);
    }

    for (const enemy of this.getEnemyEntities()) {
      if (!enemy.alive) continue;
      // A spawning enemy is still growing and cannot be collided with yet, so
      // it cannot be grazed yet either — the same rule as every collision.
      if ((enemy as unknown as { isSpawning?: boolean }).isSpawning) continue;
      const radius = enemy.getHitRadius();
      const distance = Math.hypot(player.x - enemy.x, player.y - enemy.y);
      const contactRadius = playerHull + radius;
      tracker.observe(this._grazeIdOf(enemy), distance, contactRadius);
    }

    // Drop the credit of any hostile that is gone (destroyed, expired or
    // removed) so a later object can never inherit it.
    tracker.endPass();
  }

  /**
   * The stable per-hostile id the near-miss credit is keyed by: assigned once,
   * never reused while the hostile lives.
   */
  private _grazeIdOf(target: object): number {
    const existing = this.grazeIds.get(target);
    if (existing !== undefined) return existing;
    const id = this.nextGrazeId;
    this.nextGrazeId += 1;
    this.grazeIds.set(target, id);
    return id;
  }

  /**
   * Near misses credited this run. The deterministic recording signal — fed to
   * the promo action-intensity series and never shown to the player.
   */
  getGrazeCount(): number {
    return this.grazeTracker.grazeCount;
  }

  /**
   * Shared Thorn Field absorb feedback: plays the distinct lime spike-shatter
   * burst and cue at the collision (AH-0MVJ8YKR70096C6T). Defined once here
   * because the ram branch above is shared, so an absorbed ram never reads
   * like a normal player hit — and no scene can hand-roll a divergent burst
   * (gym↔game parity, AH-0MUGZDTFX004RBD1).
   */
  protected _onThornsAbsorb(x: number, y: number): void {
    resolveThornsAbsorb(this, x, y, { registry: this.thornsAbsorbEffects });
  }

  /**
   * Enemy force-field ram absorption (epic AH-0MVJ8W4GE007OMNT AC2, operator
   * Q6 = B; AH-0MVM8GUZG008AWSU). Defined once in the shared core, mirroring
   * the Thorn Field `tryConsumeThornsRam` precedent, so the game and every
   * gym inherit one implementation and cannot diverge.
   *
   * While the rammed enemy still carries a field, the field absorbs the ram
   * through the entity's own `takeDamage()` seam — the field decrements and
   * the hull is untouched, so both sides survive and the player is not hit.
   * A shared re-arm ({@link ENEMY_FIELD_RAM_REARM_MS}) makes that exactly
   * **one field hit per contact**: a fresh overlap inside the window consumes
   * nothing (and does not hurt the player either). Once the field is down the
   * enemy's normal, pre-existing contact rule applies unchanged — this method
   * returns `false` and the caller runs `_hitPlayer()` (both destroyed,
   * AH-0MTV7JOLU006W8PT).
   *
   * @returns whether the ram was absorbed by the enemy's force field.
   */
  protected _tryEnemyFieldAbsorbRam(enemy: TEnemy): boolean {
    const field = enemy as unknown as {
      hasForceField?: boolean;
      takeDamage?: () => unknown;
    };
    // No field left (never shielded, or already broken): today's rule wins.
    if (field.hasForceField !== true || typeof field.takeDamage !== 'function') {
      return false;
    }
    // Inside the re-arm window the contact is already paid for: absorb it
    // silently rather than draining the field (or the player) frame by frame.
    if (this.time.now < this.enemyFieldRamReArmUntil) return true;
    // One field hit per contact, through the entity's single damage seam.
    field.takeDamage();
    this.enemyFieldRamReArmUntil = this.time.now + ENEMY_FIELD_RAM_REARM_MS;
    return true;
  }

  /**
   * Live Thorn Field absorb bursts (copy) — surfaced so tests can observe the
   * feedback without pixel assertions (mirrors the other effect registries).
   */
  getThornsAbsorbEffects(): Phaser.GameObjects.Graphics[] {
    return [...this.thornsAbsorbEffects];
  }

  /**
   * Resolves the shared collector-drone destruction pass: enemy bullets and
   * enemy bodies destroy a drone, scattering its held minerals plus the
   * `2 × level` destruction bonus at the crash site. Player bullets are not
   * considered here, so the player's own fire passes straight through.
   *
   * Defined once here so the game and every combat gym run the identical
   * rule (gym↔game parity, AH-0MV9G113S009B37I).
   */
  protected _resolveDronesVsEnemies(): void {
    if (this.drones.length === 0) return;
    const level = this.getDroneLevel();
    const field = this.getDroneMineralField();
    const baseBulletRadius = this.getEnemyBulletRadius();

    // Enemy bullets: an intercepted shot is consumed and the drone spills.
    const keptEnemy: TBullet[] = [];
    for (const eb of this.getEnemyBullets()) {
      const bulletRadius = baseBulletRadius * eb.graphics.scale;
      let consumed = false;
      for (const drone of this.drones) {
        if (!drone.alive) continue;
        if (
          this._overlaps(
            eb.graphics.x,
            eb.graphics.y,
            bulletRadius,
            drone.x,
            drone.y,
            drone.getHitRadius(),
          )
        ) {
          field.push(...hitDrone(this, drone, 'enemy-bullet', level));
          eb.graphics.destroy();
          consumed = true;
          break;
        }
      }
      if (!consumed) keptEnemy.push(eb);
    }
    this.setEnemyBullets(keptEnemy);

    // Enemy bodies: contact destroys the drone (spawning enemies are still
    // growing, so they cannot touch it yet — same rule as every collision).
    for (const drone of this.drones) {
      if (!drone.alive) continue;
      for (const enemy of this.getEnemyEntities()) {
        if (!enemy.alive) continue;
        if ((enemy as unknown as { isSpawning?: boolean }).isSpawning) continue;
        if (
          this._overlaps(
            drone.x,
            drone.y,
            drone.getHitRadius(),
            enemy.x,
            enemy.y,
            enemy.getHitRadius(),
          )
        ) {
          field.push(...hitDrone(this, drone, 'enemy-body', level));
          break;
        }
      }
    }
  }

  /**
   * Resolves the per-identity impact feedback for an enemy shot reaching the
   * player (AH-0MV822CQL005R4MM): a small flash in the shot's own colour at
   * the impact point plus the existing per-enemy destruction cue — routed
   * through the same shared impact helpers (`spawnBulletImpact` +
   * `playBulletDestructionSound`) the interception path uses, so the game
   * and every gym read a Scout hit identically. A no-op for legacy bullets
   * without the identity `color` field (unchanged behaviour).
   */
  private _spawnEnemyBulletHitImpact(enemyBullet: TBullet): void {
    if (enemyBullet.color === undefined) return;
    playBulletDestructionSound();
    spawnBulletImpact(this, enemyBullet.graphics.x, enemyBullet.graphics.y, {
      registry: this.bulletImpactEffects,
      color: enemyBullet.color,
    });
  }

  /**
   * Detonates one armed, proximity-triggered mine through the shared
   * enemy-bullet-vs-player pass (AH-0MXCCKHYY004C4PR): an impact flash and
   * cue at the mine, then the player hit unless invulnerable. The caller owns
   * the mine's removal.
   */
  private _detonateMine(enemyBullet: TBullet): void {
    const x = enemyBullet.graphics.x;
    const y = enemyBullet.graphics.y;
    playBulletDestructionSound();
    spawnBulletImpact(this, x, y, {
      registry: this.bulletImpactEffects,
      color: enemyBullet.color ?? 0xff5544,
      radius: 14,
      duration: 0.18,
    });
    if (this.invulnerable <= 0) this._hitPlayer();
  }

  /**
   * Reflects one enemy bullet back along its incoming direction as a
   * player-owned bullet (Gradius Force Field homage, AH-0MV1BIX1W006XF95).
   *
   * The reflected shot is spawned through the shared
   * {@link CombatCoreScene.spawnPlayerBullet} path, so it is an ordinary
   * player bullet that damages enemies through the same collision pass as the
   * cannon — the game and every gym reflect identically. The bullet is placed
   * at the enemy bullet's position with its velocity reversed ("back toward
   * its source") and given the shared Force Field lifetime.
   *
   * The caller owns the lifecycle: it destroys the enemy bullet's graphics
   * and drops it from the enemy-bullet list after this returns.
   *
   * @param enemyBullet - The enemy bullet meeting the field.
   * @returns The new player-owned reflected bullet.
   */
  protected _reflectEnemyBullet(enemyBullet: TBullet): PlayerBullet {
    return this.spawnPlayerBullet(
      enemyBullet.graphics.x,
      enemyBullet.graphics.y,
      -enemyBullet.vx,
      -enemyBullet.vy,
      FORCE_FIELD_COLOR,
      FORCE_FIELD_REFLECT_LIFETIME,
    );
  }

  /** Circle-vs-circle overlap test. */
  protected _overlaps(
    ax: number,
    ay: number,
    ar: number,
    bx: number,
    by: number,
    br: number,
  ): boolean {
    return Math.hypot(ax - bx, ay - by) <= ar + br;
  }

  // ── Shared opt-in wave-timeout (AH-0MUNR5LM1004B223) ────────────

  /**
   * Whether this scene opts into the shared wave-timeout. Default off;
   * subclasses arm it from their own config/state. When a scene opts in,
   * the timeout keeps survivors and runs {@link onWaveTimeoutExpired}
   * (carry-over semantics — AH-0MUNS3ZQ1002DJ9S).
   */
  protected isWaveTimeoutEnabled(): boolean {
    return false;
  }

  /** Duration (seconds) the shared wave-timeout counts down from. */
  protected getWaveTimeoutDuration(): number {
    return this.isWaveTimeoutEnabled() ? WAVE_TIME_LIMIT_SECONDS : 0;
  }

  /**
   * Wave clock for the shared §6.3 music parameters (AH-0MY90LR3S002N3FK):
   * the shared wave-timeout timer/duration when a wave clock is running, so
   * every scene that arms the shared timeout publishes the same progress.
   */
  protected override getCombatMusicWaveElapsedSeconds(): number | null {
    if (!this.waveTimeoutActive || this.waveTimeoutDuration <= 0) return null;
    return this.waveTimeoutDuration - this.waveTimeoutTimer;
  }

  protected override getCombatMusicWaveDurationSeconds(): number | null {
    if (!this.waveTimeoutActive || this.waveTimeoutDuration <= 0) return null;
    return this.waveTimeoutDuration;
  }

  /** Live entities eligible for carry-over on timeout (survivors). */
  protected getWaveTimeoutSurvivors(): readonly TEnemy[] {
    return this.getEnemyEntities().filter((enemy) => enemy.alive);
  }

  /**
   * Entities excluded from carry-over wave accounting. Default: asteroids
   * persist independently and never gate wave completion
   * (AH-0MUJM746P000QAEO). Retained for the shared detonation helper's
   * signature; the helper is now a no-op (AH-0MUNS3ZQ1002DJ9S).
   */
  protected isWaveTimeoutExempt(entity: TEnemy): boolean {
    return entity instanceof Asteroid;
  }

  /** Whether the countdown is paused (e.g. mid wipe→respawn countdown). */
  protected isWaveTimeoutPaused(): boolean {
    return false;
  }

  /**
   * Starts (or disables) the shared wave-timeout for the current wave from
   * {@link getWaveTimeoutDuration}. A missing/zero/negative duration leaves
   * the timeout inactive (subclasses that opt out / the boss).
   */
  protected startWaveTimeout(): void {
    const duration = this.getWaveTimeoutDuration();
    if (!Number.isFinite(duration) || duration <= 0) {
      this.hideWaveTimeout();
      return;
    }
    this.waveTimeoutDuration = duration;
    this.waveTimeoutTimer = duration;
    this.waveTimeoutActive = true;
  }

  /** Stops the shared wave-timeout and hides its bar. */
  protected hideWaveTimeout(): void {
    this.waveTimeoutActive = false;
    this.waveTimeoutTimer = 0;
  }

  /**
   * Counts the shared wave-timeout down and fires the penalty on expiry.
   * Scenes call this once per frame from their own `tick`.
   */
  protected _advanceWaveTimeout(dt: number): void {
    if (!this.waveTimeoutActive) return;
    if (this.isWaveTimeoutPaused()) return;
    this.waveTimeoutTimer = Math.max(0, this.waveTimeoutTimer - dt);
    if (this.waveTimeoutTimer <= 0) this._onWaveTimeout();
  }

  /**
   * Shared wave-timeout expiry (carry-over semantics, AH-0MUNS3ZQ1002DJ9S):
   * survivors are **kept** — the shared {@link detonateWaveTimeoutSurvivors}
   * helper is a no-op — and the subclass lifecycle hook runs to refresh the
   * wave (the formation gyms start the wipe→respawn countdown, spawning a
   * fresh formation alongside the survivors).
   */
  protected _onWaveTimeout(): void {
    this.hideWaveTimeout();
    detonateWaveTimeoutSurvivors(
      this.getWaveTimeoutSurvivors(),
      (entity) => this.isWaveTimeoutExempt(entity),
    );
    this.onWaveTimeoutExpired();
  }

  /**
   * Subclass lifecycle hook run after the timeout. Default no-op; the
   * formation gyms start the wipe→respawn countdown here, preserving the
   * survivors and spawning a fresh formation alongside them.
   */
  protected onWaveTimeoutExpired(): void {}

  /**
   * Redraws the shared wave-timeout bar (hidden when inactive). Mirrors
   * `PlayScene._drawWaveTimer` and shares its geometry constants so the
   * bars cannot drift.
   */
  protected _drawWaveTimeoutBar(): void {
    const duration = this.getWaveTimeoutDuration();
    // Opt-out scenes never allocate the bar; an already-drawn bar is hidden so
    // a scene that becomes ineligible (e.g. level complete) cannot leave a
    // stale timer on screen.
    if (duration <= 0) {
      this.waveTimeoutBar?.setVisible(false);
      return;
    }
    if (!this.waveTimeoutBar) {
      this.waveTimeoutBar = this.add.graphics();
      this.waveTimeoutBar.setDepth(400);
    }
    const g = this.waveTimeoutBar;
    g.clear();
    if (!this.waveTimeoutActive) {
      g.setVisible(false);
      return;
    }
    g.setVisible(true);
    // Background track.
    g.fillStyle(0x111111, 0.85);
    g.fillRect(
      WAVE_TIMER_BAR_X,
      WAVE_TIMER_BAR_Y,
      WAVE_TIMER_BAR_WIDTH,
      WAVE_TIMER_BAR_HEIGHT,
    );
    // Depleting fill.
    const ratio = Math.max(
      0,
      Math.min(1, this.waveTimeoutTimer / Math.max(duration, Number.EPSILON)),
    );
    g.fillStyle(0x00ffff, 1);
    g.fillRect(
      WAVE_TIMER_BAR_X,
      WAVE_TIMER_BAR_Y,
      WAVE_TIMER_BAR_WIDTH * ratio,
      WAVE_TIMER_BAR_HEIGHT,
    );
  }

  /** Whether the wave-timeout is currently counting down (test seam). */
  isWaveTimeoutActive(): boolean {
    return this.waveTimeoutActive;
  }

  /** Seconds remaining on the wave-timeout (0 when inactive; test seam). */
  getWaveTimeoutRemaining(): number {
    return this.waveTimeoutActive ? Math.max(0, this.waveTimeoutTimer) : 0;
  }

  /**
   * Sets the remaining wave-timeout seconds and makes it active (test seam,
   * mirrors `PlayScene.setWaveTimerRemaining`). Ignored when the scene has no
   * timeout configured so a test cannot arm a disabled scene.
   */
  setWaveTimeoutRemaining(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    if (this.getWaveTimeoutDuration() <= 0) return;
    this.waveTimeoutTimer = Math.max(0, seconds);
    this.waveTimeoutActive = true;
  }

  /** The wave-timeout bar graphic (null before create/teardown; test seam). */
  getWaveTimeoutBar(): Phaser.GameObjects.Graphics | null {
    return this.waveTimeoutBar;
  }

  // ── Shared wipe → 3 s countdown → respawn lifecycle ──────────────

  /** Whether the scene has a live formation to wipe and respawn. */
  protected hasRespawnableFormation(): boolean {
    return this.getEnemyEntities().length > 0;
  }

  /** Whether the current formation has been fully wiped. */
  protected isFormationWiped(): boolean {
    const entities = this.getEnemyEntities();
    return entities.length > 0 && entities.every((entity) => !entity.alive);
  }

  /**
   * Rebuilds/refreshes the wave after the countdown elapses. Subclass hook;
   * the default is a no-op.
   */
  protected respawnWave(): void {}

  /** Starts the wipe→respawn countdown with the visible centred overlay. */
  protected _startRespawnCountdown(): void {
    this.respawnCountdownActive = true;
    this.respawnCountdown = RESPAWN_COUNTDOWN_SECONDS;
    if (!this.countdownText) {
      this.countdownText = this.add
        .text(
          GAME_WIDTH / 2,
          GAME_HEIGHT / 2,
          this._countdownLabel(),
          COUNTDOWN_STYLE,
        )
        .setOrigin(0.5)
        .setDepth(100);
    } else {
      this.countdownText.setVisible(true);
    }
    this.countdownText.setText(this._countdownLabel());
  }

  private _countdownLabel(): string {
    const n = Math.max(1, Math.ceil(this.respawnCountdown));
    return `Respawning in ${n}...`;
  }

  /** Cancels the countdown and hides the overlay. */
  protected _cancelRespawnCountdown(): void {
    this.respawnCountdownActive = false;
    this.respawnCountdown = 0;
    if (this.countdownText) {
      this.countdownText.setVisible(false);
    }
  }

  /**
   * Advances the wipe→respawn countdown, or starts it when the formation is
   * wiped. Scenes call this once per frame from their own `tick`.
   */
  protected _tickRespawnCountdown(dt: number): void {
    // No formation → nothing to wipe.
    if (!this.hasRespawnableFormation()) return;

    if (this.respawnCountdownActive) {
      this.respawnCountdown = Math.max(0, this.respawnCountdown - dt);
      if (this.countdownText) {
        this.countdownText.setText(
          this.respawnCountdown <= 0 ? 'Respawning...' : this._countdownLabel(),
        );
      }
      if (this.respawnCountdown <= 0) {
        // The countdown has elapsed: cancel/hide it, then refresh the wave.
        this._cancelRespawnCountdown();
        this.respawnWave();
      }
      return;
    }

    // Wipe signal: every entity is no longer alive (mid-explosion counts
    // as killed, per `alive === false` after `destroySelf()`).
    if (this.isFormationWiped()) {
      this._startRespawnCountdown();
    }
  }

  /** True while the wipe → respawn countdown is active. */
  isRespawnCountdownActive(): boolean {
    return this.respawnCountdownActive;
  }

  /** Seconds remaining on the wipe → respawn countdown (0 when idle). */
  getRespawnCountdownRemaining(): number {
    return this.respawnCountdownActive ? Math.max(0, this.respawnCountdown) : 0;
  }

  /** The centred countdown overlay (null before create/teardown). */
  getRespawnCountdownText(): Phaser.GameObjects.Text | null {
    return this.countdownText;
  }

  // ── Run lifecycle (restart / teardown parity, gap 10) ─────────────

  /**
   * Resets the shared core state plus the combat-only per-run state
   * (invulnerability blink, hit counter, teleport keys and bullet-impact
   * VFX) so a stop/restart starts clean (AH-0MUII3FYN0072QRT, gap 10).
   */
  protected override resetRunState(): void {
    super.resetRunState();
    this.bulletImpactEffects = [];
    this.aoeEffects = [];
    this.wormholeEffects = [];
    this.thornsAbsorbEffects = [];
    this.nextGrazeId = 1;
    this.matchupLedger = createMatchupLedger();
    this.matchupTargetIds = new WeakMap();
    this.nextMatchupTargetId = 1;
    this.invulnerable = 0;
    this.blinkPhase = 0;
    this.playerHitCount = 0;
    this.enemyFieldRamReArmUntil = 0;
    this.waveTimeoutTimer = 0;
    this.waveTimeoutActive = false;
    this.waveTimeoutDuration = 0;
    this.waveTimeoutBar = null;
    this.respawnCountdown = 0;
    this.respawnCountdownActive = false;
    this.countdownText = null;
  }

  /**
   * Destroys and clears the combat-only per-run objects on `SHUTDOWN`
   * after the shared core teardown has run (AC2).
   */
  protected override teardownRunState(): void {
    super.teardownRunState();
    for (const effect of this.bulletImpactEffects) effect.destroy();
    this.bulletImpactEffects = [];
    for (const effect of this.aoeEffects) effect.destroy();
    this.aoeEffects = [];
    for (const effect of this.wormholeEffects) effect.destroy();
    this.wormholeEffects = [];
    for (const effect of this.thornsAbsorbEffects) effect.destroy();
    this.thornsAbsorbEffects = [];
    this.invulnerable = 0;
    this.blinkPhase = 0;
    this.playerHitCount = 0;
    this.waveTimeoutBar?.destroy();
    this.waveTimeoutBar = null;
    this.waveTimeoutActive = false;
    this.waveTimeoutTimer = 0;
    this.countdownText?.destroy();
    this.countdownText = null;
    this.respawnCountdownActive = false;
    this.respawnCountdown = 0;
  }
}
