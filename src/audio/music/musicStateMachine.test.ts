/**
 * Unit tests for the minimal music state machine (AH-0MVMH34700084SGM AC4).
 *
 * Proves that entering and leaving the menu/attract state happen only on a
 * bar boundary of the shared beat clock, that the bar length is derived from
 * the clock's configured tempo (never a hard-coded period) and that pending
 * requests can be cancelled before the boundary.
 */

import { describe, expect, it } from 'vitest';

import { createBeatClock, isOnGrid } from '../../utils/beat';
import { beatPeriodMs } from '../../utils/beat';
import {
  BEATS_PER_BAR,
  MusicStateMachine,
  barPeriodMs,
  nextBarBoundaryMs,
} from './musicStateMachine';

describe('music state machine — bar-boundary transitions (AC4)', () => {
  it('derives the bar period from the shared clock tempo, not a constant', () => {
    expect(BEATS_PER_BAR).toBe(4);
    expect(barPeriodMs(80)).toBe(3000);
    expect(barPeriodMs(160)).toBe(1500);
    expect(barPeriodMs(120)).toBe(2000);
    // Invalid tempos fall back to the shared default (80 BPM).
    expect(barPeriodMs(0)).toBe(3000);
  });

  it('starts SILENT with no pending transition', () => {
    const machine = new MusicStateMachine(createBeatClock());
    expect(machine.state).toBe('SILENT');
    expect(machine.requestedState).toBe('SILENT');
    expect(machine.pendingTransitionAtMs).toBeNull();
    expect(machine.update()).toBeNull();
  });

  it('enters the menu/attract state only at the next bar boundary', () => {
    const clock = createBeatClock({ bpm: 80 }); // bar = 3000 ms
    const machine = new MusicStateMachine(clock);

    clock.advance(1000); // mid-bar
    machine.request('MENU_ATTRACT');

    expect(machine.pendingTransitionAtMs).toBe(3000);
    expect(machine.state).toBe('SILENT');

    clock.advance(1999); // 2999 ms — still before the boundary
    expect(machine.update()).toBeNull();
    expect(machine.state).toBe('SILENT');

    clock.advance(1); // exactly 3000 ms — the bar boundary
    const event = machine.update();

    expect(event).not.toBeNull();
    expect(event?.from).toBe('SILENT');
    expect(event?.to).toBe('MENU_ATTRACT');
    expect(event?.requestedAtMs).toBe(1000);
    expect(event?.atMs).toBe(3000);
    expect(isOnGrid(event!.atMs, barPeriodMs(80), 0)).toBe(true);
    expect(machine.state).toBe('MENU_ATTRACT');
    expect(machine.pendingTransitionAtMs).toBeNull();
  });

  it('leaves the menu/attract state only at a bar boundary', () => {
    const clock = createBeatClock({ bpm: 80 });
    const machine = new MusicStateMachine(clock);

    machine.request('MENU_ATTRACT');
    machine.update(); // t=0 is a bar boundary → immediate entry
    expect(machine.state).toBe('MENU_ATTRACT');

    clock.advance(4000);
    machine.request('SILENT');
    expect(machine.pendingTransitionAtMs).toBe(6000);

    clock.advance(1999); // 5999 ms
    expect(machine.update()).toBeNull();
    expect(machine.state).toBe('MENU_ATTRACT');

    clock.advance(1); // 6000 ms
    const event = machine.update();
    expect(event?.from).toBe('MENU_ATTRACT');
    expect(event?.to).toBe('SILENT');
    expect(event?.atMs).toBe(6000);
    expect(isOnGrid(event!.atMs, barPeriodMs(80), 0)).toBe(true);
    expect(machine.state).toBe('SILENT');
  });

  it('moves with the tempo when the clock tempo changes', () => {
    const clock = createBeatClock({ bpm: 120 }); // bar = 2000 ms
    const machine = new MusicStateMachine(clock);

    clock.advance(500);
    machine.request('MENU_ATTRACT');
    expect(machine.pendingTransitionAtMs).toBe(2000);
    expect(nextBarBoundaryMs(clock, 500)).toBe(2000);

    clock.advance(1499);
    expect(machine.update()).toBeNull();
    clock.advance(1);
    expect(machine.update()?.atMs).toBe(2000);
  });

  it('cancels a pending change when the current state is requested again', () => {
    const clock = createBeatClock({ bpm: 80 });
    const machine = new MusicStateMachine(clock);

    clock.advance(1000);
    machine.request('MENU_ATTRACT');
    expect(machine.pendingTransitionAtMs).toBe(3000);

    machine.request('SILENT'); // back to the state already in effect
    expect(machine.pendingTransitionAtMs).toBeNull();

    clock.advance(3000);
    expect(machine.update()).toBeNull();
    expect(machine.state).toBe('SILENT');
  });

  it('enters WAVE_COMBAT from MENU_ATTRACT only at a bar boundary (AC1)', () => {
    const clock = createBeatClock({ bpm: 80 }); // bar = 3000 ms
    const machine = new MusicStateMachine(clock);

    machine.request('MENU_ATTRACT');
    machine.update(); // t=0 is a bar boundary
    expect(machine.state).toBe('MENU_ATTRACT');

    clock.advance(1000); // mid-bar
    machine.request('WAVE_COMBAT');
    expect(machine.requestedState).toBe('WAVE_COMBAT');
    expect(machine.pendingTransitionAtMs).toBe(3000);
    expect(machine.state).toBe('MENU_ATTRACT');

    clock.advance(1999); // 2999 ms — still mid-bar
    expect(machine.update()).toBeNull();
    expect(machine.state).toBe('MENU_ATTRACT');

    clock.advance(1); // 3000 ms — bar boundary
    const event = machine.update();
    expect(event).toMatchObject({
      from: 'MENU_ATTRACT',
      to: 'WAVE_COMBAT',
      requestedAtMs: 1000,
      atMs: 3000,
    });
    expect(isOnGrid(event!.atMs, barPeriodMs(80), 0)).toBe(true);
    expect(machine.state).toBe('WAVE_COMBAT');
  });

  it('leaves WAVE_COMBAT only at a bar boundary too', () => {
    const clock = createBeatClock({ bpm: 80 });
    const machine = new MusicStateMachine(clock);
    machine.request('WAVE_COMBAT');
    machine.update();
    expect(machine.state).toBe('WAVE_COMBAT');

    clock.advance(4500);
    machine.request('MENU_ATTRACT');
    expect(machine.pendingTransitionAtMs).toBe(6000);
    clock.advance(1499);
    expect(machine.update()).toBeNull();
    clock.advance(1);
    const event = machine.update();
    expect(event?.from).toBe('WAVE_COMBAT');
    expect(event?.to).toBe('MENU_ATTRACT');
    expect(event?.atMs).toBe(6000);
    expect(isOnGrid(event!.atMs, barPeriodMs(80), 0)).toBe(true);
  });

  it('combat tempo is coherent with the shared beat grid (AC2)', () => {
    // Combat zone is 160 BPM = 2 x the default 80 BPM shared beat clock, so a
    // combat bar (4 beats at 160) is exactly 2 shared beats — every combat
    // bar boundary lands on the player-fire beat grid, never fighting it.
    const combatBarMs = barPeriodMs(160);
    expect(combatBarMs).toBe(1500);
    expect(combatBarMs).toBe(beatPeriodMs(80) * 2);
    expect(isOnGrid(combatBarMs, beatPeriodMs(80))).toBe(true);
    expect(isOnGrid(combatBarMs * 2, barPeriodMs(80))).toBe(true);
  });

  it('retargets to a new shared clock when adopted by a combat scene', () => {
    const menuClock = createBeatClock({ bpm: 80 });
    const machine = new MusicStateMachine(menuClock);
    machine.request('MENU_ATTRACT');
    machine.update();
    expect(machine.state).toBe('MENU_ATTRACT');

    const battleClock = createBeatClock({ bpm: 80 });
    battleClock.advance(1000);
    machine.setClock(battleClock);
    machine.request('WAVE_COMBAT');
    expect(machine.pendingTransitionAtMs).toBe(3000);
  });

  it('honours a non-zero beat-clock anchor', () => {
    const clock = createBeatClock({ bpm: 80, anchorMs: 500 });
    const machine = new MusicStateMachine(clock);

    clock.advance(1000);
    machine.request('MENU_ATTRACT');
    // Bar boundaries are anchor + k * 3000 → 3500 is the next one after 1000.
    expect(machine.pendingTransitionAtMs).toBe(3500);
  });
});
