/**
 * Mineral richness vocabulary and seeded generation — red-first contract tests
 * (AH-0MXH1A9B500170MA, parent AH-0MXDY2SPZ000MM62).
 *
 * **TEST-FIRST.** This suite is authored before
 * `src/core/hangarWar/hexRichness.ts` exists, wrapped in Vitest's `it.fails`
 * (the repo's red-before/green-after convention — see
 * `src/core/hangarWar/starterWeapon.test.ts`). The implementation item
 * **AH-0MXH1AAV40085NB3** creates the module and **flips every `it.fails`
 * below back to a plain `it`**; a leftover `it.fails` then fails the suite, so
 * this is a real target rather than a permanent exemption.
 *
 * The module is loaded through a **non-literal** dynamic import on purpose: a
 * static `import './hexRichness'` would fail `tsc --noEmit` (and therefore the
 * build) while the module is still absent.
 *
 * ## Pinned contract (AH-0MXH1AAV40085NB3 must match exactly)
 *
 * `src/core/hangarWar/hexRichness.ts` — Phaser-free, deterministic, no I/O,
 * no wall-clock read:
 *
 * - `type MineralRichness = 'high' | 'medium' | 'low'` — the one vocabulary.
 * - `MINERAL_RICHNESS_BANDS: Readonly<Record<MineralRichness, MineralRichnessBand>>`
 *   — the **one** frozen band table (`Object.isFrozen`), each entry
 *   `{ id, displayName, glyph, aggressionShift, rampPerRing, mineralsPerTick }`:
 *   - `high` — shift `+1`, ramp `4`, per-tick minerals `120–150`;
 *   - `medium` — shift `0`, ramp `3`, per-tick minerals `80–120`;
 *   - `low` — shift `-1`, ramp `2`, per-tick minerals `40–80`.
 *   `glyph` is one non-colour symbol per band (all distinct), `displayName` a
 *   short distinct name, and `mineralsPerTick` `{ min, max }` inclusive whole
 *   numbers.
 * - `mineralRichnessFor(value: unknown): MineralRichness` — **total**: a known
 *   band id returns itself, and absent / `null` / unknown / legacy values
 *   resolve to `low` and never throw.
 * - `richnessFor(seed: number, ringIndex: number, hexId: string): MineralRichness`
 *   — a pure function of `(seed, ringIndex, hex id)`: identical inputs replay
 *   identically, one hex id or one ring index is independent of every other,
 *   ring index participates in the key, and a deterministic seed sweep reaches
 *   all three bands.
 *
 * The ring-generation and save-migration halves of the same contract live
 * beside `createRingState` in `hexRing.test.ts`.
 *
 * @module src/core/hangarWar/hexRichness.test
 */

import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { ringDefinitionsFor } from './hexRing';

/** The three richness ids, in the order the vocabulary publishes them. */
const RICHNESS_IDS = ['high', 'medium', 'low'] as const;
type MineralRichness = (typeof RICHNESS_IDS)[number];

/** One band's entry in the frozen richness vocabulary (not yet present). */
interface MineralRichnessBand {
  /** The band id (`high` / `medium` / `low`). */
  readonly id: MineralRichness;
  /** The band's short display name (the detail box names it). */
  readonly displayName: string;
  /** The band's single non-colour glyph (the tile and detail box draw it). */
  readonly glyph: string;
  /** Deployment aggression shift relative to the authored base (`+1`/`0`/`-1`). */
  readonly aggressionShift: number;
  /** Capture-progress ramp per ring (`4`/`3`/`2`). */
  readonly rampPerRing: number;
  /** Inclusive per-tick mineral range for a held hex of this band. */
  readonly mineralsPerTick: { readonly min: number; readonly max: number };
}

/** The `src/core/hangarWar/hexRichness.ts` surface this suite pins. */
interface HexRichnessContract {
  MINERAL_RICHNESS_BANDS?: Readonly<Record<MineralRichness, MineralRichnessBand>>;
  mineralRichnessFor?: (value: unknown) => MineralRichness;
  richnessFor?: (
    seed: number,
    ringIndex: number,
    hexId: string,
  ) => MineralRichness;
}

/**
 * Non-literal specifier so TypeScript does not resolve the (not yet existing)
 * module at type-check time. Vitest still resolves it at runtime; a missing
 * module rejects the dynamic import, which is the expected red on pre-change
 * HEAD.
 */
const HEX_RICHNESS_MODULE = './hexRichness';

/** Loads the module under test; throws (=> expected red) while it is absent. */
async function loadHexRichness(): Promise<HexRichnessContract> {
  return (await import(HEX_RICHNESS_MODULE)) as unknown as HexRichnessContract;
}

/** Fails with the missing export named when `MINERAL_RICHNESS_BANDS` is absent. */
function requireBands(
  contract: HexRichnessContract,
): Readonly<Record<MineralRichness, MineralRichnessBand>> {
  const bands = contract.MINERAL_RICHNESS_BANDS;
  if (bands === undefined) {
    throw new Error(
      'Missing MINERAL_RICHNESS_BANDS in src/core/hangarWar/hexRichness.ts — ' +
        'the published mineral-richness band table does not exist yet.',
    );
  }
  for (const id of RICHNESS_IDS) {
    if (bands[id] === undefined) {
      throw new Error(
        `MINERAL_RICHNESS_BANDS publishes no "${id}" band — every richness ` +
          'id needs one frozen entry.',
      );
    }
  }
  return bands;
}

/** Fails with the missing export named when `mineralRichnessFor` is absent. */
function requireNormaliser(
  contract: HexRichnessContract,
): (value: unknown) => MineralRichness {
  const resolve = contract.mineralRichnessFor;
  if (typeof resolve !== 'function') {
    throw new Error(
      'Missing mineralRichnessFor(value) in src/core/hangarWar/hexRichness.ts — ' +
        'the total richness normaliser does not exist yet.',
    );
  }
  return resolve.bind(contract);
}

/** Fails with the missing export named when `richnessFor` is absent. */
function requireGenerator(
  contract: HexRichnessContract,
): (seed: number, ringIndex: number, hexId: string) => MineralRichness {
  const generate = contract.richnessFor;
  if (typeof generate !== 'function') {
    throw new Error(
      'Missing richnessFor(seed, ringIndex, hexId) in ' +
        'src/core/hangarWar/hexRichness.ts — the seeded richness generator ' +
        'does not exist yet.',
    );
  }
  return generate.bind(contract);
}

/** The exact tuning the parent epic (Q2/Q3) pins per band. */
const EXPECTED_TUNING: Record<
  MineralRichness,
  {
    readonly aggressionShift: number;
    readonly rampPerRing: number;
    readonly min: number;
    readonly max: number;
  }
> = {
  high: { aggressionShift: 1, rampPerRing: 4, min: 120, max: 150 },
  medium: { aggressionShift: 0, rampPerRing: 3, min: 80, max: 120 },
  low: { aggressionShift: -1, rampPerRing: 2, min: 40, max: 80 },
};

/** Strips comments so a design note naming a forbidden token is not a hit. */
function codeOnly(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('mineral richness vocabulary (AH-0MXH1A9B500170MA)', () => {
  it.fails(
    'publishes exactly the high/medium/low bands with the frozen tuning table',
    async () => {
      const bands = requireBands(await loadHexRichness());

      expect(Object.keys(bands).sort()).toEqual([...RICHNESS_IDS].sort());
      for (const id of RICHNESS_IDS) {
        const band = bands[id];
        const tuning = EXPECTED_TUNING[id];
        expect(band.id, `${id} id`).toBe(id);
        expect(band.aggressionShift, `${id} aggression shift`).toBe(
          tuning.aggressionShift,
        );
        expect(band.rampPerRing, `${id} per-ring ramp`).toBe(tuning.rampPerRing);
        expect(band.mineralsPerTick.min, `${id} per-tick min`).toBe(tuning.min);
        expect(band.mineralsPerTick.max, `${id} per-tick max`).toBe(tuning.max);
      }

      // One frozen table: retuning is a one-line change, never a live mutation.
      expect(Object.isFrozen(bands)).toBe(true);
      expect(Object.isExtensible(bands)).toBe(false);
    },
  );

  it.fails(
    'publishes a distinct short display name and a distinct non-colour glyph per band',
    async () => {
      const bands = requireBands(await loadHexRichness());

      const names = RICHNESS_IDS.map((id) => bands[id].displayName);
      const glyphs = RICHNESS_IDS.map((id) => bands[id].glyph);

      for (const [index, id] of RICHNESS_IDS.entries()) {
        expect(names[index].trim(), `${id} display name`).not.toBe('');
        // A single symbol (one code point), never blank — colour is not the
        // only signal (CVD-safe tile tag).
        expect(Array.from(glyphs[index]), `${id} glyph`).toHaveLength(1);
        expect(glyphs[index].trim(), `${id} glyph`).not.toBe('');
      }

      expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(
        RICHNESS_IDS.length,
      );
      expect(new Set(glyphs).size).toBe(RICHNESS_IDS.length);
    },
  );

  it.fails(
    'orders the bands so richer ground shifts harder, ramps faster and pays more',
    async () => {
      const bands = requireBands(await loadHexRichness());
      const high = bands.high;
      const medium = bands.medium;
      const low = bands.low;

      expect(high.aggressionShift).toBeGreaterThan(medium.aggressionShift);
      expect(medium.aggressionShift).toBeGreaterThan(low.aggressionShift);
      expect(high.rampPerRing).toBeGreaterThan(medium.rampPerRing);
      expect(medium.rampPerRing).toBeGreaterThan(low.rampPerRing);
      expect(high.mineralsPerTick.min).toBeGreaterThan(medium.mineralsPerTick.min);
      expect(medium.mineralsPerTick.min).toBeGreaterThan(low.mineralsPerTick.min);
      expect(high.mineralsPerTick.max).toBeGreaterThan(medium.mineralsPerTick.max);
      expect(medium.mineralsPerTick.max).toBeGreaterThan(low.mineralsPerTick.max);

      for (const id of RICHNESS_IDS) {
        const { min, max } = bands[id].mineralsPerTick;
        expect(Number.isInteger(min), `${id} min is a whole number`).toBe(true);
        expect(Number.isInteger(max), `${id} max is a whole number`).toBe(true);
        expect(min, `${id} range is ordered`).toBeLessThanOrEqual(max);
        expect(min, `${id} range is non-negative`).toBeGreaterThanOrEqual(0);
      }
    },
  );
});

describe('mineralRichnessFor — the total normaliser (AH-0MXH1A9B500170MA)', () => {
  it.fails('resolves every known band id to itself', async () => {
    const normalise = requireNormaliser(await loadHexRichness());
    for (const id of RICHNESS_IDS) {
      expect(normalise(id), `mineralRichnessFor('${id}')`).toBe(id);
    }
  });

  it.fails(
    'resolves absent, null, unknown and legacy values to low and never throws',
    async () => {
      const normalise = requireNormaliser(await loadHexRichness());

      const unknownInputs: unknown[] = [
        undefined,
        null,
        '',
        '   ',
        'unknown',
        'rich',
        'poor',
        'legendary',
        'none',
        0,
        1,
        -1,
        3.5,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        true,
        false,
        [],
        ['high'],
        {},
        { id: 'high' },
        Object.create(null),
        Symbol('high'),
        () => 'high',
      ];

      for (const [index, input] of unknownInputs.entries()) {
        const label = `unknown input #${index}`;
        expect(() => normalise(input), `${label} must not throw`).not.toThrow();
        expect(normalise(input), `${label} resolves to low`).toBe('low');
      }
    },
  );
});

describe('richnessFor — seeded generation (AH-0MXH1A9B500170MA)', () => {
  it.fails(
    'replays identically for (seed, ringIndex, hexId) regardless of unrelated draws',
    async () => {
      const richnessFor = requireGenerator(await loadHexRichness());

      const samples: Array<readonly [number, number, string]> = [
        [1, 1, 'hex-r1-1'],
        [12345, 2, 'hex-r2-4'],
        [0, 3, 'hex-r3-9'],
        [Number.MAX_SAFE_INTEGER, 5, 'hex-r5-3'],
      ];
      const first = samples.map(([seed, ringIndex, hexId]) =>
        richnessFor(seed, ringIndex, hexId),
      );
      for (const rating of first) {
        expect(RICHNESS_IDS, 'rating is a published band id').toContain(rating);
      }

      // Interleave a wide sweep of unrelated draws: no shared state may shift
      // a later draw for the same inputs.
      for (let seed = 0; seed < 16; seed++) {
        for (let ringIndex = 1; ringIndex <= 4; ringIndex++) {
          for (let hex = 1; hex <= 6; hex++) {
            richnessFor(seed, ringIndex, `hex-r${ringIndex}-${hex}`);
          }
        }
      }

      // Replayed in reverse order and in isolation, every sample is identical.
      const reversed = [...samples]
        .reverse()
        .map(([seed, ringIndex, hexId]) =>
          richnessFor(seed, ringIndex, hexId),
        );
      expect(reversed).toEqual([...first].reverse());
      for (const [index, [seed, ringIndex, hexId]] of samples.entries()) {
        expect(richnessFor(seed, ringIndex, hexId), `sample #${index}`).toBe(
          first[index],
        );
      }
    },
  );

  it.fails(
    'is independent per hex: changing one hex id leaves every other rating unchanged',
    async () => {
      const richnessFor = requireGenerator(await loadHexRichness());
      const seed = 9001;
      const ringIndex = 2;
      const ids = ['hex-1', 'hex-2', 'hex-3', 'hex-4', 'hex-5', 'hex-6'];

      const before = ids.map((hexId) => richnessFor(seed, ringIndex, hexId));

      // Rename one hex: the other hexes on the ring keep their rating.
      const renamed = ['hex-renamed', ...ids.slice(1)];
      const after = renamed.map((hexId) => richnessFor(seed, ringIndex, hexId));
      expect(after.slice(1)).toEqual(before.slice(1));
      expect(after[0]).toBe(richnessFor(seed, ringIndex, 'hex-renamed'));
    },
  );

  it.fails(
    'is independent per ring: changing one ring leaves every other ring unchanged, and ring index participates',
    async () => {
      const richnessFor = requireGenerator(await loadHexRichness());
      const seed = 424242;
      const ringOneIds = ringDefinitionsFor(seed, 1).map(
        (definition) => definition.id,
      );
      const before = ringOneIds.map((hexId) => richnessFor(seed, 1, hexId));

      // Generate other rings and seeds between reads: ring 1 cannot move.
      for (const ringIndex of [2, 3, 4, 7, 11]) {
        for (const definition of ringDefinitionsFor(seed, ringIndex)) {
          richnessFor(seed, ringIndex, definition.id);
        }
      }
      expect(
        ringOneIds.map((hexId) => richnessFor(seed, 1, hexId)),
      ).toEqual(before);

      // Ring index is part of the key, not silently ignored: across a seed
      // sweep, at least one seed draws a different rating for the same hex id
      // on ring 2 than on ring 1.
      let ringIndexMovedAtLeastOneDraw = false;
      for (let sweptSeed = 1; sweptSeed <= 64; sweptSeed++) {
        if (
          richnessFor(sweptSeed, 1, 'hex-1') !==
          richnessFor(sweptSeed, 2, 'hex-1')
        ) {
          ringIndexMovedAtLeastOneDraw = true;
          break;
        }
      }
      expect(ringIndexMovedAtLeastOneDraw).toBe(true);
    },
  );

  it.fails(
    'reaches all three bands in a deterministic seed sweep',
    async () => {
      const richnessFor = requireGenerator(await loadHexRichness());

      const sweep = (): MineralRichness[] => {
        const ratings: MineralRichness[] = [];
        for (let seed = 1; seed <= 96; seed++) {
          for (const ringIndex of [1, 2]) {
            for (const definition of ringDefinitionsFor(seed, ringIndex)) {
              ratings.push(richnessFor(seed, ringIndex, definition.id));
            }
          }
        }
        return ratings;
      };

      const first = sweep();
      expect(new Set(first)).toEqual(new Set(RICHNESS_IDS));
      expect(first.length).toBeGreaterThan(0);
      expect(sweep()).toEqual(first);
    },
  );

  it.fails('draws without touching Math.random', async () => {
    const richnessFor = requireGenerator(await loadHexRichness());
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('richnessFor must draw from the seeded stream, not Math.random');
    });
    try {
      for (let seed = 1; seed <= 8; seed++) {
        expect(() => richnessFor(seed, 1, 'hex-1')).not.toThrow();
      }
    } finally {
      spy.mockRestore();
    }
  });
});

describe('hexRichness purity (AH-0MXH1A9B500170MA)', () => {
  it.fails(
    'is Phaser-free and reads no wall clock',
    async () => {
      // Purity only means something once the module exists.
      await loadHexRichness();

      const sourcePath = path.resolve(
        process.cwd(),
        'src/core/hangarWar/hexRichness.ts',
      );
      expect(existsSync(sourcePath), `${sourcePath} must exist`).toBe(true);
      const code = codeOnly(readFileSync(sourcePath, 'utf8'));

      for (const forbidden of [
        'Math.random',
        'Date.now',
        'new Date(',
        'performance.now',
      ]) {
        expect(
          code.includes(forbidden),
          `hexRichness.ts must not use ${forbidden} — it is a pure seeded module`,
        ).toBe(false);
      }

      const specifiers = [
        ...code.matchAll(/^\s*import[\s\S]*?from\s*['"]([^'"]+)['"]/gm),
      ].map((match) => match[1]);
      for (const specifier of specifiers) {
        const forbidden =
          specifier === 'phaser' ||
          specifier.startsWith('phaser/') ||
          /scene|storage/i.test(specifier);
        expect(
          forbidden,
          `hexRichness.ts must not import "${specifier}" — it is a pure core module`,
        ).toBe(false);
      }
    },
  );
});
