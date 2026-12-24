import { afterEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { bootScene, BootedGame } from '../test/gameHarness';
import * as effectsModule from '../audio/effects';
import {
  colorToHSL,
  EXPLOSION_HUE_JITTER_DEG,
  resolvePatterns,
  scaledCount,
} from '../vfx/explosionParticles';
import { GAME_HEIGHT, GAME_WIDTH } from '../core/constants';
import {
  buildVFormationOffsets,
  SCOUT_ADVANCE_CUE_DURATION,
  SCOUT_BULLET_COLOR,
  SCOUT_BULLET_SPEED,
  SCOUT_COLOR,
  SCOUT_FIRE_INTERVAL,
  SCOUT_MOVEMENT_PATH,
  SCOUT_SIZE,
  SCOUT_WEAVE_AMPLITUDE_X_PX,
  Scout,
  type ScoutConfig,
  type FormationOffset,
} from './Scout';
import {
  SWOOP_PEAK_Y_PX,
  advanceMovementPath,
  createMovementPathRun,
} from '../scenes/core/movementPaths';
import { ENEMY_MOVEMENT_REGISTRY } from '../scenes/core/enemyMovement';
import { createSeededRng } from '../core/rng';

/** Minimal scene that only constructs Scouts (no scene logic needed). */
class HarnessScene extends Phaser.Scene {
  constructor() {
    super('HarnessScene');
  }
}

describe('buildVFormationOffsets (GDD §4.1 V-formation geometry)', () => {
  it('returns no offsets for a zero/empty formation', () => {
    expect(buildVFormationOffsets(0)).toEqual([]);
    expect(buildVFormationOffsets(-3)).toEqual([]);
  });

  it('produces the requested number of scouts', () => {
    expect(buildVFormationOffsets(6).length).toBe(6);
    expect(buildVFormationOffsets(10).length).toBe(10);
  });

  it('builds a symmetric V: row 0 has one scout, each row widens by one', () => {
    const offsets = buildVFormationOffsets(6);
    const rows = new Map<number, number>();
    for (const o of offsets) {
      rows.set(o.row, (rows.get(o.row) ?? 0) + 1);
    }
    expect(rows.get(0)).toBe(1);
    expect(rows.get(1)).toBe(2);
    expect(rows.get(2)).toBe(3);
  });

  it('spreads wings symmetrically around the apex column', () => {
    const offsets = buildVFormationOffsets(6);
    const colsByRow = new Map<number, number[]>();
    for (const o of offsets) {
      rows(colsByRow, o.row, o.col);
    }
    for (const cols of colsByRow.values()) {
      const sorted = [...cols].sort((a, b) => a - b);
      // Each row's columns are mirror-symmetric: -k..+k spaced by 2.
      expect(sorted[0] + sorted[sorted.length - 1]).toBe(0);
    }
  });
});

function rows(map: Map<number, number[]>, key: number, value: number): void {
  const bucket = map.get(key) ?? [];
  bucket.push(value);
  map.set(key, bucket);
}

describe('Scout entity (visuals, firing, destruction)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.clearAllMocks();
  });

  function makeScout(
    x: number,
    y: number,
    offset: FormationOffset = { row: 0, col: 0 },
  ): Scout {
    const scene = booted!.scene;
    return new Scout(scene, { x, y, formationOffset: offset });
  }

  it('renders a visible green body and starts alive', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = makeScout(100, 100);

    expect(scout.alive).toBe(true);
    expect(scout.bodyVisible).toBe(true);
    expect(SCOUT_COLOR).toBe(0x00ff00); // neon green per GDD §4.1
  });

  it('strokes the chevron with the GDD green style applied AFTER the buffer clear (browser render regression)', async () => {
    // Graphics is command-buffered: `clear()` wipes any styles queued
    // before it (re-applying only the default white 1px stroke). The
    // original code called `lineStyle()` before `clear()`, so in a real
    // browser the chevrons were stroked with the default style and
    // rendered invisible — the operator saw buttons but no scouts, with
    // no console error (headless tests cannot see pixels, so the suite
    // stayed green). Assert the effective stroke for the body path is
    // SCOUT_COLOR at width 2, i.e. queued AFTER the last clear.
    // Phaser Graphics command ids (src/gameobjects/graphics/Commands.js).
    const LINE_STYLE = 6;
    const STROKE_PATH = 9;

    booted = await bootScene([HarnessScene]);
    const scout = makeScout(100, 100);

    // The body is the drawn silhouette layer, whose buffer contains a stroked
    // path (the explosion layer's buffer is empty until a destruction). It is
    // also the bake source of the rendered body sprite (AH-0MW2IRYAH0055WCN).
    const body = scout.bodyLayers.find((layer) =>
      layer.commandBuffer.includes(STROKE_PATH),
    );
    expect(body, 'expected a body layer with a stroked path').toBeDefined();

    const buf: number[] = body!.commandBuffer as number[];
    const strokeIdx = buf.lastIndexOf(STROKE_PATH);
    let lineStyleIdx = -1;
    for (let i = strokeIdx - 1; i >= 0; i--) {
      if (buf[i] === LINE_STYLE) {
        lineStyleIdx = i;
        break;
      }
    }
    expect(lineStyleIdx).toBeGreaterThanOrEqual(0);
    // LINE_STYLE layout: [id, lineWidth, color, alpha].
    expect(buf[lineStyleIdx + 1]).toBe(2);
    expect(buf[lineStyleIdx + 2]).toBe(SCOUT_COLOR);
  });

  it('fires an aimed bullet only when enabled, after BOTH the interval and the advance-cue tell', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = makeScout(100, 100);
    const t0 = 1_000_000;

    // Disabled — never fires.
    scout.shootEnabled = false;
    expect(scout.tryFireAimedBullet(t0)).toBeNull();

    // Enabled — the first eligible call starts the ≥ 500 ms advance-cue
    // tell (GDD §7.3) and returns no bullet yet.
    scout.shootEnabled = true;
    expect(scout.tryFireAimedBullet(t0)).toBeNull();
    expect(scout.isTelling).toBe(true);

    // Still inside the tell window — no shot.
    expect(scout.tryFireAimedBullet(t0 + SCOUT_ADVANCE_CUE_DURATION - 1)).toBeNull();
    expect(scout.isTelling).toBe(true);

    // Tell completed — the shot fires with the expected bullet colour.
    const bullet = scout.tryFireAimedBullet(t0 + SCOUT_ADVANCE_CUE_DURATION);
    expect(bullet).not.toBeNull();
    expect(bullet!.color).toBe(SCOUT_BULLET_COLOR);
    expect(scout.isTelling).toBe(false);

    // Within the fire interval — refuses to fire again.
    expect(scout.tryFireAimedBullet(
      t0 + SCOUT_ADVANCE_CUE_DURATION + SCOUT_FIRE_INTERVAL - 1,
    )).toBeNull();

    // After the interval the cycle restarts with a fresh tell, then fires.
    expect(scout.tryFireAimedBullet(
      t0 + SCOUT_ADVANCE_CUE_DURATION + SCOUT_FIRE_INTERVAL + 1,
    )).toBeNull();
    expect(scout.tryFireAimedBullet(
      t0 + SCOUT_ADVANCE_CUE_DURATION * 2 + SCOUT_FIRE_INTERVAL + 1,
    )).not.toBeNull();
  });

  it('aims bullets at the configured target position (non-aware: direct aim)', async () => {
    booted = await bootScene([HarnessScene]);
    const scene = booted.scene;
    // Scout on the left; target default is bottom-centre of the screen.
    // `wrapAware: false` pins the pre-wrap direct aim (AH-0MVKXBTNJ003F1TC):
    // the target stands in for the player, not the seam-aware path.
    const scout = new Scout(scene, {
      x: 100,
      y: 200,
      formationOffset: { row: 0, col: 0 },
      wrapAware: false,
    });
    const target = scout.aimTarget;

    scout.shootEnabled = true;
    // First eligible call starts the tell; the shot fires after the cue.
    expect(scout.tryFireAimedBullet(1_000_000)).toBeNull();
    const bullet = scout.tryFireAimedBullet(1_000_000 + SCOUT_ADVANCE_CUE_DURATION)!;

    const dist = Math.sqrt(
      (target.x - scout.x) ** 2 + (target.y - scout.y) ** 2,
    );
    const expectedVx = ((target.x - scout.x) / dist) * SCOUT_BULLET_SPEED;
    const expectedVy = ((target.y - scout.y) / dist) * SCOUT_BULLET_SPEED;

    expect(bullet.vx).toBeCloseTo(expectedVx, 5);
    expect(bullet.vy).toBeCloseTo(expectedVy, 5);
    // Scout below-left of target ⇒ the shot travels down and to the right.
    expect(bullet.vy).toBeGreaterThan(0);
    expect(bullet.vx).toBeGreaterThan(0);
  });

  it('fires the Scout/Invader pellet identity: bullet + launch pop + animated redraw (AH-0MV822CQL005R4MM)', async () => {
    booted = await bootScene([HarnessScene]);
    const scene = booted.scene;
    const scout = makeScout(100, 200);

    scout.shootEnabled = true;
    scout.tryFireAimedBullet(1_000_000); // tell
    const graphicsBefore = scene.children.list.filter(
      (c): c is Phaser.GameObjects.Graphics =>
        c instanceof Phaser.GameObjects.Graphics,
    ).length;
    const bullet = scout.tryFireAimedBullet(
      1_000_000 + SCOUT_ADVANCE_CUE_DURATION,
    )!;

    // The bullet is a cached-texture image (AH-0MW2DAY2L004QSKF), so the
    // only new Graphics is the launch pop — the enemy-side fire VFX, spawned
    // from this shared fire seam.
    const graphicsAfter = scene.children.list.filter(
      (c): c is Phaser.GameObjects.Graphics =>
        c instanceof Phaser.GameObjects.Graphics,
    ).length;
    expect(graphicsAfter).toBe(graphicsBefore + 1);

    expect(bullet.color).toBe(SCOUT_BULLET_COLOR);
    // The pellet identity is animated — the faint pulse redraws each frame
    // through the shared bullet lifecycle (`bullet.redraw`).
    expect(bullet.redraw).toBeTypeOf('function');
    // The scalloped pellet flies nose-first toward the aim target.
    const heading = Math.atan2(bullet.vy, bullet.vx);
    expect(bullet.graphics.rotation).toBeCloseTo(heading, 5);
  });

  it('destroySelf hides the body and plays an explosion (no-op when already destroyed)', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = makeScout(100, 100);

    scout.destroySelf();
    expect(scout.alive).toBe(false);
    expect(scout.bodyVisible).toBe(false);

    // Destroying twice is harmless.
    expect(() => scout.destroySelf()).not.toThrow();
  });

  it('destruction spawns a particle burst tinted around SCOUT_COLOR (AC1)', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = makeScout(100, 100);
    expect(scout.getExplosionHandles().length).toBe(0);

    scout.destroySelf();

    const handles = scout.getExplosionHandles();
    expect(handles.length).toBe(1);
    expect(handles[0].patterns).toEqual(resolvePatterns('scout'));
    expect(handles[0].totalCount).toBe(scaledCount(SCOUT_SIZE));

    // Colours are jittered around the scout's neon green.
    const base = colorToHSL(SCOUT_COLOR);
    for (const p of handles[0].particles.filter((q) => q.zone === 'lobe')) {
      const hsl = colorToHSL(p.color);
      let delta = Math.abs(hsl.h - base.h) % 360;
      if (delta > 180) delta = 360 - delta;
      // +0.5° allows for hex↔HSL round-trip precision at the jitter edge.
      // Lobe/ember particles keep the entity hue; the warm core layer is
      // warm-palette by design (AH-0MVJ8TB610098DSY AC3).
      expect(delta).toBeLessThanOrEqual(EXPLOSION_HUE_JITTER_DEG + 0.5);
    }
  });

  it('destroy() tears down live particle handles (SHUTDOWN leak guard, AC4)', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = makeScout(100, 100);
    scout.destroySelf();
    const handle = scout.getExplosionHandles()[0];
    expect(handle.alive).toBe(true);

    // Entity destroy() (the scene SHUTDOWN path) must destroy the
    // scene-level particle Graphics, not just the container children.
    scout.destroy(true);
    expect(handle.alive).toBe(false);
    expect(scout.getExplosionHandles()).toHaveLength(0);
  });

  it('destruction plays NO entity-level sound — the base scene owns playDestructionSound (no double-play)', async () => {
    booted = await bootScene([HarnessScene]);
    vi.spyOn(effectsModule, 'playDestructionSound');

    const scout = makeScout(100, 100);
    scout.destroySelf();

    // The entity's explosion path must stay silent: GymFormationScene
    // .explodeRandom() plays playDestructionSound() exactly once per
    // destruction (design doc §7). An entity call here would double-play.
    expect(effectsModule.playDestructionSound).not.toHaveBeenCalled();
  });

  it('plays the advance cue and fire sound back-to-back at tell start — no gap between cue and shot sound', async () => {
    booted = await bootScene([HarnessScene]);
    vi.spyOn(effectsModule, 'playScoutAdvanceCue');
    vi.spyOn(effectsModule, 'playScoutFireSound');

    const scout = makeScout(100, 100);
    const t0 = 1_000_000;
    scout.shootEnabled = true;

    // Tell starts: the advance cue and fire sound both play back-to-back.
    expect(scout.tryFireAimedBullet(t0)).toBeNull();
    expect(effectsModule.playScoutAdvanceCue).toHaveBeenCalledTimes(1);
    expect(effectsModule.playScoutFireSound).toHaveBeenCalledTimes(1);

    // Ordering: the advance cue was called before the fire sound.
    const cueOrder = vi.mocked(effectsModule.playScoutAdvanceCue).mock
      .invocationCallOrder[0];
    const fireOrder = vi.mocked(effectsModule.playScoutFireSound).mock
      .invocationCallOrder[0];
    expect(cueOrder).toBeLessThan(fireOrder);

    // Still telling one millisecond before the cue completes — no shot.
    expect(scout.tryFireAimedBullet(t0 + SCOUT_ADVANCE_CUE_DURATION - 1)).toBeNull();
    // Counts unchanged: both sounds were already played at tell start.
    expect(effectsModule.playScoutAdvanceCue).toHaveBeenCalledTimes(1);
    expect(effectsModule.playScoutFireSound).toHaveBeenCalledTimes(1);

    // Tell completes: the shot fires, NO additional audio (both sounds
    // were already played at tell start, back-to-back, no gap).
    expect(scout.tryFireAimedBullet(t0 + SCOUT_ADVANCE_CUE_DURATION)).not.toBeNull();
    expect(effectsModule.playScoutFireSound).toHaveBeenCalledTimes(1);
    expect(effectsModule.playScoutAdvanceCue).toHaveBeenCalledTimes(1);

    // A second cycle repeats the pattern exactly (one cue, one fire sound).
    const t1 = t0 + SCOUT_ADVANCE_CUE_DURATION + SCOUT_FIRE_INTERVAL;
    expect(scout.tryFireAimedBullet(t1)).toBeNull();
    expect(scout.tryFireAimedBullet(t1 + SCOUT_ADVANCE_CUE_DURATION)).not.toBeNull();
    expect(effectsModule.playScoutAdvanceCue).toHaveBeenCalledTimes(2);
    expect(effectsModule.playScoutFireSound).toHaveBeenCalledTimes(2);
  });

  it('disabling shoot mode mid-tell resets the tell so a re-enable starts a fresh cycle', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = makeScout(100, 100);
    const t0 = 1_000_000;

    scout.shootEnabled = true;
    expect(scout.tryFireAimedBullet(t0)).toBeNull(); // tell starts
    expect(scout.isTelling).toBe(true);

    // Toggle off mid-tell → tell state cleared.
    scout.shootEnabled = false;
    expect(scout.isTelling).toBe(false);

    // Re-enable → a fresh tell cycle begins from the new time base.
    const t1 = t0 + 500_000;
    scout.shootEnabled = true;
    expect(scout.tryFireAimedBullet(t1)).toBeNull();
    expect(scout.isTelling).toBe(true);
    expect(scout.tryFireAimedBullet(t1 + SCOUT_ADVANCE_CUE_DURATION)).not.toBeNull();
  });

  it('scouts pass freely through each other — overlapping scouts neither repel nor separate (GDD §2.6)', async () => {
    booted = await bootScene([HarnessScene]);
    const left = new Scout(booted.scene, {
      x: 480,
      y: 270,
      formationOffset: { row: 0, col: 0 },
    });
    const right = new Scout(booted.scene, {
      x: 480,
      y: 270,
      formationOffset: { row: 0, col: 0 },
    });

    left.applyFormationPosition(480, 270, 0.016, 26, 22);
    right.applyFormationPosition(480, 270, 0.016, 26, 22);

    // A collision system would push overlapping bodies apart (by at least
    // one full body width). Here the scouts stay co-located: y is exact
    // (the weave is lateral — amplitudeY 0 — and no swoop sortie has begun
    // within 16 ms), x differs only by each scout's independent weave
    // offset (bounded by the weave amplitude, SCOUT_WEAVE_AMPLITUDE_X_PX).
    expect(left.alive).toBe(true);
    expect(right.alive).toBe(true);
    expect(left.y).toBe(270);
    expect(right.y).toBe(270);
    expect(Math.abs(left.x - right.x)).toBeLessThanOrEqual(
      2 * SCOUT_WEAVE_AMPLITUDE_X_PX + 1e-6,
    );
  });

  it('firing is unaffected by headless audio — audio helpers are safe no-ops without an AudioContext', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = makeScout(100, 100);
    const t0 = 1_000_000;

    scout.shootEnabled = true;
    // No AudioContext exists in the headless harness; starting the tell
    // and firing must not throw and must still produce a bullet.
    expect(() => scout.tryFireAimedBullet(t0)).not.toThrow();
    expect(() => scout.tryFireAimedBullet(t0 + SCOUT_ADVANCE_CUE_DURATION)).not.toThrow();
    expect(scout.tryFireAimedBullet(t0 + SCOUT_ADVANCE_CUE_DURATION)).toBeNull(); // within interval
  });

  it('setAimTarget retargets aimed shots to the player’s live position (replacing the stand-in)', async () => {
    booted = await bootScene([HarnessScene]);
    // `wrapAware: false` keeps this assertion about the live retarget on the
    // direct path; the seam-aware counterparts live in the dedicated
    // wrap-aware-aim tests below (AH-0MVKXBTNJ003F1TC).
    const scout = new Scout(booted.scene, {
      x: 100,
      y: 200,
      formationOffset: { row: 0, col: 0 },
      wrapAware: false,
    });

    // Default aim is the bottom-centre stand-in.
    const standIn = scout.aimTarget;
    expect(standIn.x).toBe(GAME_WIDTH / 2);
    expect(standIn.y).toBe(GAME_HEIGHT - 40);

    // Live player position (top-right of the scout): the shot must now
    // travel toward the player, not the stand-in.
    scout.setAimTarget(700, 120);
    const live = scout.aimTarget;
    expect(live.x).toBe(700);
    expect(live.y).toBe(120);

    scout.shootEnabled = true;
    expect(scout.tryFireAimedBullet(1_000_000)).toBeNull(); // tell
    const bullet = scout.tryFireAimedBullet(1_000_000 + SCOUT_ADVANCE_CUE_DURATION)!;

    const dist = Math.sqrt((live.x - scout.x) ** 2 + (live.y - scout.y) ** 2);
    const expectedVx = ((live.x - scout.x) / dist) * SCOUT_BULLET_SPEED;
    const expectedVy = ((live.y - scout.y) / dist) * SCOUT_BULLET_SPEED;
    expect(bullet.vx).toBeCloseTo(expectedVx, 5);
    expect(bullet.vy).toBeCloseTo(expectedVy, 5);

    // The shot flies up-and-right towards the player — the opposite arc
    // of the bottom-centre stand-in (which would fly down-and-right).
    expect(bullet.vy).toBeLessThan(0);
    expect(bullet.vx).toBeGreaterThan(0);
  });

  // ── Seam-aware aim (AH-0MVKXBTNJ003F1TC, parent AH-0MV9G3DZ9003P7P8) ──

  it('aims a wrap-aware scout along the shortest wrapped path by default (left edge → right edge)', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = new Scout(booted.scene, {
      x: 100,
      y: 270,
      formationOffset: { row: 0, col: 0 },
    });
    // Seam-awareness is the default: an absent config resolves to `true`.
    expect(scout.wrapAware).toBe(true);

    scout.setAimTarget(900, 270);
    scout.shootEnabled = true;
    // The tell gates still apply before the wrapped shot fires.
    expect(scout.tryFireAimedBullet(1_000_000)).toBeNull();
    const bullet = scout.tryFireAimedBullet(1_000_000 + SCOUT_ADVANCE_CUE_DURATION)!;

    // 900 − 100 = 800 px > GAME_WIDTH / 2, so the shortest route is 160 px to
    // the left — the shot leaves the LEFT edge and arrives from the right
    // (the long direct line would fly right instead).
    expect(bullet.vx).toBeCloseTo(-SCOUT_BULLET_SPEED, 6);
    expect(bullet.vy).toBeCloseTo(0, 6);
  });

  it('wraps the aim across the vertical seam (top edge → bottom edge)', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = new Scout(booted.scene, {
      x: 480,
      y: 50,
      formationOffset: { row: 0, col: 0 },
    });

    scout.setAimTarget(480, 500);
    scout.shootEnabled = true;
    expect(scout.tryFireAimedBullet(2_000_000)).toBeNull(); // tell
    const bullet = scout.tryFireAimedBullet(2_000_000 + SCOUT_ADVANCE_CUE_DURATION)!;

    // 500 − 50 = 450 px > GAME_HEIGHT / 2, so the shortest route is 90 px up.
    expect(bullet.vy).toBeCloseTo(-SCOUT_BULLET_SPEED, 6);
    expect(bullet.vx).toBeCloseTo(0, 6);
  });

  it('keeps the direct aim mid-arena for a wrap-aware scout (no behaviour change)', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = new Scout(booted.scene, {
      x: 400,
      y: 270,
      formationOffset: { row: 0, col: 0 },
    });

    scout.setAimTarget(500, 300);
    scout.shootEnabled = true;
    expect(scout.tryFireAimedBullet(3_000_000)).toBeNull(); // tell
    const bullet = scout.tryFireAimedBullet(3_000_000 + SCOUT_ADVANCE_CUE_DURATION)!;

    const dist = Math.hypot(100, 30);
    expect(bullet.vx).toBeCloseTo((100 / dist) * SCOUT_BULLET_SPEED, 6);
    expect(bullet.vy).toBeCloseTo((30 / dist) * SCOUT_BULLET_SPEED, 6);
  });

  it('keeps the direct aim for a non-aware scout in identical seam geometry', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = new Scout(booted.scene, {
      x: 100,
      y: 270,
      formationOffset: { row: 0, col: 0 },
      wrapAware: false,
    });
    expect(scout.wrapAware).toBe(false);

    scout.setAimTarget(900, 270);
    scout.shootEnabled = true;
    expect(scout.tryFireAimedBullet(4_000_000)).toBeNull(); // tell
    const bullet = scout.tryFireAimedBullet(4_000_000 + SCOUT_ADVANCE_CUE_DURATION)!;

    // Not wrap-aware: the shot flies the long 800 px line straight right,
    // never crossing the seam.
    expect(bullet.vx).toBeCloseTo(SCOUT_BULLET_SPEED, 6);
    expect(bullet.vy).toBeCloseTo(0, 6);
  });

  // ── Shot probability gate (AH-0MU0F1T2H003B4K0) ─────────────────

  it('fires when the injected roll succeeds (tell then shot)', async () => {
    booted = await bootScene([HarnessScene]);
    const success = new Scout(booted.scene, {
      x: 100, y: 100, formationOffset: { row: 0, col: 0 },
      shotProbability: 0.25, rng: () => 0.1,
    });
    success.shootEnabled = true;
    const t0 = 1_000_000;
    expect(success.tryFireAimedBullet(t0)).toBeNull(); // tell starts
    expect(success.isTelling).toBe(true);
    expect(success.tryFireAimedBullet(t0 + SCOUT_ADVANCE_CUE_DURATION)).not.toBeNull();
  });

  it('a failed roll consumes the cycle and never starts a tell (no cue with no shot)', async () => {
    booted = await bootScene([HarnessScene]);
    const skip = new Scout(booted.scene, {
      x: 100, y: 100, formationOffset: { row: 0, col: 0 },
      shotProbability: 0.25, rng: () => 0.9,
    });
    const cue = vi.spyOn(effectsModule, 'playScoutAdvanceCue');
    skip.shootEnabled = true;
    const t0 = 1_000_000;
    expect(skip.tryFireAimedBullet(t0)).toBeNull();
    expect(skip.isTelling).toBe(false);
    expect(cue).not.toHaveBeenCalled();

    // Cycle consumed: within the same interval nothing happens...
    expect(skip.tryFireAimedBullet(t0 + SCOUT_FIRE_INTERVAL - 1)).toBeNull();
    // ...and the next elapsed cycle rolls again (forced failure again).
    expect(skip.tryFireAimedBullet(t0 + SCOUT_FIRE_INTERVAL)).toBeNull();
    expect(skip.isTelling).toBe(false);
  });

  it('defaults shotProbability to 1.0 when omitted and always fires', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = makeScout(100, 100);
    scout.shootEnabled = true;
    const t0 = 1_000_000;
    // Math.random() ∈ [0, 1), so rng() < 1.0 is always true.
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.999999);
    expect(scout.tryFireAimedBullet(t0)).toBeNull(); // tell
    expect(scout.isTelling).toBe(true);
    expect(scout.tryFireAimedBullet(t0 + SCOUT_ADVANCE_CUE_DURATION)).not.toBeNull();
    spy.mockRestore();
  });
});

// ── Shared movement path: weave + swoop (AH-0MXCE2E58004JS1U) ───────

describe('Scout shared movement path — weave + swoop sortie (AH-0MXCE2E58004JS1U)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  /** A Scout seeded identically so its path is reproducible. */
  function seededScout(
    seed: number,
    extra: Partial<ScoutConfig> = {},
  ): Scout {
    return new Scout(booted!.scene, {
      x: 100,
      y: 100,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(seed),
      ...extra,
    });
  }

  it('rides the shared movement path, not a local movement component', async () => {
    booted = await bootScene([HarnessScene]);
    const before = ENEMY_MOVEMENT_REGISTRY.size;

    const scout = seededScout(7);

    // No local component registration (the old scout-wiggle default is gone)
    // and no formation-seam override: the motion is the shared path run.
    expect(scout.movementId).toBe(null);
    expect(ENEMY_MOVEMENT_REGISTRY.size).toBe(before);
    expect(
      Object.prototype.hasOwnProperty.call(Scout.prototype, 'applyFormationPosition'),
    ).toBe(false);
    expect(scout.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'weave',
      'swoop',
    ]);
    scout.destroy();
  });

  it('matches the shared weave + swoop step functions tick-for-tick (no divergent copy)', async () => {
    booted = await bootScene([HarnessScene]);
    const DT = 0.05;

    const scout = seededScout(21);
    // The reference run is built from the same seeded stream through the
    // shared vocabulary — the Scout's motion may only come from that seam.
    const reference = createMovementPathRun(
      SCOUT_MOVEMENT_PATH,
      createSeededRng(21),
    );

    for (let frame = 0; frame < 400; frame++) {
      const got = advanceMovementPath(scout.movementPathRun, DT);
      const expected = advanceMovementPath(reference, DT);
      expect(got.x, `x frame ${frame}`).toBeCloseTo(expected.x, 10);
      expect(got.y, `y frame ${frame}`).toBeCloseTo(expected.y, 10);
    }
    scout.destroy();
  });

  it('traces a visibly distinct path from plain driftX: weave oscillation plus a swoop sortie', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = seededScout(3);
    const run = scout.movementPathRun!;
    const DT = 1 / 60;
    // 12 s covers the largest seeded idle gap (8 s) plus the 0.9 s sortie.
    const frames = Math.round(12 / DT);

    let maxAbsX = 0;
    let maxAbsY = 0;
    let sortieBeyondWeave = false;
    let weaveWithinAmplitude = true;
    for (let frame = 0; frame < frames; frame++) {
      const off = advanceMovementPath(run, DT);
      maxAbsX = Math.max(maxAbsX, Math.abs(off.x));
      maxAbsY = Math.max(maxAbsY, Math.abs(off.y));
      if (Math.abs(off.x) > SCOUT_WEAVE_AMPLITUDE_X_PX + 1) sortieBeyondWeave = true;
      // While no sortie is active the offset is the weave alone: lateral
      // only, bounded by the subtle amplitude.
      if (Math.abs(off.y) === 0 && Math.abs(off.x) > SCOUT_WEAVE_AMPLITUDE_X_PX) {
        weaveWithinAmplitude = false;
      }
    }

    // Weave: lateral travel exceeds a negligible wiggle (plain driftX would
    // leave the whole path offset at zero).
    expect(maxAbsX).toBeGreaterThan(SCOUT_WEAVE_AMPLITUDE_X_PX * 0.9);
    // Swoop: the periodic sortie breaks away beyond the weave on both axes
    // (the weave is lateral only — amplitudeY 0 — so y travel proves the
    // swoop). A weave-only path fails this.
    expect(sortieBeyondWeave).toBe(true);
    expect(maxAbsY).toBeGreaterThan(SWOOP_PEAK_Y_PX * 0.8);
    // The idle weave stays within its subtle bound on x.
    expect(weaveWithinAmplitude).toBe(true);
    scout.destroy();
  });

  it('eases a completed swoop sortie back to the slot and mirrors the next one', async () => {
    booted = await bootScene([HarnessScene]);
    const scout = seededScout(5);
    const run = scout.movementPathRun!;
    const DT = 1 / 60;

    const peaks: number[] = [];
    let sortieActive = false;
    let sortiePeak = 0;
    let idleAfterActive = false;
    for (let frame = 0; frame < 60 * 30 && peaks.length < 2; frame++) {
      const off = advanceMovementPath(run, DT);
      if (Math.abs(off.y) > 1e-6) {
        // A sortie is in flight: y is non-zero and its peak x drives the side.
        sortieActive = true;
        if (Math.abs(off.x) > Math.abs(sortiePeak)) sortiePeak = off.x;
      } else if (sortieActive) {
        // The arc ended exactly back on the slot: vertical offset is zero and
        // the lateral offset is back inside the idle weave bound.
        idleAfterActive = true;
        peaks.push(sortiePeak);
        sortieActive = false;
        sortiePeak = 0;
        expect(Math.abs(off.x)).toBeLessThanOrEqual(SCOUT_WEAVE_AMPLITUDE_X_PX + 1e-6);
      }
    }

    // Two complete sorties ran; the shared swoop flips sides after each.
    expect(idleAfterActive).toBe(true);
    expect(peaks.length).toBe(2);
    expect(Math.sign(peaks[0])).toBe(-Math.sign(peaks[1]));
    scout.destroy();
  });

  it('is deterministic: identically seeded Scouts replay identical paths, different seeds diverge', async () => {
    booted = await bootScene([HarnessScene]);
    const DT = 1 / 60;
    const a = seededScout(99);
    const b = seededScout(99);
    const c = seededScout(100);

    let diverged = false;
    for (let frame = 0; frame < 600; frame++) {
      const offA = advanceMovementPath(a.movementPathRun, DT);
      const ax = offA.x;
      const ay = offA.y;
      const offB = advanceMovementPath(b.movementPathRun, DT);
      const offC = advanceMovementPath(c.movementPathRun, DT);
      expect(offB.x, `x frame ${frame}`).toBeCloseTo(ax, 10);
      expect(offB.y, `y frame ${frame}`).toBeCloseTo(ay, 10);
      if (Math.abs(offC.x - ax) > 1e-9 || Math.abs(offC.y - ay) > 1e-9) {
        diverged = true;
      }
    }
    expect(diverged).toBe(true);
    a.destroy();
    b.destroy();
    c.destroy();
  });

  it('accepts an explicit movementPath override (default spec is replaceable)', async () => {
    booted = await bootScene([HarnessScene]);
    const zero = seededScout(13, { movementPath: [] });
    expect(zero.movementPathRun?.entries).toEqual([]);
    const off = advanceMovementPath(zero.movementPathRun, 0.5);
    expect(off.x).toBe(0);
    expect(off.y).toBe(0);
    zero.destroy();

    const custom = seededScout(13, { movementPath: { id: 'weave' } });
    expect(custom.movementPathRun?.entries.map((entry) => entry.id)).toEqual(['weave']);
    custom.destroy();
  });
});