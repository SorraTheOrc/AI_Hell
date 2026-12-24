/**
 * Unit tests for the shared projectile-lifecycle helpers
 * (parent AH-0MUII2FJ5007MDDA, gap 3).
 *
 * These pin the *single* wrap/expiry semantics every scene now consumes:
 * enemy bullets wrap at all four edges and expire by lifetime (never by
 * off-screen position), and player bullets do the same through the existing
 * `advanceAndCull` path.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { setFlagsFromString } from 'node:v8';
import Phaser from 'phaser';

import { bootScene } from '../../test/gameHarness';
import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import { createPlayerBullet, type PlayerBullet } from '../../entities/PlayerBullet';
import {
  advancePlayerBullets,
  advanceWrappingBullets,
  type BulletView,
  type WrappingBullet,
} from './bulletLifecycle';
import {
  MAX_BEHAVIOUR_PROJECTILES,
  createBulletBehaviour,
} from './bulletBehaviour';

let game: Phaser.Game | undefined;

afterEach(async () => {
  if (game) {
    await game.destroy(true);
    game = undefined;
  }
});

/** Minimal scene — the bullets only need an owning scene. */
class HarnessScene extends Phaser.Scene {
  constructor() {
    super('BulletLifecycleHarnessScene');
  }
}

async function makeScene(): Promise<Phaser.Scene> {
  const result = await bootScene([HarnessScene]);
  game = result.game;
  return result.scene;
}

/** Enemy bullet stub matching the `WrappingBullet` contract. */
class StubEnemyBullet implements WrappingBullet {
  readonly graphics: Phaser.GameObjects.Graphics & { scale: number };
  vx: number;
  vy: number;
  lifetime: number;
  elapsed = 0;

  constructor(
    scene: Phaser.Scene,
    x: number,
    y: number,
    vx: number,
    vy: number,
    lifetime = 3.0,
  ) {
    this.graphics = scene.add.graphics();
    this.graphics.setPosition(x, y);
    this.graphics.scale = 1;
    this.vx = vx;
    this.vy = vy;
    this.lifetime = lifetime;
  }
}

function makePlayerBullet(
  scene: Phaser.Scene,
  x: number,
  y: number,
  vx: number,
  vy: number,
  lifetime = 3.0,
): PlayerBullet {
  return createPlayerBullet(scene, x, y, 0x00ffff, 3, vx, vy, lifetime);
}

describe('advanceWrappingBullets — four-edge wrap', () => {
  it('integrates velocity each step', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 100, 200, 50, -30);

    advanceWrappingBullets([bullet], 0.5);

    expect(bullet.graphics.x).toBeCloseTo(125, 5);
    expect(bullet.graphics.y).toBeCloseTo(185, 5);
    expect(bullet.elapsed).toBeCloseTo(0.5, 5);
  });

  it('wraps left → right when crossing the left edge', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 1, GAME_HEIGHT / 2, -350, 0);

    advanceWrappingBullets([bullet], 0.01); // 1 − 3.5 = −2.5 → +960

    expect(bullet.graphics.x).toBeCloseTo(GAME_WIDTH - 2.5, 5);
  });

  it('wraps right → left when crossing the right edge', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, GAME_WIDTH - 2, GAME_HEIGHT / 2, 350, 0);

    advanceWrappingBullets([bullet], 0.01); // 958 + 3.5 = 961.5 → −960

    expect(bullet.graphics.x).toBeCloseTo(1.5, 5);
  });

  it('wraps top → bottom when crossing the top edge', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, GAME_WIDTH / 2, 1, 0, -350);

    advanceWrappingBullets([bullet], 0.01); // 1 − 3.5 = −2.5 → +540

    expect(bullet.graphics.y).toBeCloseTo(GAME_HEIGHT - 2.5, 5);
  });

  it('wraps bottom → top when crossing the bottom edge', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, GAME_WIDTH / 2, GAME_HEIGHT - 2, 0, 350);

    advanceWrappingBullets([bullet], 0.01); // 538 + 3.5 = 541.5 → −540

    expect(bullet.graphics.y).toBeCloseTo(1.5, 5);
  });

  it('wraps both axes at once (corner case)', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 1, 1, -350, -350);

    advanceWrappingBullets([bullet], 0.01);

    expect(bullet.graphics.x).toBeCloseTo(GAME_WIDTH - 2.5, 5);
    expect(bullet.graphics.y).toBeCloseTo(GAME_HEIGHT - 2.5, 5);
  });

  it('honours an explicit world size', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 1, 1, -100, -100);

    advanceWrappingBullets([bullet], 0.1, 50, 40); // 1 − 10 = −9 → +50 / +40

    expect(bullet.graphics.x).toBeCloseTo(41, 5);
    expect(bullet.graphics.y).toBeCloseTo(31, 5);
  });
});

describe('advanceWrappingBullets — fade window (AH-0MWJ9PMYF005N588)', () => {
  it('scales down linearly over the last 20 % of lifetime', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 100, 100, 0, 0, 1.0);
    // Advance to 0.79 s — still before the fade window (starts at 0.8 s)
    for (let i = 0; i < 8; i++) advanceWrappingBullets([bullet], 0.1);
    expect(bullet.graphics.scale).toBe(1);
    // Fade window: 0.8 s → 1.0 s. At 0.81 s (5 % into fade) → scale = 0.95
    advanceWrappingBullets([bullet], 0.01);
    expect(bullet.graphics.scale).toBeCloseTo(0.95, 1);
    // At 0.9 s (mid-fade) → scale = 0.5
    advanceWrappingBullets([bullet], 0.09);
    expect(bullet.graphics.scale).toBeCloseTo(0.5, 1);
    // At 0.99 s → scale ≈ 0.1
    advanceWrappingBullets([bullet], 0.08);
    expect(bullet.graphics.scale).toBeCloseTo(0.1, 1);
  });

  it('keeps full scale before the fade window', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 100, 100, 50, 0, 2.0);
    // 1.5 s elapsed — fade window starts at 1.6 s
    for (let i = 0; i < 15; i++) {
      advanceWrappingBullets([bullet], 0.1);
      expect(bullet.graphics.scale).toBe(1);
    }
  });

  it('destroys the bullet when lifetime elapses, even during fade', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 100, 100, 0, 0, 1.0);
    const bullets = [bullet];

    // Advance to 0.85 s (deep in fade window, scale ~0.75)
    advanceWrappingBullets(bullets, 0.85);
    expect(bullets).toContain(bullet);
    expect(bullet.graphics.scale).toBeLessThan(1);

    // Advance past expiry
    advanceWrappingBullets(bullets, 0.15);
    expect(bullets).toHaveLength(0);
    expect(bullet.graphics.active).toBe(false);
  });

  it('fades an animated bullet (redraw hook fires, fade composes)', async () => {
    const scene = await makeScene();
    const redraw = vi.fn();
    const pulsing = new StubEnemyBullet(scene, 100, 200, 50, 0, 2.0);
    (pulsing as StubEnemyBullet & { redraw: (t: number) => void }).redraw =
      redraw;

    advanceWrappingBullets([pulsing], 1.7); // in fade window (starts at 1.6 s)
    expect(redraw).toHaveBeenLastCalledWith(1.7);
    expect(pulsing.graphics.scale).toBeLessThan(1);
    expect(pulsing.graphics.scale).toBeGreaterThan(0);

    advanceWrappingBullets([pulsing], 0.3); // past expiry (2.0 s total)
    expect(redraw).toHaveBeenLastCalledWith(2.0);
  });

  it('scales to zero at the exact expiry boundary', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 100, 100, 0, 0, 1.0);
    const bullets = [bullet];

    advanceWrappingBullets(bullets, 0.999);
    expect(bullets).toContain(bullet);
    // 0.001 s remaining → scale ≈ 0.005
    expect(bullet.graphics.scale).toBeLessThan(0.01);

    advanceWrappingBullets(bullets, 0.001);
    expect(bullets).toHaveLength(0);
  });
});

describe('advanceWrappingBullets — lifetime expiry', () => {
  it('keeps a bullet alive until its lifetime elapses', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 100, 100, 0, 0, 1.0);
    const bullets = [bullet];

    advanceWrappingBullets(bullets, 0.999);
    expect(bullets).toContain(bullet);

    advanceWrappingBullets(bullets, 0.001); // exactly 1.0 s lifetime
    expect(bullets).toHaveLength(0);
  });

  it('destroys the expired bullet Graphics (removes it from the display list)', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 100, 100, 0, 0, 1.0);
    const bullets = [bullet];

    advanceWrappingBullets(bullets, 0.5);
    expect(bullet.graphics.active).toBe(true);

    advanceWrappingBullets(bullets, 0.6);
    expect(bullet.graphics.active).toBe(false);
    expect(scene.children.list).not.toContain(bullet.graphics);
  });

  it('survives repeated wraps but still expires by lifetime', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, GAME_WIDTH - 1, GAME_HEIGHT / 2, 350, 0, 2.0);
    const bullets = [bullet];

    for (let i = 0; i < 10; i++) {
      advanceWrappingBullets(bullets, 0.05);
      expect(bullets).toContain(bullet);
      expect(bullet.graphics.x).toBeGreaterThanOrEqual(0);
      expect(bullet.graphics.x).toBeLessThan(GAME_WIDTH);
    }

    advanceWrappingBullets(bullets, 2.0);
    expect(bullets).toHaveLength(0);
  });

  it('removes only the expired bullets and preserves the order of the rest', async () => {
    const scene = await makeScene();
    const shortLived = new StubEnemyBullet(scene, 100, 100, 0, 0, 0.5);
    const longLivedA = new StubEnemyBullet(scene, 200, 100, 0, 0, 5.0);
    const longLivedB = new StubEnemyBullet(scene, 300, 100, 0, 0, 5.0);
    const bullets = [shortLived, longLivedA, longLivedB];

    advanceWrappingBullets(bullets, 0.6);

    expect(bullets).toEqual([longLivedA, longLivedB]);
  });

  it('redraws an animated bullet every step with its elapsed age (AH-0MV822CQL005R4MM)', async () => {
    const scene = await makeScene();
    const redraw = vi.fn();
    const pulsing = new StubEnemyBullet(scene, 100, 200, 50, 0, 10);
    (pulsing as StubEnemyBullet & { redraw: (t: number) => void }).redraw =
      redraw;

    advanceWrappingBullets([pulsing], 0.25);
    expect(redraw).toHaveBeenCalledTimes(1);
    expect(redraw).toHaveBeenLastCalledWith(0.25);

    advanceWrappingBullets([pulsing], 0.1);
    expect(redraw).toHaveBeenLastCalledWith(0.35);
  });

  it('leaves bullets without a redraw hook untouched (no per-frame cost)', async () => {
    const scene = await makeScene();
    const plain = new StubEnemyBullet(scene, 100, 200, 50, -30);

    expect(() => advanceWrappingBullets([plain], 0.5)).not.toThrow();
    expect(plain.graphics.x).toBeCloseTo(125, 5);
  });
});

describe('advancePlayerBullets — shared player-bullet lifecycle', () => {
  it('advances and wraps the surviving bullets', async () => {
    const scene = await makeScene();
    const bullet = makePlayerBullet(scene, GAME_WIDTH - 2, 100, 350, 0, 3.0);

    const kept = advancePlayerBullets([bullet], 0.01);

    expect(kept).toEqual([bullet]);
    expect(bullet.x).toBeCloseTo(1.5, 5);
  });

  it('removes and destroys bullets once their lifetime elapses', async () => {
    const scene = await makeScene();
    const bullet = makePlayerBullet(scene, 100, 100, 0, 0, 1.0);

    const kept = advancePlayerBullets([bullet], 1.0);

    expect(kept).toHaveLength(0);
    expect(bullet.active).toBe(false);
    expect(scene.children.list).not.toContain(bullet);
  });

  it('keeps bullets of different lifetimes independently', async () => {
    const scene = await makeScene();
    const shortLived = makePlayerBullet(scene, 100, 100, 0, 0, 0.5);
    const longLived = makePlayerBullet(scene, 200, 100, 0, 0, 5.0);

    const kept = advancePlayerBullets([shortLived, longLived], 0.6);

    expect(kept).toEqual([longLived]);
  });

  // ── Allocation-free survival (AH-0MVXV0F0Y004NENT) ──────────────

  it('compacts survivors in place and returns the same array', async () => {
    // The helper runs once per frame in the game and every gym, so it may not
    // build a fresh survivor list per frame. In-place compaction must be a
    // stable pass: the caller's array is the one that comes back, holding the
    // survivors in their original order.
    const scene = await makeScene();
    const first = makePlayerBullet(scene, 10, 100, 0, 0, 5.0);
    const doomed = makePlayerBullet(scene, 20, 100, 0, 0, 0.1);
    const last = makePlayerBullet(scene, 30, 100, 0, 0, 5.0);
    const live = [first, doomed, last];

    const kept = advancePlayerBullets(live, 0.2);

    expect(kept).toBe(live);
    expect(live).toEqual([first, last]);
    expect(doomed.active).toBe(false);
  });

  it('allocates no survivor list across repeated frames', async () => {
    // Identity is the observable proof: the same array object survives many
    // frames (nothing new is constructed to hold the survivors).
    const scene = await makeScene();
    const live = [
      makePlayerBullet(scene, 100, 100, 10, 0, 5.0),
      makePlayerBullet(scene, 200, 100, 10, 0, 5.0),
    ];
    const firstFrame = advancePlayerBullets(live, 0.016);
    for (let frame = 0; frame < 10; frame += 1) {
      expect(advancePlayerBullets(live, 0.016)).toBe(firstFrame);
    }
    expect(live).toHaveLength(2);
  });
});

// ── Per-bullet time scale seam (AH-0MWWDS9DZ0030HX2) ─────────────────
//
// The range-limited Chrono Field (parent AH-0MWW5BI5C006WOI3) must be able to
// slow one bullet while its neighbour flies at full speed *inside the same
// call*, so the shared enemy-bullet advance takes an optional per-bullet
// resolver. This is the one seam every scene scales enemy-bullet time through;
// omitting the resolver is exactly today's uniform-`dt` behaviour, so every
// existing caller is untouched.

describe('advanceWrappingBullets — per-bullet time scale seam (AH-0MWWDS9DZ0030HX2)', () => {
  it('reproduces the uniform-dt advance exactly when no resolver is supplied', async () => {
    const scene = await makeScene();
    const a = new StubEnemyBullet(scene, 100, 200, 50, -30);
    const b = new StubEnemyBullet(scene, 400, 300, -20, 15);
    const explicitUndefined = new StubEnemyBullet(scene, 100, 200, 50, -30);

    advanceWrappingBullets([a, b], 0.1);
    advanceWrappingBullets([explicitUndefined], 0.1, GAME_WIDTH, GAME_HEIGHT, undefined);

    // Same numbers to the last bit: the default path is the old loop.
    expect(explicitUndefined.graphics.x).toBe(a.graphics.x);
    expect(explicitUndefined.graphics.y).toBe(a.graphics.y);
    expect(explicitUndefined.elapsed).toBe(a.elapsed);
    expect(a.graphics.x).toBe(105);
    expect(a.elapsed).toBe(0.1);
  });

  it('scales each bullet by its own resolver value inside one call', async () => {
    // The heart of the seam: two bullets, one call, two different distances.
    // No scene can double-apply a scale, because the helper owns integration
    // *and* ageing and reads the scale itself.
    const scene = await makeScene();
    const slowed = new StubEnemyBullet(scene, 100, 200, 100, 0);
    const normal = new StubEnemyBullet(scene, 100, 200, 100, 0);
    const slowOnly = (bullet: StubEnemyBullet): number =>
      bullet === slowed ? 0.25 : 1;

    advanceWrappingBullets([slowed, normal], 0.1, GAME_WIDTH, GAME_HEIGHT, slowOnly);

    expect(slowed.graphics.x).toBeCloseTo(102.5, 6);
    expect(normal.graphics.x).toBeCloseTo(110, 6);
    // Ageing rides the same per-bullet step, so the eased bullet's lifetime
    // stretches exactly as the uniform Chrono scale stretched it before.
    expect(slowed.elapsed).toBeCloseTo(0.025, 6);
    expect(normal.elapsed).toBeCloseTo(0.1, 6);
  });

  it('consults the resolver exactly once per bullet per call', async () => {
    const scene = await makeScene();
    const bullets = [
      new StubEnemyBullet(scene, 100, 100, 10, 0),
      new StubEnemyBullet(scene, 200, 100, 10, 0),
      new StubEnemyBullet(scene, 300, 100, 10, 0),
    ];
    const resolve = vi.fn((_bullet: StubEnemyBullet) => 1);

    advanceWrappingBullets(bullets, 0.1, GAME_WIDTH, GAME_HEIGHT, resolve);

    expect(resolve).toHaveBeenCalledTimes(bullets.length);
    // One resolution per bullet — the loop walks the array backwards, so the
    // assertion is order-independent and counts each bullet's calls.
    for (const bullet of bullets) {
      expect(
        resolve.mock.calls.filter(([resolved]) => resolved === bullet),
        'each bullet must be resolved exactly once per call',
      ).toHaveLength(1);
    }
  });

  it('resolves from the pre-integration position, before the step moves the bullet', async () => {
    // Re-evaluation must describe where the bullet *is*, not where this frame
    // will put it — otherwise a bullet entering the field would be slowed one
    // frame early and the boundary would shift with speed.
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 100, 200, 100, 0);
    let seenX = Number.NaN;
    let seenY = Number.NaN;

    advanceWrappingBullets([bullet], 0.1, GAME_WIDTH, GAME_HEIGHT, (b) => {
      seenX = b.graphics.x;
      seenY = b.graphics.y;
      return 1;
    });

    expect(seenX).toBe(100);
    expect(seenY).toBe(200);
    expect(bullet.graphics.x).toBeCloseTo(110, 6);
  });

  it("scales ageing, fade and expiry on the bullet's own step", async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 100, 100, 0, 0, 1.0);
    const halfSpeed = (): number => 0.5;

    // 1.0 s real time at half speed = 0.5 s of bullet age: alive, not fading.
    advanceWrappingBullets([bullet], 1.0, GAME_WIDTH, GAME_HEIGHT, halfSpeed);
    expect(bullet.elapsed).toBeCloseTo(0.5, 6);
    expect(bullet.graphics.scale).toBe(1);

    // 0.3 s more → 0.65 s of age, still before the last-20 % fade window.
    advanceWrappingBullets([bullet], 0.3, GAME_WIDTH, GAME_HEIGHT, halfSpeed);
    expect(bullet.elapsed).toBeCloseTo(0.65, 6);
    expect(bullet.graphics.scale).toBe(1);

    // Up to 0.85 s of age → inside the fade window (0.8 s → 1.0 s): 0.75.
    advanceWrappingBullets([bullet], 0.4, GAME_WIDTH, GAME_HEIGHT, halfSpeed);
    expect(bullet.elapsed).toBeCloseTo(0.85, 6);
    expect(bullet.graphics.scale).toBeCloseTo(0.75, 6);

    // The remaining 0.3 s of real time is only 0.15 s of age → expiry.
    const live = [bullet];
    advanceWrappingBullets(live, 0.3, GAME_WIDTH, GAME_HEIGHT, halfSpeed);
    expect(live).toHaveLength(0);
    expect(bullet.graphics.active).toBe(false);
  });

  it('wraps by the scaled step', async () => {
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 1, GAME_HEIGHT / 2, -350, 0);

    // 1 − 350 × 0.01 × 0.5 = 1 − 1.75 = −0.75 → +960.
    advanceWrappingBullets([bullet], 0.01, GAME_WIDTH, GAME_HEIGHT, () => 0.5);

    expect(bullet.graphics.x).toBeCloseTo(GAME_WIDTH - 0.75, 6);
  });

  it('expires one slowed bullet while its unslowed neighbour survives the same call', async () => {
    const scene = await makeScene();
    const slowed = new StubEnemyBullet(scene, 100, 100, 0, 0, 0.5);
    const normal = new StubEnemyBullet(scene, 200, 100, 0, 0, 0.5);
    const slowOnly = (bullet: StubEnemyBullet): number =>
      bullet === slowed ? 0.5 : 1;
    const live = [slowed, normal];

    // 0.6 s real time: the slowed bullet has aged 0.3 s, the other 0.6 s.
    advanceWrappingBullets(live, 0.6, GAME_WIDTH, GAME_HEIGHT, slowOnly);
    expect(live).toEqual([slowed]);
    expect(slowed.elapsed).toBeCloseTo(0.3, 6);

    // 0.4 s more: the slowed bullet reaches 0.5 s of age and expires.
    advanceWrappingBullets(live, 0.4, GAME_WIDTH, GAME_HEIGHT, slowOnly);
    expect(live).toHaveLength(0);
    expect(slowed.graphics.active).toBe(false);
  });

  it('composes multiplicatively with an outer world time scale', async () => {
    // AH-0MWWDJCPS0005UQB (world slow-motion) multiplies the caller's dt; the
    // per-bullet scale multiplies into the same step, so the two never fight
    // and neither has to know about the other.
    const scene = await makeScene();
    const bullet = new StubEnemyBullet(scene, 100, 200, 100, 0);

    advanceWrappingBullets(
      [bullet],
      0.1 * 0.25, // caller's dt already world-scaled
      GAME_WIDTH,
      GAME_HEIGHT,
      () => 0.5,
    );

    // 100 × (0.1 × 0.25 × 0.5) = 1.25 px.
    expect(bullet.graphics.x).toBeCloseTo(101.25, 6);
    expect(bullet.elapsed).toBeCloseTo(0.0125, 6);
  });

  it('allocates no per-bullet state: the same array and views survive', async () => {
    const scene = await makeScene();
    const bullets = [
      new StubEnemyBullet(scene, 100, 100, 10, 0, 100),
      new StubEnemyBullet(scene, 200, 100, 10, 0, 100),
    ];
    const views = bullets.map((bullet) => bullet.graphics);
    const resolver = (bullet: StubEnemyBullet): number =>
      bullet.graphics.x < 150 ? 0.5 : 1;

    const firstFrame = advanceWrappingBullets(
      bullets,
      1 / 60,
      GAME_WIDTH,
      GAME_HEIGHT,
      resolver,
    );
    for (let frame = 0; frame < 30; frame += 1) {
      expect(
        advanceWrappingBullets(
          bullets,
          1 / 60,
          GAME_WIDTH,
          GAME_HEIGHT,
          resolver,
        ),
      ).toBe(firstFrame);
    }

    expect(bullets).toBe(firstFrame);
    bullets.forEach((bullet, index) => {
      expect(bullet.graphics).toBe(views[index]);
    });
  });

  it('never reaches player bullets: advancePlayerBullets keeps its two-argument contract', async () => {
    // Chrono slows enemy bullets only. The player helper has no resolver seam
    // at all, so a Chrono-style resolver cannot be threaded into it.
    const scene = await makeScene();
    const enemyBullet = new StubEnemyBullet(scene, 100, 200, 100, 0);
    const playerBullet = makePlayerBullet(scene, 100, 200, 100, 0, 5.0);
    const resolver = vi.fn(() => 0.25);

    expect(advancePlayerBullets.length).toBe(2);
    advanceWrappingBullets([enemyBullet], 0.1, GAME_WIDTH, GAME_HEIGHT, resolver);
    expect(resolver).toHaveBeenCalledTimes(1);

    const kept = advancePlayerBullets([playerBullet], 0.1);

    expect(resolver).toHaveBeenCalledTimes(1);
    expect(kept).toEqual([playerBullet]);
    expect(playerBullet.x).toBeCloseTo(110, 6);
    expect(enemyBullet.graphics.x).toBeCloseTo(102.5, 6);
  });
});

// ── Hot-loop budget guard (AH-0MWWDS8GU008CLI4) ──────────────────────
//
// WHY. The range-limited Chrono slow (AH-0MWWDSB0B000XH7R) will add a
// per-bullet membership check inside `advanceWrappingBullets` — the single
// per-frame enemy-bullet hot loop the game and every gym run. This block is
// the plan's test-first slice: it pins the budget that check must meet
// *before* it lands, so the slow cannot silently regress frame time. It
// changes no production behaviour.
//
// THE TWO BUDGETS (both upper bounds — a cheaper loop still passes)
//
// - ALLOCATION BUDGET: 16 bytes of retained heap growth per bullet-frame.
//   A 512-bullet load advanced 240 frames may grow the post-GC heap by at
//   most 512 × 240 × 16 B ≈ 2.0 MB. The uniform-dt advance allocates nothing
//   today (measured: 0 B); the allowance absorbs GC bookkeeping. A per-bullet
//   object retained on the bullet, or pushed into a list, is ≥ 24 B per
//   bullet-frame and fails it. Identity is the primary proof (the
//   AH-0MVXV0F0Y004NENT allocation idiom): the array and every bullet/view
//   object must survive the whole run unchanged. Transient garbage cannot be
//   seen by a retained-heap sample, so the fixed-cost budget below — not this
//   one — bounds the extra work a membership check adds.
//
// - FIXED COST BUDGET: 12 observable bullet/view operations per bullet-frame
//   for a bullet that neither wraps nor fades — elapsed read+write (2), view
//   x read+write (2), view y read+write (2), the four edge comparisons (4)
//   and the two `elapsed` reads in the fade/lifetime arithmetic (2). A fade
//   frame costs one more (`setScale`, 13 total). A Chrono check that re-reads
//   the bullet position inside the loop raises the count and fails loudly, so
//   the budget is reviewed consciously rather than eroded quietly.
//
// TECHNIQUE. V8 heap sampling around forced full GC: the suite does not start
// Node with `--expose-gc`, so the flag is enabled once at runtime and the
// exposed `gc` is called before both samples, leaving *retained* growth rather
// than whatever the collector happened to reclaim mid-window. A sensitivity
// test proves the measurement still detects a per-bullet retained allocation.

describe('advanceWrappingBullets — hot-loop budget guard', () => {
  /** The AC's "large array": ≥ 500 bullets, the late-game bullet load. */
  const BULLET_COUNT = 512;
  /** "Many frames": four seconds at 60 FPS. */
  const FRAMES = 240;
  const DT = 1 / 60;
  /** Retained-heap allowance per bullet-frame (see the block comment). */
  const RETAINED_BYTES_PER_BULLET_FRAME = 16;
  /** Observable bullet/view operations per uniform-dt bullet-frame. */
  const OPS_PER_BULLET_FRAME = 12;
  /** The same frame inside the last-20 %-of-lifetime fade window. */
  const FADE_OPS_PER_BULLET_FRAME = 13;
  const HEAP_BUDGET_BYTES =
    BULLET_COUNT * FRAMES * RETAINED_BYTES_PER_BULLET_FRAME;

  /** Minimal `BulletView` with no scene: the loop's own cost is what we measure. */
  class PlainView implements BulletView {
    x: number;
    y: number;
    scale = 1;

    constructor(x: number, y: number) {
      this.x = x;
      this.y = y;
    }

    setScale(value: number): void {
      this.scale = value;
    }

    destroy(): void {
      /* the run is shorter than every lifetime */
    }
  }

  class PlainBullet implements WrappingBullet {
    readonly graphics: PlainView;
    elapsed = 0;

    constructor(
      readonly vx: number,
      readonly vy: number,
      readonly lifetime: number,
      x: number,
      y: number,
    ) {
      this.graphics = new PlainView(x, y);
    }
  }

  /** Builds a load that neither wraps nor fades during the measured run. */
  function makeLoad(): PlainBullet[] {
    return Array.from({ length: BULLET_COUNT }, (_, i) => {
      // Spread across the safe interior: no velocity, position or lifetime
      // edge is crossed in 240 frames, so the run measures the steady-state
      // advance rather than a wrap/fade branch.
      const x = 100 + (i % 700);
      const y = 100 + (i % 300);
      return new PlainBullet(
        ((i % 5) - 2) * 10,
        ((i % 3) - 1) * 10,
        1000,
        x,
        y,
      );
    });
  }

  // ── Heap measurement ──────────────────────────────────────────────

  let forcedGc: (() => void) | null = null;

  /** Two full collections, so the sample is the *retained* heap. */
  function collectGarbage(): void {
    if (!forcedGc) {
      const globalGc = (globalThis as { gc?: () => void }).gc;
      if (globalGc) {
        forcedGc = globalGc;
      } else {
        // Node does not expose `gc` unless started with `--expose-gc`, and the
        // test suite does not pass that flag. Enabling it at runtime and
        // reading the exposed function from a throwaway context is the
        // standard way to force a full collection from inside a test.
        setFlagsFromString('--expose_gc');
        forcedGc = runInNewContext('gc') as () => void;
      }
    }
    forcedGc();
    forcedGc();
  }

  /** Retained heap growth (bytes) caused by `run`, measured across full GCs. */
  function retainedHeapGrowth(run: () => void): number {
    collectGarbage();
    const before = process.memoryUsage().heapUsed;
    run();
    collectGarbage();
    return process.memoryUsage().heapUsed - before;
  }

  it('advances a 512-bullet load for 240 frames with bounded retained heap growth', () => {
    const bullets = makeLoad();

    // Warm the hot loop (module init, JIT) before the measured window, so the
    // sample is the steady-state loop and not first-call bookkeeping.
    for (let frame = 0; frame < 60; frame += 1) {
      advanceWrappingBullets(bullets, DT);
    }

    const growth = retainedHeapGrowth(() => {
      for (let frame = 0; frame < FRAMES; frame += 1) {
        advanceWrappingBullets(bullets, DT);
      }
    });

    expect(bullets).toHaveLength(BULLET_COUNT);
    expect(
      growth,
      `advanceWrappingBullets retained ${growth} B over ${BULLET_COUNT} bullets × ` +
        `${FRAMES} frames (budget ${HEAP_BUDGET_BYTES} B = ` +
        `${RETAINED_BYTES_PER_BULLET_FRAME} B per bullet-frame). A new per-bullet ` +
        'allocation has entered the hot loop — see the budget note above.',
    ).toBeLessThanOrEqual(HEAP_BUDGET_BYTES);
  });

  it('mutates in place: the same array and every bullet/view survive the whole run', () => {
    // Identity is the allocation proof the AH-0MVXV0F0Y004NENT guards use:
    // a hot loop that builds a fresh array or a fresh per-bullet view per
    // frame is observable as a changed reference, independently of the heap.
    const bullets = makeLoad();
    const views = bullets.map((bullet) => bullet.graphics);
    const firstFrame = advanceWrappingBullets(bullets, DT);

    for (let frame = 1; frame < FRAMES; frame += 1) {
      expect(advanceWrappingBullets(bullets, DT)).toBe(firstFrame);
    }

    expect(bullets).toBe(firstFrame);
    expect(bullets).toHaveLength(BULLET_COUNT);
    bullets.forEach((bullet, index) => {
      expect(bullet.graphics, `bullet ${index} view was replaced`).toBe(views[index]);
    });
  });

  it('proves the heap measurement detects a retained per-bullet allocation', () => {
    // Guard sensitivity: if the technique above silently stopped detecting
    // allocation (e.g. `gc` stopped collecting), the budget would be vacuous.
    // Retain one small object per bullet per frame and require the sample to
    // exceed the same budget the clean loop must stay under.
    const control = Array.from({ length: BULLET_COUNT }, () => ({
      log: [] as { frame: number }[],
    }));

    const growth = retainedHeapGrowth(() => {
      for (let frame = 0; frame < FRAMES; frame += 1) {
        for (const bullet of control) bullet.log.push({ frame });
      }
      // Read the retained data *before* the closing GC: a store whose value is
      // never observed can be eliminated by the optimiser, which would make
      // this control allocate nothing.
      expect(control.reduce((total, bullet) => total + bullet.log.length, 0)).toBe(
        BULLET_COUNT * FRAMES,
      );
    });

    expect(
      growth,
      'the retained-heap measurement failed to see a deliberate per-bullet allocation',
    ).toBeGreaterThan(HEAP_BUDGET_BYTES);
  });

  // ── Fixed per-bullet cost ─────────────────────────────────────────

  interface CostCounters {
    elapsedReads: number;
    elapsedWrites: number;
    viewXReads: number;
    viewXWrites: number;
    viewYReads: number;
    viewYWrites: number;
    setScaleCalls: number;
    destroyCalls: number;
  }

  function freshCounters(): CostCounters {
    return {
      elapsedReads: 0,
      elapsedWrites: 0,
      viewXReads: 0,
      viewXWrites: 0,
      viewYReads: 0,
      viewYWrites: 0,
      setScaleCalls: 0,
      destroyCalls: 0,
    };
  }

  function observedOps(counters: CostCounters): number {
    return (
      counters.elapsedReads +
      counters.elapsedWrites +
      counters.viewXReads +
      counters.viewXWrites +
      counters.viewYReads +
      counters.viewYWrites +
      counters.setScaleCalls +
      counters.destroyCalls
    );
  }

  /**
   * A view that records every read/write the hot loop performs on it. It does
   * not extend `PlainView`: a base-class field would define an own data
   * property that shadows these accessors, so the counters must live on a
   * backing field and the accessors on the concrete class.
   */
  class CountedView implements BulletView {
    scale = 1;
    private posX: number;
    private posY: number;

    constructor(
      private readonly counters: CostCounters,
      x: number,
      y: number,
    ) {
      this.posX = x;
      this.posY = y;
    }

    get x(): number {
      this.counters.viewXReads += 1;
      return this.posX;
    }

    set x(value: number) {
      this.counters.viewXWrites += 1;
      this.posX = value;
    }

    get y(): number {
      this.counters.viewYReads += 1;
      return this.posY;
    }

    set y(value: number) {
      this.counters.viewYWrites += 1;
      this.posY = value;
    }

    setScale(value: number): void {
      this.counters.setScaleCalls += 1;
      this.scale = value;
    }

    destroy(): void {
      this.counters.destroyCalls += 1;
    }
  }

  class CountedBullet implements WrappingBullet {
    readonly graphics: CountedView;
    private age = 0;

    constructor(
      private readonly counters: CostCounters,
      readonly vx: number,
      readonly vy: number,
      readonly lifetime: number,
      x: number,
      y: number,
    ) {
      this.graphics = new CountedView(counters, x, y);
    }

    get elapsed(): number {
      this.counters.elapsedReads += 1;
      return this.age;
    }

    set elapsed(value: number) {
      this.counters.elapsedWrites += 1;
      this.age = value;
    }
  }

  function makeCountedLoad(lifetime = 1000): {
    bullets: CountedBullet[];
    counters: CostCounters;
  } {
    const counters = freshCounters();
    const bullets = Array.from(
      { length: BULLET_COUNT },
      (_, i) =>
        new CountedBullet(
          counters,
          ((i % 5) - 2) * 10,
          ((i % 3) - 1) * 10,
          lifetime,
          100 + (i % 700),
          100 + (i % 300),
        ),
    );
    return { bullets, counters };
  }

  it('pins the fixed per-bullet per-frame cost of the uniform-dt advance', () => {
    const { bullets, counters } = makeCountedLoad();

    for (let frame = 0; frame < FRAMES; frame += 1) {
      advanceWrappingBullets(bullets, DT);
    }

    const ops = observedOps(counters);
    const budget = BULLET_COUNT * FRAMES * OPS_PER_BULLET_FRAME;

    // The writes are the advance itself: one age step and one position step
    // on each axis, per bullet per frame. Pinned separately for diagnosis.
    expect(counters.elapsedWrites).toBe(BULLET_COUNT * FRAMES);
    expect(counters.viewXWrites).toBe(BULLET_COUNT * FRAMES);
    expect(counters.viewYWrites).toBe(BULLET_COUNT * FRAMES);
    // No wrap, no fade and no expiry inside the measured window.
    expect(counters.setScaleCalls).toBe(0);
    expect(counters.destroyCalls).toBe(0);

    expect(
      ops,
      `advanceWrappingBullets performed ${ops} observable operations over ` +
        `${BULLET_COUNT} bullets × ${FRAMES} frames = ` +
        `${(ops / (BULLET_COUNT * FRAMES)).toFixed(2)} per bullet-frame ` +
        `(budget ${OPS_PER_BULLET_FRAME}). A new per-bullet read/write has ` +
        'entered the hot loop — see the budget note above.',
    ).toBeLessThanOrEqual(budget);
  });

  it('pins the fade-window cost: one extra setScale per bullet', () => {
    const { bullets, counters } = makeCountedLoad(1.0);

    // 0.9 s on a 1.0 s bullet: inside the last-20 % fade window, before expiry.
    advanceWrappingBullets(bullets, 0.9);

    expect(counters.destroyCalls).toBe(0);
    expect(counters.setScaleCalls).toBe(BULLET_COUNT);
    expect(
      observedOps(counters),
      'the fade frame exceeded its documented per-bullet cost budget',
    ).toBeLessThanOrEqual(BULLET_COUNT * FADE_OPS_PER_BULLET_FRAME);
  });

  // ── Per-bullet resolver path (AH-0MWWDS9DZ0030HX2) ────────────────

  it("pins the resolver path: only the resolver's own position reads are added", () => {
    // The range-limited Chrono resolver reads the bullet's two position axes
    // (its squared-distance membership). The seam must add *nothing else* —
    // no second position read, one resolver call per bullet per frame, and
    // aging/integration still exactly one write each.
    const { bullets, counters } = makeCountedLoad();
    let resolutions = 0;
    const resolver = (bullet: CountedBullet): number => {
      resolutions += 1;
      const dx = bullet.graphics.x;
      const dy = bullet.graphics.y;
      return dx * dx + dy * dy < 250_000 ? 0.5 : 1;
    };

    for (let frame = 0; frame < FRAMES; frame += 1) {
      advanceWrappingBullets(bullets, DT, GAME_WIDTH, GAME_HEIGHT, resolver);
    }

    expect(resolutions).toBe(BULLET_COUNT * FRAMES);
    expect(counters.elapsedWrites).toBe(BULLET_COUNT * FRAMES);
    expect(counters.viewXWrites).toBe(BULLET_COUNT * FRAMES);
    expect(counters.viewYWrites).toBe(BULLET_COUNT * FRAMES);
    expect(counters.setScaleCalls).toBe(0);
    expect(counters.destroyCalls).toBe(0);
    expect(
      observedOps(counters),
      'the per-bullet resolver path added more than its two position reads',
    ).toBe(BULLET_COUNT * FRAMES * (OPS_PER_BULLET_FRAME + 2));
  });

  // ── Behaviour path (AH-0MXCCKH9S0061NC7) ──────────────────────────

  it('pins the behaviour path: only two target-relative position reads are added', () => {
    // A mine behaviour never writes the bullet's velocity, so the only extra
    // observable operations over the straight path are the two pre-integration
    // target-relative position reads (`target.x - x`, `target.y - y`).
    const { bullets, counters } = makeCountedLoad(1000);
    for (let i = 0; i < MAX_BEHAVIOUR_PROJECTILES; i += 1) {
      (bullets[i] as unknown as { behaviour: unknown }).behaviour =
        createBulletBehaviour({ kind: 'mine' });
    }
    const target = { x: 0, y: 0 };

    for (let frame = 0; frame < FRAMES; frame += 1) {
      advanceWrappingBullets(bullets, DT, GAME_WIDTH, GAME_HEIGHT, undefined, target);
    }

    expect(counters.elapsedWrites).toBe(BULLET_COUNT * FRAMES);
    expect(counters.viewXWrites).toBe(BULLET_COUNT * FRAMES);
    expect(counters.viewYWrites).toBe(BULLET_COUNT * FRAMES);
    expect(counters.setScaleCalls).toBe(0);
    expect(counters.destroyCalls).toBe(0);
    const behaviourBulletFrames = MAX_BEHAVIOUR_PROJECTILES * FRAMES;
    const budget =
      BULLET_COUNT * FRAMES * OPS_PER_BULLET_FRAME +
      behaviourBulletFrames * 2;
    expect(
      observedOps(counters),
      'the behaviour path added more than its two target-relative reads',
    ).toBeLessThanOrEqual(budget);
  });

  it('keeps the behaviour path allocation-free across many frames', () => {
    const { bullets } = makeCountedLoad(1000);
    const views = bullets.map((bullet) => bullet.graphics);
    for (let i = 0; i < MAX_BEHAVIOUR_PROJECTILES; i += 1) {
      (bullets[i] as unknown as { behaviour: unknown }).behaviour =
        createBulletBehaviour({ kind: 'mine' });
    }
    const behaviours = bullets
      .slice(0, MAX_BEHAVIOUR_PROJECTILES)
      .map((bullet) => (bullet as unknown as { behaviour: object }).behaviour);
    const target = { x: 0, y: 0 };

    for (let frame = 0; frame < FRAMES; frame += 1) {
      expect(
        advanceWrappingBullets(bullets, DT, GAME_WIDTH, GAME_HEIGHT, undefined, target),
      ).toBe(bullets);
    }

    bullets.forEach((bullet, index) => {
      expect(bullet.graphics).toBe(views[index]);
      expect(
        (bullet as unknown as { behaviour: object }).behaviour,
      ).toBe(behaviours[index]);
    });
  });

  it('keeps the resolver path allocation-free across many frames', () => {
    // Same identity proof the uniform-dt guard uses: with a resolver in play,
    // the array and every bullet/view object must survive unchanged.
    const { bullets } = makeCountedLoad(1000);
    const views = bullets.map((bullet) => bullet.graphics);
    const resolver = (bullet: CountedBullet): number =>
      bullet.graphics.x < 500 ? 0.5 : 1;

    for (let frame = 0; frame < FRAMES; frame += 1) {
      expect(
        advanceWrappingBullets(bullets, DT, GAME_WIDTH, GAME_HEIGHT, resolver),
      ).toBe(bullets);
    }

    bullets.forEach((bullet, index) => {
      expect(bullet.graphics).toBe(views[index]);
    });
  });
});
