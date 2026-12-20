/**
 * Per-frame projectile-behaviour contract — red-first specification
 * (AH-0MXCCKFYW0019RNK, parent AH-0MXBYUK0W004CJVD AC2).
 *
 * Two halves:
 *
 * 1. **Green today** — the absent-behaviour fast path. The shared
 *    `advanceWrappingBullets` lifecycle is pinned byte-for-byte for
 *    straight-line bullets: four-edge wrap, lifetime expiry, the 20 % fade
 *    window and the per-bullet time-scale resolver. The behaviour seam must
 *    never perturb these.
 * 2. **Red by design** — the new `src/scenes/core/bulletBehaviour.ts` seam
 *    (does not exist yet). Each spec is a Vitest `it(...)` wrapper, so
 *    the suite stays green today and the implementing sibling
 *    (AH-0MXCCKH9S0061NC7) flips each marker to a plain `it(...)`.
 *
 * The behaviour contract pinned here:
 * - homing obeys a bounded turn rate (`turnRate` rad/s) toward the live target
 *   and never overshoots it;
 * - mines arm after `armDelayMs` and trigger only on armed proximity
 *   (`triggerRadius`);
 * - beams clamp their telegraph to `MIN_BULLET_TELEGRAPH_MS` (≥ 500 ms), stay
 *   harmless during the tell, then go live for `durationMs` (bounded);
 * - a straight behaviour leaves the heading untouched, and the lifecycle
 *   steps a carried behaviour with the live target while straight bullets
 *   stay byte-identical.
 */

import { describe, expect, it } from 'vitest';

import {
  advanceWrappingBullets,
  type BulletView,
  type WrappingBullet,
} from './bulletLifecycle';
import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';

// ── Plain stub view/bullet (no Phaser needed) ───────────────────────

class StubView implements BulletView {
  x: number;
  y: number;
  scale = 1;
  destroyed = false;
  readonly scaleCalls: number[] = [];

  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  setScale(x: number, _y?: number): void {
    this.scale = x;
    this.scaleCalls.push(x);
  }

  destroy(): void {
    this.destroyed = true;
  }
}

class StubBullet implements WrappingBullet {
  readonly graphics: StubView;
  vx: number;
  vy: number;
  lifetime: number;
  elapsed = 0;

  constructor(
    x: number,
    y: number,
    vx: number,
    vy: number,
    lifetime = 3.0,
  ) {
    this.graphics = new StubView(x, y);
    this.vx = vx;
    this.vy = vy;
    this.lifetime = lifetime;
  }
}

// ── Green baseline: absent behaviour is the existing lifecycle ─────

describe('advanceWrappingBullets — absent-behaviour straight-line baseline (AC2)', () => {
  it('wraps across all four screen edges', () => {
    // Leave right → reappear at the left edge (exactly, modulo width).
    const right = new StubBullet(GAME_WIDTH - 2, 100, 100, 0);
    advanceWrappingBullets([right], 0.05);
    expect(right.graphics.x).toBeCloseTo(3, 9);
    expect(right.graphics.y).toBe(100);

    // Leave left → reappear at the right edge.
    const left = new StubBullet(1, 100, -100, 0);
    advanceWrappingBullets([left], 0.05);
    expect(left.graphics.x).toBeCloseTo(GAME_WIDTH - 4, 9);

    // Leave bottom → reappear at the top edge.
    const bottom = new StubBullet(100, GAME_HEIGHT - 2, 0, 40);
    advanceWrappingBullets([bottom], 0.05);
    expect(bottom.graphics.y).toBeCloseTo(0, 9);

    // Leave top → reappear at the bottom edge.
    const top = new StubBullet(100, 1, 0, -40);
    advanceWrappingBullets([top], 0.05);
    expect(top.graphics.y).toBeCloseTo(GAME_HEIGHT - 1, 9);
  });

  it('expires a bullet once its lifetime elapses and destroys its view', () => {
    const bullet = new StubBullet(100, 100, 0, 0, 1.0);
    const bullets = [bullet];

    advanceWrappingBullets(bullets, 0.5);
    expect(bullets).toHaveLength(1);
    expect(bullet.elapsed).toBeCloseTo(0.5, 9);
    expect(bullet.graphics.destroyed).toBe(false);

    advanceWrappingBullets(bullets, 0.5);
    expect(bullet.elapsed).toBeCloseTo(1.0, 9);
    expect(bullet.graphics.destroyed).toBe(true);
    expect(bullets).toHaveLength(0);
  });

  it('fades linearly across the last 20 % of the lifetime', () => {
    // Not yet in the fade window (remaining 21 %).
    const fading = new StubBullet(100, 100, 0, 0, 1.0);
    advanceWrappingBullets([fading], 0.79);
    expect(fading.graphics.scaleCalls).toHaveLength(0);
    expect(fading.graphics.scale).toBe(1);

    // At 85 % elapsed, remaining 15 % → 15 / 20 = 0.75.
    advanceWrappingBullets([fading], 0.06);
    expect(fading.graphics.scale).toBeCloseTo(0.75, 9);
    expect(fading.graphics.scaleCalls).toHaveLength(1);

    // At 99 % elapsed, remaining 1 % → 0.05.
    advanceWrappingBullets([fading], 0.14);
    expect(fading.graphics.scale).toBeCloseTo(0.05, 9);
  });

  it('honours the per-bullet time-scale resolver exactly once from the pre-integration position', () => {
    const bullet = new StubBullet(100, 100, 100, 0, 5.0);
    const seenX: number[] = [];
    advanceWrappingBullets([bullet], 0.1, GAME_WIDTH, GAME_HEIGHT, (b) => {
      seenX.push(b.graphics.x);
      return 0.5;
    });
    // Speed halved for this bullet only: 100 px/s × 0.1 s × 0.5 = 5 px.
    expect(bullet.graphics.x).toBeCloseTo(105, 9);
    expect(bullet.elapsed).toBeCloseTo(0.05, 9);
    // The resolver saw the pre-integration position, once.
    expect(seenX).toEqual([100]);
  });
});

// ── Red-first behaviour seam (module does not exist yet) ────────────

type BehaviourKind = 'straight' | 'homing' | 'mine' | 'beam';

interface BulletBehaviourSpec {
  readonly kind: BehaviourKind;
  /** Homing maximum heading change (rad/s). */
  readonly turnRate?: number;
  /** Mine arming delay (ms). */
  readonly armDelayMs?: number;
  /** Mine proximity trigger radius (px once armed). */
  readonly triggerRadius?: number;
  /** Beam charge tell (ms); clamped up to MIN_BULLET_TELEGRAPH_MS. */
  readonly telegraphMs?: number;
  /** Beam live duration (ms) once the telegraph elapses. */
  readonly durationMs?: number;
}

interface BulletBehaviourHandle {
  readonly kind: BehaviourKind;
  readonly telegraphMs: number;
  readonly armDelayMs: number;
  readonly triggerRadius: number;
  readonly turnRate: number;
  readonly heading: number;
  /** Mine armed / beam telegraph elapsed. */
  readonly armed: boolean;
  /** Mine proximity triggered / beam live. */
  readonly live: boolean;
  /** True on the step a mine triggers. */
  readonly triggered: boolean;
  step(dt: number, targetX: number, targetY: number): void;
}

interface BulletBehaviourModule {
  readonly MIN_BULLET_TELEGRAPH_MS: number;
  readonly MAX_BEHAVIOUR_PROJECTILES: number;
  readonly MAX_BEHAVIOUR_STEPS_PER_FRAME: number;
  createBulletBehaviour(
    spec: BulletBehaviourSpec,
    initialHeading?: number,
  ): BulletBehaviourHandle;
}

// Non-literal specifier so `tsc --noEmit` stays clean before the module exists.
const BULLET_BEHAVIOUR_MODULE = './bulletBehaviour';

async function loadBulletBehaviour(): Promise<BulletBehaviourModule> {
  return (await import(
    BULLET_BEHAVIOUR_MODULE
  )) as unknown as BulletBehaviourModule;
}

/** Six-argument view of the lifecycle's future target-aware seam. */
type AdvanceWithBehaviour = (
  bullets: unknown[],
  dt: number,
  width?: number,
  height?: number,
  resolveScale?: (bullet: unknown) => number,
  target?: { readonly x: number; readonly y: number },
) => unknown[];

const advanceWithBehaviour =
  advanceWrappingBullets as unknown as AdvanceWithBehaviour;

describe('bulletBehaviour — homing / mine / beam contract (AC2)', () => {
  it('homing obeys a bounded turn rate toward the live target without overshooting', async () => {
    const mod = await loadBulletBehaviour();
    expect(mod.MIN_BULLET_TELEGRAPH_MS).toBe(500);

    // Launch heading east (0), target due north → shortest turn is −π/2.
    const north = mod.createBulletBehaviour({ kind: 'homing', turnRate: 2 }, 0);
    expect(north.kind).toBe('homing');
    expect(north.heading).toBeCloseTo(0, 9);

    // One 100 ms step: at most turnRate × dt = 0.2 rad, and it turns toward
    // the target.
    north.step(0.1, 0, -100);
    expect(north.heading).toBeLessThan(0);
    expect(-north.heading).toBeLessThanOrEqual(0.2 + 1e-9);
    expect(north.heading).toBeCloseTo(-0.2, 9);

    // A step long enough to overshoot clamps at the target heading.
    north.step(10, 0, -100);
    expect(north.heading).toBeCloseTo(-Math.PI / 2, 9);

    // The turn follows the target's side: a target to the south turns +.
    const south = mod.createBulletBehaviour({ kind: 'homing', turnRate: 1 }, 0);
    south.step(0.05, 0, 100);
    expect(south.heading).toBeCloseTo(0.05, 9);

    // A step whose bounded turn reaches the target does not exceed it: east → target 45° (π/4) with turnRate 1 over 1 s would allow 1 rad > π/4.
    const diag = mod.createBulletBehaviour({ kind: 'homing', turnRate: 1 }, 0);
    diag.step(1.0, 100, 100);
    expect(diag.heading).toBeCloseTo(Math.PI / 4, 9);
  });

  it('mines arm after the arm delay and trigger only on armed proximity', async () => {
    const mod = await loadBulletBehaviour();
    const mine = mod.createBulletBehaviour({
      kind: 'mine',
      armDelayMs: 300,
      triggerRadius: 40,
    });
    expect(mine.kind).toBe('mine');
    expect(mine.armed).toBe(false);
    expect(mine.live).toBe(false);

    // Inside the trigger radius but before the arm delay: harmless.
    mine.step(0.29, 0, 5);
    expect(mine.armed).toBe(false);
    expect(mine.live).toBe(false);
    expect(mine.triggered).toBe(false);

    // Arm delay elapsed with the target far outside the radius: armed, not
    // triggered.
    mine.step(0.01, 0, 100);
    expect(mine.armed).toBe(true);
    expect(mine.live).toBe(false);
    expect(mine.triggered).toBe(false);

    // Armed and inside the proximity radius: triggers.
    mine.step(0.01, 0, 39);
    expect(mine.triggered).toBe(true);
    expect(mine.live).toBe(true);

    // Armed but the target stays outside the radius: never triggers.
    const outside = mod.createBulletBehaviour({
      kind: 'mine',
      armDelayMs: 100,
      triggerRadius: 40,
    });
    outside.step(0.2, 0, 41);
    expect(outside.armed).toBe(true);
    expect(outside.live).toBe(false);
    expect(outside.triggered).toBe(false);
  });

  it('beams clamp their telegraph to ≥ 500 ms and only go live after the tell', async () => {
    const mod = await loadBulletBehaviour();
    expect(mod.MIN_BULLET_TELEGRAPH_MS).toBe(500);

    // A too-short tell is clamped up to the shared 500 ms minimum.
    const clamped = mod.createBulletBehaviour({
      kind: 'beam',
      telegraphMs: 200,
      durationMs: 400,
    });
    expect(clamped.kind).toBe('beam');
    expect(clamped.telegraphMs).toBe(500);

    // A longer tell is preserved.
    const longer = mod.createBulletBehaviour({
      kind: 'beam',
      telegraphMs: 750,
      durationMs: 400,
    });
    expect(longer.telegraphMs).toBe(750);

    // Default tell is at least the minimum.
    const defaults = mod.createBulletBehaviour({ kind: 'beam' });
    expect(defaults.telegraphMs).toBeGreaterThanOrEqual(
      mod.MIN_BULLET_TELEGRAPH_MS,
    );

    // During the tell the beam is harmless.
    expect(clamped.live).toBe(false);
    clamped.step(0.49, 0, 0);
    expect(clamped.live).toBe(false);
    expect(clamped.armed).toBe(false);

    // At the telegraph boundary (500 ms) the beam goes live.
    clamped.step(0.01, 0, 0);
    expect(clamped.armed).toBe(true);
    expect(clamped.live).toBe(true);

    // Still live inside its 400 ms duration (500 → 890 ms).
    clamped.step(0.39, 0, 0);
    expect(clamped.live).toBe(true);

    // Past telegraph + duration (500 + 400 = 900 ms) the beam is over.
    clamped.step(0.02, 0, 0);
    expect(clamped.live).toBe(false);
  });

  it('a straight behaviour leaves the heading untouched and never arms or fires', async () => {
    const mod = await loadBulletBehaviour();
    const straight = mod.createBulletBehaviour({ kind: 'straight' }, 0.75);
    expect(straight.kind).toBe('straight');
    straight.step(10, 0, -100);
    expect(straight.heading).toBeCloseTo(0.75, 9);
    expect(straight.armed).toBe(false);
    expect(straight.live).toBe(false);
    expect(straight.triggered).toBe(false);
  });

  it('the shared lifecycle steps a carried behaviour with the live target', async () => {
    const mod = await loadBulletBehaviour();

    // A homing bullet launched east steers toward a target to the north.
    const homing = new StubBullet(100, 100, 100, 0, 10);
    const behaviour = mod.createBulletBehaviour(
      { kind: 'homing', turnRate: 2 },
      0,
    );
    (homing as unknown as { behaviour: BulletBehaviourHandle }).behaviour =
      behaviour;

    advanceWithBehaviour([homing], 0.1, GAME_WIDTH, GAME_HEIGHT, undefined, {
      x: 100,
      y: 0,
    });

    // The behaviour stepped once with the live target and bounded turn.
    expect(behaviour.heading).toBeCloseTo(-0.2, 9);
    // The bullet's velocity now follows the new heading at its own speed.
    const speed = Math.hypot(homing.vx, homing.vy);
    expect(speed).toBeCloseTo(100, 6);
    expect(Math.atan2(homing.vy, homing.vx)).toBeCloseTo(-0.2, 6);
    // It moved this tick (the homing path is not frozen).
    expect(homing.graphics.x).toBeGreaterThan(100);

    // A bullet carrying an explicit straight behaviour is byte-identical to
    // the absent-behaviour fast path.
    const plain = new StubBullet(100, 100, 100, 0, 10);
    const withStraight = new StubBullet(100, 100, 100, 0, 10);
    (withStraight as unknown as { behaviour: BulletBehaviourHandle }).behaviour =
      mod.createBulletBehaviour({ kind: 'straight' }, 0);
    advanceWrappingBullets([plain], 0.1);
    advanceWithBehaviour([withStraight], 0.1, GAME_WIDTH, GAME_HEIGHT, undefined, {
      x: 0,
      y: 0,
    });
    expect(withStraight.graphics.x).toBeCloseTo(plain.graphics.x, 9);
    expect(withStraight.graphics.y).toBeCloseTo(plain.graphics.y, 9);
    expect(withStraight.elapsed).toBeCloseTo(plain.elapsed, 9);
  });
});

// ── Lifecycle wiring, target absence and hard caps (AC4/AC5) ─────────

function attachBehaviour(
  bullet: StubBullet,
  behaviour: BulletBehaviourHandle,
): StubBullet {
  (bullet as unknown as { behaviour: BulletBehaviourHandle }).behaviour =
    behaviour;
  return bullet;
}

describe('bulletBehaviour — lifecycle wiring and caps (AC4/AC5)', () => {
  it('does not step a behaviour when no target is supplied', async () => {
    const mod = await loadBulletBehaviour();
    const behaviour = mod.createBulletBehaviour(
      { kind: 'homing', turnRate: 2 },
      0,
    );
    const homing = attachBehaviour(
      new StubBullet(100, 100, 100, 0, 10),
      behaviour,
    );

    // No target argument: the behaviour cannot aim, so it stays frozen and
    // the bullet keeps the straight fast path.
    advanceWithBehaviour([homing], 0.1, GAME_WIDTH, GAME_HEIGHT);

    expect(behaviour.heading).toBe(0);
    expect(homing.vx).toBe(100);
    expect(homing.vy).toBe(0);
    expect(homing.graphics.x).toBeCloseTo(110, 9);
  });

  it('steps mines and beams through the shared lifecycle with the live target', async () => {
    const mod = await loadBulletBehaviour();

    const mine = mod.createBulletBehaviour({
      kind: 'mine',
      armDelayMs: 200,
      triggerRadius: 40,
    });
    const mineBullet = attachBehaviour(
      new StubBullet(100, 100, 0, 0, 10),
      mine,
    );

    // Target 30 px away (inside the 40 px radius), arm delay 200 ms: at the
    // boundary the mine arms and triggers in the same frame.
    advanceWithBehaviour([mineBullet], 0.2, GAME_WIDTH, GAME_HEIGHT, undefined, {
      x: 130,
      y: 100,
    });
    expect(mine.armed).toBe(true);
    expect(mine.triggered).toBe(true);
    expect(mine.live).toBe(true);

    const beam = mod.createBulletBehaviour({
      kind: 'beam',
      telegraphMs: 500,
      durationMs: 200,
    });
    const beamBullet = attachBehaviour(
      new StubBullet(100, 100, 0, 0, 10),
      beam,
    );

    // 400 ms: still charging, harmless.
    advanceWithBehaviour([beamBullet], 0.4, GAME_WIDTH, GAME_HEIGHT, undefined, {
      x: 0,
      y: 0,
    });
    expect(beam.armed).toBe(false);
    expect(beam.live).toBe(false);

    // 500 ms: telegraph complete, beam live.
    advanceWithBehaviour([beamBullet], 0.1, GAME_WIDTH, GAME_HEIGHT, undefined, {
      x: 0,
      y: 0,
    });
    expect(beam.armed).toBe(true);
    expect(beam.live).toBe(true);

    // 700 ms = telegraph + duration: the beam is over.
    advanceWithBehaviour([beamBullet], 0.2, GAME_WIDTH, GAME_HEIGHT, undefined, {
      x: 0,
      y: 0,
    });
    expect(beam.live).toBe(false);
  });

  it('caps concurrent behaviour-driven projectiles and per-frame behaviour work', async () => {
    const mod = await loadBulletBehaviour();
    expect(mod.MAX_BEHAVIOUR_PROJECTILES).toBeGreaterThan(0);
    expect(mod.MAX_BEHAVIOUR_STEPS_PER_FRAME).toBeGreaterThan(0);
    expect(mod.MAX_BEHAVIOUR_STEPS_PER_FRAME).toBeGreaterThanOrEqual(
      mod.MAX_BEHAVIOUR_PROJECTILES,
    );

    const overCap = 20;
    const total = mod.MAX_BEHAVIOUR_PROJECTILES + overCap;
    const bullets: StubBullet[] = [];
    const behaviours: BulletBehaviourHandle[] = [];
    for (let index = 0; index < total; index += 1) {
      const behaviour = mod.createBulletBehaviour(
        { kind: 'homing', turnRate: 2 },
        0,
      );
      behaviours.push(behaviour);
      bullets.push(
        attachBehaviour(new StubBullet(100, 100, 100, 0, 10), behaviour),
      );
    }

    advanceWithBehaviour(bullets, 0.1, GAME_WIDTH, GAME_HEIGHT, undefined, {
      x: 100,
      y: 0,
    });

    // Oldest-first: the first cap bullets steer, the newest excess bullets
    // keep the straight fast path (frozen behaviour, untouched velocity).
    const steppedTarget = Math.min(
      mod.MAX_BEHAVIOUR_PROJECTILES,
      mod.MAX_BEHAVIOUR_STEPS_PER_FRAME,
    );
    behaviours.forEach((behaviour, index) => {
      if (index < steppedTarget) {
        expect(behaviour.heading, `behaviour ${index}`).toBeCloseTo(-0.2, 9);
        expect(Math.atan2(bullets[index].vy, bullets[index].vx)).toBeCloseTo(
          -0.2,
          6,
        );
      } else {
        expect(behaviour.heading, `behaviour ${index}`).toBe(0);
        expect(bullets[index].vx).toBe(100);
        expect(bullets[index].vy).toBe(0);
      }
    });
  });

  it('never lets explicit straight behaviours consume the behaviour cap', async () => {
    const mod = await loadBulletBehaviour();
    const homingBehaviour = mod.createBulletBehaviour(
      { kind: 'homing', turnRate: 2 },
      0,
    );
    const bullets: StubBullet[] = [
      attachBehaviour(
        new StubBullet(100, 100, 100, 0, 10),
        homingBehaviour,
      ),
    ];
    for (let index = 0; index < mod.MAX_BEHAVIOUR_PROJECTILES + 10; index += 1) {
      const straight = attachBehaviour(
        new StubBullet(100, 100, 100, 0, 10),
        mod.createBulletBehaviour({ kind: 'straight' }, 0),
      );
      bullets.push(straight);
    }

    advanceWithBehaviour(bullets, 0.1, GAME_WIDTH, GAME_HEIGHT, undefined, {
      x: 100,
      y: 0,
    });

    expect(homingBehaviour.heading).toBeCloseTo(-0.2, 9);
    expect(bullets[0].vx).toBeCloseTo(100 * Math.cos(-0.2), 9);
  });
});
