/**
 * Transition-matrix validator (AH-0MVMH3H0D0083NQT AC4).
 *
 * The chapter's §5.2 transition matrix is the authoritative test fixture
 * (`MUSIC_TRANSITIONS` in `contract.ts`). This module turns it into a pure
 * predicate so invalid transitions can be rejected and every documented row
 * (including the `ANY` and `DUCKED` wildcard rows) can be asserted.
 *
 * The runtime playback state machine (`musicStateMachine.ts`) is the
 * playback-level projection of the matrix; `DUCKED` is a bus-duck modifier
 * applied by the mixing layer (`mixing.ts`), so it is deliberately not a
 * playback state.
 */

import {
  MUSIC_TRANSITIONS,
  type MusicTransition,
  type TransitionNode,
} from './contract';
import {
  PLAYBACK_CONTRACT_STATE,
  type MusicPlaybackState,
} from './musicStateMachine';

/**
 * Returns every §5.2 matrix row that documents `from → to`, honouring the
 * `ANY` wildcard as "any state" and `DUCKED` as the ducked modifier node.
 */
export function matchingContractTransitions(
  from: TransitionNode,
  to: TransitionNode,
): MusicTransition[] {
  return MUSIC_TRANSITIONS.filter((row) => {
    const fromOk = row.from === from || row.from === 'ANY';
    const toOk = row.to === to || row.to === 'ANY';
    return fromOk && toOk;
  });
}

/** Whether `from → to` is a documented §5.2 transition. */
export function isDocumentedContractTransition(
  from: TransitionNode,
  to: TransitionNode,
): boolean {
  return matchingContractTransitions(from, to).length > 0;
}

/**
 * The §5.2 matrix id backing a playback transition (for traceability), or
 * null when the chapter does not document it.
 */
export function playbackTransitionMatrixId(
  from: MusicPlaybackState,
  to: MusicPlaybackState,
): string | null {
  if (from === 'SILENT' && to === 'MENU_ATTRACT') return 'reset-menu';
  if (from === 'MENU_ATTRACT' && to === 'SILENT') return 'reset-silent';
  if (from === 'WAVE_COMBAT' && to === 'SILENT') return 'reset-silent';
  if (from === 'WAVE_COMBAT' && to === 'MENU_ATTRACT') return 'reset-ambient';
  if (from === 'RESOLVE' && to === 'SILENT') return 'reset-silent';
  const matches = matchingContractTransitions(
    PLAYBACK_CONTRACT_STATE[from],
    PLAYBACK_CONTRACT_STATE[to],
  );
  return matches[0]?.id ?? null;
}
