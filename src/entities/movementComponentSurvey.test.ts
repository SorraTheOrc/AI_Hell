/**
 * Movement-component class survey and gym↔game registry parity
 * (AH-0MXCF2UUN005QUAQ).
 *
 * The parent epic made enemy motion a swappable `MovementComponent`:
 * Scout/Tank/Phaser/Swarm/Diver are wired to the shared
 * `ENEMY_MOVEMENT_REGISTRY`, while a handful of archetypes keep their own
 * `applyFormationPosition` seam for a documented reason. This file is the
 * automated half of the survey and parity verification:
 *
 * - **Survey (AC1).** The set of entity classes that define
 *   `applyFormationPosition` must equal the documented intentional-exception
 *   table in `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §2.8, and the wired
 *   archetypes must not define one. The four delegating archetypes
 *   (`Grunt`, `Ghost`, `Centipede`, `Raider`) must still import their shared
 *   step module.
 * - **Registry parity (AC2).** The registry is constructed exactly once
 *   (`src/scenes/core/enemyMovement.ts`) and consumed by one production file
 *   (`BaseEnemy.ts`), so a scene cannot hold a divergent registry. Every
 *   production scene spawns enemies through the shared
 *   `createEnemyFromConfig` factory, and the factory's wired archetypes all
 *   land in that one singleton — both proven below, at runtime for the five
 *   wired archetypes.
 * - **Docs (AC5–AC7).** §2.8 records the contract, the registry and the
 *   exceptions; `docs/GYM_PARITY.md` records the registry seam for every
 *   affected gym; `README.md` names the architecture.
 *
 * The Phaser boot is shared with the harness, so the runtime case runs in a
 * real scene exactly as the game does.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, type BootedGame } from '../test/gameHarness';
import { loadEnemyConfig } from '../core/configStore';
import { createEnemyFromConfig } from './enemyFactory';
import {
  ENEMY_MOVEMENT_REGISTRY,
  movementComponentIdForArchetype,
} from '../scenes/core/enemyMovement';
import { DIVER_STATE_MACHINE_ID } from '../scenes/core/diverStateMachine';
import { PHASER_ORBIT_ID } from '../scenes/core/phaserOrbit';
import { SCOUT_WIGGLE_ID } from '../scenes/core/scoutWiggle';
import { SWARM_CLUSTER_DRIFT_ID } from '../scenes/core/swarmClusterDrift';
import { TANK_HOLD_MOVE_ID } from '../scenes/core/tankHoldMove';

const ROOT = process.cwd();
const ENTITIES_DIR = path.resolve(ROOT, 'src/entities');
const SCENES_DIR = path.resolve(ROOT, 'src/scenes');
const ENEMY_DESIGN_MD = path.resolve(ROOT, 'docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md');
const GYM_PARITY_MD = path.resolve(ROOT, 'docs/GYM_PARITY.md');
const README_MD = path.resolve(ROOT, 'README.md');

/**
 * Entity classes that keep their own `applyFormationPosition` seam and the
 * shared module each one delegates to (AC1). `null` means the seam is a
 * deliberate no-op or an anchor-only body with no shared step module.
 */
const DOCUMENTED_EXCEPTIONS: Readonly<Record<string, string | null>> = {
  Asteroid: null, // no-op: independent roaming physics
  Boss: null, // anchor only: motion lives in update()
  Capturer: null, // formation slot plus its own steal-beam phase
  Centipede: '../scenes/core/centipedeChain',
  Ghost: '../scenes/core/ghostSteering',
  Grunt: '../scenes/core/gruntSteering',
  Harvester: null, // no-op: seeks minerals independently
  LaneTraffic: null, // no-op: lane movement is independent
  OrbitalStrike: null, // targets its own strike target
  Raider: '../scenes/core/raiderPatrol',
};

/** The archetypes whose motion the shared seams drive (no local seam). */
const WIRED_ARCHETYPE_CLASSES = ['Scout', 'Tank', 'Phaser', 'Swarm', 'Diver'] as const;

/** Entity source files (production only). */
function entityFiles(): string[] {
  return fs
    .readdirSync(ENTITIES_DIR)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => path.join(ENTITIES_DIR, name));
}

/** Production scene files, recursively (tests excluded). */
function sceneFiles(dir = SCENES_DIR): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sceneFiles(full);
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) return [];
    return [full];
  });
}

/** Removes block and line comments so scans only see executable code. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** The `### 2.8 …` section of the enemy design document. */
function enemyDesignSection(): string {
  const text = fs.readFileSync(ENEMY_DESIGN_MD, 'utf8');
  const start = text.indexOf('### 2.8 Formation movement components');
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = text.slice(start);
  const end = rest.indexOf('\n### ', 1);
  return end === -1 ? rest : rest.slice(0, end);
}

/** The movement-component section of the gym parity matrix. */
function gymParitySection(): string {
  const text = fs.readFileSync(GYM_PARITY_MD, 'utf8');
  const start = text.indexOf('## Formation movement components');
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = text.slice(start);
  const end = rest.indexOf('\n## ', 1);
  return end === -1 ? rest : rest.slice(0, end);
}

describe('Movement-component class survey (AH-0MXCF2UUN005QUAQ AC1)', () => {
  it('every class that defines applyFormationPosition is a documented exception', () => {
    const definers = entityFiles()
      .filter((file) =>
        /^\s+(?:override\s+)?applyFormationPosition\(/m.test(fs.readFileSync(file, 'utf8')),
      )
      .map((file) => path.basename(file, '.ts'))
      .filter((name) => name !== 'BaseEnemy')
      .sort();

    expect(definers).toEqual(Object.keys(DOCUMENTED_EXCEPTIONS).sort());
  });

  it('the five shared-seam archetypes define no applyFormationPosition of their own', () => {
    for (const name of WIRED_ARCHETYPE_CLASSES) {
      const source = fs.readFileSync(path.join(ENTITIES_DIR, `${name}.ts`), 'utf8');
      expect(
        /^\s+(?:override\s+)?applyFormationPosition\(/m.test(source),
        `${name} must be driven by the shared BaseEnemy seam`,
      ).toBe(false);
    }
  });

  it('Grunt, Ghost, Centipede and Raider still delegate to their shared step modules', () => {
    for (const [name, modulePath] of Object.entries(DOCUMENTED_EXCEPTIONS)) {
      if (!modulePath) continue;
      const source = fs.readFileSync(path.join(ENTITIES_DIR, `${name}.ts`), 'utf8');
      expect(source, `${name} must import its shared step module`).toContain(modulePath);
      expect(fs.existsSync(path.resolve(ENTITIES_DIR, `${modulePath}.ts`))).toBe(true);
    }
  });

  it('§2.8 documents every exception with a reason and names the extracted components', () => {
    const section = enemyDesignSection();

    // Every code exception appears as a table row with a non-empty reason.
    for (const entity of Object.keys(DOCUMENTED_EXCEPTIONS)) {
      const row = new RegExp(`^\\|\\s*\`${entity}\`\\s*\\|([^|]*)\\|`, 'm').exec(section);
      expect(row, `§2.8 must document ${entity} as an intentional exception`).not.toBeNull();
      expect(row![1].replace(/`/g, '').trim().length).toBeGreaterThan(0);
    }

    // And no undocumented entity appears in the exception table.
    const documented = [...section.matchAll(/^\|\s*`([A-Za-z]+)`\s*\|/gm)].map(
      (match) => match[1],
    );
    expect(documented.sort()).toEqual(Object.keys(DOCUMENTED_EXCEPTIONS).sort());

    // The extracted components and the single registry are documented too.
    for (const id of [
      SCOUT_WIGGLE_ID,
      TANK_HOLD_MOVE_ID,
      PHASER_ORBIT_ID,
      SWARM_CLUSTER_DRIFT_ID,
      DIVER_STATE_MACHINE_ID,
    ]) {
      expect(section).toContain(id);
    }
    expect(section).toContain('ENEMY_MOVEMENT_REGISTRY');
    expect(section).toContain('scenes/core/enemyMovement.ts');
  });
});

describe('Gym↔game registry parity (AH-0MXCF2UUN005QUAQ AC2)', () => {
  it('registers are constructed only in the shared core registry modules', () => {
    const constructors = [
      ...sceneFiles(),
      ...entityFiles(),
    ]
      .filter((file) =>
        stripComments(fs.readFileSync(file, 'utf8')).includes('new MovementComponentRegistry('),
      )
      .map((file) => path.relative(ROOT, file))
      .sort();

    // Two shared registries only: enemy movement (AH-0MXCF2Q1F0054NCU) and
    // bullet movement (AH-0MXC4421N000KJ76). No scene or entity constructs
    // its own, so gym↔game parity holds for both.
    expect(constructors).toEqual([
      path.join('src/scenes/core/bulletMovement.ts'),
      path.join('src/scenes/core/enemyMovement.ts'),
    ]);
  });

  it('the shared singleton is consumed by one production file — BaseEnemy', () => {
    const consumers = [...sceneFiles(), ...entityFiles()]
      .filter((file) =>
        stripComments(fs.readFileSync(file, 'utf8')).includes('ENEMY_MOVEMENT_REGISTRY'),
      )
      .map((file) => path.relative(ROOT, file))
      .sort();

    expect(consumers).toEqual([
      path.join('src/entities/BaseEnemy.ts'),
      path.join('src/scenes/core/enemyMovement.ts'),
    ]);
  });

  it('no production scene constructs a registry-wired archetype directly', () => {
    const direct = sceneFiles().filter((file) =>
      /\bnew\s+(?:Scout|Tank|PhaserEntity|Swarm|Diver)\s*\(/.test(
        stripComments(fs.readFileSync(file, 'utf8')),
      ),
    );

    expect(direct.map((file) => path.relative(ROOT, file))).toEqual([]);
  });

  it('every production scene that spawns enemies goes through the shared factory', () => {
    const users = sceneFiles()
      .filter((file) =>
        /import\s*\{[^}]*createEnemyFromConfig[^}]*\}\s*from\s*'[^']*enemyFactory'/s.test(
          stripComments(fs.readFileSync(file, 'utf8')),
        ),
      )
      .map((file) => path.basename(file, '.ts'))
      .sort();

    // The game and every gym that spawns a config-driven enemy archetype
    // (`GymBotTuning` inherits `GymLevel`'s spawn path).
    expect(users).toEqual([
      'GymAsteroidStress',
      'GymBoss',
      'GymFodderEnemies',
      'GymLevel',
      'GymLooper',
      'GymPerformance',
      'GymPowerUpsCombat',
      'GymRechargeTuning',
      'GymSineWaver',
      'GymSwooper',
      'PlayScene',
    ]);

    // The gym parity matrix records the registry seam for every affected gym.
    const section = gymParitySection();
    for (const scene of users.filter((name) => name !== 'PlayScene')) {
      expect(section, `GYM_PARITY.md must record the registry seam for ${scene}`).toContain(
        scene,
      );
    }
    expect(section).toContain('PlayScene');
    expect(section).toContain('ENEMY_MOVEMENT_REGISTRY');
  });

  it('README describes the movement-component architecture', () => {
    const readme = fs.readFileSync(README_MD, 'utf8');
    expect(readme).toContain('src/scenes/core/movementComponent.ts');
    expect(readme).toContain('ENEMY_MOVEMENT_REGISTRY');
  });
});

describe('Factory entities share the one registry (AH-0MXCF2UUN005QUAQ AC2)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  it('the shared factory throws every archetype into the one seam — three register with ENEMY_MOVEMENT_REGISTRY, every formation archetype rides the shared movement path', async () => {
    class SurveyScene extends Phaser.Scene {
      constructor() {
        super('MovementSurveyScene');
      }
    }
    booted = await bootScene([SurveyScene]);
    const scene = booted.scene;

    const before = ENEMY_MOVEMENT_REGISTRY.size;
    const registryWired = [
      ['phaser', PHASER_ORBIT_ID],
      ['swarm', SWARM_CLUSTER_DRIFT_ID],
      ['diver', DIVER_STATE_MACHINE_ID],
    ] as const;

    const entities = [
      ...registryWired.map(([key]) =>
        createEnemyFromConfig(scene, loadEnemyConfig(key), 100, 100, { row: 0, col: 0 }),
      ),
      createEnemyFromConfig(scene, loadEnemyConfig('tank'), 100, 100, { row: 0, col: 0 }),
      createEnemyFromConfig(scene, loadEnemyConfig('scout'), 100, 100, { row: 0, col: 0 }),
    ];
    const phaser = entities[0];
    const tank = entities[entities.length - 2];
    const scout = entities[entities.length - 1];

    // One registration per component-wired entity, in the shared singleton
    // the game and every gym use — the factory does not create a registry of
    // its own. Scout (AH-0MXCE2E58004JS1U) and Tank (AH-0MXCE2EP9003COUD)
    // register nothing: their motion is the shared movement path, attached as
    // the seeded `movementPathRun`; the Phaser keeps its `phaser-orbit`
    // registration and layers the shared periodic `loop` path on top
    // (AH-0MXCE2F92004P1H0).
    expect(ENEMY_MOVEMENT_REGISTRY.size).toBe(before + registryWired.length);
    for (const [index, [key, id]] of registryWired.entries()) {
      expect(entities[index].movementId).toBe(id);
      expect(movementComponentIdForArchetype(key)).toBe(id);
    }
    expect(phaser.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'loop',
    ]);
    expect(tank.movementId).toBe(null);
    expect(tank.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'strafe',
    ]);
    expect(scout.movementId).toBe(null);
    expect(scout.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'weave',
      'swoop',
    ]);
    const swarm = entities[1];
    expect(swarm.movementId).toBe(SWARM_CLUSTER_DRIFT_ID);
    expect(swarm.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'bounce',
      'slot-swap',
    ]);

    // Hooks used by the runtime case above are the factory's own entries.
    for (const entity of entities) entity.destroy();
    expect(ENEMY_MOVEMENT_REGISTRY.size).toBe(before);
  });
});
