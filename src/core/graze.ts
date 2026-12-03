/**
 * Pure near-miss (graze) detection band (AH-0MWL7ORK8007LXJI; retained by
 * AH-0MX5BJWVE008B7W1).
 *
 * This module is the one pure rule for measuring how close hostiles pass to
 * the ship:
 *
 * 1. **Graze band** — a live hostile passes within
 *    `contactRadius + grazeBand` of the ship's collision centre, but outside
 *    the contact distance that would be a hit.
 * 2. **Once per pass** — each hostile is credited once, keyed by a stable
 *    per-object id, and is only re-creditable after it leaves the band by
 *    more than {@link GRAZE_HYSTERESIS}, is destroyed or expires.
 *
 * The signal is **player-invisible**: it no longer awards score, shows a HUD
 * read-out or plays a cue. It is retained only as a promo-recording signal —
 * footage dense in near misses makes the most exciting highlight reel — so the
 * recorded action-intensity series carries the per-sample near-miss count
 * (`docs/dev/action-intensity.md` §7).
 *
 * The module is Phaser-free, allocation-free on the hot path and consumes no
 * RNG, so the same input trace always produces the same near-miss count.
 * `CombatCoreScene` owns one {@link GrazeTracker} per run and `CombatScene`
 * feeds it from the shared collision pipeline, so the game and every gym
 * resolve identical values (gym↔game parity, AH-0MUGZDTFX004RBD1).
 *
 * @module core/graze
 */

/**
 * Width (px) of the graze band beyond the contact distance — a hostile whose
 * centre is inside `contactRadius + GRAZE_BAND` but outside `contactRadius`
 * is a near miss. Tunable in one place.
 */
export const GRAZE_BAND = 12;

/**
 * Hysteresis (px) a credited hostile must leave the band by before it becomes
 * creditable again, so a hostile hovering at the band edge cannot farm credit.
 */
export const GRAZE_HYSTERESIS = 4;

/** Explicit tunables record for the whole rule. */
export interface GrazeTunables {
  /** Band width beyond the contact distance (px). */
  readonly grazeBand: number;
  /** Distance (px) a credited hostile must leave the band by to re-credit. */
  readonly hysteresis: number;
}

/** One credited hostile's bookkeeping. */
interface CreditedHostile {
  /** Distance observed at the last pass (diagnostic / test seam). */
  distance: number;
  /** The observation pass that last saw this hostile alive. */
  pass: number;
}

/** The shipped tunables — retune the feel here, never in a scene. */
export const DEFAULT_GRAZE_TUNABLES: GrazeTunables = {
  grazeBand: GRAZE_BAND,
  hysteresis: GRAZE_HYSTERESIS,
};

/**
 * Where a hostile sits relative to the ship:
 * - `hit` — inside the contact distance (the collision pipeline's own test);
 * - `graze` — outside the contact distance but inside the graze band;
 * - `clear` — outside both.
 */
export type GrazeZone = 'hit' | 'graze' | 'clear';

/** The graze band's outer edge (px) for a given contact distance. */
export function grazeRadiusFor(
  contactRadius: number,
  tunables: GrazeTunables = DEFAULT_GRAZE_TUNABLES,
): number {
  return contactRadius + tunables.grazeBand;
}

/**
 * Resolves which zone a centre-to-centre distance falls in. Judged on the
 * shared collision centre and radii (never sprite bounds), so a graze is
 * exactly the band between "would hit" and "near miss".
 */
export function resolveGrazeZone(
  distance: number,
  contactRadius: number,
  tunables: GrazeTunables = DEFAULT_GRAZE_TUNABLES,
): GrazeZone {
  if (distance <= contactRadius) return 'hit';
  if (distance <= grazeRadiusFor(contactRadius, tunables)) return 'graze';
  return 'clear';
}

/**
 * The whole near-miss rule as one run-scoped state machine.
 *
 * The scene feeds it one `observe()` per live hostile per frame, `beginPass()`
 * / `endPass()` around each collision pass and `reset()` at run start. It owns
 * no display objects, no audio and no RNG.
 */
export class GrazeTracker {
  /** The tunables this tracker resolves with. */
  readonly tunables: GrazeTunables;

  /** Near misses credited this run. */
  private _grazeCount = 0;
  /**
   * Hostiles currently credited — keyed by the scene's stable per-object id.
   * Only hostiles that have entered the band are tracked, so a wide-open
   * screen allocates nothing. `pass` records the last observation pass that
   * saw the hostile, so {@link endPass} can drop the records of hostiles that
   * are gone (destroyed, expired or removed) without the scene enumerating
   * every destruction site.
   */
  private _credited = new Map<number, CreditedHostile>();

  /** Monotonic observation-pass counter (see {@link beginPass}). */
  private _pass = 0;

  constructor(tunables: Partial<GrazeTunables> = {}) {
    this.tunables = { ...DEFAULT_GRAZE_TUNABLES, ...tunables };
  }

  /** Near misses credited this run (the recorded promo signal). */
  get grazeCount(): number {
    return this._grazeCount;
  }

  /** Hostiles currently credited (one record per hostile in the band). */
  get creditedCount(): number {
    return this._credited.size;
  }

  /**
   * Opens an observation pass. The scene calls this once per frame before
   * feeding every live hostile to {@link observe} and {@link endPass} after —
   * so a credited hostile that no longer exists (destroyed, expired, removed
   * from the field) is dropped without the scene having to enumerate every
   * destruction site.
   */
  beginPass(): void {
    this._pass += 1;
  }

  /**
   * Closes the current observation pass, dropping the credit records of any
   * hostile not observed in it — the object is gone, so its credit must clear.
   */
  endPass(): void {
    if (this._credited.size === 0) return;
    for (const [id, record] of this._credited) {
      if (record.pass !== this._pass) this._credited.delete(id);
    }
  }

  /**
   * Observes one live hostile for one frame.
   *
   * @param objectId — the scene's stable per-object id (never reused while
   *   the hostile lives).
   * @param distance — centre-to-centre distance from the ship.
   * @param contactRadius — the contact distance that would be a hit (the
   *   same radius the collision pass tests).
   * @returns `true` when this observation credited a near miss.
   */
  observe(objectId: number, distance: number, contactRadius: number): boolean {
    const bandEdge = grazeRadiusFor(contactRadius, this.tunables);
    const releaseEdge = bandEdge + this.tunables.hysteresis;

    if (distance <= contactRadius) {
      // Inside the hit radius: the pass ended in contact, not a near miss, so
      // the credit record is dropped (it cannot farm on the way out).
      this._credited.delete(objectId);
      return false;
    }

    const credited = this._credited.get(objectId);
    if (credited !== undefined) {
      // Already counted for this pass: stays counted until it clears the band
      // by more than the hysteresis margin.
      if (distance > releaseEdge) {
        this._credited.delete(objectId);
        return false;
      }
      credited.distance = distance;
      credited.pass = this._pass;
      return false;
    }

    if (distance > bandEdge) return false;

    // A fresh entry into the band — count it once.
    this._credited.set(objectId, { distance, pass: this._pass });
    this._grazeCount += 1;
    return true;
  }

  /**
   * Drops an object's credit record because it is gone (destroyed, expired or
   * removed from the field). Called by the scene at the same seam that
   * destroys the object, so a reused id can never inherit a stale credit.
   */
  forget(objectId: number): void {
    this._credited.delete(objectId);
  }

  /** Resets the run: counter and every credit record. */
  reset(): void {
    this._grazeCount = 0;
    this._credited.clear();
    this._pass = 0;
  }
}
