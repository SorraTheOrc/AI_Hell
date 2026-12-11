import { describe, it, expect } from 'vitest';

import {
  EffectsRegistry,
  P8_LIVES_START,
  P9_MAGNET_DURATION,
  P10_SCOOP_DURATION,
  magnetRadius,
  selectAutoDefence,
  type AutoDefenceChoice,
  MAGNET_ATTRACTION_SPEED,
  MAGNET_RADIUS_BASE_MULTIPLIER,
  MAGNET_RADIUS_PER_STACK,
} from './effects';
import {
  POWER_UP_LIVES_START,
  PowerUpLevelStore,
  isConsumablePowerUpId,
  resolvePowerUpAtLevel,
  resolveTemporaryWindow,
} from './powerUpLevels';
import { POWER_UP_CATALOGUE, type PowerUpId } from './types';
import { grantPermanentPowerUp } from './choiceReward';
import { DEFAULT_BPM, beatPeriodMs } from '../utils/beat';
import { resolveCountdownSweep } from '../ui/hudCountdown';
import { createSeededRng } from '../core/rng';
import { PHASE_DURATION, PHASE_REARM_COOLDOWN, MAX_SPEED, SHIP_SIZE } from '../core/constants';
import {
  activateEffectAtUpgradeLevel,
  createEffectRegistry,
} from '../test/powerUpEffectFixtures';

/** Resolved Speed Boost speed multiplier at the given upgrade level. */
function p5Multiplier(upgradeLevel: number): number {
  return resolvePowerUpAtLevel('speed_boost', upgradeLevel).speedMultiplier!;
}

// ── AC1 — single run-scoped level store ──────────────────────────────

describe('single run-scoped level store (AC1)', () => {
  it('consumes an injected store: applyCollect advances it by exactly one', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    expect(store.getLevel('speed_boost')).toBe(0);
    reg.applyCollect('speed_boost');
    expect(store.getLevel('speed_boost')).toBe(1);
    reg.applyCollect('speed_boost');
    expect(store.getLevel('speed_boost')).toBe(2);
  });

  it('setStore rebinds to a different store instance', () => {
    const reg = new EffectsRegistry();
    const store = new PowerUpLevelStore();
    reg.setStore(store);
    reg.applyCollect('shield');
    expect(store.getLevel('shield')).toBe(1);
  });

  it('setStoreResolver picks up the current store dynamically (respawn-safe)', () => {
    const reg = new EffectsRegistry();
    let store = new PowerUpLevelStore();
    reg.setStoreResolver(() => store);
    reg.applyCollect('speed_boost');
    expect(store.getLevel('speed_boost')).toBe(1);

    // A new store (e.g. a respawned player) is consumed without re-wiring.
    store = new PowerUpLevelStore();
    reg.applyCollect('speed_boost');
    expect(store.getLevel('speed_boost')).toBe(1);
  });

  it('falls back to the private store when the resolver yields null', () => {
    const reg = new EffectsRegistry();
    reg.setStoreResolver(() => null);
    reg.applyCollect('speed_boost');
    // No injected store is available; the registry's own store still works.
    expect(reg.isActive('speed_boost')).toBe(true);
  });

  it('a hold-full power-up reward raises the level by exactly one (no double-count)', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    store.collect('speed_boost'); // field pickup → level 1
    reg.applyCollect('speed_boost', true); // hold-full reward → level 2
    expect(store.getLevel('speed_boost')).toBe(2);
  });

  it('the temporary level reverts when a timed activation expires (AC6)', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('speed_boost');
    expect(store.getEffectiveLevel('speed_boost')).toBe(1);
    reg.tick(1000);
    expect(reg.isActive('speed_boost')).toBe(false);
    // Field-pickup-only: the temporary level is removed on expiry (AC1).
    expect(store.getEffectiveLevel('speed_boost')).toBe(0);
    expect(store.getTempStacks('speed_boost')).toBe(0);
  });
});

// ── AC2 — resolved stats replace raw constants ───────────────────────

describe('resolved stats replace raw constants (AC2)', () => {
  it('P5 fire-rate multiplier is the level-resolved value while active, 1 otherwise', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    expect(reg.fireRateMultiplier()).toBe(1);
    reg.applyCollect('speed_boost');
    expect(reg.fireRateMultiplier()).toBeCloseTo(p5Multiplier(0), 10);
    // A level-up strengthens the live effect (resolved-live).
    reg.applyCollect('speed_boost');
    expect(reg.fireRateMultiplier()).toBeCloseTo(p5Multiplier(1), 10);
    expect(reg.fireRateMultiplier()).toBeGreaterThan(p5Multiplier(0));
  });

  it('fireRateMultiplier is the single authority for the P5 value', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('speed_boost');
    expect(reg.fireRateMultiplier()).toBeCloseTo(p5Multiplier(0), 10);
  });

  it('P3 pickup grants exactly one charge, clamped at the level-resolved cap', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('shield');
    // A field pickup grants exactly one charge (clamped at the level cap),
    // never a timed bubble (parent AH-0MVUVSW4J0009QUW AC1).
    expect(reg.consumableCharges('shield')).toBe(1);
    expect(reg.remaining('shield')).toBeUndefined();
    expect(reg.isShielded).toBe(true);

    // The level-resolved cap grows with level — a second collection before
    // the level window expires clamps the pool to the new cap.
    reg.applyCollect('shield');
    expect(reg.consumableCharges('shield')).toBe(
      resolvePowerUpAtLevel('shield', 1).shieldAbsorptions!,
    );
  });

  it('P5 duration is resolved from the catalogue and grows with level', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('speed_boost');
    const base = resolvePowerUpAtLevel('speed_boost', 0).speedDuration!;
    expect(reg.remaining('speed_boost')).toBeCloseTo(base, 10);
    expect(base).toBe(10);

    reg.applyCollect('speed_boost');
    const upgraded = resolvePowerUpAtLevel('speed_boost', 1).speedDuration!;
    expect(reg.remaining('speed_boost')).toBeCloseTo(upgraded, 10);
    expect(upgraded).toBeGreaterThan(base);
  });

  it('P6 phase duration is resolved from the catalogue', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('phase_shift');
    reg.updateDanger(true, 0.016);
    expect(reg.remaining('phase_shift')).toBeCloseTo(
      resolvePowerUpAtLevel('phase_shift', 0).phaseDuration!,
      10,
    );
  });

  it('P7 arrival phase duration is resolved from the catalogue', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('teleport');
    reg.consumeTeleport();
    expect(reg.remaining('phase_shift')).toBeCloseTo(
      resolvePowerUpAtLevel('teleport', 0).teleportPhaseDuration!,
      10,
    );
  });

  it('P9/P10 field-pickup durations stay the documented non-levelled constant', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('magnet');
    reg.applyCollect('mineral_scoop');
    expect(reg.remaining('magnet')).toBeCloseTo(P9_MAGNET_DURATION, 10);
    expect(reg.remaining('mineral_scoop')).toBeCloseTo(P10_SCOOP_DURATION, 10);
    // Levelling Magnet does not change its timed field window.
    reg.applyCollect('magnet');
    expect(reg.remaining('magnet')).toBeCloseTo(P9_MAGNET_DURATION, 10);
  });
});

// ── AC3 — stack/charge/lives reconciliation ──────────────────────────

describe('P8 lives derived from the level model (AC3)', () => {
  it('starts at the store start and adds the level-resolved life gain', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    expect(reg.lives()).toBe(P8_LIVES_START);
    expect(P8_LIVES_START).toBe(POWER_UP_LIVES_START);
    reg.applyCollect('extra_life');
    expect(reg.lives()).toBe(store.lives());
    expect(reg.lives()).toBe(4);
  });

  it('caps lives at the level-derived cap of 5', () => {
    const reg = new EffectsRegistry();
    for (let i = 0; i < 10; i++) reg.applyCollect('extra_life');
    expect(reg.lives()).toBe(5);
  });

  it('setLives drives the shared store directly, clamped to [0, cap]', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.setLives(2);
    expect(reg.lives()).toBe(2);
    expect(store.lives()).toBe(2);
    reg.setLives(0);
    expect(reg.lives()).toBe(0);
    reg.setLives(-5);
    expect(reg.lives()).toBe(0);
    reg.setLives(99);
    expect(reg.lives()).toBe(5);
  });
});

describe('P9 Magnet hybrid (AC3)', () => {
  it('a field pickup levels P9, opens the timed effect and adds no stack', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    expect(reg.isMagnetActive()).toBe(false);

    reg.applyCollect('magnet');

    expect(store.getLevel('magnet')).toBe(1);
    expect(reg.isMagnetActive()).toBe(true);
    expect(reg.remaining('magnet')).toBeCloseTo(P9_MAGNET_DURATION, 5);
    expect(reg.magnetStacks()).toBe(0); // refresh-only, never stacking
  });

  it('re-collecting refreshes the timer and levels up, still no stacks', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('magnet');
    reg.tick(10);
    expect(reg.remaining('magnet')).toBeCloseTo(5, 3);

    reg.applyCollect('magnet'); // refresh + level 2
    expect(reg.remaining('magnet')).toBeCloseTo(15, 5);
    expect(reg.magnetStacks()).toBe(0);
    expect(store.getLevel('magnet')).toBe(2);
  });

  it('the hold-full reward adds permanent stacks, capped at the level cap', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    for (let i = 0; i < 8; i++) reg.applyCollect('magnet', true);

    expect(reg.magnetStacks()).toBe(5);
    expect(store.magnetStacks()).toBe(5);
    expect(reg.isMagnetActive()).toBe(true); // permanent path is active
    reg.tick(1000);
    expect(reg.magnetStacks()).toBe(5);
  });

  it('magnetEffectStacks() drives the shared radius curve for both paths', () => {
    const reg = new EffectsRegistry();
    expect(reg.magnetEffectStacks()).toBe(0); // inactive → no pull

    reg.applyCollect('magnet'); // timed → one stack's worth of pull
    expect(reg.magnetEffectStacks()).toBe(1);

    reg.applyCollect('magnet', true); // permanent stack → overrides to real stacks
    expect(reg.magnetEffectStacks()).toBe(1);
    reg.applyCollect('magnet', true);
    expect(reg.magnetEffectStacks()).toBe(2);
  });

  it('activeEffects() surfaces the timed row and the permanent stack row (never x0)', () => {
    const reg = new EffectsRegistry();
    expect(reg.activeEffects().filter((e) => e.id === 'magnet')).toHaveLength(0);

    reg.applyCollect('magnet');
    const timed = reg.activeEffects().find((e) => e.id === 'magnet');
    expect(timed?.type).toBe('magnet');
    expect(timed?.remaining).toBeCloseTo(15, 5);
    expect(timed?.stacks).toBeUndefined();

    reg.applyCollect('magnet', true);
    reg.applyCollect('magnet', true);
    const stacked = reg.activeEffects().filter((e) => e.id === 'magnet');
    expect(stacked).toHaveLength(2);
    const stackRow = stacked.find((e) => e.stacks !== undefined);
    expect(stackRow?.stacks).toBe(2);
    expect(stacked.some((e) => e.stacks === 0)).toBe(false);
  });

  it('reset() clears both the timed effect and the permanent stacks', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('magnet');
    reg.applyCollect('magnet', true);
    reg.applyCollect('magnet', true);

    reg.reset();

    expect(reg.isMagnetActive()).toBe(false);
    expect(reg.magnetStacks()).toBe(0);
    expect(reg.magnetEffectStacks()).toBe(0);
    expect(store.getLevel('magnet')).toBe(0);
    expect(reg.activeEffects().some((e) => e.id === 'magnet')).toBe(false);
  });
});

describe('P10 Mineral Scoop hybrid (AC3)', () => {
  it('a field pickup levels P10, opens the timed effect and adds no stack', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    expect(reg.isScoopActive()).toBe(false);

    reg.applyCollect('mineral_scoop');

    expect(store.getLevel('mineral_scoop')).toBe(1);
    expect(reg.isScoopActive()).toBe(true);
    expect(reg.remaining('mineral_scoop')).toBeCloseTo(P10_SCOOP_DURATION, 5);
    expect(reg.scoopStacks()).toBe(0); // refresh-only, never stacking
  });

  it('the hold-full reward adds permanent stacks, capped at the level cap', () => {
    const reg = new EffectsRegistry();
    for (let i = 0; i < 8; i++) reg.applyCollect('mineral_scoop', true);

    expect(reg.scoopStacks()).toBe(5);
    expect(reg.isScoopActive()).toBe(false); // permanent path is not timed
    reg.tick(1000);
    expect(reg.scoopStacks()).toBe(5);
  });

  it('scoopEffectStacks() drives the shared radius curve for both paths', () => {
    const reg = new EffectsRegistry();
    expect(reg.scoopEffectStacks()).toBe(0); // inactive → no pull

    reg.applyCollect('mineral_scoop'); // timed → one stack's worth of pull
    expect(reg.scoopEffectStacks()).toBe(1);

    reg.applyCollect('mineral_scoop', true); // permanent stack → overrides to real stacks
    expect(reg.scoopEffectStacks()).toBe(1);
    reg.applyCollect('mineral_scoop', true);
    expect(reg.scoopEffectStacks()).toBe(2);
  });

  it('reset() clears both the timed effect and the permanent stacks', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('mineral_scoop');
    reg.applyCollect('mineral_scoop', true);
    reg.applyCollect('mineral_scoop', true);

    reg.reset();

    expect(reg.isScoopActive()).toBe(false);
    expect(reg.scoopStacks()).toBe(0);
    expect(reg.scoopEffectStacks()).toBe(0);
    expect(store.getLevel('mineral_scoop')).toBe(0);
    expect(reg.activeEffects().some((e) => e.id === 'mineral_scoop')).toBe(false);
  });
});

// ── AC6 — timing / reset semantics ───────────────────────────────────

describe('timing and reset semantics (AC6)', () => {
  it('a temporary level-up is removed when the active effect expires', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('speed_boost'); // temporary level 1
    reg.tick(1);
    reg.applyCollect('speed_boost'); // temporary level 2, refreshes timer
    expect(reg.fireRateMultiplier()).toBeCloseTo(p5Multiplier(1), 10);
    reg.tick(1000);
    expect(reg.isActive('speed_boost')).toBe(false);
    expect(store.getEffectiveLevel('speed_boost')).toBe(0); // temporary level gone
  });

  it('reset() clears the level store and the registry timing state together', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('speed_boost');
    reg.applyCollect('shield');
    reg.applyWeapon('spread');
    expect(store.getLevel('speed_boost')).toBe(1);

    reg.reset();

    expect(store.getLevel('speed_boost')).toBe(0);
    expect(store.getLevel('shield')).toBe(0);
    expect(reg.isActive('speed_boost')).toBe(false);
    expect(reg.isActive('shield')).toBe(false);
    expect(reg.activeWeapons()).toHaveLength(0);
  });
});

// ── Shield ────────────────────────────────────────────────────────

describe('P3 Shield: level-resolved bubble, absorbs one hit, refresh on re-collect', () => {
  it('is shielded while active, blocks one hit then pops at level 0', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('shield');
    expect(reg.isShielded).toBe(true);
    expect(reg.isHitImmune).toBe(true);
    expect(reg.tryAbsorbShield()).toBe(true); // absorbs first hit
    expect(reg.isShielded).toBe(false); // popped
    expect(reg.tryAbsorbShield()).toBe(false); // no shield left
  });

  it('holds the granted charge across the level-window TTL (no clawback)', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('shield');
    // The pickup opens no effect window; the level window only reverts the
    // temporary stack at its TTL, and the granted charge is never clawed
    // back (parent AH-0MVUVSW4J0009QUW AC6).
    const ttl = reg.powerUpTemporaryRemaining('shield')!;
    reg.tick(ttl + 0.1);
    expect(reg.isShielded).toBe(true); // charge still held
    expect(reg.consumableCharges('shield')).toBe(1);
    expect(reg.powerUpTemporaryRemaining('shield')).toBeUndefined();
    expect(reg.tryAbsorbShield()).toBe(true);
    expect(reg.isShielded).toBe(false);
  });

  it('re-collects a second charge (total clamped at the level-resolved cap)', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('shield'); // base window
    // Re-collect before expiry is a level-up: the pool gains one more charge,
    // clamped at the new level's cap (never a bubble refresh).
    reg.applyCollect('shield');
    expect(reg.consumableCharges('shield')).toBe(
      resolvePowerUpAtLevel('shield', 1).shieldAbsorptions!,
    );
    expect(reg.remaining('shield')).toBeUndefined();
  });
});

// ── Shield multi-hit absorption (AH-0MUVM9RAO004Y3LB) ───────────────────

describe('P3 Shield: multi-hit absorption (AH-0MUVM9RAO004Y3LB)', () => {
  it('absorbs exactly the level-resolved count before popping', () => {
    for (let upgradeLevel = 0; upgradeLevel <= 3; upgradeLevel++) {
      const fixture = createEffectRegistry();
      const stats = activateEffectAtUpgradeLevel(fixture, 'shield', upgradeLevel);
      const expected = stats.shieldAbsorptions!;

      expect(fixture.registry.isShielded).toBe(true);
      expect(fixture.registry.shieldAbsorptionsRemaining()).toBe(expected);

      // Every hit up to (and including) the last is absorbed, and the
      // shield stays active until that final absorb pops it.
      for (let hit = 1; hit <= expected; hit++) {
        expect(fixture.registry.tryAbsorbShield()).toBe(true);
        if (hit < expected) {
          expect(fixture.registry.isShielded).toBe(true);
          expect(fixture.registry.shieldAbsorptionsRemaining()).toBe(
            expected - hit,
          );
        } else {
          expect(fixture.registry.isShielded).toBe(false);
          expect(fixture.registry.shieldAbsorptionsRemaining()).toBe(0);
        }
      }
      // One hit after the last is no longer absorbed.
      expect(fixture.registry.tryAbsorbShield()).toBe(false);
    }
  });

  it('grows the absorptions count with the level (base 1 → cap 3)', () => {
    const base = resolvePowerUpAtLevel('shield', 0).shieldAbsorptions!;
    const upgraded = resolvePowerUpAtLevel('shield', 1).shieldAbsorptions!;
    const capped = resolvePowerUpAtLevel('shield', 1000).shieldAbsorptions!;
    expect(base).toBe(1);
    expect(upgraded).toBeGreaterThan(base);
    expect(capped).toBe(3);
  });

  it('refresh-not-stack: re-collecting resets remaining to the resolved count', () => {
    const fixture = createEffectRegistry();
    activateEffectAtUpgradeLevel(fixture, 'shield', 0);
    expect(fixture.registry.shieldAbsorptionsRemaining()).toBe(1);

    // A second collection is a level-up; the count is refreshed to the
    // level-1 resolved value, never the old count plus the new one.
    fixture.registry.applyCollect('shield');
    const level1 = resolvePowerUpAtLevel('shield', 1).shieldAbsorptions!;
    expect(fixture.registry.shieldAbsorptionsRemaining()).toBe(level1);
    expect(fixture.registry.shieldAbsorptionsRemaining()).not.toBe(1 + level1);
  });

  it('a level-window TTL expiry reverts the temporary level but keeps the charge', () => {
    const fixture = createEffectRegistry();
    activateEffectAtUpgradeLevel(fixture, 'shield', 1);
    expect(fixture.registry.shieldAbsorptionsRemaining()).toBeGreaterThan(0);

    // A levelWindow TTL (not a bubble) expires: the temporary stack reverts,
    // and the granted charges survive untouched (AC6 — no clawback).
    fixture.registry.tick(1000);

    expect(fixture.registry.isShielded).toBe(true);
    expect(fixture.registry.shieldAbsorptionsRemaining()).toBeGreaterThan(0);
    // The upgrade came from field pickups only, so the level reverts.
    expect(fixture.store.getEffectiveLevel('shield')).toBe(0);
    expect(fixture.store.getUpgradeLevel('shield')).toBe(0);
  });

  it('reset() clears the remaining absorptions and the level', () => {
    const fixture = createEffectRegistry();
    activateEffectAtUpgradeLevel(fixture, 'shield', 2);
    fixture.registry.tryAbsorbShield();

    fixture.registry.reset();

    expect(fixture.registry.isShielded).toBe(false);
    expect(fixture.registry.shieldAbsorptionsRemaining()).toBe(0);
    expect(fixture.store.getUpgradeLevel('shield')).toBe(0);
  });

  it('surfaces the remaining charges through the pool accessor and spends on absorb', () => {
    const fixture = createEffectRegistry();
    activateEffectAtUpgradeLevel(fixture, 'shield', 1);

    // The registry's timed map never holds `shield` after a pickup (parent
    // AC1): the armed state and the HUD stack read the pool accessor, not an
    // activeEffects row. A level-window entry is skipped by activeEffects.
    expect(
      fixture.registry.activeEffects().some((e) => e.id === 'shield'),
    ).toBe(false);
    const before = fixture.registry.shieldAbsorptionsRemaining();
    expect(before).toBeGreaterThan(0);

    fixture.registry.tryAbsorbShield();
    expect(fixture.registry.shieldAbsorptionsRemaining()).toBe(before - 1);
  });
});

// ── Bomb ──────────────────────────────────────────────────────────

describe('P4 Bomb: ranged one-shot pickup / permanent periodic (AH-0MUVM9RAO004Y3LB)', () => {
  it('a field pickup queues exactly one pulse and leaves no permanent state', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('bomb');

    expect(reg.isBombPermanent()).toBe(false);
    expect(reg.activeEffects()).toHaveLength(0);
    expect(store.getLevel('bomb')).toBe(1);

    // The queued pulse fires once, then never again.
    expect(reg.updateBomb(0.016)).toBe(true);
    expect(reg.updateBomb(10)).toBe(false);
    expect(reg.updateBomb(10)).toBe(false);
  });

  it('a hold-full reward is permanent: immediate pulse then the resolved interval', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('bomb', true);
    expect(reg.isBombPermanent()).toBe(true);
    expect(
      reg.activeEffects().some((e) => e.id === 'bomb' && e.permanent),
    ).toBe(true);

    const interval = reg.bombInterval();
    expect(interval).toBeCloseTo(
      1 / resolvePowerUpAtLevel('bomb', 0).bombFrequency!,
      10,
    );

    expect(reg.updateBomb(0.016)).toBe(true); // immediate
    expect(reg.updateBomb(interval - 0.1)).toBe(false);
    expect(reg.updateBomb(0.2)).toBe(true); // interval elapsed
  });

  it('resolves bombRange/bombInterval live so a level-up strengthens later pulses', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('bomb');
    const baseRange = reg.bombRange();
    const baseInterval = reg.bombInterval();

    reg.applyCollect('bomb');

    expect(reg.bombRange()).toBeGreaterThan(baseRange);
    expect(reg.bombInterval()).toBeLessThan(baseInterval);
  });

  it('reset() clears the permanent flag and any pending pulse', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('bomb', true);

    reg.reset();

    expect(reg.isBombPermanent()).toBe(false);
    expect(reg.activeEffects().some((e) => e.id === 'bomb')).toBe(false);
    expect(reg.updateBomb(1)).toBe(false);
  });
});

// ── Smart Bomb (AH-0MV1BIWP9003EHRQ) ──────────────────────────────

describe('Smart Bomb: one-shot pickup / permanent periodic (AH-0MV1BIWP9003EHRQ)', () => {
  it('a field pickup queues exactly one pulse and leaves no permanent state', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('smart_bomb');

    expect(reg.isSmartBombPermanent()).toBe(false);
    expect(reg.activeEffects()).toHaveLength(0);
    expect(store.getLevel('smart_bomb')).toBe(1);

    // The queued pulse fires once, then never again.
    expect(reg.updateSmartBomb(0.016)).toBe(true);
    expect(reg.updateSmartBomb(10)).toBe(false);
    expect(reg.updateSmartBomb(10)).toBe(false);
  });

  it('a hold-full reward is permanent: immediate pulse then the resolved interval', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('smart_bomb', true);
    expect(reg.isSmartBombPermanent()).toBe(true);
    expect(
      reg.activeEffects().some((e) => e.id === 'smart_bomb' && e.permanent),
    ).toBe(true);

    const interval = reg.smartBombInterval();
    expect(interval).toBeCloseTo(
      1 / resolvePowerUpAtLevel('smart_bomb', 0).smartBombFrequency!,
      10,
    );

    expect(reg.updateSmartBomb(0.016)).toBe(true); // immediate
    expect(reg.updateSmartBomb(interval - 0.1)).toBe(false);
    expect(reg.updateSmartBomb(0.2)).toBe(true); // interval elapsed
  });

  it('resolves aoeRadius/smartBombDamage/smartBombFrequency live so a level-up strengthens later pulses', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('smart_bomb');
    const base = reg.smartBombAoe();
    const baseInterval = reg.smartBombInterval();

    reg.applyCollect('smart_bomb');

    const levelled = reg.smartBombAoe();
    expect(levelled.radius).toBeGreaterThan(base.radius);
    expect(levelled.damage).toBeGreaterThanOrEqual(base.damage!);
    expect(reg.smartBombInterval()).toBeLessThan(baseInterval);
  });

  it('smartBombAoe() exposes the shared AoEDescriptor shape (damage + clear flags)', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('smart_bomb');

    const aoe = reg.smartBombAoe();
    expect(aoe.trigger).toBe('screenPulse');
    expect(aoe.damagesEnemies).toBe(true);
    expect(aoe.clearsEnemyBullets).toBe(true);
    expect(aoe.damage).toBe(1);
    expect(aoe.radius).toBe(
      resolvePowerUpAtLevel('smart_bomb', 0).aoeRadius,
    );
  });

  // ── Re-balanced schedules (AH-0MV8GPGBL009M0D8) ──
  //
  // The parent re-balance shrinks the pulse to `min(400, 200 × (1 + 0.02 ×
  // level))` px (base 200 = 10× ship size, cap 2× base) and slows the
  // permanent pulse to `max(10, 30 − 2 × level)` s, resolved through the
  // shared effect path (smartBombInterval/smartBombAoe).
  it('pins the re-balanced smart-bomb interval (30 → 10 s) and radius (200 → 400 px) schedules', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);

    // Level 0 (first grant) — the base schedule.
    store.collect('smart_bomb');
    expect(reg.smartBombInterval()).toBeCloseTo(30, 9);
    expect(reg.smartBombAoe().radius).toBe(200);
    expect(reg.smartBombAoe().damage).toBe(1);

    // Upgrade level 1 — interval −2 s (28 s), radius +2 % of base (204 px).
    store.collect('smart_bomb');
    expect(reg.smartBombInterval()).toBeCloseTo(28, 9);
    expect(reg.smartBombAoe().radius).toBe(204);
    expect(reg.smartBombAoe().damage).toBe(2);

    // The interval floors at 10 s from upgrade level 10 (max(10, 30 − 2×level)).
    while (store.getUpgradeLevel('smart_bomb') < 10) store.collect('smart_bomb');
    expect(reg.smartBombInterval()).toBeCloseTo(10, 9);

    // The radius clamps at 2× base (400 px) by upgrade level 50 and holds.
    while (store.getUpgradeLevel('smart_bomb') < 50) store.collect('smart_bomb');
    expect(reg.smartBombAoe().radius).toBe(400);
    expect(reg.smartBombInterval()).toBeCloseTo(10, 9);
    // Damage is unchanged by the re-balance (1 → 3 across levels).
    expect(reg.smartBombAoe().damage).toBe(3);
  });

  it('reset() clears the permanent flag and any pending pulse', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('smart_bomb', true);

    reg.reset();

    expect(reg.isSmartBombPermanent()).toBe(false);
    expect(reg.activeEffects().some((e) => e.id === 'smart_bomb')).toBe(false);
    expect(reg.updateSmartBomb(1)).toBe(false);
  });
});

// ── Force Field reflector (AH-0MV1BIX1W006XF95) ────────────────────

describe('Force Field: absorbed-hit bullet reflector (AH-0MV1BIX1W006XF95)', () => {
  it('a field pickup grants exactly one charge and no effect window', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('force_field');

    expect(reg.isForceFieldActive()).toBe(true);
    expect(reg.forceFieldRemaining()).toBe(1);
    expect(reg.remaining('force_field')).toBeUndefined();
    // The HUD row carries the remaining pool count (parent AC3).
    expect(reg.powerUpLevel('force_field')).toBe(1);
  });

  it('reflects exactly one bullet per granted charge, then stops', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('force_field');
    expect(reg.forceFieldRemaining()).toBe(1);

    expect(reg.tryConsumeForceFieldReflect()).toBe(true);
    // Charge spent: a pickup-only bubble pops (armed means holds a charge).
    expect(reg.forceFieldRemaining()).toBe(0);
    expect(reg.isForceFieldActive()).toBe(false);
    expect(reg.tryConsumeForceFieldReflect()).toBe(false);
  });

  it('never reflects when no field is active', () => {
    const reg = new EffectsRegistry();
    expect(reg.isForceFieldActive()).toBe(false);
    expect(reg.tryConsumeForceFieldReflect()).toBe(false);
  });

  it('re-collecting grants a second charge (clamped at the level cap)', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('force_field');
    // Spend one, then collect again — a second charge lands on the pool.
    expect(reg.tryConsumeForceFieldReflect()).toBe(true);
    reg.applyCollect('force_field');
    expect(reg.isForceFieldActive()).toBe(true);
    expect(reg.forceFieldRemaining()).toBeGreaterThanOrEqual(1);
  });

  it('a level-window TTL expiry keeps the granted charge (no clawback)', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('force_field');

    const ttl = reg.powerUpTemporaryRemaining('force_field')!;
    reg.tick(ttl + 0.1);

    // The level reverts, the granted charge survives and still reflects.
    expect(reg.isForceFieldActive()).toBe(true);
    expect(reg.forceFieldRemaining()).toBe(1);
    expect(reg.tryConsumeForceFieldReflect()).toBe(true);
  });

  it('a permanent reward keeps the bubble up and re-arms as charges return', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('force_field', true);
    expect(reg.isForceFieldActive()).toBe(true);
    // A hold-full reward adds one charge, never a level (parent AC1).
    expect(reg.forceFieldRemaining()).toBe(1);

    // A permanent bubble has nothing to count down, so ticking never expires
    // it, and the unspent charge stays in the pool.
    reg.tick(1000);
    expect(reg.isForceFieldActive()).toBe(true);
    expect(reg.forceFieldRemaining()).toBe(1);

    // Spend it: the bubble stays up but dims (empty pool), then a regenerated
    // charge re-arms it (parent AC3).
    expect(reg.tryConsumeForceFieldReflect()).toBe(true);
    expect(reg.forceFieldRemaining()).toBe(0);
    expect(reg.isForceFieldActive()).toBe(true);
    reg.tick(reg.consumableRechargeRemaining('force_field')! + 0.01);
    expect(reg.forceFieldRemaining()).toBe(1);
  });

  it('exposes the shared reflect radius used by the bubble visual', () => {
    const reg = new EffectsRegistry();
    expect(reg.forceFieldRadius()).toBeGreaterThan(SHIP_SIZE);
  });

  it('reset() clears the reflect window and budget', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('force_field');

    reg.reset();

    expect(reg.isForceFieldActive()).toBe(false);
    expect(reg.forceFieldRemaining()).toBe(0);
    expect(reg.tryConsumeForceFieldReflect()).toBe(false);
  });
});

// ── Mystery UFO: run-scoped level contract (collector-drone epic) ──
//
// The instant mineral+score bounty (AH-0MV1BIXFO006Z1I7) is retired by the
// visible collector-drone epic (AH-0MV9G113S009B37I): a field pickup will
// spawn a visible drone instead of granting a direct hold/score payout, and
// the retired instant-bounty score axis is removed with the level-variable
// feature (AH-0MVBMPZ2C0008VAE), which also anchors the collector-drone
// lifetime/capacity/radius/spawn-interval axes on the shared curve. These tests pin only the **survivor registry
// contract** — run-scoped level advancement, a permanent hold-full path and
// reset semantics — so the suite stays green as the instant path is
// removed. The "no direct payout, one drone spawn" behaviour is asserted by
// the spawn-wiring feature's own tests (AH-0MVBMQ04X0051002) and the shared
// fixtures in `src/test/collectorDroneFixtures.ts`.

describe('Mystery UFO: run-scoped level contract (AH-0MV9G113S009B37I)', () => {
  it('collecting advances the run-scoped level exactly once', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);

    reg.applyCollect('mystery_ufo');

    expect(store.getEffectiveLevel('mystery_ufo')).toBe(1);
  });

  it('leaves no timed effect or stored effect state', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('mystery_ufo');

    expect(reg.isActive('mystery_ufo')).toBe(false);
    expect(reg.remaining('mystery_ufo')).toBeUndefined();
    expect(reg.activeEffects().some((e) => e.id === 'mystery_ufo')).toBe(false);
  });

  it('a hold-full reward is a permanent grant and stacks with field pickups', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);

    // Field pickup → temporary stack only.
    reg.applyCollect('mystery_ufo');
    expect(store.permanentGrants('mystery_ufo')).toBe(0);
    expect(store.getEffectiveLevel('mystery_ufo')).toBe(1);

    // Hold-full reward → one charge and ownership, never a level (parent
    // AH-0MVTQMREN009DSFW AC1).
    reg.applyCollect('mystery_ufo', true);
    expect(store.permanentGrants('mystery_ufo')).toBe(0);
    expect(store.isConsumableOwned('mystery_ufo')).toBe(true);
    expect(store.consumableCharges('mystery_ufo')).toBe(1);
    expect(store.getEffectiveLevel('mystery_ufo')).toBe(1);
  });

  it('reset() clears the run-scoped level', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);

    reg.applyCollect('mystery_ufo');
    expect(store.getEffectiveLevel('mystery_ufo')).toBe(1);

    reg.reset();
    expect(store.getEffectiveLevel('mystery_ufo')).toBe(0);
    expect(store.permanentGrants('mystery_ufo')).toBe(0);
  });

  it('a field pickup queues exactly one collector-drone spawn and no payout (AC1)', () => {
    const reg = new EffectsRegistry();

    expect(reg.consumeMysteryUfoSpawns()).toBe(0);
    reg.applyCollect('mystery_ufo');
    expect(reg.consumeMysteryUfoSpawns()).toBe(1);
    // Drained: a second drain grants nothing, so no pickup is double-spawned.
    expect(reg.consumeMysteryUfoSpawns()).toBe(0);
    // The permanent auto-spawn is only armed by the full-hull reward.
    expect(reg.isMysteryUfoPermanent()).toBe(false);
  });

  it('accumulates one spawn per field pickup before a drain', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('mystery_ufo');
    reg.applyCollect('mystery_ufo');
    expect(reg.consumeMysteryUfoSpawns()).toBe(2);
  });

  it('a hold-full (permanent) reward arms the auto-spawn but queues no one-shot (AC4)', () => {
    const reg = new EffectsRegistry();

    reg.applyCollect('mystery_ufo', true);

    expect(reg.isMysteryUfoPermanent()).toBe(true);
    expect(reg.consumeMysteryUfoSpawns()).toBe(0);
  });

  it('resolves the permanent spawn interval from the shared curve (30 s base, descending)', () => {
    const reg = new EffectsRegistry();

    // Level 0 (unowned) is the curve base: 30 s.
    expect(reg.mysteryUfoSpawnInterval()).toBe(30);
    // The first collection resolves at level 1; the interval descends.
    reg.applyCollect('mystery_ufo');
    expect(reg.mysteryUfoSpawnInterval()).toBe(
      resolvePowerUpAtLevel('mystery_ufo', 1).mysteryUfoSpawnInterval,
    );
    expect(reg.mysteryUfoSpawnInterval()).toBeLessThan(30);
  });

  it('reset() clears the pending spawns and re-disarms the permanent reward', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('mystery_ufo');
    reg.applyCollect('mystery_ufo', true);

    reg.reset();

    expect(reg.consumeMysteryUfoSpawns()).toBe(0);
    expect(reg.isMysteryUfoPermanent()).toBe(false);
  });
});

// ── Phase Shift ───────────────────────────────────────────────────

describe('P6 Phase Shift: charge-based auto-trigger', () => {
  it('collecting P6 stores level-resolved charges and does not phase immediately', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('phase_shift');
    expect(reg.isPhased).toBe(false);
    expect(reg.phaseCharges()).toBe(1);
    expect(reg.isPhasePermanent()).toBe(false);
  });

  it('auto-triggers for the resolved phase duration and consumes a charge', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('phase_shift');

    expect(reg.updateDanger(true, 0.016)).toBe('phase_shift');
    expect(reg.isPhased).toBe(true);
    expect(reg.remaining('phase_shift')).toBeCloseTo(
      resolvePowerUpAtLevel('phase_shift', 0).phaseDuration!,
      10,
    );
    expect(reg.phaseCharges()).toBe(0);
  });

  it('does not trigger without a charge', () => {
    const reg = new EffectsRegistry();
    expect(reg.updateDanger(true, 0.016)).toBeNull();
    expect(reg.isPhased).toBe(false);
  });

  it('does not trigger when not in danger', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('phase_shift');
    expect(reg.updateDanger(false, 0.016)).toBeNull();
    expect(reg.isPhased).toBe(false);
    expect(reg.phaseCharges()).toBe(1);
  });

  it('expires after its duration', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('phase_shift');
    reg.updateDanger(true, 0.016);
    reg.tick(PHASE_DURATION - 0.1);
    expect(reg.isPhased).toBe(true);
    reg.tick(0.2);
    expect(reg.isPhased).toBe(false);
  });

  it('permanent P6 is a finite pool: triggers again once its spent charge recharges (AC4)', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('phase_shift', true);
    expect(reg.isPhasePermanent()).toBe(true);

    // The hold-full reward adds exactly one charge; the first danger episode
    // spends it and starts the recharge timer (AH-0MV82I7TX0009JMT AC4).
    expect(reg.updateDanger(true, 0.016)).toBe('phase_shift');
    reg.tick(PHASE_DURATION + 0.01);
    expect(reg.isPhased).toBe(false);
    expect(reg.phaseCharges()).toBe(0);
    reg.updateDanger(false, PHASE_REARM_COOLDOWN + 0.01);

    // Danger cleared and re-armed, but the empty pool blocks a new trigger —
    // the permanent reward is never unlimited.
    expect(reg.updateDanger(true, 0.016)).toBeNull();
    reg.updateDanger(false, 0.016); // re-arm again (the failed try latched)

    // Once the spent charge recharges the next episode can trigger again.
    store.tickRecharge(store.phaseRechargeTime() + 1);
    expect(reg.phaseCharges()).toBe(1);
    expect(reg.updateDanger(true, 0.016)).toBe('phase_shift');
    expect(reg.phaseCharges()).toBe(0);
  });

  it('does not immediately re-trigger while danger is continuous', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('phase_shift', true);
    reg.updateDanger(true, 0.016);
    reg.tick(PHASE_DURATION + 0.01);
    expect(reg.updateDanger(true, 5)).toBeNull();
    expect(reg.isPhased).toBe(false);
  });

  it('re-arms once danger clears and the cooldown elapses, but not before', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('phase_shift', true);
    reg.updateDanger(true, 0.016);
    reg.tick(PHASE_DURATION + 0.01);

    reg.updateDanger(false, 0.1);
    expect(reg.updateDanger(true, 0)).toBeNull(); // blocked by cooldown
    // The finite pool recharges while danger stays clear (AC4), so the
    // re-armed episode can trigger once the cooldown elapses.
    store.tickRecharge(store.phaseRechargeTime() + 1);
    expect(reg.updateDanger(true, PHASE_REARM_COOLDOWN)).toBe('phase_shift');
  });

  it('applyPhaseShift refreshes an active phase to the full P7 duration', () => {
    const reg = new EffectsRegistry();
    reg.applyPhaseShift();
    reg.tick(1);
    reg.applyPhaseShift();
    expect(reg.remaining('phase_shift')).toBeCloseTo(
      resolvePowerUpAtLevel('teleport', 0).teleportPhaseDuration!,
      10,
    );
  });

  it('reset() restores the initial charge state', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('phase_shift');
    reg.applyCollect('phase_shift', true);
    reg.reset();
    expect(reg.phaseCharges()).toBe(0);
    expect(reg.isPhasePermanent()).toBe(false);
    expect(reg.isPhased).toBe(false);
    expect(store.getLevel('phase_shift')).toBe(0);
  });
});

// ── Automatic defence selection: Phase Shift vs Teleport ─────────────

describe('selectAutoDefence: readiness-based 50/50 selection (AH-0MW231NAR008K9IS)', () => {
  it('returns null when neither defence is ready and never consults the rng (AC4)', () => {
    let draws = 0;
    const rng = () => {
      draws += 1;
      return 0.5;
    };
    expect(selectAutoDefence(false, false, rng)).toBeNull();
    expect(draws).toBe(0);
  });

  it('returns the only ready defence and never consults the rng (AC4)', () => {
    let draws = 0;
    const rng = () => {
      draws += 1;
      return 0.5;
    };
    // Readiness is a boolean for both single-use abilities.
    expect(selectAutoDefence(true, false, rng)).toBe('phase_shift');
    expect(selectAutoDefence(false, true, rng)).toBe('teleport');
    expect(draws).toBe(0);
  });

  it('covers all four readiness combinations (AC5)', () => {
    expect(selectAutoDefence(false, false, () => 0.25)).toBeNull();
    expect(selectAutoDefence(true, false, () => 0.25)).toBe('phase_shift');
    expect(selectAutoDefence(false, true, () => 0.25)).toBe('teleport');
    // Both ready resolves through the injected rng to either ability.
    expect(selectAutoDefence(true, true, () => 0.25)).toBe('phase_shift');
    expect(selectAutoDefence(true, true, () => 0.75)).toBe('teleport');
  });

  it('splits 50/50 when both are ready, across a seeded run (AC3/AC5)', () => {
    const DRAWS = 2000;
    const TOLERANCE = 0.05;
    const rng = createSeededRng(20261104);
    let phaseShift = 0;
    let teleport = 0;
    for (let i = 0; i < DRAWS; i += 1) {
      const choice = selectAutoDefence(true, true, rng);
      expect(choice).not.toBeNull();
      if (choice === 'phase_shift') phaseShift += 1;
      else teleport += 1;
    }
    expect(Math.abs(phaseShift / DRAWS - 0.5)).toBeLessThanOrEqual(TOLERANCE);
    expect(Math.abs(teleport / DRAWS - 0.5)).toBeLessThanOrEqual(TOLERANCE);
  });

  it('is deterministic for a fixed seed (AC3)', () => {
    const draws = (): AutoDefenceChoice[] => {
      const rng = createSeededRng(4242);
      return Array.from({ length: 50 }, () => selectAutoDefence(true, true, rng)!);
    };
    expect(draws()).toEqual(draws()); // replayable
  });

  it('maps a both-ready draw onto the 50/50 boundary (AC3)', () => {
    expect(selectAutoDefence(true, true, () => 0.0)).toBe('phase_shift');
    expect(selectAutoDefence(true, true, () => 0.499)).toBe('phase_shift');
    expect(selectAutoDefence(true, true, () => 0.5)).toBe('teleport');
    expect(selectAutoDefence(true, true, () => 0.99)).toBe('teleport');
  });
});

describe('updateDanger: automatic Teleport selection (AC1/AC2/AC5)', () => {
  it('selects Teleport without consuming the ready warp (the scene warps)', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('teleport');

    expect(reg.updateDanger(true, 0.016)).toBe('teleport');
    // The registry does not own the warp, so it must not spend it.
    expect(reg.hasTeleport()).toBe(true);
    expect(reg.isPhased).toBe(false);
  });

  it('latches the danger episode so Teleport is not drained continuously', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('teleport');
    reg.applyCollect('teleport'); // second pickup is a no-op on the single-use pool

    expect(reg.updateDanger(true, 0.016)).toBe('teleport');
    // Still in danger on the same episode → no second selection.
    expect(reg.updateDanger(true, 5)).toBeNull();
    expect(reg.hasTeleport()).toBe(true);
  });

  it('re-arms only after danger clears and the phase cooldown elapses', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('teleport');

    expect(reg.updateDanger(true, 0.016)).toBe('teleport');
    // The scene completes the warp: spend the warp + grant phase.
    expect(reg.consumeTeleport()).toBe(true);
    expect(reg.isPhased).toBe(true);
    reg.tick(PHASE_DURATION + 0.01); // phase expires → cooldown starts

    // Re-collect a Teleport to ready the warp for the next episode.
    reg.applyCollect('teleport');

    reg.updateDanger(false, 0.1); // danger clears, cooldown still running
    expect(reg.updateDanger(true, 0)).toBeNull(); // blocked by cooldown
    expect(reg.updateDanger(true, PHASE_REARM_COOLDOWN)).toBe('teleport');
  });

  it('lets the seeded RNG decide when both are available, regardless of Phase charges', () => {
    const phaseFirst = new EffectsRegistry(undefined, () => 0.0);
    phaseFirst.applyCollect('phase_shift');
    phaseFirst.applyCollect('phase_shift'); // still one ready activation
    phaseFirst.applyCollect('teleport');
    expect(phaseFirst.phaseCharges()).toBe(1);
    expect(phaseFirst.hasPhaseShift()).toBe(true);
    expect(phaseFirst.updateDanger(true, 0.016)).toBe('phase_shift');

    const teleportFirst = new EffectsRegistry(undefined, () => 0.99);
    teleportFirst.applyCollect('phase_shift');
    teleportFirst.applyCollect('phase_shift'); // still one ready activation
    teleportFirst.applyCollect('teleport');
    expect(teleportFirst.updateDanger(true, 0.016)).toBe('teleport');
  });

  it('uses the seeded RNG for the both-available pick', () => {
    const phaseFirst = new EffectsRegistry(undefined, () => 0.0);
    phaseFirst.applyCollect('phase_shift');
    phaseFirst.applyCollect('teleport');
    expect(phaseFirst.updateDanger(true, 0.016)).toBe('phase_shift');

    const teleportFirst = new EffectsRegistry(undefined, () => 0.99);
    teleportFirst.applyCollect('phase_shift');
    teleportFirst.applyCollect('teleport');
    expect(teleportFirst.updateDanger(true, 0.016)).toBe('teleport');
  });

  it('a permanent Phase Shift plus a ready Teleport is a 50/50 pick (seeded RNG decides)', () => {
    // The permanent reward is an ownership flag, not an unbounded supply: the
    // two abilities are equally available, so the 50/50 RNG decides
    // (AH-0MW231NAR008K9IS AC1).
    const phaseFirst = new EffectsRegistry(undefined, () => 0.0);
    phaseFirst.applyCollect('phase_shift', true);
    phaseFirst.applyCollect('teleport');
    expect(phaseFirst.updateDanger(true, 0.016)).toBe('phase_shift');
    expect(phaseFirst.hasTeleport()).toBe(true); // Teleport conserved

    const teleportFirst = new EffectsRegistry(undefined, () => 0.99);
    teleportFirst.applyCollect('phase_shift', true);
    teleportFirst.applyCollect('teleport');
    expect(teleportFirst.updateDanger(true, 0.016)).toBe('teleport');
  });

  it('an empty Phase Shift pool (even a permanent owner) selects Teleport instead', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('phase_shift', true); // permanent owner, 1 charge
    expect(reg.updateDanger(true, 0.016)).toBe('phase_shift');
    reg.tick(PHASE_DURATION + 0.01); // phase expires → re-arm cooldown starts
    expect(reg.phaseCharges()).toBe(0);

    // Danger clears and the cooldown elapses; the empty phase pool is now
    // unavailable, so the ready Teleport fires without consulting the rng (AC3).
    reg.applyCollect('teleport');
    reg.updateDanger(false, PHASE_REARM_COOLDOWN + 0.01);
    expect(reg.updateDanger(true, 0.016)).toBe('teleport');
    expect(reg.hasTeleport()).toBe(true); // not consumed here (scene warps)
  });

  it('never selects a recharging Phase Shift, either alone or against Teleport (AC2)', () => {
    // Phase Shift recharging with no Teleport → nothing is selected at all.
    const phaseOnly = new EffectsRegistry();
    phaseOnly.applyCollect('phase_shift', true); // permanently owned, ready
    expect(phaseOnly.updateDanger(true, 0.016)).toBe('phase_shift'); // spends it
    phaseOnly.tick(PHASE_DURATION + 0.01); // phase expires → re-arm cooldown
    phaseOnly.updateDanger(false, PHASE_REARM_COOLDOWN + 0.01); // danger clears
    expect(phaseOnly.hasPhaseShift()).toBe(false);
    expect(phaseOnly.isPhaseShiftRecharging()).toBe(true);
    expect(phaseOnly.updateDanger(true, 0.016)).toBeNull();

    // Phase Shift recharging with a ready Teleport → Teleport, even when the
    // injected rng would favour Phase Shift on a both-ready draw.
    const both = new EffectsRegistry(undefined, () => 0.0);
    both.applyCollect('phase_shift', true);
    both.applyCollect('teleport');
    expect(both.updateDanger(true, 0.016)).toBe('phase_shift');
    both.tick(PHASE_DURATION + 0.01);
    both.updateDanger(false, PHASE_REARM_COOLDOWN + 0.01);
    expect(both.isPhaseShiftRecharging()).toBe(true);
    expect(both.updateDanger(true, 0.016)).toBe('teleport');
  });
});

describe('shared tick advances the recharge clock (AH-0MV82I8IL0012RXY AC1/AC5)', () => {
  it('EffectsRegistry.tick(dt) readies a spent Phase Shift through the shared path', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    // Permanently owned so the 15 s pickup window cannot expire before the
    // 30 s readiness interval completes (single-use readiness is tied to
    // being held).
    reg.applyCollect('phase_shift', true);
    reg.updateDanger(true, 0.016); // spends the one activation
    expect(reg.phaseCharges()).toBe(0);

    // Mid-recharge the activation stays unavailable...
    reg.tick(store.phaseRechargeTime() / 2);
    expect(reg.phaseCharges()).toBe(0);

    // ...and the shared tick completes the timer and readies it.
    reg.tick(store.phaseRechargeTime() / 2 + 1);
    expect(reg.phaseCharges()).toBe(1);
  });

  it('EffectsRegistry.tick(dt) returns a spent Teleport to ready through the shared path', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    // Permanently owned: a pickup-only Teleport would end with its level
    // window before the 60 s base interval elapsed (parent AC5).
    reg.applyCollect('teleport', true);
    reg.consumeTeleport(); // spends the warp, starts its one recharge timer
    expect(reg.hasTeleport()).toBe(false);
    expect(reg.isTeleportRecharging()).toBe(true);

    reg.tick(store.teleportRechargeTime() + 1);
    expect(reg.hasTeleport()).toBe(true);
    expect(reg.teleportRechargeRemaining()).toBe(0);
  });

  it('the recharge advance is run-scoped: reset() clears it with the store', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('phase_shift');
    reg.updateDanger(true, 0.016);
    expect(reg.phaseCharges()).toBe(0);

    reg.reset();
    reg.tick(store.phaseRechargeTime() + 1);
    expect(reg.phaseCharges()).toBe(0); // nothing left recharging after reset
  });
});

describe('registry HUD recharge accessors (AH-0MV82I8IL0012RXY AC4)', () => {
  it('phaseRechargeTime()/teleportRechargeTime() delegate to the level store', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    expect(reg.phaseRechargeTime()).toBe(store.phaseRechargeTime());
    expect(reg.teleportRechargeTime()).toBe(store.teleportRechargeTime());
  });

  it('recharge times start at the base and shorten as the level rises', () => {
    const reg = new EffectsRegistry();
    const basePhase = reg.phaseRechargeTime();
    const baseTeleport = reg.teleportRechargeTime();
    expect(basePhase).toBeCloseTo(30, 6);
    expect(baseTeleport).toBeCloseTo(60, 6);

    reg.applyCollect('phase_shift');
    reg.applyCollect('phase_shift');
    reg.applyCollect('teleport');
    reg.applyCollect('teleport');
    expect(reg.phaseRechargeTime()).toBeLessThan(basePhase);
    expect(reg.teleportRechargeTime()).toBeLessThan(baseTeleport);
  });

  it('the accessors report the recharge clock while a charge is out recharging', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('phase_shift');
    reg.updateDanger(true, 0.016); // charge consumed → timer running
    expect(reg.phaseCharges()).toBe(0);
    expect(reg.phaseRechargeTime()).toBe(store.phaseRechargeTime());
    expect(reg.phaseRechargeTime()).toBeCloseTo(30, 6);
  });
});

describe('P6 single-use display model', () => {
  it('surfaces one ready activation as a readiness entry, never a stack count', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('phase_shift');
    const p6 = reg.activeEffects().find((e) => e.id === 'phase_shift')!;
    expect(p6).toBeDefined();
    expect(p6.stacks).toBeUndefined();
    expect(p6.recharge).toBeUndefined();
    expect(p6.permanent).toBeUndefined();
  });

  it('never accumulates stored activations across repeated pickups', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('phase_shift'); // level 1 → one ready activation
    reg.applyCollect('phase_shift'); // level 2 → still one ready activation
    const p6 = reg.activeEffects().find((e) => e.id === 'phase_shift')!;
    expect(p6.stacks).toBeUndefined();
    expect(p6.recharge).toBeUndefined();
  });

  it('surfaces the readiness countdown once the activation is spent', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('phase_shift');
    reg.updateDanger(true, 0.016);

    // The active phase and its readiness entry coexist (the HUD merges them
    // into one row); the readiness entry carries the countdown.
    const p6 = reg
      .activeEffects()
      .find((e) => e.id === 'phase_shift' && e.recharge !== undefined)!;
    expect(p6).toBeDefined();
    expect(p6.stacks).toBeUndefined();
    expect(p6.recharge!).toBeGreaterThan(0);
    expect(p6.recharge!).toBeCloseTo(reg.phaseShiftRechargeRemaining(), 9);
  });

  it('surfaces the permanent reward via the ownership marker, not an unlimited supply', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('phase_shift', true);
    const p6 = reg.activeEffects().find((e) => e.id === 'phase_shift')!;
    expect(p6).toBeDefined();
    expect(p6.permanent).toBe(true);
    // The permanent reward gates ownership; the single activation recharges
    // on the level-derived interval (AH-0MW6O1690007P2SL).
    expect(p6.stacks).toBeUndefined();
  });

  it('does not surface a phase row when the ability is not held', () => {
    const reg = new EffectsRegistry();
    expect(reg.activeEffects().filter((e) => e.id === 'phase_shift')).toHaveLength(0);
  });
});

// ── Teleport ──────────────────────────────────────────────────────

describe('P7 Teleport: single readiness state, consume, grants P6', () => {
  it('keeps one ready warp however many times Teleport is collected (single-use)', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    expect(reg.hasTeleport()).toBe(false);
    reg.applyCollect('teleport'); // level 1 → one ready warp
    expect(reg.hasTeleport()).toBe(true);
    reg.applyCollect('teleport'); // level 2 → still one ready warp
    expect(reg.hasTeleport()).toBe(true);
    // Single-use: readiness is binary and there is no stored count anywhere.
    expect(store.hasTeleport()).toBe(true);
    expect(store.consumableCharges('teleport')).toBe(0);
  });

  it('consumeTeleport spends the warp, starts the recharge and grants P6', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('teleport');
    reg.applyCollect('teleport');
    expect(reg.consumeTeleport()).toBe(true);
    expect(reg.hasTeleport()).toBe(false);
    expect(reg.isTeleportRecharging()).toBe(true);
    expect(reg.teleportRechargeRemaining()).toBeGreaterThan(0);
    // A second warp cannot fire inside the same interval.
    expect(reg.consumeTeleport()).toBe(false);
    expect(reg.isPhased).toBe(true); // phase granted on teleport
    expect(reg.phaseCharges()).toBe(0); // does not consume a charge
  });

  it('returns false when no warp is ready, and publishes readiness without a count', () => {
    const reg = new EffectsRegistry();
    expect(reg.consumeTeleport()).toBe(false);
    expect(reg.activeEffects().some((e) => e.id === 'teleport')).toBe(false);

    reg.applyCollect('teleport');
    reg.applyCollect('teleport');
    const t = reg.activeEffects().find((e) => e.id === 'teleport');
    expect(t).toBeDefined();
    // Never a stack count — a single-use kind surfaces only its readiness.
    expect(t!.stacks).toBeUndefined();
    expect(t!.recharge).toBeUndefined();
  });
});

// ── Teleport acquisitions set the readiness timer to 0 ────────────────
//
// Any Teleport acquisition — a field pickup or a hold-full permanent grant,
// including the checkpoint replay seam — leaves the single warp **ready**:
// the one recharge timer is reset to 0, so a timer started by spending the
// warp can never fire afterwards and no second warp is banked
// (AH-0MW231MTT005DE90).

describe('Teleport acquisition readies the warp (AH-0MW231MTT005DE90)', () => {
  /**
   * A permanently-owned Teleport that has been spent and is mid-recharge.
   *
   * Ownership is granted at the start because a pickup-only Teleport ends
   * with its 15 s temporary level window, long before the 60 s base recharge
   * elapses — without it the kind would simply become unheld.
   */
  function midRecharge(): { reg: EffectsRegistry; store: PowerUpLevelStore } {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('teleport', true);
    expect(reg.consumeTeleport()).toBe(true);
    reg.tick(store.teleportRechargeTime() / 2);
    expect(reg.isTeleportRecharging()).toBe(true);
    return { reg, store };
  }

  it('AC1 — a field pickup mid-recharge readies the warp immediately', () => {
    const { reg } = midRecharge();

    reg.applyCollect('teleport');

    expect(reg.hasTeleport()).toBe(true);
    expect(reg.isTeleportRecharging()).toBe(false);
    expect(reg.teleportRechargeRemaining()).toBe(0);
    // Still single-use: the pickup readies the one warp, it never banks one.
    expect(reg.consumableCharges('teleport')).toBe(0);
  });

  it('AC1 — a hold-full permanent grant mid-recharge readies the warp', () => {
    const { reg } = midRecharge();

    reg.applyCollect('teleport', true);

    expect(reg.isConsumableOwned('teleport')).toBe(true);
    expect(reg.hasTeleport()).toBe(true);
    expect(reg.isTeleportRecharging()).toBe(false);
    expect(reg.teleportRechargeRemaining()).toBe(0);
  });

  it('AC1 — the checkpoint replay seam readies a recharging warp', () => {
    const { reg } = midRecharge();

    // `_restoreCheckpoint` replays grants through `grantPermanentPowerUp`.
    grantPermanentPowerUp('teleport', reg);

    expect(reg.hasTeleport()).toBe(true);
    expect(reg.teleportRechargeRemaining()).toBe(0);
  });

  it('AC2 — the replaced timer never fires and remaining stays 0', () => {
    const { reg, store } = midRecharge();
    const replacedInterval = store.teleportRechargeTime();

    reg.applyCollect('teleport');

    // Well past the interval that was running before the pickup: the reset
    // discarded that timer, so nothing fires and readiness never decays into
    // a phantom stored warp.
    reg.tick(replacedInterval + 1);

    expect(reg.hasTeleport()).toBe(true);
    expect(reg.isTeleportRecharging()).toBe(false);
    expect(reg.teleportRechargeRemaining()).toBe(0);
    expect(reg.consumableCharges('teleport')).toBe(0);
    expect(reg.consumeTeleport()).toBe(true); // exactly the one warp
  });

  it('AC3 — a pickup while already ready is a no-op that still refreshes the window', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('teleport');
    const fullWindow = reg.powerUpTemporaryRemaining('teleport')!;
    expect(fullWindow).toBeGreaterThan(0);

    reg.tick(fullWindow / 2);
    expect(reg.powerUpTemporaryRemaining('teleport')!).toBeLessThan(fullWindow);
    expect(reg.hasTeleport()).toBe(true);

    // Re-collecting keeps it ready (the timer is already 0, so there is
    // nothing to cancel) and refreshes the temporary level window to its
    // full TTL rather than stacking.
    reg.applyCollect('teleport');
    expect(reg.hasTeleport()).toBe(true);
    expect(reg.teleportRechargeRemaining()).toBe(0);
    expect(reg.powerUpTemporaryRemaining('teleport')).toBeCloseTo(fullWindow, 6);
    expect(reg.consumableCharges('teleport')).toBe(0);
  });

  it('AC4 — an expired pickup window without permanent ownership is unavailable', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('teleport');
    expect(reg.hasTeleport()).toBe(true);

    reg.tick(reg.powerUpTemporaryRemaining('teleport')! + 0.1);

    // The field-pickup window is the only thing holding the ability: once it
    // expires an unowned Teleport is unavailable, whatever its timer says.
    expect(reg.hasTeleport()).toBe(false);
    expect(reg.isTeleportRecharging()).toBe(false);
    expect(reg.teleportRechargeRemaining()).toBe(0);
    expect(reg.consumeTeleport()).toBe(false);
  });
});

// ── Hit immunity ─────────────────────────────────────────────────────

describe('combat hit model: hit immunity via shield / phase', () => {
  it('no immunity when neither shield nor phase is active', () => {
    const reg = new EffectsRegistry();
    expect(reg.isHitImmune).toBe(false);
  });

  it('shield or phase grants hit immunity, lost on absorb or expiry', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('shield');
    expect(reg.isHitImmune).toBe(true);
    reg.tryAbsorbShield();
    expect(reg.isHitImmune).toBe(false);
    reg.applyCollect('phase_shift');
    reg.updateDanger(true, 0.016);
    expect(reg.isHitImmune).toBe(true);
    reg.tick(PHASE_DURATION + 0.01);
    expect(reg.isHitImmune).toBe(false);
  });
});

// ── Magnet math ──────────────────────────────────────────────────────

describe('magnet math: radius and attraction speed', () => {
  it('base radius is 1× ship size (50% of the original 2×)', () => {
    expect(MAGNET_RADIUS_BASE_MULTIPLIER).toBe(1);
    expect(magnetRadius(SHIP_SIZE, 0)).toBeCloseTo(SHIP_SIZE * 1);
  });

  it('each stack adds +50% of the base radius', () => {
    const base = magnetRadius(SHIP_SIZE, 0);
    expect(magnetRadius(SHIP_SIZE, 1)).toBeCloseTo(base * 1.5);
    expect(magnetRadius(SHIP_SIZE, 2)).toBeCloseTo(base * 2);
    expect(MAGNET_RADIUS_PER_STACK).toBe(0.5);
  });

  it('attraction speed is slower than the ship max speed', () => {
    expect(MAGNET_ATTRACTION_SPEED).toBeGreaterThan(0);
    expect(MAGNET_ATTRACTION_SPEED).toBeLessThan(MAX_SPEED);
  });
});

// ── HUD aggregation ──────────────────────────────────────────────────

describe('registry aggregation (feed for the HUD)', () => {
  it('reports active timed effects for aggregation', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('speed_boost');
    const active = reg.activeEffects();
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe('speed_boost');
    expect(active[0].type).toBe('speed_boost');
    expect(active[0].duration).toBe(resolvePowerUpAtLevel('speed_boost', 0).speedDuration);
  });

  it('drops an effect from the active list on expiry', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('speed_boost');
    reg.tick(1000);
    expect(reg.activeEffects()).toHaveLength(0);
  });

  it('includes derived lives and stacks in the model', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('extra_life');
    reg.applyCollect('magnet', true); // permanent stacks require the upgrade path
    reg.applyCollect('magnet', true);
    expect(reg.lives()).toBe(4);
    expect(reg.magnetStacks()).toBe(2);
  });
});

// ── Weapon effects ───────────────────────────────────────────────────

describe('weapon effects: timed weapons in the combat gym', () => {
  it('equips a weapon with the full 10 s duration', () => {
    const reg = new EffectsRegistry();
    reg.applyWeapon('spread');
    expect(reg.hasWeapon('spread')).toBe(true);
    const weapons = reg.activeWeapons();
    expect(weapons).toHaveLength(1);
    expect(weapons[0].weaponId).toBe('spread');
    expect(weapons[0].duration).toBe(10);
    expect(weapons[0].remaining).toBe(10);
  });

  it('equips an AOE weapon with the same 10 s timed model', () => {
    const reg = new EffectsRegistry();
    expect(reg.applyWeapon('nova')).toBe(true);
    expect(reg.hasWeapon('nova')).toBe(true);
    reg.tick(10.1);
    expect(reg.hasWeapon('nova')).toBe(false);
  });

  it('an AOE weapon and a conventional weapon expire independently', () => {
    const reg = new EffectsRegistry();
    reg.applyWeapon('mortar');
    reg.tick(6);
    reg.applyWeapon('arc');
    expect(reg.activeWeapons().map((w) => w.weaponId).sort()).toEqual([
      'arc',
      'mortar',
    ]);
    reg.tick(4.1);
    expect(reg.hasWeapon('mortar')).toBe(false);
    expect(reg.hasWeapon('arc')).toBe(true);
  });

  it('refreshes an active weapon to full duration instead of stacking', () => {
    const reg = new EffectsRegistry();
    reg.applyWeapon('rapid');
    reg.tick(6);
    expect(reg.activeWeapons()[0].remaining).toBeCloseTo(4);
    reg.applyWeapon('rapid');
    expect(reg.activeWeapons()[0].remaining).toBe(10);
    expect(reg.activeWeapons()).toHaveLength(1);
  });

  it('Reset clears every active weapon', () => {
    const reg = new EffectsRegistry();
    reg.applyWeapon('spread');
    reg.applyWeapon('dual');
    expect(reg.tryResetWeapons()).toBe(true);
    expect(reg.activeWeapons()).toHaveLength(0);
    expect(reg.tryResetWeapons()).toBe(false);
  });

  it('weapon effects are independent of power-up effects in the same registry', () => {
    const reg = new EffectsRegistry();
    reg.applyWeapon('spread');
    reg.applyCollect('shield');
    reg.applyCollect('magnet');
    expect(reg.activeWeapons()).toHaveLength(1);
    // Magnet renders as a timed effect; the Shield pickup opens only a level
    // window (no effect row — the HUD reads the pool accessor).
    expect(reg.activeEffects().map((e) => e.id).sort()).toEqual(['magnet']);
    expect(reg.hasWeapon('spread')).toBe(true);
  });

  it('reset() clears weapon state and the level store for a scene restart', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyWeapon('dual');
    reg.applyCollect('extra_life');
    expect(reg.lives()).toBe(4);

    reg.reset();
    expect(reg.activeWeapons()).toHaveLength(0);
    expect(reg.hasWeapon('dual')).toBe(false);
    expect(reg.lives()).toBe(3);
    expect(store.getLevel('extra_life')).toBe(0);
  });
});

// ── Worked examples A & B (AH-0MUX802450085VZZ, F1 contract) ────────
//
// The parent's worked examples, asserted step-by-step. A field pickup is a
// temporary level tied to the item's timed window; a hold-full reward is a
// permanent level with no timeout.

describe('temporary/permanent field-pickup contract (F1 worked examples)', () => {
  it('example A — field pickups only: level reverts on expiry, charges stay', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);

    // 1. Pick up Shield → one charge granted, no effect window.
    reg.applyCollect('shield');
    expect(store.getEffectiveLevel('shield')).toBe(1);
    expect(store.getUpgradeLevel('shield')).toBe(0);
    expect(store.getPermanentLevel('shield')).toBe(0);
    expect(reg.isShielded).toBe(true);
    expect(reg.remaining('shield')).toBeUndefined();

    // 2. Pick up Shield again before expiry → a second charge, clamped at the
    //    new level's cap (field-pickup levelling unchanged; no bubble to
    //    refresh).
    reg.applyCollect('shield');
    expect(store.getEffectiveLevel('shield')).toBe(2);
    expect(store.getUpgradeLevel('shield')).toBe(1);
    expect(store.getTempStacks('shield')).toBe(2);
    expect(reg.consumableCharges('shield')).toBe(
      resolvePowerUpAtLevel('shield', 1).shieldAbsorptions!,
    );

    // 3. Level-window expiry → the level reverts to unowned (no permanent
    //    level retained) but the granted charges are never clawed back
    //    (AC6); the shield stays armed while a charge is held.
    reg.tick(1000);
    expect(reg.isShielded).toBe(true);
    expect(reg.consumableCharges('shield')).toBeGreaterThan(0);
    expect(store.getEffectiveLevel('shield')).toBe(0);
    expect(store.getPermanentLevel('shield')).toBe(0);
  });

  it('example B — hold-full reward then field pickups: reverts to permanent', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);

    // 1. Take Shield from a hold-full reward → owned (one charge), no level
    // and no endless window (parent AH-0MVTQMREN009DSFW AC1/AC3).
    reg.applyCollect('shield', true);
    expect(store.getPermanentLevel('shield')).toBe(0);
    expect(store.isConsumableOwned('shield')).toBe(true);
    expect(store.consumableCharges('shield')).toBe(1);
    expect(store.getEffectiveLevel('shield')).toBe(0);
    reg.tick(1000);
    expect(store.getEffectiveLevel('shield')).toBe(0);

    // 2. Pick up Shield in the field → lvl1 (temporary), for x s.
    reg.applyCollect('shield');
    expect(store.getTempStacks('shield')).toBe(1);
    expect(store.getPermanentLevel('shield')).toBe(0);
    expect(store.getEffectiveLevel('shield')).toBe(1);

    // 3. Expiry → back to the owned-but-unlevelled base (level 0) with its
    // charge still banked (no clawback).
    reg.tick(1000);
    expect(store.getTempStacks('shield')).toBe(0);
    expect(store.getPermanentLevel('shield')).toBe(0);
    expect(store.getEffectiveLevel('shield')).toBe(0);
    expect(store.consumableCharges('shield')).toBe(1);
    expect(store.isConsumableOwned('shield')).toBe(true);

    // 4. A second hold-full reward adds another charge, never a level (the
    // level-0 pool cap of 1 discards the excess).
    reg.applyCollect('shield', true);
    expect(store.getPermanentLevel('shield')).toBe(0);
    expect(store.getEffectiveLevel('shield')).toBe(0);
    expect(store.consumableCharges('shield')).toBe(1);
  });

  it('keeps a permanent P6 readiness after the pickup window expires (AC9)', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);

    // Teleport is a readiness state, not a stored resource: once a
    // pickup-only window expires the single warp is no longer held (parent
    // AH-0MVY096RT006QMF4 AC5). A permanently owned Teleport keeps it.
    reg.applyCollect('teleport');
    expect(reg.hasTeleport()).toBe(true);
    store.clearTemporary('teleport');
    expect(store.getEffectiveLevel('teleport')).toBe(0);
    expect(reg.hasTeleport()).toBe(false);

    reg.applyCollect('teleport', true); // permanent ownership
    store.clearTemporary('teleport');
    expect(reg.hasTeleport()).toBe(true);

    // Phase Shift follows the same single-use rule (parent
    // AH-0MW6O1690007P2SL): a pickup-only readiness ends with its level
    // window, while a permanent ownership keeps it.
    reg.applyCollect('phase_shift');
    expect(reg.hasPhaseShift()).toBe(true);
    store.clearTemporary('phase_shift');
    expect(store.getEffectiveLevel('phase_shift')).toBe(0);
    expect(reg.hasPhaseShift()).toBe(false);

    reg.applyCollect('phase_shift', true); // permanent ownership
    store.clearTemporary('phase_shift');
    expect(reg.isPhasePermanent()).toBe(true);
    expect(reg.hasPhaseShift()).toBe(true);
  });

  it('P9 hybrid: a hold-full stack is unaffected by a later field expiry', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);

    reg.applyCollect('magnet', true); // permanent stack
    expect(reg.magnetStacks()).toBe(1);

    reg.applyCollect('magnet'); // field pickup → temporary level
    expect(store.getTempStacks('magnet')).toBe(1);
    reg.tick(1000); // timed window expires
    expect(store.getTempStacks('magnet')).toBe(0);
    expect(reg.magnetStacks()).toBe(1); // permanent stack retained
  });
});

// ── HUD level/temporary accessors (AH-0MUX802450085VZZ) ─────────────
//
// The HUD derives one merged row per power-up/weapon from these accessors:
// the effective level in the label and `∞`/countdown in the value.

describe('HUD level and temporary-window accessors (AH-0MUX802450085VZZ)', () => {
  it('powerUpLevel() reports the effective permanent + temporary level', () => {
    const reg = new EffectsRegistry();
    expect(reg.powerUpLevel('speed_boost')).toBe(0);

    reg.applyCollect('speed_boost');
    expect(reg.powerUpLevel('speed_boost')).toBe(1);

    reg.applyCollect('speed_boost');
    expect(reg.powerUpLevel('speed_boost')).toBe(2);
  });

  it('powerUpTemporaryRemaining() is undefined for a permanent-only base', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('speed_boost', true);
    expect(reg.powerUpTemporaryRemaining('speed_boost')).toBeUndefined();
  });

  it('powerUpTemporaryRemaining() counts down a field window and clears to the permanent base', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('speed_boost', true);
    reg.applyCollect('speed_boost'); // field pickup on top of the permanent base

    expect(reg.powerUpTemporaryRemaining('speed_boost')).toBeGreaterThan(0);

    reg.tick(1000); // window expires
    expect(reg.powerUpTemporaryRemaining('speed_boost')).toBeUndefined();
    expect(reg.powerUpLevel('speed_boost')).toBe(1); // level reverted to permanent
  });

  it('a field pickup on a permanent weapon opens a temporary window that expires back to the permanent base', () => {
    const reg = new EffectsRegistry();
    reg.applyWeapon('spread', true); // permanent-only
    expect(reg.activeWeapons()[0].permanent).toBe(true);
    expect(reg.activeWeapons()[0].tempWindow).toBeFalsy();

    reg.applyWeapon('spread'); // field pickup on top
    expect(reg.activeWeapons()[0].tempWindow).toBe(true);
    expect(reg.activeWeapons()[0].remaining).toBe(10);

    reg.tick(10.1);
    expect(reg.hasWeapon('spread')).toBe(true); // permanent base remains
    expect(reg.activeWeapons()[0].tempWindow).toBeFalsy();
    expect(reg.activeWeapons()[0].permanent).toBe(true);
  });

  it('a permanent grant mid-window closes the field window immediately (AC3)', () => {
    const reg = new EffectsRegistry();
    reg.applyWeapon('dual'); // field pickup: open 10 s window
    expect(reg.activeWeapons()[0].tempWindow).toBe(true);

    reg.applyWeapon('dual', true); // hold-full reward lands mid-window

    // The weapon strategy is immediate clear: a permanent weapon has no
    // window, so the row reads ∞ straight away and ticking cannot strand a
    // countdown (AH-0MVUGI4IC006PUS5).
    const weapon = reg.activeWeapons()[0];
    expect(weapon.permanent).toBe(true);
    expect(weapon.tempWindow).toBeFalsy();
    expect(reg.hasWeapon('dual')).toBe(true);

    reg.tick(10.1);
    expect(reg.hasWeapon('dual')).toBe(true);
    expect(reg.activeWeapons()[0].tempWindow).toBeFalsy();
  });
});

describe('unified PowerUpId dispatch (F3)', () => {
  it('dispatches every catalogue entry through the registry keyed only by PowerUpId', () => {
    const { registry, store } = createEffectRegistry();
    for (const id of Object.keys(POWER_UP_CATALOGUE) as PowerUpId[]) {
      registry.applyCollect(id);
      expect(store.getLevel(id), `level for ${id}`).toBe(1);
    }
  });
});

// ── Thorn Field recharge (AH-0MVJ8YKR70096C6T) ─────────────────────────

describe('Thorn Field: automatic ram recharge (AH-0MVJ8YKR70096C6T)', () => {
  it('resolves the level-derived recharge interval and maximum budget', () => {
    const { registry } = createEffectRegistry();
    registry.applyCollect('thorns', true);
    // Base level: 12 s between recharges, 2 rams to recharge up to.
    expect(registry.thornsRechargeTime()).toBeCloseTo(12, 6);
    expect(registry.thornsMaxAbsorbs()).toBe(2);
  });

  it('permanently owned field refills one spent ram per level-resolved interval', () => {
    const { registry, store } = createEffectRegistry();
    // A **permanently owned** field (scripted level counts as owned, Q-A1=b)
    // regenerates one spent ram per level-resolved interval through the
    // shared pool clock — the only regeneration path (parent
    // AH-0MVTQMREN009DSFW AC2).
    store.setPermanentLevel('thorns', 7);
    registry.applyCollect('thorns', true);
    // Fill the level-resolved budget (a hold-full grant added one charge, and
    // scripted top-ups are the game's grant seam).
    const budget = registry.thornsMaxAbsorbs();
    store.grantConsumableCharge('thorns', budget);
    expect(registry.thornsRemaining()).toBe(budget);

    expect(registry.tryConsumeThornsRam()).toBe(true);
    expect(registry.thornsRemaining()).toBe(budget - 1);
    const interval = registry.thornsRechargeTime();
    // The shared pool clock starts the moment a ram is spent.
    expect(registry.thornsRechargeRemaining()).toBeCloseTo(interval, 6);

    registry.tick(interval - 0.1);
    expect(registry.thornsRemaining()).toBe(budget - 1);
    expect(registry.thornsRechargeRemaining()).toBeLessThan(0.2);

    registry.tick(0.2);
    expect(registry.thornsRemaining()).toBe(budget);
    // A full budget recharges nothing.
    expect(registry.thornsRechargeRemaining()).toBe(0);
  });

  it('never recharges past the level-resolved maximum', () => {
    const { registry } = createEffectRegistry();
    registry.applyCollect('thorns', true); // owned: one charge of a cap of two
    expect(registry.thornsRemaining()).toBe(1);
    while (registry.thornsRemaining() > 0) registry.tryConsumeThornsRam();
    expect(registry.thornsRemaining()).toBe(0);
    // Four intervals elapse in one long frame: only the one spent charge
    // returns, and the pool never exceeds the level-resolved cap.
    registry.tick(12 * 4);
    expect(registry.thornsRemaining()).toBe(1);
    expect(registry.thornsRemaining()).toBeLessThanOrEqual(
      registry.thornsMaxAbsorbs(),
    );
  });

  it('is frame-rate independent: many small ticks recharge exactly one ram', () => {
    const { registry, store } = createEffectRegistry();
    registry.applyCollect('thorns', true);
    store.grantConsumableCharge('thorns', 2); // fill the level-0 pool (cap 2)
    registry.tryConsumeThornsRam();
    expect(registry.thornsRemaining()).toBe(1);

    const step = 0.1;
    const interval = registry.thornsRechargeTime();
    const ticks = Math.round(interval / step) - 1;
    for (let i = 0; i < ticks; i += 1) registry.tick(step);
    expect(registry.thornsRemaining()).toBe(1);
    // The single final tick crosses the interval.
    registry.tick(step * 2);
    expect(registry.thornsRemaining()).toBe(2);
  });

  it('a pickup-only charge never regenerates and the level window revert keeps it', () => {
    const { registry } = createEffectRegistry();
    // A pickup-only field grants exactly one charge that never refills
    // (Q-A1=b): even after the level window expires the granted charge stays
    // usable, and no clock starts for a spent pickup charge.
    registry.applyCollect('thorns');
    expect(registry.thornsRemaining()).toBe(1);

    registry.tryConsumeThornsRam();
    expect(registry.thornsRemaining()).toBe(0);
    expect(registry.thornsRechargeRemaining()).toBe(0);

    // The level window expires; the air clears but no charge is owed.
    registry.tick(60);
    expect(registry.thornsRemaining()).toBe(0);
    expect(registry.tryConsumeThornsRam()).toBe(false);
  });

  it('keeps a hold-full (permanent) field recharging for the whole run', () => {
    const { registry } = createEffectRegistry();
    registry.applyCollect('thorns', true); // permanent
    while (registry.thornsRemaining() > 0) registry.tryConsumeThornsRam();
    expect(registry.thornsRemaining()).toBe(0);

    registry.tick(12 * 3); // a permanent grant has nothing to count down
    // Only the one spent charge returns — the pool is not topped back up to
    // the cap (parent AC2).
    expect(registry.thornsRemaining()).toBe(1);
  });

  it('a stronger level recharges faster (shorter interval, same cap)', () => {
    const { registry, store } = createEffectRegistry();
    // The thrower is levelled directly (a hold-full reward of a consumable no
    // longer levels it — parent AH-0MVTQMREN009DSFW AC1): level 6 → upgrade 5
    // → 6 rams at the curve cap.
    store.setPermanentLevel('thorns', 7);
    registry.applyCollect('thorns', true);
    expect(registry.thornsRechargeTime()).toBeLessThan(12);
    expect(registry.thornsMaxAbsorbs()).toBe(6);

    while (registry.thornsRemaining() > 0) registry.tryConsumeThornsRam();
    registry.tick(registry.thornsRechargeTime() + 0.01);
    expect(registry.thornsRemaining()).toBe(1);
  });

  it('reset() clears the recharge clock', () => {
    const { registry } = createEffectRegistry();
    registry.applyCollect('thorns', true);
    registry.tryConsumeThornsRam();
    expect(registry.thornsRechargeRemaining()).toBeGreaterThan(0);

    registry.reset();
    expect(registry.thornsRemaining()).toBe(0);
    expect(registry.thornsRechargeRemaining()).toBe(0);
  });

  it('reports the recharge countdown only while a ram is owed', () => {
    const { registry } = createEffectRegistry();
    expect(registry.thornsRechargeRemaining()).toBe(0); // inactive
    registry.applyCollect('thorns', true);
    expect(registry.thornsRechargeRemaining()).toBe(0); // full budget
    registry.tryConsumeThornsRam();
    expect(registry.thornsRechargeRemaining()).toBeGreaterThan(0);
    registry.tick(registry.thornsRechargeTime() + 0.01);
    expect(registry.thornsRechargeRemaining()).toBe(0); // refilled
  });
});
// ── Orbital Strike bolt retention latch (AH-0MVS2T2DJ0069C0Y) ───────
//
// REGRESSION (test-first by AH-0MVS2SW8V007ZBJQ, implemented by
// AH-0MVS2T2DJ0069C0Y): the no-silent-waste contract is that a decided bolt
// stays **latched** until the shared core resolves it, exactly once, never a
// banked volley. `EffectsRegistry.updateStrike` reports a due bolt every frame
// and `resolveStrike()` is the acknowledgement that consumes it.

describe('Orbital Strike bolt retention latch (AH-0MVS2T2DJ0069C0Y)', () => {
  it('reports a due bolt on every frame until the shared core resolves it', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('strike'); // a field pickup is due right now

    // The bolt waits for a valid target: it must stay due, never vanish.
    expect(reg.updateStrike(1 / 60)).toBe(true);
    expect(reg.updateStrike(1 / 60)).toBe(true);
    expect(reg.updateStrike(1 / 60)).toBe(true);

    // Acknowledging the landed bolt consumes exactly one shot.
    reg.resolveStrike();
    expect(reg.updateStrike(1 / 60)).toBe(false);
    expect(reg.updateStrike(1 / 60)).toBe(false);
  });

  it('banks at most one bolt across a long enemy-free gap', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('strike', true); // permanent
    const interval = reg.strikeInterval();

    // Several intervals elapse with nobody able to resolve the bolt.
    for (let t = 0; t < interval * 3; t += 0.1) {
      expect(reg.updateStrike(0.1)).toBe(true);
    }

    // One acknowledgement clears the *whole* gap — never a banked volley.
    reg.resolveStrike();
    expect(reg.updateStrike(0.1)).toBe(false);
  });

  it('does not advance the permanent interval while a bolt is latched', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('strike', true);
    const interval = reg.strikeInterval();

    // Hold the bolt latched for most of an interval without acknowledging it.
    for (let t = 0; t < interval - 1; t += 0.5) {
      reg.updateStrike(0.5);
    }
    reg.resolveStrike();

    // The next bolt is still a full interval away — the clock was frozen,
    // not pre-spent by the gap.
    expect(reg.updateStrike(interval - 1)).toBe(false);
    expect(reg.updateStrike(2)).toBe(true);
  });

  it('resolveStrike is a no-op when no bolt is due', () => {
    const reg = new EffectsRegistry();
    // An acknowledgement with nothing latched must not mint a bolt.
    expect(() => reg.resolveStrike()).not.toThrow();
    expect(reg.updateStrike(1 / 60)).toBe(false);
  });
});

// ── Orbital Strike beat-aligned cadence (AH-0MVRE6N08001TE4V) ─────────
//
// REGRESSION (producer rejection 2026-10-29): the permanent strike's first
// grant fired only once every 30 s, so in play it read as "it does nothing".
// The cadence is now expressed in whole beats of the shared 80 BPM grid
// (`src/utils/beat.ts`) so a bolt lands on the same pulse the rest of the
// game's cues are quantised to: 9 beats (6.75 s, ≈ 7 s) from the first grant,
// one beat sooner per level, floored at 3 beats (2.25 s).

describe('Orbital Strike beat-aligned cadence (AH-0MVRE6N08001TE4V)', () => {
  it('fires the permanent bolt every 9 beats (~7 s) from the first grant', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('strike', true); // hold-full (permanent) reward

    // The opening bolt is due immediately; land it so the interval runs.
    expect(reg.updateStrike(0.1)).toBe(true);
    reg.resolveStrike();

    const beatSeconds = beatPeriodMs() / 1000; // 0.75 s at the default 80 BPM
    expect(reg.strikeInterval()).toBeCloseTo(9 * beatSeconds, 12);
    // "Around every 7 seconds", snapped to the beat grid.
    expect(Math.abs(reg.strikeInterval() - 7)).toBeLessThanOrEqual(
      beatSeconds / 2,
    );

    // Drive the shared clock at 60 Hz until the next bolt comes due: the
    // observed cadence — not just the resolved constant — is the behaviour
    // the player hears and sees.
    const step = 1 / 60;
    let frames = 0;
    while (!reg.updateStrike(step)) {
      frames += 1;
      expect(frames).toBeLessThan(60 * 30); // never a 30 s gap again
    }
    expect((frames + 1) * step).toBeCloseTo(9 * beatSeconds, 1);
  });

  it('keeps every level on a whole number of beats, down to the 3-beat floor', () => {
    const beatSeconds = beatPeriodMs() / 1000;
    const reg = new EffectsRegistry();

    let previous = Infinity;
    // Each hold-full grant adds one permanent upgrade level (0 → 9).
    for (let grant = 1; grant <= 10; grant++) {
      reg.applyCollect('strike', true);
      const interval = reg.strikeInterval();
      const beats = interval / beatSeconds;
      expect(Math.abs(beats - Math.round(beats))).toBeLessThan(1e-9);
      expect(beats).toBeGreaterThanOrEqual(3);
      expect(beats).toBeLessThanOrEqual(9);
      expect(interval).toBeLessThanOrEqual(previous);
      previous = interval;
    }
    // The floor is reached (6 upgrades × 1 beat) and held from there on.
    expect(reg.strikeInterval()).toBeCloseTo(3 * beatSeconds, 12);
  });
});

//
// The HUD renders the permanent strike row's `next in Ns` from this accessor,
// so the registry — not the HUD — owns the clock. The accessor must report a
// live, positive seconds-remaining value only while the interval is genuinely
// running: no permanent strike, or a latched/landing bolt, has nothing to
// count down.

describe('Orbital Strike next-bolt countdown accessor (AH-0MVS2T40T006QL7H)', () => {
  it('is undefined when no permanent strike is armed', () => {
    const reg = new EffectsRegistry();
    expect(reg.strikeNextBoltSeconds()).toBeUndefined();

    // A field pickup is a one-shot with no interval to count down.
    reg.applyCollect('strike');
    expect(reg.strikeNextBoltSeconds()).toBeUndefined();
  });

  it('counts down the level-resolved interval for a permanent strike', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('strike', true); // hold-full (permanent) reward
    const interval = reg.strikeInterval();

    // Land the opening bolt so the interval clock runs.
    expect(reg.updateStrike(0.1)).toBe(true);
    reg.resolveStrike();

    const before = reg.strikeNextBoltSeconds();
    expect(before).toBeDefined();
    expect(before!).toBeGreaterThan(0);
    expect(before!).toBeLessThanOrEqual(interval);

    // The countdown is live: advancing the shared clock decreases it.
    expect(reg.updateStrike(5)).toBe(false);
    const after = reg.strikeNextBoltSeconds();
    expect(after).toBeDefined();
    expect(after!).toBeLessThan(before!);
    expect(after!).toBeGreaterThan(0);
  });

  it('is undefined while a bolt is latched so the countdown never stalls', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('strike', true);
    const interval = reg.strikeInterval();

    // A bolt comes due with nobody able to resolve it (no live target): the
    // interval clock is frozen, so there is no honest countdown to show.
    expect(reg.updateStrike(interval + 1)).toBe(true);
    expect(reg.strikeNextBoltSeconds()).toBeUndefined();

    // Once the shared core lands the bolt, the countdown resumes.
    reg.resolveStrike();
    const resumed = reg.strikeNextBoltSeconds();
    expect(resumed).toBeDefined();
    expect(resumed!).toBeGreaterThan(0);
    expect(resumed!).toBeLessThanOrEqual(interval);
  });

  it('never returns a negative or non-finite countdown', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('strike', true);
    const interval = reg.strikeInterval();

    for (let elapsed = 0; elapsed <= interval * 3; elapsed += 0.25) {
      const seconds = reg.strikeNextBoltSeconds();
      if (seconds !== undefined) {
        expect(Number.isFinite(seconds)).toBe(true);
        expect(seconds).toBeGreaterThan(0);
      }
      if (reg.updateStrike(0.25)) reg.resolveStrike();
    }
  });
});

// ── Instant-kind temporary windows (AH-0MVUGI448000GNMJ) ─────────────

describe('instant-kind temporary windows (AH-0MVUGI448000GNMJ)', () => {
  /** The ten kinds with no timed effect of their own. */
  const INSTANT_KINDS: PowerUpId[] = [
    'bomb',
    'smart_bomb',
    'strike',
    'phase_shift',
    'teleport',
    'extra_life',
    'mystery_ufo',
    // The three absorbed-hit kinds were reclassified as instant kinds by
    // AH-0MVVD8SXO004QLZW (their window axes retired): a field pickup opens
    // the same per-upgrade level window, sized by the flat catalogue TTL.
    'shield',
    'force_field',
    'thorns',
  ];

  it('opens a per-upgrade level window for every instant kind and reverts at it', () => {
    for (const id of INSTANT_KINDS) {
      const store = new PowerUpLevelStore();
      const reg = new EffectsRegistry(store);

      reg.applyCollect(id);

      const window = resolveTemporaryWindow(id, store.getUpgradeLevel(id));
      expect(window).toBe(POWER_UP_CATALOGUE[id].temporaryWindow);
      expect(reg.powerUpTemporaryRemaining(id)).toBeCloseTo(window, 10);
      // A level window is not a timed gameplay effect: no effect row and no
      // timed remaining value (the HUD countdown comes from the level API).
      expect(reg.isActive(id)).toBe(false);
      expect(reg.remaining(id)).toBeUndefined();
      expect(
        reg
          .activeEffects()
          .some((e) => e.id === id && e.remaining !== undefined),
      ).toBe(false);

      reg.tick(window + 0.1);

      expect(reg.powerUpTemporaryRemaining(id)).toBeUndefined();
      expect(store.getTempStacks(id)).toBe(0);
      expect(store.getEffectiveLevel(id)).toBe(0);
    }
  });

  it('a permanent grant opens no level window and never silently expires (AC2)', () => {
    for (const id of INSTANT_KINDS) {
      const reg = new EffectsRegistry();
      reg.applyCollect(id, true);

      // A **consumable** hold-full reward adds a charge instead of a level
      // (parent AH-0MVTQMREN009DSFW AC1), so only the non-consumable instant
      // kinds gain a level here.
      const levelAfterGrant = isConsumablePowerUpId(id) ? 0 : 1;
      expect(reg.powerUpTemporaryRemaining(id)).toBeUndefined();
      expect(reg.powerUpLevel(id)).toBe(levelAfterGrant);

      reg.tick(600);

      expect(reg.powerUpTemporaryRemaining(id)).toBeUndefined();
      expect(reg.powerUpLevel(id)).toBe(levelAfterGrant);
    }
  });

  it('preserves every one-shot and immediate consumable grant (AC3)', () => {
    const bomb = new EffectsRegistry();
    bomb.applyCollect('bomb');
    expect(bomb.updateBomb(0.016)).toBe(true);
    expect(bomb.updateBomb(100)).toBe(false);

    const smart = new EffectsRegistry();
    smart.applyCollect('smart_bomb');
    expect(smart.updateSmartBomb(0.016)).toBe(true);
    expect(smart.updateSmartBomb(100)).toBe(false);

    const strike = new EffectsRegistry();
    strike.applyCollect('strike');
    expect(strike.updateStrike(0.016)).toBe(true);
    strike.resolveStrike();
    expect(strike.updateStrike(100)).toBe(false);

    const ufo = new EffectsRegistry();
    ufo.applyCollect('mystery_ufo');
    expect(ufo.consumeMysteryUfoSpawns()).toBe(1);
    expect(ufo.consumeMysteryUfoSpawns()).toBe(0);

    const phase = new EffectsRegistry();
    phase.applyCollect('phase_shift');
    expect(phase.phaseCharges()).toBe(1);

    const teleport = new EffectsRegistry();
    teleport.applyCollect('teleport');
    expect(teleport.hasTeleport()).toBe(true);

    const life = new EffectsRegistry();
    life.applyCollect('extra_life');
    expect(life.lives()).toBe(P8_LIVES_START + 1);
  });

  it('a phase-shift level window never makes the ship intangible', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('phase_shift');

    expect(reg.isPhased).toBe(false);
    expect(reg.isHitImmune).toBe(false);
    expect(reg.powerUpTemporaryRemaining('phase_shift')).toBeGreaterThan(0);

    // The activation is a separate, much shorter timer.
    expect(reg.updateDanger(true, 0.016)).toBe('phase_shift');
    expect(reg.isPhased).toBe(true);
    reg.tick(PHASE_DURATION + 0.01);
    expect(reg.isPhased).toBe(false);
    expect(reg.powerUpTemporaryRemaining('phase_shift')).toBeGreaterThan(0);
  });

  it('refreshes an open window to the full TTL instead of stacking timers (AC5)', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);

    reg.applyCollect('bomb');
    const ttl = reg.powerUpTemporaryRemaining('bomb')!;
    reg.tick(ttl - 2);
    expect(reg.powerUpTemporaryRemaining('bomb')).toBeCloseTo(2, 10);

    reg.applyCollect('bomb');
    // The level stacks, but there is still exactly one timer, refreshed.
    expect(store.getTempStacks('bomb')).toBe(2);
    expect(reg.powerUpTemporaryRemaining('bomb')).toBeCloseTo(ttl, 10);

    reg.tick(ttl + 0.1);
    expect(store.getTempStacks('bomb')).toBe(0);
  });

  it('latches a strike bolt with its decision-time damage (AC4)', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);

    reg.applyCollect('strike', true); // permanent → upgrade level 0
    const permanentDamage = reg.strikeDamage();
    reg.applyCollect('strike'); // field pickup → upgrade level 1
    const pickupDamage = reg.strikeDamage();
    expect(pickupDamage).toBeGreaterThan(permanentDamage);

    // Decide (latch) the bolt with nobody to land it on…
    expect(reg.updateStrike(0.016)).toBe(true);
    const window = reg.powerUpTemporaryRemaining('strike')!;
    // …let the temporary level revert while it waits…
    reg.tick(window + 0.1);
    expect(store.getEffectiveLevel('strike')).toBe(1);

    // …and the already-decided bolt keeps its pickup-time damage.
    expect(reg.strikeDamage()).toBe(pickupDamage);

    reg.resolveStrike();
    expect(reg.strikeDamage()).toBe(permanentDamage);
  });

  it('keeps a queued bomb/smart-bomb pulse priced at decision time (AC4)', () => {
    const bombStore = new PowerUpLevelStore();
    const bomb = new EffectsRegistry(bombStore);
    bomb.applyCollect('bomb', true);
    bomb.applyCollect('bomb');
    const pickupRange = bomb.bombPulseRange();
    const bombWindow = bomb.powerUpTemporaryRemaining('bomb')!;
    bomb.tick(bombWindow + 0.1);
    expect(bombStore.getEffectiveLevel('bomb')).toBe(1);
    expect(bomb.bombPulseRange()).toBe(pickupRange);
    expect(bomb.updateBomb(0.016)).toBe(true);
    expect(bomb.bombPulseRange()).toBe(pickupRange);

    const smartStore = new PowerUpLevelStore();
    const smart = new EffectsRegistry(smartStore);
    smart.applyCollect('smart_bomb', true);
    smart.applyCollect('smart_bomb');
    const pickupAoe = smart.smartBombPulseAoe();
    const smartWindow = smart.powerUpTemporaryRemaining('smart_bomb')!;
    smart.tick(smartWindow + 0.1);
    expect(smartStore.getEffectiveLevel('smart_bomb')).toBe(1);
    expect(smart.smartBombPulseAoe()).toEqual(pickupAoe);
    expect(smart.updateSmartBomb(0.016)).toBe(true);
    expect(smart.smartBombPulseAoe()).toEqual(pickupAoe);
  });
});

// ── Shared consumable charge pool: one-event consumption (F3) ───────
//
// Registry-level contract for AH-0MVUXH1LV0058TS3 (parent
// AH-0MVTQMREN009DSFW): a permanently-owned consumable spends exactly one
// shared-pool charge per event, its armed/budget accessors project that pool,
// and regeneration advances only through `tick(dt)` — the single call site the
// game and every gym share.

describe('Shared consumable charge pool: one-event consumption (F3)', () => {
  /** The six catalogue consumables (parent producer decision 1). */
  const CONSUMABLE_IDS: PowerUpId[] = [
    'shield',
    'thorns',
    'phase_shift',
    'teleport',
    'force_field',
    'mystery_ufo',
  ];

  /**
   * The five **pool-backed** consumables. Teleport is single-use (parent
   * AH-0MVY096RT006QMF4) and has no pool, so it is exercised by its readiness
   * accessors instead of the shared charge-pool contract.
   */
  const POOLED_IDS: PowerUpId[] = CONSUMABLE_IDS.filter(
    (id) => id !== 'teleport' && id !== 'phase_shift',
  );

  /** The four kinds whose one-event spend is a registry-local seam. */
  const SPENDABLE_IDS: PowerUpId[] = [
    'shield',
    'thorns',
    'force_field',
    'mystery_ufo',
  ];

  /** A fresh registry bound to its run-scoped store. */
  function poolFixture(): {
    registry: EffectsRegistry;
    store: PowerUpLevelStore;
  } {
    const store = new PowerUpLevelStore();
    return { registry: new EffectsRegistry(store), store };
  }

  /** Spends one event of `id` through the registry's per-kind seam. */
  function spendOneEvent(registry: EffectsRegistry, id: PowerUpId): boolean {
    switch (id) {
      case 'shield':
        return registry.tryAbsorbShield();
      case 'thorns':
        return registry.tryConsumeThornsRam();
      case 'force_field':
        return registry.tryConsumeForceFieldReflect();
      case 'mystery_ufo':
        return registry.consumeMysteryUfoCharge();
      default:
        throw new Error(`no one-event spend seam for ${id}`);
    }
  }

  it('AC1 — a permanent Shield is armed only while a charge is held', () => {
    const { registry, store } = poolFixture();
    registry.applyCollect('shield', true);

    // A hold-full reward adds one charge, never a level and never a window.
    expect(store.isConsumableOwned('shield')).toBe(true);
    expect(store.getPermanentLevel('shield')).toBe(0);
    expect(registry.consumableCharges('shield')).toBe(1);
    expect(registry.isShielded).toBe(true);
    expect(registry.isHitImmune).toBe(true);
    expect(registry.shieldAbsorptionsRemaining()).toBe(1);
    expect(registry.powerUpTemporaryRemaining('shield')).toBeUndefined();

    // One absorbed hit spends the single level-0 charge and disarms it.
    expect(registry.tryAbsorbShield()).toBe(true);
    expect(registry.consumableCharges('shield')).toBe(0);
    expect(registry.shieldAbsorptionsRemaining()).toBe(0);
    expect(registry.isShielded).toBe(false);
    expect(registry.tryAbsorbShield()).toBe(false);

    // The pool regenerates on the level-derived interval, through tick only.
    expect(registry.consumableRechargeRemaining('shield')).toBeCloseTo(
      resolvePowerUpAtLevel('shield', 0).shieldRecharge!,
      6,
    );
    registry.tick(registry.consumableRechargeRemaining('shield')! - 0.1);
    expect(registry.isShielded).toBe(false);
    registry.tick(0.2);
    expect(registry.consumableCharges('shield')).toBe(1);
    expect(registry.isShielded).toBe(true);
    expect(registry.tryAbsorbShield()).toBe(true);
  });

  it('AC2 — a permanent Thorn Field spends one charge per free ram', () => {
    const { registry, store } = poolFixture();
    registry.applyCollect('thorns', true);

    // Level 0: one granted charge, cap of two rams.
    expect(store.consumableChargeCap('thorns')).toBe(2);
    expect(registry.thornsRemaining()).toBe(1);
    expect(registry.hasThornsRam()).toBe(true);
    expect(registry.thornsRechargeRemaining()).toBe(0); // nothing owed yet

    expect(registry.tryConsumeThornsRam()).toBe(true);
    expect(registry.thornsRemaining()).toBe(0);
    expect(registry.hasThornsRam()).toBe(false);
    expect(registry.tryConsumeThornsRam()).toBe(false);
    // The countdown is the shared pool's clock (thornsRecharge 12 s at level 0).
    expect(registry.thornsRechargeRemaining()).toBeCloseTo(
      resolvePowerUpAtLevel('thorns', 0).thornsRecharge!,
      6,
    );

    registry.tick(registry.thornsRechargeRemaining() + 0.01);
    expect(registry.thornsRemaining()).toBe(1);
    expect(registry.hasThornsRam()).toBe(true);
    expect(registry.tryConsumeThornsRam()).toBe(true); // re-use

    // The permanent field no longer tops itself back up to the cap: only the
    // one spent charge returns, so the pool can never refill endlessly.
    registry.tick(registry.thornsRechargeTime() * 10);
    expect(registry.thornsRemaining()).toBe(1);
    expect(registry.thornsRemaining()).toBeLessThanOrEqual(
      registry.thornsMaxAbsorbs(),
    );
  });

  it('AC3 — a permanent Force Field spends one charge per reflected bullet and dims when empty', () => {
    const { registry, store } = poolFixture();
    registry.applyCollect('force_field', true);

    expect(store.consumableChargeCap('force_field')).toBe(3);
    expect(registry.consumableCharges('force_field')).toBe(1);
    expect(registry.isForceFieldActive()).toBe(true);
    expect(registry.forceFieldRemaining()).toBe(1);

    expect(registry.tryConsumeForceFieldReflect()).toBe(true);
    expect(registry.consumableCharges('force_field')).toBe(0);
    expect(registry.forceFieldRemaining()).toBe(0);
    // Empty, but the owned bubble stays up (dimmed) and refuses to reflect.
    expect(registry.isForceFieldActive()).toBe(true);
    expect(registry.tryConsumeForceFieldReflect()).toBe(false);
    expect(registry.consumableRechargeRemaining('force_field')).toBeCloseTo(
      resolvePowerUpAtLevel('force_field', 0).forceFieldRecharge!,
      6,
    );

    registry.tick(registry.consumableRechargeRemaining('force_field')! + 0.01);
    expect(registry.forceFieldRemaining()).toBe(1);
    expect(registry.tryConsumeForceFieldReflect()).toBe(true); // re-arms
  });

  it('AC4 — a permanent Mystery UFO spends one charge per drone spawn, one per interval', () => {
    const { registry, store } = poolFixture();
    registry.applyCollect('mystery_ufo', true);

    expect(registry.isMysteryUfoPermanent()).toBe(true);
    expect(registry.consumableCharges('mystery_ufo')).toBe(1);
    // The spawn interval and the pool's regeneration interval are one axis.
    expect(registry.mysteryUfoSpawnInterval()).toBeCloseTo(
      store.consumableRechargeTime('mystery_ufo'),
      6,
    );

    // One spawn spends the only level-0 charge; the cap refuses a second
    // spawn in the same interval instead of spawning forever.
    expect(registry.consumeMysteryUfoCharge()).toBe(true);
    expect(registry.consumableCharges('mystery_ufo')).toBe(0);
    expect(registry.consumeMysteryUfoCharge()).toBe(false);

    registry.tick(registry.mysteryUfoSpawnInterval() + 0.01);
    expect(registry.consumableCharges('mystery_ufo')).toBe(1);
    expect(registry.consumeMysteryUfoCharge()).toBe(true);
  });

  it('AC4 — the UFO charge cap never exceeds the level-derived axis', () => {
    const { registry, store } = poolFixture();
    store.setPermanentLevel('mystery_ufo', 4); // scripted level (not a grant)
    registry.applyCollect('mystery_ufo', true);

    const cap = store.consumableChargeCap('mystery_ufo');
    expect(cap).toBeGreaterThan(1);
    // A grant adds one charge, clamped at the cap — never more.
    expect(registry.consumableCharges('mystery_ufo')).toBeLessThanOrEqual(cap);
    for (let i = 0; i < 10; i++) {
      const before = registry.consumableCharges('mystery_ufo');
      expect(registry.consumeMysteryUfoCharge()).toBe(before > 0);
    }
    expect(registry.consumableCharges('mystery_ufo')).toBe(0);
  });

  it('AC5 — Phase Shift spends and readies through its single readiness timer', () => {
    const { registry, store } = poolFixture();
    registry.applyCollect('phase_shift', true);
    expect(registry.hasPhaseShift()).toBe(true);
    // It is not a pool-backed kind: nothing is banked, nothing is reported.
    expect(registry.consumableCharges('phase_shift')).toBe(0);
    expect(registry.consumableRechargeRemaining('phase_shift')).toBeUndefined();

    expect(registry.updateDanger(true, 0)).toBe('phase_shift');
    expect(registry.hasPhaseShift()).toBe(false);
    // Nothing readies without a tick.
    expect(registry.hasPhaseShift()).toBe(false);
    expect(registry.phaseShiftRechargeRemaining()).toBeCloseTo(
      store.consumableRechargeTime('phase_shift'),
      6,
    );

    registry.tick(registry.phaseShiftRechargeRemaining() + 0.01);
    expect(registry.hasPhaseShift()).toBe(true);
  });

  it('AC5 — Teleport spends and recharges through its single readiness timer', () => {
    const { registry, store } = poolFixture();
    registry.applyCollect('teleport', true);
    expect(registry.hasTeleport()).toBe(true);
    // It is not a pool-backed kind: nothing is banked, nothing is reported.
    expect(registry.consumableCharges('teleport')).toBe(0);
    expect(registry.consumableRechargeRemaining('teleport')).toBeUndefined();

    expect(registry.consumeTeleport()).toBe(true);
    expect(registry.hasTeleport()).toBe(false);
    expect(registry.consumableCharges('teleport')).toBe(0);
    expect(registry.consumeTeleport()).toBe(false);
    expect(registry.teleportRechargeRemaining()).toBeCloseTo(
      store.consumableRechargeTime('teleport'),
      6,
    );

    registry.tick(registry.teleportRechargeRemaining() + 0.01);
    expect(registry.hasTeleport()).toBe(true);
    expect(registry.consumeTeleport()).toBe(true);
  });

  it('AC6 — reports charges and countdown for every pooled consumable in every state', () => {
    for (const id of POOLED_IDS) {
      const { registry, store } = poolFixture();
      const cap = store.consumableChargeCap(id);

      // Not owned, never charged: zero charges and no countdown.
      expect(registry.consumableCharges(id), id).toBe(0);
      expect(registry.consumableRechargeRemaining(id), id).toBeUndefined();

      // Full: no countdown while nothing is owed.
      registry.applyCollect(id, true);
      store.grantConsumableCharge(id, cap);
      expect(registry.consumableCharges(id), id).toBe(cap);
      expect(registry.consumableRechargeRemaining(id), id).toBeUndefined();

      // Partial: a spent charge starts a live countdown.
      expect(registry.tryConsumeConsumableCharge(id), id).toBe(true);
      expect(registry.consumableCharges(id), id).toBe(cap - 1);
      expect(registry.consumableRechargeRemaining(id), id).toBeCloseTo(
        store.consumableRechargeTime(id),
        6,
      );

      // Empty: still counting down; the charge returns on the shared tick.
      while (registry.tryConsumeConsumableCharge(id)) {
        // drain the remaining charges
      }
      expect(registry.consumableCharges(id), id).toBe(0);
      expect(registry.consumableRechargeRemaining(id), id).toBeGreaterThan(0);
      registry.tick(store.consumableRechargeTime(id) + 0.01);
      expect(registry.consumableCharges(id), id).toBeGreaterThan(0);
    }
  });

  it('AC6 — a partial pool with no spent charge has no countdown (no fabricated timer)', () => {
    const { registry, store } = poolFixture();
    registry.applyCollect('thorns', true); // one charge, cap two
    expect(registry.consumableCharges('thorns')).toBe(1);
    expect(registry.consumableCharges('thorns')).toBeLessThan(
      store.consumableChargeCap('thorns'),
    );
    // Nothing was spent, so no regeneration is in flight.
    expect(registry.consumableRechargeRemaining('thorns')).toBeUndefined();
  });

  it('AC6 — non-consumables have no charge pool and no countdown', () => {
    const { registry } = poolFixture();
    registry.applyCollect('bomb', true);
    expect(registry.consumableCharges('bomb')).toBe(0);
    expect(registry.consumableRechargeRemaining('bomb')).toBeUndefined();
    expect(registry.tryConsumeConsumableCharge('bomb')).toBe(false);
  });

  it('AC7 — spend → empty → regenerate → re-use per pool-backed kind, tick-only', () => {
    for (const id of SPENDABLE_IDS) {
      const { registry, store } = poolFixture();
      registry.applyCollect(id, true);
      expect(registry.consumableCharges(id), id).toBe(1);

      // No charge returns without a tick: the pool holds still.
      expect(registry.consumableCharges(id), id).toBe(1);
      registry.tick(0);
      expect(registry.consumableCharges(id), id).toBe(1);

      expect(spendOneEvent(registry, id), id).toBe(true);
      expect(registry.consumableCharges(id), id).toBe(0);
      expect(spendOneEvent(registry, id), id).toBe(false);

      const interval = store.consumableRechargeTime(id);
      registry.tick(interval - 0.01);
      expect(registry.consumableCharges(id), id).toBe(0);
      registry.tick(0.02);
      expect(registry.consumableCharges(id), id).toBe(1);
      expect(spendOneEvent(registry, id), id).toBe(true);
    }
  });

  it('AC7 — many small ticks and one long tick regenerate identically', () => {
    const oneBigTick = poolFixture();
    const manySmallTicks = poolFixture();
    for (const { registry } of [oneBigTick, manySmallTicks]) {
      registry.applyCollect('shield', true);
      registry.tryAbsorbShield();
    }
    const interval = oneBigTick.store.consumableRechargeTime('shield');
    oneBigTick.registry.tick(interval + 0.01);
    for (let i = 0; i < 451; i++) manySmallTicks.registry.tick(0.1);
    expect(oneBigTick.registry.consumableCharges('shield')).toBe(1);
    expect(manySmallTicks.registry.consumableCharges('shield')).toBe(1);
  });

  it('AC7 — reset clears every pool, timer and armed state', () => {
    const { registry } = poolFixture();
    for (const id of CONSUMABLE_IDS) registry.applyCollect(id, true);
    expect(registry.isShielded).toBe(true);
    expect(registry.isForceFieldActive()).toBe(true);

    registry.reset();

    for (const id of CONSUMABLE_IDS) {
      expect(registry.consumableCharges(id), id).toBe(0);
      expect(registry.consumableRechargeRemaining(id), id).toBeUndefined();
      expect(registry.isConsumableOwned(id), id).toBe(false);
    }
    expect(registry.isShielded).toBe(false);
    expect(registry.isForceFieldActive()).toBe(false);
    // A long tick after the reset cannot resurrect a cleared pool.
    registry.tick(3600);
    for (const id of CONSUMABLE_IDS) {
      expect(registry.consumableCharges(id), id).toBe(0);
    }
  });

  it('AC1 — a field pickup of the three budget kinds grants exactly one charge and no effect window', () => {
    for (const id of ['shield', 'thorns', 'force_field'] as PowerUpId[]) {
      const { registry, store } = poolFixture();
      registry.applyCollect(id);

      // Exactly one charge into the shared pool, clamped at the cap.
      expect(store.isConsumableOwned(id), id).toBe(false);
      expect(registry.consumableCharges(id), id).toBe(1);
      // No effect window: no timed map entry, no remaining countdown, no row.
      expect(registry.isActive(id), id).toBe(false);
      expect(registry.remaining(id), id).toBeUndefined();
      expect(registry.powerUpTemporaryRemaining(id), id).toBeDefined(); // level window only
      expect(
        registry.activeEffects().some((e) => e.id === id),
        `${id} active row`,
      ).toBe(false);
    }
  });

  it('AC1 — each budget-kind pickup grants one charge the level-resolved cap never exceeds', () => {
    const { registry, store } = poolFixture();
    for (const id of ['shield', 'thorns', 'force_field'] as PowerUpId[]) {
      registry.applyCollect(id);
      expect(registry.consumableCharges(id)).toBe(1);
      expect(registry.consumableCharges(id)).toBeLessThanOrEqual(
        store.consumableChargeCap(id),
      );
    }
  });

  it('AC2 — one pickup charge resolves exactly one event and never regenerates', () => {
    for (const id of ['shield', 'thorns', 'force_field'] as PowerUpId[]) {
      const { registry, store } = poolFixture();
      registry.applyCollect(id); // pickup-only: not owned

      expect(spendOneEvent(registry, id), id).toBe(true);
      expect(registry.consumableCharges(id), id).toBe(0);
      expect(spendOneEvent(registry, id), id).toBe(false);

      // A pickup-granted charge never regenerates (Q-A1=b): long ticks grant
      // nothing and no regeneration clock starts.
      expect(registry.consumableRechargeRemaining(id), id).toBeUndefined();
      registry.tick(store.consumableRechargeTime(id) * 10);
      expect(registry.consumableCharges(id), id).toBe(0);
      expect(spendOneEvent(registry, id), id).toBe(false);
    }
  });

  it('AC2 — a permanently granted budget kind keeps the spend/regenerate/re-use cycle', () => {
    for (const id of ['shield', 'thorns', 'force_field'] as PowerUpId[]) {
      const { registry, store } = poolFixture();
      registry.applyCollect(id, true); // owned + one charge
      expect(store.isConsumableOwned(id), id).toBe(true);

      expect(spendOneEvent(registry, id), id).toBe(true);
      expect(registry.consumableCharges(id), id).toBe(0);
      registry.tick(store.consumableRechargeTime(id) + 0.01);
      expect(registry.consumableCharges(id), id).toBe(1);
      expect(spendOneEvent(registry, id), id).toBe(true); // re-use
    }
  });

  it('AC4b — the no-regeneration gate is catalogue data, scoped to the three budget kinds', () => {
    // Pickup-only budget kinds: regenerating ceiling 0 (Q-A1=b).
    for (const id of ['shield', 'thorns', 'force_field'] as PowerUpId[]) {
      const { store } = poolFixture();
      store.collect(id); // field pickup only — never owned
      expect(store.isConsumableOwned(id), id).toBe(false);
      expect(store.consumableRegenCeiling(id), id).toBe(0);
    }
    // Phase Shift / Teleport keep their shipped pickup regeneration.
    for (const id of ['phase_shift', 'teleport'] as PowerUpId[]) {
      const { store } = poolFixture();
      store.collect(id);
      expect(store.consumableRegenCeiling(id), id).toBeGreaterThan(0);
    }
    // A permanent grant (ownership) raises the budget ceiling back to the
    // level-derived cap.
    for (const id of ['shield', 'thorns', 'force_field'] as PowerUpId[]) {
      const { store } = poolFixture();
      store.collect(id, true);
      expect(store.isConsumableOwned(id), id).toBe(true);
      expect(store.consumableRegenCeiling(id), id).toBe(
        store.consumableChargeCap(id),
      );
    }
  });

  it('AC4b — a Phase Shift field pickup is ready, spends once and recharges (regression)', () => {
    // A Phase Shift **field pickup** readies the one activation; spending it
    // starts the single level-derived recharge timer, and the shared tick
    // readies it again (parent AH-0MW6O1690007P2SL).
    const { registry, store } = poolFixture();
    registry.applyCollect('phase_shift'); // field pickup — never owned
    expect(store.isConsumableOwned('phase_shift')).toBe(false);
    expect(registry.hasPhaseShift()).toBe(true);

    // A gym-style override keeps the single recharge interval (8 s) inside
    // the 15 s pickup window, so a pickup-only activation can be observed
    // recharging without owning the kind.
    store.setRechargeTimeOverride(8, null);

    // One pickup resolves exactly one event through the shipped seam and
    // starts its single recharge timer.
    expect(registry.updateDanger(true, 0.016)).toBe('phase_shift');
    expect(registry.hasPhaseShift()).toBe(false);
    expect(registry.phaseShiftRechargeRemaining()).toBeCloseTo(
      store.consumableRechargeTime('phase_shift'),
      6,
    );

    // No activation returns without a tick; the shared tick completes the
    // timer and readies it for reuse.
    registry.tick(store.consumableRechargeTime('phase_shift') / 2);
    expect(registry.hasPhaseShift()).toBe(false);
    registry.tick(store.consumableRechargeTime('phase_shift') / 2 + 0.01);
    expect(registry.hasPhaseShift()).toBe(true);

    // Keep the window open long enough for the danger governor to re-arm.
    registry.tick(1);
    registry.updateDanger(false, PHASE_REARM_COOLDOWN + 0.01);
    expect(registry.updateDanger(true, 0.016)).toBe('phase_shift');
    expect(registry.hasPhaseShift()).toBe(false);
  });

  it('AC4b — a Teleport pickup is a one-shot: ready on pickup, spent until re-owned (AC5)', () => {
    const { registry, store } = poolFixture();
    registry.applyCollect('teleport'); // field pickup — never owned
    expect(store.isConsumableOwned('teleport')).toBe(false);
    expect(registry.hasTeleport()).toBe(true);
    expect(registry.consumeTeleport()).toBe(true);
    expect(registry.hasTeleport()).toBe(false);
    expect(registry.teleportRechargeRemaining()).toBeCloseTo(
      store.teleportRechargeTime(),
      6,
    );

    // The single recharge timer runs on the shared tick, so the countdown
    // advances while the ability is still held…
    const interval = store.teleportRechargeTime();
    registry.tick(5);
    expect(registry.teleportRechargeRemaining()).toBeCloseTo(interval - 5, 6);
    // …but the pickup window (15 s) is far shorter than the 60 s base
    // interval: once it expires the ability is no longer held (parent
    // AH-0MVY096RT006QMF4 AC5), so a pickup alone never returns it.
    registry.tick(11);
    expect(registry.hasTeleport()).toBe(false);
    expect(registry.teleportRechargeRemaining()).toBe(0);

    // A permanently owned Teleport does recharge through the shared tick.
    registry.applyCollect('teleport', true);
    expect(registry.hasTeleport()).toBe(true);
    expect(registry.consumeTeleport()).toBe(true);
    registry.tick(store.teleportRechargeTime() + 0.01);
    expect(registry.hasTeleport()).toBe(true);
  });

  it('AC6 — temporary-level TTL expiry never reduces already-granted charges (no clawback)', () => {
    for (const id of ['shield', 'thorns', 'force_field'] as PowerUpId[]) {
      const { registry, store } = poolFixture();
      registry.applyCollect(id);
      const granted = registry.consumableCharges(id);
      expect(granted).toBe(1);

      // Let the per-upgrade level window fully expire.
      const ttl = registry.powerUpTemporaryRemaining(id)!;
      registry.tick(ttl + 0.1);

      expect(store.getTempStacks(id), id).toBe(0);
      expect(store.getEffectiveLevel(id), id).toBe(0);
      // The granted charge is untouched by the level revert.
      expect(registry.consumableCharges(id), id).toBe(granted);
      expect(spendOneEvent(registry, id), id).toBe(true);
    }
  });

  it('AC6 — a permanent grant replays into the same charged state (checkpoint resume seam)', () => {
    const first = poolFixture();
    const replayed = poolFixture();
    for (const { registry } of [first, replayed]) {
      // The checkpoint resumes by replaying permanent grants through
      // `grantPermanentPowerUp` → `applyCollect(id, true)`; the pickup charge
      // is never persisted (AC6).
      registry.applyCollect('shield');
      registry.applyCollect('shield', true);
    }
    expect(first.registry.consumableCharges('shield')).toBe(
      replayed.registry.consumableCharges('shield'),
    );
    expect(replayed.registry.isConsumableOwned('shield')).toBe(true);
  });
});

// ── Registry countdown projections (AH-0MW2AVQ1L002TJF7) ──────────────
//
// The four countdown sources the HUD's timer ring reads, unit-tested at the
// **registry** seam (the store half and the pure fraction seam have their own
// suites). Each projection must report the same timer the row's `next in Ns` /
// `Ns` accessor already reports — so the ring and the text can never disagree —
// together with the span that timer belongs to, and a sweep already
// direction-corrected by `src/ui/hudCountdown.ts`. The HUD copies `sweep`; it
// never does per-kind fraction arithmetic of its own (parent AC1).

/** The four pool-backed consumables (Phase Shift and Teleport are single-use). */
const POOLED_CONSUMABLES: PowerUpId[] = [
  'shield',
  'thorns',
  'force_field',
  'mystery_ufo',
];

describe('consumable recharge progress projection (AC1)', () => {
  it('delegates to PowerUpLevelStore.consumableRechargeProgress for every pooled kind (AC1)', () => {
    for (const id of POOLED_CONSUMABLES) {
      const store = new PowerUpLevelStore();
      const reg = new EffectsRegistry(store);
      // Permanent ownership, so a spent charge genuinely regenerates.
      reg.applyCollect(id, true);
      expect(reg.tryConsumeConsumableCharge(id), id).toBe(true);

      const fromStore = store.consumableRechargeProgress(id);
      const projection = reg.consumableRechargeProgress(id);
      expect(fromStore, id).not.toBeNull();
      expect(projection, id).not.toBeNull();

      // Same timer, same span: a pass-through with the sweep
      // direction-corrected, never a second clock or a second formula.
      expect(projection!.total, id).toBe(fromStore!.total);
      expect(projection!.remaining, id).toBe(fromStore!.remaining);
      expect(projection!.sweep, id).toBeCloseTo(
        1 - fromStore!.fraction,
        9,
      );
      // `arriving`: empty at the spend instant, complete when the charge is
      // due again.
      expect(projection!.sweep, id).toBeCloseTo(0, 9);
      // The `next in Ns` label the HUD already prints reads the same timer.
      expect(projection!.remaining, id).toBeCloseTo(
        reg.consumableRechargeRemaining(id)!,
        9,
      );
    }
  });

  it('fills monotonically from empty to complete as the shared tick returns the charge (AC1)', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('force_field', true);
    expect(reg.tryConsumeConsumableCharge('force_field')).toBe(true);

    const start = reg.consumableRechargeProgress('force_field')!;
    const total = start.total;
    expect(start.sweep).toBeCloseTo(0, 9);

    const observed = [start.sweep];
    for (const elapsed of [total / 4, total / 4, total / 4]) {
      // Only the shared tick advances a recharge — never the projection.
      reg.tick(elapsed);
      const progress = reg.consumableRechargeProgress('force_field')!;
      // The span is the interval captured at spend time.
      expect(progress.total).toBeCloseTo(total, 9);
      expect(progress.sweep).toBeCloseTo(1 - progress.remaining / total, 9);
      // Ring and text, one timer.
      expect(progress.remaining).toBeCloseTo(
        reg.consumableRechargeRemaining('force_field')!,
        9,
      );
      observed.push(progress.sweep);
    }

    for (let i = 1; i < observed.length; i++) {
      expect(observed[i]).toBeGreaterThan(observed[i - 1]);
    }
    expect(observed[observed.length - 1]).toBeCloseTo(0.75, 6);

    // The charge returns: no stale complete ring survives.
    reg.tick(total);
    expect(reg.consumableRechargeProgress('force_field')).toBeNull();
  });

  it('reports null for every "nothing counting down" case (AC1)', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);

    // A fresh store owes nothing.
    for (const id of POOLED_CONSUMABLES) {
      expect(reg.consumableRechargeProgress(id), id).toBeNull();
    }

    // A full pool owns no timer: the level-0 Shield cap is one charge.
    reg.applyCollect('shield', true);
    expect(store.consumableCharges('shield')).toBe(
      store.consumableChargeCap('shield'),
    );
    expect(reg.consumableRechargeProgress('shield')).toBeNull();

    // Non-consumables have no charge pool at all.
    expect(reg.consumableRechargeProgress('bomb')).toBeNull();

    // Single-use Teleport keeps its readiness clock elsewhere, so the pooled
    // projection must never report a pool it does not have.
    reg.applyCollect('teleport', true);
    expect(reg.consumeTeleport()).toBe(true);
    expect(reg.teleportRechargeRemaining()).toBeGreaterThan(0);
    expect(reg.consumableRechargeProgress('teleport')).toBeNull();
  });
});

describe('power-up window total projection (AC2)', () => {
  it('reports the window\'s captured duration and drains it with the shared tick (AC2)', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('speed_boost'); // field pickup opens the timed window

    const captured = resolveTemporaryWindow(
      'speed_boost',
      store.getUpgradeLevel('speed_boost'),
    );
    const start = reg.powerUpTemporaryProgress('speed_boost')!;
    expect(start.total).toBeCloseTo(captured, 9);
    expect(start.remaining).toBeCloseTo(captured, 9);
    // `expiring`: complete at pickup, empty at expiry.
    expect(start.sweep).toBeCloseTo(1, 9);

    const observed = [start.sweep];
    for (const elapsed of [captured / 4, captured / 4]) {
      reg.tick(elapsed);
      const progress = reg.powerUpTemporaryProgress('speed_boost')!;
      // The span is the duration captured when the window opened.
      expect(progress.total).toBeCloseTo(captured, 9);
      expect(progress.sweep).toBeCloseTo(progress.remaining / progress.total, 9);
      // The `Ns` value column reads the same timer.
      expect(progress.remaining).toBeCloseTo(
        reg.powerUpTemporaryRemaining('speed_boost')!,
        9,
      );
      observed.push(progress.sweep);
    }

    expect(observed[1]).toBeCloseTo(0.75, 6);
    expect(observed[2]).toBeCloseTo(0.5, 6);
    expect(observed[1]).toBeLessThan(observed[0]);
    expect(observed[2]).toBeLessThan(observed[1]);

    // The window expires: no stale empty ring survives.
    reg.tick(captured);
    expect(reg.powerUpTemporaryProgress('speed_boost')).toBeNull();
  });

  it('reports an instant kind\'s level window from its `_timed` entry (AC2)', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('bomb'); // one-shot pickup + per-upgrade level window

    // A level window is not an "active effect", but it is a live countdown:
    // the HUD's value column and its ring both read this projection.
    expect(reg.remaining('bomb')).toBeUndefined();
    const window = reg.powerUpTemporaryProgress('bomb')!;
    expect(window.total).toBeCloseTo(
      resolveTemporaryWindow('bomb', store.getUpgradeLevel('bomb')),
      9,
    );
    expect(window.remaining).toBeCloseTo(window.total, 9);
    expect(window.sweep).toBeCloseTo(1, 9);

    reg.tick(window.total / 2);
    expect(reg.powerUpTemporaryProgress('bomb')!.sweep).toBeCloseTo(0.5, 6);
  });

  it('reports null for a permanent-only base, and the field window above it (AC2)', () => {
    const reg = new EffectsRegistry();

    // The `∞` row: permanent, no window, nothing counting down.
    reg.applyCollect('speed_boost', true);
    expect(reg.powerUpTemporaryRemaining('speed_boost')).toBeUndefined();
    expect(reg.powerUpTemporaryProgress('speed_boost')).toBeNull();

    // A field pickup on top of the permanent base does count down.
    reg.applyCollect('speed_boost');
    const window = reg.powerUpTemporaryProgress('speed_boost')!;
    expect(window.remaining).toBeCloseTo(window.total, 9);
    expect(window.sweep).toBeCloseTo(1, 9);

    // The window expires back to the permanent base.
    reg.tick(window.total + 1);
    expect(reg.powerUpTemporaryProgress('speed_boost')).toBeNull();
    expect(reg.powerUpLevel('speed_boost')).toBe(1);
  });

  it('never re-resolves the span of a running window when the level changes (AC2)', () => {
    const store = new PowerUpLevelStore();
    const reg = new EffectsRegistry(store);
    reg.applyCollect('speed_boost');
    const captured = reg.powerUpTemporaryProgress('speed_boost')!.total;

    // A mid-window level-up changes the *next* window's length; the running
    // timer keeps the duration it was started with, so the ring cannot jump.
    store.setPermanentLevel('speed_boost', 6);
    expect(
      resolveTemporaryWindow('speed_boost', store.getUpgradeLevel('speed_boost')),
    ).not.toBeCloseTo(captured, 6);

    const progress = reg.powerUpTemporaryProgress('speed_boost')!;
    expect(progress.total).toBeCloseTo(captured, 9);
    expect(progress.remaining).toBeCloseTo(captured, 9);
  });
});

describe('Orbital Strike cadence projection (AC3)', () => {
  it('is null with no permanent strike and for a one-shot pickup (AC3)', () => {
    const reg = new EffectsRegistry();
    expect(reg.strikeProgress()).toBeNull();

    // A field pickup queues one bolt and leaves no interval to count down.
    reg.applyCollect('strike');
    expect(reg.strikeNextBoltSeconds()).toBeUndefined();
    expect(reg.strikeProgress()).toBeNull();
  });

  it('derives the fraction from strikeNextBoltSeconds() and strikeInterval() (AC3)', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('strike', true); // hold-full (permanent) reward
    const interval = reg.strikeInterval();

    // Land the opening bolt so the interval clock runs.
    expect(reg.updateStrike(0.1)).toBe(true);
    reg.resolveStrike();

    const start = reg.strikeProgress()!;
    expect(start.total).toBeCloseTo(interval, 9);
    expect(start.remaining).toBeCloseTo(reg.strikeNextBoltSeconds()!, 9);
    // `arriving`: empty the instant a bolt fires, complete when the next is
    // due.
    expect(start.sweep).toBeCloseTo(0, 6);

    const observed = [start.sweep];
    for (const elapsed of [interval / 4, interval / 4, interval / 4]) {
      expect(reg.updateStrike(elapsed)).toBe(false);
      const progress = reg.strikeProgress()!;
      // One clock: the `next in Ns` label reads the same timer.
      expect(progress.remaining).toBeCloseTo(
        reg.strikeNextBoltSeconds()!,
        9,
      );
      expect(progress.total).toBeCloseTo(interval, 9);
      expect(progress.sweep).toBeCloseTo(1 - progress.remaining / interval, 9);
      observed.push(progress.sweep);
    }

    for (let i = 1; i < observed.length; i++) {
      expect(observed[i]).toBeGreaterThan(observed[i - 1]);
    }
    expect(observed[observed.length - 1]).toBeCloseTo(0.75, 6);
  });

  it('is null while a bolt is latched, because the interval clock is frozen (AC3)', () => {
    const reg = new EffectsRegistry();
    reg.applyCollect('strike', true);
    const interval = reg.strikeInterval();

    // A bolt comes due with nobody able to resolve it: the timer is frozen, so
    // there is no honest countdown and no ring.
    expect(reg.updateStrike(interval + 1)).toBe(true);
    expect(reg.strikeNextBoltSeconds()).toBeUndefined();
    expect(reg.strikeProgress()).toBeNull();

    // Landing the bolt resumes the cadence from empty.
    reg.resolveStrike();
    const resumed = reg.strikeProgress()!;
    expect(resumed.remaining).toBeCloseTo(interval, 6);
    expect(resumed.sweep).toBeCloseTo(0, 6);
  });
});

describe('weapon window fraction derivation (AC4)', () => {
  it('activeWeapons() data yields the expiring fraction for the shared seam (AC4)', () => {
    const reg = new EffectsRegistry();
    reg.applyWeapon('spread');

    const [fresh] = reg.activeWeapons();
    expect(fresh.duration).toBe(10);
    expect(fresh.remaining).toBe(10);
    expect(fresh.tempWindow).toBe(true);
    expect(
      resolveCountdownSweep({
        remaining: fresh.remaining,
        total: fresh.duration,
        mode: 'expiring',
      }),
    ).toBeCloseTo(1, 9);

    reg.tick(2.5);
    const [drained] = reg.activeWeapons();
    // The span is never rewritten as the window burns down.
    expect(drained.duration).toBe(10);
    expect(drained.remaining).toBeCloseTo(7.5, 6);
    expect(
      resolveCountdownSweep({
        remaining: drained.remaining,
        total: drained.duration,
        mode: 'expiring',
      }),
    ).toBeCloseTo(0.75, 6);
  });

  it('a refreshed window restarts the fraction at complete (AC4)', () => {
    const reg = new EffectsRegistry();
    reg.applyWeapon('rapid');
    reg.tick(6);
    const [partial] = reg.activeWeapons();
    expect(partial.remaining / partial.duration).toBeCloseTo(0.4, 6);

    reg.applyWeapon('rapid'); // re-collect refreshes to the full window
    const [refreshed] = reg.activeWeapons();
    expect(refreshed.remaining).toBe(refreshed.duration);
    expect(
      resolveCountdownSweep({
        remaining: refreshed.remaining,
        total: refreshed.duration,
        mode: 'expiring',
      }),
    ).toBeCloseTo(1, 9);
  });

  it('a permanent-only weapon exposes no field window to count down (AC4)', () => {
    const reg = new EffectsRegistry();
    reg.applyWeapon('dual', true);
    const [weapon] = reg.activeWeapons();
    expect(weapon.permanent).toBe(true);
    // No temporary window means no ring on the HUD's `∞` row.
    expect(weapon.tempWindow).toBeFalsy();
  });
});

// ── Mining Laser cadence state (AH-0MW9QMNYP006ZO6T) ─────────────────
//
// The registry owns only the cadence clock and the level-resolved data; the
// shared combat core (F3) selects the nearest live asteroid and resolves the
// shot. These tests pin the registry half: active/unowned, the onset-rung
// cadence (never an interval) and damage resolution, sampling-rate
// independence on the shared beat clock, field-window expiry, permanent
// ownership, refresh on re-collect and the no-banking rule.

describe('Mining Laser cadence state (AH-0MW9QMNYP006ZO6T)', () => {
  /** One sixteenth-note step of the shared 80 BPM lattice (187.5 ms). */
  const stepSeconds = beatPeriodMs(DEFAULT_BPM) / 1000 / 4;

  it('is inactive until collected and resolves the catalogue rung/damage', () => {
    const { registry } = createEffectRegistry();
    expect(registry.isMiningLaserActive()).toBe(false);
    expect(registry.updateMiningLaser(1)).toBe(false);
    // The level-resolved defaults are still readable (level-0 rung, 1 hit).
    const pattern = registry.miningLaserOnsetPattern();
    // Level 0 is one onset per beat: four onsets over the 16-step tile.
    expect(pattern.n).toBe(16);
    expect(pattern.onsets).toEqual([0, 4, 8, 12]);
    expect(registry.miningLaserDamage()).toBe(1);
  });

  it('reads the cadence from the catalogue ledger, not a store stat', () => {
    const store = new PowerUpLevelStore();
    const originalStats = store.stats;
    // Even an unstable/unknown store cannot lose the rung: the cadence is
    // pure catalogue data, so there is no interval stat to fall back on.
    store.stats = (() => ({})) as unknown as typeof store.stats;
    try {
      const registry = new EffectsRegistry(store);
      expect(registry.miningLaserOnsetPattern().onsets).toEqual([0, 4, 8, 12]);
    } finally {
      store.stats = originalStats;
    }
  });

  it('a field pickup starts rapid fire for its temporary window', () => {
    const { registry } = createEffectRegistry();
    registry.applyCollect('mining_laser');

    expect(registry.isMiningLaserActive()).toBe(true);
    expect(registry.miningLaserOnsetPattern().onsets).toEqual([0, 4, 8, 12]);

    // The first shot is due immediately, then one per shared beat onset.
    expect(registry.updateMiningLaser(10)).toBe(true);
    expect(registry.updateMiningLaser(400)).toBe(false);
    expect(registry.updateMiningLaser(750)).toBe(true);
  });

  it('is sampling-rate independent: the same clock time yields the same shots', () => {
    function countShots(sampleMs: number, totalMs: number): number {
      const { registry } = createEffectRegistry();
      registry.applyCollect('mining_laser');
      let shots = 0;
      for (let nowMs = sampleMs; nowMs <= totalMs; nowMs += sampleMs) {
        if (registry.updateMiningLaser(nowMs)) shots += 1;
      }
      return shots;
    }

    // 7.5 s at level 0 (one onset per beat) is the immediate opening shot plus
    // ten beat onsets. The cadence is driven by the shared beat clock, never by
    // the sampling rate, so a fine and a coarse reading of the same timeline
    // agree exactly — not merely within one boundary frame. The window ends a
    // hair past the last onset so sampling granularity cannot drop it.
    const fine = countShots(1, 7_510);
    const coarse = countShots(7, 7_510);
    expect(fine).toBe(11);
    expect(coarse).toBe(fine);
  });

  it('field-window expiry stops fire', () => {
    const { registry, store } = createEffectRegistry();
    registry.applyCollect('mining_laser');
    expect(registry.updateMiningLaser(16)).toBe(true);

    // Advance the shared window clock past the 10 s per-upgrade TTL.
    registry.tick(10.1);

    expect(store.getEffectiveLevel('mining_laser')).toBe(0);
    expect(registry.isMiningLaserActive()).toBe(false);
    // A long gap after expiry fires nothing.
    expect(registry.updateMiningLaser(100)).toBe(false);
    expect(registry.updateMiningLaser(116)).toBe(false);
  });

  it('permanent ownership keeps firing for the rest of the run', () => {
    const { registry } = createEffectRegistry();
    registry.applyCollect('mining_laser', true);

    // A hold-full grant fires immediately (the opening shot).
    let nowMs = 16;
    expect(registry.updateMiningLaser(nowMs)).toBe(true);
    const beatMs = 4 * stepSeconds * 1000; // level 0: one onset per beat

    // Sixty seconds of play: the permanent kind never expires and keeps its
    // level-resolved cadence, so every beat onset lands a shot.
    for (let i = 0; i < 80; i += 1) {
      nowMs += beatMs;
      registry.tick(beatMs / 1000);
      expect(registry.isMiningLaserActive()).toBe(true);
      expect(registry.updateMiningLaser(nowMs)).toBe(true);
    }
  });

  it('re-collecting refreshes the window and the level', () => {
    const { registry, store } = createEffectRegistry();
    registry.applyCollect('mining_laser');
    const baseOnsets = registry.miningLaserOnsetPattern().onsets.length;
    expect(baseOnsets).toBe(4);
    expect(store.getEffectiveLevel('mining_laser')).toBe(1);

    // Advance most of the way through the window.
    registry.tick(9);
    expect(registry.isMiningLaserActive()).toBe(true);

    // Re-collect: the window refreshes to its full TTL and the level rises,
    // so the cadence moves to the next rung (4 → 8 onsets per tile).
    registry.applyCollect('mining_laser');
    expect(store.getEffectiveLevel('mining_laser')).toBe(2);
    const pattern = registry.miningLaserOnsetPattern();
    expect(pattern.k).toBe(8);
    expect(pattern.onsets.length).toBeGreaterThan(baseOnsets);
    expect(pattern.onsets).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);

    // Past the ORIGINAL window but inside the refreshed one.
    registry.tick(2);
    expect(registry.isMiningLaserActive()).toBe(true);

    // Past the refreshed window it stops.
    registry.tick(9);
    expect(store.getEffectiveLevel('mining_laser')).toBe(0);
    expect(registry.isMiningLaserActive()).toBe(false);
  });

  it('does not bank shots across a long gap (silent beats are skipped)', () => {
    const { registry } = createEffectRegistry();
    registry.applyCollect('mining_laser', true);

    expect(registry.updateMiningLaser(16)).toBe(true);
    // A ten-second gap resolves exactly one due shot — never a volley.
    expect(registry.updateMiningLaser(10_000)).toBe(true);
    expect(registry.updateMiningLaser(10_016)).toBe(false);
  });

  it('resolves the level-resolved damage (whole hits, minimum 1)', () => {
    const { registry } = createEffectRegistry();
    registry.applyCollect('mining_laser'); // level 0 → 1 hit
    expect(registry.miningLaserDamage()).toBe(1);
    registry.applyCollect('mining_laser'); // upgrade level 1 → 1 hit
    expect(registry.miningLaserDamage()).toBe(1);
    registry.applyCollect('mining_laser'); // upgrade level 2 → 2 hits
    expect(registry.miningLaserDamage()).toBe(2);
    registry.applyCollect('mining_laser'); // upgrade level 3 → capped at 2
    expect(registry.miningLaserDamage()).toBe(2);
  });

  it('resets to inactive on run reset', () => {
    const { registry } = createEffectRegistry();
    registry.applyCollect('mining_laser', true);
    registry.reset();
    expect(registry.isMiningLaserActive()).toBe(false);
    expect(registry.updateMiningLaser(1)).toBe(false);
  });
});

// ── Mining Laser onset-gated fire step (AH-0MXHFL1KD00648J7) ─────────
//
// **TEST-FIRST.** The onset-gated assertions below are authored red under
// Vitest's `it.fails` (the repo's red-before/green-after convention — see
// `src/core/levelScaling.test.ts`), then flipped to `it` by F4
// (AH-0MXHFLAWN00146NF) when the fire step takes the shared beat-clock
// timestamp. A leftover `it.fails` fails the suite, so the flip is deliberate.
//
// After the immediate opening shot the laser may only fire on an onset of the
// rung its live level resolves to, never twice on the same tick and never as a
// banked catch-up volley. The rung itself is pinned in
// `src/powerups/powerUpLevels.test.ts`; the shared core is pinned in
// `src/scenes/core/miningLaserFire.test.ts`.
describe('Mining Laser onset-gated fire step (AH-0MXHFL1KD00648J7)', () => {
  /**
   * The fire step: the shared beat-clock timestamp in milliseconds replaces
   * the frame delta, with the lattice anchor and the live tempo optional.
   */
  const fireStep = (
    registry: EffectsRegistry,
    nowMs: number,
    anchorMs = 0,
    bpm = DEFAULT_BPM,
  ): boolean => registry.updateMiningLaser(nowMs, anchorMs, bpm);

  it('fires only on the resolved onset ticks, at most once per tick', () => {
    const { registry } = createEffectRegistry();
    // Level 0 rung: one onset per beat (750 ms) on the shared lattice.
    registry.applyCollect('mining_laser', true);

    // The opening shot is immediate, wherever the collection falls.
    expect(fireStep(registry, 100)).toBe(true);
    // Nothing may fire between the opening shot and the next beat onset.
    for (const nowMs of [116, 400, 749]) {
      expect(fireStep(registry, nowMs)).toBe(false);
    }
    // 750 ms is the first onset after the opening shot.
    expect(fireStep(registry, 750)).toBe(true);
    // At most one shot per tick, whatever the frame rate.
    expect(fireStep(registry, 750)).toBe(false);
    for (const nowMs of [800, 991, 1_499]) {
      expect(fireStep(registry, nowMs)).toBe(false);
    }
    expect(fireStep(registry, 1_500)).toBe(true);
  });

  it('fires on the onsets of the denser rung, never on its rests', () => {
    const { registry } = createEffectRegistry();
    // Three field pickups: upgrade level 2 → the E(12, 16) rung — three onsets
    // then a breath (steps 3, 7, 11 and 15 rest).
    registry.applyCollect('mining_laser');
    registry.applyCollect('mining_laser');
    registry.applyCollect('mining_laser');

    const shots: number[] = [];
    for (let nowMs = 0; nowMs <= 3_000; nowMs += 1) {
      if (fireStep(registry, nowMs)) shots.push(nowMs);
    }

    // The opening shot on tick 0 plus every onset tick in the 3 s sweep. The
    // rest steps (562.5, 1 312.5, 2 062.5 and 2 812.5 ms) stay silent.
    expect(shots).toEqual([
      0, 188, 375, 750, 938, 1_125, 1_500, 1_688, 1_875, 2_250, 2_438, 2_625,
      3_000,
    ]);
  });

  it('banks no volley across a long gap', () => {
    const { registry } = createEffectRegistry();
    registry.applyCollect('mining_laser', true);

    expect(fireStep(registry, 1)).toBe(true); // opening shot
    expect(fireStep(registry, 10_000)).toBe(true); // exactly one due shot
    expect(fireStep(registry, 10_001)).toBe(false); // nothing banked
    expect(fireStep(registry, 10_250)).toBe(false);
    expect(fireStep(registry, 10_500)).toBe(true); // the next onset
  });

  it(
    'fires the opening shot immediately on collection and on a hold-full grant',
    () => {
      // A field pickup mid-beat: the first shot never waits for an onset.
      const field = createEffectRegistry();
      field.registry.applyCollect('mining_laser');
      expect(fireStep(field.registry, 410)).toBe(true);
      // The next shot is the next beat onset, not a second off-grid shot.
      expect(fireStep(field.registry, 500)).toBe(false);
      expect(fireStep(field.registry, 750)).toBe(true);

      // The hold-full grant keeps the same immediate opening shot.
      const holdFull = createEffectRegistry();
      holdFull.registry.applyCollect('mining_laser', true);
      expect(fireStep(holdFull.registry, 410)).toBe(true);
      // The damage axis is untouched by the cadence change.
      expect(holdFull.registry.miningLaserDamage()).toBe(1);
    },
  );

  it('scales the onset grid with the shared tempo', () => {
    const { registry } = createEffectRegistry();
    registry.applyCollect('mining_laser', true);

    expect(fireStep(registry, 100, 0, 160)).toBe(true); // opening shot
    expect(fireStep(registry, 300, 0, 160)).toBe(false); // half a beat
    expect(fireStep(registry, 374, 0, 160)).toBe(false);
    // At 160 BPM the beat is 375 ms: the rung's onsets scale with the tempo,
    // the rung shape does not, so the step is never hard-coded.
    expect(fireStep(registry, 375, 0, 160)).toBe(true);
  });

  it('stays silent and unarmed while the laser is unowned', () => {
    const { registry } = createEffectRegistry();

    expect(fireStep(registry, 100)).toBe(false);
    expect(fireStep(registry, 1_000_000)).toBe(false);
    // A later grant still arms the immediate opening shot.
    registry.applyCollect('mining_laser', true);
    expect(fireStep(registry, 1_000_001)).toBe(true);
  });
});

// ── Chrono Field: halved slow + level-scaled field radius (AH-0MWWDSA6P003RILE) ──

describe('Chrono Field — halved slow and level-scaled field radius', () => {
  it('reports the halved enemy-bullet scale while the window is active', () => {
    // Base 0.25 → cap 0.375 means enemy bullets keep 0.75 of their speed at
    // level 0 and 0.625 at the cap (AH-0MWWDSA6P003RILE AC1).
    for (const [upgradeLevel, expected] of [
      [0, 0.75],
      [1, 0.722],
      [5, 0.661],
      [10, 0.635],
      [100, 0.625],
    ] as const) {
      const fixture = createEffectRegistry();
      activateEffectAtUpgradeLevel(fixture, 'chrono', upgradeLevel, {
        permanent: true,
      });
      expect(
        fixture.registry.enemyBulletTimeScale(),
        `level ${upgradeLevel}`,
      ).toBeCloseTo(expected, 3);
    }
  });

  it('reports exactly 1 when the window is inactive', () => {
    const { registry } = createEffectRegistry();
    expect(registry.enemyBulletTimeScale()).toBe(1);
    registry.applyCollect('chrono');
    expect(registry.enemyBulletTimeScale()).toBeLessThan(1);
    registry.reset();
    expect(registry.enemyBulletTimeScale()).toBe(1);
  });

  it('exposes the level-resolved field radius as the one radius source', () => {
    // 150 px at level 0 growing to a 300 px cap (AC2). The registry value is
    // the catalogue value at the effective level — the membership test, the
    // ring and the copy all read this one number.
    for (const [upgradeLevel, expected] of [
      [0, 150],
      [1, 167],
      [5, 218],
      [10, 255],
      [100, 300],
    ] as const) {
      const fixture = createEffectRegistry({ chrono: upgradeLevel });
      expect(
        Math.round(fixture.registry.chronoFieldRadius()),
        `level ${upgradeLevel}`,
      ).toBe(expected);
      expect(fixture.registry.chronoFieldRadius()).toBe(
        resolvePowerUpAtLevel('chrono', upgradeLevel).chronoRadius,
      );
    }
  });

  it('reports the radius with the window gate left to the caller', () => {
    const { registry } = createEffectRegistry({ chrono: 5 });
    // No timed window before a collection: the radius is still resolved.
    expect(registry.isActive('chrono')).toBe(false);
    expect(Math.round(registry.chronoFieldRadius())).toBe(218);
  });
});
