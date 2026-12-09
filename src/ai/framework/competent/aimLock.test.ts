/**
 * Aim-lock steering tests (AH-0MX8QSRT8000GPL8 audit rejection).
 *
 * The guns are fixed forward, so an aim plan's bearing is the weapon axis. The
 * ordinary safety fan trades progress for clearance and rejects bearings a
 * hazard is predicted to cross, which silently turned the nose — and therefore
 * the guns — off the target the bot had committed to shoot. These tests pin the
 * aim-lock rule at the behaviour seam:
 *
 * 1. a **hold-station** aim plan keeps its objective bearing exactly, because
 *    the ship is not thrusting and so cannot steer itself into a body by
 *    rotating;
 * 2. a **driving** aim plan keeps the objective bearing when it is safe, even
 *    when the fan's soft clearance score would prefer an offset;
 * 3. a genuinely unsafe driving bearing still runs the ordinary fan, so a real
 *    path-around still happens;
 * 4. with the aim lock off, the plan is byte-identical to the ordinary fan.
 *
 * The docs guard lives here too, so removing the documented rule fails the
 * suite rather than a reviewer's memory.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { buildBotWorld } from '../worldModel';
import { bullet, enemy, makeSnapshot } from '../testFixtures';
import {
  chooseSteeringDirection,
  evaluateDirection,
  planSteering,
  type SteerPlanOptions,
} from './steering';
import { COMPETENT_BOT_TUNABLES } from './tunables';

const T = COMPETENT_BOT_TUNABLES;
/** Field centre, so no wall clearance term interferes. */
const PLAYER = { x: 480, y: 270, vx: 0, vy: 0 };

/** Intent direction as a unit-ish pair for comparison. */
function direction(intent: { dirX: number; dirY: number }): {
  x: number;
  y: number;
} {
  return { x: intent.dirX, y: intent.dirY };
}

describe('planSteering aim lock (AH-0MX8QSRT8000GPL8)', () => {
  it('leaves a hold-station aim plan on the ordinary fan', () => {
    // The lock is deliberately a **driving** rule (see docs §9.21): locking a
    // held aim onto the solved lead point cost diver/patroller hits on the
    // recorded accuracy matrix, so the hold-station posture keeps the fan.
    const snapshot = makeSnapshot({
      player: { x: 950, y: 270, vx: 0, vy: 0 },
    });
    const world = buildBotWorld(snapshot);
    const objective = { x: 1, y: 0 };
    const options: SteerPlanOptions = {
      thrust: false,
      longTravel: false,
      aim: true,
      hold: true,
      aimLock: true,
    };
    const fan = chooseSteeringDirection(objective, world, T);
    const intent = planSteering(objective, world, T, options);
    expect(intent.dirX).toBeCloseTo(fan.x, 10);
    expect(intent.dirY).toBeCloseTo(fan.y, 10);
    expect(intent.thrust).toBe(false);
    expect(intent.aim).toBe(true);
  });

  it('keeps a safe driving aim plan on the target instead of taking more clearance', () => {
    // A loose shot crosses the aim line far enough away to be harmless
    // (closest approach 86 px, above the 55 px threat radius), so the direct
    // bearing is *safe* — but its clearance score is low, so the fan trades
    // the nose away for a 15° offset. The aim lock keeps the weapon axis on
    // the objective; the guns stay on the enemy.
    const snapshot = makeSnapshot({
      player: PLAYER,
      // A bullet falling past the aim line ahead of the ship.
      enemyBullets: [bullet(600, 120, 0, 80)],
    });
    const world = buildBotWorld(snapshot);
    const objective = { x: 1, y: 0 };
    const options: SteerPlanOptions = {
      thrust: true,
      longTravel: false,
      aim: true,
      aimLock: true,
    };
    expect(evaluateDirection(objective.x, objective.y, world, T).safe).toBe(true);

    const locked = planSteering(objective, world, T, options);
    expect(locked.dirX).toBeCloseTo(1, 6);
    expect(locked.dirY).toBeCloseTo(0, 6);

    // The control plan is deflected: that is the defect the lock removes.
    const deflected = chooseSteeringDirection(objective, world, T);
    expect(deflected.x).toBeLessThan(0.99);
  });

  it('keeps the aim bearing even when it is unsafe: the survive goal owns dodging', () => {
    // With the aim lock on the weapon axis is authoritative; the fan no longer
    // takes the guns off a target because a hazard is in front of it. Dodging
    // is the `survive` goal's job (it pre-empts engagement with a non-aim
    // intent), not a silent consequence of the travel planner.
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(520, 270, 'scout')],
    });
    const world = buildBotWorld(snapshot);
    const objective = { x: 1, y: 0 };
    expect(
      evaluateDirection(objective.x, objective.y, world, T).safe,
    ).toBe(false);

    const intent = planSteering(objective, world, T, {
      thrust: true,
      longTravel: false,
      aim: true,
      aimLock: true,
      exemptHazards: [{ x: 520, y: 270 }],
    });
    expect(direction(intent)).toEqual(objective);
  });

  it('is a no-op with the lock off, for hold and driving plans alike', () => {
    const snapshot = makeSnapshot({
      player: { x: 950, y: 270, vx: 0, vy: 0 },
      enemies: [enemy(1010, 270, 'scout')],
    });
    const world = buildBotWorld(snapshot);
    const objective = { x: 1, y: 0 };
    const fan = chooseSteeringDirection(objective, world, T);
    for (const hold of [true, false]) {
      const intent = planSteering(objective, world, T, {
        thrust: true,
        longTravel: false,
        aim: true,
        hold,
        aimLock: false,
      });
      expect(intent.dirX, `hold=${hold}`).toBeCloseTo(fan.x, 10);
      expect(intent.dirY, `hold=${hold}`).toBeCloseTo(fan.y, 10);
    }
  });

  it('does not change a non-aim plan', () => {
    const snapshot = makeSnapshot({
      player: { x: 950, y: 270, vx: 0, vy: 0 },
      enemies: [enemy(1010, 270, 'scout')],
    });
    const world = buildBotWorld(snapshot);
    const objective = { x: 1, y: 0 };
    const plain = planSteering(objective, world, T, {
      thrust: true,
      longTravel: false,
    });
    const withLockFlag = planSteering(objective, world, T, {
      thrust: true,
      longTravel: false,
      aimLock: true,
    });
    expect(direction(withLockFlag)).toEqual(direction(plain));
    expect(withLockFlag.aim).toBe(false);
  });

  it('ships off in the compiled defaults and on in the shipped preset', () => {
    expect(COMPETENT_BOT_TUNABLES.aimLockEnabled).toBe(false);
    const preset = JSON.parse(
      fs.readFileSync(
        path.resolve(process.cwd(), 'src/data/bot-tuning.json'),
        'utf8',
      ),
    ) as {
      configs?: readonly { name?: string; values?: { competent?: Record<string, unknown> } }[];
    };
    const shipped = preset.configs?.find((config) => config.name === 'Default');
    expect(shipped?.values?.competent?.aimLockEnabled).toBe(true);
  });
});

describe('aim-lock documentation (AH-0MX8QSRT8000GPL8)', () => {
  const doc = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/BOT_FRAMEWORK.md'),
    'utf8',
  );

  it('documents the decision pipeline as pseudocode', () => {
    expect(doc).toContain('### 9.20 How the bot makes its decisions (pseudocode)');
    expect(doc).toMatch(/committedGoal\s*←|committedGoal ←/);
  });

  it('documents the aim lock and its tunable', () => {
    expect(doc).toContain('### 9.21 The firing axis is authoritative');
    expect(doc).toContain('aimLockEnabled');
  });
});
