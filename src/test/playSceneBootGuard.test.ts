/**
 * Static guard for the file-wide deterministic-boot policy of
 * `src/scenes/PlayScene.test.ts` (AH-0MVXWE9K6006L313, follow-up to the
 * rollout AH-0MVXWEEJM00813GK and the shared helper AH-0MVXWEE3L004SPTC;
 * flake parent AH-0MVX2DKC8001RRM4).
 *
 * ## What this guards
 *
 * Every `boot*` helper in `src/scenes/PlayScene.test.ts` that boots a
 * `PlayScene` must obtain its scene through the shared deterministic helper
 * (`bootDeterministic`, or a helper that delegates to it such as
 * `bootSceneWithLevels`). The shared helper is the single place that pins
 * `DETERMINISTIC_RUN_SEED` before the scene restart **and** stops the live rAF
 * loop the harness resumed at the end of `bootScene()`. A helper that boots
 * raw instead re-introduces the load-dependent flake: a fresh `randomSeed()`
 * per run and a real frame able to advance the scene between two `await`s.
 *
 * AH-0MVXWEEJM00813GK rolled the policy out by hand across all 39 helpers and
 * deliberately shipped no automatic guard (it would have widened an already
 * large diff). This file is that guard: a new suite that adds a raw `boot*`
 * helper fails here, by name, before the flake reappears in a red CI run.
 *
 * ## How
 *
 * Static source scan only — the same pattern as
 * `src/test/deterministicBootGuard.test.ts` and
 * `src/test/duplicateBodyGuard.ts`: read the scanned file, strip comments and
 * string literals so the checks see **code** only, locate every `boot*`
 * declaration with brace tracking, and assert each scene-booting body routes
 * through the shared helper. No scene is booted and no Phaser import is
 * involved, so the guard is deterministic and runs in the fast `unit` project
 * (`vitest.projects.ts` classifies it there: it imports only `node:fs`,
 * `node:path` and `vitest`).
 *
 * The brace tracker skips parameter lists **and** return-type annotations, so
 * the file's `): Promise<{ booted: BootedGame; scene: PlayScene }> {`
 * signatures cannot be mistaken for the body — the annotation's own braces are
 * consumed as type text and the body opens at the `{` that follows the
 * annotation.
 *
 * @module test/playSceneBootGuard
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { describe, expect, it } from 'vitest';

/** Repo-relative path of the scanned suite. */
const TARGET = 'src/scenes/PlayScene.test.ts';
const TARGET_PATH = path.resolve(process.cwd(), TARGET);
/** This guard's own source, asserted static (no scene boot) below. */
const SELF_PATH = path.resolve(process.cwd(), 'src/test/playSceneBootGuard.test.ts');

/**
 * The shared deterministic boot helper. It is exempt from the rule by name:
 * it *is* the required route, so its own body cannot call it.
 */
const SHARED_HELPER = 'bootDeterministic';

/**
 * `function bootX(` declarations. The parameter-list `(` is the last `(` in the
 * match, which is where body extraction starts.
 */
const FUNCTION_DECLARATION = /\bfunction\s+(boot[A-Za-z0-9_]*)\s*\(/g;

/**
 * `const bootX = async (` / `let bootX: BootFn = async (` arrow-form helpers.
 * Without this form a new suite could dodge the guard by declaring its helper
 * as a const arrow function instead of a function declaration.
 */
const ARROW_DECLARATION =
  /\b(boot[A-Za-z0-9_]*)\s*(?::[^=()\n]+)?\s*=\s*(?:async\s*)?\(/g;

/** A helper body that boots a `PlayScene` (directly or through the harness). */
const BOOTS_A_PLAY_SCENE = /\bPlayScene\b|\bbootScene\s*\(/;

/** A body routed through the shared deterministic boot policy. */
const ROUTES_THROUGH_SHARED = /\b(?:bootDeterministic|bootSceneWithLevels)\s*\(/;

/** Characters that cannot precede a function body's opening brace. */
const NOT_BEFORE_A_BODY = new Set(['<', '(', ':', '=', ',']);

interface BootHelper {
  name: string;
  /** 1-based line of the declaration in the scanned source. */
  line: number;
  body: string;
}

interface BootHelperScan {
  helpers: BootHelper[];
  /** Names whose body the brace tracker could not delimit. */
  unparsed: string[];
}

/**
 * Blanks comments and string literals, preserving every newline and character
 * position so reported line numbers match the real file. Code is what the
 * checks below assert on: the file's prose documents the raw-boot helpers it
 * replaced by name, and a helper name inside a message must not read as a
 * declaration.
 */
function stripNonCode(source: string): string {
  const blank = (match: string): string => match.replace(/[^\n]/g, ' ');
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/^[ \t]*\/\/.*$/gm, blank)
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/`(?:[^`\\]|\\.)*`/g, '``');
}

/**
 * Returns the text of the block whose opening `{` sits at `open`, or `null`
 * when the braces never balance.
 */
function blockFrom(code: string, open: number): string | null {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    const char = code[i];
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return code.slice(open, i + 1);
    }
  }
  return null;
}

/**
 * Extracts a declaration's body from `start` (the `(` that opens its parameter
 * list).
 *
 * The body is the first `{` at nesting depth zero whose preceding
 * non-whitespace character cannot end a type expression. That single rule
 * covers both signature shapes in the scanned file — `): {` and
 * `): Promise<{ … }> {` — because the braces inside a generic type argument are
 * nested (depth > 0) and the ones of an inline object type are preceded by
 * `<`/`:`. Default-parameter braces are inside the parameter list, so they are
 * nested too.
 */
function extractBody(code: string, start: number): string | null {
  let depth = 0;
  let previous = '';
  for (let i = start; i < code.length; i += 1) {
    const char = code[i];
    if (char === '{' && depth === 0 && !NOT_BEFORE_A_BODY.has(previous)) {
      return blockFrom(code, i);
    }
    if (char === '(' || char === '[' || char === '{') depth += 1;
    else if (char === ')' || char === ']' || char === '}') depth -= 1;
    if (!/\s/.test(char)) previous = char;
  }
  return null;
}

function lineAt(code: string, index: number): number {
  return code.slice(0, index).split('\n').length;
}

/**
 * Locates every `boot*` helper declaration in `code` (comments and strings
 * already stripped) and delimits each one's body.
 */
function scanBootHelpers(code: string): BootHelperScan {
  const helpers: BootHelper[] = [];
  const unparsed: string[] = [];
  const seen = new Set<string>();

  const consider = (name: string, index: number, parenOffset: number): void => {
    const key = `${name}@${index}`;
    if (seen.has(key)) return;
    seen.add(key);
    const body = extractBody(code, index + parenOffset);
    if (body === null) {
      unparsed.push(name);
      return;
    }
    helpers.push({ name, line: lineAt(code, index), body });
  };

  for (const match of code.matchAll(FUNCTION_DECLARATION)) {
    const declaration = match[0];
    consider(
      match[1],
      match.index ?? 0,
      declaration.lastIndexOf('('),
    );
  }
  for (const match of code.matchAll(ARROW_DECLARATION)) {
    const declaration = match[0];
    consider(match[1], match.index ?? 0, declaration.lastIndexOf('('));
  }

  return { helpers, unparsed };
}

/**
 * The `boot*` helpers of `source` that boot a `PlayScene` without going
 * through the shared deterministic helper.
 */
function findUndeterministicBootHelpers(source: string): BootHelper[] {
  const { helpers } = scanBootHelpers(stripNonCode(source));
  return helpers.filter(
    (helper) =>
      helper.name !== SHARED_HELPER &&
      BOOTS_A_PLAY_SCENE.test(helper.body) &&
      !ROUTES_THROUGH_SHARED.test(helper.body),
  );
}

/**
 * The failure message: names every offending helper with its line and states
 * the required fix, so a red run says what to change and why.
 */
function describeOffenders(offenders: BootHelper[], file = TARGET): string {
  const listed = offenders
    .map(
      (offender) =>
        `  - ${offender.name} (${file}:${offender.line})`,
    )
    .join('\n');
  return (
    `${offenders.length} boot helper(s) boot a PlayScene without the shared ` +
    `deterministic helper:\n${listed}\n` +
    `Fix: route each helper through ${SHARED_HELPER}(…) — or delegate to a ` +
    `helper that does (bootSceneWithLevels(…)) — so the run seed is pinned ` +
    `before the scene restart and the resumed live rAF loop is stopped. ` +
    `Booting raw re-introduces the load-dependent flake fixed by ` +
    `AH-0MVX2DKC8001RRM4 (see ${SHARED_HELPER} in ${file}).`
  );
}

describe('PlayScene boot-helper guard (AH-0MVXWE9K6006L313)', () => {
  it('every boot helper in the scanned suite routes through the shared helper', () => {
    const offenders = findUndeterministicBootHelpers(
      fs.readFileSync(TARGET_PATH, 'utf8'),
    );
    expect(offenders, describeOffenders(offenders)).toEqual([]);
  });

  it('every boot helper declaration is parsed, so none escapes the guard', () => {
    // A helper the brace tracker cannot delimit is a helper the guard does not
    // check — the exact hole this guard exists to close — so an unparseable
    // declaration fails loudly instead of being skipped.
    const { helpers, unparsed } = scanBootHelpers(
      stripNonCode(fs.readFileSync(TARGET_PATH, 'utf8')),
    );
    expect(helpers.length).toBeGreaterThan(0);
    expect(unparsed).toEqual([]);
  });

  it('names a planted raw-boot helper and states the required fix', () => {
    // AC1: the failure a future suite would trigger, asserted without editing
    // the scanned file. The signature carries a generic object return type on
    // purpose: it is the shape that breaks a naive brace tracker.
    const planted = [
      "describe('a new suite', () => {",
      '  async function bootBadHarness(): Promise<{ booted: unknown; scene: PlayScene }> {',
      '    const game = await bootScene([PlayScene]);',
      '    return { booted: game, scene: game.scene as PlayScene };',
      '  }',
      '});',
    ].join('\n');

    const offenders = findUndeterministicBootHelpers(planted);
    expect(offenders.map((offender) => offender.name)).toEqual(['bootBadHarness']);
    expect(offenders[0].line).toBe(2);

    const message = describeOffenders(offenders, 'planted.test.ts');
    expect(message).toContain('bootBadHarness');
    expect(message).toContain('planted.test.ts:2');
    expect(message).toContain(`route each helper through ${SHARED_HELPER}`);
  });

  it('accepts a helper routed through the shared helper, and a non-scene helper', () => {
    // The guard must not red on compliant code: a helper delegating to the
    // shared route passes, and a `boot*` helper that boots no PlayScene at all
    // is out of scope (its name is not a promise of determinism).
    const compliant = [
      'async function bootGood(): Promise<{ scene: PlayScene }> {',
      '  return bootDeterministic(async () => ({ booted: null, scene: null }) as never);',
      '}',
      'function bootLegend(): string {',
      '  return "not a scene boot";',
      '}',
    ].join('\n');
    expect(findUndeterministicBootHelpers(compliant)).toEqual([]);
  });

  it('catches the const-arrow form of a raw-boot helper', () => {
    // A helper declared as a const arrow function is still a helper; without
    // the arrow form in the declaration patterns it would evade the guard.
    const planted = [
      'const bootArrowBad = async (): Promise<{ scene: PlayScene }> => {',
      '  const game = await bootScene([PlayScene]);',
      '  return { scene: game.scene as PlayScene };',
      '};',
    ].join('\n');
    expect(
      findUndeterministicBootHelpers(planted).map((offender) => offender.name),
    ).toEqual(['bootArrowBad']);
  });

  it('is itself static: no Phaser, harness or scene boot', () => {
    // AC3: the guard reads source text only. Booting a scene here would make
    // the guard load-dependent — the very property it enforces elsewhere — and
    // would move it into the slow `integration` project.
    const self = fs.readFileSync(SELF_PATH, 'utf8');
    const specifiers = [...self.matchAll(/\bfrom\s+'([^']+)'/g)].map(
      (match) => match[1],
    );
    // The planted snippets below mention `bootScene([PlayScene])` as text, so
    // the check is on the module graph, not on the raw source text.
    expect(specifiers.sort()).toEqual(['node:fs', 'node:path', 'vitest']);
  });
});