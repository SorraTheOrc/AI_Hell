/**
 * Evolution rows on the hangar screen and through the screen's purchase
 * updater (AH-0MX4WTJVP009TPT5 AC2/AC5/AC6).
 *
 * The screen is a pure row model over the catalogue + economy, so these tests
 * pin the *presentation* contract the producer asked for: a disabled evolution
 * row names the missing half and the level it needs, a buyable one buys exactly
 * the authored price, and an owned one renders as owned.
 */

import { describe, expect, it } from 'vitest';

import { HANGAR_CATALOGUE } from '../../data/hangarCatalogue';
import { purchaseHangarEntry, buildHangarUnlockRows } from './hangarScreen';
import { createDefaultPayload } from '../../core/hangarWar/hangarWarStore';
import { findHangarEntry } from '../../core/hangarWar/hangarEconomy';
import type { HangarState, HangarWarPayload } from '../../core/hangarWar/types';
import { EVOLUTION_MIN_HALF_LEVEL } from '../../utils/weaponEvolutions';

/** A ring-2 payload with the given hangar overrides (purchase-ready). */
function payloadWith(overrides: Partial<HangarState> = {}): HangarWarPayload {
  const payload = createDefaultPayload(7);
  payload.ring.ringIndex = 2;
  payload.hangar = {
    ...payload.hangar,
    bankedMinerals: 10_000,
    bankedCores: 100,
    activeLoadout: { startingWeapons: [], modifiers: [] },
    ...overrides,
  };
  return payload;
}

/** Both Chain Ricochet halves owned at `level`. */
function chainHalves(level: number): Partial<HangarState> {
  return {
    unlockedWeapons: ['ricochet', 'arc'],
    weaponLevels: [
      { id: 'ricochet', level },
      { id: 'arc', level },
    ],
  };
}

describe('evolution rows on the hangar screen (AH-0MX4WTJVP009TPT5)', () => {
  it('names the missing prerequisite instead of a bare locked row (AC2)', () => {
    const rows = buildHangarUnlockRows(
      payloadWith({ unlockedWeapons: ['ricochet'] }),
    );
    const row = rows.find((candidate) => candidate.id === 'chain_ricochet');

    expect(row, 'chain_ricochet row').toBeDefined();
    expect(row!.kind).toBe('evolution');
    expect(row!.state).toBe('prerequisite');
    expect(row!.actionable).toBe(false);
    // Both halves are named: `arc` is unowned and `ricochet` is below the gate.
    expect(row!.actionLabel).toBe(
      `NEED ricochet LV ${EVOLUTION_MIN_HALF_LEVEL} + arc LV ${EVOLUTION_MIN_HALF_LEVEL}`,
    );
    expect(row!.label).toContain('NEED');
  });

  it('is buyable at the threshold and prices the authored amount (AC2/AC6)', () => {
    const rows = buildHangarUnlockRows(
      payloadWith(chainHalves(EVOLUTION_MIN_HALF_LEVEL)),
    );
    const row = rows.find((candidate) => candidate.id === 'chain_ricochet')!;
    const authored = findHangarEntry('chain_ricochet')!;

    expect(row.state).toBe('buyable');
    expect(row.actionable).toBe(true);
    expect(row.priceLabel).toBe(
      `${authored.price.minerals} min · ${authored.price.cores} cores`,
    );
    expect(row.actionLabel).toBe('BUY');
  });

  it('keeps the ring gate first and never marks a gated fusion actionable', () => {
    const payload = payloadWith(chainHalves(EVOLUTION_MIN_HALF_LEVEL));
    payload.ring.ringIndex = 1;
    const row = buildHangarUnlockRows(payload).find(
      (candidate) => candidate.id === 'chain_ricochet',
    )!;

    expect(row.state).toBe('gated');
    expect(row.actionLabel).toBe('RING 2');
    expect(row.actionable).toBe(false);
  });

  it('renders a bought evolution as OWNED', () => {
    const row = buildHangarUnlockRows(
      payloadWith({
        ...chainHalves(EVOLUTION_MIN_HALF_LEVEL),
        unlockedEvolutions: ['chain_ricochet'],
      }),
    ).find((candidate) => candidate.id === 'chain_ricochet')!;

    expect(row.state).toBe('owned');
    expect(row.actionLabel).toBe('OWNED');
    expect(row.actionable).toBe(false);
  });

  it('buys through the screen updater and records the purchase (AC5)', () => {
    const before = payloadWith(chainHalves(EVOLUTION_MIN_HALF_LEVEL));
    const result = purchaseHangarEntry(before, 'chain_ricochet');

    expect(result.ok).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.payload.hangar.unlockedEvolutions).toEqual([
      'chain_ricochet',
    ]);
    // The spend and the unlock land in one payload; the input is untouched.
    expect(before.hangar.unlockedEvolutions).toEqual([]);
    expect(result.payload.hangar.bankedMinerals).toBeLessThan(
      before.hangar.bankedMinerals,
    );
    // Buying a fusion arms nothing in the loadout.
    expect(result.payload.hangar.activeLoadout.startingWeapons).toEqual([]);
  });

  it('refuses a gated purchase through the updater, changing nothing', () => {
    const before = payloadWith({ unlockedWeapons: ['ricochet'] });
    const result = purchaseHangarEntry(before, 'chain_ricochet');

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('prerequisite');
    expect(result.payload.hangar.unlockedEvolutions).toEqual([]);
    expect(result.payload.hangar.bankedMinerals).toBe(
      before.hangar.bankedMinerals,
    );
  });

  it('offers one row per authored pairing and no hand-written extras', () => {
    const ids = buildHangarUnlockRows(payloadWith())
      .filter((row) => row.kind === 'evolution')
      .map((row) => row.id)
      .sort();
    const catalogueIds = HANGAR_CATALOGUE
      .filter((entry) => entry.kind === 'evolution')
      .map((entry) => entry.id)
      .sort();

    expect(ids).toEqual(catalogueIds);
  });
});
