/**
 * Shared telegraphed enemy-beam hazard tests (AH-0MXCCKH9S0061NC7).
 *
 * Pins the hazard contract the lasers slice consumes:
 * - telegraph clamped up to the shared 500 ms minimum, inert during the tell;
 * - live for a bounded duration at the telegraph boundary, then expired;
 * - damage once per activation (a second overlapping call is refused, even on
 *   a later live frame), and never outside the live window;
 * - segment geometry: on-axis and off-axis within the capsule hit, beyond the
 *   length or outside the width miss, and beams never wrap across the arena
 *   seam.
 *
 * No Phaser boot: the hazard is pure geometry + timing.
 */

import { describe, expect, it } from 'vitest';

import { MIN_BULLET_TELEGRAPH_MS } from './bulletBehaviour';
import {
  BEAM_REACTION_BUDGET_MS,
  beamEscapeDistancePx,
  beamHitCorridorHalfWidthPx,
  createEnemyBeamHazard,
  DEFAULT_BEAM_HAZARD_WIDTH_PX,
} from './enemyBeamHazard';

describe('enemyBeamHazard — telegraph, live window and expiry', () => {
  it('clamps the telegraph to the shared minimum and defaults safely', () => {
    const clamped = createEnemyBeamHazard({
      originX: 0,
      originY: 0,
      angle: 0,
      length: 400,
      telegraphMs: 200,
      durationMs: 300,
    });
    expect(clamped.telegraphMs).toBe(MIN_BULLET_TELEGRAPH_MS);
    expect(clamped.durationMs).toBe(300);

    const defaults = createEnemyBeamHazard({
      originX: 0,
      originY: 0,
      angle: 0,
      length: 400,
    });
    expect(defaults.telegraphMs).toBeGreaterThanOrEqual(
      MIN_BULLET_TELEGRAPH_MS,
    );
    expect(defaults.durationMs).toBeGreaterThan(0);
    expect(defaults.width).toBe(DEFAULT_BEAM_HAZARD_WIDTH_PX);
  });

  it('is inert during the telegraph, live at the boundary, then expired', () => {
    const beam = createEnemyBeamHazard({
      originX: 100,
      originY: 100,
      angle: 0,
      length: 300,
      telegraphMs: 500,
      durationMs: 300,
    });

    expect(beam.armed).toBe(false);
    expect(beam.expired).toBe(false);
    expect(beam.tryConsumeHit(200, 100, 10)).toBe(false);

    beam.step(0.49);
    expect(beam.armed).toBe(false);
    expect(beam.live).toBe(false);
    expect(beam.tryConsumeHit(200, 100, 10)).toBe(false);

    // 500 ms: telegraph complete, beam live.
    beam.step(0.01);
    expect(beam.armed).toBe(true);
    expect(beam.live).toBe(true);
    expect(beam.expired).toBe(false);

    // 700 ms: still inside the 300 ms live window (500 → 800).
    beam.step(0.2);
    expect(beam.live).toBe(true);

    // 800 ms: telegraph + duration reached, beam over.
    beam.step(0.1);
    expect(beam.live).toBe(false);
    expect(beam.expired).toBe(true);
    expect(beam.tryConsumeHit(200, 100, 10)).toBe(false);
  });
});

describe('enemyBeamHazard — geometry and damage-once', () => {
  function liveBeam(angle: number, length = 400, width = 12) {
    const beam = createEnemyBeamHazard({
      originX: 100,
      originY: 100,
      angle,
      length,
      width,
      telegraphMs: MIN_BULLET_TELEGRAPH_MS,
      durationMs: 500,
    });
    beam.step(0.5);
    expect(beam.live).toBe(true);
    return beam;
  }

  it('consumes a hit at most once per activation', () => {
    const beam = liveBeam(0);

    // Overlapping target inside the beam capsule: first call hits.
    expect(beam.tryConsumeHit(250, 100, 8)).toBe(true);
    expect(beam.hitConsumed).toBe(true);

    // Same activation — another overlap is refused, even on a later live frame.
    expect(beam.tryConsumeHit(250, 100, 8)).toBe(false);
    beam.step(0.1);
    expect(beam.live).toBe(true);
    expect(beam.tryConsumeHit(180, 100, 8)).toBe(false);
  });

  it('does not consume a hit when the target is outside the beam', () => {
    const beam = liveBeam(0);

    // Beyond the beam length.
    expect(beam.tryConsumeHit(600, 100, 8)).toBe(false);
    // Off-axis beyond half-width + target radius (6 + 8 = 14 px).
    expect(beam.tryConsumeHit(250, 115, 8)).toBe(false);
    expect(beam.hitConsumed).toBe(false);
    // Once the target steps inside the capsule the hit is still available.
    expect(beam.tryConsumeHit(250, 112, 8)).toBe(true);
  });

  it('tests the finite segment, not the infinite ray, and never wraps', () => {
    // Aimed off the right edge: endpoint is fixed at origin + length × dir.
    const beam = liveBeam(0, 400);
    expect(beam.endX).toBeCloseTo(500, 9);
    expect(beam.endY).toBeCloseTo(100, 9);

    // A wrapped position on the far left (x = 50) is 450 px behind the origin
    // and 550 px from the endpoint: a beam never wraps, so it misses.
    expect(beam.tryConsumeHit(50, 100, 10)).toBe(false);
    expect(beam.tryConsumeHit(520, 100, 10)).toBe(false);
  });

  it('hits a target that only clips the beam edge with its radius', () => {
    const beam = liveBeam(Math.PI / 2, 300, 10); // downward from (100,100)
    expect(beam.endX).toBeCloseTo(100, 9);
    expect(beam.endY).toBeCloseTo(400, 9);

    // 4 px off-axis: half-width 5 alone misses a point, but a 6 px radius
    // target overlaps (5 + 6 = 11 ≥ 4).
    expect(
      createEnemyBeamHazard({
        originX: 100,
        originY: 100,
        angle: Math.PI / 2,
        length: 300,
        width: 10,
        telegraphMs: 500,
        durationMs: 200,
      }).tryConsumeHit(104, 200, 6),
    ).toBe(false);
    expect(beam.tryConsumeHit(104, 200, 6)).toBe(true);
  });
});

describe('enemyBeamHazard — moving source, fixed destination (AH-0MYA3MBTV005QEY3)', () => {
  it('tracks a live source point while the destination endpoint stays fixed', () => {
    const source = { x: 100, y: 100 };
    const beam = createEnemyBeamHazard({
      originX: 100,
      originY: 100,
      angle: 0,
      length: 400,
      source,
      telegraphMs: 500,
      durationMs: 300,
    });
    expect(beam.endX).toBeCloseTo(500, 9);
    expect(beam.endY).toBeCloseTo(100, 9);
    expect(beam.length).toBe(400);

    source.x = 120;
    source.y = 130;
    beam.step(0.1);

    expect(beam.originX).toBe(120);
    expect(beam.originY).toBe(130);
    // Destination fixed: the segment pivots around the locked far endpoint.
    expect(beam.endX).toBeCloseTo(500, 9);
    expect(beam.endY).toBeCloseTo(100, 9);
    expect(beam.angle).toBeCloseTo(Math.atan2(-30, 380), 9);
    expect(beam.length).toBeCloseTo(Math.hypot(380, -30), 9);
  });

  it('hits on the tracked segment and ignores a non-finite source', () => {
    const source = { x: 100, y: 100 };
    const beam = createEnemyBeamHazard({
      originX: 100,
      originY: 100,
      angle: 0,
      length: 400,
      source,
      telegraphMs: 500,
      durationMs: 300,
    });
    source.x = 120;
    source.y = 130;
    beam.step(0.5);
    expect(beam.live).toBe(true);

    // A point on the old line is now 28 px off the pivoted segment: misses.
    expect(beam.tryConsumeHit(140, 100, 6)).toBe(false);
    // A point on the tracked segment hits (midpoint of source → fixed end).
    expect(beam.tryConsumeHit(310, 115, 6)).toBe(true);

    // A non-finite source read never corrupts the last valid geometry.
    source.x = Number.NaN;
    beam.step(0.1);
    expect(beam.originX).toBe(120);
    expect(beam.originY).toBe(130);
  });
});

describe('enemyBeamHazard — shared escape-margin geometry (AH-0MYA3MBTV005QEY3)', () => {
  it('exposes the same corridor half-width the hit test uses', () => {
    expect(beamHitCorridorHalfWidthPx(12, 10)).toBe(16);
    expect(beamHitCorridorHalfWidthPx(0, 10)).toBe(10);
    expect(beamHitCorridorHalfWidthPx(Number.NaN, -5)).toBe(0);
  });

  it('computes the from-rest escape distance with the speed cap', () => {
    // 0.5 s at 300 px/s² reaches 150 px/s (under a 175 px/s cap): 0.5×300×0.5² = 37.5 px.
    expect(beamEscapeDistancePx(500, 300, 175)).toBeCloseTo(37.5, 9);
    // 0.65 s: 0.5833 s to the 175 px/s cap (~51.04 px), then 0.0667 s at 175 px/s.
    expect(beamEscapeDistancePx(650, 300, 175)).toBeGreaterThan(60);
    // Degenerate inputs never produce a negative or NaN distance.
    expect(beamEscapeDistancePx(0, 300, 175)).toBe(0);
    expect(beamEscapeDistancePx(-100, 300, 175)).toBe(0);
    expect(beamEscapeDistancePx(BEAM_REACTION_BUDGET_MS, 0, 175)).toBe(0);
  });
});
