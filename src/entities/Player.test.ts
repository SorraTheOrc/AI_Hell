/**
 * Tests for the Player entity — verifies that the config module
 * integration wires thrust / maxSpeed through correctly, and that
 * setConfig live-tunes the physics at runtime.
 *
 * Uses the same Phaser-boot pattern as the gym scene tests (happy-dom
 * stubs canvas rendering; no pixel-level assertions needed) — the player
 * gym scene (`GymPlayer`) is booted directly so the ship entity is on
 * the display list.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import Phaser from 'phaser';

import { advanceGame, bootScene, BootedGame } from '../test/gameHarness';
import { ShipConfig, DEFAULT_CONFIG } from '../core/config';
import { seedConfigStore } from '../core/configStore';
import { PLAYER_BULLET_SPEED, POWER_UP_SLOT_CAP, WEAPON_TIMEOUT_MS } from '../core/constants';
import { DEFAULT_RULES, RULES_STORAGE_KEY, saveRules } from '../core/rules';
import { createBeatClock, isOnGrid } from '../utils/beat';
import { euclidPattern, isOnset } from '../utils/euclid';
import { isOnBeatGrid, WEAPON_CATALOGUE, type WeaponId } from '../utils/weapons';
import { resolveWeaponAtLevel } from '../utils/weaponLevels';
import {
  EVOLVED_WEAPON_IDS,
  resolveEvolvedWeaponPattern,
} from '../utils/weaponEvolutions';
import {
  HANGAR_WAR_DEPLOYMENT_KIND,
  applyHangarWarDeployment,
  type HangarWarDeployment,
} from '../scenes/hangarWar/hangarDeployment';
import { Player } from './Player';
import { GymPlayer } from '../scenes/gym/GymPlayer';
import * as effects from '../audio/effects';

/** fourDirectional variant of the built-in default (the app default is now Asteroids),
 *  used by tests that exercise the directional movement model. */
const FOUR_DIR_CONFIG: ShipConfig = { ...DEFAULT_CONFIG, controlScheme: 'fourDirectional' };

describe('Player ship entity', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    document.body.innerHTML = '<div id="game-container"></div>';
    // These tests exercise the fourDirectional movement model; the ship
    // default is now Asteroids, so seed the scheme explicitly.
    seedConfigStore([], { ...FOUR_DIR_CONFIG, controlScheme: 'fourDirectional' });
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    document.body.innerHTML = '';
  });

  const tick = () => advanceGame(booted!.game, 200);

  async function bootPlayerScene(): Promise<Phaser.Scene> {
    booted = await bootScene([GymPlayer]);
    return booted!.scene;
  }

  const playerOf = (scene: Phaser.Scene) => {
    const children = scene.sys.displayList.getChildren();
    return children.find((c) => c instanceof Player) as Player | undefined;
  };

  // ── Body shape (direction-neutral hexagon) ─────────────────────

  it('draws a direction-neutral hexagon hull: 6 edges at circumradius shipSize/2 (AC1+AC2)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Capture the body path vertices as the renderer issues them.
    // Idle (no input) → only the hull is drawn, no flame commands.
    const moveTo = { x: 0, y: 0 };
    const vertices: Array<{ x: number; y: number }> = [];
    const moveToSpy = vi
      .spyOn(player!, 'moveTo')
      .mockImplementation((x: number, y: number) => {
        moveTo.x = x;
        moveTo.y = y;
        return player!;
      });
    const lineToSpy = vi
      .spyOn(player!, 'lineTo')
      .mockImplementation((x: number, y: number) => {
        vertices.push({ x, y });
        return player!;
      });

    // A redraw of the body: setConfig always re-draws immediately.
    player!.setConfig(FOUR_DIR_CONFIG);

    // Hexagon → exactly 6 edge segments (the old chevron had 4);
    // no flame is drawn while idle, so 6 is the whole hull.
    expect(lineToSpy).toHaveBeenCalledTimes(6);

    // AC2 — circumradius equals shipSize / 2 (default 20 → 10): every
    // vertex lies on a circle of radius 10 around the hull centre.
    // The explicit closing edge returns to the start vertex, so dedupe.
    const half = FOUR_DIR_CONFIG.shipSize / 2;
    const all: Array<{ x: number; y: number }> = [];
    for (const v of [{ x: moveTo.x, y: moveTo.y }, ...vertices]) {
      if (!all.some((p) => p.x === v.x && p.y === v.y)) all.push(v);
    }
    expect(all).toHaveLength(6);
    for (const v of all) {
      expect(Math.hypot(v.x, v.y)).toBeCloseTo(half, 5);
    }

    // AC1 — direction-neutral: a regular hexagon's vertices are spaced
    // exactly 60° apart, so the shape is invariant under 60° rotation
    // (and trivially under the required 90°).
    const angles = all
      .map((v) => Math.atan2(v.y, v.x))
      .sort((a, b) => a - b);
    for (let i = 1; i < angles.length; i++) {
      expect(angles[i] - angles[i - 1]).toBeCloseTo(Math.PI / 3, 5);
    }

    moveToSpy.mockRestore();
    lineToSpy.mockRestore();
  });

  it('keeps the hull colour config-driven via setConfig (AC4)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    const lineStyleSpy = vi.spyOn(player!, 'lineStyle');
    const recoloured = { ...FOUR_DIR_CONFIG, shipColor: 0xff00ff };
    player!.setConfig(recoloured);

    // The ship body is stroked with the new shipColor (lineStyle called
    // with width 2, the configured colour, alpha 1 — same neon style as
    // the chevron, no fill).
    expect(lineStyleSpy).toHaveBeenCalledWith(
      2,
      recoloured.shipColor,
      1,
    );
  });

  // ── Engine ports at the cardinal hull points (AC1+AC2) ─────────

  it('draws four small engine ports at the cardinal hull points (AC1+AC2)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    const arcSpy = vi.spyOn(player!, 'arc');
    player!.setConfig(FOUR_DIR_CONFIG); // full redraw of body + ports

    // AC1 — exactly four port indicators, one per cardinal point.
    expect(arcSpy).toHaveBeenCalledTimes(4);

    // Port positions use the hull radius (= shipSize / 2):
    // top (0, -r), bottom (0, +r), left (-r, 0), right (+r, 0).
    const r = FOUR_DIR_CONFIG.shipSize / 2;
    const centers = arcSpy.mock.calls.map((c) => ({ x: c[0], y: c[1] }));
    expect(centers).toContainEqual({ x: 0, y: -r });
    expect(centers).toContainEqual({ x: 0, y: r });
    expect(centers).toContainEqual({ x: -r, y: 0 });
    expect(centers).toContainEqual({ x: r, y: 0 });
  });

  // ── Flame originates from the opposing engine port (AC3) ─────────

  it('anchors the flame at the engine port opposing the thrust, not the hull centre (AC3)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    const calls: Array<{ x: number; y: number }> = [];
    vi.spyOn(player!, 'moveTo').mockImplementation(
      (x: number, y: number) => {
        calls.push({ x, y });
        return player!;
      },
    );

    // Thrust right → the LEFT engine fires: its port sits at (-r, 0),
    // i.e. x = -10 with the default shipSize=20.
    player!.setInput({ up: false, down: false, left: false, right: true });
    player!.preUpdate(0, 500); // grow the flame → redraw draws it

    const r = FOUR_DIR_CONFIG.shipSize / 2;
    // Outer flame wing vertices sit at the port x-offset (-r), never at
    // the hull centre (x = 0). Exact vertex: (-r, -r*0.6)=(-10,-6).
    expect(calls).toContainEqual({ x: -r, y: -r * 0.6 });
    expect(calls.some((c) => c.x > -r - 0.001 && c.x < 0 && c.y === 0)).toBe(false);
  });

  // ── Per-engine flames (AH-0MTBOLP3Z005VRR9 AC1–AC5) ─────────────

  it('fires exactly the opposing engine on cardinal thrust (AC1)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Thrust right → the LEFT engine opposes it: it is the only port
    // with a flame, grown to the full default max (15px) after 0.5s.
    player!.setInput({ up: false, down: false, left: false, right: true });
    player!.preUpdate(0, 500);

    const lens = player!.getFlameLengths();
    expect(lens.left).toBeCloseTo(15, 2);
    expect(lens.right).toBe(0);
    expect(lens.top).toBe(0);
    expect(lens.bottom).toBe(0);
  });

  it('fires the two opposing engines on diagonal thrust (AC2)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Up+right → bottom (opposing up) and left (opposing right) both
    // fire at full component scale.
    player!.setInput({ up: true, down: false, left: false, right: true });
    player!.preUpdate(0, 500);

    const lens = player!.getFlameLengths();
    expect(lens.bottom).toBeCloseTo(15, 2);
    expect(lens.left).toBeCloseTo(15, 2);
    expect(lens.top).toBe(0);
    expect(lens.right).toBe(0);
  });

  it('draws no flames from any port when no thrust key is held (AC3)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    player!.preUpdate(0, 500);
    expect(player!.getFlameLengths()).toEqual({
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
    });
  });

  it('decays the old engine and grows the new one when turning at full flame', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    player!.setInput({ up: true, down: false, left: false, right: false });
    player!.preUpdate(0, 500);
    expect(player!.getFlameLengths().bottom).toBeCloseTo(15, 2);

    // Turn to thrusting right: the bottom flame must fully decay and the
    // left flame grow — no lingering flame at the old port.
    player!.setInput({ up: false, down: false, left: false, right: true });
    player!.preUpdate(0, 500);

    const lens = player!.getFlameLengths();
    expect(lens.bottom).toBe(0);
    expect(lens.left).toBeCloseTo(15, 2);
  });

  it('targets each engine max at shipSize × thrustFlameLength × component scale (AC5)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Full component scale (1.0) → max = 20 × 1 × 1 = 20px for the left
    // engine (fractional component scales are unit-tested in
    // engineSelection.test.ts; here the wiring multiplies them in).
    player!.setConfig({ ...FOUR_DIR_CONFIG, shipSize: 20, thrustFlameLength: 1 });
    player!.setInput({ up: false, down: false, left: false, right: true });
    player!.preUpdate(0, 500);

    expect(player!.getFlameLengths().left).toBeCloseTo(20, 2);
  });

  // ── Child AH-0MTBOMP93002AC25: AC1/AC2/AC5 structural coverage ──
  // was provided inline by children 2–4 (hexagon 6-edge test,
  // 4-port arc test, no-thrust test above) to avoid duplicating them.
  // This child adds the remaining AC3/AC4 location assertions, the
  // fractional-component scaling test (AC6), and the setConfig
  // regression test (AC7).

  it('positions diagonal flames at the two opposing engine ports (AC4 location)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    const calls: Array<{ x: number; y: number }> = [];
    vi.spyOn(player!, 'moveTo').mockImplementation(
      (x: number, y: number) => {
        calls.push({ x, y });
        return player!;
      },
    );

    // Up+right → bottom and left engines fire. The outer flame wing
    // vertices sit at the bottom port (−r·0.6, r) and the left port
    // (−r, −r·0.6).
    player!.setInput({ up: true, down: false, left: false, right: true });
    player!.preUpdate(0, 500);

    const r = FOUR_DIR_CONFIG.shipSize / 2;
    expect(calls).toContainEqual({ x: -r * 0.6, y: r });
    expect(calls).toContainEqual({ x: -r, y: -r * 0.6 });
  });

  it('scales diagonal flames by mixed components — up 0.5, right 1.0 (AC6)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Fractional thrust: dx=1 (right) and dy=−0.5 (up). The bottom
    // engine (opposing up) grows toward half the max length, the left
    // engine (opposing right) toward the full length.
    player!.setThrustComponents(1, -0.5);
    player!.preUpdate(0, 500);

    const lens = player!.getFlameLengths();
    expect(lens.left).toBeCloseTo(15, 2); // component 1.0 → full max
    expect(lens.bottom).toBeCloseTo(7.5, 2); // component 0.5 → half max
    expect(lens.top).toBe(0);
    expect(lens.right).toBe(0);
  });

  it('setConfig re-draws the hexagon body, ports, and flame colours live (AC7)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    const lineToSpy = vi.spyOn(player!, 'lineTo');
    const arcSpy = vi.spyOn(player!, 'arc');
    const lineStyleSpy = vi.spyOn(player!, 'lineStyle');

    const retuned = {
      ...FOUR_DIR_CONFIG,
      shipColor: 0x00ff00,
      thrustFlameColor: 0xff0000,
      shipSize: 30,
    };
    player!.setConfig(retuned);

    // Body re-drawn with the new shipColor (6-edge hexagon, no fill)
    // and the four engine ports still present.
    expect(lineToSpy.mock.calls.length).toBeGreaterThanOrEqual(6);
    expect(arcSpy).toHaveBeenCalledTimes(4);
    expect(lineStyleSpy).toHaveBeenCalledWith(2, retuned.shipColor, 1);
  });

  // ── Physics via config ───────────────────────────────────────────

  it('uses the loaded config for physics by default', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Start at centre y=270. Thrust up for 1 second.
    // maxSpeed=175: velocity clamps to 175 in 1 tick.
    // Position: 270 - 175 = 95 (no wrap).
    const startY = player!.y;
    player!.setInput({ up: true, down: false, left: false, right: false });
    player!.physicsTick(1, scene.scale.width, scene.scale.height);

    const yAfterThrust = player!.y;
    expect(yAfterThrust).not.toBe(startY);

    // With default maxSpeed=175 the ship should land at ~95.
    expect(yAfterThrust).toBeCloseTo(95, 0);
  });

  it('setConfig updates physics so max-speed clamping changes', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Reset to centre (zero velocity from game start).
    player!.setPosition(480, 270);

    // Set a very low maxSpeed.
    const lowConfig: ShipConfig = { ...FOUR_DIR_CONFIG, maxSpeed: 50 };
    player!.setConfig(lowConfig);

    // Thrust up 1 second. With maxSpeed=50: vy=-50, y=270-50=220.
    player!.setInput({ up: true, down: false, left: false, right: false });
    player!.physicsTick(1, scene.scale.width, scene.scale.height);
    const yLowSpeed = player!.y;
    expect(yLowSpeed).toBeCloseTo(220, 0);

    // setConfig back to default maxSpeed=175.
    player!.setConfig(FOUR_DIR_CONFIG);

    // Thrust up 1 second again. With maxSpeed=175: vy=-175,
    // y=220-175=45 (no wrap).
    player!.physicsTick(1, scene.scale.width, scene.scale.height);
    const yDefaultSpeed = player!.y;
    expect(yDefaultSpeed).toBeCloseTo(45, 0);

    // The ship moved further upward (lower y) at default maxSpeed than
    // at the low maxSpeed, confirming setConfig changed the physics.
    expect(yDefaultSpeed).toBeLessThan(yLowSpeed);
  });

  // ── Live thruster config (AH-0MV85WFWD0029DL7) ───────────────────

  it('getThrusterConfig returns the loaded forward + reverse thruster physics', async () => {
    const player = await freshPlayer();

    expect(player.getThrusterConfig()).toEqual({
      thrustAcceleration: 300,
      maxSpeed: 175,
      frictionDeceleration: 100,
      reverseEnabled: true,
      reverseAcceleration: 200,
      reverseMaxSpeed: 120,
    });
  });

  it('getThrusterConfig reflects setConfig changes live (effective config)', async () => {
    const player = await freshPlayer();

    player.setConfig({
      ...FOUR_DIR_CONFIG,
      thrustAcceleration: 600,
      maxSpeed: 250,
      frictionDeceleration: 40,
      asteroidsReverseEnabled: false,
      asteroidsReverseThrustAcceleration: 90,
      asteroidsReverseMaxSpeed: 60,
    });

    expect(player.getThrusterConfig()).toEqual({
      thrustAcceleration: 600,
      maxSpeed: 250,
      frictionDeceleration: 40,
      reverseEnabled: false,
      reverseAcceleration: 90,
      reverseMaxSpeed: 60,
    });
  });

  // ── Live aim physics seam (AH-0MWR04ZDU0005O8J) ────────────────

  it("getProjectileSpeed reports the ship's primary travelling-shot speed", async () => {
    const player = await freshPlayer();

    // The aim solve's time of flight is the ship's own travelling shot, not the
    // enemy-bullet tell constant (AH-0MWR04ZDU0005O8J · AC2).
    expect(player.getProjectileSpeed()).toBe(PLAYER_BULLET_SPEED);
  });

  it('getEffectiveWeaponRange reports the reach of the active loadout', async () => {
    const player = await freshPlayer();
    const cannon = player.getWeaponDef('cannon');
    // Travelling shots fly at PLAYER_BULLET_SPEED and expire after the
    // weapon's lifetime, so the reach is their product
    // (AH-0MWPOET5A002IPTP · fire-discipline remediation).
    expect(player.getEffectiveWeaponRange()).toBeCloseTo(
      PLAYER_BULLET_SPEED * cannon.bulletLifetime,
      6,
    );
  });

  it('getEffectiveWeaponRange takes the farthest reach in the loadout', async () => {
    const player = await freshPlayer();
    const before = player.getEffectiveWeaponRange();
    player.equipWeapon('railgun', true);
    const railgun = player.getWeaponDef('railgun');
    expect(player.getEffectiveWeaponRange()).toBeCloseTo(
      Math.max(before, PLAYER_BULLET_SPEED * railgun.bulletLifetime),
      6,
    );
  });

  // ── Per-weapon reach seam (AH-0MXLUFQ5C005ZID4) ──────────────────

  it('getWeaponReaches reports the reach of every active weapon in active order', async () => {
    const player = await freshPlayer();
    player.equipWeapon('spread');
    player.equipWeapon('railgun', true);
    const active = player.getActiveWeapons();
    const reaches = player.getWeaponReaches();

    // Permanent weapons (cannon, railgun) precede the timed weapon.
    expect(active).toEqual(['cannon', 'railgun', 'spread']);
    expect(reaches).toHaveLength(active.length);
    active.forEach((weaponId, index) => {
      const def = player.getWeaponDef(weaponId);
      const expected = def.hitscan
        ? def.hitscan.length
        : def.aoe
          ? def.aoe.trigger === 'onRandom'
            ? (def.aoe.projectileSpeed ?? PLAYER_BULLET_SPEED) *
              def.bulletLifetime
            : def.aoe.radius
          : PLAYER_BULLET_SPEED * def.bulletLifetime;
      expect(reaches[index]).toBeCloseTo(expected, 6);
    });
    // The scalar getter still returns the maximum reach unchanged.
    expect(player.getEffectiveWeaponRange()).toBeCloseTo(Math.max(...reaches), 6);
  });

  it('getWeaponReaches returns an empty array for an empty loadout', async () => {
    const player = await freshPlayer();
    vi.spyOn(player, 'getActiveWeapons').mockReturnValue([]);

    expect(player.getWeaponReaches()).toEqual([]);
    expect(player.getEffectiveWeaponRange()).toBe(0);
  });

  it('getWeaponReaches reflects bulletLifetime upgrades', async () => {
    const player = await freshPlayer();
    player.equipWeapon('spread');
    const before = player.getWeaponReaches();
    const baseSpread = player.getWeaponDef('spread');
    expect(before[1]).toBeCloseTo(
      PLAYER_BULLET_SPEED * baseSpread.bulletLifetime,
      6,
    );

    // A second collection raises the weapon's level, applying the
    // bulletLifetime multiplier through getWeaponDef.
    player.equipWeapon('spread');
    const after = player.getWeaponReaches();
    const upgradedSpread = player.getWeaponDef('spread');
    expect(upgradedSpread.bulletLifetime).toBeGreaterThan(
      baseSpread.bulletLifetime,
    );
    expect(after[1]).toBeGreaterThan(before[1] as number);
    expect(after[1]).toBeCloseTo(
      PLAYER_BULLET_SPEED * upgradedSpread.bulletLifetime,
      6,
    );
  });

  it('getWeaponReaches returns a fresh array copy on each call', async () => {
    const player = await freshPlayer();
    const first = player.getWeaponReaches();
    const second = player.getWeaponReaches();
    expect(first).not.toBe(second);
    expect(first).toEqual(second);
  });

  // ── Thrust flame animation ───────────────────────────────────────

  it('starts with no flame (length 0), and idle frames do not animate it', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    expect(player!.getFlameLength()).toBe(0);

    // Idle frames with no input must not grow a flame.
    player!.preUpdate(0, 16);
    expect(player!.getFlameLength()).toBe(0);
  });

  it('grows the flame while thrusting and decays it at release (AC1 + AC3)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Default config: shipSize=20, thrustFlameLength=0.75 → max 15px;
    // growth time-to-full at 300 thrust = 0.03s.
    player!.setInput({ up: true, down: false, left: false, right: false });
    player!.preUpdate(0, 500); // 0.5s of thrust → full length
    expect(player!.getFlameLength()).toBeCloseTo(15, 2);

    // Release: decay is 4× growth (2000 px/s) → back to 0 in ~0.008s.
    player!.setInput({ up: false, down: false, left: false, right: false });
    player!.preUpdate(0, 125);
    expect(player!.getFlameLength()).toBe(0);
  });

  it('reaches the full length with enough thrust, regardless of frame rate (AC4)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Growth is dt-based, so the frame rate does not matter: 0.5s of
    // thrust spread over many small frames reaches the same full length
    // (default config → max 15px) as a single 0.5s step.
    player!.setInput({ up: true, down: false, left: false, right: false });
    for (let i = 0; i < 32; i++) player!.preUpdate(0, 16); // 512 ms total
    expect(player!.getFlameLength()).toBeCloseTo(15, 2);

    // Held at full length: flame stays at max (no flicker/overshoot).
    player!.preUpdate(0, 16);
    expect(player!.getFlameLength()).toBe(15);
  });

  it('targets the current setConfig max length mid-growth (AC4)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    player!.setInput({ up: true, down: false, left: false, right: false });
    player!.preUpdate(0, 20); // 0.02s → 10px toward the default 15px max
    expect(player!.getFlameLength()).toBeLessThan(15);

    // Ship grows to 40px with flame multiplier 1 → new max 40px.
    player!.setConfig({ ...FOUR_DIR_CONFIG, shipSize: 40, thrustFlameLength: 1 });
    player!.preUpdate(0, 20); // continues growing past the old 15px ceiling
    const lenAfterRetarget = player!.getFlameLength();
    expect(lenAfterRetarget).toBeGreaterThan(15);
    expect(lenAfterRetarget).toBeLessThanOrEqual(40);

    // A smaller max set mid-growth clamps the flame immediately.
    player!.setConfig({ ...FOUR_DIR_CONFIG, thrustFlameLength: 0.1 }); // max = 2
    player!.preUpdate(0, 5);
    expect(player!.getFlameLength()).toBeLessThanOrEqual(2);
  });

  it('redraws while the flame animates and skips redraws when nothing changes (AC5)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    const clearSpy = vi.spyOn(player!, 'clear');

    // Idle: length stays 0 → no redraw churn.
    player!.preUpdate(0, 16);
    expect(clearSpy).not.toHaveBeenCalled();

    // Thrust: the flame appears mid-growth (not toggle-drawn at full
    // length only), so a redraw happens immediately.
    player!.setInput({ up: true, down: false, left: false, right: false });
    player!.preUpdate(0, 16);
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // Not yet full length? still redraws while growing.
    player!.preUpdate(0, 16);
    expect(clearSpy).toHaveBeenCalledTimes(2);

    // At full length with unchanged direction → no further redraws.
    player!.preUpdate(0, 5000);
    clearSpy.mockClear();
    player!.preUpdate(0, 16);
    expect(clearSpy).not.toHaveBeenCalled();

    // Direction change at full length → redraw exactly once.
    player!.setInput({ up: false, down: false, left: true, right: false });
    player!.preUpdate(0, 16);
    expect(clearSpy).toHaveBeenCalledTimes(1);
  });

  it('removes the flame on full decay (final redraw at length 0)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    const clearSpy = vi.spyOn(player!, 'clear');

    // Grow to full, then release and fully decay in one big step.
    player!.setInput({ up: true, down: false, left: false, right: false });
    player!.preUpdate(0, 500);
    player!.setInput({ up: false, down: false, left: false, right: false });
    clearSpy.mockClear();
    player!.preUpdate(0, 125);

    expect(player!.getFlameLength()).toBe(0);
    // The length changed (→ 0), so the final redraw erased the flame.
    expect(clearSpy).toHaveBeenCalled();
  });

  // ── Fresh burst on key change ───────────────────────────────────

  it('resets the flame to 0 when the pressed keys change while thrusting (AC1)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Grow to full with Up held.
    player!.setInput({ up: true, down: false, left: false, right: false });
    player!.preUpdate(0, 500);
    expect(player!.getFlameLength()).toBeCloseTo(15, 2);

    // Switching to Left while still thrusting → fresh burst from 0.
    player!.setInput({ up: false, down: false, left: true, right: false });
    player!.preUpdate(0, 0); // zero-delta change frame → exactly 0
    expect(player!.getFlameLength()).toBe(0);

    // Regrows from 0 in the new direction: 20ms × 500 px/s = 10px.
    player!.preUpdate(0, 20);
    expect(player!.getFlameLength()).toBeCloseTo(10, 1);
    expect(player!.getFlameLength()).toBeLessThan(15);
  });

  it('regrows from 0 at a rate proportional to thrustAcceleration after a key change (AC2)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Force a fresh burst (key change), then measure regrowth over dtMs.
    const regrow = (thrustAcceleration: number, dtMs: number) => {
      player!.setConfig({ ...FOUR_DIR_CONFIG, thrustAcceleration });

      // Alternate keys so each call is a real key change → fresh burst.
      player!.setInput({ up: false, down: false, left: true, right: false });
      player!.preUpdate(0, 0);
      player!.setInput({ up: true, down: false, left: false, right: false });
      player!.preUpdate(0, 0); // change frame → exactly 0
      player!.preUpdate(0, dtMs);
      return player!.getFlameLength();
    };

    // Same dt, higher thrust → longer flame: 10ms at 500 vs 1000 px/s.
    const slow = regrow(300, 10); // ≈5px
    const fast = regrow(600, 10); // ≈10px
    expect(slow).toBeCloseTo(5, 1);
    expect(fast).toBeCloseTo(10, 1);
    expect(fast).toBeGreaterThan(slow);
  });

  it('releasing all keys still decays instead of resetting to 0 instantly (AC3)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    player!.setInput({ up: true, down: false, left: false, right: false });
    player!.preUpdate(0, 500); // full 15px
    expect(player!.getFlameLength()).toBeCloseTo(15, 2);

    // Release all keys → decay path (not an instant reset): a short
    // frame leaves a partial flame shrinking at 4× growth (2000 px/s).
    player!.setInput({ up: false, down: false, left: false, right: false });
    player!.preUpdate(0, 4); // 4ms × 2000 px/s = 8px removed → ~7px remain
    const mid = player!.getFlameLength();
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(15);

    // Fully decayed afterwards.
    player!.preUpdate(0, 100);
    expect(player!.getFlameLength()).toBe(0);
  });

  it('does not reset the flame while the same keys are held (AC4)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    player!.setInput({ up: true, down: false, left: false, right: false });
    player!.preUpdate(0, 0); // change frame → 0
    player!.preUpdate(0, 10);
    const first = player!.getFlameLength();

    // Same keys held → continues growing, never reset back to 0.
    player!.preUpdate(0, 10);
    const second = player!.getFlameLength();
    expect(second).toBeGreaterThan(first);
    expect(second).toBeLessThan(15);

    player!.preUpdate(0, 10);
    const third = player!.getFlameLength();
    expect(third).toBeGreaterThan(second);
  });

  // ── Weapon system: cumulative collection + timed weapons (AC1–AC6) ──

  it('starts with only the permanent cannon active, which never expires (AC1, AC2)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();
    expect(player!.getActiveWeapons()).toEqual(['cannon']);
    expect(player!.getEquippedWeapon()).toBe('cannon');

    // The cannon has no timer: even huge advances leave it active (AC2).
    player!.tickWeaponTimers(WEAPON_TIMEOUT_MS * 100);
    expect(player!.getActiveWeapons()).toEqual(['cannon']);
  });

  it('equipWeapon adds weapons to the active set without replacing (AC1)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();
    expect(player!.getEquippedWeapon()).toBe('cannon');

    // Collecting Spread adds it alongside the cannon — no replacement.
    player!.equipWeapon('spread');
    expect(player!.getActiveWeapons()).toEqual(['cannon', 'spread']);
    expect(player!.hasWeapon('spread')).toBe(true);

    // Collecting Dual on top → all three active simultaneously (fully cumulative).
    player!.equipWeapon('dual');
    expect(player!.getActiveWeapons()).toEqual(['cannon', 'spread', 'dual']);
  });

  it('equipping the cannon is a no-op — it is already active (AC1)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();
    expect(player!.getEquippedWeapon()).toBe('cannon');
    player!.equipWeapon('cannon');
    expect(player!.getActiveWeapons()).toEqual(['cannon']);
  });

  it('each timed weapon has its own independent 10 s countdown (AC2)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Spread collected at t = 0 s...
    player!.equipWeapon('spread');
    player!.tickWeaponTimers(5000); // t = 5 s — spread has 5 s left

    // ...Dual collected at t = 5 s — independent timer (expires at t = 15 s).
    player!.equipWeapon('dual');
    expect(player!.getActiveWeapons()).toEqual(['cannon', 'spread', 'dual']);

    // t = 10 s: spread expires (collected at 0); dual still has 5 s left.
    player!.tickWeaponTimers(5000);
    expect(player!.getActiveWeapons()).toEqual(['cannon', 'dual']);

    // t = 15 s: dual expires too.
    player!.tickWeaponTimers(5000);
    expect(player!.getActiveWeapons()).toEqual(['cannon']);
  });

  it('re-collecting a timed weapon resets only its own timer (AC2)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    player!.equipWeapon('spread');
    player!.equipWeapon('dual');
    player!.tickWeaponTimers(8000); // t = 8 s — both have 2 s left

    // Re-collect Spread at t = 8 s → only Spread's timer resets to 10 s.
    player!.equipWeapon('spread');
    player!.tickWeaponTimers(3000); // t = 11 s
    // Dual (2 s left at t = 8) expired; Spread (7 s left) remains active.
    expect(player!.getActiveWeapons()).toEqual(['cannon', 'spread']);
  });

  it('expired timed weapons are removed from the active set and stop firing (AC2, AC3)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    player!.equipWeapon('rapid');
    expect(player!.tryFire(0.5)).toEqual(['cannon', 'rapid']); // 500 ms ≥ both rates

    // Wait past the 10 s timeout: rapid silently expires and never fires again.
    player!.tickWeaponTimers(WEAPON_TIMEOUT_MS + 1);
    expect(player!.getActiveWeapons()).toEqual(['cannon']);
    expect(player!.tryFire(0.5)).toEqual(['cannon']);
  });

  it('resetWeapon clears all timed weapons, leaving only the cannon (AC4)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();
    player!.equipWeapon('spread');
    player!.equipWeapon('dual');
    player!.equipWeapon('rapid');
    expect(player!.getActiveWeapons().length).toBe(4);

    player!.resetWeapon();
    expect(player!.getActiveWeapons()).toEqual(['cannon']);
    expect(player!.hasWeapon('spread')).toBe(false);
    expect(player!.getEquippedWeapon()).toBe('cannon');
  });

  it('getHeading returns 0° (right) when stationary with no prior movement', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();
    // Ship starts at centre with zero velocity.
    player!.setPosition(480, 270);
    player!.setInput({ up: false, down: false, left: false, right: false });
    expect(player!.getHeading()).toBe(0);
  });

  it('getHeading derives heading from velocity when moving', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();
    player!.setPosition(480, 270);
    player!.setInput({ up: false, down: false, left: false, right: true });
    player!.physicsTick(1, scene.scale.width, scene.scale.height);

    // Moving right → heading should be 0°.
    expect(player!.getHeading()).toBe(0);
  });

  it('getHeading falls back to most-recent heading when stationary (AC7)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();
    player!.setPosition(480, 270);

    // Move right first → heading = 0°.
    player!.setInput({ up: false, down: false, left: false, right: true });
    player!.physicsTick(1, scene.scale.width, scene.scale.height);
    expect(player!.getHeading()).toBe(0);

    // Stop moving → heading should still be 0° (most-recent fallback).
    player!.setInput({ up: false, down: false, left: false, right: false });
    player!.physicsTick(0.5, scene.scale.width, scene.scale.height);
    expect(player!.getHeading()).toBe(0);
  });

  it('getEquippedWeapon reports the most recently collected weapon (backward compat)', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();
    expect(player!.getEquippedWeapon()).toBe('cannon');

    player!.equipWeapon('spread');
    expect(player!.getEquippedWeapon()).toBe('spread');
    player!.equipWeapon('dual');
    expect(player!.getEquippedWeapon()).toBe('dual');

    // When the most recent timed weapon expires, the view falls back to cannon.
    player!.tickWeaponTimers(WEAPON_TIMEOUT_MS);
    expect(player!.getEquippedWeapon()).toBe('cannon');
  });

  it('getWeaponDef returns the definition for a specific weapon, or the primary by default', async () => {
    const scene = await bootPlayerScene();
    await tick();

    const player = playerOf(scene);
    expect(player).toBeDefined();

    // Cannon: single bullet, 375 ms fire rate (2/beat at 80 BPM).
    expect(player!.getWeaponDef('cannon').id).toBe('cannon');
    expect(player!.getWeaponDef('cannon').offsets).toEqual([0]);
    expect(player!.getWeaponDef('cannon').fireRateMs).toBe(375);

    // Per-id lookup works for any catalogue weapon.
    expect(player!.getWeaponDef('spread').offsets).toHaveLength(3);
    // Rapid's cadence carries the level-0 output trim (6/beat → 3/beat,
    // AH-0MVWAVKS0005P9VN) — 250 ms at 80 BPM.
    expect(player!.getWeaponDef('rapid').fireRateMs).toBe(250);

    // No-arg form defaults to the most-recently collected weapon.
    player!.equipWeapon('rapid');
    expect(player!.getWeaponDef().id).toBe('rapid');
  });

  // ── Weapon leveling (parent AH-0MUPMPCB2009J54J) ────────────────

  describe('weapon leveling (AH-0MUPMPCB2009J54J)', () => {
    it('getWeaponLevel defaults to 0 and rises with every collection (AC1/AC2/AC5)', async () => {
      const player = await freshPlayer();
      expect(player.getWeaponLevel('rapid')).toBe(0);
      player.equipWeapon('rapid');
      expect(player.getWeaponLevel('rapid')).toBe(1);
      player.equipWeapon('rapid');
      expect(player.getWeaponLevel('rapid')).toBe(2);
      // Levels are per-weapon and independent.
      expect(player.getWeaponLevel('spread')).toBe(0);
      expect(player.getWeaponLevel('cannon')).toBe(0);
    });

    it('collecting a temporary drop levels up and re-activates the timed duration (AC2)', async () => {
      const player = await freshPlayer();
      player.equipWeapon('spread');
      // Partially consume the 10 s timer.
      player.tickWeaponTimers(WEAPON_TIMEOUT_MS - 100);
      expect(player.hasWeapon('spread')).toBe(true);

      player.equipWeapon('spread'); // re-collect → level up + fresh timer
      expect(player.getWeaponLevel('spread')).toBe(2);
      player.tickWeaponTimers(WEAPON_TIMEOUT_MS - 100);
      expect(player.hasWeapon('spread')).toBe(true);
    });

    it('a field-pickup level is temporary: it reverts when the weapon times out (AC3)', async () => {
      const player = await freshPlayer();
      player.equipWeapon('dual');
      player.equipWeapon('dual');
      expect(player.getWeaponLevel('dual')).toBe(2);

      player.tickWeaponTimers(WEAPON_TIMEOUT_MS + 1);
      expect(player.hasWeapon('dual')).toBe(false);
      // Field pickups only: the temporary level is removed on expiry.
      expect(player.getWeaponLevel('dual')).toBe(0);
      expect(player.getPermanentWeaponLevel('dual')).toBe(0);

      player.equipWeapon('dual');
      expect(player.getWeaponLevel('dual')).toBe(1);
    });

    it('a permanent weapon level survives timeout and is unaffected by temporary expiry (AC2)', async () => {
      const player = await freshPlayer();
      player.equipWeapon('dual', true);
      player.equipWeapon('dual', true);
      expect(player.getWeaponLevel('dual')).toBe(2);
      expect(player.getPermanentWeaponLevel('dual')).toBe(2);

      // A later field pickup adds a temporary stack...
      player.equipWeapon('dual');
      expect(player.getWeaponLevel('dual')).toBe(3);
      player.tickWeaponTimers(WEAPON_TIMEOUT_MS + 1);
      // ...which expires, leaving the permanent level.
      expect(player.getWeaponLevel('dual')).toBe(2);
      expect(player.hasWeapon('dual')).toBe(true); // permanent, never expires
    });

    // The reverse order (AH-0MVUGI4IC006PUS5, AC2/AC3/AC4): a hold-full reward
    // landing while a field-pickup window is open must not strand the
    // temporary stack. The weapon strategy is **immediate clear at grant
    // time** (the weapon's window is carried by its timer, and a permanent
    // weapon has no window at all), so the level settles on the permanent
    // grant immediately and stays there.
    for (const weaponId of ['spread', 'dual', 'rapid'] as const) {
      it(
        `permanent grant mid-window clears the temporary stack at grant time (${weaponId})`,
        async () => {
          const player = await freshPlayer();

          // A field pickup opens the 10 s window and adds a temporary stack.
          player.equipWeapon(weaponId);
          expect(player.getTempWeaponStacks(weaponId)).toBe(1);
          expect(player.getWeaponLevel(weaponId)).toBe(1);

          // A hold-full reward lands while the window is still open.
          player.equipWeapon(weaponId, true);
          const permanentLevel = player.getPermanentWeaponLevel(weaponId);
          expect(permanentLevel).toBe(1);

          // AC4 — the chosen strategy: the temporary stack is cleared **at
          // grant time** rather than left to a window the weapon timer no
          // longer tracks. The effective level is unchanged by the clear.
          expect(player.getTempWeaponStacks(weaponId)).toBe(0);
          expect(player.getWeaponLevel(weaponId)).toBe(permanentLevel);

          // AC3 — the permanent weapon is still active, primary and armed.
          expect(player.hasWeapon(weaponId)).toBe(true);
          expect(player.getEquippedWeapon()).toBe(weaponId);
          expect(player.getNextShotTime(weaponId)).toBeDefined();

          // AC2 — ticking the weapon timers far beyond the window cannot
          // resurrect or strand a temporary component.
          player.tickWeaponTimers(WEAPON_TIMEOUT_MS * 10);
          expect(player.getWeaponLevel(weaponId)).toBe(permanentLevel);
          expect(player.getTempWeaponStacks(weaponId)).toBe(0);
          expect(player.hasWeapon(weaponId)).toBe(true);
          expect(player.getNextShotTime(weaponId)).toBeDefined();
        },
      );
    }

    it('drops a temporary stack that has no window left to expire it (defensive guard)', async () => {
      const player = await freshPlayer();
      player.equipWeapon('dual');
      expect(player.getTempWeaponStacks('dual')).toBe(1);

      // Simulate a future third write path that adds a temporary stack but
      // forgets the window that expires it (only `equipWeapon` may add both).
      (player as unknown as { _weaponTimers: Map<WeaponId, number> })
        ._weaponTimers.delete('dual');

      // The next timer tick reconciles the orphan instead of letting it
      // become a permanent level for the rest of the run.
      player.tickWeaponTimers(1);

      expect(player.getTempWeaponStacks('dual')).toBe(0);
      expect(player.getWeaponLevel('dual')).toBe(0);
    });

    it('getWeaponDef returns a level-resolved definition and never mutates the base (AC4)', async () => {
      const player = await freshPlayer();
      const base = WEAPON_CATALOGUE.rapid;
      // Level 0 (and level 1, the first collection) → the exact base
      // catalogue definition (AC8).
      expect(player.getWeaponDef('rapid')).toBe(base);
      player.equipWeapon('rapid');
      expect(player.getWeaponDef('rapid')).toBe(base);

      // The second collection is the first *upgrade* (upgrade index 1).
      player.equipWeapon('rapid');
      const stats = resolveWeaponAtLevel('rapid', 1);
      const leveled = player.getWeaponDef('rapid');
      expect(leveled.fireRateMs).toBe(stats.fireRateMs);
      // The upgrade adds a bullet-radius multiplier (`levelBulletSize`) without
      // changing the base visual size (AC8).
      expect(leveled.levelBulletSize).toBe(stats.bulletSize);
      expect(leveled.bulletSize).toBe(base.bulletSize);
      expect(leveled.bulletLifetime).toBeCloseTo(
        base.bulletLifetime * stats.bulletLifetime,
        10,
      );
      // The shared catalogue entry is a fresh object, not the mutable base.
      expect(leveled).not.toBe(base);
      // The catalogue base itself keeps the trimmed cadence (3/beat → 250 ms).
      expect(WEAPON_CATALOGUE.rapid.fireRateMs).toBe(250);
      expect(WEAPON_CATALOGUE.rapid.bulletSize).toBe(base.bulletSize);
    });

    it('an AOE weapon scales its blast radius with the first upgrade (AC4)', async () => {
      const player = await freshPlayer();
      const baseRadius = WEAPON_CATALOGUE.nova.aoe!.radius;
      player.equipWeapon('nova');
      expect(player.getWeaponDef('nova').aoe!.radius).toBe(baseRadius);

      player.equipWeapon('nova'); // first upgrade
      const stats = resolveWeaponAtLevel('nova', 1);
      expect(player.getWeaponDef('nova').aoe!.radius).toBeCloseTo(
        baseRadius * stats.aoeRadius,
        10,
      );
      expect(WEAPON_CATALOGUE.nova.aoe!.radius).toBe(baseRadius);
    });

    it('resetWeapon clears activations but retains permanent levels (AC6)', async () => {
      const player = await freshPlayer();
      player.equipWeapon('spread', true);
      player.equipWeapon('dual', true);

      player.resetWeapon();
      expect(player.getActiveWeapons()).toEqual(['cannon']);
      expect(player.getWeaponLevel('spread')).toBe(1);
      expect(player.getWeaponLevel('dual')).toBe(1);
    });

    it('resetWeapon clears temporary field-pickup levels with the activations', async () => {
      const player = await freshPlayer();
      player.equipWeapon('spread'); // field pickup → temporary
      expect(player.getWeaponLevel('spread')).toBe(1);

      player.resetWeapon();
      expect(player.getWeaponLevel('spread')).toBe(0);
    });

    it('a permanent mineral choice levels the weapon up and keeps it (AC3)', async () => {
      const player = await freshPlayer();
      player.equipWeapon('spread', true);
      expect(player.getWeaponLevel('spread')).toBe(1);
      expect(player.hasWeapon('spread')).toBe(true);

      player.equipWeapon('spread', true);
      expect(player.getWeaponLevel('spread')).toBe(2);
      // The second collection is an upgrade, so the resolved definition grows.
      expect(player.getWeaponDef('spread').levelBulletSize).toBeGreaterThan(1);
      // Permanent: it never times out.
      player.tickWeaponTimers(WEAPON_TIMEOUT_MS * 10);
      expect(player.hasWeapon('spread')).toBe(true);
    });

    it('getWeaponLevels lists every permanently owned weapon with its permanent level (choice context)', async () => {
      const player = await freshPlayer();
      expect(player.getWeaponLevels()).toEqual([]);

      player.equipWeapon('spread', true);
      player.equipWeapon('spread', true);
      player.equipWeapon('rapid', true);
      expect(player.getWeaponLevels()).toEqual([
        { id: 'spread', level: 2 },
        { id: 'rapid', level: 1 },
      ]);

      // A field-only weapon is not permanently owned, so it is not offered
      // as a level-up (it stays a New base entry).
      player.equipWeapon('dual');
      expect(player.getWeaponLevels().some((w) => w.id === 'dual')).toBe(false);
    });

    it('resetWeaponLevels clears both permanent and temporary levels (AC6/AC7)', async () => {
      const player = await freshPlayer();
      player.equipWeapon('spread', true); // permanent grant
      player.equipWeapon('spread'); // temporary stack
      player.equipWeapon('rapid', true); // permanent grant
      expect(player.getWeaponLevel('spread')).toBe(2);
      expect(player.getPermanentWeaponLevel('spread')).toBe(1);
      expect(player.getTempWeaponStacks('spread')).toBe(1);

      player.resetWeaponLevels();
      expect(player.getWeaponLevel('spread')).toBe(0);
      expect(player.getPermanentWeaponLevel('spread')).toBe(0);
      expect(player.getTempWeaponStacks('spread')).toBe(0);
      expect(player.getWeaponLevel('rapid')).toBe(0);
      expect(player.getWeaponLevels()).toEqual([]);
      expect(player.getWeaponDef('rapid')).toBe(WEAPON_CATALOGUE.rapid);
    });

    it('a fire-rate upgrade raises the cadence and stays on the beat grid (AH-0MUQOUKMW0063VBT)', async () => {
      const player = await freshPlayer();
      const base = player.getFireInterval('rapid');

      player.equipWeapon('rapid'); // first collection: base (AC8)
      expect(player.getFireInterval('rapid')).toBe(base);

      player.equipWeapon('rapid'); // first upgrade
      // The flattened fire-rate curve makes the first upgrade a step, not a
      // spike: 3/beat × 1.14 quantises back to 3/beat, so the cadence only
      // reaches the next beat subdivision on the second upgrade
      // (AH-0MVWAVL6R001UI60).
      const levelOne = player.getFireInterval('rapid');
      expect(levelOne).toBe(base);
      expect(isOnBeatGrid(levelOne)).toBe(true);

      player.equipWeapon('rapid'); // second upgrade
      const levelTwo = player.getFireInterval('rapid');
      expect(levelTwo).toBeLessThan(levelOne);
      expect(isOnBeatGrid(levelTwo)).toBe(true);

      // The scheduler is armed on the upgraded interval.
      player.tryFire(10);
      const interval = player.getFireInterval('rapid');
      const shot = player.getLastShotTime('rapid')!;
      expect(isOnGrid(shot, interval, 0)).toBe(true);
    });

    // ── Worked examples (AH-0MUX802450085VZZ, F1 contract) ──────────

    it('example A — field pickups only: weapon level reverts on timeout', async () => {
      const player = await freshPlayer();

      // 1. Pick up a weapon → base level for the 10 s window.
      player.equipWeapon('dual');
      expect(player.getWeaponLevel('dual')).toBe(1);
      expect(player.getTempWeaponStacks('dual')).toBe(1);
      expect(player.getPermanentWeaponLevel('dual')).toBe(0);

      // 2. Pick it up again before expiry → level up, timer refreshed.
      player.equipWeapon('dual');
      expect(player.getWeaponLevel('dual')).toBe(2);
      player.tickWeaponTimers(WEAPON_TIMEOUT_MS - 100);
      expect(player.hasWeapon('dual')).toBe(true); // refreshed window

      // 3. Expiry → back to unowned (no permanent level retained).
      player.tickWeaponTimers(WEAPON_TIMEOUT_MS);
      expect(player.hasWeapon('dual')).toBe(false);
      expect(player.getWeaponLevel('dual')).toBe(0);
      expect(player.getPermanentWeaponLevel('dual')).toBe(0);
    });

    it('example B — permanent grant then field pickup: reverts to the permanent level', async () => {
      const player = await freshPlayer();

      // 1. Take the weapon from a hold-full reward → permanent, no timeout.
      player.equipWeapon('dual', true);
      expect(player.getPermanentWeaponLevel('dual')).toBe(1);
      expect(player.getWeaponLevel('dual')).toBe(1);
      player.tickWeaponTimers(WEAPON_TIMEOUT_MS * 10);
      expect(player.hasWeapon('dual')).toBe(true); // never expires

      // 2. Pick it up in the field → temporary level on top.
      player.equipWeapon('dual');
      expect(player.getTempWeaponStacks('dual')).toBe(1);
      expect(player.getWeaponLevel('dual')).toBe(2);
      expect(player.getWeaponDef('dual').levelBulletSize).toBeGreaterThan(1);

      // 3. Expiry → back to the permanent level (still active).
      player.tickWeaponTimers(WEAPON_TIMEOUT_MS + 1);
      expect(player.getTempWeaponStacks('dual')).toBe(0);
      expect(player.getWeaponLevel('dual')).toBe(1);
      expect(player.hasWeapon('dual')).toBe(true);

      // 4. Another hold-full reward → permanent level 2.
      player.equipWeapon('dual', true);
      expect(player.getPermanentWeaponLevel('dual')).toBe(2);
      expect(player.getWeaponLevel('dual')).toBe(2);
    });
  });

  describe('power-up level store (AH-0MUV5CLVO002ZHS9)', () => {
    it('collectPowerUp increments the run-scoped level; getPowerUpLevel reads it', async () => {
      const player = await freshPlayer();
      expect(player.getPowerUpLevel('shield')).toBe(0);

      expect(player.collectPowerUp('shield')).toBe(1);
      expect(player.getPowerUpLevel('shield')).toBe(1);

      expect(player.collectPowerUp('shield')).toBe(2);
      expect(player.getPowerUpLevel('shield')).toBe(2);
    });

    it('getPowerUpLevels lists every permanently owned power-up with its permanent level (choice context)', async () => {
      const player = await freshPlayer();
      expect(player.getPowerUpLevels()).toEqual([]);

      player.collectPowerUp('shield', true);
      player.collectPowerUp('shield', true);
      player.collectPowerUp('speed_boost', true);

      // Shield is a **consumable**: a hold-full reward banks a charge and owns
      // the kind but never levels it (parent AH-0MVTQMREN009DSFW AC1), so it
      // appears once at its base level while speed_boost levels normally.
      // Order follows the store's snapshot (permanent levels first, then
      // owned consumables), so compare as a set.
      expect(
        [...player.getPowerUpLevels()].sort((a, b) => a.id.localeCompare(b.id)),
      ).toEqual([
        { id: 'shield', level: 1 },
        { id: 'speed_boost', level: 1 },
      ]);

      // A field-only power-up is not permanently owned (Resolved decision 2).
      player.collectPowerUp('phase_shift');
      expect(player.getPowerUpLevels().some((p) => p.id === 'phase_shift')).toBe(false);
    });

    it('a permanent hold-full grant tracks the level and permanent stack (P9)', async () => {
      const player = await freshPlayer();

      player.collectPowerUp('magnet', true);
      player.collectPowerUp('magnet', true);

      expect(player.getPowerUpLevel('magnet')).toBe(2);
      // The derived Magnet permanent stacks scale with the level model.
      expect(player.getPowerUpLevels()).toEqual([{ id: 'magnet', level: 2 }]);
    });

    it('resetPowerUpLevels clears both permanent and temporary levels (run restart)', async () => {
      const player = await freshPlayer();
      const store = player.getPowerUpLevelStore();
      player.collectPowerUp('shield', true); // hold-full: owned + one charge
      player.collectPowerUp('shield'); // temporary stack
      player.collectPowerUp('phase_shift'); // temporary only
      // A consumable's hold-full reward never raises the level (parent
      // AH-0MVTQMREN009DSFW AC1): the field pickup is the only level here.
      expect(store.getEffectiveLevel('shield')).toBe(1);
      expect(store.getPermanentLevel('shield')).toBe(0);
      expect(store.isConsumableOwned('shield')).toBe(true);
      expect(store.consumableCharges('shield')).toBe(1);
      expect(store.getTempStacks('shield')).toBe(1);

      player.resetPowerUpLevels();

      expect(player.getPowerUpLevel('shield')).toBe(0);
      expect(player.getPowerUpLevel('phase_shift')).toBe(0);
      expect(store.getTempStacks('shield')).toBe(0);
      expect(store.getPermanentLevel('shield')).toBe(0);
      expect(player.getPowerUpLevels()).toEqual([]);
    });
  });

  // ── Euclidean onset cadence (AH-0MVYA1V8Z009SHMR) ───────────────

  /** Steps in one 4-beat bar of the shared 16th-note lattice. */
  const STEPS_PER_BAR = 16;

  /**
   * Boots a player and resets its beat clock to a fresh, deterministic
   * 80 BPM lattice anchored at t=0. The live scene loop advances the clock
   * during boot, so tests that assert exact shot times reset it first.
   */
  async function freshPlayer(): Promise<Player> {
    const scene = await bootPlayerScene();
    await tick();
    const player = playerOf(scene);
    expect(player).toBeDefined();
    player!.setBeatClock(createBeatClock());
    return player!;
  }

  /** The active pattern's tile for `weaponId` (its onset steps included). */
  function activeTile(player: Player, weaponId: WeaponId) {
    const pattern = player.getFirePattern(weaponId);
    expect(pattern).toBeDefined();
    return euclidPattern(pattern!.k, pattern!.n, pattern!.rotation);
  }

  /** Every onset tick of `weaponId`'s active pattern across `bars` bars. */
  function onsetTicks(player: Player, weaponId: WeaponId, bars = 2): number[] {
    const pattern = player.getFirePattern(weaponId)!;
    const tile = activeTile(player, weaponId);
    const ticks: number[] = [];
    for (let bar = 0; bar < bars; bar += 1) {
      for (let step = 0; step < STEPS_PER_BAR; step += 1) {
        if (tile.onsets.includes(step % pattern.n)) {
          ticks.push((bar * STEPS_PER_BAR + step) * pattern.stepMs);
        }
      }
    }
    return ticks;
  }

  /** Drives `player` in fixed frames and records every shot tick per weapon. */
  function collectShots(
    player: Player,
    weaponIds: readonly WeaponId[],
    dtMs: number,
    frames: number,
  ): Record<string, number[]> {
    const shots: Record<string, number[]> = {};
    for (const id of weaponIds) shots[id] = [];
    for (let frame = 0; frame < frames; frame += 1) {
      for (const id of player.tryFire(dtMs / 1000)) {
        (shots[id] ??= []).push(player.getLastShotTime(id)!);
      }
    }
    return shots;
  }

  it('fires only on the onset ticks of each weapon’s Euclidean pattern (AC1)', async () => {
    const player = await freshPlayer();
    player.equipWeapon('spread'); // E(4, 16)
    player.equipWeapon('rapid'); // E(13, 16)
    const ids: WeaponId[] = ['cannon', 'spread', 'rapid'];

    // 6 s = two 3000 ms bars of 16th notes at 80 BPM.
    const shots = collectShots(player, ids, 25, 240);

    for (const id of ids) {
      const onsets = onsetTicks(player, id, 3);
      expect(shots[id].length).toBeGreaterThan(0);
      // Every shot is an onset — and an onset can be a *non-interval* tick:
      // step 1 (187.5 ms) is a lattice tick the cannon's E(9, 16) skips.
      for (const tick of shots[id]) expect(onsets).toContain(tick);
      // Per-bar onset count equals the pattern's k.
      const firstBar = shots[id].filter((tick) => tick < 3000);
      expect(firstBar).toHaveLength(player.getFirePattern(id)!.k);
    }

    // A patterned weapon is not interval-free: the cannon's E(9, 16) skips
    // step 1 entirely, so it never fires on the 187.5 ms lattice tick.
    expect(shots.cannon).not.toContain(187.5);

    // The cannon's rhythm is genuinely irregular: 1- and 2-step gaps.
    const cannonGaps = new Set(
      shots.cannon.slice(1).map((tick, index) => tick - shots.cannon[index]),
    );
    expect(cannonGaps).toEqual(new Set([187.5, 375]));
  });

  it('every emitted shot time is an exact onset tick of the shared lattice (AC1/AC5)', async () => {
    const player = await freshPlayer();
    player.equipWeapon('spread');
    player.equipWeapon('dual');
    player.equipWeapon('rapid');
    const ids: WeaponId[] = ['cannon', 'spread', 'dual', 'rapid'];

    const shots = collectShots(player, ids, 25, 160); // 4 s

    for (const id of ids) {
      const pattern = player.getFirePattern(id)!;
      const tile = activeTile(player, id);
      for (const tick of shots[id]) {
        // An exact tick of the shared 16th-note lattice, anchored at 0.
        expect(isOnGrid(tick, pattern.stepMs, 0)).toBe(true);
        expect(tick % pattern.stepMs).toBe(0);
        // ...and specifically an onset of that weapon's own rhythm.
        expect(isOnset(tick, tile, pattern.stepMs, 0)).toBe(true);
      }
    }
  });

  it('simultaneously active weapons stay phase-locked to the one shared lattice (AC2)', async () => {
    const player = await freshPlayer();
    player.equipWeapon('rapid');

    const shots: number[] = [];
    for (let frame = 0; frame < 160; frame += 1) {
      for (const id of player.tryFire(0.025)) {
        shots.push(player.getLastShotTime(id)!);
      }
    }

    expect(shots.length).toBeGreaterThan(0);
    // Every weapon's onsets are ticks of the same 187.5 ms lattice, so their
    // patterns interlock exactly and never drift apart.
    for (const tick of shots) expect(tick % 187.5).toBe(0);
  });

  it('a weapon collected mid-bar waits for its pattern’s next onset (AC3)', async () => {
    const player = await freshPlayer();

    player.tryFire(0.2); // advance to t=200 ms
    // The trimmed spread plays E(2, 16): onsets 0 and 1500 (0.5 onsets/beat,
    // AH-0MW23FEDK006BRHK) — one shot every two beats.
    player.equipWeapon('spread');
    expect(player.getNextShotTime('spread')).toBe(1500);

    // t=700: the spread's first onset after collection has not arrived.
    expect(player.tryFire(0.5)).not.toContain('spread');
    // t=1500: the 1500 ms onset has elapsed.
    expect(player.tryFire(0.8)).toContain('spread');
    expect(player.getLastShotTime('spread')).toBe(1500);
  });

  it('identical time-driven input produces an identical shot schedule (determinism)', async () => {
    const run = async () => {
      booted?.game.destroy(true);
      booted = null;
      const player = await freshPlayer();
      player.equipWeapon('spread');
      player.equipWeapon('rapid');
      const shots = collectShots(
        player,
        ['cannon', 'spread', 'rapid'],
        25,
        240,
      );
      const patterns = ['cannon', 'spread', 'rapid'].map(
        (id) => player.getFirePattern(id as WeaponId)!,
      );
      return { shots, patterns };
    };

    const first = await run();
    const second = await run();

    // Byte-identical schedules and pattern data: no RNG, no wall clock.
    expect(second.shots).toEqual(first.shots);
    expect(second.patterns).toEqual(first.patterns);
  });

  it('an upgrade morph changes the pattern only on a bar downbeat (AC: bar-boundary morph)', async () => {
    const player = await freshPlayer();
    player.tryFire(0.5); // t = 500 ms, mid-bar
    // The arc's second ladder rung is a pure **rotation** morph: rung 0 is the
    // straight E(4, 16) rotated 4, rung 1 is the same tile rotated 6
    // (identical k, n and density, different phase) — the pair survives the
    // level-0 cadence re-time (AH-0MW23FEDK006BRHK).
    player.equipWeapon('arc'); // level 1 → upgrade index 0 → E(4, 16) rot 4
    const levelZero = player.getFirePattern('arc')!;
    expect(levelZero.k).toBe(4);
    expect(levelZero.n).toBe(16);
    expect(levelZero.rotation).toBe(4);

    player.tryFire(0.5); // t = 1000 ms, still mid-bar
    player.equipWeapon('arc'); // level 2 → upgrade index 1 → rot 6, queued
    const pending = player.getPendingFirePattern('arc')!;
    expect(pending.pattern.k).toBe(4);
    expect(pending.pattern.n).toBe(16);
    expect(pending.pattern.rotation).toBe(6);
    // The morph lands on the next bar downbeat (one bar = 16 × 187.5 ms).
    expect(pending.effectiveAtMs).toBe(3000);
    // The level-0 pattern keeps sounding until then.
    expect(player.getFirePattern('arc')).toEqual(levelZero);

    // Drive to the downbeat: every arc shot before it is still an onset of
    // E(4, 16) rotated 4 (750/1500/2250/3000 …). In particular 1125 ms — a
    // rot-6 onset, not a rot-4 one — is silent, so the upgrade never leaks
    // into the bar it was collected in.
    const before = collectShots(player, ['arc'], 25, 80); // t → 3000
    for (const tick of before.arc) {
      expect(isOnset(tick, euclidPattern(4, 16, 4), 187.5, 0)).toBe(true);
    }
    expect(before.arc).not.toContain(1125);

    // The queued pattern lands at the downbeat…
    expect(player.getPendingFirePattern('arc')).toBeUndefined();
    expect(player.getFirePattern('arc')!.rotation).toBe(6);

    // …and the rot-6 phase sounds from then on: its bar-relative onsets are
    // steps 6, 10, 14 and 2, so 3375 ms (step 18 in bar 1) is a tick the
    // rot-4 pattern never used.
    const after = collectShots(player, ['arc'], 25, 24); // t → 3600
    expect(after.arc).toContain(3375);
    expect(after.arc).not.toContain(3000);
    for (const tick of after.arc) {
      expect(isOnset(tick, euclidPattern(4, 16, 6), 187.5, 0)).toBe(true);
    }
  });

  it('the fire-rate multiplier scales the lattice, not the pattern shape (P5 AC1)', async () => {
    const player = await freshPlayer();
    player.setFireRateMultiplier(1.5);
    player.setBeatClock(createBeatClock()); // deterministic anchor at t=0

    const pattern = player.getFirePattern('cannon')!;
    // Same authored rhythm, played on a 1.5× faster lattice.
    expect(pattern.k).toBe(9);
    expect(pattern.n).toBe(16);
    expect(pattern.stepMs).toBeCloseTo(125, 9);

    const shots = collectShots(player, ['cannon'], 25, 80); // 2 s
    expect(shots.cannon.length).toBeGreaterThan(1);
    for (const tick of shots.cannon) {
      expect(tick % 125).toBe(0);
      expect(isOnset(tick, euclidPattern(9, 16), 125, 0)).toBe(true);
    }
  });

  it('resetting the multiplier re-anchors the pattern on the beat lattice (P5 AC2)', async () => {
    const player = await freshPlayer();
    player.setFireRateMultiplier(1.5);
    player.setBeatClock(createBeatClock());
    player.tryFire(1.0); // fire on the boosted lattice

    player.setFireRateMultiplier(1);
    expect(player.getFirePattern('cannon')!.stepMs).toBe(187.5);
    const next = player.getNextShotTime('cannon')!;
    // Back on the shipped 16th-note lattice, still an exact onset, still ahead.
    expect(isOnset(next, euclidPattern(9, 16), 187.5, 0)).toBe(true);
    expect(next).toBeGreaterThan(player.getBeatClock().now());
  });

  it('a boosted ship keeps firing after respawn without re-setting (P5 AC2)', async () => {
    const player = await freshPlayer();
    player.setFireRateMultiplier(1.5);
    player.setBeatClock(createBeatClock());
    player.respawnInPlace();

    // Multiplier and onset lattice persist across respawn.
    expect(player.tryFire(0.5)).toEqual(['cannon']); // onset at 500 ms
    expect(player.tryFire(0.4)).toEqual(['cannon']); // next onset at 875 ms
  });

});

// ── Asteroids control scheme (AC1, AC2, AC3, AC5) ───────────────────

describe('Player — Asteroids control scheme', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    document.body.innerHTML = '<div id="game-container"></div>';
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    document.body.innerHTML = '';
  });

  const tick = () => advanceGame(booted!.game, 200);

  async function bootPlayerScene(): Promise<Phaser.Scene> {
    booted = await bootScene([GymPlayer]);
    return booted!.scene;
  }

  const playerOf = (scene: Phaser.Scene) => {
    const children = scene.sys.displayList.getChildren();
    return children.find((c) => c instanceof Player) as Player | undefined;
  };

  async function bootAsteroidsPlayer(): Promise<Player> {
    const scene = await bootPlayerScene();
    await tick();
    const player = playerOf(scene);
    expect(player).toBeDefined();
    player!.setScheme('asteroids');
    return player as Player;
  }

  it('setScheme swaps the pluggable movement model (AC5)', async () => {
    const player = await bootAsteroidsPlayer();
    expect(player.getScheme()).toBe('asteroids');

    player.setScheme('fourDirectional');
    expect(player.getScheme()).toBe('fourDirectional');
  });

  it('draws four engine ports on the hull when in Asteroids mode (AC2)', async () => {
    const player = await bootAsteroidsPlayer();

    const arcSpy = vi.spyOn(player, 'arc');
    player.setConfig({ ...DEFAULT_CONFIG, controlScheme: 'asteroids' });

    // Four engines: main rear + two forward-side thrusters + nose retro.
    expect(arcSpy).toHaveBeenCalledTimes(4);

    // Port radius = shipSize × 0.08 × size. Default shipSize 20:
    // main & nose 1.6px; forward-side thrusters 20 × 0.08 × 0.7 = 1.12px (70%).
    const radii = arcSpy.mock.calls.map((call) => call[2] as number);
    expect(Math.max(...radii)).toBeCloseTo(1.6, 5);
    const small = radii.filter((r) => r < 1.6);
    expect(small).toHaveLength(2);
    for (const r of small) expect(r).toBeCloseTo(1.12, 5);
  });

  // ── Concave rear hull (AC1/AC3/AC5, AH-0MV78PAX3002MO20) ────────

  it('cuts a concave rear notch into the Asteroids hull: extra interior vertex, still circumradius shipSize/2, not rotationally invariant (AC1)', async () => {
    const player = await bootAsteroidsPlayer();

    // Capture the body path vertices as the renderer issues them.
    // Idle (no input) → only the hull is drawn, no flame commands.
    const moveTo = { x: 0, y: 0 };
    const vertices: Array<{ x: number; y: number }> = [];
    vi.spyOn(player, 'moveTo').mockImplementation(
      (x: number, y: number) => {
        moveTo.x = x;
        moveTo.y = y;
        return player;
      },
    );
    const lineToSpy = vi
      .spyOn(player, 'lineTo')
      .mockImplementation((x: number, y: number) => {
        vertices.push({ x, y });
        return player;
      });

    // A redraw of the body in the Asteroids scheme: setConfig re-draws
    // immediately (scheme unchanged → exactly one redraw).
    player.setConfig({ ...DEFAULT_CONFIG, controlScheme: 'asteroids' });

    // Hexagon + one V-notch vertex → 7 edge segments (the four-directional
    // hull has 6). The explicit closing edge returns to the start vertex.
    expect(lineToSpy).toHaveBeenCalledTimes(7);

    const half = DEFAULT_CONFIG.shipSize / 2;
    const all: Array<{ x: number; y: number }> = [];
    for (const v of [{ x: moveTo.x, y: moveTo.y }, ...vertices]) {
      if (!all.some((p) => p.x === v.x && p.y === v.y)) all.push(v);
    }
    expect(all).toHaveLength(7);

    // AC3 — the bounding circumradius is unchanged: six outer vertices on
    // the shipSize/2 circle, exactly one interior notch vertex inside it.
    const onCircle = all.filter((v) => Math.abs(Math.hypot(v.x, v.y) - half) < 1e-6);
    const interior = all.filter((v) => Math.hypot(v.x, v.y) < half - 1e-6);
    expect(onCircle).toHaveLength(6);
    expect(interior).toHaveLength(1);
    for (const v of all) {
      expect(Math.hypot(v.x, v.y)).toBeLessThanOrEqual(half + 1e-9);
    }

    // AC1 — the interior vertex sits on the rear (-x) side, mid-edge on the
    // straight rear edge (x = -sx), pulled a shallow depth toward the centre.
    const notch = interior[0];
    const sx = (half * Math.sqrt(3)) / 2;
    expect(notch.x).toBeGreaterThan(-sx); // inward from the straight rear edge
    expect(notch.x).toBeLessThan(0);
    expect(notch.y).toBeCloseTo(0, 6);
    // The notch depth (inward from the straight rear edge) is a clear
    // fraction of the circumradius — at least 2× the original subtle 0.2r
    // depth, per the producer re-audit (AH-0MV78PAX3002MO20) — while still
    // an inward cut well short of the hull centre (never an arrowhead).
    const notchDepth = notch.x + sx;
    expect(notchDepth).toBeGreaterThanOrEqual(half * 0.4 - 1e-9);
    expect(notchDepth).toBeLessThan(half * Math.sqrt(3) / 2);

    // AC5 — not rotationally invariant: a 60° rotation moves the unique rear
    // notch to a different angular position, so the vertex set changes.
    const rotate60 = (v: { x: number; y: number }) => ({
      x: v.x * Math.cos(Math.PI / 3) - v.y * Math.sin(Math.PI / 3),
      y: v.x * Math.sin(Math.PI / 3) + v.y * Math.cos(Math.PI / 3),
    });
    const rotated = all.map(rotate60);
    const sameSet = (a: Array<{ x: number; y: number }>, b: Array<{ x: number; y: number }>) =>
      a.every((p) => b.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6));
    expect(sameSet(rotated, all)).toBe(false);
  });

  it('ramps to rotationSpeed while a turn key is held (AC1)', async () => {
    const player = await bootAsteroidsPlayer();

    // Spin-up ramp: after 0.25s at 12 rad/s² the angular velocity reaches
    // the configured 3 rad/s top speed.
    player.setInput({ forward: false, turnLeft: false, turnRight: true });
    player.physicsTick(0.25, 960, 540);
    expect(player.getMovementState().angularVelocity).toBeCloseTo(3, 5);

    // Holding at full speed now rotates exactly rotationSpeed × dt.
    const before = player.getHeading();
    player.physicsTick(1, 960, 540);
    expect(player.getMovementState().angularVelocity).toBeCloseTo(3, 5);
    expect(player.getHeading() - before).toBeCloseTo(3, 3);
  });

  it('wraps the rotation speed via the config slider (AC3)', async () => {
    const player = await bootAsteroidsPlayer();
    player.setConfig({
      ...DEFAULT_CONFIG,
      controlScheme: 'asteroids',
      asteroidsRotationSpeed: 6,
    });

    // Ramp to the new 6 rad/s top speed over 0.5s (12 rad/s²), then hold.
    player.setInput({ forward: false, turnLeft: false, turnRight: true });
    player.physicsTick(0.5, 960, 540);
    expect(player.getMovementState().angularVelocity).toBeCloseTo(6, 5);

    const before = player.getHeading();
    player.physicsTick(0.5, 960, 540); // 0.5s at 6 rad/s = 3 rad
    expect(player.getHeading() - before).toBeCloseTo(3, 3);
  });

  it('thrusts in the facing direction when forward is held (AC1)', async () => {
    const player = await bootAsteroidsPlayer();

    // No rotation → facing 0 (right).
    player.setInput({ forward: true, turnLeft: false, turnRight: false });
    const x0 = player.x;
    player.physicsTick(1, 960, 540);
    expect(player.x).toBeGreaterThan(x0); // moved right
    expect(player.y).toBeCloseTo(270); // no vertical motion
  });

  it('retro-thrusts opposite the facing when reverse is held (AC1)', async () => {
    const player = await bootAsteroidsPlayer();

    // Default config: reverse enabled, 200 px/s². Facing 0 (right), so a
    // held reverse accelerates left (−x).
    player.setInput({ forward: false, turnLeft: false, turnRight: false, reverse: true });
    player.physicsTick(0.1, 960, 540);
    const { vx, vy } = player.getMovementState();
    expect(vx).toBeCloseTo(-20, 3); // −200 × 0.1
    expect(vy).toBeCloseTo(0, 3);
  });

  it('threads the reverse tunables through setConfig (AC4)', async () => {
    const player = await bootAsteroidsPlayer();
    player.setConfig({
      ...DEFAULT_CONFIG,
      controlScheme: 'asteroids',
      asteroidsReverseThrustAcceleration: 400,
      asteroidsReverseMaxSpeed: 500,
    });

    player.setInput({ forward: false, turnLeft: false, turnRight: false, reverse: true });
    player.physicsTick(0.1, 960, 540);
    expect(player.getMovementState().vx).toBeCloseTo(-40, 3); // −400 × 0.1
  });

  it('disabling the reverse thruster makes reverse input a no-op (AC3)', async () => {
    const player = await bootAsteroidsPlayer();
    player.setConfig({
      ...DEFAULT_CONFIG,
      controlScheme: 'asteroids',
      asteroidsReverseEnabled: false,
      asteroidsReverseThrustAcceleration: 400,
    });

    player.setInput({ forward: false, turnLeft: false, turnRight: false, reverse: true });
    player.physicsTick(0.1, 960, 540);
    // No reverse acceleration: the ship stays at rest.
    expect(player.getMovementState().vx).toBeCloseTo(0, 6);
  });

  it('clamps reverse speed to asteroidsReverseMaxSpeed (AC1)', async () => {
    const player = await bootAsteroidsPlayer();
    player.setConfig({
      ...DEFAULT_CONFIG,
      controlScheme: 'asteroids',
      asteroidsReverseMaxSpeed: 60,
    });

    player.setInput({ forward: false, turnLeft: false, turnRight: false, reverse: true });
    for (let i = 0; i < 40; i++) player.physicsTick(0.05, 960, 540);
    const { vx, vy } = player.getMovementState();
    expect(Math.sqrt(vx * vx + vy * vy)).toBeCloseTo(60, 3);
  });

  it('accelerates along the current facing after turning (AC1)', async () => {
    const player = await bootAsteroidsPlayer();

    // Turn right for 0.5s: the ramp reaches 3 rad/s at t=0.25s, so the
    // ship rotates 0.375 rad during the ramp then 0.75 rad → 1.125 rad.
    player.setInput({ forward: false, turnLeft: false, turnRight: true });
    player.physicsTick(0.5, 960, 540);
    player.setInput({ forward: true, turnLeft: false, turnRight: false });
    // Releasing the turn key adds a brief 0.05s spin-down glide (+0.075 rad)
    // before the forward thrust is applied along the final facing (1.2 rad).
    player.physicsTick(1, 960, 540);

    // Velocity direction matches the facing angle (screen coords).
    const { vx, vy } = player.getMovementState();
    const heading = Math.atan2(vy, vx);
    expect(heading).toBeCloseTo(1.2, 2);
    expect(player.getHeading()).toBeCloseTo(1.2, 2);
  });

  it('fires only the main engine while forward thrust is held (AC1)', async () => {
    const player = await bootAsteroidsPlayer();

    expect(player.getFlameLengths()).toEqual({
      main: 0,
      leftSide: 0,
      rightSide: 0,
      nose: 0,
    });

    player.setInput({ forward: true, turnLeft: false, turnRight: false });
    player.preUpdate(0, 500);

    const lens = player.getFlameLengths();
    // Only the main rear thruster fires at full size.
    expect(lens.main).toBeCloseTo(15, 2);
    expect(lens.leftSide).toBe(0);
    expect(lens.rightSide).toBe(0);
    expect(lens.nose).toBe(0);
  });

  it('fires only the right-side engine on turn-left (AC1)', async () => {
    const player = await bootAsteroidsPlayer();

    player.setInput({ forward: false, turnLeft: true, turnRight: false });
    player.preUpdate(0, 500);

    const lens = player.getFlameLengths();
    // Side thrusters are 70% size.
    expect(lens.leftSide).toBe(0);
    expect(lens.rightSide).toBeCloseTo(15 * 0.7, 2);
    expect(lens.main).toBe(0);
  });

  it('fires only the left-side engine on turn-right (AC1)', async () => {
    const player = await bootAsteroidsPlayer();

    player.setInput({ forward: false, turnLeft: false, turnRight: true });
    player.preUpdate(0, 500);

    const lens = player.getFlameLengths();
    expect(lens.leftSide).toBeCloseTo(15 * 0.7, 2);
    expect(lens.rightSide).toBe(0);
    expect(lens.main).toBe(0);
  });

  it('fires main + right-side on forward + turn-left (AC2)', async () => {
    const player = await bootAsteroidsPlayer();

    player.setInput({ forward: true, turnLeft: true, turnRight: false });
    player.preUpdate(0, 500);

    const lens = player.getFlameLengths();
    expect(lens.main).toBeCloseTo(15, 2);
    expect(lens.rightSide).toBeCloseTo(15 * 0.7, 2);
    expect(lens.leftSide).toBe(0);
  });

  it('fires main + left-side on forward + turn-right (AC2)', async () => {
    const player = await bootAsteroidsPlayer();

    player.setInput({ forward: true, turnLeft: false, turnRight: true });
    player.preUpdate(0, 500);

    const lens = player.getFlameLengths();
    expect(lens.main).toBeCloseTo(15, 2);
    expect(lens.leftSide).toBeCloseTo(15 * 0.7, 2);
    expect(lens.rightSide).toBe(0);
    expect(lens.nose).toBe(0);
  });

  // ── Nose retro-thruster VFX (AH-0MV13LYCL006LB6J, AC4) ──────────

  it('fires only the nose retro-thruster while reverse is held (AC4)', async () => {
    const player = await bootAsteroidsPlayer();

    player.setInput({ forward: false, turnLeft: false, turnRight: false, reverse: true });
    player.preUpdate(0, 500);

    const lens = player.getFlameLengths();
    // Nose is a full-size thruster (like the main engine).
    expect(lens.nose).toBeCloseTo(15, 2);
    expect(lens.main).toBe(0);
    expect(lens.leftSide).toBe(0);
    expect(lens.rightSide).toBe(0);
  });

  it('unions the nose retro-thruster with the firing engines (AC4)', async () => {
    const player = await bootAsteroidsPlayer();

    player.setInput({ forward: true, turnLeft: false, turnRight: false, reverse: true });
    player.preUpdate(0, 500);

    const lens = player.getFlameLengths();
    expect(lens.main).toBeCloseTo(15, 2);
    expect(lens.nose).toBeCloseTo(15, 2);
    expect(lens.leftSide).toBe(0);
    expect(lens.rightSide).toBe(0);
  });

  it('grows then decays the nose flame using the animated-flame model (AC4)', async () => {
    const player = await bootAsteroidsPlayer();

    player.setInput({ forward: false, turnLeft: false, turnRight: false, reverse: true });
    // Partway through the growth ramp the flame is present but not full.
    // At the default thrust the ramp completes in ~30 ms, so a 5 ms tick
    // lands partway (asserting the model is animated, not instantaneous).
    player.preUpdate(0, 5);
    const partial = player.getFlameLengths().nose;
    expect(partial).toBeGreaterThan(0);
    expect(partial).toBeLessThan(15);

    // Continued holding grows it to the full hull-scaled length.
    player.preUpdate(0, 250);
    expect(player.getFlameLengths().nose).toBeCloseTo(15, 2);

    // Releasing reverse decays it back to zero.
    player.setInput({ forward: false, turnLeft: false, turnRight: false });
    player.preUpdate(0, 5000);
    expect(player.getFlameLengths().nose).toBe(0);
  });

  it('draws the nose flame forward from the hull front and rotates with the hull (AC4)', async () => {
    const player = await bootAsteroidsPlayer();

    const calls: Array<{ x: number; y: number }> = [];
    const record = (x: number, y: number): Player => {
      calls.push({ x, y });
      return player;
    };
    vi.spyOn(player, 'moveTo').mockImplementation(record);
    vi.spyOn(player, 'lineTo').mockImplementation(record);

    player.setInput({ forward: false, turnLeft: false, turnRight: false, reverse: true });
    player.preUpdate(0, 500);

    // The nose port sits at the front of the hull (+x) with a +x outward
    // normal, so the exhaust (and its flame wings) point forward: the two
    // flame wing points are on the hull front at y = ±0.6r, and the flame
    // tip extends ahead of the hull.
    const r = DEFAULT_CONFIG.shipSize / 2;
    expect(calls).toContainEqual({ x: r, y: r * 0.6 });
    expect(calls).toContainEqual({ x: r, y: -r * 0.6 });
    expect(calls.some((p) => p.x > r && Math.abs(p.y) < 1e-6)).toBe(true);

    // The flame is drawn in the ship's local frame; rotating the hull
    // (which Phaser applies to the whole Graphics object) carries it to
    // the facing direction.
    player.setInput({ forward: false, turnLeft: true, turnRight: false, reverse: true });
    player.physicsTick(0.5, 960, 540);
    // `rotation` is the raw facing angle and `getHeading()` normalises to
    // [0, 2π), so compare modulo a full turn.
    const diff = Math.abs(player.rotation - player.getHeading());
    const wrapped = Math.min(diff, Math.abs(2 * Math.PI - diff));
    expect(wrapped).toBeLessThan(1e-5);
  });

  it('draws no nose flame when the reverse thruster is disabled (AC4/AC3)', async () => {
    const player = await bootAsteroidsPlayer();
    player.setConfig({
      ...DEFAULT_CONFIG,
      controlScheme: 'asteroids',
      asteroidsReverseEnabled: false,
    });

    player.setInput({ forward: false, turnLeft: false, turnRight: false, reverse: true });
    player.preUpdate(0, 500);

    const lens = player.getFlameLengths();
    expect(lens.nose).toBe(0);
    expect(lens.main).toBe(0);
    expect(lens.leftSide).toBe(0);
    expect(lens.rightSide).toBe(0);
  });

  it('shows no flames while coasting and decays them on release (AC1)', async () => {
    const player = await bootAsteroidsPlayer();

    player.setInput({ forward: true, turnLeft: false, turnRight: false });
    player.preUpdate(0, 500);
    expect(player.getFlameLengths().main).toBeGreaterThan(0);

    // Release: flames decay to zero.
    player.setInput({ forward: false, turnLeft: false, turnRight: false });
    player.preUpdate(0, 5000);
    expect(player.getFlameLengths().main).toBe(0);
  });

  it('respawn resets position, velocity, rotation and flames (AC1)', async () => {
    const player = await bootAsteroidsPlayer();

    player.setInput({ forward: true, turnLeft: false, turnRight: true });
    player.physicsTick(1, 960, 540);
    player.preUpdate(0, 500);

    player.respawn(100, 100);
    expect(player.x).toBe(100);
    expect(player.y).toBe(100);
    expect(player.getMovementState().vx).toBe(0);
    expect(player.getMovementState().vy).toBe(0);
    expect(player.rotation).toBe(0);
    // Angular velocity is zeroed so no residual spin carries over.
    expect(player.getMovementState().angularVelocity).toBe(0);
    expect(player.getFlameLengths()).toEqual({
      main: 0,
      leftSide: 0,
      rightSide: 0,
      nose: 0,
    });
  });

  it('resets angular velocity on respawnInPlace and setScheme (AH-0MUNS42NA000N41U)', async () => {
    const player = await bootAsteroidsPlayer();

    // Spin up to full angular velocity, then respawn in place.
    player.setInput({ forward: false, turnLeft: false, turnRight: true });
    player.physicsTick(0.3, 960, 540);
    expect(player.getMovementState().angularVelocity).toBeCloseTo(3, 5);

    player.respawnInPlace();
    expect(player.getMovementState().angularVelocity).toBe(0);

    // Spin up again, then swap schemes: the new scheme starts with no spin.
    player.physicsTick(0.3, 960, 540);
    expect(player.getMovementState().angularVelocity).toBeCloseTo(3, 5);
    player.setScheme('fourDirectional');
    expect(player.getMovementState().angularVelocity).toBe(0);
  });
});

// ── Thruster hum wiring — Player → effects (AH-0MTHF3SJL009T2QL) ────────

describe('Player — Thruster hum wiring', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    document.body.innerHTML = '<div id="game-container"></div>';
    // Default to fourDirectional for the directional-hum tests; the
    // Asteroids hum test switches scheme explicitly.
    seedConfigStore([], { ...DEFAULT_CONFIG, controlScheme: 'fourDirectional' });
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const tick = () => advanceGame(booted!.game, 200);

  async function bootPlayerScene(): Promise<Phaser.Scene> {
    booted = await bootScene([GymPlayer]);
    return booted!.scene;
  }

  const playerOf = (scene: Phaser.Scene) => {
    const children = scene.sys.displayList.getChildren();
    return children.find((c) => c instanceof Player) as Player | undefined;
  };

  async function bootPlayer(): Promise<Player> {
    const scene = await bootPlayerScene();
    await tick();
    const p = playerOf(scene);
    expect(p).toBeDefined();
    return p as Player;
  }

  it('calls updateThrusterSound with level 0 while idle and >0 while thrusting (AC1, AC2)', async () => {
    const player = await bootPlayer();
    const spy = vi.spyOn(effects, 'updateThrusterSound');

    // Idle frame → level 0 (silence) so the hum decays quickly on release.
    player.setInput({ up: false, down: false, left: false, right: false });
    player.preUpdate(0, 16);
    expect(spy).toHaveBeenLastCalledWith(0, 'forward');
    spy.mockClear();

    // Thrust held → level 1 at default thrust 300 (FLAME_REF_THRUST).
    player.setInput({ up: true, down: false, left: false, right: false });
    player.preUpdate(0, 16);
    expect(spy).toHaveBeenLastCalledWith(1, 'forward');
  });

  it('scales the hum level proportionally to thrustAcceleration (AC2)', async () => {
    const player = await bootPlayer();
    const spy = vi.spyOn(effects, 'updateThrusterSound');

    // Half thrust → level 0.5 (slider audible).
    player.setConfig({ ...FOUR_DIR_CONFIG, thrustAcceleration: 150 });
    player.setInput({ up: true, down: false, left: false, right: false });
    player.preUpdate(0, 16);
    expect(spy).toHaveBeenLastCalledWith(expect.closeTo(0.5, 5), 'forward');

    // Default thrust → level 1 (backward-compat no-arg case).
    spy.mockClear();
    player.setConfig({ ...FOUR_DIR_CONFIG, thrustAcceleration: 300 });
    player.preUpdate(0, 16);
    expect(spy).toHaveBeenLastCalledWith(1, 'forward');
  });

  it('produces hum for any arrow/WASD thrust key in fourDirectional (AC3)', async () => {
    const player = await bootPlayer();
    const spy = vi.spyOn(effects, 'updateThrusterSound');

    // Vertical keys use the default (forward) profile; lateral keys use the
    // quieter, higher side profile; a diagonal with any lateral component is
    // side (side-wins). AH-0MV78QUIX001EZN2 AC3.
    const thrustKeys: Array<{
      keys: Record<string, boolean>;
      profile: 'forward' | 'side';
    }> = [
      { keys: { up: true, down: false, left: false, right: false }, profile: 'forward' },
      { keys: { up: false, down: true, left: false, right: false }, profile: 'forward' },
      { keys: { up: false, down: false, left: true, right: false }, profile: 'side' },
      { keys: { up: false, down: false, left: false, right: true }, profile: 'side' },
      { keys: { up: true, down: false, left: true, right: false }, profile: 'side' }, // diagonal
    ];
    for (const { keys, profile } of thrustKeys) {
      spy.mockClear();
      player.setInput(keys as never);
      player.preUpdate(0, 16);
      expect(spy).toHaveBeenLastCalledWith(expect.any(Number), profile);
      expect((spy.mock.calls.at(-1)![0] as number)).toBeGreaterThan(0);
    }
  });

  it('produces hum for forward and turn inputs in Asteroids, silence when coasting (AC4)', async () => {
    const player = await bootPlayer();
    player.setScheme('asteroids');
    const spy = vi.spyOn(effects, 'updateThrusterSound');

    // Forward → main engine → default profile.
    player.setInput({ forward: true, turnLeft: false, turnRight: false });
    player.preUpdate(0, 16);
    expect(spy).toHaveBeenLastCalledWith(expect.any(Number), 'forward');
    expect((spy.mock.calls.at(-1)![0] as number)).toBeGreaterThan(0);

    // Turning fires a side engine → side profile.
    spy.mockClear();
    player.setInput({ forward: false, turnLeft: true, turnRight: false });
    player.preUpdate(0, 16);
    expect(spy).toHaveBeenLastCalledWith(expect.any(Number), 'side');
    expect((spy.mock.calls.at(-1)![0] as number)).toBeGreaterThan(0);

    spy.mockClear();
    player.setInput({ forward: false, turnLeft: false, turnRight: true });
    player.preUpdate(0, 16);
    expect(spy).toHaveBeenLastCalledWith(expect.any(Number), 'side');
    expect((spy.mock.calls.at(-1)![0] as number)).toBeGreaterThan(0);

    // Forward + turn held together → side wins (AC3 arbitration).
    spy.mockClear();
    player.setInput({ forward: true, turnLeft: true, turnRight: false });
    player.preUpdate(0, 16);
    expect(spy).toHaveBeenLastCalledWith(expect.any(Number), 'side');

    // Coasting → no engines → default profile, level 0.
    spy.mockClear();
    player.setInput({ forward: false, turnLeft: false, turnRight: false });
    player.preUpdate(0, 16);
    expect(spy).toHaveBeenLastCalledWith(0, 'forward');
  });

  it('hum stops on respawn, destroy, and stopThrusterAudio (AC5)', async () => {
    const player = await bootPlayer();
    const stopSpy = vi.spyOn(effects, 'stopThrusterSound');

    // Respawns silence the hum so no orphaned audio after hit.
    player.setInput({ up: true, down: false, left: false, right: false });
    player.preUpdate(0, 16);
    player.respawn(100, 100);
    expect(stopSpy).toHaveBeenCalled();
    stopSpy.mockClear();

    // Explicit stop (scene switch) also silences.
    player.stopThrusterAudio();
    expect(stopSpy).toHaveBeenCalled();
    stopSpy.mockClear();

    // Destroy stops the hum and still calls super.destroy safely.
    player.destroy();
    expect(stopSpy).toHaveBeenCalled();
  });

  it('does not change physics: thrust level only affects audio, not tick (AC6)', async () => {
    const player = await bootPlayer();
    player.setPosition(480, 270);

    // Two identical physics ticks must land at the same position even
    // though preUpdate now also drives audio — no coupling.
    player.setInput({ up: true, down: false, left: false, right: false });
    player.preUpdate(0, 16);
    player.physicsTick(1, 960, 540);
    const y1 = player.y;

    // Reset and repeat the same thrust frame.
    player.setPosition(480, 270);
    // Clear movement state velocity by respawning then re-thrusting:
    player.respawn(480, 270);
    player.setInput({ up: true, down: false, left: false, right: false });
    player.preUpdate(0, 16);
    player.physicsTick(1, 960, 540);
    expect(player.y).toBeCloseTo(y1, 5);
  });
});

describe('Player — configurable beat grid (AH-0MUAYB8EH005RJ8B)', () => {
  let booted: BootedGame | null = null;
  const tick = () => advanceGame(booted!.game, 200);

  beforeEach(() => {
    document.body.innerHTML = '<div id="game-container"></div>';
    seedConfigStore([], { ...FOUR_DIR_CONFIG, controlScheme: 'fourDirectional' });
    window.localStorage.removeItem(RULES_STORAGE_KEY);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.removeItem(RULES_STORAGE_KEY);
    document.body.innerHTML = '';
  });

  async function bootGridPlayer(): Promise<Player> {
    booted = await bootScene([GymPlayer]);
    await tick();
    const children = booted!.scene.sys.displayList.getChildren();
    const player = children.find((c) => c instanceof Player) as Player | undefined;
    expect(player).toBeDefined();
    return player!;
  }

  it('scales the pattern lattice with the configured BPM', async () => {
    saveRules({
      ...DEFAULT_RULES,
      beatBpm: 120,
      // The legacy nominal interval is still derived from the subdivision.
      weaponSubdivisions: { cannon: 2, spread: 1, dual: 1, rapid: 6, wave_laser: 1, ricochet: 1, cluster: 0.5, options: 1, nova: 0.25, mortar: 0.5, arc: 1, quake: 0.25, depth_charge: 0.25, rear_guard: 2,broadside: 0.5,railgun: 0.25,shard_swarm: 1,heavy_slug: 0.5 },
    });

    const player = await bootGridPlayer();
    expect(player.getFireInterval('cannon')).toBe(250);
    expect(player.getBeatClock().bpm).toBe(120);
    // 120 BPM → a 125 ms 16th-note lattice: the same E(9, 16) rhythm plays
    // 1.5× faster, so the cadence follows the tempo (AH-0MVYA1V8Z009SHMR).
    expect(player.getFirePattern('cannon')!.k).toBe(9);
    expect(player.getFirePattern('cannon')!.n).toBe(16);
    expect(player.getFirePattern('cannon')!.stepMs).toBe(125);
  });

  it('the subdivision rule no longer gates firing — the Euclidean ladder owns the cadence', async () => {
    saveRules({
      ...DEFAULT_RULES,
      // 80 BPM → 750 ms/beat; cannon 1/beat → a 750 ms *nominal* interval.
      weaponSubdivisions: { cannon: 1, spread: 1, dual: 1, rapid: 6, wave_laser: 1, ricochet: 1, cluster: 0.5, options: 1, nova: 0.25, mortar: 0.5, arc: 1, quake: 0.25, depth_charge: 0.25, rear_guard: 2,broadside: 0.5,railgun: 0.25,shard_swarm: 1,heavy_slug: 0.5 },
    });

    const player = await bootGridPlayer();
    // The legacy nominal interval still reflects the subdivision…
    expect(player.getFireInterval('cannon')).toBe(750);
    // …but the sounding rhythm is the ladder's, unchanged by the value.
    expect(player.getFirePattern('cannon')!.k).toBe(9);
    expect(player.getFirePattern('cannon')!.stepMs).toBe(187.5);

    player.getBeatClock().reset();
    player.setBeatClock(player.getBeatClock());
    const shots: number[] = [];
    for (let frame = 0; frame < 120; frame += 1) {
      if (player.tryFire(0.025).includes('cannon')) {
        shots.push(player.getLastShotTime('cannon')!);
      }
    }
    // Onsets of E(9, 16) on the 187.5 ms lattice — not 750 ms intervals.
    for (const tick of shots) {
      expect(isOnset(tick, euclidPattern(9, 16), 187.5, 0)).toBe(true);
    }
    expect(shots).toContain(375);
  });

  it('setRules hot-reloads the tempo and re-anchors the patterns', async () => {
    const player = await bootGridPlayer();
    expect(player.getFirePattern('cannon')!.stepMs).toBe(187.5);

    player.setRules({ ...DEFAULT_RULES, beatBpm: 160 });

    // 160 BPM → 93.75 ms 16th notes; the rhythm shape is unchanged.
    const pattern = player.getFirePattern('cannon')!;
    expect(pattern.k).toBe(9);
    expect(pattern.n).toBe(16);
    expect(pattern.stepMs).toBe(93.75);
    const next = player.getNextShotTime('cannon')!;
    expect(isOnGrid(next, 93.75, player.getBeatClock().anchorMs)).toBe(true);
    expect(isOnset(next, euclidPattern(9, 16), 93.75, 0)).toBe(true);
  });

  it('the configured tempo gates real shots on its onset lattice', async () => {
    saveRules({ ...DEFAULT_RULES, beatBpm: 120 });

    const player = await bootGridPlayer();
    expect(player.getFirePattern('cannon')!.stepMs).toBe(125);

    // Reset the shared clock so the first onset is deterministic at t=0.
    player.getBeatClock().reset();
    player.setBeatClock(player.getBeatClock());
    expect(player.tryFire(0.01)).toEqual(['cannon']); // onset at 0 ms
    expect(player.tryFire(0.3)).toEqual(['cannon']); // onset at 250 ms
    expect(player.getLastShotTime('cannon')).toBe(250);
    expect(isOnset(250, euclidPattern(9, 16), 125, 0)).toBe(true);
  });
});
describe('Player — field-tier weapon evolution (AH-0MWU7BAXI003HBP3)', () => {
  let booted: BootedGame | null = null;
  const tick = () => advanceGame(booted!.game, 200);

  beforeEach(() => {
    document.body.innerHTML = '<div id="game-container"></div>';
    seedConfigStore([], { ...FOUR_DIR_CONFIG, controlScheme: 'fourDirectional' });
    window.localStorage.removeItem(RULES_STORAGE_KEY);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.removeItem(RULES_STORAGE_KEY);
    document.body.innerHTML = '';
  });

  /**
   * Boots the player and re-anchors the shared beat clock at t = 0.
   *
   * Evolutions are a **purchase** now (AH-0MX4WTJVP009TPT5), so the tier tests
   * seed a fully-unlocked hangar through the shared `Player` grant seam —
   * `bought` overrides it for the purchase-gate tests.
   */
  async function bootEvolutionPlayer(
    bought: readonly (typeof EVOLVED_WEAPON_IDS)[number][] = EVOLVED_WEAPON_IDS,
  ): Promise<Player> {
    booted = await bootScene([GymPlayer]);
    await tick();
    const children = booted!.scene.sys.displayList.getChildren();
    const player = children.find((c) => c instanceof Player) as
      | Player
      | undefined;
    expect(player).toBeDefined();
    player!.getBeatClock().reset();
    player!.setBeatClock(player!.getBeatClock());
    player!.grantPurchasedEvolutions(bought);
    return player!;
  }

  it('reports a field fusion only while both halves are active', async () => {
    const player = await bootEvolutionPlayer();

    player.equipWeapon('ricochet');
    expect(player.getActiveEvolution()).toBeNull();

    player.equipWeapon('arc');
    expect(player.getActiveEvolution()).toEqual({
      evolvedId: 'chain_ricochet',
      baseIds: ['ricochet', 'arc'],
      reason: 'field',
    });

    // The evolved cadence is the authored ladder on the live lattice.
    const expected = resolveEvolvedWeaponPattern('chain_ricochet', 0, 80);
    expect(player.getEvolutionFirePattern()).toEqual(expected);
    expect(player.getEvolutionNextShotTime()).toBe(0);
  });

  it('never fuses an unbought pairing, even with both halves live (AC1)', async () => {
    // A fresh war bought nothing: the halves fly as ordinary weapons and the
    // shared resolver reports no live evolution (a purchase is a prerequisite).
    const player = await bootEvolutionPlayer([]);
    expect(player.getPurchasedEvolutions()).toEqual([]);

    player.equipWeapon('ricochet');
    player.equipWeapon('arc');

    expect(player.getActiveEvolution()).toBeNull();
    expect(player.getEvolutionFirePattern()).toBeUndefined();
    let evolvedShots = 0;
    for (let elapsed = 0; elapsed < 5000; elapsed += 100) {
      player.tryFire(0.1);
      if (player.getEvolutionFired()) evolvedShots += 1;
    }
    expect(evolvedShots).toBe(0);
    // The halves keep firing their own cadences instead of the fused one.
    const fired: string[] = [];
    for (let step = 0; step < 40; step += 1) {
      fired.push(...player.tryFire(0.1));
    }
    expect(fired).toContain('ricochet');
    expect(fired).toContain('arc');
    expect(player.getEvolutionFired()).toBeNull();
  });

  it('starts the fusion when the evolution is bought mid-run (AC1)', async () => {
    const player = await bootEvolutionPlayer([]);
    player.equipWeapon('ricochet');
    player.equipWeapon('arc');
    expect(player.getActiveEvolution()).toBeNull();

    // The hangar purchase lands through the shared grant seam; the next frame
    // resolves the field fusion the two live halves now permit.
    player.grantPurchasedEvolutions(['chain_ricochet']);
    expect(player.getPurchasedEvolutions()).toEqual(['chain_ricochet']);
    player.tryFire(0.01);

    expect(player.getActiveEvolution()).toEqual({
      evolvedId: 'chain_ricochet',
      baseIds: ['ricochet', 'arc'],
      reason: 'field',
    });

    // Only authored evolved ids are ever recorded.
    player.grantPurchasedEvolutions(['not_a_fusion' as never]);
    expect(player.getPurchasedEvolutions()).toEqual(['chain_ricochet']);
  });

  it('fires the evolved weapon instead of the two halves', async () => {
    const player = await bootEvolutionPlayer();
    player.equipWeapon('ricochet');
    player.equipWeapon('arc');

    const fired = player.tryFire(0.01);
    expect(player.getEvolutionFired()).toBe('chain_ricochet');
    expect(fired).not.toContain('ricochet');
    expect(fired).not.toContain('arc');

    // Every evolved shot lands on a whole 16th-note tick and the evolved
    // pattern's onsets, never on a bespoke interval.
    expect(player.getEvolutionLastShotTime()).toBe(0);
    player.tryFire(1.49); // t = 1500 ms, the rhythm's second onset
    expect(player.getEvolutionFired()).toBe('chain_ricochet');
    const shot = player.getEvolutionLastShotTime()!;
    expect(shot % 187.5).toBe(0);
    expect(isOnset(shot, euclidPattern(2, 16), 187.5, 0)).toBe(true);
  });

  it('stops the evolved weapon on the next bar downbeat when a half expires, then reverts the survivor', async () => {
    const player = await bootEvolutionPlayer();
    player.equipWeapon('ricochet');
    player.tickWeaponTimers(1000); // ricochet has 9 s left
    player.equipWeapon('arc'); // arc is fresh at 10 s

    player.tryFire(1.0); // t = 1000 ms; the fusion is sounding
    expect(player.getEvolutionFired()).toBe('chain_ricochet');

    // Expire the ricochet half: the fusion is queued to stop on the next bar
    // downbeat (3000 ms), not immediately.
    player.tickWeaponTimers(9000);
    expect(player.getActiveEvolution()?.evolvedId).toBe('chain_ricochet');
    expect(player.getPendingEvolution()).toEqual({
      evolvedId: null,
      effectiveAtMs: 3000,
    });

    // Still firing before the boundary…
    player.tryFire(0.5); // t = 1500 ms
    expect(player.getEvolutionFired()).toBe('chain_ricochet');

    // …then stops on the downbeat and the surviving arc half reverts.
    const fired = player.tryFire(1.5); // t = 3000 ms, a bar downbeat
    expect(player.getActiveEvolution()).toBeNull();
    expect(player.getEvolutionFired()).toBeNull();
    expect(player.getPendingEvolution()).toBeUndefined();
    expect(fired).toContain('arc');
    expect(player.getLastShotTime('arc')).toBe(3000);
  });

  it('fires the fused definition as a single forward shot (damage parity contract)', async () => {
    const player = await bootEvolutionPlayer();
    player.equipWeapon('ricochet');
    player.equipWeapon('arc');

    const def = player.getEvolvedWeaponDef('chain_ricochet');
    expect(def.offsets).toEqual([0]);
    expect(def.name).toBe('Chain Ricochet');
    expect(def.id).toBe('ricochet');
  });

  it('latches a fusion transition when the pairing completes, consumed exactly once', async () => {
    const player = await bootEvolutionPlayer();
    player.equipWeapon('ricochet');
    expect(player.consumeEvolutionTransition()).toBeNull();

    // The second half completes the pairing: the fusion transition is latched
    // (even though it was triggered by a collection, not a `tryFire` tick).
    player.equipWeapon('arc');
    expect(player.consumeEvolutionTransition()).toEqual({
      kind: 'fusion',
      evolvedId: 'chain_ricochet',
    });
    // Consumed exactly once.
    expect(player.consumeEvolutionTransition()).toBeNull();
  });

  it('latches an expiry transition on the bar downbeat when the field tier reverts', async () => {
    const player = await bootEvolutionPlayer();
    player.equipWeapon('ricochet');
    player.tickWeaponTimers(1000); // ricochet has 9 s left
    player.equipWeapon('arc'); // arc is fresh at 10 s
    expect(player.consumeEvolutionTransition()).toEqual({
      kind: 'fusion',
      evolvedId: 'chain_ricochet',
    });

    player.tryFire(1.0); // t = 1000 ms; the fusion is sounding
    player.tickWeaponTimers(9000); // expire the ricochet half
    expect(player.getPendingEvolution()).toEqual({
      evolvedId: null,
      effectiveAtMs: 3000,
    });

    // Still firing before the boundary, then the revert commits on the bar
    // downbeat (t = 3000 ms), latching the expiry exactly once.
    player.tryFire(0.5); // t = 1500 ms
    player.tryFire(1.5); // t = 3000 ms
    expect(player.getActiveEvolution()).toBeNull();
    expect(player.consumeEvolutionTransition()).toEqual({
      kind: 'expiry',
      evolvedId: 'chain_ricochet',
    });
    expect(player.consumeEvolutionTransition()).toBeNull();
  });
});

describe('Player — owned-tier weapon evolution (AH-0MWU7BBLP0018UZ7)', () => {
  let booted: BootedGame | null = null;
  const tick = () => advanceGame(booted!.game, 200);

  beforeEach(() => {
    document.body.innerHTML = '<div id="game-container"></div>';
    seedConfigStore([], { ...FOUR_DIR_CONFIG, controlScheme: 'fourDirectional' });
    window.localStorage.removeItem(RULES_STORAGE_KEY);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.removeItem(RULES_STORAGE_KEY);
    document.body.innerHTML = '';
  });

  /**
   * Boots the player and re-anchors the shared beat clock at t = 0.
   *
   * Like {@link bootEvolutionPlayer}, the owned-tier tests seed a fully-unlocked
   * hangar: the fusion only fires once bought (AH-0MX4WTJVP009TPT5).
   */
  async function bootOwnedPlayer(): Promise<Player> {
    booted = await bootScene([GymPlayer]);
    await tick();
    const children = booted!.scene.sys.displayList.getChildren();
    const player = children.find((c) => c instanceof Player) as
      | Player
      | undefined;
    expect(player).toBeDefined();
    player!.getBeatClock().reset();
    player!.setBeatClock(player!.getBeatClock());
    player!.grantPurchasedEvolutions(EVOLVED_WEAPON_IDS);
    return player!;
  }

  /**
   * The shipped hold-full path: each permanent grant raises the weapon's
   * permanent level by one. Two grants per half is permanent level 2 — the
   * owned-tier threshold (base 1).
   */
  function grantTwice(player: Player, weaponId: WeaponId): void {
    player.equipWeapon(weaponId, true);
    player.equipWeapon(weaponId, true);
  }

  /**
   * A minimal hangar launch carrying the bought permanent levels through the
   * shipped deployment seam — the same `equipWeapon(id, true)` grant per level
   * the run's hold-full path makes, so both ownership sources converge on
   * `Player.getWeaponLevels()`.
   */
  function hangarDeployment(
    startingWeapons: readonly WeaponId[],
    weaponLevels: readonly { id: WeaponId; level: number }[],
  ): HangarWarDeployment {
    const deployment: HangarWarDeployment = {
      kind: HANGAR_WAR_DEPLOYMENT_KIND,
      hexId: null,
      aggression: 1,
      startLevel: 1,
      seed: 7,
      hullId: 'scout',
      startingLives: 3,
      speedMultiplier: 1,
      equipmentCap: POWER_UP_SLOT_CAP,
      startingWeapons,
      weaponLevels,
      powerUpLevels: [],
      modifiers: [],
      evolutions: [],
    };
    return deployment;
  }

  /**
   * Advances the run by `seconds`, firing every frame, and reports how many
   * evolved volleys sounded along the way.
   */
  function runFor(player: Player, seconds: number): number {
    let evolvedShots = 0;
    const stepMs = 100;
    for (let elapsed = 0; elapsed < seconds * 1000; elapsed += stepMs) {
      player.tryFire(stepMs / 1000);
      if (player.getEvolutionFired()) evolvedShots += 1;
    }
    return evolvedShots;
  }

  it('persists for the rest of the run after two hold-full grants on each half', async () => {
    const player = await bootOwnedPlayer();
    grantTwice(player, 'ricochet');
    grantTwice(player, 'arc');

    // The owned tier reads the existing permanent snapshot — no new state.
    expect(player.getWeaponLevels()).toEqual([
      { id: 'ricochet', level: 2 },
      { id: 'arc', level: 2 },
    ]);
    expect(player.getActiveEvolution()).toEqual({
      evolvedId: 'chain_ricochet',
      baseIds: ['ricochet', 'arc'],
      reason: 'owned',
    });

    // Well past every timed window a fusion could have had: the halves and the
    // fusion are still live and still firing.
    const evolvedShots = runFor(player, 40);
    player.tickWeaponTimers(40_000);

    expect(evolvedShots).toBeGreaterThan(0);
    expect(player.getEvolutionLastShotTime()).toBeGreaterThan(30_000);
    expect(player.getActiveEvolution()).toEqual({
      evolvedId: 'chain_ricochet',
      baseIds: ['ricochet', 'arc'],
      reason: 'owned',
    });
  });

  it('survives the expiry of a timed overlap: a temp stack ending leaves the owned fusion live', async () => {
    const player = await bootOwnedPlayer();
    grantTwice(player, 'ricochet');
    grantTwice(player, 'arc');
    // A field pickup on top of the permanent half opens a 10 s window. Only the
    // temporary stack expires; the permanent half stays active, so the fusion
    // never falls back to the field tier (and never stops).
    player.equipWeapon('ricochet');
    expect(player.getTempWeaponStacks('ricochet')).toBe(1);

    player.tryFire(0.1);
    player.tickWeaponTimers(WEAPON_TIMEOUT_MS);

    expect(player.getTempWeaponStacks('ricochet')).toBe(0);
    expect(player.getActiveEvolution()).toEqual({
      evolvedId: 'chain_ricochet',
      baseIds: ['ricochet', 'arc'],
      reason: 'owned',
    });
    expect(player.getPendingEvolution()).toBeUndefined();

    // …and it keeps firing after the window's boundary.
    player.tryFire(3);
    expect(player.getEvolutionFired()).toBe('chain_ricochet');
  });

  it('a Reset clears the owned fusion and it never resurrects from the retained levels', async () => {
    const player = await bootOwnedPlayer();
    grantTwice(player, 'ricochet');
    grantTwice(player, 'arc');
    player.tryFire(0.1);
    expect(player.getActiveEvolution()?.reason).toBe('owned');

    player.resetWeapon();

    // Reset returns the ship to the bare cannon but keeps the earned permanent
    // levels — which must not re-fuse the weapons it just took away.
    expect(player.getActiveEvolution()).toBeNull();
    expect(player.getWeaponLevels()).toEqual([
      { id: 'ricochet', level: 2 },
      { id: 'arc', level: 2 },
    ]);
    expect(runFor(player, 10)).toBe(0);
    expect(player.getActiveEvolution()).toBeNull();
  });

  it('a run restart clears the owned fusion exactly as it clears the other owned weapons', async () => {
    const player = await bootOwnedPlayer();
    grantTwice(player, 'ricochet');
    grantTwice(player, 'arc');
    player.tryFire(0.1);

    // The run-restart pair the gym performs: Reset (drop the weapons) then the
    // level reset (drop the earned levels).
    player.resetWeapon();
    player.resetWeaponLevels();

    expect(player.getWeaponLevels()).toEqual([]);
    expect(runFor(player, 5)).toBe(0);
    expect(player.getActiveEvolution()).toBeNull();

    // Re-collecting both halves starts a fresh *field* fusion, never the owned
    // one the restart cleared.
    player.equipWeapon('ricochet');
    player.equipWeapon('arc');
    expect(player.getActiveEvolution()).toEqual({
      evolvedId: 'chain_ricochet',
      baseIds: ['ricochet', 'arc'],
      reason: 'field',
    });
  });

  it('owns a fusion bought with hangar levels (buy-to-upgrade source)', async () => {
    const player = await bootOwnedPlayer();
    applyHangarWarDeployment(
      { getPlayer: () => player },
      hangarDeployment(
        ['ricochet', 'arc'],
        [
          { id: 'ricochet', level: 2 },
          { id: 'arc', level: 2 },
        ],
      ),
    );

    // One permanent grant per bought level, so the hangar source lands on the
    // same snapshot the owned tier reads.
    expect(player.getWeaponLevels()).toEqual([
      { id: 'ricochet', level: 2 },
      { id: 'arc', level: 2 },
    ]);
    expect(player.getActiveEvolution()).toEqual({
      evolvedId: 'chain_ricochet',
      baseIds: ['ricochet', 'arc'],
      reason: 'owned',
    });
    expect(runFor(player, 5)).toBeGreaterThan(0);
  });

  it('owns a fusion from a mix of a hangar level and a hold-full grant', async () => {
    const player = await bootOwnedPlayer();
    // One half arrives from the hangar at level 2…
    applyHangarWarDeployment(
      { getPlayer: () => player },
      hangarDeployment(['ricochet'], [{ id: 'ricochet', level: 2 }]),
    );
    expect(player.getActiveEvolution()).toBeNull();

    // …and the other is earned in-run. The first grant is a *field* overlap;
    // the second raises it to level 2 and the pair becomes owned.
    player.equipWeapon('arc', true);
    expect(player.getActiveEvolution()).toEqual({
      evolvedId: 'chain_ricochet',
      baseIds: ['ricochet', 'arc'],
      reason: 'field',
    });

    player.equipWeapon('arc', true);
    expect(player.getWeaponLevels()).toEqual([
      { id: 'ricochet', level: 2 },
      { id: 'arc', level: 2 },
    ]);
    expect(player.getActiveEvolution()).toEqual({
      evolvedId: 'chain_ricochet',
      baseIds: ['ricochet', 'arc'],
      reason: 'owned',
    });
  });
});
