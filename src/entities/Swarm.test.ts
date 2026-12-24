import { afterEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { bootScene, BootedGame } from '../test/gameHarness';
import * as effectsModule from '../audio/effects';
import { GAME_HEIGHT, GAME_WIDTH } from '../core/constants';
import {
  SWARM_BULLET_COLOR,
  SWARM_BULLET_SPEED,
  SWARM_BURST_INTERVAL,
  SWARM_CLUSTER_COUNT,
  SWARM_COLOR,
  SWARM_BOUNCE_DISTANCE_X_PX,
  SWARM_BOUNCE_ENTRY_DELAY_SECONDS,
  SWARM_SLOT_SWAP_PARTNER_X_PX,
  SWARM_SIZE,
  SWARM_MOVEMENT_PATH,
  Swarm,
  buildSwarmClusterOffsets,
} from './Swarm';
import { FormationOffset } from '../utils/formations';
import { createSeededRng } from '../core/rng';
import { ENEMY_MOVEMENT_REGISTRY } from '../scenes/core/enemyMovement';
import { SWARM_CLUSTER_DRIFT_ID } from '../scenes/core/swarmClusterDrift';
import {
  advanceMovementPath,
  createMovementPathRun,
} from '../scenes/core/movementPaths';
import {
  colorToHSL,
  EXPLOSION_HUE_JITTER_DEG,
  resolvePatterns,
  scaledCount,
} from '../vfx/explosionParticles';

/** Minimal scene that only constructs Swarm entities (no scene logic needed). */
class HarnessScene extends Phaser.Scene {
  constructor() {
    super('HarnessScene');
  }
}

describe('buildSwarmClusterOffsets (GDD §4.1 cluster geometry)', () => {
  it('returns no offsets for a zero/empty formation', () => {
    expect(buildSwarmClusterOffsets(0)).toEqual([]);
    expect(buildSwarmClusterOffsets(-3)).toEqual([]);
  });

  it('produces the requested number of offsets', () => {
    for (const count of [1, 3, 6, 15]) {
      expect(buildSwarmClusterOffsets(count).length).toBe(count);
    }
  });

  it('distributes members into compact clusters of 3–5', () => {
    const offsets = buildSwarmClusterOffsets(15);
    expect(offsets.length).toBe(15);
    // 15 members ⇒ 3 clusters of 5 ⇒ several distinct row bands.
    const bands = new Set(offsets.map((o) => Math.round(o.row)));
    expect(bands.size).toBeGreaterThanOrEqual(2);
    const rows = offsets.map((o) => o.row);
    expect(Math.max(...rows) - Math.min(...rows)).toBeLessThan(4);
  });
});

describe('Swarm entity (E5 Swarm, GDD §4.1)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.clearAllMocks();
  });

  function makeSwarm(
    x: number,
    y: number,
    offset: FormationOffset = { row: 0, col: 0 },
    clusterIndex = 0,
  ): Swarm {
    const scene = booted!.scene;
    return new Swarm(scene, { x, y, formationOffset: offset }, clusterIndex);
  }

  it('renders a visible blue body diamond and starts alive', async () => {
    booted = await bootScene([HarnessScene]);
    const swarm = makeSwarm(100, 100);

    expect(swarm.alive).toBe(true);
    expect(swarm.bodyVisible).toBe(true);
    expect(SWARM_COLOR).toBe(0x0066ff); // neon blue per GDD §4.1
  });

  it('pins the diamond geometry to the 15 px span (AC1 size regression guard)', async () => {
    // Phaser Graphics command ids + arg counts (src/gameobjects/graphics/Commands.js).
    const COMMANDS: Record<number, number> = {
      1: 0, // BEGIN_PATH
      2: 0, // CLOSE_PATH
      4: 2, // LINE_TO
      5: 2, // MOVE_TO
      6: 3, // LINE_STYLE
      7: 2, // FILL_STYLE
      8: 0, // FILL_PATH
      9: 0, // STROKE_PATH
    };
    const MOVE_TO = 5;
    const LINE_TO = 4;

    booted = await bootScene([HarnessScene]);
    const swarm = makeSwarm(100, 100);

    const body = swarm.bodyLayers.find((layer) =>
      layer.commandBuffer.includes(MOVE_TO),
    );
    expect(body, 'expected a body layer with a drawn path').toBeDefined();

    // Decode the buffer structurally — walking by each command's arg count so
    // vertex values that happen to equal a command id are never misread.
    const buf: number[] = body!.commandBuffer as number[];
    const vertices: Array<[number, number]> = [];
    for (let i = 0; i < buf.length; ) {
      const id = buf[i];
      const argc = COMMANDS[id];
      if (argc === undefined) break; // unknown command — stop walking
      if (id === MOVE_TO || id === LINE_TO) {
        vertices.push([buf[i + 1], buf[i + 2]]);
      }
      i += 1 + argc;
    }

    // _drawBody() diamond: top (0,-h), right (h,0), bottom (0,h), left (-h,0)
    // where h = SWARM_SIZE / 2 — so the diamond spans SWARM_SIZE px per axis.
    expect(vertices.length).toBe(4); // 1 moveTo + 3 lineTo (path closes back)
    const xs = vertices.map((v) => v[0]);
    const ys = vertices.map((v) => v[1]);
    const spanX = Math.max(...xs) - Math.min(...xs);
    const spanY = Math.max(...ys) - Math.min(...ys);
    expect(SWARM_SIZE).toBe(15);
    expect(spanX).toBeCloseTo(SWARM_SIZE, 5);
    expect(spanY).toBeCloseTo(SWARM_SIZE, 5);
  });

  it('strokes the diamond with the GDD blue style applied AFTER the buffer clear (browser render regression)', async () => {
    // Same regression guard as Scout.test.ts: lineStyle() must follow
    // clear() or the body renders with the default white stroke.
    const LINE_STYLE = 6;
    const STROKE_PATH = 9;

    booted = await bootScene([HarnessScene]);
    const swarm = makeSwarm(100, 100);

    const body = swarm.bodyLayers.find((layer) =>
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
    expect(buf[lineStyleIdx + 2]).toBe(SWARM_COLOR);
  });

  it('fires a burst bullet only when shoot mode is enabled and the interval has elapsed', async () => {
    booted = await bootScene([HarnessScene]);
    const swarm = makeSwarm(100, 100);
    const t0 = 1_000_000;

    // Disabled — never fires.
    swarm.shootEnabled = false;
    expect(swarm.tryFireBurstBullet(t0)).toBeNull();

    // Enable shooting — with _lastBurstTime=0, the interval has long elapsed
    // so the first call fires immediately. Then test the interval.
    swarm.shootEnabled = true;
    const bullet1 = swarm.tryFireBurstBullet(t0);
    expect(bullet1).not.toBeNull();
    expect(bullet1!.color).toBe(SWARM_BULLET_COLOR);

    // The last burst time is now t0.
    const lastBurstTime = t0;

    // Within the burst interval — refuses to fire again.
    expect(
      swarm.tryFireBurstBullet(lastBurstTime + SWARM_BURST_INTERVAL - 1),
    ).toBeNull();

    // After the burst interval elapses — fires again.
    expect(swarm.tryFireBurstBullet(lastBurstTime + SWARM_BURST_INTERVAL)).not.toBeNull();
  });

  it('fires bullets at the coordinated burst speed', async () => {
    booted = await bootScene([HarnessScene]);
    const swarm = makeSwarm(100, 100);
    swarm.shootEnabled = true;

    // First eligible call fires immediately.
    const bullet = swarm.tryFireBurstBullet(1_000_000 + SWARM_BURST_INTERVAL)!;
    const speed = Math.sqrt(bullet.vx * bullet.vx + bullet.vy * bullet.vy);
    expect(speed).toBeCloseTo(SWARM_BULLET_SPEED, 1);
  });

  it('setAimTarget retargets the coordinated burst to the player’s live position (replacing the stand-in)', async () => {
    booted = await bootScene([HarnessScene]);
    // Inject a fixed spread source so the burst direction is deterministic
    // (the spread now draws from the seeded run stream, AH-0MUY08V6W001SJJN).
    const swarm = new Swarm(
      booted!.scene,
      { x: 480, y: 400, formationOffset: { row: 0, col: 0 }, rng: () => 0.5 },
      0,
    );

    // Default aim is the bottom-centre stand-in.
    const standIn = swarm.aimTarget;
    expect(standIn.x).toBe(GAME_WIDTH / 2);
    expect(standIn.y).toBe(GAME_HEIGHT - 40);

    // Live aim: player directly BENEATH this swarm member (top of the
    // screen). The coordinated burst must now fly up-and-right.
    const live = { x: GAME_WIDTH / 2, y: 100 };
    swarm.setAimTarget(live.x, live.y);
    const target = swarm.aimTarget;
    expect(target.x).toBe(live.x);
    expect(target.y).toBe(live.y);

    swarm.shootEnabled = true;
    const bullet = swarm.tryFireBurstBullet(1_000_000)!;

    // Velocity points straight at the live player position (up from
    // (480,400) to (480,100)) — the stand-in arc never points up.
    expect(bullet.vx).toBeCloseTo(0, 5);
    expect(bullet.vy).toBeLessThan(0);
  });

  it('does not fire once destroyed', async () => {
    booted = await bootScene([HarnessScene]);
    const swarm = makeSwarm(100, 100);
    swarm.shootEnabled = true;
    swarm.destroySelf();

    expect(swarm.alive).toBe(false);
    expect(swarm.bodyVisible).toBe(false);
    expect(swarm.tryFireBurstBullet(1_000_000 + SWARM_BURST_INTERVAL)).toBeNull();
  });

  it('destroySelf hides body and is a no-op when already destroyed', async () => {
    booted = await bootScene([HarnessScene]);
    const swarm = makeSwarm(100, 100);

    swarm.destroySelf();
    expect(swarm.alive).toBe(false);
    expect(swarm.bodyVisible).toBe(false);

    // Destroying twice is harmless.
    expect(() => swarm.destroySelf()).not.toThrow();
  });

  it('destruction particle burst derives its count and colour from SWARM_SIZE/SWARM_COLOR (AC3, AC5)', async () => {
    booted = await bootScene([HarnessScene]);
    const swarm = makeSwarm(100, 100);

    // No particles before destruction.
    expect(swarm.getExplosionHandles().length).toBe(0);

    swarm.destroySelf();

    // The particle burst is the primary VFX: one handle, per-type patterns.
    const handles = swarm.getExplosionHandles();
    expect(handles.length).toBe(1);
    const handle = handles[0];
    expect(handle.patterns).toEqual(resolvePatterns('swarm'));

    // Count is size-proportional (clamped) — larger bodies emit more.
    expect(handle.totalCount).toBe(scaledCount(SWARM_SIZE));
    expect(handle.totalCount).toBeGreaterThanOrEqual(8);

    // Every emitted colour is jittered around the swarm's neon blue.
    const baseHsl = colorToHSL(SWARM_COLOR);
    for (const p of handle.particles.filter((q) => q.zone === 'lobe')) {
      const hsl = colorToHSL(p.color);
      let delta = Math.abs(hsl.h - baseHsl.h) % 360;
      if (delta > 180) delta = 360 - delta;
      // Lobe/ember particles keep the entity hue; the warm core layer is
      // warm-palette by design (AH-0MVJ8TB610098DSY AC3).
      expect(delta).toBeLessThanOrEqual(EXPLOSION_HUE_JITTER_DEG + 0.5);
    }

    // The tween fades and shrinks the particles over their lifespan.
    const tweens = booted!.scene.tweens.getTweens();
    expect(tweens.length).toBeGreaterThanOrEqual(1);
    const firstAlpha = handle.particles[0].alpha;
    const firstRadius = handle.particles[0].radius;
    tweens[0].seek(200, 16.6, true);
    expect(handle.particles[0].alpha).toBeLessThan(firstAlpha);
    expect(handle.particles[0].radius).toBeLessThan(firstRadius);
  });

  it('swarms pass freely through each other — overlapping members neither repel nor separate (GDD §2.6)', async () => {
    booted = await bootScene([HarnessScene]);
    const left = makeSwarm(480, 270, { row: 0, col: 0 }, 0);
    const right = makeSwarm(480, 270, { row: 0, col: 0 }, 1);

    left.applyFormationPosition(480, 270, 0.016, 28, 24);
    right.applyFormationPosition(480, 270, 0.016, 28, 24);

    // A collision system would push overlapping bodies apart. Here both
    // swarms stay co-located (cluster drift is bounded to ~12px so the
    // pack overlap is preserved).
    expect(left.alive).toBe(true);
    expect(right.alive).toBe(true);
    expect(Math.abs(left.x - right.x)).toBeLessThanOrEqual(25);
    expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(25);
  });

  it('assigns members to distinct clusters (0..SWARM_CLUSTER_COUNT-1)', async () => {
    booted = await bootScene([HarnessScene]);
    for (let i = 0; i < SWARM_CLUSTER_COUNT; i++) {
      const s = makeSwarm(100 + i * 30, 100, { row: i, col: i }, i);
      expect(s.clusterIndex).toBe(i);
    }
  });

  it('cluster drift keeps members near their formation slot', async () => {
    booted = await bootScene([HarnessScene]);
    const swarm = makeSwarm(100, 100, { row: 0, col: 1 });

    swarm.applyFormationPosition(100, 100, 0.016, 28, 24);
    // Slot is (100 + 1*28, 100 + 0*24) = (128, 100); cluster drift is
    // bounded to ~±12px so the member stays tight with its cluster.
    expect(swarm.x).toBeGreaterThan(114);
    expect(swarm.x).toBeLessThan(142);
    expect(swarm.y).toBeGreaterThan(90);
    expect(swarm.y).toBeLessThan(110);
  });

  // ── Audio behaviour (fire sound at shooting moment; louder destruction) ──

  // NOTE: Destruction sound (AC1) is played by the base class
  // `GymFormationScene.explodeRandom()`, not by the entity itself.
  // This avoids double-play with the scene-level call, per design doc §6.
  //
  // The fire sound is NOT an advance cue — it plays at the point of
  // shooting (handled by GymSwarm.update() at scene level).
  // No advance-cue sound is used per operator feedback.
});

describe('Swarm — shot probability gate (AH-0MU0F1T2H003B4K0)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.clearAllMocks();
  });

  function makeSwarmWith(config: {
    shotProbability?: number;
    rng?: () => number;
  }): Swarm {
    const scene = booted!.scene;
    return new Swarm(scene, {
      x: 100, y: 100, formationOffset: { row: 0, col: 0 }, ...config,
    }, 0);
  }

  it('a forced-success roll fires a coordinated burst bullet', async () => {
    booted = await bootScene([HarnessScene]);
    const swarm = makeSwarmWith({ shotProbability: 0.25, rng: () => 0.1 });
    swarm.shootEnabled = true;
    expect(swarm.tryFireBurstBullet(1_000_000)).not.toBeNull();
  });

  it('a forced-failure roll skips, emits no bullet, and consumes the cycle', async () => {
    booted = await bootScene([HarnessScene]);
    const swarm = makeSwarmWith({ shotProbability: 0.25, rng: () => 0.9 });
    swarm.shootEnabled = true;
    const t0 = 1_000_000;
    expect(swarm.tryFireBurstBullet(t0)).toBeNull();
    // Cycle consumed — still nothing inside the interval.
    expect(swarm.tryFireBurstBullet(t0 + SWARM_BURST_INTERVAL - 1)).toBeNull();
    // Next elapsed cycle rolls again (also forced failure).
    expect(swarm.tryFireBurstBullet(t0 + SWARM_BURST_INTERVAL)).toBeNull();
  });

  it('defaults shotProbability to 1.0 when omitted and always fires', async () => {
    booted = await bootScene([HarnessScene]);
    const swarm = makeSwarmWith({});
    swarm.shootEnabled = true;
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.999999);
    const bullet = swarm.tryFireBurstBullet(1_000_000);
    spy.mockRestore();
    expect(bullet).not.toBeNull();
  });

  it('a deterministic 1-in-4 forced sequence emits ~1 bullet per 4 cycles per member', async () => {
    booted = await bootScene([HarnessScene]);
    // The Swarm constructor consumes three random draws (split timer,
    // cluster phase, cluster bias) and each successful volley consumes one
    // more (burst spread). Neutralise those with 0.5 and drive the shot gate
    // from a repeating three-fail/one-success pattern (AH-0MUY08V6W001SJJN).
    let constructorDraws = 3;
    let spreadPending = false;
    let rollIndex = 0;
    const pattern = [false, false, false, true];
    const rng = () => {
      if (constructorDraws > 0) {
        constructorDraws -= 1;
        return 0.5;
      }
      if (spreadPending) {
        spreadPending = false;
        return 0.5;
      }
      const success = pattern[rollIndex % pattern.length];
      rollIndex += 1;
      if (success) spreadPending = true;
      return success ? 0.1 : 0.9;
    };
    const swarm = makeSwarmWith({ shotProbability: 0.25, rng });
    swarm.shootEnabled = true;
    const t0 = 1_000_000;

    let fired = 0;
    for (let cycle = 0; cycle < 8; cycle++) {
      if (swarm.tryFireBurstBullet(t0 + cycle * SWARM_BURST_INTERVAL) !== null) fired++;
    }
    // 8 cycles at 25% under the forced 3-fail/1-success pattern → exactly 2.
    expect(fired).toBe(2);
  });
});
// ── AC2: Swarm SFX wiring (AH-0MU3VPIA900697E8) ─────────────────────

describe('Swarm SFX wiring (AH-0MU3VPIA900697E8)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.clearAllMocks();
  });

  function makeSwarm(
    x: number,
    y: number,
    offset: FormationOffset = { row: 0, col: 0 },
  ): Swarm {
    return new Swarm(booted!.scene, {
      x,
      y,
      formationOffset: offset,
    }, 0);
  }

  it('plays playSwarmBurstSound on tryFireBurstBullet', async () => {
    booted = await bootScene([HarnessScene]);
    const burstSpy = vi.spyOn(effectsModule, 'playSwarmBurstSound');

    const swarm = makeSwarm(100, 100);
    const t0 = 1_000_000;

    swarm.shootEnabled = true;
    const bullet = swarm.tryFireBurstBullet(t0);

    expect(bullet).not.toBeNull();
    expect(burstSpy).toHaveBeenCalledTimes(1);
  });

  it('does not play SFX when shotProbability fails', async () => {
    booted = await bootScene([HarnessScene]);
    const burstSpy = vi.spyOn(effectsModule, 'playSwarmBurstSound');

    const swarm = new Swarm(booted.scene, {
      x: 100,
      y: 100,
      formationOffset: { row: 0, col: 0 },
      shotProbability: 0,
    }, 0);

    swarm.shootEnabled = true;
    const bullet = swarm.tryFireBurstBullet(1_000_000);

    expect(bullet).toBeNull();
    expect(burstSpy).not.toHaveBeenCalled();
  });
});

// ── Swarm coordinated-burst projectile identity (AH-0MV822E4T006F37Y) ──────

describe('Swarm — coordinated-burst projectile identity (AH-0MV822E4T006F37Y)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.clearAllMocks();
  });

  it('fires tiny fast flecks with the shared identity: one launch pop + rotated flecks', async () => {
    booted = await bootScene([HarnessScene]);
    const scene = booted.scene;
    const swarm = new Swarm(
      scene,
      { x: 240, y: 300, formationOffset: { row: 0, col: 0 }, rng: () => 0.5 },
      0,
    );

    const graphicsBefore = scene.children.list.filter(
      (c): c is Phaser.GameObjects.Graphics =>
        c instanceof Phaser.GameObjects.Graphics,
    ).length;

    swarm.shootEnabled = true;
    const bullet = swarm.tryFireBurstBullet(1_000_000);
    expect(bullet).not.toBeNull();

    // Bullets are cached-texture images (AH-0MW2DAY2L004QSKF), so the only
    // new Graphics is the one cyan launch pop at the member body — the
    // enemy-side fire VFX per emitted fleck.
    const graphicsAfter = scene.children.list.filter(
      (c): c is Phaser.GameObjects.Graphics =>
        c instanceof Phaser.GameObjects.Graphics,
    ).length;
    expect(graphicsAfter).toBe(graphicsBefore + 1);

    // The identity fleck keeps the established cyan bullet colour (the shared
    // impact pass tints the hit flash with it).
    expect(bullet!.color).toBe(SWARM_BULLET_COLOR);

    // The fleck is rotated to fly nose-first along its spread heading.
    const heading = Math.atan2(bullet!.vy, bullet!.vx);
    let rotation = bullet!.graphics.rotation;
    let expected = heading;
    if (rotation - expected > Math.PI) rotation -= Math.PI * 2;
    if (rotation - expected < -Math.PI) rotation += Math.PI * 2;
    expect(rotation).toBeCloseTo(expected, 5);
  });
});


// ── Shared movement path: bounce entries + slot-swap churn (AH-0MXCE2FSZ0020NUF) ──

describe('Swarm shared movement path — bounce entries + slot-swap churn (AH-0MXCE2FSZ0020NUF)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  function seededSwarm(
    seed: number,
    extra: Partial<ConstructorParameters<typeof Swarm>[1]> = {},
  ): Swarm {
    return new Swarm(
      booted!.scene,
      {
        x: 100,
        y: 100,
        formationOffset: { row: 0, col: 0 },
        rng: createSeededRng(seed),
        ...extra,
      },
      0,
    );
  }

  it('keeps its cluster-drift component and layers the shared bounce + slot-swap paths', async () => {
    booted = await bootScene([HarnessScene]);
    const before = ENEMY_MOVEMENT_REGISTRY.size;

    const swarm = seededSwarm(7);

    // The retained cluster motion stays a registered component; the shared
    // bounce entry and slot-swap churn layer on top through config.movementPath.
    expect(swarm.movementId).toBe(SWARM_CLUSTER_DRIFT_ID);
    expect(ENEMY_MOVEMENT_REGISTRY.size).toBe(before + 1);
    expect(
      Object.prototype.hasOwnProperty.call(Swarm.prototype, 'applyFormationPosition'),
    ).toBe(false);
    expect(swarm.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'bounce',
      'slot-swap',
    ]);
    swarm.destroy();
    expect(ENEMY_MOVEMENT_REGISTRY.size).toBe(before);
  });

  it('matches the shared bounce + slot-swap steps tick-for-tick (no divergent copy)', async () => {
    booted = await bootScene([HarnessScene]);
    const DT = 0.05;

    const swarm = seededSwarm(21);
    const twin = seededSwarm(21);
    // The reference run is built from the same shared vocabulary — the
    // Swarm's path may only come from that seam.
    const reference = createMovementPathRun(
      SWARM_MOVEMENT_PATH,
      createSeededRng(21),
    );

    for (let frame = 0; frame < 400; frame++) {
      const got = advanceMovementPath(swarm.movementPathRun, DT);
      const other = advanceMovementPath(twin.movementPathRun, DT);
      const expected = advanceMovementPath(reference, DT);
      expect(got.x, `x frame ${frame}`).toBeCloseTo(expected.x, 10);
      expect(got.y, `y frame ${frame}`).toBeCloseTo(expected.y, 10);
      expect(other.x, `twin x frame ${frame}`).toBeCloseTo(got.x, 10);
      expect(other.y, `twin y frame ${frame}`).toBeCloseTo(got.y, 10);
    }
    swarm.destroy();
    twin.destroy();
  });

  it('traces a visibly distinct path from plain driftX: a delayed bounce entry plus slot-swap churn, bounded for readability', async () => {
    booted = await bootScene([HarnessScene]);
    const DT = 1 / 60;
    const spacingX = 28;
    const spacingY = 24;
    const baseX = 100;
    const baseY = 100;
    const frames = Math.round(8 / DT);

    // A constant rng makes both swarms share the same cluster-drift draws, so
    // the difference between them is exactly the layered shared path.
    const swarm = new Swarm(
      booted!.scene,
      { x: baseX, y: baseY, formationOffset: { row: 0, col: 0 }, rng: () => 0.5 },
      0,
    );
    const control = new Swarm(
      booted!.scene,
      {
        x: baseX,
        y: baseY,
        formationOffset: { row: 0, col: 0 },
        rng: () => 0.5,
        movementPath: [],
      },
      0,
    );

    let maxPathX = 0;
    let maxPathY = 0;
    let maxControlX = 0;
    let maxControlY = 0;
    let noVerticalBeforeEntry = true;
    let bounceSettledAfter = true;
    let slotSwapContinuedAfterBounce = false;
    const MAX_PATH_X = SWARM_BOUNCE_DISTANCE_X_PX + SWARM_SLOT_SWAP_PARTNER_X_PX;
    const MAX_PATH_Y = 11; // shared bounce traces ±distanceY/2

    for (let frame = 0; frame < frames; frame++) {
      const off = advanceMovementPath(swarm.movementPathRun, DT);
      swarm.applyFormationPosition(
        baseX + off.x,
        baseY + off.y,
        DT,
        spacingX,
        spacingY,
      );
      control.applyFormationPosition(baseX, baseY, DT, spacingX, spacingY);

      const dx = swarm.x - control.x;
      const dy = swarm.y - control.y;
      const t = (frame + 1) * DT;

      maxPathX = Math.max(maxPathX, Math.abs(dx));
      maxPathY = Math.max(maxPathY, Math.abs(dy));
      maxControlX = Math.max(maxControlX, Math.abs(control.x - baseX));
      maxControlY = Math.max(maxControlY, Math.abs(control.y - baseY));

      if (t <= SWARM_BOUNCE_ENTRY_DELAY_SECONDS + 1e-9 && Math.abs(dy) > 1e-9) {
        noVerticalBeforeEntry = false;
      }
      if (
        t > SWARM_BOUNCE_ENTRY_DELAY_SECONDS + 0.8 + 0.1 &&
        Math.abs(dy) > 1e-9
      ) {
        bounceSettledAfter = false;
      }
      if (
        t > SWARM_BOUNCE_ENTRY_DELAY_SECONDS + 1 &&
        Math.abs(dx) > SWARM_SLOT_SWAP_PARTNER_X_PX * 0.95
      ) {
        slotSwapContinuedAfterBounce = true;
      }

      // The layered path stays readably bounded: one formation column of
      // slot-swap plus the bounded bounce bank.
      expect(Math.abs(off.x), `path x frame ${frame}`).toBeLessThanOrEqual(
        MAX_PATH_X + 1e-6,
      );
      expect(Math.abs(off.y), `path y frame ${frame}`).toBeLessThanOrEqual(
        MAX_PATH_Y + 1e-6,
      );
    }

    // A bounce entry really ran (both axes; plain driftX would leave the path
    // offset at zero and fail these), delayed past the spawn window and then
    // settled on the slot, while slot-swap churn keeps cycling afterwards.
    expect(maxPathY).toBeGreaterThan(MAX_PATH_Y * 0.8);
    expect(maxPathX).toBeGreaterThan(SWARM_BOUNCE_DISTANCE_X_PX * 0.9);
    expect(noVerticalBeforeEntry).toBe(true);
    expect(bounceSettledAfter).toBe(true);
    expect(slotSwapContinuedAfterBounce).toBe(true);
    // The retained cluster drift alone is much smaller than the layered path,
    // so the upgraded Swarm does not read as the plain wiggle/drift.
    expect(maxPathX).toBeGreaterThan(maxControlX * 3);
    expect(maxPathY).toBeGreaterThan(maxControlY);
    swarm.destroy();
    control.destroy();
  });

  it('is deterministic: identically seeded Swarms replay the same combined motion; different seeds diverge', async () => {
    booted = await bootScene([HarnessScene]);
    const DT = 1 / 60;
    const spacingX = 28;
    const spacingY = 24;
    const a = seededSwarm(42);
    const b = seededSwarm(42);
    const c = seededSwarm(43);

    let diverged = false;
    for (let frame = 0; frame < 480; frame++) {
      const offA = advanceMovementPath(a.movementPathRun, DT);
      a.applyFormationPosition(100 + offA.x, 100 + offA.y, DT, spacingX, spacingY);
      const offB = advanceMovementPath(b.movementPathRun, DT);
      b.applyFormationPosition(100 + offB.x, 100 + offB.y, DT, spacingX, spacingY);
      const offC = advanceMovementPath(c.movementPathRun, DT);
      c.applyFormationPosition(100 + offC.x, 100 + offC.y, DT, spacingX, spacingY);

      expect(b.x, `x frame ${frame}`).toBeCloseTo(a.x, 10);
      expect(b.y, `y frame ${frame}`).toBeCloseTo(a.y, 10);
      if (Math.abs(c.x - a.x) > 1e-9 || Math.abs(c.y - a.y) > 1e-9) {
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
    const zero = seededSwarm(13, { movementPath: [] });
    expect(zero.movementPathRun?.entries).toEqual([]);
    const off = advanceMovementPath(zero.movementPathRun, 0.5);
    expect(off.x).toBe(0);
    expect(off.y).toBe(0);
    zero.destroy();

    const custom = seededSwarm(13, { movementPath: { id: 'bounce' } });
    expect(custom.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'bounce',
    ]);
    custom.destroy();
  });
});
