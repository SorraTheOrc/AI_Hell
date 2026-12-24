/**
 * Attract-mode traversal decision tests (AH-0MVUXCBBK004EJIP).
 *
 * The traversal is the epic's "attract mode never stalls" guarantee (AC10) made
 * testable: every decision is pure, total and always names an action, so no
 * Hangar War screen can leave the demo waiting. These tests pin the two rules
 * the design names — the weakest adjacent hex on the map and the cheapest
 * useful unlock (seeded tie-break) in the hangar — plus the dispatch that ties
 * the screens together.
 *
 * **The between-sortie report screen decision is gone
 * (AH-0MWEXHODJ0067PSJ).** The separate report screen is rolled into the hex
 * map (parent AH-0MWDC3L9I008INDP): a deployment ends directly on the map, so
 * the traversal has no report hop to decide. The test below pins the absence
 * of the removed decision so it cannot creep back.
 */

import { describe, expect, it } from 'vitest';

import {
  cheapestSeededUnlock,
  decideHangarAction,
  decideMapAction,
  decideMenuAction,
  decideTraversalAction,
  type HangarWarTraversalAction,
} from './hangarWarTraversal';
import { buildHexMapModel, pickAttractHex } from '../core/hangarWar/hexIntel';
import {
  buy,
  cheapestUsefulUnlock,
  equipWeapon,
  findHangarEntry,
  purchaseWeight,
} from '../core/hangarWar/hangarEconomy';
import { createRingState } from '../core/hangarWar/hexRing';
import { createDefaultPayload } from '../core/hangarWar/hangarWarStore';
import type { HangarWarPayload, HexState } from '../core/hangarWar/types';
import { GENERATED_RING_DEFINITIONS } from '../core/hangarWar/__fixtures__/generatedRings';
import {
  HANGAR_CATALOGUE,
  STARTER_WEAPON_ID,
  isBotPurchaseCandidate,
  isZeroPriceEntry,
  type HangarEntry,
} from '../data/hangarCatalogue';

/** Ring 1's authored hexes as a payload ring, unheld unless overridden. */
function ringOnePayload(
  overrides: Partial<Record<string, Partial<HexState>>> = {},
): HangarWarPayload {
  const ring = createRingState(1, GENERATED_RING_DEFINITIONS);
  const hexes = ring.hexes.map((hex) => ({ ...hex, ...overrides[hex.id] }));
  return {
    ...createDefaultPayload(123456789),
    ring: { ringIndex: 1, hexes },
  };
}

/** Ring 2's authored hexes as a payload ring, unheld. */
function ringTwoPayload(): HangarWarPayload {
  const ring = createRingState(2, GENERATED_RING_DEFINITIONS);
  return {
    ...createDefaultPayload(123456789),
    ring: { ringIndex: 2, hexes: ring.hexes },
  };
}

/**
 * A showcase ring-2 payload with exactly one held ring-1 hex, so only the
 * ring-2 hexes adjacent to it are revealed; every other ring-2 hex is hidden.
 * The reveal rule is the pure model's, never re-implemented here.
 */
function revealPayload(heldRing1Id: string): HangarWarPayload {
  const ring1 = createRingState(1, GENERATED_RING_DEFINITIONS);
  const held = ring1.hexes.find((hex) => hex.id === heldRing1Id);
  if (!held) throw new Error(`no ring-1 hex ${heldRing1Id}`);
  const ring2 = ringTwoPayload();
  return {
    ...ring2,
    ring: {
      ringIndex: 2,
      hexes: [
        {
          ...held,
          held: true,
          defender: {
            hullId: 'hull-1',
            defenceRating: 9,
            bankedMinerals: 0,
          },
        },
        ...ring2.ring.hexes,
      ],
    },
  };
}

/** A payload with banked salvage (so the hangar has something to buy). */
function richPayload(overrides: Partial<HangarWarPayload> = {}): HangarWarPayload {
  const base = createDefaultPayload(123456789);
  return {
    ...base,
    hangar: { ...base.hangar, bankedMinerals: 500, bankedCores: 5 },
    ...overrides,
  };
}

/** The two cheapest unlocks in the shipped catalogue tie, for the seed test. */
const TIED_CATALOGUE: readonly HangarEntry[] = [
  {
    id: 'tie-b',
    kind: 'modifier',
    name: 'B',
    description: 'tied price',
    price: { minerals: 10, cores: 0 },
    minRing: 1,
    starter: false,
    effect: { kind: 'defence', rating: 1 },
  },
  {
    id: 'tie-a',
    kind: 'modifier',
    name: 'A',
    description: 'tied price',
    price: { minerals: 10, cores: 0 },
    minRing: 1,
    starter: false,
    effect: { kind: 'defence', rating: 1 },
  },
  {
    id: 'pricey',
    kind: 'modifier',
    name: 'C',
    description: 'more expensive',
    price: { minerals: 900, cores: 0 },
    minRing: 1,
    starter: false,
    effect: { kind: 'defence', rating: 1 },
  },
];

describe('decideMenuAction — the surface hub', () => {
  it('opens the map', () => {
    expect(decideMenuAction()).toEqual({ kind: 'openMap' });
  });
});

describe('decideMapAction — the weakest adjacent hex', () => {
  it('deploys at the hex the map itself would focus', () => {
    const payload = ringOnePayload();
    const action = decideMapAction(payload);
    expect(action.kind).toBe('deploy');
    if (action.kind !== 'deploy') return;
    expect(action.hexId).toBe(pickAttractHex(payload));
    expect(action.hexId).not.toBeNull();
  });

  it('prefers a hex adjacent to territory the player holds', () => {
    const ring = createRingState(1, GENERATED_RING_DEFINITIONS);
    // Make every hex expensive except one adjacent to the held hex.
    const held = ring.hexes[0].id;
    const overrides: Record<string, Partial<HexState>> = {};
    for (const hex of ring.hexes) overrides[hex.id] = { aggression: 9 };
    const neighbour = ring.hexes[1].id;
    overrides[held] = { held: true, aggression: 9, defender: {
      hullId: 'hull-1',
      defenceRating: 5,
      bankedMinerals: 0,
    } };
    overrides[neighbour] = { aggression: 1 };
    const payload = ringOnePayload(overrides);

    const action = decideMapAction(payload);
    expect(action).toEqual({ kind: 'deploy', hexId: neighbour });
  });

  it('never targets a hidden hex even when it is the weakest (AC4)', () => {
    // Hold ring-1 hex-r1-2 (1,-1): its ring-2 neighbours hex-r2-8/10/11 are
    // revealed while every other ring-2 hex stays hidden. Make a hidden hex
    // the globally weakest and confirm the bot still cannot target it.
    const payload = revealPayload('hex-r1-2');
    const hidden = payload.ring.hexes.find((hex) => hex.id === 'hex-r2-1')!;
    hidden.aggression = 1;

    const model = buildHexMapModel(payload);
    const displayed = model.hexes.filter((hex) => hex.displayed && !hex.held);
    // A real choice exists, so the assertion cannot pass vacuously.
    expect(displayed.length).toBeGreaterThan(0);

    const action = decideMapAction(payload);
    expect(action.kind).toBe('deploy');
    if (action.kind !== 'deploy') return;

    // The bot's target is a displayed, unheld hex from the model's own
    // `displayed` set — never a hidden one.
    expect(action.hexId).not.toBeNull();
    expect(displayed.map((hex) => hex.id)).toContain(action.hexId);
    const picked = model.hexes.find((hex) => hex.id === action.hexId)!;
    expect(picked.displayed).toBe(true);
    expect(picked.held).toBe(false);

    // The hidden hex is strictly weaker yet never chosen.
    const hiddenIntel = model.hexes.find((hex) => hex.id === 'hex-r2-1')!;
    expect(hiddenIntel.displayed).toBe(false);
    expect(hiddenIntel.aggression).toBe(1);
    expect(action.hexId).not.toBe('hex-r2-1');
    expect(pickAttractHex(payload)).toBe(action.hexId);
  });

  it('never deploys at a hidden ring-2 hex when nothing is revealed (no off-map fallback)', () => {
    const payload = ringTwoPayload();
    const model = buildHexMapModel(payload);
    // Nothing is held, so no ring-2 hex shares an edge with the hangar: the
    // whole ring is hidden and there is no legal target.
    expect(model.hexes.every((hex) => !hex.displayed)).toBe(true);
    expect(pickAttractHex(payload)).toBeNull();

    // The only advance is the hangar — never a deploy at a hidden hex.
    expect(decideMapAction(payload)).toEqual({ kind: 'openHangar' });
  });

  it('skips to the hangar when the ring is secured', () => {
    const ring = createRingState(1, GENERATED_RING_DEFINITIONS);
    const overrides: Record<string, Partial<HexState>> = {};
    for (const hex of ring.hexes) {
      overrides[hex.id] = {
        held: true,
        defender: { hullId: 'hull-1', defenceRating: 3, bankedMinerals: 0 },
      };
    }
    expect(decideMapAction(ringOnePayload(overrides))).toEqual({
      kind: 'openHangar',
    });
  });

  it('shops first on alternate between-sortie visits (the hangar cadence)', () => {
    // Tick 0 (the war's first map visit) deploys…
    expect(decideMapAction(ringOnePayload()).kind).toBe('deploy');
    // …an odd tick (the map visit after a defence report) shops first…
    expect(
      decideMapAction({ ...ringOnePayload(), frontierTick: 1 }),
    ).toEqual({ kind: 'openHangar' });
    // …and an even tick deploys again, so the cycle keeps demonstrating both.
    expect(
      decideMapAction({ ...ringOnePayload(), frontierTick: 2 }).kind,
    ).toBe('deploy');
  });

  it('still deploys when the stored ring has not been generated yet', () => {
    const payload = createDefaultPayload(123456789);
    expect(payload.ring.hexes).toEqual([]);
    const action = decideMapAction(payload);
    expect(action.kind).toBe('deploy');
    if (action.kind === 'deploy') expect(action.hexId).not.toBeNull();
  });
});

describe('decideHangarAction — cheapest useful unlock, seeded', () => {
  it('buys the cheapest useful unlock in the shipped catalogue', () => {
    expect(decideHangarAction(richPayload())).toEqual({
      kind: 'buy',
      entryId: 'hardened_plating',
    });
  });

  it('accepts the active loadout and deploys when nothing is buyable', () => {
    // A legacy starter-kit save (owns and equips `spread`) with no salvage. A
    // fresh war (AH-0MXBCFE36007SV9C) has an empty loadout, which the bot
    // would refit first; this test pins the deploy branch once a loadout exists.
    const broke: HangarWarPayload = {
      ...createDefaultPayload(123456789),
      hangar: {
        ...createDefaultPayload(123456789).hangar,
        unlockedWeapons: ['spread'],
        starterWeaponId: 'spread',
        activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
      },
    };
    const action = decideHangarAction(broke);
    expect(action.kind).toBe('deployFromHangar');
    if (action.kind !== 'deployFromHangar') return;
    expect(action.hullId).toBe(broke.hangar.activeHull);
    // The resolved loadout carries the tri-state power-up selection; a fresh
    // fleet owns none, so it resolves to an explicit empty list.
    expect(action.loadout).toEqual({
      ...broke.hangar.activeLoadout,
      powerUps: [],
    });
  });

  it('picks inside the cheapest price tier from the stored seed', () => {
    const payload = richPayload();
    const first = cheapestSeededUnlock(payload, { catalogue: TIED_CATALOGUE });
    expect(['tie-a', 'tie-b']).toContain(first?.id);
    // The expensive entry is never the bot's choice.
    expect(first?.id).not.toBe('pricey');
    // Deterministic: the same payload and seed always make the same choice.
    expect(cheapestSeededUnlock(payload, { catalogue: TIED_CATALOGUE })?.id).toBe(
      first?.id,
    );
  });

  it('lets the seed choose between tied entries (not just catalogue order)', () => {
    const payload = richPayload();
    const choices = new Set(
      Array.from({ length: 64 }, (_, index) =>
        cheapestSeededUnlock(payload, {
          catalogue: TIED_CATALOGUE,
          seed: index,
        })?.id,
      ),
    );
    // Both tied entries are reachable across seeds: the pick is seeded, not
    // the first entry in catalogue order.
    expect(choices).toEqual(new Set(['tie-a', 'tie-b']));
  });

  it('buys nothing when every entry is owned', () => {
    const payload = richPayload();
    const owned: HangarWarPayload = {
      ...payload,
      hangar: {
        ...payload.hangar,
        unlockedHulls: ['hull-1', 'hull-2'],
        // Every sellable ring-1 weapon is owned (the full price ladder,
        // AH-0MWWMIKCA0068VOT), so `cheapestSeededUnlock` has no candidate.
        unlockedWeapons: [
          'spread',
          'dual',
          'rapid',
          'wave_laser',
          'ricochet',
          'cluster',
          'rear_guard',
          'shard_swarm',
          'heavy_slug',
        ],
        ownedModifiers: ['hardened_plating', 'anti_maw_plating'],
        // A fitted weapon keeps the bot on the deploy branch rather than trying
        // to refit an empty loadout (AH-0MXBCFE36007SV9C).
        activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
      },
    };
    expect(cheapestSeededUnlock(owned)).toBeNull();
    expect(decideHangarAction(owned).kind).toBe('deployFromHangar');
  });

  it('never picks an entry gated behind a later ring', () => {
    const payload = richPayload();
    const gated: readonly HangarEntry[] = [
      {
        id: 'ring-two-only',
        kind: 'modifier',
        name: 'Locked',
        description: 'ring 2 only',
        price: { minerals: 1, cores: 0 },
        minRing: 2,
        starter: false,
        effect: { kind: 'defence', rating: 1 },
      },
    ];
    expect(cheapestSeededUnlock(payload, { catalogue: gated })).toBeNull();
  });
});

// ── The seeded replay is re-baselined for the price ladder ──────────────────
//
// Parent AH-0MWWGFDE1001FW4J's price ladder (AH-0MWWMIKCA0068VOT) promotes the
// eleven derived weapons to purchasable rows. Ten of the eleven are alone in
// their shopping tier, but `rapid` (110 minerals + 2 cores = weight 310) lands
// **exactly on** `anti_maw_plating` (110 + 2 = 310) — a tier that held one
// entry before the ladder. `cheapestSeededUnlock` picks inside the cheapest
// tier from the war seed, so the attract demo's ring-1 shopping now forks at
// that tier by seed instead of always taking the modifier. These specs pin the
// re-baselined replay (AH-0MWWMIMI6000JZN7): the whole purchase sequence, the
// deterministic per-seed fork and both sides of it staying reachable.
describe('the seeded traversal replay after the price ladder (AH-0MWWMIMI6000JZN7)', () => {
  /**
   * A fresh ring-1 war with a deliberately fat wallet, the legacy starter
   * pinned (so the per-war starter draw cannot mask the ranking) and nothing
   * owned beyond it — the attract demo's own starting point.
   */
  function freshRichWar(seed: number): HangarWarPayload {
    const base = createDefaultPayload(seed);
    return {
      ...base,
      hangar: {
        ...base.hangar,
        bankedMinerals: 5000,
        bankedCores: 50,
        starterWeaponId: STARTER_WEAPON_ID,
        unlockedHulls: ['hull-1'],
        unlockedWeapons: [STARTER_WEAPON_ID],
        ownedModifiers: [],
        activeLoadout: { startingWeapons: [], modifiers: [] },
      },
    };
  }

  /** The bot's ring-1 shopping sequence, bought through the real path. */
  function seededShoppingSequence(seed: number): string[] {
    let hangar = freshRichWar(seed).hangar;
    const sequence: string[] = [];
    for (let turn = 0; turn < 20; turn += 1) {
      const next = cheapestSeededUnlock({ ...freshRichWar(seed), hangar });
      if (next === null) break;
      const bought = buy(hangar, next, { ringIndex: 1 });
      expect(bought.ok, `turn ${turn + 1}: ${next.id}`).toBe(true);
      sequence.push(next.id);
      hangar = bought.hangar;
    }
    return sequence;
  }

  it('buys the ring-1 ladder in the re-baselined order', () => {
    // Seed 1, in salvage weight: hardened_plating 180 → dual 200 →
    // wave_laser 220 → rear_guard 230 → shard_swarm 240 → cluster 260 →
    // ricochet 290 → anti_maw_plating 310 → rapid 310 → heavy_slug 350 →
    // hull-2 520. Before the ladder `rapid`, `rear_guard`, `shard_swarm` and
    // `heavy_slug` were grant-only, so the same fresh war bought
    // hardened_plating → wave_laser → cluster → ricochet → anti_maw_plating →
    // hull-2; `dual` (200) now pre-empts `wave_laser` (220) as the second
    // purchase and the four new rows slot in by weight.
    expect(seededShoppingSequence(1)).toEqual([
      'hardened_plating',
      'dual',
      'wave_laser',
      'rear_guard',
      'shard_swarm',
      'cluster',
      'ricochet',
      'anti_maw_plating',
      'rapid',
      'heavy_slug',
      'hull-2',
    ]);
  });

  it("forks inside the ladder's new 310 tier, deterministically per war seed", () => {
    let bought: string[] | null = null;
    const tierOrders = new Set<string>();
    for (let seed = 1; seed <= 12; seed += 1) {
      const sequence = seededShoppingSequence(seed);
      // The same war replays identically — the rule is seeded, not random.
      expect(seededShoppingSequence(seed)).toEqual(sequence);
      // Only the tie's order moves by seed: the same entries are bought.
      bought ??= [...sequence].sort();
      expect([...sequence].sort()).toEqual(bought);

      const rapid = sequence.indexOf('rapid');
      const plating = sequence.indexOf('anti_maw_plating');
      expect(plating).toBeGreaterThanOrEqual(0);
      // Adjacent purchases, so the fork really is inside one price tier.
      expect(Math.abs(rapid - plating)).toBe(1);
      tierOrders.add(rapid < plating ? 'rapid-first' : 'anti_maw_plating-first');
    }
    // Both sides of the tie are reachable, so the fork is live rather than a
    // single-entry tier that merely happens to sit at weight 310.
    expect(tierOrders).toEqual(
      new Set(['anti_maw_plating-first', 'rapid-first']),
    );
    // The two picks really are the same weight, which is what makes the fork
    // the ladder's doing rather than a price difference.
    expect(
      ['anti_maw_plating', 'rapid'].map((id) =>
        purchaseWeight(HANGAR_CATALOGUE.find((entry) => entry.id === id)!.price),
      ),
    ).toEqual([310, 310]);
  });
});

describe('the between-sortie report decision is removed (AH-0MWEXHODJ0067PSJ)', () => {
  it('no longer exposes a report decision (the map owns the landing)', async () => {
    // The removed decision stays removed: the module exports no
    // `decideReportAction`, and a `defenceReport` screen falls through to the
    // menu fallback rather than a report-specific hop.
    const mod = (await import('./hangarWarTraversal')) as Record<string, unknown>;
    expect('decideReportAction' in mod).toBe(false);
    // A leftover `defenceReport` screen behaves like the menu fallback, never
    // a report-specific hop.
    expect(
      decideTraversalAction(
        'defenceReport' as unknown as 'menu',
        ringOnePayload(),
      ),
    ).toEqual({ kind: 'openMap' });
  });
});

describe('decideTraversalAction — one dispatch, no stalling', () => {
  // A legacy starter-kit war owns and equips `spread`, so the hangar branch
  // deploys rather than refitting an empty loadout (AH-0MXBCFE36007SV9C).
  const base = ringOnePayload();
  const payload: HangarWarPayload = {
    ...base,
    hangar: {
      ...base.hangar,
      unlockedWeapons: ['spread'],
      starterWeaponId: 'spread',
      activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
    },
  };
  const actionable: ReadonlyArray<HangarWarTraversalAction['kind']> = [
    'openMap',
    'deploy',
    'openHangar',
    'continueToMap',
    'buy',
    'deployFromHangar',
  ];

  it.each(['menu', 'map', 'deployment', 'hangar'] as const)(
    'always names an actionable step on the %s screen',
    (screen) => {
      const action = decideTraversalAction(screen, payload);
      expect(actionable).toContain(action.kind);
    },
  );

  it('never returns a wait/idle outcome (the never-stalls contract)', () => {
    const screens = ['menu', 'map', 'deployment', 'hangar'] as const;
    for (const screen of screens) {
      const action = decideTraversalAction(screen, payload);
      expect(Object.keys(action)).not.toContain('wait');
      expect(JSON.stringify(action)).not.toMatch(/wait|idle|noop|stall/i);
    }
  });

  it('treats an unknown screen like the menu (a mis-wired screen still advances)', () => {
    expect(
      decideTraversalAction(
        'not-a-screen' as unknown as 'menu',
        payload,
      ),
    ).toEqual({ kind: 'openMap' });
  });

  it('leaves the payload untouched', () => {
    const before = JSON.parse(JSON.stringify(payload));
    decideTraversalAction('map', payload);
    decideTraversalAction('hangar', payload);
    expect(payload).toEqual(before);
  });

  it('is deterministic for the same payload', () => {
    expect(decideTraversalAction('hangar', payload)).toEqual(
      decideTraversalAction('hangar', payload),
    );
  });

  it('the shipped catalogue has a cheapest unlock the bot can actually buy', () => {
    // Guards the demo against a catalogue change that leaves nothing to buy
    // (which would still terminate, but silently stop demonstrating the shop).
    expect(cheapestSeededUnlock(richPayload())).not.toBeNull();
    expect(HANGAR_CATALOGUE.length).toBeGreaterThan(0);
  });
});

// ── Power-ups are kept out of the bot's choice (AH-0MWKXQ073003ULDX) ────────
//
// Parent AH-0MWKT12BT001106T assumption A1: the attract/traversal bot keeps its
// pre-power-up purchase kinds, so demo decisions, seeded replays and the pinned
// ring-timing magic numbers stay put. One documented helper
// (`isBotPurchaseCandidate`) gates **both** bot consumers
// (`cheapestUsefulUnlock` and `cheapestSeededUnlock`); the unlock-pace *report*
// still measures the new entries because it is not the bot's choice.
describe("power-ups never enter the bot's shopping", () => {
  it('excludes the power-up kind through the one documented helper', () => {
    const powerUps = HANGAR_CATALOGUE.filter((entry) => entry.kind === 'power-up');
    expect(powerUps.length).toBeGreaterThan(0);
    for (const entry of powerUps) {
      expect(isBotPurchaseCandidate(entry), entry.id).toBe(false);
    }
    // Every non-power-up, **non-free** kind stays a bot candidate, so the rule
    // only ever narrows the new kind (and the zero-price exclusion below) and
    // cannot silently un-buy an existing unlock.
    for (const entry of HANGAR_CATALOGUE.filter(
      (item) => item.kind !== 'power-up' && !isZeroPriceEntry(item),
    )) {
      expect(isBotPurchaseCandidate(entry), entry.id).toBe(true);
    }
  });

  it('excludes free (zero-price) entries through the same helper', () => {
    // Since a fresh war is granted no free slot weapon (AH-0MXBCFE36007SV9C)
    // and `spread` is priced like its siblings (AH-0MXBCFMZE008TDVZ), the
    // remaining zero-price entries are starter/grant-only kinds. The helper
    // must still exclude them, so a free entry can never become the bot's
    // cheapest useful unlock.
    const freeEntries = HANGAR_CATALOGUE.filter(isZeroPriceEntry);
    expect(freeEntries.length).toBeGreaterThan(0);
    for (const entry of freeEntries) {
      expect(isBotPurchaseCandidate(entry), entry.id).toBe(false);
    }
  });

  it('still buys a non-power-up even when a power-up is the cheapest entry', () => {
    const shippedPowerUp = HANGAR_CATALOGUE.find(
      (entry) => entry.kind === 'power-up',
    )!;
    // A power-up priced at almost nothing would win the cheapest-unlock rule
    // outright; the exclusion must keep it out of both bot answers.
    const cheapPowerUp = {
      ...shippedPowerUp,
      id: 'cheap-power-up',
      name: 'Cheap Power-Up',
      price: { minerals: 1, cores: 0 },
      minRing: 1,
    } as HangarEntry;
    const catalogue = [
      ...HANGAR_CATALOGUE.filter((entry) => entry.kind !== 'power-up'),
      cheapPowerUp,
    ];
    const payload = richPayload();

    const seeded = cheapestSeededUnlock(payload, { catalogue });
    const useful = cheapestUsefulUnlock(payload.hangar, { ringIndex: 1 }, catalogue);

    expect(seeded).not.toBeNull();
    expect(useful).not.toBeNull();
    // The bot buys a real weapon/hull/modifier, never the cheaper power-up.
    expect(seeded!.kind).not.toBe('power-up');
    expect(useful!.kind).not.toBe('power-up');
    expect(seeded!.id).not.toBe('cheap-power-up');
    expect(useful!.id).not.toBe('cheap-power-up');
  });
});

describe('decideHangarAction — re-fits a plan-owned weapon after a sortie (AC7)', () => {
  /** A consumed sortie: the starter is owned, the plan survives, loadout empty. */
  function consumedPlanPayload(): HangarWarPayload {
    const base = createDefaultPayload(123456789);
    return {
      ...base,
      hangar: {
        ...base.hangar,
        unlockedWeapons: ['spread'],
        starterWeaponId: 'spread',
        ownedPlans: { weapons: ['wave_laser'], powerUps: [] },
        activeLoadout: { startingWeapons: [], modifiers: [] },
        bankedMinerals: 500,
        bankedCores: 0,
      },
    };
  }

  /** The plan-owned weapon under test (its plan is 120 minerals → 60 to fit). */
  function laser(): HangarEntry {
    const entry = findHangarEntry('wave_laser');
    if (entry === null) throw new Error('wave_laser is not in the catalogue');
    return entry;
  }

  it('re-equips the cheapest affordable plan-owned weapon before deploying', () => {
    const action = decideHangarAction(consumedPlanPayload(), {
      catalogue: [laser()],
    });
    expect(action).toEqual({ kind: 're-equip', weaponId: 'wave_laser' });
  });

  it('deploys once the re-fit has fitted a weapon', () => {
    const payload = consumedPlanPayload();
    const equipped = equipWeapon(payload.hangar, laser(), { ringIndex: 1 });
    expect(equipped.ok).toBe(true);
    const next: HangarWarPayload = { ...payload, hangar: equipped.hangar };

    const action = decideHangarAction(next, { catalogue: [laser()] });
    expect(action.kind).toBe('deployFromHangar');
    if (action.kind !== 'deployFromHangar') return;
    expect(action.loadout.startingWeapons).toContain('wave_laser');
  });

  it('does not re-equip when the fleet cannot afford the build', () => {
    const payload = consumedPlanPayload();
    payload.hangar.bankedMinerals = 10;
    expect(decideHangarAction(payload, { catalogue: [laser()] }).kind).toBe(
      'deployFromHangar',
    );
  });

  it('is deterministic for the same payload', () => {
    const payload = consumedPlanPayload();
    const first = decideHangarAction(payload, { catalogue: [laser()] });
    const second = decideHangarAction(payload, { catalogue: [laser()] });
    expect(second).toEqual(first);
  });
});
