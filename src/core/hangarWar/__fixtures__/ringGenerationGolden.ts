/**
 * Golden fixture pinning the exact generated hex sequence of the seeded
 * procedural ring generator (AH-0MWLE71PF006MJZL, parent AH-0MWL4SNKR001CDAA).
 *
 * ## What this fixture is for
 *
 * The determinism contract (`src/core/hangarWar/hexRingGeneration.contract.test.ts`)
 * deep-compares the generator's output for `(seed = 1, ring 1)`,
 * `(seed = 1, ring 2)` and `(seed = 1, ring 3)` against the pinned sequences
 * below. The golden values are therefore the **draw-order contract**: any
 * change to the generator's field draw order, draw count or vocabulary order
 * changes these sequences, and the contract suite fails loudly — a re-roll of
 * every war is a deliberate, reviewable determinism-contract change, never a
 * silent one.
 *
 * ## Red-first state (read before editing)
 *
 * The generator itself is implemented by **AH-0MWLE72T500438E5** (Seeded
 * procedural ring content generator). Until that item lands there is no
 * output to pin, so {@link RING_GENERATION_GOLDEN} is committed **empty**
 * together with the contract assertions that consume it — the repo's
 * red-before/green-after convention (the `it.fails` markers in the contract
 * suite). The generator item flips those markers **and** fills this fixture
 * in the same reviewed change; a leftover empty fixture fails the flipped
 * contract test, so the fill is enforced rather than optional.
 *
 * ## Regeneration (the deliberate, reviewable act)
 *
 * Never hand-edit the arrays. To (re)generate, run a one-off projection of
 * the shipped generator through the contract suite's own projection — the
 * fields below are exactly the contract suite's `projectHex` output:
 *
 * ```ts
 * // one-off, outside the suite (vitest node runner or tsx):
 * import { generateSeededRing } from '../../hexRing';
 * import { projectHex } from '../../hexRingGeneration.contract.test';
 * const golden = [1, 2, 3].map((ringIndex) => ({
 *   seed: 1,
 *   ringIndex,
 *   hexes: generateSeededRing(1, ringIndex).hexes.map(projectHex),
 * }));
 * ```
 *
 * (If `projectHex` is not exported for the one-off, copy its field list —
 * `id`, `boss`, `grants`, `baseAggression`, `weaponHex`, `isSpecialMission`,
 * `personality`, `contract`, `landmark` — and keep the order identical.)
 * Review the resulting diff as a determinism-contract change: the PR body
 * must name the generator change that forced the re-roll.
 *
 * Purity: this module is data only — no RNG, no generator import, so the
 * fixture can never drift by computation; it only ever changes by an edit a
 * reviewer sees.
 *
 * @module src/core/hangarWar/__fixtures__/ringGenerationGolden
 */

/** One pinned generated hex, projected to the contract's stable fields. */
export interface GoldenGeneratedHex {
  /** The generated hex id (unique in the ring, stable for the seed). */
  readonly id: string;
  /** The generated boss identity. */
  readonly boss: string;
  /** The grant the hex pays (catalogue id, level-scaled repeat per Q3 = A). */
  readonly grants: string;
  /** The generated base aggression (whole number in `[0, MAX_HEX_AGGRESSION]`). */
  readonly baseAggression: number;
  /** True for the ring's single weapon hex (its hardest hex). */
  readonly weaponHex: boolean;
  /** True for the ring's single special-mission hex (hull-catalogue grant). */
  readonly isSpecialMission: boolean;
  /** The generated personality id, or `null` for an ordinary hex. */
  readonly personality: string | null;
  /** The generated contract, or `null` for an ordinary hex. */
  readonly contract: {
    readonly objective: string;
    readonly bonusSalvage: number;
    readonly bonusCores: number;
  } | null;
  /** The generated landmark id (`fortress`/`cache`), or `null`. */
  readonly landmark: string | null;
}

/** One pinned generated ring: a `(seed, ringIndex)` pair and its hex sequence. */
export interface GoldenGeneratedRing {
  /** The generation seed. */
  readonly seed: number;
  /** The generated ring index. */
  readonly ringIndex: number;
  /** The ring's hexes in clockwise geometry order (the draw order itself). */
  readonly hexes: readonly GoldenGeneratedHex[];
}

/**
 * The pinned golden sequences for `(seed = 1, ring 1)`, `(seed = 1, ring 2)`
 * and `(seed = 1, ring 3)`.
 *
 * **Empty until AH-0MWLE72T500438E5 lands** (see the module header): the
 * contract suite requires one entry per pinned `(seed, ringIndex)` pair, so
 * the flipped suite cannot go green until the fixture is filled by the
 * deliberate regeneration act documented above.
 */
export const RING_GENERATION_GOLDEN: readonly GoldenGeneratedRing[] = [];
