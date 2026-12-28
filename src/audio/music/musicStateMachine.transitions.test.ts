/**
 * Transition-matrix tests for the boss and low-health tension slice
 * (AH-0MVMH3H0D0083NQT AC1, AC2, AC4, AC6).
 *
 * Covers:
 * - every row of the chapter's §5.2 transition matrix is documented and, for
 *   its non-wildcard rows, reachable by the playback state machine;
 * - BOSS, low-health ESCALATION (tension) and RESOLVE transitions commit only
 *   at bar boundaries of the shared beat clock;
 * - undocumented transitions are rejected (invalid-transition handling),
 *   including the `no-direct-escalation-ambient` rule;
 * - the 4-bar ENGAGED hold after escalation clears defers downward requests;
 * - reset paths (explicit reset and RESOLVE → AMBIENT/menu).
 */

import { describe, expect, it } from 'vitest';

import { createBeatClock, isOnGrid } from '../../utils/beat';
import { MUSIC_TRANSITIONS, type MusicStateName } from './contract';
import {
  ALLOWED_PLAYBACK_TRANSITIONS,
  ENGAGED_HOLD_BARS,
  PLAYBACK_CONTRACT_STATE,
  MusicPlaybackState,
  MusicStateMachine,
  barPeriodMs,
  isValidPlaybackTransition,
} from './musicStateMachine';
import {
  isDocumentedContractTransition,
  playbackTransitionMatrixId,
} from './transitionMatrix';

const ALL_STATES: readonly MusicPlaybackState[] = [
  'SILENT',
  'MENU_ATTRACT',
  'WAVE_COMBAT',
  'ESCALATION',
  'BOSS',
  'RESOLVE',
];

const CONTRACT_TO_PLAYBACK: Readonly<
  Record<Exclude<MusicStateName, never>, MusicPlaybackState>
> = {
  AMBIENT: 'MENU_ATTRACT',
  ENGAGED: 'WAVE_COMBAT',
  ESCALATION: 'ESCALATION',
  BOSS: 'BOSS',
  RESOLVE: 'RESOLVE',
};

function commitAtBoundary(
  machine: MusicStateMachine,
  clock: ReturnType<typeof createBeatClock>,
  state: MusicPlaybackState,
): void {
  const accepted = machine.request(state);
  expect(accepted).toBe(true);
  clock.advance(machine.pendingTransitionAtMs! - clock.now());
  const event = machine.update();
  expect(event?.to).toBe(state);
  expect(isOnGrid(event!.atMs, barPeriodMs(clock.bpm), clock.anchorMs)).toBe(
    true,
  );
}

describe('chapter §5.2 transition matrix coverage (AC4)', () => {
  it('documents every row of the contract transition matrix', () => {
    expect(MUSIC_TRANSITIONS.length).toBe(11);
    for (const row of MUSIC_TRANSITIONS) {
      expect(
        isDocumentedContractTransition(row.from, row.to),
        `${row.id} (${row.from} → ${row.to}) is not documented`,
      ).toBe(true);
      expect(playbackTransitionMatrixId).toBeDefined();
    }
  });

  it('plays every non-wildcard matrix row through the playback state machine', () => {
    for (const row of MUSIC_TRANSITIONS) {
      if (row.from === 'ANY' || row.from === 'DUCKED') continue;
      if (row.to === 'ANY') continue;
      if (row.to === 'DUCKED') {
        // DUCKED is a mixing-layer modifier (§4), not a playback state.
        expect(isDocumentedContractTransition(row.from, 'DUCKED')).toBe(true);
        continue;
      }
      const from = CONTRACT_TO_PLAYBACK[row.from as MusicStateName];
      const to = CONTRACT_TO_PLAYBACK[row.to as MusicStateName];
      expect(
        isValidPlaybackTransition(from, to),
        `${row.id}: ${from} → ${to} should be allowed`,
      ).toBe(true);
      expect(playbackTransitionMatrixId(from, to)).toBe(row.id);
    }
  });

  it('projects the ANY/DUCKED wildcard rows onto the playback states', () => {
    // ANY → RESOLVE (player death) is valid from every combat state.
    for (const from of ['MENU_ATTRACT', 'WAVE_COMBAT', 'ESCALATION', 'BOSS'] as const) {
      expect(isValidPlaybackTransition(from, 'RESOLVE')).toBe(true);
    }
    // ANY → DUCKED and DUCKED → ANY are documented for every state.
    for (const state of [
      'AMBIENT',
      'ENGAGED',
      'ESCALATION',
      'BOSS',
      'RESOLVE',
    ] as const) {
      expect(isDocumentedContractTransition(state, 'DUCKED')).toBe(true);
      expect(isDocumentedContractTransition('DUCKED', state)).toBe(true);
    }
  });

  it('maps every playback state to its chapter §4 mix state', () => {
    expect(PLAYBACK_CONTRACT_STATE).toEqual({
      SILENT: 'AMBIENT',
      MENU_ATTRACT: 'AMBIENT',
      WAVE_COMBAT: 'ENGAGED',
      ESCALATION: 'ESCALATION',
      BOSS: 'BOSS',
      RESOLVE: 'RESOLVE',
    });
  });

  it('rejects every undocumented playback transition (AC4 invalid paths)', () => {
    for (const from of ALL_STATES) {
      for (const to of ALL_STATES) {
        if (from === to) continue;
        const allowed = ALLOWED_PLAYBACK_TRANSITIONS[from].includes(to);
        expect(isValidPlaybackTransition(from, to)).toBe(allowed);
      }
    }
    // Explicitly forbidden transitions (chapter rules / matrix omissions).
    const forbidden: Array<[MusicPlaybackState, MusicPlaybackState]> = [
      ['ESCALATION', 'MENU_ATTRACT'], // no-direct-escalation-ambient (§4)
      ['ESCALATION', 'SILENT'],
      ['BOSS', 'MENU_ATTRACT'],
      ['BOSS', 'WAVE_COMBAT'],
      ['SILENT', 'ESCALATION'],
      ['SILENT', 'BOSS'],
      ['MENU_ATTRACT', 'ESCALATION'],
      ['MENU_ATTRACT', 'BOSS'],
      ['RESOLVE', 'WAVE_COMBAT'],
      ['RESOLVE', 'BOSS'],
    ];
    for (const [from, to] of forbidden) {
      expect(isValidPlaybackTransition(from, to), `${from} → ${to}`).toBe(false);
    }
  });

  it('leaves the machine untouched when a request is rejected', () => {
    const clock = createBeatClock({ bpm: 80 });
    const machine = new MusicStateMachine(clock);
    machine.request('MENU_ATTRACT');
    machine.update();
    commitAtBoundary(machine, clock, 'WAVE_COMBAT');
    commitAtBoundary(machine, clock, 'ESCALATION');

    clock.advance(1000);
    expect(machine.request('MENU_ATTRACT')).toBe(false);
    expect(machine.state).toBe('ESCALATION');
    expect(machine.requestedState).toBe('ESCALATION');
    expect(machine.pendingTransitionAtMs).toBeNull();
    expect(machine.update()).toBeNull();
  });
});

describe('boss, low-health tension and resolve transitions (AC1, AC2, AC4)', () => {
  it('enters BOSS only on the next bar boundary (AC1)', () => {
    const clock = createBeatClock({ bpm: 80 }); // bar = 3000 ms
    const machine = new MusicStateMachine(clock);
    machine.request('MENU_ATTRACT');
    machine.update(); // t=0
    commitAtBoundary(machine, clock, 'WAVE_COMBAT');

    clock.advance(1000); // mid-bar at t=1000; next bar boundary is 3000
    expect(machine.request('BOSS')).toBe(true);
    expect(machine.pendingTransitionAtMs).toBe(3000);
    expect(machine.state).toBe('WAVE_COMBAT');

    clock.advance(1999); // 2999 ms
    expect(machine.update()).toBeNull();
    expect(machine.state).toBe('WAVE_COMBAT');

    clock.advance(1); // 3000 ms — bar boundary
    const event = machine.update();
    expect(event).toMatchObject({ from: 'WAVE_COMBAT', to: 'BOSS', atMs: 3000 });
    expect(isOnGrid(event!.atMs, barPeriodMs(80), 0)).toBe(true);
    expect(machine.state).toBe('BOSS');
  });

  it('allows the boss cut-in from ESCALATION too (§5.2 escalation-boss)', () => {
    const clock = createBeatClock({ bpm: 80 });
    const machine = new MusicStateMachine(clock);
    machine.request('MENU_ATTRACT');
    machine.update();
    commitAtBoundary(machine, clock, 'WAVE_COMBAT');
    commitAtBoundary(machine, clock, 'ESCALATION');
    expect(machine.request('BOSS')).toBe(true);
    clock.advance(machine.pendingTransitionAtMs! - clock.now());
    expect(machine.update()?.to).toBe('BOSS');
  });

  it('crossing into low health enters ESCALATION and restoring returns to the underlying state (AC2)', () => {
    const clock = createBeatClock({ bpm: 80 });
    const machine = new MusicStateMachine(clock);
    machine.request('MENU_ATTRACT');
    machine.update();
    commitAtBoundary(machine, clock, 'WAVE_COMBAT');

    // Low health → ESCALATION on the next bar boundary.
    clock.advance(500);
    expect(machine.request('ESCALATION')).toBe(true);
    expect(machine.state).toBe('WAVE_COMBAT');
    clock.advance(machine.pendingTransitionAtMs! - clock.now());
    expect(machine.update()).toMatchObject({
      from: 'WAVE_COMBAT',
      to: 'ESCALATION',
    });

    // Restoring health returns to ENGAGED (WAVE_COMBAT) on the next boundary.
    clock.advance(500);
    expect(machine.request('WAVE_COMBAT')).toBe(true);
    clock.advance(machine.pendingTransitionAtMs! - clock.now());
    expect(machine.update()).toMatchObject({
      from: 'ESCALATION',
      to: 'WAVE_COMBAT',
    });
    expect(machine.state).toBe('WAVE_COMBAT');
  });

  it('supports BOSS → ESCALATION (boss-escalation) and BOSS → RESOLVE (boss-resolve)', () => {
    const clock = createBeatClock({ bpm: 80 });
    const machine = new MusicStateMachine(clock);
    machine.request('MENU_ATTRACT');
    machine.update();
    commitAtBoundary(machine, clock, 'WAVE_COMBAT');
    commitAtBoundary(machine, clock, 'BOSS');
    commitAtBoundary(machine, clock, 'ESCALATION');
    expect(machine.state).toBe('ESCALATION');

    // Back to BOSS then resolve (victory).
    commitAtBoundary(machine, clock, 'BOSS');
    commitAtBoundary(machine, clock, 'RESOLVE');
    expect(machine.state).toBe('RESOLVE');
    // RESOLVE → AMBIENT (resolve-ambient) on a bar boundary.
    commitAtBoundary(machine, clock, 'MENU_ATTRACT');
    expect(machine.state).toBe('MENU_ATTRACT');
  });

  it('accepts ANY → RESOLVE from every combat state', () => {
    for (const from of ['WAVE_COMBAT', 'ESCALATION', 'BOSS'] as const) {
      const clock = createBeatClock({ bpm: 80 });
      const machine = new MusicStateMachine(clock);
      machine.request('MENU_ATTRACT');
      machine.update();
      if (from !== 'WAVE_COMBAT') commitAtBoundary(machine, clock, 'WAVE_COMBAT');
      if (from === 'ESCALATION' || from === 'BOSS') {
        commitAtBoundary(machine, clock, 'ESCALATION');
      }
      if (from === 'BOSS') commitAtBoundary(machine, clock, 'BOSS');
      commitAtBoundary(machine, clock, 'RESOLVE');
      expect(machine.state).toBe('RESOLVE');
    }
  });

  it('applies the 4-bar ENGAGED hold before a further downward transition (AC4)', () => {
    const clock = createBeatClock({ bpm: 80 }); // bar = 3000 ms
    const machine = new MusicStateMachine(clock);
    machine.request('MENU_ATTRACT');
    machine.update();
    commitAtBoundary(machine, clock, 'WAVE_COMBAT');
    commitAtBoundary(machine, clock, 'ESCALATION');

    // Escalation clears mid-bar → ENGAGED commits at the next boundary
    // (t = 1000 → 3000 ms).
    clock.advance(1000);
    expect(machine.request('WAVE_COMBAT')).toBe(true);
    expect(machine.pendingTransitionAtMs).toBe(3000);
    clock.advance(2000);
    expect(machine.update()).toMatchObject({
      from: 'ESCALATION',
      to: 'WAVE_COMBAT',
      atMs: 3000,
    });
    const holdEnd = 3000 + ENGAGED_HOLD_BARS * barPeriodMs(80);
    expect(holdEnd).toBe(15000);
    expect(machine.engagedHoldUntilMs).toBe(holdEnd);

    // A downward request during the hold is deferred to the hold end.
    clock.advance(1000); // 4000 ms, inside the hold
    expect(machine.request('MENU_ATTRACT')).toBe(true);
    expect(machine.pendingTransitionAtMs).toBe(holdEnd);
    expect(machine.state).toBe('WAVE_COMBAT');

    clock.advance(holdEnd - clock.now() - 1);
    expect(machine.update()).toBeNull();
    expect(machine.state).toBe('WAVE_COMBAT');

    clock.advance(1);
    const event = machine.update();
    expect(event).toMatchObject({
      from: 'WAVE_COMBAT',
      to: 'MENU_ATTRACT',
      atMs: holdEnd,
    });
    expect(isOnGrid(event!.atMs, barPeriodMs(80), 0)).toBe(true);
    // The hold is released once the state leaves ENGAGED.
    expect(machine.engagedHoldUntilMs).toBeNull();
  });

  it('allows an upward transition during the hold', () => {
    const clock = createBeatClock({ bpm: 80 });
    const machine = new MusicStateMachine(clock);
    machine.request('MENU_ATTRACT');
    machine.update();
    commitAtBoundary(machine, clock, 'WAVE_COMBAT');
    commitAtBoundary(machine, clock, 'ESCALATION');
    commitAtBoundary(machine, clock, 'WAVE_COMBAT');
    const holdEnd = machine.engagedHoldUntilMs!;

    clock.advance(500);
    expect(machine.request('ESCALATION')).toBe(true);
    // Upward/lateral requests are not deferred by the downward hold.
    expect(machine.pendingTransitionAtMs).toBeLessThan(holdEnd);
  });

  it('resets cleanly to SILENT, cancelling pending transitions and the hold (AC4 reset)', () => {
    const clock = createBeatClock({ bpm: 80 });
    const machine = new MusicStateMachine(clock);
    machine.request('MENU_ATTRACT');
    machine.update();
    commitAtBoundary(machine, clock, 'WAVE_COMBAT');
    commitAtBoundary(machine, clock, 'ESCALATION');
    commitAtBoundary(machine, clock, 'BOSS');

    // Pending request, then reset.
    clock.advance(500);
    machine.request('RESOLVE');
    expect(machine.pendingTransitionAtMs).not.toBeNull();
    machine.reset();

    expect(machine.state).toBe('SILENT');
    expect(machine.requestedState).toBe('SILENT');
    expect(machine.pendingTransitionAtMs).toBeNull();
    expect(machine.engagedHoldUntilMs).toBeNull();
    expect(machine.update()).toBeNull();

    // A reset machine can start a fresh session from the menu.
    expect(machine.request('MENU_ATTRACT')).toBe(true);
    expect(machine.request('SILENT')).toBe(true);
    expect(machine.pendingTransitionAtMs).toBeNull();
  });
});
