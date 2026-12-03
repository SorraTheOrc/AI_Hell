/**
 * Weapon tooltip model — executable specification
 * (AH-0MX4YBFAA005BDBI, test-first slice of parent AH-0MX4WT5LB0015OZG,
 * AC1–AC5 + AC10 model half).
 *
 * ## RED by design
 *
 * The pure model pinned here does **not** exist yet. It lands in
 * AH-0MX4YBW9Y003F4AS ("Pure weapon tooltip model"), which adds
 * {@link buildHangarWeaponTooltip} beside `buildHangarScreenModel` in
 * `src/scenes/hangarWar/hangarScreen.ts`. To keep `tsc --noEmit` clean while
 * the export is absent, the module is loaded through a **non-literal**
 * specifier ({@link HANGAR_SCREEN_MODULE}); the suite then fails at load time
 * with exactly the intended reason (`buildHangarWeaponTooltip` is not a
 * function) and goes green when the model slice lands. No production file is
 * touched here.
 *
 * ## The contract this suite pins
 *
 * ```ts
 * export type HangarWeaponTooltipSide = 'purchase' | 'equipped';
 *
 * export interface HangarWeaponTooltipLine {
 *   readonly label: string;
 *   readonly from?: number; // before the step (purchase) / current (equipped)
 *   readonly to?: number;   // after the step — purchase side only
 * }
 *
 * export interface HangarWeaponTooltip {
 *   readonly title: string;
 *   readonly summary: string;
 *   readonly lines: readonly HangarWeaponTooltipLine[];
 * }
 *
 * export interface HangarWeaponTooltipOptions {
 *   readonly side: HangarWeaponTooltipSide;
 *   // The row's permanent level (purchase `from`, equipped "current").
 *   readonly level: number;
 *   // Catalogue to read name/description/weaponId from.
 *   readonly catalogue?: readonly HangarEntry[];
 *   // Upgrade-spec label table (`WEAPON_UPGRADE_SPECS` by default).
 *   readonly upgradeSpecs?: Readonly<
 *     Record<string, { readonly label: string } | undefined>
 *   >;
 * }
 *
 * export function buildHangarWeaponTooltip(
 *   row: { readonly id?: string; readonly key?: string } | null | undefined,
 *   options: HangarWeaponTooltipOptions,
 * ): HangarWeaponTooltip | null;
 * ```
 *
 * `row.id` is the catalogue entry id every weapon row already carries
 * (`HangarUnlockRow.id`, `HangarWeaponOption.id`). A row that is not a
 * **weapon** entry — a hull, modifier, power-up, saved-build, deploy or
 * restart row, or an unknown id — returns `null`.
 *
 * ### Purchase side (`side: 'purchase'`)
 *
 * `title` is the catalogue `name`, `summary` its `description`, and the lines
 * are **one line per upgrade variable that really changes** between the row's
 * level and the next one — no capability listing and no price. A line is
 * emitted only when the *displayed* value changes, so a plateau costs no
 * line; a row already at `MAX_PERMANENT_LEVEL` instead carries the single
 * `No further level` line (no invented `n → n+1` delta).
 *
 * Only variables the resolved definition actually consumes are listed, which
 * is what makes the "never claims a change that is not real" rule testable:
 * `bulletspeed`, `damage`, `statusChance`, `chainCount`, `critChance` and
 * `knockback` move the raw curve but not the resolved `WeaponDefinition`, so
 * they are never claimed. The remaining variables are listed in
 * `UPGRADE_VARIABLES` order:
 *
 * | variable | displayed value | applicable when |
 * |---|---|---|
 * | `fireRate` | onsets per beat from `resolveWeaponPattern` | always |
 * | `projectileCount` | rounded `projectileCount` | always |
 * | `spreadAngle` | 2 dp `spreadAngle` | a bullet is added |
 * | `bulletSize` | 2 dp `bulletSize` | always |
 * | `bulletLifetime` | 2 dp `bulletLifetime` | always |
 * | `maxHitPoints` | rounded `maxHitPoints` | base `maxHitPoints` exists |
 * | `bounce` | rounded `bounce` | `bounce` descriptor exists |
 * | `homing` | 2 dp `homing` | `hitscan` descriptor exists |
 * | `aoeRadius` | 2 dp `aoeRadius` | `aoe` descriptor exists |
 * | `splitCount` | rounded `splitCount` | `splits` descriptor exists |
 *
 * `from`/`to` are the displayed values (whole numbers for a `discrete` spec,
 * two decimal places otherwise) resolved from `resolveWeaponAtLevel` — never
 * a second hand-computed expectation. The label is
 * `WEAPON_UPGRADE_SPECS[variable].label`, falling back to the **raw variable
 * name** when the label table has no entry.
 *
 * ### Equipped side (`side: 'equipped'`)
 *
 * `title`/`summary` are the same catalogue copy, then exactly the weapon's
 * **current-level** facts: a `Cadence` line (onsets per beat at the row's
 * level, from `resolveWeaponPattern`) followed by one line per descriptor
 * group present on the resolved definition, in the fixed order `bounce`,
 * `splits`, `orbitPods`, `aoe`, `hitscan`:
 *
 * | line label | value |
 * |---|---|
 * | `Bounce` | `resolveWeaponDefinition(...).bounce` |
 * | `Split` | `resolveWeaponDefinition(...).splits` |
 * | `Orbit pods` | `resolveWeaponDefinition(...).orbit.pods` |
 * | `Area` | `resolveWeaponDefinition(...).aoe.radius` |
 * | `Hitscan` | `resolveWeaponDefinition(...).hitscan.length` |
 *
 * Equipped lines never carry `to` (no next-level delta) and never carry a
 * price or an `UPGRADE` pitch — asserted, not left to convention.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import {
  HANGAR_CATALOGUE,
  type HangarEntry,
} from '../../data/hangarCatalogue';
import { VALID_HANGAR_WAR_PAYLOAD } from '../../core/hangarWar/fixtures';
import {
  MAX_PERMANENT_LEVEL,
} from '../../core/hangarWar/hangarEconomy';
import {
  euclideanOnsetsPerBeat,
  resolveWeaponAtLevel,
  resolveWeaponDefinition,
  resolveWeaponPattern,
  UPGRADE_VARIABLES,
  WEAPON_UPGRADE_SPECS,
  type WeaponLevelStats,
  type WeaponUpgradeVariable,
} from '../../utils/weaponLevels';
import {
  getWeaponById,
  type WeaponDefinition,
} from '../../utils/weapons';
import { buildHangarScreenModel } from './hangarScreen';

// ── The pinned surface (declared here, implemented by the model slice) ──

/** Which side of the hangar the row expresses. */
type HangarWeaponTooltipSideContract = 'purchase' | 'equipped';

/** One structured tooltip line. */
interface HangarWeaponTooltipLineContract {
  /** Upgrade-spec label, capability name, or the raw variable name. */
  readonly label: string;
  /** Value before the step (purchase) or at the current level (equipped). */
  readonly from?: number;
  /** Value after the step — purchase side only. */
  readonly to?: number;
}

/** The structured tooltip the model must return for a weapon row. */
interface HangarWeaponTooltipContract {
  /** Weapon display name from the catalogue. */
  readonly title: string;
  /** Catalogue one-line description. */
  readonly summary: string;
  /** Derivation-generated explanation lines. */
  readonly lines: readonly HangarWeaponTooltipLineContract[];
}

/** The label table the model reads upgrade labels from. */
type UpgradeLabelTable = Readonly<
  Record<string, { readonly label: string } | undefined>
>;

/** Options the model receives beside the row. */
interface HangarWeaponTooltipOptionsContract {
  /** Which relationship to the weapon the row expresses. */
  readonly side: HangarWeaponTooltipSideContract;
  /** The row's permanent level (the purchase `from` level). */
  readonly level: number;
  /** Catalogue to resolve name/description/weaponId (defaults to shipped). */
  readonly catalogue?: readonly HangarEntry[];
  /** Upgrade-spec label table (defaults to `WEAPON_UPGRADE_SPECS`). */
  readonly upgradeSpecs?: UpgradeLabelTable;
}

/**
 * The row shape the builder accepts; only a weapon entry has a tooltip.
 * `key` is present on every row the hangar model builds, so a non-weapon row
 * (which has no `id`) is still structurally accepted and refused at runtime.
 */
interface TooltipRowContract {
  readonly id?: string;
  readonly key?: string;
}

/** The module member this suite pins. */
interface HangarScreenTooltipModule {
  buildHangarWeaponTooltip(
    row: TooltipRowContract | null | undefined,
    options: HangarWeaponTooltipOptionsContract,
  ): HangarWeaponTooltipContract | null;
}

/**
 * Non-literal specifier so TypeScript does not resolve the absent member at
 * type-check time; Vitest still resolves the module at runtime.
 */
const HANGAR_SCREEN_MODULE = './hangarScreen';

let buildTooltip: HangarScreenTooltipModule['buildHangarWeaponTooltip'];

beforeAll(async () => {
  const module = (await import(
    HANGAR_SCREEN_MODULE
  )) as unknown as Partial<HangarScreenTooltipModule>;
  expect(
    typeof module.buildHangarWeaponTooltip,
    'buildHangarWeaponTooltip must be exported by hangarScreen.ts',
  ).toBe('function');
  buildTooltip = module.buildHangarWeaponTooltip as HangarScreenTooltipModule['buildHangarWeaponTooltip'];
});

// ── Derivation helpers (the expected values come from the resolvers) ──

/** Rounds to the two display decimals the contract uses. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** A catalogue weapon entry, narrowed, or a loud failure. */
function weaponEntry(id: string): Extract<HangarEntry, { kind: 'weapon' }> {
  const entry = HANGAR_CATALOGUE.find((candidate) => candidate.id === id);
  if (entry === undefined || entry.kind !== 'weapon') {
    throw new Error(`No catalogue weapon entry for "${id}"`);
  }
  return entry;
}

/**
 * The variables the tooltip may claim: exactly those `resolveWeaponDefinition`
 * consumes, in `UPGRADE_VARIABLES` order.
 */
const OBSERVABLE_VARIABLES: readonly WeaponUpgradeVariable[] =
  UPGRADE_VARIABLES.filter((variable) =>
    (
      [
        'fireRate',
        'projectileCount',
        'spreadAngle',
        'bulletSize',
        'bulletLifetime',
        'maxHitPoints',
        'bounce',
        'homing',
        'aoeRadius',
        'splitCount',
      ] as readonly WeaponUpgradeVariable[]
    ).includes(variable),
  );

/** The displayed value of one variable at a resolved level. */
function displayValue(
  variable: WeaponUpgradeVariable,
  stats: WeaponLevelStats,
): number {
  if (variable === 'fireRate') {
    return round2(
      euclideanOnsetsPerBeat(
        resolveWeaponPattern(stats.weaponId, stats.level),
      ),
    );
  }
  const raw = stats[variable];
  return WEAPON_UPGRADE_SPECS[variable].discrete ? Math.round(raw) : round2(raw);
}

/** Whether a variable changes anything for this weapon at either level. */
function variableApplies(
  variable: WeaponUpgradeVariable,
  base: WeaponDefinition,
  from: WeaponLevelStats,
  to: WeaponLevelStats,
): boolean {
  switch (variable) {
    case 'aoeRadius':
      return base.aoe !== undefined;
    case 'homing':
      return base.hitscan !== undefined;
    case 'bounce':
      return base.bounce !== undefined;
    case 'splitCount':
      return base.splits !== undefined;
    case 'maxHitPoints':
      return base.maxHitPoints !== undefined;
    case 'spreadAngle':
      // The fan only exists once extra projectiles are present.
      return Math.round(from.projectileCount) > 0
        || Math.round(to.projectileCount) > 0;
    default:
      return true;
  }
}

/**
 * The purchase-side lines derived ONLY from resolver output and the upgrade
 * spec labels — the same numbers the player would feel.
 */
function expectedPurchaseLines(
  id: string,
  level: number,
  upgradeSpecs: UpgradeLabelTable = WEAPON_UPGRADE_SPECS,
): HangarWeaponTooltipLineContract[] {
  const base = getWeaponById(weaponEntry(id).weaponId);
  const from = resolveWeaponAtLevel(base.id, level);
  const to = resolveWeaponAtLevel(base.id, level + 1);
  const lines: HangarWeaponTooltipLineContract[] = [];
  for (const variable of OBSERVABLE_VARIABLES) {
    if (!variableApplies(variable, base, from, to)) continue;
    const before = displayValue(variable, from);
    const after = displayValue(variable, to);
    if (before === after) continue;
    lines.push({
      label: upgradeSpecs[variable]?.label ?? variable,
      from: before,
      to: after,
    });
  }
  return lines;
}

/** The equipped-side lines: current cadence, then every descriptor group. */
function expectedEquippedLines(
  id: string,
  level: number,
): HangarWeaponTooltipLineContract[] {
  const weaponId = weaponEntry(id).weaponId;
  const definition = resolveWeaponDefinition(weaponId, level);
  const lines: HangarWeaponTooltipLineContract[] = [
    {
      label: 'Cadence',
      from: round2(
        euclideanOnsetsPerBeat(resolveWeaponPattern(weaponId, level)),
      ),
    },
  ];
  if (definition.bounce !== undefined) {
    lines.push({ label: 'Bounce', from: definition.bounce });
  }
  if (definition.splits !== undefined) {
    lines.push({ label: 'Split', from: definition.splits });
  }
  if (definition.orbit !== undefined) {
    lines.push({ label: 'Orbit pods', from: definition.orbit.pods });
  }
  if (definition.aoe !== undefined) {
    lines.push({ label: 'Area', from: round2(definition.aoe.radius) });
  }
  if (definition.hitscan !== undefined) {
    lines.push({ label: 'Hitscan', from: round2(definition.hitscan.length) });
  }
  return lines;
}

/** Builds a tooltip for a catalogue weapon entry id. */
function tooltipFor(
  id: string,
  side: HangarWeaponTooltipSideContract,
  level: number,
  extra: Partial<HangarWeaponTooltipOptionsContract> = {},
): HangarWeaponTooltipContract | null {
  return buildTooltip({ id }, { side, level, ...extra });
}

// ── AC1 — structured shape, pure and derived ────────────────────────

describe('buildHangarWeaponTooltip — structured tooltip (AC1)', () => {
  it('returns title, summary and structured lines for a weapon row', () => {
    const tooltip = tooltipFor('spread', 'purchase', 1);

    expect(tooltip).not.toBeNull();
    const entry = weaponEntry('spread');
    expect(tooltip?.title).toBe(entry.name);
    expect(tooltip?.summary).toBe(entry.description);
    expect(Array.isArray(tooltip?.lines)).toBe(true);
    expect(tooltip?.lines.length).toBeGreaterThan(0);
    for (const line of tooltip?.lines ?? []) {
      expect(typeof line.label).toBe('string');
      expect(line.label.length).toBeGreaterThan(0);
    }
  });

  it('is pure and deterministic — the same input yields the same tooltip', () => {
    const first = tooltipFor('cluster', 'purchase', 2);
    const second = tooltipFor('cluster', 'purchase', 2);
    expect(second).toEqual(first);
  });

  it('never mutates the catalogue it reads copy from', () => {
    const before = JSON.stringify(HANGAR_CATALOGUE);
    tooltipFor('options', 'equipped', 3);
    expect(JSON.stringify(HANGAR_CATALOGUE)).toBe(before);
  });

  it('returns null for a row with no catalogue entry', () => {
    expect(tooltipFor('not-a-weapon', 'purchase', 1)).toBeNull();
  });
});

// ── AC2 — purchase side: name, description, the real next-level delta ──

describe('purchase-side tooltip (AC2, AC4, AC5)', () => {
  it('lists exactly the upgrade variables that really change, derived from the resolver', () => {
    // `spread` at level 2 → 3 steps projectileCount 1 → 2 and moves the
    // generic multipliers: a representative non-trivial delta.
    const tooltip = tooltipFor('spread', 'purchase', 2);

    expect(tooltip).not.toBeNull();
    expect(tooltip?.lines).toEqual(expectedPurchaseLines('spread', 2));
  });

  it('reads delta labels from WEAPON_UPGRADE_SPECS, not new weapon copy', () => {
    const tooltip = tooltipFor('spread', 'purchase', 2);
    const knownLabels = new Set(
      Object.values(WEAPON_UPGRADE_SPECS).map((spec) => spec.label),
    );
    for (const line of tooltip?.lines ?? []) {
      expect(knownLabels.has(line.label)).toBe(true);
    }
  });

  it('pairs every delta with from → to values that actually differ (AC5)', () => {
    const tooltip = tooltipFor('spread', 'purchase', 2);
    expect(tooltip?.lines.length).toBeGreaterThan(0);
    for (const line of tooltip?.lines ?? []) {
      expect(typeof line.from).toBe('number');
      expect(typeof line.to).toBe('number');
      // A no-op line would claim a change that is not real.
      expect(line.from).not.toBe(line.to);
    }
  });

  it('never claims a plateau (level 3 → 4 adds no projectile)', () => {
    // `projectileCount` is flat at 3 → 4 for every weapon (rounded 2 → 2),
    // so the tooltip must not list a Projectiles line.
    const tooltip = tooltipFor('spread', 'purchase', 3);
    expect(
      (tooltip?.lines ?? []).some((line) => line.label === 'Projectiles'),
    ).toBe(false);
    expect(tooltip?.lines).toEqual(expectedPurchaseLines('spread', 3));
  });

  it('derives the cadence line from resolveWeaponPattern', () => {
    // `spread` gains its second ladder rung on reaching level 5, so the
    // 4 → 5 step is a real cadence change (2 → 3 onsets per beat).
    const tooltip = tooltipFor('spread', 'purchase', 4);
    const cadence = (tooltip?.lines ?? []).find(
      (line) => line.label === 'Fire rate',
    );

    expect(cadence).toBeDefined();
    expect(cadence?.from).toBe(
      round2(euclideanOnsetsPerBeat(resolveWeaponPattern('spread', 4))),
    );
    expect(cadence?.to).toBe(
      round2(euclideanOnsetsPerBeat(resolveWeaponPattern('spread', 5))),
    );
    expect(cadence?.from).not.toBe(cadence?.to);
  });

  it('never claims a cadence change while the ladder is flat (AC5)', () => {
    // Levels 1 → 2 on `spread` leave the Euclidean rung unchanged, so no
    // Fire rate line may appear even though the raw multiplier moved.
    const tooltip = tooltipFor('spread', 'purchase', 1);

    expect(
      (tooltip?.lines ?? []).some((line) => line.label === 'Fire rate'),
    ).toBe(false);
    expect(tooltip?.lines).toEqual(expectedPurchaseLines('spread', 1));
  });

  it('does not claim descriptor effects the weapon does not have', () => {
    // `spread` has no aoe / bounce / splits / hitscan descriptor.
    const tooltip = tooltipFor('spread', 'purchase', 2);
    const labels = (tooltip?.lines ?? []).map((line) => line.label);
    expect(labels).not.toContain('Area');
    expect(labels).not.toContain('Bounce');
    expect(labels).not.toContain('Split');
    expect(labels).not.toContain('Homing');
  });

  it('lists the descriptor-gated variables a weapon really has', () => {
    // Wave Laser is the only hitscan weapon: `homing` is its accuracy lever.
    const hitscan = tooltipFor('wave_laser', 'purchase', 1);
    expect(hitscan?.lines).toEqual(expectedPurchaseLines('wave_laser', 1));

    // Ricochet carries a wall-bounce budget, so its `bounce` step is real.
    const ricochet = tooltipFor('ricochet', 'purchase', 1);
    expect(ricochet?.lines).toEqual(expectedPurchaseLines('ricochet', 1));
    expect(
      (ricochet?.lines ?? []).some((line) => line.label === 'Bounce'),
    ).toBe(true);
  });

  it('states there is no further level instead of inventing a delta when capped', () => {
    const tooltip = tooltipFor('spread', 'purchase', MAX_PERMANENT_LEVEL);

    expect(tooltip?.lines).toEqual([{ label: 'No further level' }]);
  });
});

// ── AC5 / AC8 — never a no-op claim, never a dropped label ──────────

describe('honest labels and no-op suppression (AC5, AC8)', () => {
  it('falls back to the raw variable name when the label table has no entry', () => {
    const specs: UpgradeLabelTable = {
      ...WEAPON_UPGRADE_SPECS,
      projectileCount: undefined,
    };
    const tooltip = tooltipFor('spread', 'purchase', 2, {
      upgradeSpecs: specs,
    });

    expect(tooltip?.lines).toEqual(
      expectedPurchaseLines('spread', 2, specs),
    );
    const fallback = (tooltip?.lines ?? []).find(
      (line) => line.label === 'projectileCount',
    );
    // The changed variable is not dropped; it loses only its human label.
    expect(fallback).toBeDefined();
    expect(fallback?.from).toBe(1);
    expect(fallback?.to).toBe(2);
  });
});

// ── AC3 — equipped side: what the weapon does at its current level ──

describe('equipped-side tooltip (AC3)', () => {
  it('shows the catalogue copy and the current-level facts only', () => {
    const tooltip = tooltipFor('wave_laser', 'equipped', 2);

    expect(tooltip).not.toBeNull();
    const entry = weaponEntry('wave_laser');
    expect(tooltip?.title).toBe(entry.name);
    expect(tooltip?.summary).toBe(entry.description);
    expect(tooltip?.lines).toEqual(expectedEquippedLines('wave_laser', 2));
  });

  it('contains no next-level delta and no price', () => {
    const tooltip = tooltipFor('wave_laser', 'equipped', 3);

    for (const line of tooltip?.lines ?? []) {
      // `to` is the purchase-side "after the step" value; it is never set here.
      expect(line.to).toBeUndefined();
      expect(line.label).not.toBe('No further level');
      expect(line.label).not.toBe('UPGRADE');
    }
    expect(JSON.stringify(tooltip?.lines)).not.toMatch(/price|priceLabel/i);
  });

  it('keeps showing current-level facts at the permanent cap', () => {
    const tooltip = tooltipFor('ricochet', 'equipped', MAX_PERMANENT_LEVEL);

    expect(tooltip?.lines).toEqual(
      expectedEquippedLines('ricochet', MAX_PERMANENT_LEVEL),
    );
    expect(tooltip?.lines.length).toBeGreaterThan(1);
  });

  it.each([
    ['ricochet', 'Bounce'],
    ['cluster', 'Split'],
    ['options', 'Orbit pods'],
    ['nova', 'Area'],
    ['wave_laser', 'Hitscan'],
  ] as const)(
    'lists the %s capability flag as "%s" (AC10)',
    (id, expectedLabel) => {
      const tooltip = tooltipFor(id, 'equipped', 1);
      const labels = (tooltip?.lines ?? []).map((line) => line.label);

      expect(labels[0]).toBe('Cadence');
      expect(labels).toContain(expectedLabel);
      expect(tooltip?.lines).toEqual(expectedEquippedLines(id, 1));
    },
  );

  it('lists capability flags in the fixed descriptor order', () => {
    // `options` is orbit-only: Cadence then Orbit pods.
    expect(
      (tooltipFor('options', 'equipped', 2)?.lines ?? []).map(
        (line) => line.label,
      ),
    ).toEqual(['Cadence', 'Orbit pods']);

    // `wave_laser` is hitscan-only: Cadence then Hitscan.
    expect(
      (tooltipFor('wave_laser', 'equipped', 2)?.lines ?? []).map(
        (line) => line.label,
      ),
    ).toEqual(['Cadence', 'Hitscan']);
  });

  it('derives every capability value from the resolved definition', () => {
    const definition = resolveWeaponDefinition('cluster', 3);
    const tooltip = tooltipFor('cluster', 'equipped', 3);

    expect(definition.splits).toBeDefined();
    expect(
      (tooltip?.lines ?? []).find((line) => line.label === 'Split')?.from,
    ).toBe(definition.splits);
  });
});

// ── AC10 — non-weapon rows are unchanged: no tooltip ───────────────

describe('non-weapon rows return null (AC10/unweapon)', () => {
  it('returns null for every non-weapon kind and every non-row input', () => {
    const model = buildHangarScreenModel(VALID_HANGAR_WAR_PAYLOAD);
    const nonWeaponRows: Array<readonly [string, TooltipRowContract]> = [
      ['hull option', model.hullOptions[0]],
      ['modifier option', model.modifierOptions[0]],
      ['power-up option', { id: 'bomb' }],
      ['saved-build row', model.savedBuildRows[0]],
      ['deploy row', model.deployRow],
      ['restart row', model.restartRow],
    ];

    for (const [kind, row] of nonWeaponRows) {
      expect(buildTooltip(row, { side: 'purchase', level: 1 }), kind).toBeNull();
      expect(buildTooltip(row, { side: 'equipped', level: 1 }), kind).toBeNull();
    }

    expect(buildTooltip(undefined, { side: 'purchase', level: 1 })).toBeNull();
    expect(buildTooltip(null, { side: 'equipped', level: 1 })).toBeNull();
    expect(buildTooltip({}, { side: 'purchase', level: 1 })).toBeNull();
  });
});
