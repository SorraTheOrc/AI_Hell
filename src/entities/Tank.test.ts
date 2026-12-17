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
import {
  TANK_BULLET_COLOR,
  TANK_BULLET_SPEED,
  TANK_BURST_COUNT,
  TANK_COLOR,
  TANK_FIRE_INTERVAL,
  TANK_MOVEMENT_PATH,
  TANK_SIZE,
  TANK_STRAFE_DESCEND_PX,
  TANK_STRAFE_TRAVERSE_PX,
  Tank,
  type TankConfig,
  type FormationOffset,
} from './Tank';
import {
  advanceMovementPath,
  createMovementPathRun,
} from '../scenes/core/movementPaths';
import { ENEMY_MOVEMENT_REGISTRY } from '../scenes/core/enemyMovement';
import { createSeededRng } from '../core/rng';

/** Minimal scene that only constructs Tank entities (no scene logic needed). */
class HarnessScene extends Phaser.Scene {
  constructor() {
    super('HarnessScene');
  }
}

describe('Tank entity (E3 tank, GDD §4.1 — direction-agnostic radial burst)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.clearAllMocks();
  });

  function makeTank(
    x: number,
    y: number,
    offset: FormationOffset = { row: 0, col: 0 },
  ): Tank {
    const scene = booted!.scene;
    return new Tank(scene, { x, y, formationOffset: offset });
  }

  it('renders a visible orange body and starts alive', async () => {
    booted = await bootScene([HarnessScene]);
    const tank = makeTank(100, 100);

    expect(tank.alive).toBe(true);
    expect(TANK_COLOR).toBe(0xff6600); // neon orange per GDD §4.1
  });

  it('strokes the hexagon with TANK_COLOR applied AFTER the buffer clear (browser render regression, AH-0MTVYBL2L0085G6G)', async () => {
    // Graphics is command-buffered: clear() wipes any styles queued before it.
    // The tank's outer hexagon had no lineStyle() queued after clear(), so in
    // a real browser it inherited Phaser's module-global leftover stroke tint
    // instead of the tank colour — the first-rendered tank changed colour with
    // unrelated redraws (e.g. the player's per-frame thrust flames) and the
    // "wrong" tank moved to the next alive one on destruction. Assert the
    // hexagon's effective stroke is TANK_COLOR, i.e. queued after the last
    // clear. Phaser Graphics command ids (src/gameobjects/graphics/Commands.js).
    const LINE_STYLE = 6;
    const STROKE_PATH = 9;

    booted = await bootScene([HarnessScene]);
    const tank = makeTank(100, 100);

    // The body is the drawn silhouette layer, whose buffer contains a stroked
    // path (the explosion layer's buffer is empty until a destruction). It is
    // also the bake source of the rendered body sprite (AH-0MW2IRYAH0055WCN).
    const body = tank.bodyLayers.find((layer) =>
      layer.commandBuffer.includes(STROKE_PATH),
    );
    expect(body, 'expected a body layer with a stroked path').toBeDefined();

    const buf: number[] = body!.commandBuffer as number[];
    const firstStrokeIdx = buf.indexOf(STROKE_PATH);
    let lineStyleIdx = -1;
    for (let i = firstStrokeIdx - 1; i >= 0; i--) {
      if (buf[i] === LINE_STYLE) {
        lineStyleIdx = i;
        break;
      }
    }
    expect(
      lineStyleIdx,
      'outer hexagon stroked with no explicit lineStyle after clear()',
    ).toBeGreaterThanOrEqual(0);
    // LINE_STYLE layout: [id, lineWidth, color, alpha].
    expect(buf[lineStyleIdx + 1]).toBe(2.5);
    expect(buf[lineStyleIdx + 2]).toBe(TANK_COLOR);
  });

  it('AC2 — fires a full-circle radial burst with evenly spaced directions (direction-agnostic)', async () => {
    booted = await bootScene([HarnessScene]);
    const tank = makeTank(240, 300);
    const t0 = 1_000_000;

    tank.shootEnabled = true;
    const bullets = tank.tryFireRadialBurst(t0);
    expect(bullets).toHaveLength(TANK_BURST_COUNT);

    // All bullets travel at the configured speed in a perfectly symmetric
    // full-circle spread: no direction is privileged (direction-agnostic).
    const angles = bullets.map((b) => {
      const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      expect(speed).toBeCloseTo(TANK_BULLET_SPEED, 5);
      return Math.atan2(b.vy, b.vx);
    });

    // Every direction gets exactly one bullet: angles are spread over the
    // full 2π and the spacing between neighbours is uniform.
    const sorted = [...angles].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i] - sorted[i - 1];
      expect(gap).toBeCloseTo((Math.PI * 2) / TANK_BURST_COUNT, 5);
    }
    // The circle is closed: the last gap wraps around to the first angle.
    const wrapGap = sorted[0] + Math.PI * 2 - sorted[sorted.length - 1];
    expect(wrapGap).toBeCloseTo((Math.PI * 2) / TANK_BURST_COUNT, 5);

    // The burst is symmetric — the mean direction is a zero vector (no
    // net bias toward any direction).
    const meanX = bullets.reduce((sum, b) => sum + b.vx, 0) / bullets.length;
    const meanY = bullets.reduce((sum, b) => sum + b.vy, 0) / bullets.length;
    expect(meanX).toBeCloseTo(0, 5);
    expect(meanY).toBeCloseTo(0, 5);
  });

  it('AC2 — respects the fire interval and never lets a live aim seam bias the burst', async () => {
    booted = await bootScene([HarnessScene]);
    const tank = makeTank(240, 300);
    const t0 = 1_000_000;

    tank.shootEnabled = true;
    expect(tank.tryFireRadialBurst(t0)).toHaveLength(TANK_BURST_COUNT);

    // Within the interval — refuses to fire again.
    expect(tank.tryFireRadialBurst(t0 + TANK_FIRE_INTERVAL - 1)).toHaveLength(
      0,
    );
    // After the interval — a fresh symmetric burst.
    const second = tank.tryFireRadialBurst(t0 + TANK_FIRE_INTERVAL);
    expect(second).toHaveLength(TANK_BURST_COUNT);

    // The tank exposes no live-aim seam: its burst is deliberately
    // direction-agnostic (the scene's optional setAimTarget is a no-op via
    // optional chaining).
    expect('setAimTarget' in tank).toBe(false);
  });

  it('fires the heavy-shell identity: shell shapes + one amber launch pop + animated glow (AH-0MV822DF60001EPA)', async () => {
    booted = await bootScene([HarnessScene]);
    const scene = booted.scene;
    const tank = makeTank(240, 300);

    const graphicsBefore = scene.children.list.filter(
      (c): c is Phaser.GameObjects.Graphics =>
        c instanceof Phaser.GameObjects.Graphics,
    ).length;

    tank.shootEnabled = true;
    const bullets = tank.tryFireRadialBurst(1_000_000);
    expect(bullets).toHaveLength(TANK_BURST_COUNT);

    // Bullets are cached-texture images (AH-0MW2DAY2L004QSKF), so the only
    // new Graphics is the one amber launch pop at the tank body — the
    // enemy-side fire VFX for the whole volley (one pop per burst, not per
    // shell — the burst is one fire event that already plays one cue+thump
    // pair).
    const graphicsAfter = scene.children.list.filter(
      (c): c is Phaser.GameObjects.Graphics =>
        c instanceof Phaser.GameObjects.Graphics,
    ).length;
    expect(graphicsAfter).toBe(graphicsBefore + 1);

    for (const bullet of bullets) {
      // The identity bullet carries its amber colour (the shared impact pass
      // tints the hit flash with it) and the animated-glow redraw hook.
      expect(bullet.color).toBe(TANK_BULLET_COLOR);
      expect(bullet.redraw).toBeTypeOf('function');
    }
    // Rotation is set per shell so its heavy-shell geometry (hot core, tail,
    // glow) reads nose-first along the travel direction.
    // Each heavy shell is rotated to fly nose-first along its own radial
    // heading (Phaser normalises rotation to [-π, π], so compare a normalised
    // heading for the exact-π spoke).
    for (let i = 0; i < bullets.length; i++) {
      const heading = Math.atan2(bullets[i].vy, bullets[i].vx);
      let rotation = bullets[i].graphics.rotation;
      let expected = heading;
      if (rotation - expected > Math.PI) rotation -= Math.PI * 2;
      if (rotation - expected < -Math.PI) rotation += Math.PI * 2;
      expect(rotation).toBeCloseTo(expected, 5);
    }
  });

  describe('scene-less (stale) tank — AH-0MTPLHLZ3006MOC4', () => {
    it('AC — destroySelf on a display-list-destroyed tank never throws (null-scene playExplosion guard)', async () => {
      booted = await bootScene([HarnessScene]);
      const tank = makeTank(100, 100);

      // Simulate Phaser's DisplayList.shutdown: destroys the object and sets
      // its `scene` to undefined (GameObject.destroy).  The stale object may
      // still sit in the scene's bookkeeping array with _alive === true — the
      // original crash manifested here when a player bullet hit it and
      // destroySelf → playExplosion read this.scene.tweens.
      (tank as unknown as { scene: Phaser.Scene | undefined }).scene =
        undefined;
      expect(tank.alive).toBe(true);

      expect(() => tank.destroySelf()).not.toThrow();
      expect(tank.alive).toBe(false);
    });
  });

  it('destruction spawns a radial+ring particle burst tinted around TANK_COLOR (AC1)', async () => {
    booted = await bootScene([HarnessScene]);
    const tank = makeTank(100, 100);
    expect(tank.getExplosionHandles().length).toBe(0);

    tank.destroySelf();

    const handles = tank.getExplosionHandles();
    expect(handles.length).toBe(1);
    expect(handles[0].patterns).toEqual(resolvePatterns('tank'));
    expect(handles[0].patterns).toEqual(['radial', 'ring']);
    expect(handles[0].totalCount).toBe(scaledCount(TANK_SIZE));

    const base = colorToHSL(TANK_COLOR);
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
});

describe('Tank — shot probability gate (AH-0MU0F1T2H003B4K0)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.clearAllMocks();
  });

  it('a forced-success roll produces a full radial burst when the interval elapses', async () => {
    booted = await bootScene([HarnessScene]);
    const tank = new Tank(booted.scene, {
      x: 240, y: 300, formationOffset: { row: 0, col: 0 },
      shotProbability: 0.25, rng: () => 0.1, burstCount: TANK_BURST_COUNT,
    });
    tank.shootEnabled = true;
    expect(tank.tryFireRadialBurst(1_000_000)).toHaveLength(TANK_BURST_COUNT);
  });

  it('a forced-failure roll consumes the cycle with no bullets', async () => {
    booted = await bootScene([HarnessScene]);
    const tank = new Tank(booted.scene, {
      x: 240, y: 300, formationOffset: { row: 0, col: 0 },
      shotProbability: 0.25, rng: () => 0.9, burstCount: TANK_BURST_COUNT,
    });
    tank.shootEnabled = true;
    const t0 = 1_000_000;
    expect(tank.tryFireRadialBurst(t0)).toHaveLength(0);
    expect(tank.tryFireRadialBurst(t0 + TANK_FIRE_INTERVAL - 1)).toHaveLength(0);
    // Next elapsed cycle rolls again (also forced failure).
    expect(tank.tryFireRadialBurst(t0 + TANK_FIRE_INTERVAL)).toHaveLength(0);
  });

  it('defaults shotProbability to 1.0 when omitted and always fires', async () => {
    booted = await bootScene([HarnessScene]);
    const tank = new Tank(booted.scene, {
      x: 240, y: 300, formationOffset: { row: 0, col: 0 }, burstCount: TANK_BURST_COUNT,
    });
    tank.shootEnabled = true;
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.999999);
    expect(tank.tryFireRadialBurst(1_000_000)).toHaveLength(TANK_BURST_COUNT);
    spy.mockRestore();
  });
});
// ── AC1: Tank SFX wiring (AH-0MU3VPIA900697E8) ─────────────────────

describe('Tank SFX wiring (AH-0MU3VPIA900697E8)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.clearAllMocks();
  });

  function makeTank(
    x: number,
    y: number,
  ): Tank {
    return new Tank(booted!.scene, {
      x,
      y,
      formationOffset: { row: 0, col: 0 },
    });
  }

  it('plays both playTankAdvanceCue and playTankFireSound on tryFireRadialBurst', async () => {
    booted = await bootScene([HarnessScene]);
    const advanceSpy = vi.spyOn(effectsModule, 'playTankAdvanceCue');
    const fireSpy = vi.spyOn(effectsModule, 'playTankFireSound');

    const tank = makeTank(100, 100);
    const t0 = 1_000_000;

    tank.shootEnabled = true;
    const bullets = tank.tryFireRadialBurst(t0);

    expect(bullets).toHaveLength(TANK_BURST_COUNT);
    expect(advanceSpy).toHaveBeenCalledTimes(1);
    expect(fireSpy).toHaveBeenCalledTimes(1);

    // Advance cue fires before fire sound.
    const advanceOrder = advanceSpy.mock.invocationCallOrder[0];
    const fireOrder = fireSpy.mock.invocationCallOrder[0];
    expect(advanceOrder).toBeLessThan(fireOrder);
  });

  it('plays SFX exactly once per burst cycle, not per bullet', async () => {
    booted = await bootScene([HarnessScene]);
    const advanceSpy = vi.spyOn(effectsModule, 'playTankAdvanceCue');
    const fireSpy = vi.spyOn(effectsModule, 'playTankFireSound');

    const tank = makeTank(100, 100);
    const t0 = 1_000_000;

    tank.shootEnabled = true;
    tank.tryFireRadialBurst(t0);

    // Even though TANK_BURST_COUNT bullets are spawned, SFX fires once.
    expect(advanceSpy).toHaveBeenCalledTimes(1);
    expect(fireSpy).toHaveBeenCalledTimes(1);
  });

  it('does not play SFX when shotProbability fails', async () => {
    booted = await bootScene([HarnessScene]);
    const advanceSpy = vi.spyOn(effectsModule, 'playTankAdvanceCue');
    const fireSpy = vi.spyOn(effectsModule, 'playTankFireSound');

    const tank = new Tank(booted.scene, {
      x: 100,
      y: 100,
      formationOffset: { row: 0, col: 0 },
      shotProbability: 0,
    });

    tank.shootEnabled = true;
    const bullets = tank.tryFireRadialBurst(1_000_000);

    expect(bullets).toHaveLength(0);
    expect(advanceSpy).not.toHaveBeenCalled();
    expect(fireSpy).not.toHaveBeenCalled();
  });
});

// ── Shared movement path: strafe descend-and-hold (AH-0MXCE2EP9003COUD) ──

describe('Tank shared movement path — slow strafe descend → traverse → hold (AH-0MXCE2EP9003COUD)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  /** A Tank seeded identically so its path is reproducible. */
  function seededTank(
    seed: number,
    extra: Partial<TankConfig> = {},
  ): Tank {
    return new Tank(booted!.scene, {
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

    const tank = seededTank(7);

    // No local component registration (the old tank-hold-move default is
    // gone) and no formation-seam override: the motion is the shared path run.
    expect(tank.movementId).toBe(null);
    expect(ENEMY_MOVEMENT_REGISTRY.size).toBe(before);
    expect(
      Object.prototype.hasOwnProperty.call(Tank.prototype, 'applyFormationPosition'),
    ).toBe(false);
    expect(tank.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'strafe',
    ]);
    tank.destroy();
  });

  it('matches the shared strafe step function tick-for-tick (no divergent copy)', async () => {
    booted = await bootScene([HarnessScene]);
    const DT = 0.05;

    const tank = seededTank(21);
    // The reference run is built from the same seeded stream through the
    // shared vocabulary — the Tank's motion may only come from that seam.
    const reference = createMovementPathRun(
      TANK_MOVEMENT_PATH,
      createSeededRng(21),
    );

    for (let frame = 0; frame < 400; frame++) {
      const got = advanceMovementPath(tank.movementPathRun, DT);
      const expected = advanceMovementPath(reference, DT);
      expect(got.x, `x frame ${frame}`).toBeCloseTo(expected.x, 10);
      expect(got.y, `y frame ${frame}`).toBeCloseTo(expected.y, 10);
    }
    tank.destroy();
  });

  it('traces a visibly distinct path from plain driftX: descend, traverse, then hold', async () => {
    booted = await bootScene([HarnessScene]);
    const tank = seededTank(3);
    const run = tank.movementPathRun!;
    const DT = 1 / 60;
    // 12 s covers the slow descend (~2.9 s) + traverse (~3 s) and leaves a
    // long post-settle window to prove the hold.
    const frames = Math.round(12 / DT);

    let maxAbsX = 0;
    let maxAbsY = 0;
    let previousY = 0;
    let descendedMonotonically = true;
    let heldAfterSettle = true;
    let settled: { x: number; y: number } | null = null;
    for (let frame = 0; frame < frames; frame++) {
      const off = advanceMovementPath(run, DT);
      maxAbsX = Math.max(maxAbsX, Math.abs(off.x));
      maxAbsY = Math.max(maxAbsY, Math.abs(off.y));
      if (off.y < previousY - 1e-9) descendedMonotonically = false;
      previousY = off.y;
      if (settled) {
        // Once settled the Tank holds its offset forever.
        if (
          Math.abs(off.x - settled.x) > 1e-9 ||
          Math.abs(off.y - settled.y) > 1e-9
        ) {
          heldAfterSettle = false;
        }
      } else if (
        Math.abs(off.y - TANK_STRAFE_DESCEND_PX) < 1e-9 &&
        Math.abs(off.x - (off.x >= 0 ? TANK_STRAFE_TRAVERSE_PX : -TANK_STRAFE_TRAVERSE_PX)) < 1e-9
      ) {
        settled = { x: off.x, y: off.y };
      }
    }

    // Plain driftX would leave the whole path offset at zero: the Tank
    // descends (y) and traverses (x) on the shared strafe step instead.
    expect(maxAbsY).toBeGreaterThan(TANK_STRAFE_DESCEND_PX * 0.9);
    expect(maxAbsX).toBeGreaterThan(TANK_STRAFE_TRAVERSE_PX * 0.9);
    expect(descendedMonotonically).toBe(true);
    // It never overshoots the bounded descend distance.
    expect(maxAbsY).toBeLessThanOrEqual(TANK_STRAFE_DESCEND_PX + 1e-6);
    expect(settled).not.toBeNull();
    expect(heldAfterSettle).toBe(true);
    tank.destroy();
  });
});
