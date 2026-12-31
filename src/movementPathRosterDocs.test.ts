/**
 * Docs guard for the movement-variety roster refresh
 * (F9, epic AH-0MXBYRJ1G005YWRW).
 *
 * The epic upgrades the four formation archetypes (Scout, Tank, Phaser,
 * Swarm) onto the shared movement-path vocabulary and adds three net-new
 * path owners (Swooper, Sine Waver, Looper). This docs grep fails if the Game
 * Design Document, the enemy guide, the gym-parity matrix or the README drifts
 * from the implemented paths and roster.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { MOVEMENT_PATH_IDS } from './scenes/core/movementPaths';

const read = (file: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');

const GDD = read('docs/Game Design Document.md');
const GUIDE = read('docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md');
const PARITY = read('docs/GYM_PARITY.md');
const README = read('README.md');
const CSV = read('src/data/enemy-configs.csv');
const MOVEMENT_PATHS_SOURCE = read('src/scenes/core/movementPaths.ts');

/**
 * The six legacy paths these docs pin (AH-0MXCE2L3P000XYTG).
 *
 * The five structural shapes added by AH-0MYAIN1MD008QCAT are documented by
 * the docs child AH-0MYAIN3QE006KBTJ, which extends this guard to cover them
 * once the roster documents list them.
 */
const LEGACY_PATH_IDS = [
  'weave',
  'swoop',
  'loop',
  'strafe',
  'bounce',
  'slot-swap',
] as const;

/** Slice `source` from `startMarker` to the first of `endMarkers`. */
function sliceBetween(
  source: string,
  startMarker: string,
  endMarkers: readonly string[],
): string {
  const start = source.indexOf(startMarker);
  expect(start, `missing marker: ${startMarker}`).toBeGreaterThanOrEqual(0);
  const rest = source.slice(start + startMarker.length);
  const end = Math.min(
    ...endMarkers.map((marker) => {
      const index = rest.indexOf(marker);
      return index === -1 ? rest.length : index;
    }),
  );
  return rest.slice(0, end);
}

interface Owner {
  readonly kind: 'upgraded' | 'net-new';
  readonly name: string;
  readonly key: string;
  readonly paths: readonly string[];
  readonly gyms: readonly string[];
  /** Marker that opens this archetype's GDD §4.1 entry. */
  readonly gddMarker: string;
  /** Marker that ends the GDD §4.1 entry. */
  readonly gddEnd: string;
}

const OWNERS: readonly Owner[] = [
  {
    kind: 'upgraded',
    name: 'Scout',
    key: 'scout',
    paths: ['weave', 'swoop'],
    gyms: ['GymLevel', 'GymFodderEnemies', 'GymPowerUpsCombat'],
    gddMarker: '#### E1 — Scout',
    gddEnd: '\n#### ',
  },
  {
    kind: 'upgraded',
    name: 'Tank',
    key: 'tank',
    paths: ['strafe'],
    gyms: ['GymLevel', 'GymFodderEnemies', 'GymPerformance'],
    gddMarker: '#### E3 — Tank',
    gddEnd: '\n#### ',
  },
  {
    kind: 'upgraded',
    name: 'Phaser',
    key: 'phaser',
    paths: ['loop'],
    gyms: ['GymLevel', 'GymFodderEnemies', 'GymPerformance'],
    gddMarker: '#### E4 — Phaser',
    gddEnd: '\n#### ',
  },
  {
    kind: 'upgraded',
    name: 'Swarm',
    key: 'swarm',
    paths: ['bounce', 'slot-swap'],
    gyms: ['GymLevel', 'GymFodderEnemies', 'GymPerformance'],
    gddMarker: '#### E5 — Swarm',
    gddEnd: '\n#### ',
  },
  {
    kind: 'net-new',
    name: 'Swooper',
    key: 'swooper',
    paths: ['swoop'],
    gyms: ['GymSwooper', 'GymFodderEnemies'],
    gddMarker: '- **Swooper**',
    gddEnd: '\n- **',
  },
  {
    kind: 'net-new',
    name: 'Sine Waver',
    key: 'sine-waver',
    paths: ['weave'],
    gyms: ['GymSineWaver', 'GymFodderEnemies'],
    gddMarker: '- **Sine Waver**',
    gddEnd: '\n- **',
  },
  {
    kind: 'net-new',
    name: 'Looper',
    key: 'looper',
    paths: ['loop'],
    gyms: ['GymLooper', 'GymFodderEnemies'],
    gddMarker: '- **Looper**',
    gddEnd: '\n#### ',
  },
];

interface CsvRow {
  readonly key: string;
  readonly movementClass: string;
  readonly attackClass: string;
}

/** The committed CSV rows (comments and blank lines skipped). */
function csvRows(): CsvRow[] {
  const lines = CSV.split('\n');
  const headerIndex = lines.findIndex((line) => line.startsWith('key,'));
  expect(headerIndex, 'CSV header row').toBeGreaterThanOrEqual(0);
  const header = lines[headerIndex].split(',');
  const key = header.indexOf('key');
  const movementClass = header.indexOf('movementClass');
  const attackClass = header.indexOf('attackClass');
  expect(key).toBeGreaterThanOrEqual(0);
  expect(movementClass).toBeGreaterThanOrEqual(0);
  expect(attackClass).toBeGreaterThanOrEqual(0);
  return lines
    .slice(headerIndex + 1)
    .filter((line) => line.trim() !== '' && !line.startsWith('#'))
    .map((line) => {
      const cells = line.split(',');
      return {
        key: (cells[key] ?? '').trim(),
        movementClass: (cells[movementClass] ?? '').trim(),
        attackClass: (cells[attackClass] ?? '').trim(),
      };
    });
}

function gddEnemySection(): string {
  return sliceBetween(GDD, '### 4.1 Enemy Types', ['\n### 4.2 ']);
}

function guideCatalogSection(): string {
  return sliceBetween(GUIDE, '## 1. Enemy catalog', ['\n### 1.0 ']);
}

function guideMovementPathSection(): string {
  return sliceBetween(GUIDE, '### 2.9 Shared movement-path vocabulary', [
    '\n### 2.10 ',
  ]);
}

function guideClassificationSection(): string {
  return sliceBetween(GUIDE, '### 1.4 Behavioural classification', [
    '\n### 1.5 ',
  ]);
}

function parityMovementPathSection(): string {
  return sliceBetween(PARITY, '## Shared movement-path seam', ['\n## ']);
}

describe('Movement-variety roster documentation (AH-0MXCE2L3P000XYTG)', () => {
  it('pins the six legacy paths in the source and every roster document', () => {
    for (const pathId of LEGACY_PATH_IDS) {
      expect([...MOVEMENT_PATH_IDS], `source missing ${pathId}`).toContain(
        pathId,
      );
    }

    const documents = {
      'GDD §4.1': gddEnemySection(),
      'enemy catalogue §1': guideCatalogSection(),
      'enemy guide §2.9': guideMovementPathSection(),
      'GYM_PARITY movement-path seam': parityMovementPathSection(),
      README,
    };
    for (const [label, document] of Object.entries(documents)) {
      for (const pathId of LEGACY_PATH_IDS) {
        expect(document, `${label} missing movement path ${pathId}`).toContain(
          pathId,
        );
      }
    }
  });

  it('records each upgraded and net-new archetype path in the movementPaths code comments', () => {
    const ownership = sliceBetween(
      MOVEMENT_PATHS_SOURCE,
      ' * ## Archetype ownership',
      [' * ## Layering, not replacement'],
    );
    for (const owner of OWNERS) {
      const row = ownership
        .split('\n')
        .find((line) => line.includes(`**${owner.name}**`));
      expect(
        row,
        `movementPaths code comment missing ownership row for ${owner.name}`,
      ).toBeDefined();
      if (!row) continue;
      for (const pathId of owner.paths) {
        expect(
          row,
          `movementPaths code comment ${owner.name} row missing path ${pathId}`,
        ).toContain(`\`${pathId}\``);
      }
    }
  });

  it('describes each upgraded and net-new archetype path in GDD §4.1', () => {
    const section = gddEnemySection();
    for (const owner of OWNERS) {
      const entry = sliceBetween(section, owner.gddMarker, [owner.gddEnd]);
      for (const pathId of owner.paths) {
        expect(
          entry,
          `GDD §4.1 ${owner.name} entry missing path ${pathId}`,
        ).toContain(pathId);
      }
    }
  });

  it('lists the upgraded and net-new archetypes and the six legacy paths in the enemy catalogue', () => {
    const catalog = guideCatalogSection();
    for (const owner of OWNERS) {
      expect(catalog, `catalogue missing ${owner.name}`).toContain(owner.name);
      if (owner.kind === 'net-new') {
        expect(catalog, `catalogue missing ${owner.key}`).toContain(owner.key);
      }
    }
    for (const pathId of LEGACY_PATH_IDS) {
      expect(catalog, `catalogue missing path ${pathId}`).toContain(pathId);
    }

    const movementSection = guideMovementPathSection();
    for (const owner of OWNERS) {
      const constant = `${owner.key.toUpperCase().replace('-', '')}_MOVEMENT_PATH`;
      expect(
        movementSection,
        `§2.9 missing ${owner.name} constant ${constant}`,
      ).toContain(constant);
    }
  });

  it('keeps the §1.4 behavioural classification table in step with the CSV', () => {
    const section = guideClassificationSection();
    const mapped = new Map<string, { movementClass: string; attackClass: string }>();
    for (const line of section.split('\n')) {
      const match = /^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|$/.exec(
        line,
      );
      if (match) {
        mapped.set(match[1], {
          movementClass: match[2],
          attackClass: match[3],
        });
      }
    }
    const rows = csvRows();
    expect(rows.length).toBeGreaterThan(0);
    expect(section).toContain(`all ${rows.length} CSV archetypes`);
    for (const row of rows) {
      expect(
        mapped.get(row.key),
        `§1.4 classification row missing ${row.key}`,
      ).toEqual({
        movementClass: row.movementClass,
        attackClass: row.attackClass,
      });
    }
  });

  it('keeps the shipped roster counts current in the GDD and the enemy guide', () => {
    const regular = csvRows().filter((row) => row.key !== 'boss').length;
    const miniBosses = 10;
    const total = regular + miniBosses;
    expect(GUIDE).toContain(`${total} enemy/mini-boss archetypes`);
    expect(GUIDE).toContain(`the ${regular} regular ones`);
    expect(GDD).toContain(`${regular} regular enemy archetypes`);
  });

  it('records each upgraded and net-new archetype gym scene in GYM_PARITY', () => {
    const section = parityMovementPathSection();
    for (const owner of OWNERS) {
      const row = section
        .split('\n')
        .find((line) => line.includes(`| ${owner.name} (`));
      expect(row, `GYM_PARITY missing per-archetype row for ${owner.name}`).toBeDefined();
      if (!row) continue;
      for (const pathId of owner.paths) {
        expect(
          row,
          `GYM_PARITY ${owner.name} row missing path ${pathId}`,
        ).toContain(pathId);
      }
      for (const gym of owner.gyms) {
        expect(
          row,
          `GYM_PARITY ${owner.name} row missing gym ${gym}`,
        ).toContain(gym);
      }
    }
  });

  it('keeps the GYM_PARITY scope count in step with the production gym scenes', () => {
    const gymCount = fs
      .readdirSync(path.resolve(process.cwd(), 'src/scenes/gym'))
      .filter(
        (file) => /^Gym[A-Za-z0-9]*\.ts$/.test(file) && !file.endsWith('.test.ts'),
      ).length;
    expect(PARITY).toContain(
      `every production scene under \`src/scenes/gym/\` (${gymCount})`,
    );
  });

  it('names all three net-new archetypes in the README roster', () => {
    const rosterLine = README.split('\n').find((line) =>
      line.includes('The current roster is'),
    );
    expect(rosterLine, 'README roster line').toBeDefined();
    if (!rosterLine) return;
    for (const owner of OWNERS) {
      expect(rosterLine, `README roster missing ${owner.name}`).toContain(
        owner.name,
      );
      if (owner.kind === 'net-new') {
        expect(rosterLine, `README roster missing ${owner.key}`).toContain(
          owner.key,
        );
      }
    }
  });
});
