/**
 * Unit tests for the manifest-driven asset resolution added by the playback
 * rewrite (AH-0MUTYV92Y000WJ8Z): a shared `existing-recipe` cue resolves to
 * the asset baked for its sibling, and the preloader URL set is de-duplicated
 * and excludes runtime-shim cues.
 */

import { describe, expect, it } from 'vitest';

import manifest from '../../audio/toneforge/manifest.json';

import {
  CUE_MANIFEST,
  CONTROL_CUES,
  allSfxAssetUrls,
  assetUrlFor,
  cueAssetUrl,
  getCueAsset,
} from './cueManifest';

describe('cueManifest — asset resolution', () => {
  it('resolves a shared existing-recipe cue to its sibling baked seed', () => {
    const entry = CUE_MANIFEST.find((e) => e.cue === 'playVolumeFeedback');
    expect(entry).toBeDefined();
    expect(assetUrlFor(entry!)).toBe(
      'audio/sfx/aihell-player-hull-breach.32120.wav',
    );
  });

  it('falls back to the default seed for a standalone existing recipe', () => {
    const entry = CUE_MANIFEST.find((e) => e.cue === 'playPowerUpCollectSound');
    expect(entry).toBeDefined();
    expect(assetUrlFor(entry!)).toBe('audio/sfx/card-token-earn.1.wav');
  });

  it('cueAssetUrl resolves baked cues and rejects runtime-shim cues', () => {
    expect(cueAssetUrl('playSpawnSound')).toBe(
      'audio/sfx/aihell-enemy-spawn.32101.wav',
    );
    expect(cueAssetUrl('updateThrusterSound')).toBeUndefined();
  });

  it('maps the dedicated boss-hit cue to the baked aihell-boss-hit recipe', () => {
    const entry = getCueAsset('playBossHitSound');
    expect(entry).toBeDefined();
    expect(entry!.recipe).toBe('aihell-boss-hit');
    expect(entry!.delivery).toBe('baked');
    expect(entry!.seeds).toEqual([32208]);
    expect(cueAssetUrl('playBossHitSound')).toBe(
      'audio/sfx/aihell-boss-hit.32208.wav',
    );
  });

  it('the preload set is de-duplicated and excludes runtime-shim assets', () => {
    const urls = allSfxAssetUrls();
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.some((url) => url.includes('thruster'))).toBe(false);
    expect(urls).toContain('audio/sfx/aihell-player-hull-breach.32120.wav');
    expect(urls).toContain('audio/sfx/card-token-earn.1.wav');
    // Every baked manifest variant is present.
    for (const entry of CUE_MANIFEST) {
      for (const seed of entry.seeds) {
        expect(urls).toContain(`audio/sfx/${entry.recipe}.${seed}.wav`);
      }
    }
  });
});

// ── Mystery UFO feel cues (AH-0MVSAJMLL00835T8) ─────────────────────
//
// The UFO feel slices consume four baked cues plus the warble's stop control
// companion. Pin the mapping here so the bake cannot land a cue that aliases
// another recipe/seed or a warble without its lifetime companion.

describe('cueManifest — Mystery UFO feel cues (AH-0MVSAJMLL00835T8)', () => {
  const FEEL_CUES = [
    { cue: 'playMysteryUfoWarbleSound', recipe: 'aihell-mystery-ufo-warble' },
    { cue: 'playMysteryUfoRewardSound', recipe: 'aihell-mystery-ufo-reward' },
    { cue: 'playMysteryUfoDestroySound', recipe: 'aihell-mystery-ufo-destroy' },
    { cue: 'playMineralTinkleSound', recipe: 'aihell-mineral-tinkle' },
  ] as const;

  it('maps the four feel cues to their own baked recipe and seed', () => {
    const seenSeeds = new Set<number>();
    for (const expected of FEEL_CUES) {
      const entry = getCueAsset(expected.cue);
      expect(entry, `${expected.cue} is missing from CUE_MANIFEST`).toBeDefined();
      expect(entry!.delivery).toBe('baked');
      expect(entry!.recipe).toBe(expected.recipe);
      expect(entry!.seeds).toHaveLength(1);

      const seed = entry!.seeds[0];
      // Seeds stay inside the game-specific reservation block.
      expect(seed).toBeGreaterThanOrEqual(32100);
      expect(seed).toBeLessThanOrEqual(32299);
      expect(seenSeeds.has(seed), `seed ${seed} is reused`).toBe(false);
      seenSeeds.add(seed);

      expect(cueAssetUrl(expected.cue)).toBe(
        `audio/sfx/${expected.recipe}.${seed}.wav`,
      );
    }
  });

  it('gives every feel cue a distinct recipe and asset (no silent aliasing)', () => {
    const recipes = FEEL_CUES.map(
      (expected) => getCueAsset(expected.cue)!.recipe,
    );
    expect(new Set(recipes).size).toBe(FEEL_CUES.length);
    const urls = FEEL_CUES.map((expected) => cueAssetUrl(expected.cue));
    expect(new Set(urls).size).toBe(FEEL_CUES.length);
  });

  it('lists the warble stop companion as a control cue', () => {
    expect(CONTROL_CUES).toContain('stopMysteryUfoWarbleSound');
    // The companion owns no asset of its own: it releases the start cue.
    expect(getCueAsset('stopMysteryUfoWarbleSound')).toBeUndefined();
  });

  it('the preloader fetches every feel-cue asset', () => {
    const urls = allSfxAssetUrls();
    for (const expected of FEEL_CUES) {
      const entry = getCueAsset(expected.cue)!;
      for (const seed of entry.seeds) {
        expect(urls).toContain(`audio/sfx/${entry.recipe}.${seed}.wav`);
      }
    }
  });
});

// ── Dedicated Orbital Strike cue (AH-0MVS2SZBY004HJ2D) ───────────────
//
// TEST-FIRST (AH-0MVS2SW8V007ZBJQ, parent AC2): the cue-authoring sibling
// registers `playOrbitalStrikeSound` behind the new `aihell-orbital-strike`
// recipe. Pinned now so the strike cue cannot land as an ad-hoc synthesis or
// a clone of an existing recipe.

describe('cueManifest — dedicated orbital-strike cue (AH-0MVS2SZBY004HJ2D)', () => {
  it('maps playOrbitalStrikeSound to the new baked aihell-orbital-strike recipe', () => {
    const entry = getCueAsset('playOrbitalStrikeSound');
    expect(entry).toBeDefined();
    expect(entry!.recipe).toBe('aihell-orbital-strike');
    expect(entry!.delivery).toBe('baked');
    // A fresh seed from the game-specific reservation block (32100–32199 per
    // docs/AUDIO_TONEFORGE_CUE_MAPPING.md), so the strike cannot alias an
    // existing recipe's baked asset.
    expect(entry!.seeds).toHaveLength(1);
    const seed = entry!.seeds[0];
    expect(seed).toBeGreaterThanOrEqual(32100);
    expect(seed).toBeLessThanOrEqual(32199);
    expect(cueAssetUrl('playOrbitalStrikeSound')).toBe(
      `audio/sfx/aihell-orbital-strike.${seed}.wav`,
    );
    // The preloader actually fetches the baked strike asset.
    expect(allSfxAssetUrls()).toContain(`audio/sfx/aihell-orbital-strike.${seed}.wav`);
  });

  it('is structurally distinct from the AOE sister cues (different recipe, seed, asset)', () => {
    const strike = getCueAsset('playOrbitalStrikeSound');
    const nova = getCueAsset('playNovaImpactSound');
    const mortar = getCueAsset('playMortarDetonationSound');
    expect(strike).toBeDefined();
    expect(nova).toBeDefined();
    expect(mortar).toBeDefined();
    // Different recipe file, different baked seed, different asset URL — the
    // strike never aliases the Nova ring ping or the Mortar detonation wash.
    expect(strike!.recipe).not.toBe(nova!.recipe);
    expect(strike!.recipe).not.toBe(mortar!.recipe);
    const strikeSeed = strike!.seeds[0];
    expect(nova!.seeds).not.toContain(strikeSeed);
    expect(mortar!.seeds).not.toContain(strikeSeed);
    expect(cueAssetUrl('playOrbitalStrikeSound')).not.toBe(
      cueAssetUrl('playNovaImpactSound'),
    );
    expect(cueAssetUrl('playOrbitalStrikeSound')).not.toBe(
      cueAssetUrl('playMortarDetonationSound'),
    );
  });
});

// ── Dedicated Mining Laser fire cue (AH-0MW9QMQ7B005WFH9) ────────────
//
// The Mining Laser fires constantly while owned (up to one shot per sixteenth
// note), so its tick must be its own baked cue: short, distinct from the player
// cannon's square tick, and capped by the shared one-shot funnel. Pinned here
// so the cue cannot land as an ad-hoc synthesis or a clone of cannon fire.

describe('cueManifest — dedicated Mining Laser fire cue (AH-0MW9QMQ7B005WFH9)', () => {
  it('maps playMiningLaserFireSound to a dedicated baked recipe and seed', () => {
    const entry = getCueAsset('playMiningLaserFireSound');
    expect(entry).toBeDefined();
    expect(entry!.recipe).toBe('aihell-mining-laser-fire');
    expect(entry!.delivery).toBe('baked');
    // A fresh seed from the game-specific reservation block, so the cutting
    // tick cannot alias an existing recipe's baked asset.
    expect(entry!.seeds).toHaveLength(1);
    const seed = entry!.seeds[0];
    expect(seed).toBeGreaterThanOrEqual(32100);
    expect(seed).toBeLessThanOrEqual(32299);
    expect(cueAssetUrl('playMiningLaserFireSound')).toBe(
      `audio/sfx/aihell-mining-laser-fire.${seed}.wav`,
    );
    // The preloader actually fetches the baked asset.
    expect(allSfxAssetUrls()).toContain(
      `audio/sfx/aihell-mining-laser-fire.${seed}.wav`,
    );
  });

  it('never aliases the player cannon tick (a different sound for a different weapon)', () => {
    const mining = getCueAsset('playMiningLaserFireSound');
    const cannon = getCueAsset('playCannonFireSound');
    expect(mining).toBeDefined();
    expect(cannon).toBeDefined();
    expect(mining!.recipe).not.toBe(cannon!.recipe);
    expect(cannon!.seeds).not.toContain(mining!.seeds[0]);
    expect(cueAssetUrl('playMiningLaserFireSound')).not.toBe(
      cueAssetUrl('playCannonFireSound'),
    );
  });
});

// ── Player mineral pickup chime (AH-0MWNMRD6I002CCVT) ───────────────
//
// The pickup chime is the audible half of the mineral-chime feature. It owns
// a dedicated baked recipe rather than reusing the Mystery UFO spill tinkle,
// so a mineral pickup can never read as a spill.

describe('cueManifest — player mineral pickup chime (AH-0MWNMRD6I002CCVT)', () => {
  it('maps playMineralCollectChimeSound to the baked aihell-mineral-chime recipe at seed 32292', () => {
    const entry = getCueAsset('playMineralCollectChimeSound');
    expect(entry).toBeDefined();
    expect(entry!.delivery).toBe('baked');
    expect(entry!.recipe).toBe('aihell-mineral-chime');
    expect(entry!.seeds).toEqual([32292]);
    expect(cueAssetUrl('playMineralCollectChimeSound')).toBe(
      'audio/sfx/aihell-mineral-chime.32292.wav',
    );
    // The preloader actually fetches the baked pickup asset.
    expect(allSfxAssetUrls()).toContain(
      'audio/sfx/aihell-mineral-chime.32292.wav',
    );
  });

  it('never aliases the Mystery UFO spill tinkle', () => {
    const chime = getCueAsset('playMineralCollectChimeSound')!;
    const tinkle = getCueAsset('playMineralTinkleSound')!;
    expect(chime.recipe).not.toBe(tinkle.recipe);
    expect(tinkle.seeds).not.toContain(32292);
    expect(cueAssetUrl('playMineralCollectChimeSound')).not.toBe(
      cueAssetUrl('playMineralTinkleSound'),
    );
  });
});

// ── Enemy weapon-variety SFX families (parent AH-0MXBYUK0W004CJVD AC4) ──
//
// TEST-FIRST (AH-0MXCCKFYW0019RNK): the audio sibling AH-0MXCCKKOS005GRWU adds
// three distinct destruction families beyond the generic/Diver/Boss cues plus
// one non-lethal enemy-hit cue. Each must be registered in
// `audio/toneforge/manifest.json` (the raw source of `CUE_MANIFEST`), owned by a
// dedicated baked `aihell-` recipe with a fresh seed in the reservation block,
// and never alias an existing destruction/hit sound. Flipping these `it.fails`
// markers to `it` is the sibling's completion gate.

describe('cueManifest — enemy weapon-variety SFX (AH-0MXCCKKOS005GRWU)', () => {
  const VARIETY_SFX_CUES = [
    { cue: 'playMineDestructionSound', recipe: 'aihell-mine-destruction' },
    { cue: 'playSeekerDestructionSound', recipe: 'aihell-seeker-destruction' },
    { cue: 'playLaserDestructionSound', recipe: 'aihell-laser-destruction' },
    { cue: 'playEnemyHitSound', recipe: 'aihell-enemy-hit' },
  ] as const;

  /** Existing destruction/hit recipes the new families must not alias. */
  const EXISTING_FAMILY_RECIPES = [
    'aihell-enemy-destruction',
    'aihell-diver-destruction',
    'aihell-boss-destruction',
    'aihell-boss-hit',
  ] as const;

  interface RawManifestEntry {
    readonly cue: string;
    readonly recipe: string;
    readonly delivery: string;
    readonly seeds: readonly number[];
  }
  const rawCues = (manifest as unknown as { cues: RawManifestEntry[] }).cues;

  it.fails('registers three destruction families and one enemy-hit cue in manifest.json with dedicated baked recipes', () => {
    for (const expected of VARIETY_SFX_CUES) {
      const raw = rawCues.find((entry) => entry.cue === expected.cue);
      expect(
        raw,
        `${expected.cue} is missing from audio/toneforge/manifest.json`,
      ).toBeDefined();
      expect(raw!.recipe, `${expected.cue} recipe`).toBe(expected.recipe);
      expect(raw!.delivery, `${expected.cue} delivery`).toBe('baked');
      expect(raw!.seeds, `${expected.cue} seeds`).toHaveLength(1);

      const typed = getCueAsset(expected.cue);
      expect(typed, `${expected.cue} missing from CUE_MANIFEST`).toBeDefined();
      expect(typed!.recipe).toBe(expected.recipe);
      expect(typed!.delivery).toBe('baked');
      expect(typed!.seeds).toEqual(raw!.seeds);
    }
  });

  it.fails('bakes each new cue into the reserved seed block and preloads its asset', () => {
    for (const expected of VARIETY_SFX_CUES) {
      const entry = getCueAsset(expected.cue);
      expect(entry, `${expected.cue} missing from CUE_MANIFEST`).toBeDefined();
      expect(entry!.seeds).toHaveLength(1);
      const seed = entry!.seeds[0];
      // Game-specific reservation block (audio/toneforge/manifest.json).
      expect(seed, `${expected.cue} seed ${seed}`).toBeGreaterThanOrEqual(32100);
      expect(seed, `${expected.cue} seed ${seed}`).toBeLessThanOrEqual(32399);
      const expectedUrl = `audio/sfx/${expected.recipe}.${seed}.wav`;
      expect(cueAssetUrl(expected.cue)).toBe(expectedUrl);
      expect(allSfxAssetUrls()).toContain(expectedUrl);
    }
  });

  it.fails('never aliases another cue (distinct recipes, seeds and assets)', () => {
    const recipes = VARIETY_SFX_CUES.map((expected) => expected.recipe);
    expect(new Set(recipes).size).toBe(VARIETY_SFX_CUES.length);
    for (const recipe of recipes) {
      expect(EXISTING_FAMILY_RECIPES as readonly string[]).not.toContain(recipe);
    }

    // Every new recipe is used by exactly its own cue (no silent sharing).
    for (const expected of VARIETY_SFX_CUES) {
      const sharing = CUE_MANIFEST.filter(
        (entry) => entry.recipe === expected.recipe,
      ).map((entry) => entry.cue);
      expect(sharing, `${expected.recipe} sharers`).toEqual([expected.cue]);
    }

    // Every new seed is unique across the whole manifest.
    const allSeeds = CUE_MANIFEST.flatMap((entry) => entry.seeds);
    for (const expected of VARIETY_SFX_CUES) {
      const entry = getCueAsset(expected.cue)!;
      const seed = entry.seeds[0];
      expect(
        allSeeds.filter((other) => other === seed),
        `seed ${seed} must be unique`,
      ).toHaveLength(1);
    }

    // The four new assets resolve to four distinct files.
    const urls = VARIETY_SFX_CUES.map((expected) =>
      cueAssetUrl(expected.cue),
    );
    expect(new Set(urls).size).toBe(VARIETY_SFX_CUES.length);
  });
});
