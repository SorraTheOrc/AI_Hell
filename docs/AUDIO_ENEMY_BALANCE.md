# Enemy audio balance — `tf analyze` report (AC1)

Deterministic pre-change amplitude/spectral baseline for the enemy cue set, produced by the
**Balance the levels of all enemy sounds (AH-0MVAUU594007S92Q)** epic. Child item:
**Analysis report: enemy cue tf analyze metrics (AC1) (AH-0MVCRR10A001OM2K)**.

> This revision documents the **pre-change (as-committed) baseline** of the 27 enemy cue assets.
> The post-change revision (§4) records the state after the **AC3 scale snapping** child landed and the
> enemy set was re-rendered; the amplitude-tier retune (AC2) and Scout-fire replacement (AC4) children
> are tracked separately.

## 1. Method (deterministic)

- **Tool:** ToneForge `tf analyze` (ToneForge **v0.1.0** as reported by `tf version`;
  installed package metadata `node_modules/toneforge` 0.1.2, pinned revision
  `5934fb0a0835e8b6ee8297a3a28f51e811b50b0b` in `audio/toneforge/pin.json`)
- **Invocation:** `tf analyze --input <asset>.wav --json` — one call per committed enemy asset
- **Sample rate:** 44 100 Hz, 16-bit PCM (as rendered by `npm run build-audio:render`)
- **Analysis version:** `1.0` (reported per file by the tool)
- **Metrics:** peak (linear), RMS (linear, full signal), crest factor = peak / RMS, spectral
  centroid (Hz), duration (s). Clipping/silence flags noted when non-default.
- **Set:** 20 enemy cue entries in `audio/toneforge/manifest.json` expanding to **27 committed
  assets** in `public/audio/sfx/` at this baseline (multi-seed variant ranges:
  `aihell-enemy-destruction` ×3, `aihell-diver-destruction` ×3, `aihell-boss-phase-cue` ×4).
  The enemy weapon-variety pass (AH-0MXCCKKOS005GRWU) later added four enemy cues
  (`aihell-mine-destruction`, `aihell-seeker-destruction`, `aihell-laser-destruction`,
  `aihell-enemy-hit`), bringing the guarded set to **24 enemy cue entries / 31 committed assets**;
  their metrics are in §4.6.
- The exact command sequence used to regenerate the raw JSON:

```bash
tf analyze --input public/audio/sfx/aihell-enemy-spawn.32101.wav --json
# … repeated for every asset in the table below (27 files) …
```

## 2. Pre-change baseline (as-committed assets)

Per-asset metrics for every committed enemy cue asset. Assets are grouped by their parent
brief's category tier (ambience / subtle / heavy) for the AC2 discussion.

| Cue (manifest entry) | Recipe / asset | Seed | Duration (s) | Peak | RMS | Crest factor | Spectral centroid (Hz) |
|---|---|---|---|---|---|---|---|
| playDiveSound | `aihell-diver-dive-loop.32191.wav` | 32191 | 2.000 | 0.0590 | 0.0137 | 4.312 | 4090.3 |
| playSpawnSound | `aihell-enemy-spawn.32101.wav` | 32101 | 0.180 | 0.1200 | 0.0680 | 1.764 | 3943.0 |
| playTankAdvanceCue | `aihell-tank-advance.32140.wav` | 32140 | 0.600 | 0.1791 | 0.0910 | 1.969 | 3367.6 |
| playScoutAdvanceCue | `aihell-scout-advance.32180.wav` | 32180 | 0.600 | 0.0800 | 0.0564 | 1.417 | 1015.3 |
| playPhaserAdvanceCue | `aihell-phaser-advance.32170.wav` | 32170 | 0.600 | 0.0800 | 0.0564 | 1.417 | 744.8 |
| playPhaserFireSound | `aihell-phaser-fire.32171.wav` | 32171 | 0.100 | 0.1189 | 0.0358 | 3.323 | 1848.0 |
| playDiverFireSound | `aihell-diver-fire.32192.wav` | 32192 | 0.100 | 0.1451 | 0.0443 | 3.279 | 3566.5 |
| playSwarmBurstSound | `aihell-swarm-burst.32160.wav` | 32160 | 0.200 | 0.1466 | 0.0376 | 3.893 | 2619.8 |
| playScoutFireSound | `weapon-laser-zap.1.wav` | 1 | 0.108 | 0.9774 | 0.2985 | 3.275 | 550.4 |
| playDiverDiveStartSound | `aihell-diver-dive-start.32190.wav` | 32190 | 0.250 | 0.1431 | 0.0688 | 2.080 | 3702.1 |
| playBulletDestructionSound | `aihell-bullet-destruction.32130.wav` | 32130 | 0.070 | 0.1200 | 0.0665 | 1.805 | 6560.1 |
| playDestructionSound | `aihell-enemy-destruction.32110.wav` | 32110 | 0.280 | 0.2896 | 0.0983 | 2.948 | 3622.7 |
| playDestructionSound | `aihell-enemy-destruction.32111.wav` | 32111 | 0.280 | 0.2896 | 0.0983 | 2.946 | 3693.4 |
| playDestructionSound | `aihell-enemy-destruction.32112.wav` | 32112 | 0.280 | 0.2899 | 0.0983 | 2.950 | 3634.8 |
| playDiverDestructionSound | `aihell-diver-destruction.32193.wav` | 32193 | 0.370 | 0.3055 | 0.0852 | 3.584 | 3205.5 |
| playDiverDestructionSound | `aihell-diver-destruction.32194.wav` | 32194 | 0.370 | 0.3062 | 0.0852 | 3.592 | 3228.0 |
| playDiverDestructionSound | `aihell-diver-destruction.32195.wav` | 32195 | 0.370 | 0.3056 | 0.0852 | 3.585 | 3119.6 |
| playBossDestructionSound | `aihell-boss-destruction.32203.wav` | 32203 | 0.600 | 0.2198 | 0.1275 | 1.724 | 2986.4 |
| playTankFireSound | `aihell-tank-fire.32141.wav` | 32141 | 0.370 | 0.4647 | 0.1209 | 3.845 | 2641.7 |
| playBossFireSound | `aihell-boss-fire.32200.wav` | 32200 | 0.220 | 0.4012 | 0.1041 | 3.854 | 2824.9 |
| playBossHitSound | `aihell-boss-hit.32208.wav` | 32208 | 0.160 | 0.4466 | 0.0954 | 4.683 | 4792.2 |
| playBossPhaseCue | `aihell-boss-phase-cue.32204.wav` | 32204 | 0.300 | 0.1000 | 0.0976 | 1.024 | 5700.8 |
| playBossPhaseCue | `aihell-boss-phase-cue.32205.wav` | 32205 | 0.300 | 0.1000 | 0.0977 | 1.024 | 5696.6 |
| playBossPhaseCue | `aihell-boss-phase-cue.32206.wav` | 32206 | 0.300 | 0.1000 | 0.0977 | 1.024 | 5698.8 |
| playBossPhaseCue | `aihell-boss-phase-cue.32207.wav` | 32207 | 0.300 | 0.1000 | 0.0977 | 1.024 | 5703.8 |
| playBossSpawnSound | `aihell-boss-spawn.32201.wav` | 32201 | 0.450 | 0.1779 | 0.0732 | 2.429 | 139.7 |
| playBossPhaseTransitionSound | `aihell-boss-phase-transition.32202.wav` | 32202 | 0.350 | 0.1200 | 0.0686 | 1.749 | 3962.4 |

### 2.1 Pre-change spread (the problem statement)

The parent brief's headline figures are reproduced over the 26 non-outlier cues (every enemy
cue except the existing-recipe Scout fire shot, which is called out separately below; the
brief's "26-cue set" counts the pre-change asset files excluding `weapon-laser-zap.1.wav` —
27 committed enemy WAVs total, per §1):

- **Peak spread ≈ 7.9×** — min peak **0.059** (`aihell-diver-dive-loop.32191.wav`), max peak
  **0.465** (`aihell-tank-fire.32141.wav`)
- **RMS spread ≈ 9.3×** — min RMS **0.014** (`aihell-diver-dive-loop.32191.wav`), max RMS
  **0.128** (`aihell-boss-destruction.32203.wav`)

Including the Scout fire outlier the full 27-asset spread is ≈ **16.6× peak** and
≈ **21.8× RMS** — the outlier dominates the set's dynamic range.

### 2.2 Scout fire — the near-clipping outlier (AC4 target)

| Asset | Peak | RMS | Crest factor | Duration (s) |
|---|---|---|---|---|
| `weapon-laser-zap.1.wav` | **0.977** (near-clipping) | **0.298** | 3.27 | 0.108 |

- Peak **0.977** approaches the digital ceiling (1.0) — headroom ≈ 0.2 dB; the asset is the
  single worst offender and is ~2.3× louder (RMS) than the next loudest enemy cue
  (`aihell-boss-destruction.32203.wav`, RMS 0.128) and ~3.5× the median non-outlier RMS
  (0.085).
- Runtime `TANK_SCOUT_FIRE_VOLUME_SCALE` (0.5×) mitigates playback level but does not fix the
  baked asset's headroom; AC4 replaces it with an in-repo balanced recipe.
- `tf analyze` reports `clipping: false` (the peak is < 1.0) but the margin is negligible; after
  the 0.5× runtime scale the effective peak ≈ 0.49.

## 3. Amplitude tiers (AC2 targets, from the parent brief)

| Tier | Category RMS target | Cues |
|---|---|---|
| Ambience | ≤ 0.02 | `aihell-diver-dive-loop` (`playDiveSound`) |
| Subtle one-shots | 0.055 (±1.5 dB) | spawn, tank/scout/phaser advance, phaser fire, diver fire, swarm-burst, dive-start, bullet-destruction |
| Heavy one-shots | 0.090 (±1.5 dB) | enemy/diver/boss destruction, tank fire, boss fire/hit/phase-cue/spawn, boss-phase-transition, **Scout fire (post-AC4, AH-0MVCRR2H2007VPDU)** |

All peaks must be ≤ **0.50** (AC2), and the multi-seed variant ranges (`enemy-destruction`,
`diver-destruction`) must stay within < 0.5 dB of each other.

## 4. Post-change values (final rebalance revision — committed after A-minor AC3 + amplitude AC2)

**Revision note:** this section records the enemy set **after the full rebalance** — the AC3 A-minor
scale snapping (AH-0MVCRR203005HKVZ), the AC2 amplitude-tier retune (AH-0MVD02WZI004QCTP, landed
here) and the AC4 Scout-fire swap (AH-0MVCRR2H2007VPDU) are all applied: every pitched oscillator
automation point (static / start / end) and every multi-seed range in every enemy recipe sits on an
**A natural minor** note (`A B C D E F G`, equal temperament, A4 = 440 Hz, ≤ 10 cents — the guard's
tolerance), and every rendered enemy WAV sits inside its documented category RMS tier (±1.5 dB:
ambience `dive-loop` ≤ 0.02, subtle one-shots 0.055, heavy one-shots 0.090) with peak ≤ 0.50.
The set was re-rendered (`npm run build-audio:render`) and `checksums.json` regenerated; the balance
guard (`node scripts/audio-balance-guard.mjs`) is green on all 20 enemy cues.

- **Seed changes (scale-degree variants):** `aihell-enemy-destruction` 32110–32112 →
  **32113 / 32128 / 32144** (starts A3/A4/E5, all descending to A1); `aihell-diver-destruction`
  32193–32195 → **32173 / 32176 / 32197** (starts E3/B3/E4, all descending to E2);
  `aihell-boss-phase-cue` 32204–32207 → **32242 / 32227 / 32207 / 32204** (phase rises A3/A4/E5/A5,
  each to A5). Each seed anchors on a distinct A-minor note pair; per-kill variation is preserved.
- **Amplitude retune (AC2, AH-0MVD02WZI004QCTP):** one `mix` bus-gain edit per out-of-tier enemy
  recipe snapped the rendered RMS onto its documented tier — spawn 0.0680→0.0550, bullet-destruction
  0.0665→0.0550, tank-advance 0.0908→0.0550, tank-fire 0.1205→0.0900, swarm-burst 0.0386→0.0550,
  phaser-fire 0.0358→0.0550, dive-start 0.0688→0.0550, diver-fire 0.0443→0.0550, boss-spawn
  0.0732→0.0900, boss-phase-transition 0.0686→0.0900, boss-destruction 0.1255→0.0900. Cues already
  in tier (advances, dive-loop, multi-seed destructions, boss fire/hit/phase-cue) were unchanged.

The Scout-fire outlier is resolved by the AC4 recipe swap — see §4.2.

Per-asset metrics for every committed enemy cue asset after the full rebalance (same analysis method
and invocation as §1):

| Cue (manifest entry) | Recipe / asset | Seed | Duration (s) | Peak | RMS | Crest factor | Spectral centroid (Hz) |
|---|---|---|---|---|---|---|---|
| playDiveSound | `aihell-diver-dive-loop.32191.wav` | 32191 | 2.000 | 0.0590 | 0.0137 | 4.312 | 4090.3 |
| playSpawnSound | `aihell-enemy-spawn.32101.wav` | 32101 | 0.180 | 0.0970 | 0.0550 | 1.764 | 3943.0 |
| playTankAdvanceCue | `aihell-tank-advance.32140.wav` | 32140 | 0.600 | 0.1084 | 0.0550 | 1.970 | 3317.7 |
| playScoutAdvanceCue | `aihell-scout-advance.32180.wav` | 32180 | 0.600 | 0.0800 | 0.0564 | 1.417 | 1015.3 |
| playPhaserAdvanceCue | `aihell-phaser-advance.32170.wav` | 32170 | 0.600 | 0.0800 | 0.0564 | 1.417 | 744.8 |
| playPhaserFireSound | `aihell-phaser-fire.32171.wav` | 32171 | 0.100 | 0.1799 | 0.0550 | 3.273 | 1844.6 |
| playDiverFireSound | `aihell-diver-fire.32192.wav` | 32192 | 0.100 | 0.1798 | 0.0550 | 3.270 | 3572.6 |
| playSwarmBurstSound | `aihell-swarm-burst.32160.wav` | 32160 | 0.200 | 0.2196 | 0.0550 | 3.990 | 2789.4 |
| playScoutFireSound | `aihell-scout-fire.32181.wav` | 32181 | 0.108 | 0.1900 | 0.0955 | 1.990 | 5369.9 |
| playDiverDiveStartSound | `aihell-diver-dive-start.32190.wav` | 32190 | 0.250 | 0.1131 | 0.0550 | 2.057 | 3593.7 |
| playBulletDestructionSound | `aihell-bullet-destruction.32130.wav` | 32130 | 0.070 | 0.0992 | 0.0550 | 1.805 | 6459.8 |
| playDestructionSound | `aihell-enemy-destruction.32113.wav` | 32113 | 0.280 | 0.2937 | 0.0986 | 2.978 | 3293.1 |
| playDestructionSound | `aihell-enemy-destruction.32128.wav` | 32128 | 0.280 | 0.2868 | 0.0981 | 2.923 | 3767.9 |
| playDestructionSound | `aihell-enemy-destruction.32144.wav` | 32144 | 0.280 | 0.2920 | 0.0984 | 2.967 | 3521.9 |
| playDiverDestructionSound | `aihell-diver-destruction.32173.wav` | 32173 | 0.370 | 0.3121 | 0.0851 | 3.667 | 3361.6 |
| playDiverDestructionSound | `aihell-diver-destruction.32176.wav` | 32176 | 0.370 | 0.3333 | 0.0847 | 3.933 | 3139.7 |
| playDiverDestructionSound | `aihell-diver-destruction.32197.wav` | 32197 | 0.370 | 0.2988 | 0.0852 | 3.508 | 3420.7 |
| playBossDestructionSound | `aihell-boss-destruction.32203.wav` | 32203 | 0.600 | 0.1576 | 0.0900 | 1.751 | 3033.6 |
| playTankFireSound | `aihell-tank-fire.32141.wav` | 32141 | 0.370 | 0.3435 | 0.0900 | 3.817 | 2730.9 |
| playBossFireSound | `aihell-boss-fire.32200.wav` | 32200 | 0.220 | 0.3922 | 0.1040 | 3.770 | 2862.2 |
| playBossHitSound | `aihell-boss-hit.32208.wav` | 32208 | 0.160 | 0.4160 | 0.0953 | 4.366 | 4803.1 |
| playBossPhaseCue | `aihell-boss-phase-cue.32242.wav` | 32242 | 0.300 | 0.1000 | 0.0985 | 1.015 | 3974.6 |
| playBossPhaseCue | `aihell-boss-phase-cue.32227.wav` | 32227 | 0.300 | 0.1000 | 0.0982 | 1.018 | 5016.3 |
| playBossPhaseCue | `aihell-boss-phase-cue.32207.wav` | 32207 | 0.300 | 0.1000 | 0.0979 | 1.021 | 6366.3 |
| playBossPhaseCue | `aihell-boss-phase-cue.32204.wav` | 32204 | 0.300 | 0.1000 | 0.0977 | 1.024 | 4456.0 |
| playBossSpawnSound | `aihell-boss-spawn.32201.wav` | 32201 | 0.450 | 0.2188 | 0.0900 | 2.431 | 138.1 |
| playBossPhaseTransitionSound | `aihell-boss-phase-transition.32202.wav` | 32202 | 0.350 | 0.1574 | 0.0900 | 1.749 | 3962.4 |

### 4.1 AC3 scale table (A natural minor)

The A natural minor scale (equal temperament, A4 = 440 Hz) the enemy recipes now snap to:

| Note | Frequency (Hz) | Note | Frequency (Hz) | Note | Frequency (Hz) | Note | Frequency (Hz) |
|---|---|---|---|---|---|---|---|
| A0 | 27.50 | A2 | 110.00 | A4 | 440.00 | A5 | 880.00 |
| B0 | 30.87 | B2 | 123.47 | B4 | 493.88 | B5 | 987.77 |
| C1 | 32.70 | C3 | 130.81 | C5 | 523.25 | D6 | 1174.66 |
| D1 | 36.71 | D3 | 146.83 | D5 | 587.33 | E6 | 1318.51 |
| E1 | 41.20 | E3 | 164.81 | E5 | 659.26 | — | — |
| F1 | 43.65 | F3 | 174.61 | F5 | 698.46 | — | — |
| G1 | 49.00 | G3 | 196.00 | G5 | 783.99 | — | — |

Guard status: `node scripts/audio-balance-guard.mjs` reports **zero scale-conformance errors**
across all 20 enemy cues (the AC3 portion is green). Residual failures are the AC2 amplitude
tiers (not yet landed) — tracked in AC2-amplitude-retune-never-landed (AH-0MVD02WZI004QCTP).
The Scout-fire outlier was resolved by the AC4 swap below.

### 4.2 AC4 Scout-fire replacement (AH-0MVCRR2H2007VPDU — committed 2026-10-18)

The Scout fire shot moved from the near-clipping existing-recipe asset `weapon-laser-zap.1.wav`
(RMS 0.298, peak 0.977) to the in-repo baked recipe `aihell-scout-fire` (seed **32181**): a
square-wave laser sweep descending E5 (659.26 Hz) → A4 (440 Hz) over 0.108 s, pitched on A
natural minor (both automation endpoints are scale notes). Gain-staged to the **Heavy** one-shot
tier; `TANK_SCOUT_FIRE_VOLUME_SCALE` (0.5×) runtime behaviour unchanged.

| Cue (manifest entry) | Recipe / asset | Seed | Duration (s) | Peak | RMS | Crest factor | Spectral centroid (Hz) |
|---|---|---|---|---|---|---|---|
| playScoutFireSound | `aihell-scout-fire.32181.wav` | 32181 | 0.108 | 0.1900 | 0.0955 | 1.99 | 5369.9 |

The rendered asset sits inside the Heavy tier band [0.0757, 0.1070] at 0.0955 RMS with peak
0.190 ≤ 0.50 — the AC2 guard assertion for this cue now passes. `weapon-laser-zap` is no longer
referenced by the manifest and its `weapon-laser-zap.1.wav` asset was removed by the build's
stale-asset sweep. The high spectral centroid (5369.9 Hz, versus 550.4 Hz for the removed
`weapon-laser-zap` asset) reflects the square wave's strong harmonic series — the "high square
laser sweep" character called for in the brief, now at a balanced amplitude.

Audition note: the cue is a bright, square-edged descending sweep over 0.108 s; the pitch falls
a perfect fourth (E5 → A4) within A natural minor, so the character is preserved while the
pitch content now sits in the battle-scenes' tonal world.

### 4.3 Phaser fire-sequence runtime trim (AH-0MVFHE6VP006GEX0 — post-audit)

**Why:** the producer audit of this parent (2026-10-18) rejected the palette with "The Phaser is still
way too loud." The baked Phaser assets are already inside the AC2 Subtle tier (§4 table: advance
0.0564 RMS, fire 0.0550 RMS) and the amplitude guard pins them, but the Phaser was the only enemy
fire sequence still played at **full runtime volume**. The Tank and Scout advance+fire pairs run
through `TANK_SCOUT_FIRE_VOLUME_SCALE` (0.5×, AH-0MV74ROYR009X8U3), so their advance cues read an
effective ~0.028 RMS while the Phaser's sustained advance tell and shot played unscaled — ~6 dB
louder by ear despite the green numeric guard.

**Fix (runtime trim):** `PHASER_FIRE_VOLUME_SCALE = 0.5` is exported from `src/audio/effects.ts` and
applied to both `playPhaserAdvanceCue()` and `playPhaserFireSound()`, mirroring the established
Tank/Scout mechanism. This sets both Phaser cues to ~0.028 effective RMS — level with the Tank/Scout
advance cues. The baked assets, recipes and `public/audio/sfx/checksums.json` are **unchanged**, so
the AC2 amplitude-tier guard and the AC3 A-minor scale guard remain green; the no-gap
`PHASER_ADVANCE_CUE_DURATION` (0.6 s) scheduling is preserved.

**Constraint deviation (deliberate):** the parent constraint prefers balance changes to be baked into
assets. A runtime trim is used here because the baked Phaser assets are already correctly tiered and
pinned by the guard; the audible defect is the missing playback trim relative to the Tank/Scout
precedent. Expressing it as a named constant keeps it tunable and testable without a pipeline change.

| Cue | Baked RMS | Previous effective RMS | New effective RMS (×0.5) |
|---|---|---|---|
| `playPhaserAdvanceCue` | 0.0564 | 0.0564 | 0.0282 |
| `playPhaserFireSound` | 0.0550 | 0.0550 | 0.0275 |

### 4.4 SFX mix trim — explosions and enemy weapons (AH-0MVZVMZOQ00076QF)

**Why:** dense waves turned into a wall of enemy noise — enemy fire and
layered destruction booms masked the player's own weapons, impacts and pickup
feedback. The producer asked for "the audio for explosions and enemy weapons"
to come down by **around 40%**.

**Fix (runtime trim):** two exported named constants in `src/audio/effects.ts`
apply a uniform **linear ×0.6** scale to the two families:

- `ENEMY_WEAPON_FIRE_VOLUME_SCALE = 0.6` — Tank/Scout/Phaser advance+fire,
  Diver fire, Boss fire and the Swarm burst.
- `EXPLOSION_VOLUME_SCALE = 0.6` — enemy/Diver/Boss/player destruction, the
  victory-explosion boom, the bullet-destruction tick (and its
  enemy-force-field-break alias) and the Boss hit cue.

Both scales **compose multiplicatively** with the existing per-sequence scales
(`TANK_SCOUT_FIRE_VOLUME_SCALE` / `PHASER_FIRE_VOLUME_SCALE`, both ×0.5) and
with any caller-supplied `volume` — they never replace them — so the relative
balance between cues and every scripted caller trim is preserved. The baked
assets, ToneForge recipes and `public/audio/sfx/checksums.json` are
**unchanged**, so the amplitude-tier and A-minor guards stay green.

**Enemy weapons — effective playback gain (before → after):**

| Cue | Previous | New (×0.6) |
|---|---|---|
| `playTankAdvanceCue`, `playTankFireSound` | 0.50 | **0.30** |
| `playScoutAdvanceCue`, `playScoutFireSound` | 0.50 | **0.30** |
| `playPhaserAdvanceCue`, `playPhaserFireSound` | 0.50 | **0.30** |
| `playDiverFireSound` | 1.00 | **0.60** |
| `playBossFireSound` | 1.00 | **0.60** |
| `playSwarmBurstSound` | 1.00 | **0.60** |

**Explosions and explosion-adjacent cues — effective playback gain:**

| Cue | Previous | New (×0.6) |
|---|---|---|
| `playDestructionSound` | 1.0 × caller `volume` | **0.6 × caller `volume`** |
| `playDiverDestructionSound` | 1.00 | **0.60** |
| `playBossDestructionSound` | 1.0 × caller `volume` | **0.6 × caller `volume`** |
| `playPlayerDestructionSound(volumeScale)` | `volumeScale` | **0.6 × `volumeScale`** |
| `playVictoryExplosionSound` | caller `volume` (0.55 default) | **0.6 × caller `volume`** (0.33) |
| `playBulletDestructionSound` | 1.00 | **0.60** |
| `playEnemyForceFieldBreakSound` (alias) | 1.00 | **0.60** |
| `playBossHitSound` | 1.00 | **0.60** |

**Single-application rules.** `playSwarmBurstSound` belongs to both families by
producer definition; it is scaled **exactly once** (0.60, not 0.36).
`playEnemyForceFieldBreakSound` now dispatches through
`playBulletDestructionSound()` instead of calling `playCue` directly, so the
alias path is trimmed exactly once too.

**Composed caller trims (verified):** the mini-boss death sweep's per-role
volumes compose to 0.55 → **0.33**, 0.30 → **0.18**, 0.40 → **0.24**, 0.65 →
**0.39**; the player-death `volumeScale` argument carries through unchanged.
The victory explosion boom (0.55 → **0.33**) remains in the family because the
shared mini-boss death sweep's finale bursts still use it.

**Out of scope (unchanged):** enemy spawn, Diver dive-loop/dive-start, Boss
spawn/phase-cue/phase-transition, thruster hum, the whole player-weapon fire and
impact family, Force Field reflect, power-up/pickup cues, countdown tick,
mineral tinkle, Mystery UFO cues, victory/defeat stingers and the (now-removed)
non-explosive victory firework accents. The settings **volume-preview** feedback
(`playVolumeFeedback`) also keeps its pre-trim behaviour: it is UI, not a
gameplay explosion.

### 4.5 Enemy laser beam charge/fire cues (AH-0MXCCKJD8007AVNT)

The shipped `laser` enemy weapon reuses the existing Phaser charge/fire pair
rather than introducing a new baked cue or asset, so the enemy cue set, the
amplitude tiers, the A-minor scale guard and `public/audio/sfx/checksums.json`
stay unchanged:

| Phase | Cue | Assets / trim |
|---|---|---|
| Charge tell (2000 ms; baked advance cue 0.6 s) | `playPhaserAdvanceCue` | `aihell-phaser-advance` (subtle tier) × `PHASER_FIRE_VOLUME_SCALE` 0.5 × `ENEMY_WEAPON_FIRE_VOLUME_SCALE` 0.6 → effective **0.30** |
| Beam live | `playPhaserFireSound` (scheduled at the baked advance cue's end, 0.6 s) | `aihell-phaser-fire` (subtle tier) × 0.5 × 0.6 → effective **0.30** |

Both cues fire once per laser activation at the decision point; since
AH-0MYA3MBTV005QEY3 raised the laser charge tell to 900 ms (and review raised
it further to 2000 ms), the baked 0.6 s
fire-cue delay lands before the hazard goes live (the cue asset and its
delay are unchanged by the fairness tuning). Each laser activation is bounded
(2000 ms charge + 700 ms live with a 0.4 s contact dwell, 2062.5 ms cooldown,
at most 3 concurrent beams per arena), and the per-cue voice limiter plus the shared enemy-weapon trim
keep a field of Phasers from dominating the mix. The visual identity
(high-contrast violet lane-band charge tell and beam column,
`src/vfx/enemyLaserBeam.ts`) is documented in
`docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §8.7.

### 4.6 Enemy weapon-variety destruction & hit families (AH-0MXCCKKOS005GRWU)

The enemy weapon-variety pass added three destruction families (mapped by enemy
weapon/archetype through the shared `playDestructionAudio?()` seam) and one
shared non-lethal enemy-hit cue. All four are tagged enemy cues, so
`scripts/audio-balance-guard.mjs` checks their amplitude tier and A-minor scale
conformance:

| Cue (manifest entry) | Recipe / asset | Seed | Tier | Duration (s) | Peak | RMS | Crest factor | Spectral centroid (Hz) |
|---|---|---|---|---|---|---|---|---|
| playMineDestructionSound | `aihell-mine-destruction.32301.wav` | 32301 | Heavy 0.090 | 0.320 | 0.1689 | 0.0895 | 1.888 | 446.9 |
| playSeekerDestructionSound | `aihell-seeker-destruction.32302.wav` | 32302 | Heavy 0.090 | 0.240 | 0.4241 | 0.0896 | 4.731 | 3741.7 |
| playLaserDestructionSound | `aihell-laser-destruction.32303.wav` | 32303 | Heavy 0.090 | 0.260 | 0.4355 | 0.0901 | 4.834 | 7449.2 |
| playEnemyHitSound | `aihell-enemy-hit.32304.wav` | 32304 | Subtle 0.055 | 0.100 | 0.1334 | 0.0544 | 2.454 | 3902.6 |

All four sit inside their ±1.5 dB tier and under the 0.50 peak ceiling, and the
three destruction families are rendered through `playExplosionCue` (the beat
accent grid, per-tick cap and shared per-cue voice limiter) at the
`EXPLOSION_VOLUME_SCALE` ×0.6 family trim; the hit cue routes through the
shared `playCue` funnel at the same trim. The family mapping precedence is
documented in `docs/AUDIO_TONEFORGE_CUE_MAPPING.md` §"Enemy weapon-variety destruction & hit SFX (AH-0MXCCKKOS005GRWU)":
weapon identity (`minefield` / `seeker` / `laser`) wins, then the archetype
fallback (`diver` / `boss`), then the generic `playDestructionSound`.

## 5. Reproducibility

- The raw per-file JSON produced by `tf analyze` (31 enemy-cue files today; 27 at the §2 baseline) is byte-deterministic for a given
  committed asset set; re-running the §1 invocation against the same WAVs reproduces the table
  exactly.
- Checksum set: `public/audio/sfx/checksums.json` (see Deterministic WAV build pipeline,
  AH-0MUTYV8FU007X7JD).
