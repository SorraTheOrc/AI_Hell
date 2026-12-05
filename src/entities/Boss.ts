/**
 * Boss enemy entity — "The Central AI" (GDD §4.3).
 *
 * Renders as a large, imposing neon geometric structure at the centre of
 * the screen with a visible, pulsing central core. The Boss has a 4-phase
 * health bar; each phase has a distinct visual representation and attack
 * pattern:
 *
 *   Phase 1 — **Scan (Spread):** fires bullets in a wide spread pattern.
 *   Phase 2 — **Firestorm (Spiral):** bullets spiral outward from the Boss.
 *   Phase 3 — **Pulse:** a screen-wide pulse wave expands from the Boss,
 *              followed by aimed shots at the player's last known position.
 *   Phase 4 — **Desperation:** all previous patterns combined at higher
 *              speed; the core becomes more exposed / brighter (visual cue).
 *
 * Each attack phase begins with a clear telegraph (glow + audio cue) at
 * least 500 ms before the visual event fires.
 *
 * 4-phase health — each phase requires `BOSS_HIT_POINTS_PER_PHASE` (50)
 * player hits, so the Boss is destroyed only after 200 hits total. A hit
 * that does not deplete the current phase leaves the phase unchanged and
 * only reduces the health-bar fill; a depleting hit advances the phase
 * (or destroys the Boss after phase 4). `takeDamage()` returns
 * `{ destroyed, phaseAdvanced, phase, hpRemaining }` so callers gate
 * score and minion rewards on `phaseAdvanced`. The health-bar fill is
 * proportional to remaining total HP; the four phase-segment dividers
 * remain. The gym scene provides a damage button for testing phase
 * transitions.
 *
 * Audio cues: spawn, per-hit impact, phase transition, each phase's
 * unique attack cue, and destruction.
 */

import Phaser from 'phaser';

import { createBullet } from './bulletUtils';
import { resolveEnemyBulletVisual } from '../utils/bulletVisuals';
import type { EnemyBulletVisual } from '../utils/bulletVisuals';
import type { BulletShape } from '../utils/weapons';
import { spawnEnemyMuzzleFlash } from '../vfx/enemyMuzzleFlash';
import { FormationOffset } from '../utils/formations';
import { HIT_RADIUS_BUFFER_PX } from '../core/constants';
import {
  playBossDestructionSound,
  playBossFireSound,
  playBossHitSound,
  playBossPhaseCue,
  playBossPhaseTransitionSound,
  playBossSpawnSound,
  playMatchupImpactStateCue,
} from '../audio/effects';
import {
  resolvePatterns,
  spawnExplosionParticles,
  type ExplosionHandle,
} from '../vfx/explosionParticles';
import { spawnBulletImpact } from '../vfx/bulletImpact';


// ── Visual / behaviour tuning (per GDD §4.3) ────────────────────────

/** Neon red body colour — phases shift to brighter red. */
export const BOSS_COLOR = 0xff0000;
/** Brighter red for phase 4 (desperation core exposure). */
export const BOSS_DESPERATION_COLOR = 0xff4444;
/** Neon yellow for the central core glow. */
export const BOSS_CORE_COLOR = 0xffff00;
/** Darker red for the phase health bar fill. */
export const BOSS_HEALTH_BAR_COLOR = 0xcc0000;

/** Boss body radius in px (the main geometric structure). */
export const BOSS_RADIUS = 50;
/** Core radius in px. */
export const BOSS_CORE_RADIUS = 16;
/** Core glow radius in px. */
export const BOSS_CORE_GLOW_RADIUS = 30;
/**
 * Constant stroke width of the expanding pulse-wave ring (px).
 *
 * The ring is redrawn at native resolution every frame with this fixed width
 * (AH-0MW80W5ER005E884); it is never scaled, so the stroke cannot blur or
 * stair-step as the radius grows.
 */
export const BOSS_PULSE_WAVE_STROKE_WIDTH = 3;
/** Display-list name stamped on the live pulse-wave ring (test observability). */
export const PULSE_WAVE_NAME = 'boss-pulse-wave';
/** Hot yellow colour for per-hit boss impact VFX. */
export const BOSS_IMPACT_COLOR = 0xffee44;

// ── Hex matchup flinch presentation (AH-0MWL88YYO0053DWH) ──────────

/** The three matchup presentation states (mirrors `HexMatchupVerdict`). */
export type BossImpactFeedbackState = 'neutral' | 'effective' | 'resisted';

/**
 * The encounter-scoped `RESISTED` tag state (AH-0MWL88YYO0053DWH): `'none'`
 * before any resisted hit, `'tag'` on the **first** resisted hit (the one-shot
 * banner) and `'pip'` on every resisted hit after it.
 */
export type BossResistedTagState = 'none' | 'tag' | 'pip';

/** The published reaction to the most recent connected shot. */
export interface BossHitReaction {
  /** The matchup verdict the shot resolved to. */
  state: BossImpactFeedbackState;
  /** Whether the encounter visibly flinched (effective only). */
  reacted: boolean;
  /** The RESISTED tag state after this shot. */
  tag: BossResistedTagState;
}

/**
 * Maximum positional kick the effective-hit flinch applies (px, downward —
 * away from the player). Bounded so dense fire can never stutter or shake the
 * encounter off its anchor.
 */
export const BOSS_FLINCH_KICK_PX = 8;
/** Flinch decay time (ms); a fresh effective hit restarts it at the same bound. */
export const BOSS_FLINCH_DURATION_MS = 140;
/** Peak alpha of the white silhouette flash on an effective hit. */
export const BOSS_FLINCH_FLASH_ALPHA = 0.85;
/** How long the one-shot `RESISTED` tag stays visible (ms). */
export const BOSS_RESISTED_TAG_DURATION_MS = 1200;
/** Maximum number of `RESISTED` pips drawn on the health bar. */
export const BOSS_RESISTED_PIP_CAP = 6;

// ── Figure-of-eight movement tuning (GDD §4.3, AH-0MUZMTS8J0029FSS) ──

/**
 * Horizontal amplitude of the figure-of-eight about the boss anchor (px).
 * The boss traces a Gerono lemniscate centred on its spawn anchor:
 * `x = anchorX + BOSS_MOVE_AMPLITUDE_X * sin(theta)`.
 */
export const BOSS_MOVE_AMPLITUDE_X = 120;
/**
 * Vertical amplitude of the figure-of-eight about the boss anchor (px).
 * `y = anchorY + BOSS_MOVE_AMPLITUDE_Y * sin(2 * theta)`.
 */
export const BOSS_MOVE_AMPLITUDE_Y = 60;
/**
 * Duration of one full figure-of-eight cycle (ms). `theta` advances as
 * `2 * PI * elapsedMs / BOSS_MOVE_PERIOD_MS`, so the boss completes one
 * lemniscate every 8 s.
 */
export const BOSS_MOVE_PERIOD_MS = 8000;

/** Bullet colour for Boss attacks (bright white/cyan). */
export const BOSS_BULLET_COLOR = 0xffffff;
/** Bullet radius in px for Boss attacks. */
export const BOSS_BULLET_SIZE = 4;

/** Boss bullet base speed in px/s. */
export const BOSS_BULLET_SPEED = 80;
/**
 * Boss bullet lifetime in seconds. Bullets wrap across all four screen
 * edges while alive and expire once this elapses (AH-0MU960UTE001PTV0).
 * Matches the "Boss Swarm" enemy-config default (2.0 s, ≈320 px at 160 px/s).
 */
export const BOSS_BULLET_LIFETIME = 2.0;
/** Desperation speed multiplier (1.6×). */
const BOSS_DESPERATION_SPEED_MULT = 1.6;

/** Interval between attack volleys in ms (phase 1 baseline). */
export const BOSS_ATTACK_INTERVAL = 1200;
/** Desperation interval (faster). */
const BOSS_DESPERATION_ATTACK_INTERVAL = 700;

/** Telegraph duration in ms — minimum lead time before attack fires (GDD §7.3). */
export const BOSS_TELEGRAPH_MS = 600;

// The four Boss-specific cues are delivered by the shared ToneForge playback
// layer (AH-0MUTYV92Y000WJ8Z). They are re-exported here to preserve the
// historical Boss.ts surface for callers and tests.
export {
  playBossDestructionSound,
  playBossPhaseCue,
  playBossPhaseTransitionSound,
  playBossSpawnSound,
};

// ── Phase definitions ───────────────────────────────────────────────

/** The four attack phases of the Central AI Boss. */
export enum BossPhase {
  /** Phase 1: Scan — spread pattern. */
  Spread = 1,
  /** Phase 2: Firestorm — spiral pattern. */
  Spiral = 2,
  /** Phase 3: Pulse — wave + aimed shots. */
  Pulse = 3,
  /** Phase 4: Desperation — all patterns combined, faster. */
  Desperation = 4,
}

/** Total number of health phases. */
export const BOSS_PHASE_COUNT = 4;
/** Number of hits required to deplete one boss phase. */
export const BOSS_HIT_POINTS_PER_PHASE = 50;

/**
 * Resolves the boss's starting HP: the full pool by default, else the
 * requested value clamped to at least one hit and at most the full pool.
 */
function resolveInitialHp(
  initialHp: number | undefined,
  totalHp: number,
): number {
  if (initialHp === undefined || !Number.isFinite(initialHp)) return totalHp;
  return Math.min(totalHp, Math.max(1, Math.floor(initialHp)));
}

/** Resolves the starting phase, clamped to the boss's configured phase count. */
function resolveInitialPhase(
  initialPhase: number | undefined,
  phaseCount: number,
): number {
  if (initialPhase === undefined || !Number.isFinite(initialPhase)) return 1;
  return Math.min(phaseCount, Math.max(1, Math.floor(initialPhase)));
}

/** Resolves a config-supplied phase count, clamped to at least one phase. */
function resolvePhaseCount(phaseCount: number | undefined): number {
  if (phaseCount === undefined || !Number.isFinite(phaseCount)) {
    return BOSS_PHASE_COUNT;
  }
  return Math.max(1, Math.floor(phaseCount));
}

/** Resolves a config-supplied hits-per-phase value, clamped to at least one. */
function resolveHitPointsPerPhase(hits: number | undefined): number {
  if (hits === undefined || !Number.isFinite(hits)) {
    return BOSS_HIT_POINTS_PER_PHASE;
  }
  return Math.max(1, Math.floor(hits));
}

/**
 * Health-bar / phase colour ramp, shared by the bar fill, the spiral bullet
 * tint and the health-bar segment colour. The default four-phase Boss maps
 * exactly to green → yellow → orange → red; a config-driven boss interpolates
 * its phase position across the ramp.
 */
const PHASE_HEALTH_COLORS = [0x00ff00, 0xffcc00, 0xff8800, 0xff0000] as const;

/** Health bar width in px. */
export const BOSS_HEALTH_BAR_WIDTH = 300;
/** Health bar height in px. */
export const BOSS_HEALTH_BAR_HEIGHT = 14;
/** Health bar vertical padding from top of screen. */
export const BOSS_HEALTH_BAR_Y = 60;
/** Health bar horizontal centering offset. */
export const BOSS_HEALTH_BAR_X_OFFSET = 0; // centre-aligned

/** Number of health segments (visual divisions per phase). */
export const BOSS_HEALTH_SEGMENTS = 4;

// ── Entity configuration ────────────────────────────────────────────

export interface BossConfig {
  x: number;
  y: number;
  /** Offset within the formation (unused for Boss, but required by the interface). */
  formationOffset: FormationOffset;
  /**
   * Chance (fraction `0.0`–`1.0`) that the Boss fires when an attack cycle
   * is eligible. Defaults to `1.0` (current behaviour). A failed roll
   * consumes the cycle.
   */
  shotProbability?: number;
  /** Injectable random source for the per-cycle shot roll (defaults to `Math.random`). */
  rng?: () => number;
  /**
   * Optional starting health: how many further hits the boss can take.
   * Defaults to the full 4-phase pool (200). The dev boss scenario
   * (AH-0MUWZ5HCV0034H44) uses a small value so the run can be won quickly;
   * clamped to `[1, BOSS_PHASE_COUNT * BOSS_HIT_POINTS_PER_PHASE]`.
   */
  initialHp?: number;
  /**
   * Optional starting phase (1–4), so a low-HP dev boss can still be shown in
   * its final, desperation visuals. Defaults to 1; clamped to the phase range.
   */
  initialPhase?: number;
  /**
   * Optional number of attack/health phases (defaults to
   * {@link BOSS_PHASE_COUNT}). Config-driven mini-bosses use this to run any
   * number of phases through the same telegraph/damage machinery.
   */
  phaseCount?: number;
  /**
   * Optional hits required to deplete one phase (defaults to
   * {@link BOSS_HIT_POINTS_PER_PHASE}).
   */
  hitPointsPerPhase?: number;
  /** Optional body colour (defaults to {@link BOSS_COLOR}). */
  bodyColor?: number;
  /**
   * Optional final-phase body colour (defaults to
   * {@link BOSS_DESPERATION_COLOR}).
   */
  desperationColor?: number;
  /**
   * Optional demonstrated weapon (Rule 2 — "the boss wields it first").
   *
   * When set, the boss **opens** the encounter by firing this weapon's volley
   * (its fan offsets, bullet colour and shape) instead of its shipped phase-1
   * spread; every later phase keeps the shipped pattern. Absent (the classic
   * campaign boss and every existing call site) → byte-for-byte unchanged
   * behaviour.
   */
  demonstratedWeapon?: BossDemonstratedWeapon;
  /**
   * Optional pulse-wave behaviour for the current boss design
   * (AH-0MX35D7AI006ZMUA).
   *
   * The expanding pulse wave that accompanies the Pulse pattern can be
   * toggled per-boss and made lethal (ring-front collision)
   * via this opt-in config. Defaults to `{ spawn: true, harmful: false }`
   * — the current shipped behaviour (ring rendered, but no collision path).
   * A future boss that enables the lethal capability passes
   * `{ harmful: true }` (spawn stays true by default).
   * The current Central AI boss passes `{ spawn: false }` to suppress
   * the harmless ring from its Phase-3 attack.
   */
  pulseWave?: { spawn?: boolean; harmful?: boolean };
}

/**
 * A weapon volley a boss demonstrates by firing (see
 * {@link BossConfig.demonstratedWeapon}).
 *
 * The pure hex-boss profile resolves it from the shared weapon catalogue
 * (`src/core/hangarWar/hexBoss.ts`), so the game and every gym fire the same
 * demonstration.
 */
export interface BossDemonstratedWeapon {
  /** Bullet colour (the granted weapon's own). */
  readonly color: number;
  /** Per-bullet relative radian offsets around the boss's downward heading. */
  readonly offsets: readonly number[];
  /** Bullet speed in px/s. */
  readonly speed: number;
  /** Bullet shape primitive. */
  readonly shape: BulletShape;
  /** Elongation for elongated shapes. */
  readonly length?: number;
}

// ── Bullet types ────────────────────────────────────────────────────

export interface BossBullet {
  /**
   * The bullet's view: a sprite of its shape's cached texture. The pulse-wave
   * ring is the one exception — it is a native-resolution `Graphics` stroked
   * circle (AH-0MW80W5ER005E884), never a scaled sprite.
   */
  readonly graphics: Phaser.GameObjects.Image | Phaser.GameObjects.Graphics;
  readonly color: number;
  vx: number;
  vy: number;
  /** Bullet lifetime in seconds (AH-0MU960UTE001PTV0). */
  lifetime: number;
  /** Elapsed time since creation (seconds). */
  elapsed: number;
  /** Whether this is a pulse wave (traveling ring). */
  isPulseWave?: boolean;
  /** Current radius of a pulse wave (used for ring animation). */
  pulseRadius?: number;
}

// ── Telegraph state ─────────────────────────────────────────────────

/** State machine for the Boss's attack telegraphing. */
enum TelegraphState {
  Idle = 0,
  Telegraphing = 1,
  Attacking = 2,
}

// ── The Boss entity ─────────────────────────────────────────────────

/**
 * "The Central AI" — a large, glowing neon geometric structure with
 * a visible central core.
 *
 * The Boss cycles through 4 attack phases. Each phase has a distinct
 * visual style (core brightness, body colour shift) and attack pattern.
 *
 * Telegraphing: before each attack volley, the Boss glows intensely
 * and plays an audio cue ≥ 500 ms in advance.
 */
export class Boss extends Phaser.GameObjects.Container {
  private readonly bodyGraphics: Phaser.GameObjects.Graphics;
  private readonly coreGraphics: Phaser.GameObjects.Graphics;
  private readonly coreGlowGraphics: Phaser.GameObjects.Graphics;
  private readonly explosionGraphics: Phaser.GameObjects.Graphics;
  /** Live particle-explosion handles (SHUTDOWN-safe teardown in destroy()). */
  private readonly explosionHandles: ExplosionHandle[] = [];
  protected readonly healthBarGraphics: Phaser.GameObjects.Graphics;

  private readonly formationOffset: FormationOffset;

  /** Number of attack/health phases (config-driven; defaults to 4). */
  protected readonly phaseCount: number;
  /** Hits required to deplete one phase (defaults to 50). */
  protected readonly hitPointsPerPhase: number;
  /** Body colour (defaults to {@link BOSS_COLOR}). */
  protected readonly bodyColor: number;
  /** Final-phase body colour (defaults to {@link BOSS_DESPERATION_COLOR}). */
  protected readonly desperationColor: number;
  /**
   * The weapon volley this boss wields first, or `null` for the shipped
   * patterns only (see {@link BossConfig.demonstratedWeapon}).
   */
  private readonly _demonstratedWeapon: BossDemonstratedWeapon | null;

  private _alive = true;
  private _shootEnabled = true; // Boss always "shoots" (pattern-driven)
  private readonly _shotProbability: number;
  private readonly _rng: () => number;
  private _currentPhase = BossPhase.Spread;
  private _currentPhaseNumber = 1;
  private _totalHp = BOSS_PHASE_COUNT * BOSS_HIT_POINTS_PER_PHASE;  // 200 total hits
  private _currentHp!: number;
  private _telegraphState: TelegraphState = TelegraphState.Idle;
  private _telegraphStartTime = 0;
  private _lastAttackTime = 0;
  private _attackAngle = 0; // for spiral pattern rotation

  // Figure-of-eight movement state (AH-0MUZMTS8J0029FSS). `_moveElapsedMs`
  // accumulates frame deltas; the anchor is the lemniscate centre the boss is
  // spawned at (and re-anchored to by `applyFormationPosition`).
  private _anchorX: number;
  private _anchorY: number;
  private _moveElapsedMs = 0;

  // Pulse wave state (AH-0MW80W5ER005E884). Exactly one live wave per boss:
  // a single `Graphics` stroked circle redrawn at native resolution, with the
  // ring stroke held at a constant width so it stays crisp at every radius.
  private _pulseWaveGraphics: Phaser.GameObjects.Graphics | null = null;
  private _pulseWaveRadius = 0;
  private _pulseWaveSpeed = 300;
  /** Centre the live ring spawned from (the boss pins it so a moving boss does
   * not drag the wave). Exposed through {@link getPulseWaveState}. */
  private _pulseWaveCentreX = 0;
  private _pulseWaveCentreY = 0;
  /** Peak opacity the ring fades down from toward zero at the range limit. */
  private _pulseWaveAlpha = 0.4;
  /**
   * Whether the current boss design spawns the expanding pulse ring
   * (defaults to `true` — the shipped behaviour).
   * (AH-0MX35D7AI006ZMUA).
   */
  private _pulseWaveSpawn = true;
  /**
   * Whether the current boss design makes the pulse ring lethal
   * (defaults to `false` — the shipped behaviour).
   * (AH-0MX35D7AI006ZMUA).
   */
  private _pulseWaveHarmful = false;
  /**
   * Whether the player has already been hit by the current pulse wave
   * (debounce: at most one hit per wave, even if the player stays inside
   * the ring front for many frames).
   * (AH-0MX35D7AI006ZMUA).
   */
  private _pulseWavePlayerHit = false;

  // Core pulsing animation
  private _corePulsePhase = 0;
  private _corePulseSpeed = 2.0;

  // Player tracking for pulse aimed shots
  private _playerTargetX = 480;
  private _playerTargetY = 500;

  // Per-hit VFX registry (AH-0MUZMTTPE0074X59). Tracks live impact flashes
  // for test observability; each entry is removed when the tween completes
  // and the array is cleared in `destroy()` to prevent leaks.
  private _hitEffects: Phaser.GameObjects.Graphics[] = [];

  // ── Hex matchup reaction state (AH-0MWL88YYO0053DWH) ─────────────
  // Published on the encounter so the flinch/tag asymmetry is observable
  // without a pixel diff. The state is encounter-scoped (never per-frame):
  // `_resistedTagState` flips once to `'tag'` and then to `'pip'` forever.
  private _lastHitReaction: BossHitReaction | null = null;
  private _resistedTagState: BossResistedTagState = 'none';
  private _resistedPips = 0;
  /** Remaining flinch decay in ms (0 = not flinching). */
  private _flinchRemainingMs = 0;
  /** Current bounded positional kick (px) applied on top of the lemniscate. */
  private _flinchOffsetY = 0;
  /** White silhouette overlay drawn on an effective hit. */
  private readonly _flinchFlashGraphics: Phaser.GameObjects.Graphics;
  /** The one-shot `RESISTED` banner (scene-level, not a container child). */
  private _resistedTagText: Phaser.GameObjects.Text | null = null;
  private _resistedTagTimer: Phaser.Time.TimerEvent | null = null;

  // ── Construction ────────────────────────────────────────────────

  constructor(scene: Phaser.Scene, config: BossConfig) {
    super(scene, config.x, config.y);

    this.formationOffset = config.formationOffset;
    this._shotProbability = config.shotProbability ?? 1.0;
    this._rng = config.rng ?? Math.random;
    this.phaseCount = resolvePhaseCount(config.phaseCount);
    this.hitPointsPerPhase = resolveHitPointsPerPhase(config.hitPointsPerPhase);
    this.bodyColor = config.bodyColor ?? BOSS_COLOR;
    this.desperationColor = config.desperationColor ?? BOSS_DESPERATION_COLOR;
    this._demonstratedWeapon = config.demonstratedWeapon ?? null;
    // Pulse wave options: default `{ spawn: true, harmful: false }` —
    // today's shipped behaviour (ring rendered but never damages).
    this._pulseWaveSpawn = config.pulseWave?.spawn ?? true;
    this._pulseWaveHarmful = config.pulseWave?.harmful ?? false;

    // The figure-of-eight anchor starts at the spawn point; `update()` traces
    // the lemniscate about it in the shared core, so `PlayScene` and every
    // boss gym get identical motion (AH-0MUZMTS8J0029FSS).
    this._anchorX = config.x;
    this._anchorY = config.y;

    // Body — a hexagonal/geometric shape in neon red.
    this.bodyGraphics = scene.add.graphics();
    this.bodyGraphics.setDepth(1);
    this.add(this.bodyGraphics);

    // Outer glow ring.
    this.coreGlowGraphics = scene.add.graphics();
    this.coreGlowGraphics.setDepth(0);
    this.add(this.coreGlowGraphics);

    // Central core — bright, pulsing.
    this.coreGraphics = scene.add.graphics();
    this.coreGraphics.setDepth(2);
    this.add(this.coreGraphics);

    // Explosion graphics.
    this.explosionGraphics = scene.add.graphics();
    this.explosionGraphics.setDepth(3);
    this.add(this.explosionGraphics);

    // White silhouette flash for an effective-hit flinch (AH-0MWL88YYO0053DWH).
    // A container child just above the body so the rim reads as the boss
    // flashing white, cleared on flinch end and on destruction.
    this._flinchFlashGraphics = scene.add.graphics();
    this._flinchFlashGraphics.setDepth(1.5);
    this.add(this._flinchFlashGraphics);

    // Health bar — a SCENE child (NOT a boss-container child) so it renders
    // at the absolute screen coordinates drawn by `_drawHealthBar()` and is
    // never offset by the boss position (AH-0MUZMTRJM003ISD5).
    this.healthBarGraphics = scene.add.graphics();
    this.healthBarGraphics.setDepth(100);
    this.healthBarGraphics.setScrollFactor(0); // fixed on screen
    this._totalHp = this.phaseCount * this.hitPointsPerPhase;
    this._currentHp = resolveInitialHp(config.initialHp, this._totalHp);
    this._currentPhaseNumber = resolveInitialPhase(
      config.initialPhase,
      this.phaseCount,
    );
    this._currentPhase = this._currentPhaseNumber as BossPhase;

    this._drawBody();
    this._drawHealthBar();
    playBossSpawnSound();
  }

  // ── Drawing ─────────────────────────────────────────────────────

  /** Draws the Boss body (hexagonal geometric structure). */
  private _drawBody(): void {
    this.bodyGraphics.clear();
    const isDesperation = this.isDesperation();
    const color = isDesperation ? this.desperationColor : this.bodyColor;

    this.bodyGraphics.lineStyle(3, color, 1);
    this.bodyGraphics.fillStyle(color, 0.15);

    // Hexagon.
    this.bodyGraphics.beginPath();
    for (let i = 0; i < 6; i++) {
      const angle = (Math.PI / 3) * i - Math.PI / 6;
      const px = Math.cos(angle) * BOSS_RADIUS;
      const py = Math.sin(angle) * BOSS_RADIUS;
      if (i === 0) this.bodyGraphics.moveTo(px, py);
      else this.bodyGraphics.lineTo(px, py);
    }
    this.bodyGraphics.closePath();
    this.bodyGraphics.fillPath();
    this.bodyGraphics.strokePath();
  }

  /** Draws the pulsing central core. */
  /** Draws the pulsing central core. */
  _drawCore(): void {
    this.coreGraphics.clear();
    const isDesperation = this.isDesperation();
    const baseAlpha = isDesperation ? 0.9 : 0.6;
    // Pulse effect: brightness oscillates.
    const pulse =
      0.5 + 0.5 * Math.sin(this._corePulsePhase * this._corePulseSpeed);
    const alpha = baseAlpha * (0.7 + 0.3 * pulse);
    const coreSize = BOSS_CORE_RADIUS * (isDesperation ? 1.15 : 1.0);

    this.coreGraphics.lineStyle(2, BOSS_CORE_COLOR, alpha);
    this.coreGraphics.fillStyle(BOSS_CORE_COLOR, alpha * 0.5);
    this.coreGraphics.fillCircle(0, 0, coreSize);
    this.coreGraphics.strokeCircle(0, 0, coreSize);

    // Inner bright dot.
    this.coreGraphics.fillStyle(0xffffff, alpha);
    this.coreGraphics.fillCircle(0, 0, coreSize * 0.35);
  }

  /** Draws the outer core glow ring. */
  /** Draws the outer core glow ring. */
  _drawCoreGlow(): void {
    this.coreGlowGraphics.clear();
    const isDesperation = this.isDesperation();
    const pulse =
      0.5 + 0.5 * Math.sin(this._corePulsePhase * this._corePulseSpeed * 0.7);
    const baseAlpha = isDesperation ? 0.3 : 0.15;
    const alpha = baseAlpha * (0.6 + 0.4 * pulse);
    const radius = BOSS_CORE_GLOW_RADIUS * (isDesperation ? 1.4 : 1.0);

    this.coreGlowGraphics.lineStyle(2, BOSS_CORE_COLOR, alpha);
    this.coreGlowGraphics.strokeCircle(0, 0, radius);
  }

  /**
   * Draws the multi-phase health bar at the top of the screen. The fill
   * width is proportional to remaining total HP (`_currentHp / _totalHp`),
   * so every hit is visible; the four phase-segment dividers are retained.
   */
  _drawHealthBar(): void {
    this.healthBarGraphics.clear();
    const scene = this.scene as Phaser.Scene;
    const w = BOSS_HEALTH_BAR_WIDTH;
    const h = BOSS_HEALTH_BAR_HEIGHT;
    const x = (scene.scale.width - w) / 2;
    const y = BOSS_HEALTH_BAR_Y;

    // Background (dark).
    this.healthBarGraphics.fillStyle(0x220000, 1);
    this.healthBarGraphics.fillRect(x, y, w, h);

    // Border.
    this.healthBarGraphics.lineStyle(2, 0xff4444, 1);
    this.healthBarGraphics.strokeRect(x, y, w, h);

    // Health fill — the current phase's colour on the shared ramp
    // (default four phases: green, yellow, orange, red).
    const fillWidth = (this._currentHp / this._totalHp) * w;
    const healthColor = this._phaseHealthColor();
    this.healthBarGraphics.fillStyle(healthColor, 0.85);
    this.healthBarGraphics.fillRect(x, y, fillWidth, h);

    // Segment dividers — one per configured phase.
    const segments = this.phaseCount;
    const segWidth = w / segments;
    this.healthBarGraphics.lineStyle(1, 0x666666, 0.5);
    for (let i = 1; i < segments; i++) {
      const segX = x + i * segWidth;
      this.healthBarGraphics.moveTo(segX, y);
      this.healthBarGraphics.lineTo(segX, y + h);
    }
    this.healthBarGraphics.strokePath();

    this.healthBarGraphics.lineStyle(1, 0xcccccc, 0.3);
    this.healthBarGraphics.strokeRect(x, y - 2, w, h + 4);

    // RESISTED pips (AH-0MWL88YYO0053DWH): a small grey pip per resisted hit
    // after the one-shot banner, so the state stays visible at a glance
    // without per-hit text cluttering a bullet-hell screen.
    if (this._resistedPips > 0) {
      const pipWidth = 5;
      const pipGap = 3;
      this.healthBarGraphics.fillStyle(0xb9bec7, 0.9);
      for (let i = 0; i < this._resistedPips; i += 1) {
        this.healthBarGraphics.fillRect(
          x + 3 + i * (pipWidth + pipGap),
          y + 2,
          pipWidth,
          h - 4,
        );
      }
    }

    this.healthBarGraphics.setDepth(100);
  }

  /**
   * The current phase's colour on the shared green→red health ramp. With the
   * default four phases this is exactly green/yellow/orange/red; a
   * config-driven boss interpolates across the configured phase count.
   */
  private _phaseHealthColor(): number {
    if (this.phaseCount <= 1) return PHASE_HEALTH_COLORS[0];
    const t = (this._currentPhaseNumber - 1) / (this.phaseCount - 1);
    const index = Math.round(t * (PHASE_HEALTH_COLORS.length - 1));
    return PHASE_HEALTH_COLORS[
      Math.min(PHASE_HEALTH_COLORS.length - 1, Math.max(0, index))
    ];
  }

  // ── Telegraphing ────────────────────────────────────────────────

  /**
   * Starts the telegraph for the current phase's attack pattern.
   * Glows brighter and plays an audio cue ≥ 500 ms before firing.
   */
  startTelegraph(now: number): void {
    if (!this._alive || !this._shootEnabled) return;
    this._telegraphState = TelegraphState.Telegraphing;
    this._telegraphStartTime = now;
    this._corePulseSpeed = 5.0; // speed up pulse during telegraph
    playBossPhaseCue(this._currentPhase);
  }

  /** Checks if the telegraph period has elapsed; fires the attack if so. */
  checkTelegraph(now: number): void {
    if (this._telegraphState !== TelegraphState.Telegraphing) return;
    if (now - this._telegraphStartTime < BOSS_TELEGRAPH_MS) return;

    // Telegraph period elapsed — mark the attack as ready to fire.
    // (Do NOT set _lastAttackTime here: the fire methods set it after a
    // volley actually fires, otherwise _shouldFire would compare against
    // this same frame and never fire.)
    this._telegraphState = TelegraphState.Attacking;
    this._corePulseSpeed = this.isDesperation() ? 4.0 : 2.5;
  }

  /** Checks if the attack phase has completed and resets to idle. */
  checkAttackComplete(now: number): boolean {
    if (this._telegraphState !== TelegraphState.Attacking) return false;
    // Attack is considered complete after one volley interval.
    const interval = this.isDesperation()
      ? BOSS_DESPERATION_ATTACK_INTERVAL
      : BOSS_ATTACK_INTERVAL;
    if (now - this._lastAttackTime > interval) {
      this._telegraphState = TelegraphState.Idle;
      this._corePulseSpeed = this.isDesperation() ? 4.0 : 2.0;
      return true;
    }
    return false;
  }

  // ── Attack pattern fire methods ─────────────────────────────────

  /**
   * Demonstration volley (Rule 2 — "the boss wields it first"): fires the
   * configured weapon's fan — one boss bullet per catalogue offset around the
   * boss's downward heading, wearing that weapon's colour and bullet shape.
   *
   * Shares the shipped telegraph/volley guards, so a demonstration is
   * telegraphed exactly like any other boss volley and a scheduled tell still
   * suppresses it.
   */
  tryFireDemonstratedBullets(now: number): BossBullet[] {
    const weapon = this._demonstratedWeapon;
    if (weapon === null) return [];
    // Guard the telegraph first: the probability roll inside `_shouldFire`
    // must only happen at the actual fire decision point, never after a
    // tell has been scheduled (tell/RNG interaction constraint).
    if (this._telegraphState === TelegraphState.Telegraphing) return [];
    if (!this._shouldFire(now)) return [];

    const visual: EnemyBulletVisual = {
      shape: weapon.shape,
      color: weapon.color,
      ...(weapon.length === undefined ? {} : { length: weapon.length }),
    };
    const heading = Math.PI / 2; // straight down, the shipped boss's aim
    const bullets: BossBullet[] = [];
    for (const offset of weapon.offsets) {
      bullets.push(this._createBullet(heading + offset, weapon.speed, visual));
    }

    playBossFireSound();
    this._lastAttackTime = now; // mark volley as fired
    return bullets;
  }

  /**
   * Spread pattern (Phase 1): fires bullets in a wide arc.
   */
  tryFireSpreadBullets(now: number): BossBullet[] {
    // Guard the telegraph first: the probability roll inside `_shouldFire`
    // must only happen at the actual fire decision point, never after a
    // tell has been scheduled (tell/RNG interaction constraint).
    if (this._telegraphState === TelegraphState.Telegraphing) return [];
    if (!this._shouldFire(now)) return [];

    // The shared Boss spread projectile identity (AH-0MV822ETD008LLZX): a
    // dense hexagonal pellet with a white-hot core and a menacing concentric
    // ring accent, drawn through the shared bullet-shape seam. Because the
    // Boss entity is shared by PlayScene and every gym, the pellet's shape,
    // ring, trail and launch pop are identical in the game and every gym
    // (gym↔game parity by construction). Firing logic, count, spread angle
    // and speed are unchanged — visuals/feel only.
    const visual = resolveEnemyBulletVisual('boss-spread');

    // One shared launch pop at the Boss's body for the whole volley (the
    // volley is a single fire event that already plays one Boss fire cue —
    // not 7–9 stacked pops). Spawned through the shared
    // `src/vfx/enemyMuzzleFlash` helper (cheap Graphics primitive,
    // self-cleaning tween), aimed down the volley's centre line.
    if (visual.muzzle) {
      spawnEnemyMuzzleFlash(
        this.scene as Phaser.Scene,
        this.x,
        this.y,
        Math.PI / 2,
        visual.muzzle,
      );
    }

    const speed = this._bulletSpeed();
    const bullets: BossBullet[] = [];
    const count = this.isDesperation() ? 9 : 7;
    const spreadAngle = Math.PI * 0.6; // 108° total spread
    const startAngle = Math.PI / 2 + spreadAngle / 2;

    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const angle = startAngle - t * spreadAngle;
      bullets.push(this._createBullet(angle, speed, visual));
    }
    // Play the Boss fire sound once per volley (alongside the phase cue telegraph).
    playBossFireSound();

    this._lastAttackTime = now; // mark volley as fired
    return bullets;
  }

  /**
   * Spiral pattern (Phase 2): bullets spiral outward from the Boss.
   */
  tryFireSpiralBullets(now: number): BossBullet[] {
    // Guard the telegraph first: the probability roll inside `_shouldFire`
    // must only happen at the actual fire decision point, never after a
    // tell has been scheduled (tell/RNG interaction constraint).
    if (this._telegraphState === TelegraphState.Telegraphing) return [];
    if (!this._shouldFire(now)) return [];

    // The shared Boss spiral projectile identity (AH-0MV822F5J006WFR0): a
    // compact pellet carrying the Boss's **current phase colour** (green
    // phase 1, yellow 2, orange 3, red 4) with a short spiral-wake arc,
    // drawn through the shared bullet-shape seam. The live phase colour is
    // resolved at fire time (the same mapping the health bar uses), so the
    // spiral volley visually tracks the Boss's phase. Because the Boss
    // entity is shared by PlayScene and every gym, the pellet's shape, core
    // tint, spiral-wake and launch pop are identical in the game and every
    // gym (gym↔game parity by construction). Firing logic, count, rotation
    // step and speed are unchanged — visuals/feel only.
    const visual = resolveEnemyBulletVisual('boss-spiral');

    // One shared launch pop at the Boss's body for the whole volley (the
    // volley is a single fire event that already plays one Boss fire cue),
    // tinted with the current phase colour. Spawned through the shared
    // `src/vfx/enemyMuzzleFlash` helper (cheap Graphics primitive,
    // self-cleaning tween), direction-agnostic like the spiral itself.
    const phaseTint = this._phaseBulletTint();
    if (visual.muzzle) {
      spawnEnemyMuzzleFlash(
        this.scene as Phaser.Scene,
        this.x,
        this.y,
        0,
        { ...visual.muzzle, color: phaseTint },
      );
    }

    const speed = this._bulletSpeed();
    const bullets: BossBullet[] = [];
    const count = this.isDesperation() ? 16 : 12;

    for (let i = 0; i < count; i++) {
      const angle = this._attackAngle + (Math.PI * 2 * i) / count;
      // Carry the live phase colour as the pellet's core tint.
      bullets.push(
        this._createBullet(angle, speed, {
          ...visual,
          rimColor: phaseTint,
        }),
      );
    }
    this._attackAngle += 0.3; // rotate the spiral next volley
    // Play the Boss fire sound once per volley.
    playBossFireSound();

    this._lastAttackTime = now; // mark volley as fired
    return bullets;
  }

  /**
   * Pulse pattern (Phase 3): a screen-wide wave + aimed shots.
   */
  tryFirePulseBullets(now: number): BossBullet[] {
    // Guard the telegraph first: the probability roll inside `_shouldFire`
    // must only happen at the actual fire decision point, never after a
    // tell has been scheduled (tell/RNG interaction constraint).
    if (this._telegraphState === TelegraphState.Telegraphing) return [];
    if (!this._shouldFire(now)) return [];

    // The shared Boss pulse projectile identity (AH-0MV822FHN005PK37): the
    // Pulse pattern's aimed shots render as slow wide pulse rings — a
    // pale ring with a faint filling that reads as the compact echo of the
    // expanding screen-wide wave (which keeps its own dedicated pulse-wave
    // rendering). Because the Boss entity is shared by PlayScene and every
    // gym, the ring's shape, tint, trail and launch pop are identical in the
    // game and every gym (gym↔game parity by construction). Firing logic,
    // wave speed, aim count and fan spread are unchanged — visuals/feel only.
    const visual = resolveEnemyBulletVisual('boss-pulse');

    // One shared launch pop at the Boss's body alongside the wave spawn (the
    // pattern is one fire event that already plays one Boss fire cue).
    // Spawned through the shared `src/vfx/enemyMuzzleFlash` helper (cheap
    // Graphics primitive, self-cleaning tween), aimed toward the player.
    const bullets: BossBullet[] = [];

    // The current boss design may suppress the expanding ring entirely
    // (AH-0MX35D7AI006ZMUA): the ring is a visual-only artefact on the
    // shipped boss, and the lethal capability is opt-in for future designs.
    if (this._pulseWaveSpawn) {
      bullets.push(this._spawnPulseWave(0.4));
    }

    if (visual.muzzle) {
      const dx = this._playerTargetX - this.x;
      const dy = this._playerTargetY - this.y;
      spawnEnemyMuzzleFlash(
        this.scene as Phaser.Scene,
        this.x,
        this.y,
        Math.atan2(dy, dx),
        visual.muzzle,
      );
    }

    // Aimed shots toward player's last known position.
    const speed = this._bulletSpeed();
    const aimCount = this.isDesperation() ? 4 : 3;
    for (let i = 0; i < aimCount; i++) {
      const dx = this._playerTargetX - this.x;
      const dy = this._playerTargetY - this.y;
      const baseAngle = Math.atan2(dy, dx);
      // Fan out slightly around the aim direction.
      const fanSpread = 0.2;
      const angle = baseAngle + (i - (aimCount - 1) / 2) * fanSpread;
      bullets.push(this._createBullet(angle, speed, visual));
    }

    // Play the Boss fire sound once per volley.
    playBossFireSound();

    this._lastAttackTime = now; // mark volley as fired
    return bullets;
  }

  /**
   * Desperation pattern (Phase 4): all patterns combined at higher speed.
   */
  tryFireDesperationBullets(now: number): BossBullet[] {
    // Guard the telegraph first: the probability roll inside `_shouldFire`
    // must only happen at the actual fire decision point, never after a
    // tell has been scheduled (tell/RNG interaction constraint).
    if (this._telegraphState === TelegraphState.Telegraphing) return [];
    if (!this._shouldFire(now)) return [];

    // The shared Boss desperation projectile identity (AH-0MV822FTS00156F5):
    // every bullet of the combined desperation volley (spread + spiral +
    // aimed) renders as a bright velocity-aligned tracer — a hot-gold streak
    // with a white-hot head and a tail flare — echoing the exposed, brighter
    // core the boss shows in phase 4. Because the Boss entity is shared by
    // PlayScene and every gym, the tracers' shape, tint, trail and launch pop
    // are identical in the game and every gym (gym↔game parity by
    // construction). Firing logic, counts, layers and speeds are unchanged —
    // visuals/feel only.
    const visual = resolveEnemyBulletVisual('boss-desperation');

    // One shared launch pop at the Boss's body for the whole combined volley
    // (the volley is one fire event that already plays one Boss fire cue),
    // tinted hot-gold like the tracers. Spawned through the shared
    // `src/vfx/enemyMuzzleFlash` helper (cheap Graphics primitive,
    // self-cleaning tween), direction-agnostic like the combined volley.
    if (visual.muzzle) {
      spawnEnemyMuzzleFlash(
        this.scene as Phaser.Scene,
        this.x,
        this.y,
        0,
        visual.muzzle,
      );
    }

    const bullets: BossBullet[] = [];
    const speed = this._bulletSpeed();

    // Layer 1: spread (5 bullets).
    const spreadCount = 5;
    const spreadAngle = Math.PI * 0.5;
    for (let i = 0; i < spreadCount; i++) {
      const t = i / (spreadCount - 1);
      const angle = Math.PI / 2 + spreadAngle / 2 - t * spreadAngle;
      bullets.push(this._createBullet(angle, speed, visual));
    }

    // Layer 2: spiral (8 bullets).
    for (let i = 0; i < 8; i++) {
      const angle =
        this._attackAngle + (Math.PI * 2 * i) / 8 + Math.PI / 8;
      bullets.push(this._createBullet(angle, speed, visual));
    }
    this._attackAngle += 0.5;

    // Layer 3: aimed shot.
    const dx = this._playerTargetX - this.x;
    const dy = this._playerTargetY - this.y;
    const aimAngle = Math.atan2(dy, dx);
    bullets.push(this._createBullet(aimAngle, speed, visual));

    // Pulse wave (native-resolution stroked ring — see `_spawnPulseWave`).
    // The current boss design may suppress the expanding ring entirely
    // (AH-0MX35D7AI006ZMUA).
    if (this._pulseWaveSpawn) {
      bullets.push(this._spawnPulseWave(0.5));
    }

    // Play the Boss fire sound once per volley.
    playBossFireSound();

    this._lastAttackTime = now; // mark volley as fired
    return bullets;
  }

  /**
   * Spawns the Boss's expanding pulse wave as a native-resolution stroked
   * circle (AH-0MW80W5ER005E884). The ring is redrawn each frame at the
   * current radius with a **constant** 3 px stroke, so it stays crisp at every
   * radius instead of magnifying a small baked ring into a blurry, stair-
   * stepped band. The wave is a single `Graphics` object, so it remains one
   * cheap draw (AH-0MW2DAY2L004QSKF's budget is preserved).
   *
   * Exactly one wave exists per boss: any wave still in flight is destroyed
   * before the new one is created, so a superseded volley can never leave an
   * orphaned ring frozen on screen. Defined once and used by every pattern
   * that emits a wave, so the game and the gyms run the same code
   * (AGENTS.md gym↔game parity).
   *
   * @param alpha - Peak opacity the wave fades down from toward its limit.
   */
  private _spawnPulseWave(alpha: number): BossBullet {
    // Enforce the single-wave invariant before allocating the replacement.
    if (this._pulseWaveGraphics) {
      this._pulseWaveGraphics.destroy();
      this._pulseWaveGraphics = null;
    }

    const pulse = (this.scene as Phaser.Scene).add.graphics();
    pulse.setDepth(2);
    pulse.setPosition(this.x, this.y);
    // Stable name so the display list can be asserted in regression tests.
    pulse.setName(PULSE_WAVE_NAME);

    this._pulseWaveRadius = BOSS_CORE_GLOW_RADIUS;
    this._pulseWaveAlpha = alpha;
    this._pulseWaveGraphics = pulse;
    // Pin the ring centre where it spawned, so a boss flying the figure-of-8
    // path never drags the expanding wave with it.
    this._pulseWaveCentreX = this.x;
    this._pulseWaveCentreY = this.y;
    this._drawPulseWave();
    // Reset the per-wave hit flag so the new wave can hit the player once.
    this._pulseWavePlayerHit = false;

    return {
      graphics: pulse,
      color: BOSS_CORE_COLOR,
      vx: 0,
      vy: 0,
      lifetime: BOSS_BULLET_LIFETIME,
      elapsed: 0,
      isPulseWave: true,
      pulseRadius: BOSS_CORE_GLOW_RADIUS,
    };
  }

  /**
   * Redraws the live pulse-wave ring at its current radius.
   *
   * Native resolution only: the stroke width is the constant
   * {@link BOSS_PULSE_WAVE_STROKE_WIDTH}px at every radius and the object is
   * never scaled, so an off-screen ring is as thin and crisp as a fresh one.
   */
  private _drawPulseWave(): void {
    const pulse = this._pulseWaveGraphics;
    if (!pulse) return;
    pulse.clear();
    pulse.lineStyle(BOSS_PULSE_WAVE_STROKE_WIDTH, BOSS_CORE_COLOR, 1);
    pulse.strokeCircle(0, 0, this._pulseWaveRadius);
  }

  /**
   * Advances a pulse wave outward (called from update).
   * Returns true if the wave has left the screen.
   *
   * The wave fades smoothly to zero at the range limit (never popping out)
   * and is destroyed the instant it passes it, so nothing is left on the
   * display list.
   */
  advancePulseWave(dt: number, sceneWidth: number, sceneHeight: number): boolean {
    const pulse = this._pulseWaveGraphics;
    if (!pulse) return false;

    this._pulseWaveRadius += this._pulseWaveSpeed * dt;
    const maxRadius = Math.sqrt(
      (sceneWidth / 2) ** 2 + (sceneHeight / 2) ** 2,
    );
    if (this._pulseWaveRadius > maxRadius) {
      pulse.destroy();
      this._pulseWaveGraphics = null;
      return true;
    }

    // Redraw the ring at native resolution (constant stroke) and fade toward
    // zero as it approaches its range limit.
    this._drawPulseWave();
    pulse.setAlpha(
      Math.max(0, 1 - this._pulseWaveRadius / maxRadius) * this._pulseWaveAlpha,
    );

    return false;
  }

  // ── Helper methods ──────────────────────────────────────────────

  private _shouldFire(now: number): boolean {
    if (!this._alive || !this._shootEnabled) return false;
    const interval = this.isDesperation()
      ? BOSS_DESPERATION_ATTACK_INTERVAL
      : BOSS_ATTACK_INTERVAL;
    if (now - this._lastAttackTime < interval) return false;
    // Probability gate at the fire decision point: a failed roll consumes
    // this cycle so the next volley rolls again (default 1.0 — unchanged).
    if (!(this._rng() < this._shotProbability)) {
      this._lastAttackTime = now;
      return false;
    }
    return true;
  }

  private _bulletSpeed(): number {
    return this.isDesperation()
      ? BOSS_BULLET_SPEED * BOSS_DESPERATION_SPEED_MULT
      : BOSS_BULLET_SPEED;
  }

  /**
   * The Boss's current phase colour on the shared health ramp (green phase 1
   * → red final phase). The spiral pattern's projectiles carry it as their
   * core tint so the Firestorm volley visually tracks the Boss's phase
   * (AH-0MV822F5J006WFR0). Single shared source so the game and every gym
   * tint the spiral pellets identically, including config-driven bosses.
   */
  private _phaseBulletTint(): number {
    return this._phaseHealthColor();
  }

  private _createBullet(
    angle: number,
    speed: number,
    visual?: EnemyBulletVisual,
  ): BossBullet {
    const { graphics, color } = createBullet({
      scene: this.scene as Phaser.Scene,
      color: visual?.color ?? BOSS_BULLET_COLOR,
      size: BOSS_BULLET_SIZE,
      x: this.x,
      y: this.y,
      shape: visual?.shape,
      length: visual?.length,
      rimColor: visual?.rimColor,
      thickness: visual?.thickness,
      alpha: visual?.alpha,
      tail: visual?.tail,
      angle,
    });

    return {
      graphics,
      color,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      lifetime: BOSS_BULLET_LIFETIME,
      elapsed: 0,
    };
  }

  /**
   * Applies damage: decrements HP by one hit. Returns an object indicating
   * whether the boss was destroyed, whether the phase advanced, and remaining HP.
   *
   * Each of the 4 phases requires BOSS_HIT_POINTS_PER_PHASE hits to deplete.
   * A non-depleting hit leaves the phase unchanged and returns
   * `{ destroyed: false, phaseAdvanced: false }`.
   * A depleting hit advances the phase (or destroys the boss after phase 4)
   * and returns `{ phaseAdvanced: true }` or `{ destroyed: true }`.
   *
   * On **every** hit the boss plays a dedicated SFX cue and spawns a brief
   * impact flash at the supplied hit point (or the boss centre when omitted).
   *
   * @param hitX — optional world-space X of the hit (for per-hit VFX).
   * @param hitY — optional world-space Y of the hit (for per-hit VFX).
   */
  takeDamage(
    hitX?: number,
    hitY?: number,
  ): { destroyed: boolean; phaseAdvanced: boolean; phase: number; hpRemaining: number } {
    if (!this._alive) return { destroyed: false, phaseAdvanced: false, phase: this._currentPhaseNumber, hpRemaining: 0 };

    this._currentHp--;

    // Play per-hit SFX and spawn per-hit VFX (shared path — both game and gym).
    playBossHitSound();
    const hitXPos = hitX ?? this.x;
    const hitYPos = hitY ?? this.y;
    spawnBulletImpact(this.scene as Phaser.Scene, hitXPos, hitYPos, {
      color: BOSS_IMPACT_COLOR,
      registry: this._hitEffects,
    });

    if (this._currentHp <= 0) {
      // Boss destroyed.
      this._currentHp = 0;
      this.destroySelf();
      playBossDestructionSound();
      return { destroyed: true, phaseAdvanced: true, phase: 0, hpRemaining: 0 };
    }

    // Check if the current phase just depleted.
    const phaseHpRemainder = this._currentHp % this.hitPointsPerPhase;
    const phaseAdvanced = phaseHpRemainder === 0;

    if (phaseAdvanced) {
      // Advance to the next phase.
      this._currentPhaseNumber++;
      if (this._currentPhaseNumber > this.phaseCount) {
        this._currentPhaseNumber = this.phaseCount;
      }
      this._currentPhase = this._currentPhaseNumber as BossPhase;
    }

    // Update visuals.
    this._drawBody();
    this._drawHealthBar();

    if (phaseAdvanced) {
      playBossPhaseTransitionSound();
    }
    return { destroyed: false, phaseAdvanced, phase: this._currentPhaseNumber, hpRemaining: this._currentHp };
  }

  // ── Hex matchup reaction (AH-0MWL88YYO0053DWH) ────────────────

  /**
   * Records one **connected shot's** matchup verdict on the encounter and
   * plays its presentation:
   *
   * - `effective` → the encounter **flinches** (a bounded positional kick plus
   *   a white silhouette flash) and plays the bright shard cue;
   * - `resisted` → **no flinch**, the dull armour clang plays, and the
   *   encounter raises its one-shot `RESISTED` tag on the first resisted hit
   *   (a health-bar pip on every resisted hit after it);
   * - `neutral` → nothing changes, so today's per-hit feedback is
   *   byte-for-byte unchanged.
   *
   * Keyed on the connected shot, not on a damage instance: the resisted
   * ledger pays one hit point per **two** shots, so the first resisted shot
   * deals zero damage and must still raise the tag.
   *
   * @param state — the resolved hex matchup verdict for the shot.
   * @returns the published reaction (see {@link getLastHitReaction}).
   */
  applyMatchupImpact(state: BossImpactFeedbackState): BossHitReaction {
    let tag = this._resistedTagState;
    if (state === 'resisted') {
      if (this._resistedTagState === 'none') {
        tag = 'tag';
        this._showResistedTag();
      } else {
        tag = 'pip';
        this._resistedPips = Math.min(
          BOSS_RESISTED_PIP_CAP,
          this._resistedPips + 1,
        );
      }
      this._resistedTagState = tag;
      this._drawHealthBar();
    }
    const reacted = state === 'effective';
    const reaction: BossHitReaction = { state, reacted, tag };
    this._lastHitReaction = reaction;
    if (reacted) this._startFlinch();
    if (state !== 'neutral') playMatchupImpactStateCue(state);
    return reaction;
  }

  /** The most recent connected shot's reaction, or `null` before any hit. */
  getLastHitReaction(): BossHitReaction | null {
    return this._lastHitReaction === null ? null : { ...this._lastHitReaction };
  }

  /** The encounter-scoped `RESISTED` tag state (never per-frame). */
  getResistedTagState(): BossResistedTagState {
    return this._resistedTagState;
  }

  /** Current bounded flinch kick in px (test seam; 0 when not flinching). */
  getFlinchOffsetY(): number {
    return this._flinchOffsetY;
  }

  /** Live `RESISTED` pips drawn on the health bar (test seam). */
  getResistedPipCount(): number {
    return this._resistedPips;
  }

  /** Starts (or restarts) the bounded flinch and its white silhouette flash. */
  private _startFlinch(): void {
    if (!this._alive) return;
    this._flinchRemainingMs = BOSS_FLINCH_DURATION_MS;
    this._flinchOffsetY = BOSS_FLINCH_KICK_PX;
    this._drawFlinchFlash(BOSS_FLINCH_FLASH_ALPHA);
  }

  /**
   * Decays the flinch each frame, bounded at {@link BOSS_FLINCH_KICK_PX} so
   * dense fire can never stutter the encounter. A new effective hit restarts
   * the decay at the same bound, never beyond it.
   */
  private _advanceFlinch(deltaMs: number): void {
    if (this._flinchRemainingMs <= 0) return;
    this._flinchRemainingMs = Math.max(0, this._flinchRemainingMs - deltaMs);
    const decay = this._flinchRemainingMs / BOSS_FLINCH_DURATION_MS;
    this._flinchOffsetY = BOSS_FLINCH_KICK_PX * decay;
    this._drawFlinchFlash(BOSS_FLINCH_FLASH_ALPHA * decay);
    if (this._flinchRemainingMs === 0) {
      this._flinchOffsetY = 0;
      this._flinchFlashGraphics.clear();
    }
  }

  /** Draws the white body silhouette at `alpha` (cleared at zero). */
  private _drawFlinchFlash(alpha: number): void {
    const g = this._flinchFlashGraphics;
    g.clear();
    if (alpha <= 0) return;
    g.lineStyle(3, 0xffffff, alpha);
    g.fillStyle(0xffffff, alpha * 0.45);
    g.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const angle = (Math.PI / 3) * i - Math.PI / 6;
      const px = Math.cos(angle) * BOSS_RADIUS;
      const py = Math.sin(angle) * BOSS_RADIUS;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fillPath();
    g.strokePath();
  }

  /** Raises the one-shot `RESISTED` banner above the health bar. */
  private _showResistedTag(): void {
    if (this._resistedTagText !== null) return;
    const scene = this.scene as Phaser.Scene;
    this._resistedTagText = scene.add
      .text(scene.scale.width / 2, BOSS_HEALTH_BAR_Y + 24, 'RESISTED', {
        fontFamily: 'monospace',
        fontSize: '14px',
        color: '#b9bec7',
      })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(101);
    this._resistedTagTimer = scene.time.delayedCall(
      BOSS_RESISTED_TAG_DURATION_MS,
      () => this._destroyResistedTag(),
    );
  }

  /** Releases the one-shot banner and its timer (idempotent). */
  private _destroyResistedTag(): void {
    this._resistedTagTimer?.remove(false);
    this._resistedTagTimer = null;
    this._resistedTagText?.destroy();
    this._resistedTagText = null;
  }


  /**
   * Returns the encounter's **effective** hits per phase (the configured,
   * possibly power-scaled pool). AH-0MVH87A3L004VOLD.
   */
  getHitPointsPerPhase(): number {
    return this.hitPointsPerPhase;
  }

  /** Returns the encounter's effective total hit pool (all phases). */
  getTotalHp(): number {
    return this._totalHp;
  }

  /** Returns the current phase number (1..{@link getPhaseCount}). */
  getPhaseNumber(): number {
    return this._currentPhaseNumber;
  }

  /** Returns the configured number of attack/health phases. */
  getPhaseCount(): number {
    return this.phaseCount;
  }

  /** Returns the configured body colour (final phase may use a brighter one). */
  getColor(): number {
    return this.bodyColor;
  }

  /** Returns the current phase. */
  getPhase(): BossPhase {
    return this._currentPhase;
  }

  /** Returns remaining health segments (legacy accessor). */
  getHealthSegments(): number {
    // Returns the number of phases remaining as a legacy accessor (0 when
    // the boss is destroyed).
    if (!this._alive) return 0;
    const phasesRemaining = this.phaseCount - this._currentPhaseNumber + 1;
    return phasesRemaining > 0 ? phasesRemaining : 0;
  }

  /**
   * Returns the boss HP as a fraction of total HP (0.0–1.0).
   * Used by the health bar renderer to draw proportional fill.
   */
  getHpFraction(): number {
    return this._alive ? this._currentHp / this._totalHp : 0;
  }

  /**
   * The live pulse-wave ring, or `null` when no wave is in flight
   * (AH-0MW80W5ER005E884). Exposed for lifecycle/render regression tests.
   */
  getPulseWaveGraphics(): Phaser.GameObjects.Graphics | null {
    return this._pulseWaveGraphics;
  }

  /** Current pulse-wave radius in px (0 when no wave is in flight). */
  getPulseWaveRadius(): number {
    return this._pulseWaveGraphics ? this._pulseWaveRadius : 0;
  }

  /**
   * The live pulse ring as a bot snapshot source, or `null` when no wave is in
   * flight (AH-0MX2HTNV3004IKEV · AC3).
   *
   * The centre is where the wave spawned (pinned on spawn), the radius is the
   * live ring radius and the speed is its outward growth rate. `harmful`
   * reflects the boss design's opt-in config (AH-0MX35D7AI006ZMUA): `false`
   * for the shipped current boss and every default design, `true` only for a
   * future boss that enables the lethal capability. The bot models the ring
   * regardless, so its dodge activates automatically when a boss flips it on.
   */
  getPulseWaveState(): {
    x: number;
    y: number;
    radius: number;
    speed: number;
    harmful: boolean;
  } | null {
    if (!this._pulseWaveGraphics) return null;
    return {
      x: this._pulseWaveCentreX,
      y: this._pulseWaveCentreY,
      radius: this._pulseWaveRadius,
      speed: this._pulseWaveSpeed,
      harmful: this.isPulseWaveHarmful(),
    };
  }

  /**
   * Whether the live pulse ring deals damage on contact
   * (AH-0MX2HTNV3004IKEV · AC3 · AH-0MX35D7AI006ZMUA).
   *
   * This is the design's **opt-in** `pulseWave.harmful` flag (default
   * `false`). The current Central AI boss keeps it off and also suppresses
   * the ring entirely (`pulseWave.spawn: false`); a future boss that sets
   * `harmful: true` makes the shared `CombatScene` boss tick apply the
   * bounded, once-per-wave ring-front hit and flips the bot's already-modelled
   * pulse dodge on. See GDD §4.3.
   */
  isPulseWaveHarmful(): boolean {
    return this._pulseWaveHarmful;
  }

  /**
   * Whether the pulse ring should damage the player this frame
   * (AH-0MX35D7AI006ZMUA).
   *
   * The ring front deals damage only when:
   * 1. The ring is harmful (opt-in per-boss config).
   * 2. The ring is in flight (`_pulseWaveGraphics` is non-null).
   * 3. The player's distance from the ring centre is within the ring
   *    radius plus half the stroke width (the ring's visual thickness
   *    defines the damage band).
   * 4. The player has not already been hit by this wave
   *    (debounced to one hit per wave).
   *
   * Returns `true` if the player should take a hit this frame and
   * records the hit so the same wave cannot hit again. Returns `false`
   * otherwise.
   *
   * @param playerX — player x coordinate.
   * @param playerY — player y coordinate.
   * @param playerHull — player hit radius (hull width / 2).
   * @param sceneWidth — current scene width (for the max-range check).
   * @param sceneHeight — current scene height (for the max-range check).
   */
  shouldPulseWaveHitPlayer(
    playerX: number,
    playerY: number,
    playerHull: number,
    sceneWidth: number,
    sceneHeight: number,
  ): boolean {
    if (!this._pulseWaveHarmful) return false;
    if (!this._pulseWaveGraphics) return false;
    if (this._pulseWavePlayerHit) return false;

    const dist = Math.hypot(
      playerX - this._pulseWaveCentreX,
      playerY - this._pulseWaveCentreY,
    );
    // The ring's visual thickness (stroke width) defines the damage band:
    // a player whose centre is within one ring-stroke of the ring front
    // is hit.
    const strokeHalf = BOSS_PULSE_WAVE_STROKE_WIDTH / 2;
    const inBand =
      dist >= this._pulseWaveRadius - strokeHalf - playerHull &&
      dist <= this._pulseWaveRadius + strokeHalf + playerHull;
    const stillInFlight = this._pulseWaveRadius < Math.sqrt(
      (sceneWidth / 2) ** 2 + (sceneHeight / 2) ** 2,
    );

    if (inBand && stillInFlight) {
      this._pulseWavePlayerHit = true;
      return true;
    }
    return false;
  }

  /**
   * Returns the health-bar `Graphics` object. It is a scene child (not a
   * boss-container child) so its drawn screen position is independent of the
   * boss position; exposed for tests and teardown assertions.
   */
  getHealthBarGraphics(): Phaser.GameObjects.Graphics {
    return this.healthBarGraphics;
  }

  /** Returns true if in the final (previously "desperation") phase. */
  isDesperation(): boolean {
    return this._currentPhaseNumber === this.phaseCount;
  }

  /** Returns true if currently telegraphing an attack. */
  isTelegraphing(): boolean {
    return this._telegraphState === TelegraphState.Telegraphing;
  }

  /**
   * Remaining telegraph lead time in ms before the volley fires
   * (AH-0MX2HTNV3004IKEV · AC1). `0` when the boss is not telegraphing.
   *
   * Read from the scene clock so the snapshot seam stays argument-free; a boss
   * outside a ticking scene (a fixture) simply reports `0`.
   */
  getTelegraphRemainingMs(): number {
    if (this._telegraphState !== TelegraphState.Telegraphing) return 0;
    const now =
      (this.scene as Phaser.Scene | undefined)?.time?.now ?? 0;
    const elapsed = now - this._telegraphStartTime;
    return elapsed >= BOSS_TELEGRAPH_MS ? 0 : BOSS_TELEGRAPH_MS - elapsed;
  }

  /**
   * Test helper: sets the telegraph state to Attacking so the next
   * update call fires the attack immediately (bypasses telegraph delay).
   */
  _simulateTelegraphElapsed(): void {
    this._telegraphState = TelegraphState.Attacking;
    this._lastAttackTime = 0;
  }

  // ── Public state (FormationSceneEntity contract) ────────────────

  get alive(): boolean {
    return this._alive;
  }

  /**
   * Hit radius (px) used for collision checks against this entity.
   *
   * Returns `BOSS_RADIUS + HIT_RADIUS_BUFFER_PX` (50 + 2 = 52 px).
   * The Boss's visual radius is 50 px; this adds a small gameplay
   * buffer for visual stroke thickness.
   */
  getHitRadius(): number {
    return BOSS_RADIUS + HIT_RADIUS_BUFFER_PX;
  }

  get shootEnabled(): boolean {
    return this._shootEnabled;
  }

  set shootEnabled(value: boolean) {
    this._shootEnabled = value;
  }

  get offset(): FormationOffset {
    return { ...this.formationOffset };
  }

  get bodyVisible(): boolean {
    return this.bodyGraphics.alpha > 0 && this.bodyGraphics.visible;
  }

  // ── Behaviour ───────────────────────────────────────────────────

  destroySelf(): void {
    if (!this._alive) return;
    this._alive = false;
    this.bodyGraphics.setAlpha(0);
    this.coreGraphics.setAlpha(0);
    this.coreGlowGraphics.setAlpha(0);
    this._flinchFlashGraphics.clear();
    this._flinchOffsetY = 0;
    this._flinchRemainingMs = 0;
    this._destroyResistedTag();
    this._playExplosion();
    this._drawHealthBar(); // health bar goes dark
    // Note: destruction audio is played by the caller (takeDamage or the
    // base-class collision handler via playDestructionAudio) to avoid a
    // double-play when the base class also invokes playDestructionAudio().
  }

  /**
   * Applies the formation position — records the boss's spawn **anchor** (the
   * centre of its figure-of-eight) without teleporting the container. The
   * live position is driven solely by `update()`'s lemniscate, so the gym's
   * per-frame formation call can never fight the shared movement
   * (AH-0MUZMTS8J0029FSS).
   */
  applyFormationPosition(
    baseX: number,
    baseY: number,
    _dt: number,
    _spacingX: number,
    _spacingY: number,
  ): void {
    if (!this._alive) return;
    this._anchorX = baseX;
    this._anchorY = baseY;
  }

  // ── Figure-of-eight movement (AH-0MUZMTS8J0029FSS) ──────────────

  /**
   * Advances the figure-of-eight (Gerono lemniscate) by `deltaMs` and
   * repositions the boss about its current anchor. The boss completes one
   * cycle every {@link BOSS_MOVE_PERIOD_MS}; the traced point is clamped to
   * the playfield so the boss never leaves the screen. Called from the shared
   * `update()` so `CombatScene._advanceBoss` drives both scenes identically.
   */
  private _advanceFigureEight(
    deltaMs: number,
    sceneWidth: number,
    sceneHeight: number,
  ): void {
    this._moveElapsedMs += deltaMs;
    const theta = (2 * Math.PI * this._moveElapsedMs) / BOSS_MOVE_PERIOD_MS;
    const x = this._anchorX + BOSS_MOVE_AMPLITUDE_X * Math.sin(theta);
    const y =
      this._anchorY +
      BOSS_MOVE_AMPLITUDE_Y * Math.sin(2 * theta) +
      this._flinchOffsetY;
    this.setPosition(
      this._clampToPlayfield(x, sceneWidth),
      this._clampToPlayfield(y, sceneHeight),
    );
  }

  /**
   * Clamps one axis to the playfield bounds, leaving room for the boss body so
   * its centre can never sit such that the body leaves the screen. The clamp
   * range never inverts on a degenerate (sub-body) extent.
   */
  private _clampToPlayfield(value: number, extent: number): number {
    const min = Math.min(BOSS_RADIUS, extent / 2);
    const max = Math.max(extent - BOSS_RADIUS, extent / 2);
    return Phaser.Math.Clamp(value, min, max);
  }

  /** World-space x of the figure-of-eight anchor (test seam). */
  getMoveAnchorX(): number {
    return this._anchorX;
  }

  /** World-space y of the figure-of-eight anchor (test seam). */
  getMoveAnchorY(): number {
    return this._anchorY;
  }

  /** Accumulated figure-of-eight motion time in ms (test seam). */
  getMoveElapsedMs(): number {
    return this._moveElapsedMs;
  }

  // ── Animation ───────────────────────────────────────────────────

  /**
   * Plays the destruction animation: a large particle burst tinted around
   * the Boss red, using all three patterns (`resolvePatterns('boss')`).
   * Graphics are cleaned up on completion or in `destroy()`.
   */
  private _playExplosion(): void {
    if (!this.scene) return;
    const scene = this.scene as Phaser.Scene;
    const handle = spawnExplosionParticles(
      scene,
      this.x,
      this.y,
      this.bodyColor,
      BOSS_RADIUS,
      { patterns: resolvePatterns('boss'), kind: 'boss' },
    );
    if (handle) this.explosionHandles.push(handle);
  }

  /** Live particle-explosion handles (copy — for tests/SHUTDOWN checks). */
  getExplosionHandles(): ExplosionHandle[] {
    return this.explosionHandles.slice();
  }

  /**
   * Live per-hit impact-VFX flashes (copy — for tests/SHUTDOWN checks).
   * Each entry is removed from the registry when its tween completes, and
   * all entries are destroyed in `destroy()` (AH-0MUZMTTPE0074X59).
   */
  getHitEffects(): Phaser.GameObjects.Graphics[] {
    return this._hitEffects.slice();
  }

  /**
   * Per-frame update for animation and attack logic.
   * Returns bullets that should be collected by the scene.
   */
  update(now: number, delta: number, sceneWidth: number, sceneHeight: number): BossBullet[] {
    const dt = delta / 1000;
    const bullets: BossBullet[] = [];

    if (!this._alive) return bullets;

    // Figure-of-eight movement (shared core): advance and reposition before
    // drawing/attacking so the live `x`/`y` is used by firing and hit
    // detection in both scenes (AH-0MUZMTS8J0029FSS). An effective-hit flinch
    // decays first so its bounded kick is added to this frame's position.
    this._advanceFlinch(delta);
    this._advanceFigureEight(delta, sceneWidth, sceneHeight);

    // Update core pulse.
    this._corePulsePhase += dt;

    // Draw core and glow (pulsing).
    this._drawCore();
    this._drawCoreGlow();

    // Attack logic.
    if (this._telegraphState === TelegraphState.Idle) {
      // Start telegraphing.
      this.startTelegraph(now);
    } else {
      // Check if telegraph period elapsed — fire attack.
      this.checkTelegraph(now);

      // Fire the attack pattern for the current phase through the shared
      // overridable dispatcher (config-driven mini-bosses swap the pattern
      // set without forking the telegraph/volley machinery).
      bullets.push(...this.firePhase(now));

      // Advance pulse wave if active.
      this.advancePulseWave(dt, sceneWidth, sceneHeight);

      // Check if attack phase is complete.
      this.checkAttackComplete(now);
    }

    return bullets;
  }

  /**
   * Fires the current phase's attack pattern. The default implementation
   * dispatches the four built-in Boss patterns; subclasses may override to
   * drive a config-defined pattern set while reusing the telegraph, volley
   * timing, bullet collection and damage machinery.
   *
   * A configured {@link BossConfig.demonstratedWeapon} replaces the **opening**
   * phase's volley only (Rule 2 — the hex boss wields the weapon it grants
   * before the player can earn it); every later phase keeps the shipped
   * pattern, so a hex encounter still runs the shipped architecture.
   */
  protected firePhase(now: number): BossBullet[] {
    if (this._demonstratedWeapon !== null && this.getPhaseNumber() === 1) {
      return this.tryFireDemonstratedBullets(now);
    }
    switch (this._currentPhase) {
      case BossPhase.Spread:
        return this.tryFireSpreadBullets(now);
      case BossPhase.Spiral:
        return this.tryFireSpiralBullets(now);
      case BossPhase.Pulse:
        return this.tryFirePulseBullets(now);
      case BossPhase.Desperation:
        return this.tryFireDesperationBullets(now);
      default:
        return [];
    }
  }

  // ── Destruction audio (FormationSceneEntity hook) ───────────────

  /**
   * Plays the Boss-specific destruction sound exactly once.
   * Called by the base class when the Boss is killed by player bullets.
   */
  playDestructionAudio(): void {
    playBossDestructionSound();
  }

  // ── Aim target tracking (FormationSceneEntity hook) ─────────────

  /**
   * Updates the player's live world position so aimed fire targets
   * the player each frame instead of the fixed bottom-centre stand-in.
   */
  setAimTarget(x: number, y: number): void {
    this._playerTargetX = x;
    this._playerTargetY = y;
  }

  // ── Cleanup ─────────────────────────────────────────────────────

  destroy(fromScene?: boolean): void {
    this.bodyGraphics.destroy();
    this.coreGraphics.destroy();
    this.coreGlowGraphics.destroy();
    this.explosionGraphics.destroy();
    this._flinchFlashGraphics.destroy();
    this._destroyResistedTag();
    this.healthBarGraphics.destroy();
    if (this._pulseWaveGraphics) {
      this._pulseWaveGraphics.destroy();
    }
    // Scene-level per-hit impact flashes are NOT display-list children of
    // this container — destroy them explicitly and empty the registry so
    // SHUTDOWN/stop→restart leaks nothing (AH-0MUZMTTPE0074X59).
    for (const flash of this._hitEffects) flash.destroy();
    this._hitEffects.length = 0;
    // Scene-level particle Graphics are NOT display-list children —
    // destroy them explicitly so SHUTDOWN/stop→restart leaks nothing.
    for (const handle of this.explosionHandles) handle.destroy();
    this.explosionHandles.length = 0;
    super.destroy(fromScene);
  }
}
