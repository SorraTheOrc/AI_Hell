/**
 * AH-0MWRUY23U0079IUG — gym drop placement clears the pickup bubble.
 *
 * The shared collection gate (`collectOverlappingDrops` →
 * `dropCollectRadius(size, scale)`) collects a drop as soon as the ship hull
 * touches its visible aura bubble. Gym placement must therefore keep a new
 * drop clear of the *bubble* radius, not the smaller icon radius
 * (`POWER_UP_DROP_SIZE`), or a drop that matures inside the 16–22.4 px annulus
 * is collected without the player flying into it.
 *
 * These tests pin the invariant for both gym placement surfaces:
 * `GymFormationScene._powerUpPlacementContext()` (combat gyms) and
 * `GymLevel._supplyPlacementContext()` (level gym).
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import {
  PLAYER_SPAWN,
  POWER_UP_DROP_SIZE,
  SHIP_SIZE,
} from '../../core/constants';
import { dropCollectRadius } from '../../powerups/icons';
import type {
  PlacementContext,
  PlacementPoint,
  PowerUpPlacement,
} from '../../powerups/placement';
import type { FormationOffset } from '../../utils/formations';
import {
  GymFormationScene,
  type FormationSceneBullet,
  type FormationSceneEntity,
} from './core/GymFormationScene';
import { GymLevel, type GymLevelData } from './GymLevel';
import { LEVELS } from '../../waves/Formations';

const games: BootedGame[] = [];

afterEach(() => {
  for (const game of games.splice(0)) game.game.destroy(true);
  document.body.innerHTML = '';
});

/** A recording strategy — captures the context and parks the drop off-field. */
class RecordingPlacement implements PowerUpPlacement {
  readonly contexts: PlacementContext[] = [];
  private readonly _point: PlacementPoint;

  constructor(point: PlacementPoint = { x: 1, y: 1 }) {
    this._point = point;
  }

  place(context: PlacementContext): PlacementPoint {
    this.contexts.push(context);
    return this._point;
  }
}

/** The recording strategy shared by the booting gym below. */
const recordingPlacement = new RecordingPlacement();

/** Minimal enemy the base class drives. */
class ClearanceEnemy
  extends Phaser.GameObjects.Container
  implements FormationSceneEntity
{
  alive = true;
  shootEnabled = false;
  readonly offset: FormationOffset = { row: 0, col: 0 };

  constructor(scene: Phaser.Scene) {
    super(scene, 0, 0);
  }

  destroySelf(): void {
    this.alive = false;
  }

  getHitRadius(): number {
    return 10;
  }

  applyFormationPosition(
    baseX: number,
    baseY: number,
    _dt: number,
    spacingX: number,
    spacingY: number,
  ): void {
    this.setPosition(baseX + spacingX, baseY + spacingY);
  }
}

/** Minimal bullet the base class advances and clears. */
class ClearanceBullet implements FormationSceneBullet {
  readonly graphics: Phaser.GameObjects.Image;
  vx = 0;
  vy = 0;
  lifetime = 3;
  elapsed = 0;

  constructor(scene: Phaser.Scene) {
    this.graphics = scene.add.image(0, 0, '__DEFAULT');
  }
}

/** A combat gym with the power-up layer enabled and a recording placement. */
class ClearanceGymScene extends GymFormationScene<ClearanceEnemy, ClearanceBullet> {
  constructor() {
    super({
      sceneKey: 'ClearanceGymScene',
      buildOffsets: (count) =>
        Array.from({ length: count }, (_, col) => ({ row: 0, col })),
      count: 3,
      spacingX: 40,
      spacingY: 30,
      driftSpeed: 0,
      startX: 600,
      startY: 200,
      statusLabel: 'clearance',
      hintText: 'clearance',
      player: { ...PLAYER_SPAWN },
      createEntity: (scene) => new ClearanceEnemy(scene),
      collectBullets: () => [],
      powerUps: { placement: recordingPlacement, spawnInterval: 60 },
    });
  }
}

describe('gym drop placement clears the shared pickup bubble (AH-0MWRUY23U0079IUG)', () => {
  /** The full-scale collection radius every gym placement must clear. */
  const FULL_SCALE_COLLECT_RADIUS = dropCollectRadius(POWER_UP_DROP_SIZE, 1);

  it('the pickup bubble is wider than the icon radius, so the clearance must differ', () => {
    // Guards the premise: 16 px icon → 22.4 px bubble at full scale.
    expect(FULL_SCALE_COLLECT_RADIUS).toBeGreaterThan(POWER_UP_DROP_SIZE);
  });

  it('GymFormationScene places drops clear of the bubble, not the icon radius', async () => {
    const booted = await bootScene([ClearanceGymScene]);
    games.push(booted);
    // The boot drop already went through the recording placement.
    expect(recordingPlacement.contexts.length).toBeGreaterThan(0);
    for (const context of recordingPlacement.contexts) {
      expect(context.dropRadius).toBeGreaterThanOrEqual(
        FULL_SCALE_COLLECT_RADIUS,
      );
    }

    // The ship body is still the hull — only the drop side of the sum grew.
    const boot = recordingPlacement.contexts[0];
    expect(boot.player.radius).toBe(SHIP_SIZE / 2);
    // …so a drop placed at exactly the sum is unreachable at full scale.
    expect(boot.dropRadius + boot.player.radius).toBeGreaterThanOrEqual(
      FULL_SCALE_COLLECT_RADIUS + boot.player.radius,
    );
  });

  it('GymLevel places supply drops clear of the bubble, not the icon radius', async () => {
    document.body.innerHTML = '<div id="game-container"></div>';
    const booted = await bootScene([GymLevel]);
    games.push(booted);
    booted.game.loop.stop();
    const manager = booted.game.scene;
    const data: GymLevelData = { level: LEVELS[0] };
    manager.start('GymLevel', data);
    const scene = manager.getScene('GymLevel') as GymLevel;

    const context = (
      scene as unknown as {
        _supplyPlacementContext(): PlacementContext;
      }
    )._supplyPlacementContext();

    expect(context.dropRadius).toBeGreaterThanOrEqual(
      FULL_SCALE_COLLECT_RADIUS,
    );
    expect(context.player.radius).toBe(SHIP_SIZE / 2);
  });
});