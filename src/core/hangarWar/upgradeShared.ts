/**
 * Shared, parameterised permanent-upgrade rule — the one decision flow both
 * the player (hangar) path and the bot path consume (parent AH-0MXNRPS0Y0062M4X).
 *
 * ## One shared rule, explicit parameters
 *
 * Every permanent upgrade in the hangar-war system walks the same three steps:
 *
 * 1. **Fit / eligibility verdict** — the stack-specific ownership, slot and
 *    gating rules decide whether the kind can be refused, upgraded from a
 *    current level, or acquired at a starting level. The verdict always
 *    applies the shared level cap (`capped`) before affordability
 *    (`unaffordable`), derives the next-level price, and reports the exact
 *    shortfall.
 * 2. **Next-level price derivation** — from an explicit {@link UpgradePriceSource}.
 * 3. **Purchase application** — spend the verdict's price from the wallet and
 *    raise the level through an explicit {@link UpgradeSnapshotAdapter}, always
 *    returning fresh wallet and snapshot objects.
 *
 * The two screens are two views over one shared row model
 * ({@link buildUpgradeRow}): the verdict is classified into a single
 * {@link UpgradeRowKind} and carries its price, shortfall and levels once, so
 * only the stack's presentation vocabulary (head, separator and action text)
 * is parameterised. The hangar and bot labels, markers and price spellings
 * therefore stay explicit parameters rather than duplicated row logic.
 *
 * The intentional divergences between the hangar and bot stacks are therefore
 * named parameters, never duplicated branches:
 *
 * - **Price source** — the hangar uses the shared `upgradePrice` curve
 *   (`100 + 50 × currentLevel` minerals, zero cores) via
 *   `{ kind: 'shared-curve' }`; the bot uses its deliberately separate
 *   per-level `BOT_WEAPON_UPGRADE_PRICES` table (keyed by the *reached* level)
 *   via `{ kind: 'per-level-table', table }`. This is the documented producer
 *   decision Q9 = B (AH-0MWH48IEG00929GQ): parameterised, never merged.
 * - **Ownership / slot rules** — the stack supplies an {@link UpgradeEligibility}
 *   (`refuse` with a reason, `upgrade` with a current level, or `acquire` with
 *   a starting level or `null` for a flat non-level purchase). The hangar's
 *   kind/ownership rules and the bot's slot/ownership rules (a carried weapon
 *   always wins over a full slot pool) live with the stack and are passed in.
 * - **Level snapshot shape** — the hangar's `PermanentUpgradeLevels` versus the
 *   bot's `DefenderUpgradeSnapshot` (whose defence rating is still derived
 *   through the one shared `defenderRatingFromSnapshot` seam) are bridged by
 *   the stack's {@link UpgradeSnapshotAdapter} (`clone` / `setLevel`).
 *
 * ## Behaviour preservation
 *
 * Behaviour preservation: pricing, refusal reasons and applied levels are identical before and after this shared-upgrade refactor.
 *
 * ## Purity
 *
 * This module imports no Phaser and touches no storage: inputs are read only
 * and every returned wallet/snapshot is a fresh object, so the game and every
 * gym consume the exact same decisions (AGENTS.md gym↔game parity).
 *
 * @module src/core/hangarWar/upgradeShared
 */

import type { HangarPrice } from '../../data/hangarCatalogue';

/** Balance knob: base minerals of the shared level-upgrade curve. */
const UPGRADE_BASE_MINERALS = 100;

/** Balance knob: mineral increase of each further level on the shared curve. */
const UPGRADE_MINERALS_PER_LEVEL = 50;

/** The shared wallet view: the fleet's banked salvage. */
export interface UpgradeWallet {
  /** Banked minerals available to spend. */
  readonly bankedMinerals: number;
  /** Banked mini-boss cores available to spend. */
  readonly bankedCores: number;
}

/**
 * Which permanent-kind vocabulary the snapshot row belongs to. Passed to the
 * snapshot adapter's `setLevel`.
 */
export type UpgradeKind = 'weapon' | 'power-up';

/**
 * Where the next level's price comes from — the explicit pricing divergence
 * between the stacks.
 *
 * - `shared-curve`: the one hangar curve {@link upgradePrice}.
 * - `per-level-table`: a stack-owned table keyed by the level the purchase
 *   **reaches** (the bot's `BOT_WEAPON_UPGRADE_PRICES`, producer Q9 = B).
 */
export type UpgradePriceSource =
  | { readonly kind: 'shared-curve' }
  | {
      readonly kind: 'per-level-table';
      readonly table: Readonly<Record<number, HangarPrice>>;
    };

/**
 * The shared refusal vocabulary: the superset of both stacks' upgrade refusal
 * reasons.
 */
export type UpgradeRefusalReason =
  | 'unknown'
  | 'non-upgradeable'
  | 'unowned'
  | 'not-sendable'
  | 'gated'
  | 'slot-full'
  | 'capped'
  | 'already-equipped'
  | 'unaffordable';

/**
 * The stack-specific ownership / slot / gating decision handed to
 * {@link evaluateUpgrade}.
 */
export type UpgradeEligibility =
  | { readonly kind: 'refuse'; readonly reason: UpgradeRefusalReason }
  | { readonly kind: 'upgrade'; readonly currentLevel: number }
  | { readonly kind: 'acquire'; readonly nextLevel: number | null };

/**
 * The explicit level-snapshot-shape parameter (`PermanentUpgradeLevels` vs
 * `DefenderUpgradeSnapshot`).
 */
export interface UpgradeSnapshotAdapter<TSnapshot> {
  /** A detached copy of the snapshot (never mutates the input). */
  clone(snapshot: TSnapshot): TSnapshot;
  /** A fresh snapshot with the kind's level set to `level`. */
  setLevel(
    snapshot: TSnapshot,
    kind: UpgradeKind,
    id: string,
    level: number,
  ): TSnapshot;
}

/** The shared verdict: fit/eligibility, price and shortfall in one shape. */
export interface UpgradeVerdict {
  /** Whether the upgrade or acquisition is allowed right now. */
  readonly ok: boolean;
  /** The first blocking reason (`null` when `ok`). */
  readonly reason: UpgradeRefusalReason | null;
  /** The derived price (zero on a structural refusal). */
  readonly price: HangarPrice;
  /** What the wallet is missing (`{0,0}` when covered or structurally refused). */
  readonly shortfall: HangarPrice;
  /** The current level for an upgrade; `null` for a refusal or acquisition. */
  readonly currentLevel: number | null;
  /** The level the purchase reaches, or `null` for a flat non-level purchase. */
  readonly nextLevel: number | null;
}

/** The parameters {@link evaluateUpgrade} takes. */
export interface UpgradeEvaluationParameters {
  /** The stack's ownership / slot / gating decision. */
  readonly eligibility: UpgradeEligibility;
  /** The stack's price-source parameter. */
  readonly priceSource: UpgradePriceSource;
  /** Flat acquisition price (used by an `acquire` eligibility). */
  readonly acquisitionPrice?: HangarPrice;
  /** The shared ceiling a level upgrade may not pass. */
  readonly maxLevel: number;
  /** The fleet's banked salvage. */
  readonly wallet: UpgradeWallet;
}

/** The parameters {@link applyUpgrade} takes. */
export interface UpgradeApplicationParameters<TSnapshot> {
  /** The verdict to apply. */
  readonly verdict: UpgradeVerdict;
  /** The kind id to raise (passed to the adapter). */
  readonly id: string;
  /** The kind vocabulary (passed to the adapter). */
  readonly kind: UpgradeKind;
  /** The wallet to spend from. */
  readonly wallet: UpgradeWallet;
  /** The level snapshot to raise. */
  readonly snapshot: TSnapshot;
  /** The stack's snapshot-shape adapter. */
  readonly adapter: UpgradeSnapshotAdapter<TSnapshot>;
}

/** The result of {@link applyUpgrade}: fresh wallet/snapshot, or the refusal. */
export interface UpgradeApplicationResult<TSnapshot> {
  /** Whether the purchase happened. */
  readonly ok: boolean;
  /** The first blocking reason (`null` when `ok`). */
  readonly reason: UpgradeRefusalReason | null;
  /** What was spent (zero on refusal). */
  readonly spent: HangarPrice;
  /** The wallet after the purchase (always a fresh object). */
  readonly wallet: UpgradeWallet;
  /** The snapshot after the purchase (always a fresh object). */
  readonly snapshot: TSnapshot;
  /** The level reached, or `null` on refusal / flat non-level acquisition. */
  readonly nextLevel: number | null;
}

/** `value` as a non-negative integer; anything unusable collapses to `0`. */
function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const integer = Math.trunc(value);
  return integer < 0 ? 0 : integer;
}

/** A fresh zero price. */
function zeroPrice(): HangarPrice {
  return { minerals: 0, cores: 0 };
}

/** Normalises a price so a corrupt entry cannot spend negative salvage. */
function normalisePrice(price: HangarPrice): HangarPrice {
  return { minerals: toCount(price.minerals), cores: toCount(price.cores) };
}

/** The wallet's shortfall against `price` (zeros when covered). */
function shortfallFor(wallet: UpgradeWallet, price: HangarPrice): HangarPrice {
  const normalised = normalisePrice(price);
  return {
    minerals: Math.max(0, normalised.minerals - toCount(wallet.bankedMinerals)),
    cores: Math.max(0, normalised.cores - toCount(wallet.bankedCores)),
  };
}

/**
 * The deterministic minerals-only price of the next level above
 * `currentLevel` on the hangar's shared curve (`100 + 50 × currentLevel`,
 * cores always `0`).
 */
export function upgradePrice(currentLevel: number): HangarPrice {
  const level = toCount(currentLevel);
  return {
    minerals: UPGRADE_BASE_MINERALS + level * UPGRADE_MINERALS_PER_LEVEL,
    cores: 0,
  };
}

/**
 * Derives the next-level price from the stack's explicit price source.
 *
 * For the per-level table the lookup key is the level the purchase
 * **reaches** (`currentLevel + 1`); a missing row degrades to a zero price.
 */
export function nextLevelPrice(
  source: UpgradePriceSource,
  currentLevel: number,
): HangarPrice {
  if (source.kind === 'shared-curve') {
    return upgradePrice(currentLevel);
  }
  const reachedLevel = toCount(currentLevel) + 1;
  const price = source.table[reachedLevel];
  return price === undefined ? zeroPrice() : normalisePrice(price);
}

/** A structural refusal with zero price/shortfall. */
function refusal(
  reason: UpgradeRefusalReason,
  currentLevel: number | null,
  nextLevel: number | null,
): UpgradeVerdict {
  return {
    ok: false,
    reason,
    price: zeroPrice(),
    shortfall: zeroPrice(),
    currentLevel,
    nextLevel,
  };
}

/**
 * Evaluates the shared upgrade decision: structural refusal → level cap →
 * price derivation → exact shortfall.
 *
 * The stack's `eligibility` parameter supplies the ownership/slot/gating
 * verdict; this function applies the rules both stacks share (the cap before
 * affordability, price derivation from `priceSource`, exact shortfall).
 */
export function evaluateUpgrade(
  params: UpgradeEvaluationParameters,
): UpgradeVerdict {
  const { eligibility, priceSource, acquisitionPrice, maxLevel, wallet } =
    params;

  if (eligibility.kind === 'refuse') {
    return refusal(eligibility.reason, null, null);
  }

  if (eligibility.kind === 'acquire') {
    const nextLevel = eligibility.nextLevel;
    const price =
      acquisitionPrice === undefined
        ? zeroPrice()
        : normalisePrice(acquisitionPrice);
    const shortfall = shortfallFor(wallet, price);
    if (shortfall.minerals > 0 || shortfall.cores > 0) {
      return {
        ok: false,
        reason: 'unaffordable',
        price,
        shortfall,
        currentLevel: null,
        nextLevel,
      };
    }
    return {
      ok: true,
      reason: null,
      price,
      shortfall: zeroPrice(),
      currentLevel: null,
      nextLevel,
    };
  }

  const currentLevel = toCount(eligibility.currentLevel);
  if (currentLevel >= toCount(maxLevel)) {
    return refusal('capped', currentLevel, null);
  }
  const nextLevel = currentLevel + 1;
  const price = nextLevelPrice(priceSource, currentLevel);
  const shortfall = shortfallFor(wallet, price);
  if (shortfall.minerals > 0 || shortfall.cores > 0) {
    return {
      ok: false,
      reason: 'unaffordable',
      price,
      shortfall,
      currentLevel,
      nextLevel,
    };
  }
  return {
    ok: true,
    reason: null,
    price,
    shortfall: zeroPrice(),
    currentLevel,
    nextLevel,
  };
}

/**
 * The shared row kind a verdict describes, stack-agnostic. The hangar maps it
 * to its unlock-row state (`upgrade` → `upgradable`), while the bot keeps its
 * own fit/refusal vocabulary and renders through the same facts.
 */
export type UpgradeRowKind =
  | 'upgrade'
  | 'upgrade-unaffordable'
  | 'capped'
  | 'acquire'
  | 'acquire-unaffordable'
  | 'refused';

/** The verdict-derived row facts both upgrade screens render. */
export interface UpgradeRowFacts {
  /** The shared row kind derived from the verdict. */
  readonly kind: UpgradeRowKind;
  /** Whether the row can be activated right now. */
  readonly actionable: boolean;
  /** The first blocking reason (`null` when actionable). */
  readonly reason: UpgradeRefusalReason | null;
  /** The derived price carried from the verdict. */
  readonly price: HangarPrice;
  /** What the wallet is missing, carried from the verdict. */
  readonly shortfall: HangarPrice;
  /** The current level for an upgrade; `null` for a refusal or acquisition. */
  readonly currentLevel: number | null;
  /** The level the purchase reaches, or `null` when there is none. */
  readonly nextLevel: number | null;
}

/**
 * A stack's presentation vocabulary for one upgrade row — the only part that
 * legitimately differs between the hangar and the bot screens.
 */
export interface UpgradeRowPresentation {
  /** The row head: display name plus any stack marker/level suffix. */
  readonly head: (facts: UpgradeRowFacts) => string;
  /** The separator between head and action (` — ` hangar, ` · ` bot). */
  readonly separator: string;
  /** The stack's rendered action/verdict text for the row. */
  readonly action: (facts: UpgradeRowFacts) => string;
}

/** One shared upgrade row: the facts plus the stack's rendered labels. */
export interface UpgradeRowModel extends UpgradeRowFacts {
  /** The action/verdict text the stack's presentation produced. */
  readonly actionLabel: string;
  /** The full row label: `${head}${separator}${actionLabel}`. */
  readonly label: string;
}

/**
 * Classifies a shared verdict into the one shared row kind: an affordable
 * level upgrade vs acquisition, an unaffordable one, the cap, or a structural
 * refusal. The level fields distinguish an upgrade from an acquisition.
 */
export function upgradeRowKind(verdict: UpgradeVerdict): UpgradeRowKind {
  if (verdict.ok) {
    return verdict.currentLevel !== null ? 'upgrade' : 'acquire';
  }
  if (verdict.reason === 'capped') return 'capped';
  if (verdict.reason === 'unaffordable') {
    return verdict.currentLevel !== null
      ? 'upgrade-unaffordable'
      : 'acquire-unaffordable';
  }
  return 'refused';
}

/**
 * Turns a shared verdict into the one upgrade-row model both screens render:
 * the row kind, price, shortfall and levels are derived here once, and the
 * stack's presentation vocabulary supplies only the rendered label.
 */
export function buildUpgradeRow(
  verdict: UpgradeVerdict,
  presentation: UpgradeRowPresentation,
): UpgradeRowModel {
  const facts: UpgradeRowFacts = {
    kind: upgradeRowKind(verdict),
    actionable: verdict.ok,
    reason: verdict.reason,
    price: verdict.price,
    shortfall: verdict.shortfall,
    currentLevel: verdict.currentLevel,
    nextLevel: verdict.nextLevel,
  };
  const actionLabel = presentation.action(facts);
  return {
    ...facts,
    actionLabel,
    label: `${presentation.head(facts)}${presentation.separator}${actionLabel}`,
  };
}

/**
 * Applies a verdict: spends the price from a fresh wallet and raises the level
 * through the stack's snapshot adapter.
 *
 * Pure: inputs are never mutated and both success and refusal return fresh
 * wallet and snapshot objects (a refused purchase spends nothing and leaves
 * the snapshot equal to its input). A flat acquisition (`nextLevel === null`)
 * spends the price without writing a level row.
 */
export function applyUpgrade<TSnapshot>(
  params: UpgradeApplicationParameters<TSnapshot>,
): UpgradeApplicationResult<TSnapshot> {
  const { verdict, id, kind, wallet, snapshot, adapter } = params;
  const nextWallet: UpgradeWallet = {
    bankedMinerals: toCount(wallet.bankedMinerals),
    bankedCores: toCount(wallet.bankedCores),
  };
  const cloned = adapter.clone(snapshot);

  if (!verdict.ok) {
    return {
      ok: false,
      reason: verdict.reason,
      spent: zeroPrice(),
      wallet: nextWallet,
      snapshot: cloned,
      nextLevel: null,
    };
  }

  const spent = normalisePrice(verdict.price);
  const walletAfter: UpgradeWallet = {
    bankedMinerals: nextWallet.bankedMinerals - spent.minerals,
    bankedCores: nextWallet.bankedCores - spent.cores,
  };
  const nextLevel = verdict.nextLevel;
  const nextSnapshot =
    nextLevel === null ? cloned : adapter.setLevel(cloned, kind, id, nextLevel);

  return {
    ok: true,
    reason: null,
    spent,
    wallet: walletAfter,
    snapshot: nextSnapshot,
    nextLevel,
  };
}
