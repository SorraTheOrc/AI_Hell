/**
 * Golden fixture pinning the exact generated hex sequence of the seeded
 * procedural ring generator (AH-0MWLE71PF006MJZL, parent AH-0MWL4SNKR001CDAA;
 * filled by AH-0MWLE72T500438E5).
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
 * ## Regeneration (the deliberate, reviewable act)
 *
 * Never hand-edit the arrays. Regenerate by projecting the shipped generator
 * through the contract suite's own `projectHex` field list (see
 * `generateSeededRing(1, ringIndex).hexes.map(projectHex)` for rings 1–3) and
 * review the diff as a determinism-contract change: the change must name the
 * generator draw-order change that forced the re-roll.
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
  /**
   * The generated landmark id (`cache`), or `null`. The two-pass `fortress`
   * landmark was retired by AH-0MY058T11009BCYE; the generator still draws its
   * index and discards it, so every other pinned field is unchanged and only
   * the retired `'fortress'` entries became `null`.
   */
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

/** One pinned ring entry, frozen deep enough that a test cannot mutate it. */
function pinRing(ring: GoldenGeneratedRing): GoldenGeneratedRing {
  return Object.freeze({
    ...ring,
    hexes: Object.freeze(
      ring.hexes.map((hex) =>
        Object.freeze({
          ...hex,
          contract: hex.contract === null ? null : Object.freeze(hex.contract),
        }),
      ),
    ),
  });
}

/**
 * The pinned golden sequences for `(seed = 1, ring 1)`, `(seed = 1, ring 2)`
 * and `(seed = 1, ring 3)`, in the generator's draw order.
 */
export const RING_GENERATION_GOLDEN: readonly GoldenGeneratedRing[] = Object.freeze([
  {
    seed: 1,
    ringIndex: 1,
    hexes: Object.freeze([
      {
        id: 'hex-r1-1',
        boss: 'herald-frost-marshall',
        grants: 'dual',
        baseAggression: 6,
        weaponHex: true,
        isSpecialMission: false,
        personality: 'summoner',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r1-2',
        boss: 'herald-cinder-praetor',
        grants: 'broadside',
        baseAggression: 0,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'tempest',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r1-3',
        boss: 'herald-dawnbreaker',
        grants: 'railgun',
        baseAggression: 4,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'nebula',
        contract: null,
        landmark: 'cache'
      },
      {
        id: 'hex-r1-4',
        boss: 'sage-ashborn',
        grants: 'shard_swarm',
        baseAggression: 0,
        weaponHex: false,
        isSpecialMission: false,
        personality: null,
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r1-5',
        boss: 'sage-void-marked',
        grants: 'hull-4',
        baseAggression: 2,
        weaponHex: false,
        isSpecialMission: true,
        personality: 'sentinel',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r1-6',
        boss: 'sage-iron-vow',
        grants: 'hull-2',
        baseAggression: 1,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'tempest',
        contract: {
          objective: 'Clear the hangar approach and dig in',
          bonusSalvage: 120,
          bonusCores: 2
        },
        landmark: null
      },
    ]),
  },
  {
    seed: 1,
    ringIndex: 2,
    hexes: Object.freeze([
      {
        id: 'hex-r2-1',
        boss: 'sage-iron-vow',
        grants: 'mortar',
        baseAggression: 7,
        weaponHex: true,
        isSpecialMission: false,
        personality: 'tempest',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r2-2',
        boss: 'sage-ember-crowned',
        grants: 'hull-3',
        baseAggression: 4,
        weaponHex: false,
        isSpecialMission: false,
        personality: null,
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r2-3',
        boss: 'sage-storm-wreathed',
        grants: 'hull-4',
        baseAggression: 1,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'sentinel',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r2-4',
        boss: 'sage-bone-sibyl',
        grants: 'hardened_plating',
        baseAggression: 4,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'sentinel',
        contract: {
          objective: 'Break the siege line and hold the hex',
          bonusSalvage: 130,
          bonusCores: 1
        },
        landmark: null
      },
      {
        id: 'hex-r2-5',
        boss: 'sage-rust-herald',
        grants: 'anti_maw_plating',
        baseAggression: 4,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'sentinel',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r2-6',
        boss: 'sage-dusk-warden',
        grants: 'armour-plating',
        baseAggression: 3,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'nebula',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r2-7',
        boss: 'sage-glass-oracle',
        grants: 'systems-upgrade',
        baseAggression: 2,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'summoner',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r2-8',
        boss: 'sage-frost-marshall',
        grants: 'firepower-up',
        baseAggression: 2,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'nebula',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r2-9',
        boss: 'sage-cinder-praetor',
        grants: 'spread',
        baseAggression: 3,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'summoner',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r2-10',
        boss: 'sage-dawnbreaker',
        grants: 'dual',
        baseAggression: 4,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'berserker',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r2-11',
        boss: 'baron-ashborn',
        grants: 'hull-4',
        baseAggression: 2,
        weaponHex: false,
        isSpecialMission: true,
        personality: 'nebula',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r2-12',
        boss: 'baron-void-marked',
        grants: 'wave_laser',
        baseAggression: 5,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'summoner',
        contract: null,
        landmark: 'cache'
      },
    ]),
  },
  {
    seed: 1,
    ringIndex: 3,
    hexes: Object.freeze([
      {
        id: 'hex-r3-1',
        boss: 'baron-storm-wreathed',
        grants: 'ricochet',
        baseAggression: 6,
        weaponHex: false,
        isSpecialMission: false,
        personality: null,
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-2',
        boss: 'baron-bone-sibyl',
        grants: 'cluster',
        baseAggression: 3,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'tempest',
        contract: null,
        landmark: 'cache'
      },
      {
        id: 'hex-r3-3',
        boss: 'baron-rust-herald',
        grants: 'options',
        baseAggression: 4,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'berserker',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-4',
        boss: 'baron-dusk-warden',
        grants: 'nova',
        baseAggression: 2,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'nebula',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-5',
        boss: 'baron-glass-oracle',
        grants: 'arc',
        baseAggression: 7,
        weaponHex: true,
        isSpecialMission: false,
        personality: 'tempest',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-6',
        boss: 'baron-frost-marshall',
        grants: 'arc',
        baseAggression: 1,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'tempest',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-7',
        boss: 'baron-cinder-praetor',
        grants: 'quake',
        baseAggression: 4,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'tempest',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-8',
        boss: 'baron-dawnbreaker',
        grants: 'depth_charge',
        baseAggression: 6,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'summoner',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-9',
        boss: 'matriarch-ashborn',
        grants: 'rear_guard',
        baseAggression: 4,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'summoner',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-10',
        boss: 'matriarch-void-marked',
        grants: 'broadside',
        baseAggression: 3,
        weaponHex: false,
        isSpecialMission: false,
        personality: null,
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-11',
        boss: 'matriarch-iron-vow',
        grants: 'railgun',
        baseAggression: 1,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'tempest',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-12',
        boss: 'matriarch-ember-crowned',
        grants: 'shard_swarm',
        baseAggression: 2,
        weaponHex: false,
        isSpecialMission: false,
        personality: null,
        contract: {
          objective: 'Cut the supply lane and hold the hex',
          bonusSalvage: 100,
          bonusCores: 2
        },
        landmark: null
      },
      {
        id: 'hex-r3-13',
        boss: 'matriarch-storm-wreathed',
        grants: 'heavy_slug',
        baseAggression: 0,
        weaponHex: false,
        isSpecialMission: false,
        personality: null,
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-14',
        boss: 'matriarch-bone-sibyl',
        grants: 'hull-2',
        baseAggression: 5,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'berserker',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-15',
        boss: 'matriarch-rust-herald',
        grants: 'hull-3',
        baseAggression: 5,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'tempest',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-16',
        boss: 'matriarch-dusk-warden',
        grants: 'hull-4',
        baseAggression: 2,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'tempest',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-17',
        boss: 'matriarch-glass-oracle',
        grants: 'hardened_plating',
        baseAggression: 2,
        weaponHex: false,
        isSpecialMission: false,
        personality: 'summoner',
        contract: null,
        landmark: null
      },
      {
        id: 'hex-r3-18',
        boss: 'matriarch-frost-marshall',
        grants: 'hull-2',
        baseAggression: 4,
        weaponHex: false,
        isSpecialMission: true,
        personality: 'sentinel',
        contract: null,
        landmark: null
      },
    ]),
  },
].map(pinRing));
