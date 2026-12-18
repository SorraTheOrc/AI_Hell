/**
 * Docs guard for multi-scene capture (AH-0MVFC748B00472MB, parent
 * AH-0MUX2NLFZ00128WC AC5/AC6).
 *
 * `npm run capture:scenes` is only discoverable through the developer docs, so
 * the config schema, entry point, fade behaviour, output naming and `--json`
 * contract have to stay documented and in step with the code. This guard fails
 * if that documentation is removed or weakened, or if the documented scene
 * registry / fade duration drifts from `scripts/capture-scenes.mjs`.
 *
 * Like the sibling `actionIntensityDocs.test.ts`, this is a deliberate docs
 * grep: it asserts the canonical documentation text,
 * and the numbers/keys are imported from the module rather than hard-coded so
 * a code change fails the doc instead of silently diverging.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  HANGAR_WAR_SCENE_KEYS,
  HANGAR_WAR_SCENE_SETUP_FIELDS,
  PARAMETERISED_GYM_SCENE_KEYS,
  SCENE_CONFIG_ERROR_CODES,
  GENERATED_LEVEL_ONLY_FIELDS,
  SCENE_FADE_MS,
  SCENE_SETUP_COMMON_FIELDS,
  SCENE_SETUP_TARGET_EXTRA_FIELDS,
  WATCHABLE_GYM_SCENE_KEYS,
  parseSceneConfig,
} from '../scripts/capture-scenes.mjs';

const DOC_PATH = path.resolve(process.cwd(), 'docs/dev/gameplay-capture.md');
const README_PATH = path.resolve(process.cwd(), 'README.md');
const PACKAGE_PATH = path.resolve(process.cwd(), 'package.json');

const captureDoc = fs.existsSync(DOC_PATH)
  ? fs.readFileSync(DOC_PATH, 'utf8')
  : '';
const readme = fs.existsSync(README_PATH)
  ? fs.readFileSync(README_PATH, 'utf8')
  : '';
const pkg = JSON.parse(fs.readFileSync(PACKAGE_PATH, 'utf8')) as {
  scripts: Record<string, string>;
};

describe('Multi-scene capture is documented (AH-0MVFC748B00472MB)', () => {
  it('documents the entry point and config schema (AC5)', () => {
    expect(captureDoc).toMatch(/## Multi-scene capture \(`capture:scenes`\)/);
    expect(captureDoc).toContain('npm run capture:scenes -- --config');
    // The npm entry point the docs promise actually exists.
    expect(pkg.scripts['capture:scenes']).toBeDefined();
    expect(pkg.scripts['capture:scenes']).toContain(
      'scripts/capture-gameplay.mjs',
    );
    // Every config field is documented with a worked JSON example.
    for (const field of ['target', 'playMs', 'captureMs', 'label']) {
      expect(captureDoc).toContain(`\`${field}\``);
    }
    expect(captureDoc).toMatch(/```json[\s\S]*"scenes"[\s\S]*```/);
  });

  it('keeps the documented scene registry in step with the code (AC5)', () => {
    for (const key of WATCHABLE_GYM_SCENE_KEYS) {
      expect(captureDoc).toContain(key);
    }
    // The parameterised scenes are documented as rejected, not capturable.
    for (const key of PARAMETERISED_GYM_SCENE_KEYS) {
      expect(captureDoc).toContain(key);
    }
    expect(captureDoc).toContain('unsupported-target');
  });

  it('documents the fade and timing contract (AC5)', () => {
    expect(captureDoc).toContain(`${SCENE_FADE_MS} ms`);
    expect(captureDoc).toMatch(/0\.25 s/);
    expect(captureDoc).toMatch(/fade to black/i);
    expect(captureDoc).toMatch(/fade from black/i);
  });

  it('documents the single-output and --json contract (AC5)', () => {
    expect(captureDoc).toContain('capture-output/scenes-<ISO-timestamp>.webm');
    expect(captureDoc).toContain('960×540');
    for (const field of [
      'outputPath',
      'sceneCount',
      'fadeMs',
      'totalMs',
      'startMs',
      'endMs',
      'fadeVerified',
    ]) {
      // The keys appear both in prose (backticked) and in the `--json`
      // example (double-quoted), so either spelling satisfies the guard.
      expect(captureDoc).toMatch(new RegExp(`["\`]${field}[\"\`]`));
    }
  });

  it('is cross-linked from the README (AC6)', () => {    expect(readme).toContain('capture:scenes');
    expect(readme).toContain('--config');
    expect(readme).toContain(
      'docs/dev/gameplay-capture.md#multi-scene-capture-capturescenes',
    );
    expect(readme).toContain('0.25 s');
  });

  it('documents the one-scene-at-a-time guarantee (AH-0MVNWJ5FH006QD8V)', () => {
    // The scene-stacking fix must stay documented so a future capture-scene
    // author knows that stopping every other scene is intentional.
    expect(captureDoc).toMatch(/exactly one scene is running/i);
    expect(captureDoc).toMatch(/registration order/);
    expect(captureDoc).toMatch(/Scenes are stopped, not slept/);
  });

  it('documents every setup field the parser accepts (two-way parity)', () => {
    const fields = new Set<string>([
      ...SCENE_SETUP_COMMON_FIELDS,
      ...Object.values(SCENE_SETUP_TARGET_EXTRA_FIELDS).flat(),
    ]);
    for (const field of fields) {
      expect(captureDoc).toContain(`\`${field}\``);
    }
    // The nested player fields are documented too.
    expect(captureDoc).toContain('`player.weapons`');
    expect(captureDoc).toContain('`player.timedWeapons`');
  });

  it('documents every setup error code the parser can raise', () => {
    for (const code of [
      'unknown-setup-field',
      'invalid-setup-type',
      'unknown-enemy-key',
      'unknown-formation-kind',
      'unknown-weapon-id',
      'unknown-power-up-id',
      'invalid-level-index',
      'invalid-wave-index',
      'missing-setup-parameter',
      'setup-not-supported',
      'invalid-seed',
    ]) {
      expect(Object.values(SCENE_CONFIG_ERROR_CODES)).toContain(code);
      expect(captureDoc).toContain(`\`${code}\``);
    }
  });

  it('ships a documented setup example that the parser accepts', () => {
    // Extract the setup-bearing JSON block from the docs and validate it, so
    // the worked example cannot drift away from the schema.
    const blocks = [...captureDoc.matchAll(/```json\n([\s\S]*?)```/g)].map(
      (match) => match[1],
    );
    const setupBlock = blocks.find(
      (block) => block.includes('"setup"') && block.includes('"GymLevel"'),
    );
    expect(setupBlock).toBeDefined();
    const parsed = parseSceneConfig(JSON.parse(setupBlock as string));
    expect(parsed.length).toBeGreaterThan(0);
    const level = parsed.find((scene) => scene.target === 'GymLevel');
    expect(level?.setup?.level?.level).toBe(4);
    expect(level?.setup?.seed).toBe(42);
  });

  // AH-0MVTNTHTI0041QIF split the shipped configs: `examples/scenes.json` is
  // the gym-family showcase and `examples/teaserVideoScript.json` is the
  // seven-beat teaser, which records the SHIPPED GAME (bot-driven, no gym
  // chrome) and therefore targets `PlayScene` only.
  it('documents the Hangar War screens and their launch fields (AH-0MVWMUQUC003WXF5)', () => {
    // The new outer-loop screens must stay discoverable: the CLI `--hangar`
    // path, the multi-scene target registry and the per-screen setup fields.
    expect(captureDoc).toMatch(/## Hangar War screens \(`--hangar`/);
    expect(captureDoc).toContain('--hangar');
    for (const key of HANGAR_WAR_SCENE_KEYS) {
      expect(captureDoc).toContain(key);
    }
    for (const field of HANGAR_WAR_SCENE_SETUP_FIELDS) {
      expect(captureDoc).toContain(`\`${field}\``);
    }
    // The proof-before-recording contract is documented, not just the flags.
    expect(captureDoc).toContain('activeSceneKeys()');
    expect(captureDoc).toMatch(/lost Tab\/Enter/i);
    // The README advertises the new path as well.
    expect(readme).toContain('--hangar');
  });

  it('ships a static Hangar War entry for every screen in examples/scenes.json', () => {
    const examplePath = path.resolve(process.cwd(), 'examples/scenes.json');
    const parsed = parseSceneConfig(fs.readFileSync(examplePath, 'utf8'));
    const byTarget = new Map(parsed.map((scene) => [scene.target, scene]));
    for (const key of HANGAR_WAR_SCENE_KEYS) {
      const entry = byTarget.get(key);
      expect(entry, `${key} has no example entry`).toBeDefined();
      expect(entry?.setup).toEqual({ demo: false });
    }
  });

  it('ships the gym-family showcase with a setup on every entry', () => {
    const examplePath = path.resolve(process.cwd(), 'examples/scenes.json');
    const parsed = parseSceneConfig(fs.readFileSync(examplePath, 'utf8'));
    expect(parsed.length).toBeGreaterThanOrEqual(8);
    expect(parsed.every((scene) => scene.setup !== undefined)).toBe(true);
    // No teaser entries are duplicated into the gym-family file.
    expect(parsed.some((scene) => scene.target === 'PlayScene')).toBe(false);
    // Every gym scene is represented, the parameterised `GymLevel` and the
    // boss gyms included (AH-0MVP5IGX5005XTVV AC6 / AC8).
    const covered = new Set(parsed.map((scene) => scene.target));
    for (const key of [
      'GymBoss',
      'GymBotTuning',
      'GymCentipede',
      'GymCurveSequencer',
      'GymFodderEnemies',
      'GymHangar',
      'GymHexWar',
      'GymLevel',
      'GymLooper',
      'GymMinerals',
      'GymMiniBoss',
      'GymPlayer',
      'GymPowerUpLeveling',
      'GymPowerUpsCombat',
      'GymPowerUpsUtility',
      'GymRhythm',
      'GymSineWaver',
      'GymSwooper',
      'GymWeaponLeveling',
      'GymWeaponTuning',
      'GymWeapons',
    ]) {
      expect(covered, `${key} has no example entry`).toContain(key);
    }
  });

  it('ships the seven-beat teaser as game-scene beats with launch data', () => {
    const teaserPath = path.resolve(
      process.cwd(),
      'examples/teaserVideoScript.json',
    );
    const parsed = parseSceneConfig(fs.readFileSync(teaserPath, 'utf8'));
    expect(parsed).toHaveLength(7);
    expect(parsed.every((scene) => scene.target === 'PlayScene')).toBe(true);
    // Every beat names its campaign level and start position; the finale starts
    // at the boss encounter so its death can land on camera.
    for (const scene of parsed) {
      expect(typeof scene.level).toBe('number');
      expect(scene.startWave ?? 1).toBeGreaterThanOrEqual(1);
    }
    expect(parsed[parsed.length - 1].startBoss).toBe(true);
  });

  it('documents the two Hangar War gym scenes (AH-0MVUXCC5J0028OGQ)', () => {
    // The Hangar War adds two watchable scenes; the developer doc must say what
    // each one shows and that both are read-only views of shipped code.
    const heading = /^####\s+Hangar-war gym scenes[^\n]*$/im.exec(captureDoc);
    expect(heading).not.toBeNull();
    const start = heading?.index ?? 0;
    const rest = captureDoc.slice(start + (heading?.[0].length ?? 0));
    const nextHeading = /\n###\s/.exec(rest);
    const section = nextHeading ? rest.slice(0, nextHeading.index) : rest;
    for (const term of [
      'GymHangar',
      'GymHexWar',
      'buildHangarScreenModel',
      'buildHexMapModel',
      'runFrontierTick',
      'buildDefenceReport',
      'read-only',
    ]) {
      expect(section).toContain(term);
    }
  });

  it('documents the generated-level PlayScene target and its fields', () => {
    expect(captureDoc).toContain('PlayScene');
    for (const field of GENERATED_LEVEL_ONLY_FIELDS) {
      expect(captureDoc).toContain(`\`${field}\``);
    }
    for (const field of ['wavesCaptured', 'endedEarly']) {
      expect(captureDoc).toContain(`\`${field}\``);
    }
    for (const code of [
      'invalid-scene-level',
      'invalid-scene-field',
      'unsupported-scene-field',
    ]) {
      expect(captureDoc).toContain(`\`${code}\``);
    }
  });

  it('ships a documented generated-level example the parser accepts', () => {
    const blocks = [...captureDoc.matchAll(/```json\n([\s\S]*?)```/g)].map(
      (match) => match[1],
    );
    const levelBlock = blocks.find((block) => block.includes('"PlayScene"'));
    expect(levelBlock).toBeDefined();
    const parsed = parseSceneConfig(JSON.parse(levelBlock as string));
    const level = parsed.find((scene) => scene.target === 'PlayScene');
    expect(level?.seed).toBe(42);
    expect(level?.level).toBe(4);
    expect(level?.minWaves).toBe(3);
  });

  // TEST-FIRST (AH-0MVRMFMJP0070KTS): the arc is authored from gym targets
  // (the beats need `setup`), so the shipped example no longer carries a
  // generated-level entry. F4 landed it, so the marker is back to `it`.
  it('ships no generated-level example entry (the arc is gym scenes)', () => {
    const examplePath = path.resolve(process.cwd(), 'examples/scenes.json');
    const parsed = parseSceneConfig(fs.readFileSync(examplePath, 'utf8'));
    // The generated-level target stays supported and documented (pinned by
    // the `PlayScene` doc-example test above); the shipped *example config*
    // is the gym-scene arc, because the beats need a `setup`.
    expect(parsed.some((scene) => scene.target === 'PlayScene')).toBe(false);
  });

  it('documents the arc setup fields and their error codes (AH-0MVRMFMJP0070KTS)', () => {
    // The new fields, including the nested player field the generic field
    // parity loop above cannot see.
    for (const field of [
      '`player.weaponLevels`',
      '`player.heading`',
      '`bossHitsRemaining`',
      '`mineralReward`',
    ]) {
      expect(captureDoc).toContain(field);
    }
    for (const code of [
      'invalid-weapon-level',
      'invalid-player-heading',
      'invalid-boss-hits',
      'invalid-scenario-count',
      'unknown-mineral-reward',
    ]) {
      expect(captureDoc).toContain(`\`${code}\``);
    }
  });

  // TEST-FIRST (AH-0MVRMFMJP0070KTS): F4 (AH-0MVRMFRSO004H9JM) authored the
  // arc and F5 (AH-0MVRMFTNQ0029YWD) documented it; the marker is back to
  // `it` and the shipped-example description is also parsed here. The arc
  // lives in `examples/teaserVideoScript.json` since AH-0MVTNTHTI0041QIF;
  // `examples/scenes.json` is the gym showcase (AH-0MVP5IGX5005XTVV AC8).
  it('describes the teaser arc and the gym showcase (AH-0MVRMFMJP0070KTS)', () => {
    expect(captureDoc).toMatch(/excitement[- ]curve/i);
    expect(captureDoc).toContain('examples/teaserVideoScript.json');
    expect(captureDoc).toContain('examples/scenes.json');
    // The doc names the pay-offs the arc is built around.
    expect(captureDoc).toMatch(/mini-boss/i);
    expect(captureDoc).toMatch(/hold-full/i);
    // The arc's worked snippet is schema-valid and carries the new fields.
    const blocks = [...captureDoc.matchAll(/```json\n([\s\S]*?)```/g)].map(
      (match) => match[1],
    );
    const arcBlock = blocks.find((block) =>
      block.includes('"label": "Opening spectacle'),
    );
    expect(arcBlock).toBeDefined();
    const parsed = parseSceneConfig(JSON.parse(arcBlock as string));
    expect(parsed.map((scene) => scene.target)).toEqual([
      'GymLevel',
      'GymMiniBoss',
    ]);
    expect(parsed[0].setup?.player?.weaponLevels).toEqual({
      spread: 5,
      dual: 4,
      rapid: 5,
    });
    expect(parsed[1].setup?.bossHitsRemaining).toBe(1);
  });
});
