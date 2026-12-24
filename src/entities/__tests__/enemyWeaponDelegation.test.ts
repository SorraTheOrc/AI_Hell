/**
 * Enemy-weapon delegation guard (AH-0MXCCKGLV000DE22, parent
 * AH-0MXBYUK0W004CJVD AC1/AC4).
 *
 * The entity classes must delegate firing and projectile construction to the
 * shared pluggable weapon layer (`src/entities/enemyWeapons.ts`). This source
 * guard fails if a per-archetype firing body is re-introduced: every
 * `tryFire*` method on the guarded entity classes must be a thin delegation
 * (no gate/roll/loop/geometry/bullet-construction logic), and no guarded
 * entity file may call `createBullet(` directly or import `bulletUtils`.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

/** Guarded entity files and the firing methods they must delegate. */
const GUARDED_ENTITIES: ReadonlyArray<{
  readonly file: string;
  readonly methods: readonly string[];
}> = [
  { file: 'src/entities/Scout.ts', methods: ['tryFireAimedBullet'] },
  { file: 'src/entities/Diver.ts', methods: ['tryFireSpreadBurst'] },
  { file: 'src/entities/Tank.ts', methods: ['tryFireRadialBurst'] },
  { file: 'src/entities/Phaser.ts', methods: ['tryFireRadialBullets', 'tryFireLaser'] },
  { file: 'src/entities/Swarm.ts', methods: ['tryFireBurstBullet'] },
  { file: 'src/entities/Raider.ts', methods: ['tryFireAimedBullet', 'tryFireSeeker'] },
  {
    file: 'src/entities/Boss.ts',
    methods: [
      'tryFireDemonstratedBullets',
      'tryFireSpreadBullets',
      'tryFireSpiralBullets',
      'tryFirePulseBullets',
      'tryFireDesperationBullets',
    ],
  },
  { file: 'src/entities/OrbitalStrike.ts', methods: [] },
];

/** Whether `body` delegates to the shared weapon layer. */
function isDelegation(body: string): boolean {
  return (
    body.includes('fireEnemyWeapon(') ||
    body.includes('constructBossWeaponVolley(') ||
    body.includes('_fireBossWeapon(') ||
    body.includes('super.tryFire') ||
    body.includes('createEnemyBulletView(')
  );
}

/** Firing-body markers that must never appear inside a delegating method. */
const REINTRODUCED_BODY_MARKERS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: 'fire cadence state', re: /_lastFireTime|_tellStartTime|_isTelling/ },
  { label: 'probability roll', re: /_shotProbability|_rng\s*\(/ },
  { label: 'bullet geometry', re: /\bMath\.(?:sin|cos|atan2)\s*\(/ },
  { label: 'volley loop', re: /\bfor\s*\(/ },
  { label: 'direct bullet construction', re: /\bcreateBullet\s*\(/ },
  { label: 'entity bullet fields', re: /_(?:bulletSpeed|bulletColor|bulletSize|bulletLifetime|burstCount)\b/ },
  { label: 'volley push', re: /\.push\s*\(/ },
];

/** Returns the body between `method(`'s opening `{` and its matching `}`. */
function extractMethodBody(source: string, method: string): string | null {
  const re = new RegExp(
    `^[ \\t]*(?:(?:private|protected|public)\\s+)?(?:override\\s+)?${method}\\s*\\(`,
    'm',
  );
  const match = re.exec(source);
  if (!match) return null;
  const openBrace = source.indexOf('{', match.index);
  if (openBrace === -1) return null;

  let depth = 0;
  let inLineComment = false;
  let inBlockComment = false;
  let quote: string | null = null;
  for (let i = openBrace; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (quote !== null) {
      if (ch === '\\') {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(openBrace + 1, i);
    }
  }
  return null;
}

function readEntityFile(file: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
}

describe('enemy-weapon delegation guard — entity classes delegate firing (AC4)', () => {
  it('every guarded tryFire* method is a thin delegation with no firing body', () => {
    for (const { file, methods } of GUARDED_ENTITIES) {
      const source = readEntityFile(file);
      for (const method of methods) {
        const body = extractMethodBody(source, method);
        expect(body, `${file} defines ${method}`).not.toBeNull();
        expect(
          isDelegation(body!),
          `${file}.${method} must delegate to the shared weapon layer`,
        ).toBe(true);
        for (const { label, re } of REINTRODUCED_BODY_MARKERS) {
          expect(
            re.test(body!),
            `${file}.${method} must not carry a per-archetype firing body (${label})`,
          ).toBe(false);
        }
      }
    }
  });

  it('no guarded entity file constructs enemy bullets directly', () => {
    for (const { file } of GUARDED_ENTITIES) {
      const source = readEntityFile(file);
      expect(source, `${file} must not call createBullet()`).not.toMatch(
        /\bcreateBullet\s*\(/,
      );
      expect(source, `${file} must not import bulletUtils`).not.toMatch(
        /from\s+['"]\.\/bulletUtils['"]/,
      );
      // The file must consume the shared layer (directly, or via super for
      // the Raider's thin attack-mode gate around the inherited Scout shot).
      expect(
        source.includes("'./enemyWeapons'") ||
          source.includes('super.tryFire'),
        `${file} must consume the shared weapon layer`,
      ).toBe(true);
    }
  });

  it('OrbitalStrike delegates its projectile construction to the shared layer', () => {
    const source = readEntityFile('src/entities/OrbitalStrike.ts');
    expect(source).toContain('createEnemyBulletView(');
  });

  it('detects a re-introduced firing body (guard self-test)', () => {
    const synthetic = `
      class Fake {
        tryFireAimedBullet(now: number) {
          if (now - this._lastFireTime < this._fireInterval) return null;
          if (!(this._rng() < this._shotProbability)) return null;
          const bullets = [];
          for (let i = 0; i < this._burstCount; i++) {
            const vx = Math.cos(i) * this._bulletSpeed;
            bullets.push(createBullet({ scene: this.scene }));
          }
          return bullets;
        }
      }
    `;
    const body = extractMethodBody(synthetic, 'tryFireAimedBullet');
    expect(body).not.toBeNull();
    expect(isDelegation(body!)).toBe(false);
    expect(
      REINTRODUCED_BODY_MARKERS.some(({ re }) => re.test(body!)),
      'the guard flags a reintroduced firing body',
    ).toBe(true);
  });
});
