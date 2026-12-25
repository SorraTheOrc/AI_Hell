# Audio cue-to-recipe mapping (ToneForge migration)

Authoritative cue catalogue for the migration of the game's SFX from the
hand-rolled procedural Web Audio in `src/audio/effects.ts` to build-time baked
ToneForge WAV assets consumed by Phaser.

- **Parent epic:** Switch game audio from procedural Web Audio to ToneForge (AH-0MUTUOB7X007PR9J)
- **Produced by:** Cue-to-recipe mapping and unused-cue audit (AH-0MUTYV7SQ005HURT)
- **ToneForge reference:** required sibling checkout `../ToneForge`, version 0.1.1, MIT licence
- **Related:** GDD §7.3 (Audio Direction), `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §7

> **Build prerequisite.** ToneForge is a **required** build dependency: the
> sibling `../ToneForge` checkout is declared under `dependencies` in
> `package.json` as `file:../ToneForge` (`.npmrc` sets `install-links=true` so
> npm packs it as a regular dependency and the lockfile stays consistent
> between npm 9 and npm 10). `npm ci` / `npm install` therefore fail when the
> sibling is absent. The pinned revision is recorded in
> `audio/toneforge/pin.json`; the Pages deploy workflow clones it at that
> revision before running `npm ci`.

This document is the input to **Author game-specific ToneForge recipes
(AH-0MUTYV8480019Z51)**, the **Deterministic WAV build pipeline
(AH-0MUTYV8FU007X7JD)** and the **Rewrite effects.ts to Phaser playback
(AH-0MUTYV92Y000WJ8Z)**.

> **Proposed slugs use an `aihell-` prefix** because the ToneForge catalogue is
> shared and currently card-game oriented; the prefix guarantees no collision
> with existing recipes and makes the game-owned set obvious. Slugs become
> ToneForge ToneGraph recipe YAML or stack/sequence preset JSON as noted.

## Method

Every exported function in `src/audio/effects.ts` was enumerated from the
source (58 exports: 46 cue functions, plus helpers, control functions and test
accessors). For each cue:

1. The original synthesis character was taken from the source constants and
   JSDoc (waveform, contour, duration, nominal volume) and cross-checked against
   GDD §7.3.
2. Production consumers were found with a call-site search across `src/`
   excluding `*.test.ts` and `src/audio/effects.ts`, e.g.
   `grep -rlE "\bplayCannonFireSound\(" src --include='*.ts'`.
3. A single disposition was assigned from exactly one of
   **`existing-recipe`**, **`new-recipe`**, or **`retired`**.

Only one cue still maps to an existing ToneForge recipe (`card-token-earn`);
the former `weapon-laser-zap` scout-fire mapping was swapped to the in-repo
`aihell-scout-fire` recipe under AC4 (AH-0MVCRR2H2007VPDU); the remainder
need game-specific recipes or stacks because the shipped catalogue is
card-game oriented. Three cues are retired.

## Disposition summary

| Disposition | Count | Notes |
|-------------|-------|-------|
| `existing-recipe` | 2 | Power-up collect chime (`card-token-earn`), volume-feedback (reuses the `aihell-player-hull-breach` recipe) |
| `new-recipe` | 80 | Game-specific cues in `effects.ts` (incl. scout fire `aihell-scout-fire` since AC4, the Orbital Strike impact `aihell-orbital-strike` since AH-0MVS2SZBY004HJ2D, the Railgun launch/hit pair since AH-0MVMIGVCE004VSNA, the Shard Swarm launch/hit pair since AH-0MVV0WMTE0007NGS, the Rear Guard launch/hit pair since AH-0MVV0WN96007TU9J, the Broadside launch/hit pair since AH-0MVV0WNOX0078G9G, the Heavy Slug launch/hit pair since AH-0MVV0WO4M001KEDG, the four Mystery UFO feel cues since AH-0MVSAJMLL00835T8, the mineral pickup chime since AH-0MWNMRD6I002CCVT, and the hex-matchup effective/resisted impact pair since AH-0MWL88YYO0053DWH), plus the thruster hum |
| `new-recipe` (outside `effects.ts`) | 4 | `Boss.ts` inline cues using `blip()` — see the Boss.ts section |
| `retired` | 3 | `playMajorExplosionSound`, `playTankDestructionSound`, `playWeaponChangeSound` |
| control companion (in cue table) | 3 | `stopDiveSound`, `stopThrusterSound`, `stopMysteryUfoWarbleSound` — start/stop lifetime mapping |

> **Count reconciliation (AH-0MVV0WP0P004YNJU).** The cue-to-recipe table has
> **88 rows**, and the summary above partitions them exactly:
> 80 `new` + 3 `retired` + 2 `existing` + 3 control = **88**. The count
> is of distinct cue rows in that table (one row per cue), so it can be
> re-derived mechanically; the four `Boss.ts` inline cues are counted separately
> in the `new-recipe` (outside `effects.ts`) row because they live in their own
> table. The retired `playGrazeSound` alias was removed with the danger
> multiplier (AH-0MX5BJWVE008B7W1).

> `blip`, `explosionPitchFactor`, `setSfxVolume`, `setSfxMuted`,
> `getAudioContext` and the test accessors are **not cues** and are handled in
> the control/helper section below.

> `stopThrusterSound` / `stopDiveSound` are start/stop control companions to
> their continuous cues; they are listed in the cue table because the AC names
> them, and they need a playback-lifetime mapping rather than a separate recipe.

## Cue-to-recipe mapping table

Legend — **Disp.**: `existing` = existing ToneForge recipe, `new` = author a
game-specific recipe/stack, `retired` = removed in the migration.

| Cue (`src/audio/effects.ts`) | Original character | GDD §7.3 | Production consumer(s) | Disp. | Target recipe / preset |
|------------------------------|--------------------|----------|------------------------|-------|------------------------|
| `playSpawnSound` | Rising square blip 220→880 Hz, 0.18 s, vol 0.12 | Enemy spawn (subtle hum rise) | `PlayScene`, `GymFormationScene`, `GymPowerUpsCombat`, `GymLevel` | new | `aihell-enemy-spawn` |
| `playDestructionSound` | Descending saw 440→60 Hz (× ±15 % pitch jitter), 0.28 s, vol 0.30; runtime volume ×0.6 (`EXPLOSION_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) | Enemy destroyed (sharp pop/crack), scheduled on the next 16th-note beat accent; an explicit `delay` (mini-boss death sweep) is honoured verbatim instead | `PlayScene`, `CombatScene`, `GymFormationScene`, `enemyFactory`, `Asteroid`, `Scout`, `Phaser`, `Diver`, `playerDeathJuice`, `scenes/core/miniBossDeathSweep` | new | `aihell-enemy-destruction` (multi-seed) |
| `playPlayerDestructionSound` | Layered hull breach: saw thump 120→32 Hz 0.4 s + triangle body 260→42 Hz 0.6 s + HP noise tail 0.28 s, ≤ 0.2; runtime volume ×0.6 (`EXPLOSION_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) | Player hit / life lost, scheduled on the next 16th-note beat accent | `vfx/playerDeathJuice` | new | `aihell-player-hull-breach` (stack) |
| `playMajorExplosionSound` | Layered major blast: saw thump 150→26 + triangle body 340→38 + LP noise tail, 4-voice limiter | Wave timeout — retained but unused | **none** | **retired** | — (see Retired cues) |
| `playBulletDestructionSound` | Square tick 1400→900 Hz, 0.07 s, vol 0.12; runtime volume ×0.6 (`EXPLOSION_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF), shared with the enemy-force-field-break alias | Player bullet destroys enemy bullet | `vfx/bulletImpact` | new | `aihell-bullet-destruction` |
| `playForceFieldReflectSound` | Bright rising bounce — triangle 880→1320 Hz + short sine sparkle, ~0.11 s | Force Field reflects an enemy bullet (bounce-point feedback) | shared reflect branch in `CombatScene` (AH-0MVRDMMYO002SC5V) | new | `aihell-forcefield-reflect` |
| `playTankDestructionSound` | Saw 220→30 Hz, 0.45 s, vol 0.2 | Intentionally unwired | **none** (test-only) | **retired** | — (see Retired cues) |
| `playTankAdvanceCue` | Advancing saw 150→320 Hz + square sub 75→160 Hz, 0.6 s; runtime volume ×0.5 (`TANK_SCOUT_FIRE_VOLUME_SCALE`, AH-0MV74ROYR009X8U3) composed with the enemy-weapon family ×0.6 (`ENEMY_WEAPON_FIRE_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) → effective 0.30 | Advance cue (≥ 500 ms) | `entities/Tank` | new | `aihell-tank-advance` |
| `playTankFireSound` | Heavy saw+sine cannon thump ~90→25 Hz, scheduled at cue end; runtime volume ×0.5 (`TANK_SCOUT_FIRE_VOLUME_SCALE`, AH-0MV74ROYR009X8U3) composed with the enemy-weapon family ×0.6 (`ENEMY_WEAPON_FIRE_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) → effective 0.30 | Enemy fire / no-gap | `entities/Tank` | new | `aihell-tank-fire` |
| `playPowerUpSpawnSound` | Bright ascending blip (higher than enemy spawn) | Power-up spawn (advance) | `GymWeapons`, `GymWeaponLeveling` | new | `aihell-pickup-spawn` |
| `playPowerUpDespawnSound` | Quick descending blip, lower vol, shorter | Power-up despawn | `GymWeapons`, `GymWeaponLeveling` | new | `aihell-pickup-despawn` |
| `playPowerUpCollectSound` | Cheerful two-tone ascending chime | Power-up pickup | `dropLayer` | **existing** | `card-token-earn` |
| `playPowerUpCollectPopSound` | Saw 600→100 Hz + filtered noise transient, ≤ 0.08 s | Power-up pickup (tactile pop) | `dropLayer` | new | `aihell-pickup-pop` |
| `playPowerUpBlockedSound` | Low two-step descending square buzz 200→150→120 Hz, 0.18 s, vol 0.06 | Pickup refused — six-slot pool full (parent AH-0MVLIJT3M005HPHF, producer Q5b) | `scenes/core/CombatCoreScene` | new | `aihell-pickup-blocked` |
| `playWeaponChangeSound` | Distinctive whoosh ("armed with new weapon") | Weapon change | **none** (no call sites) | **retired** | — (see Retired cues) |
| `playSwarmBurstSound` | Saw buzz 120→80 Hz + sine whoosh 200→600 Hz, ~0.2 s; runtime volume ×0.6 (`ENEMY_WEAPON_FIRE_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF), scaled exactly once | Swarm volley buzz | `entities/Swarm` | new | `aihell-swarm-burst` |
| `playPhaserAdvanceCue` | Rising sine 660→880 Hz, 0.6 s; runtime volume ×0.5 (`PHASER_FIRE_VOLUME_SCALE`, AH-0MVFHE6VP006GEX0) composed with the enemy-weapon family ×0.6 (`ENEMY_WEAPON_FIRE_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) → effective 0.30 | Advance cue (≥ 500 ms) | `entities/Phaser` | new | `aihell-phaser-advance` |
| `playPhaserFireSound` | Triangle 1000→500 Hz, ~0.08 s, scheduled at cue end; runtime volume ×0.5 (`PHASER_FIRE_VOLUME_SCALE`, AH-0MVFHE6VP006GEX0) composed with the enemy-weapon family ×0.6 (`ENEMY_WEAPON_FIRE_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) → effective 0.30 | Enemy fire / no-gap | `entities/Phaser` | new | `aihell-phaser-fire` |
| `playScoutAdvanceCue` | Rising sine, pitched above Phaser, 0.6 s; runtime volume ×0.5 (`TANK_SCOUT_FIRE_VOLUME_SCALE`, AH-0MV74ROYR009X8U3) composed with the enemy-weapon family ×0.6 (`ENEMY_WEAPON_FIRE_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) → effective 0.30 | Advance cue (≥ 500 ms) | `entities/Scout`, `entities/OrbitalStrike` | new | `aihell-scout-advance` |
| `playScoutFireSound` | High square laser sweep, scheduled at cue end; runtime volume ×0.5 (`TANK_SCOUT_FIRE_VOLUME_SCALE`, AH-0MV74ROYR009X8U3) composed with the enemy-weapon family ×0.6 (`ENEMY_WEAPON_FIRE_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) → effective 0.30 | Enemy fire / no-gap | `entities/Scout` | new | `aihell-scout-fire` (since AC4, AH-0MVCRR2H2007VPDU) |
| `playDiverDiveStartSound` | Rising saw 150→600 Hz + filtered noise, ~0.25 s | Dive danger cue | `entities/Diver` | new | `aihell-diver-dive-start` |
| `playDiveSound` | Bandpass noise sweep 300→900 Hz, refcounted shared ~2 s voice | Diver dive | `entities/Diver` | new | `aihell-diver-dive-loop` |
| `stopDiveSound` | Stops/releases the shared dive voice | Diver dive | `entities/Diver` | control | (companion to `aihell-diver-dive-loop`) |
| `playDiverFireSound` | Saw 280→120 Hz, 0.08 s; runtime volume ×0.6 (`ENEMY_WEAPON_FIRE_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) | Enemy fire (spread burst) | `entities/Diver` | new | `aihell-diver-fire` |
| `playDiverDestructionSound` | Saw 280→40 Hz + sine undertone, 0.35 s (× pitch jitter); runtime volume ×0.6 (`EXPLOSION_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) | Enemy destroyed (heavy), scheduled on the next 16th-note beat accent | archetype family `diver` in `audio/enemyDestructionAudio` (via the shared `playDestructionAudio?()` seam) | new | `aihell-diver-destruction` (multi-seed) |
| `playMineDestructionSound` | Pressure-trigger pop — sub sine thump A2→A1 + low-passed (700 Hz) noise blast + short triangle pressure crack A4→A3, ~0.32 s; runtime volume ×0.6 (`EXPLOSION_VOLUME_SCALE`, AH-0MXCCKKOS005GRWU) | Weapon family `minefield`: enemy destroyed while carrying the mine weapon, scheduled on the next 16th-note beat accent | centralised `audio/enemyDestructionAudio` mapping; played through the shared `playDestructionAudio?()` seam consumed by `PlayScene` and every gym | new | `aihell-mine-destruction` |
| `playSeekerDestructionSound` | Collapsing square warble D6→A3 + band-passed noise fizz + short triangle tail A4→A3, ~0.24 s; runtime volume ×0.6 (`EXPLOSION_VOLUME_SCALE`, AH-0MXCCKKOS005GRWU) | Weapon family `seeker`: enemy destroyed while carrying the seeking-missile weapon, scheduled on the next 16th-note beat accent | centralised `audio/enemyDestructionAudio` mapping; played through the shared `playDestructionAudio?()` seam consumed by `PlayScene` and every gym | new | `aihell-seeker-destruction` |
| `playLaserDestructionSound` | High saw electric zap collapsing A6→A3 + high-passed (3.2 kHz) noise crackle + low sine undertone E3→A1, ~0.26 s; runtime volume ×0.6 (`EXPLOSION_VOLUME_SCALE`, AH-0MXCCKKOS005GRWU) | Weapon family `laser`: enemy destroyed while carrying the telegraphed-beam weapon, scheduled on the next 16th-note beat accent | centralised `audio/enemyDestructionAudio` mapping; played through the shared `playDestructionAudio?()` seam consumed by `PlayScene` and every gym | new | `aihell-laser-destruction` |
| `playEnemyHitSound` | Short dull hull tick — triangle thud E4→E3 + high-passed (2.6 kHz) noise contact tick, ~0.1 s; runtime volume ×0.6 (`EXPLOSION_VOLUME_SCALE`, AH-0MXCCKKOS005GRWU) | Shared **non-lethal** enemy-hit feedback (a player shot lands on a surviving hull); the Boss keeps its own `playBossHitSound` | `CombatScene.resolveNonLethalEnemyHit` from both shared damage seams (`damageEnemyWithBullet` and `damageEnemyViaAoe`), so the game and every gym sound identically | new | `aihell-enemy-hit` |
| `playBossFireSound` | Saw 200→50 Hz + low sine undertone, ~0.2 s; runtime volume ×0.6 (`ENEMY_WEAPON_FIRE_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) | Boss fire | `entities/Boss` | new | `aihell-boss-fire` |
| `playBossHitSound` | Punchy saw impact 320→60 Hz + square click + HP noise crack, ~0.16 s; runtime volume ×0.6 (`EXPLOSION_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) | Boss per-hit feedback | shared boss feedback path (wired by AH-0MUZMTTPE0074X59) | new | `aihell-boss-hit` |
| `playCannonFireSound` | Square 800→400 Hz, ~0.08 s, vol 0.15 | Player cannon fire | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` | new | `aihell-cannon-fire` |
| `playCannonImpactSound` | Punchy saw impact 520→90 Hz + square click + HP noise smack, ~0.13 s | Player cannon hit (when a shot connects) | shared impact seam in `CombatScene` (AH-0MV8228YW0050IXS) | new | `aihell-cannon-impact` |
| `playSpreadImpactSound` | Warm amber triangle wedge 900→150 Hz + soft noise tick, ~0.14 s | Player spread hit (when a shot connects) | shared impact seam in `CombatScene` (AH-0MV8229B9009DQGA) | new | `aihell-spread-impact` |
| `playSpreadFireSound` | Triangle 600→1200→800 Hz, ~0.12 s, vol 0.15 | Player spread fire | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` | new | `aihell-spread-fire` |
| `playDualFireSound` | Saw 900→300 Hz + offset sine tick, ~0.06 s | Player dual fire | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` | new | `aihell-dual-fire` |
| `playDualImpactSound` | Bright twin square snap 1400→600 Hz + sine echo + HP noise tick, ~0.11 s | Player dual hit (when either twin bar connects) | shared impact seam in `CombatScene` (AH-0MV8229NM009CZOA) | new | `aihell-dual-impact` |
| `playRapidImpactSound` | Tight staccato square tick 2400→1100 Hz + thin triangle shimmer + HP noise tap, ~0.06 s | Player rapid hit (when a shot connects) | shared impact seam in `CombatScene` (AH-0MV822A03006UT2P) | new | `aihell-rapid-impact` |
| `playRapidFireSound` | Triangle 500→900 Hz, ~0.05 s, vol 0.12 | Player rapid fire | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` | new | `aihell-rapid-fire` |
| `playNovaFireSound` | Saw 160→40 Hz + rising triangle ring 300→1800 Hz | Player Nova fire | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` | new | `aihell-nova-fire` |
| `playNovaImpactSound` | Bright expanding ring ping — triangle 1600→300 Hz + light HP noise shimmer, ~0.16 s | Player Nova ring connect | shared AOE VFX seam in `CombatScene` (AH-0MV822BPT002GF17) | new | `aihell-nova-impact` |
| `playMortarFireSound` | Muffled triangle 220→90 Hz + high barrel tick | Player Mortar fire | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` | new | `aihell-mortar-fire` |
| `playMortarImpactSound` | Sharp dry shell-impact crack — triangle 900→150 Hz + HP noise smack, ~0.12 s | Player Mortar shell lands / blast connects | shared AOE detonation seam in `CombatScene` (AH-0MV822C250051OVN) | new | `aihell-mortar-impact` |
| `playMortarDetonationSound` | Heavy saw 180→40 Hz + LP noise wash | Mortar detonation | `CombatScene` | new | `aihell-mortar-detonation` |
| `playOrbitalStrikeSound` | Orbital Strike power-up impact — falling triangle 1800→150 Hz + bandpass noise descent 3000→260 Hz (0→0.34 s) into a low saw thump 130→34 Hz + short HP crack (0.34→0.62 s), 0.62 s two-act fall-then-impact | Orbital Strike power-up (signature event) | Orbital Strike power-up strike path (wired by AH-0MVS2T0VQ00973W5) | new | `aihell-orbital-strike` |
| `playMiningLaserFireSound` | Short amber "cutting" tick — saw chirp 1320→660 Hz + high-passed noise bite, ~0.07 s; runtime volume ×0.6 (`MINING_LASER_FIRE_VOLUME_SCALE`, AH-0MW9QMQ7B005WFH9) so a sustained rapid cadence never masks the enemy-fire telegraphs | Mining Laser shot (auto-fires at the nearest asteroid) | `vfx/miningLaserBeam` (the module owns its cue), reached from the shared fire hook `CombatScene.onMiningLaserFire` | new | `aihell-mining-laser-fire` |
| `playArcFireSound` | Square 1400→500→1120 Hz + HP noise crackle | Player Arc fire | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` | new | `aihell-arc-fire` |
| `playArcImpactSound` | Sharp electric crack — saw 2400→900→220 Hz + fast HP noise zipper, ~0.14 s | Player Arc bolt connects / chains | shared AOE chain seam in `CombatScene` (AH-0MV822CE7004MQ14) | new | `aihell-arc-impact` |
| `playQuakeFireSound` | Low bass-drum ground thump with a slap-bass attack — sine 95→42 Hz + 180 Hz LP noise shudder, fronted by a sawtooth pluck 160→110 Hz + 2 kHz bandpass slap click, ~0.34 s | Player Quake fire (expanding ground-wave ring) | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` (via `playWeaponFireSound`, incl. the hold-full metronome) | new | `aihell-quake-fire` |
| `playQuakeImpactSound` | Low ground-wave thud with debris rumble and a slap-bass attack — sine 110→48 Hz + 260 Hz LP noise rumble, fronted by a sawtooth pluck 170→115 Hz + 2.4 kHz bandpass slap click, ~0.18 s | Player Quake ring connect | shared onFire AOE VFX seam in `CombatScene` (F3, AH-0MXF0K0ND0049VAG) | new | `aihell-quake-impact` |
| `playDepthChargeFireSound` | Low bass-drum double thump — sine 82→38 Hz + 160 Hz LP deep-water shudder, ~0.32 s | Player Depth Charge fire (onRandom pair of detonations) | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` (via `playWeaponFireSound`, incl. the hold-full metronome) | new | `aihell-depth-charge-fire` |
| `playDepthChargeImpactSound` | Low pressure thud with deep-water rumble — sine 96→44 Hz + 220 Hz LP noise rumble, ~0.17 s | Player Depth Charge detonation connect (each of the pair) | shared onRandom AOE detonation seam in `CombatScene` (F4, AH-0MXF0K194003R5CD) | new | `aihell-depth-charge-impact` |
| `playRailgunFireSound` | Heavy electromagnetic discharge — deep saw slam 220→90→55 Hz + fast square snap 1800→900 Hz + HP noise crack, ~0.2 s | Player Railgun fire (once per four beats) | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` (via `playWeaponFireSound`, incl. the hold-full metronome) | new | `aihell-railgun-fire` |
| `playRailgunImpactSound` | Short metallic crack with a brief ring — saw 1400→500→240 Hz + 1760 Hz sine ring + HP noise tick, ~0.14 s | Player Railgun tracer connects (each pierced enemy) | shared impact seam in `CombatScene` (AH-0MVMIGVCE004VSNA) | new | `aihell-railgun-impact` |
| `playShardSwarmFireSound` | Tight multi-shard *chk* burst — three HP noise ticks at 0 / 0.03 / 0.06 s + glassy triangle 2600→1700 Hz + brittle square 3400→2200 Hz edge, ~0.15 s | Player Shard Swarm fire (five-shard fan) | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` (via `playWeaponFireSound`, incl. the hold-full metronome) | new | `aihell-shard-swarm-fire` |
| `playShardSwarmImpactSound` | Bright glassy lime tink — triangle 2800→1900 Hz + 4200 Hz sine overtone + HP noise contact tick, ~0.10 s | Player Shard Swarm shard connects (any shard in the fan) | shared impact seam in `CombatScene` (AH-0MVV0WMTE0007NGS) | new | `aihell-shard-swarm-impact` |
| `playRearGuardFireSound` | Muted rearward *thup* — low-passed saw body 260→70 Hz (600 Hz LP, below the Cannon's 800 Hz fundamental) + 500 Hz LP noise air + quiet 90 Hz sine, no square click, ~0.14 s | Player Rear Guard fire (single rearward pellet) | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` (via `playWeaponFireSound`, incl. the hold-full metronome) | new | `aihell-rear-guard-fire` |
| `playRearGuardImpactSound` | Soft rose pop — rounded triangle 380→190 Hz + quiet 760 Hz sine overtone + 700 Hz LP noise contact tick, no square click, ~0.12 s | Player Rear Guard pellet connects | shared impact seam in `CombatScene` (AH-0MVV0WN96007TU9J) | new | `aihell-rear-guard-impact` |
| `playBroadsideFireSound` | Wide two-sided swish — two band-passed noise sweeps 40 ms apart (900→3200 Hz rising, then 3200→900 Hz falling) + short glassy teal-toned triangle tail 1800→1200 Hz, ~0.16 s | Player Broadside fire (perpendicular teal dart pair) | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` (via `playWeaponFireSound`, incl. the hold-full metronome) | new | `aihell-broadside-fire` |
| `playBroadsideImpactSound` | Short teal dart tick — triangle 2400→1600 Hz + quiet 3600 Hz sine overtone + 3000 Hz HP noise contact tick, no square click, ~0.10 s | Player Broadside dart connects | shared impact seam in `CombatScene` (AH-0MVV0WNOX0078G9G) | new | `aihell-broadside-impact` |
| `playHeavySlugFireSound` | Heaviest single shot — low saw boom 110→55 Hz + metallic square clank 1800→900 Hz transient + LP noise air, ~0.26 s (deepest fundamental of the player fire cues, below the Cannon's 800 Hz and the Mortar's 220 Hz; shorter sustain than the `aihell-mortar-detonation` 0.32 s boom, never aliasing it) | Player Heavy Slug fire (one huge slow deep-red shell) | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` (via `playWeaponFireSound`, incl. the hold-full metronome) | new | `aihell-heavy-slug-fire` |
| `playHeavySlugImpactSound` | Dull red thud with debris — low triangle 220→60 Hz + quiet 110 Hz sine + 700 Hz LP noise debris burst, no square edge, ~0.15 s (duller and lower than the Mortar's dry shell crack) | Player Heavy Slug shell connects | shared impact seam in `CombatScene` (AH-0MVV0WO4M001KEDG) | new | `aihell-heavy-slug-impact` |
| `playMatchupEffectiveImpactSound` | Bright, sharp critical shatter — hot triangle 3200→2400 Hz + glassy 4800 Hz sine overtone + high-passed (5200 Hz) noise shard crack, ~0.12 s; played at the raised matchup state rate (×1.5) | Counter weapon connects on a hex boss/mini-boss (hex matchup `effective`) | shared impact seam in `CombatScene`, and the boss flinch path in `entities/Boss` (AH-0MWL88YYO0053DWH) | new | `aihell-matchup-effective-impact` |
| `playMatchupResistedImpactSound` | Dull, low armour clang — low-passed (900 Hz) square 300→110 Hz + quiet 120 Hz sine body + low-passed (700 Hz) noise scuff, ~0.16 s; played at the lowered matchup state rate (×0.75) | Boss-strength weapon connects on a hex boss/mini-boss (hex matchup `resisted`) | shared impact seam in `CombatScene`, and the boss non-flinch path in `entities/Boss` (AH-0MWL88YYO0053DWH) | new | `aihell-matchup-resisted-impact` |
| `playWaveLaserFireSound` | Sci-fi laser "pew": sawtooth sweep 2400→320 Hz with a square harmonic 1200→240 Hz and a band-passed noise sizzle, ~0.16 s; runtime volume ×1.5 (`WAVE_LASER_VOLUME_SCALE`, AH-0MW10K39E006CG0A) composed with the caller volume on the dispatcher path (hold-full metronome 0.3 → 0.45) | Player wave-laser fire (the single short chaotic red beam) | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` (via `playWeaponFireSound`) | new | `aihell-wave-laser-fire` |
| `playWaveLaserImpactSound` | Sharp neon snap — saw 800→200 Hz + square click + BP noise crack, ~0.12 s; runtime volume ×1.5 (`WAVE_LASER_VOLUME_SCALE`, AH-0MW10K39E006CG0A) | Player wave-laser hit (when the beam connects) | shared impact seam in `CombatScene` (AH-0MV822ACO007CEZF) | new | `aihell-wave-laser-impact` |
| `playRicochetFireSound` | Bright springy ping — triangle 1400→500 Hz + square tick, ~0.1 s | Player ricochet fire | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` (via `playWeaponFireSound`) | new | `aihell-ricochet-fire` |
| `playRicochetImpactSound` | Soft high bounce tick — triangle 1800→900 Hz + HP noise smack, ~0.09 s | Player ricochet wall bounce or connect | shared impact seam in `CombatScene` (AH-0MV822AP1006W2F9) | new | `aihell-ricochet-impact` |
| `playClusterFireSound` | Low missile launch — square 300→90 Hz + swept lowpass noise whoosh + bright ignition click, ~0.16 s | Player cluster-missile fire | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` (via `playWeaponFireSound`) | new | `aihell-cluster-fire` |
| `playClusterImpactSound` | Heavy detonation thump — saw 260→60 Hz + lowpass noise smack, ~0.18 s | Player cluster-missile shell/warhead connect | shared impact seam in `CombatScene` (AH-0MV822B1B0048UZT) | new | `aihell-cluster-impact` |
| `playOptionsFireSound` | Bright soft two-tone twinkle — triangle 900→1600 Hz + light sine overtone, ~0.07 s | Player options pod-volley fire | `PlayScene`, `GymWeapons`, `GymWeaponLeveling` (via `playWeaponFireSound`) | new | `aihell-options-fire` |
| `playOptionsImpactSound` | Soft bright aqua pop — triangle 1300→550 Hz + light HP noise tick, ~0.11 s | Player options pod-shot connect | shared impact seam in `CombatScene` (AH-0MV822BDN008IYL6) | new | `aihell-options-impact` |
| `playSpreadPickupSound` | Triangle 500→1500→800 Hz, ~0.15 s | Spread pickup | `dropLayer` | new | `aihell-pickup-spread` |
| `playDualPickupSound` | Saw 1000→500 then 1200→700 Hz, 0.06 s apart | Dual pickup | `dropLayer` | new | `aihell-pickup-dual` |
| `playRapidPickupSound` | Triangle 400→1600 Hz, 0.1 s | Rapid pickup | `dropLayer` | new | `aihell-pickup-rapid` |
| `playResetPickupSound` | Sine 900→300 Hz, ~0.2 s | Reset pickup | `dropLayer` | new | `aihell-pickup-reset` |
| `playWaveLaserPickupSound` | Triangle 800→2000 Hz, 0.09 s | Wave Laser pickup | `dropLayer` | new | `aihell-pickup-wave-laser` |
| `playSpeedBoostCollectSound` | Square 600→1800 Hz, 0.1 s | Speed Boost | `dropLayer` | new | `aihell-pickup-speed` |
| `playExtraLifeCollectSound` | Sine 440→880 then 660→990 Hz | Extra Life | `dropLayer` | new | `aihell-pickup-extralife` |
| `playMagnetCollectSound` | Square 180→90→180 Hz + sine undertone | Magnet | `dropLayer` | new | `aihell-pickup-magnet` |
| `playPhaseShiftSound` | Triangle chirp 320→1560 Hz + bandpass noise swing 600→3200 Hz | Phase Shift | `CombatScene` | new | `aihell-phase-shift` |
| `playTeleportGrowSound` | Triangle chirp 180→1400 Hz + rising bandpass-noise swell 400→3600 Hz, 1.8 s | Teleport grow phase (sequenced warp; matched to the slowed grow beat) | `CombatCoreScene._startTeleportSequence` | new | `aihell-teleport-grow` |
| `playTeleportCollapseSound` | Triangle chirp 1400→180 Hz + falling bandpass-noise swell 3600→400 Hz, 1.0 s | Teleport collapse phase (sequenced warp; matched to the slowed collapse beat) | `CombatCoreScene._tickTeleportSequence` | new | `aihell-teleport-collapse` |
| `playVictoryFanfareSound` | Two-phrase fanfare: arpeggio C5-E5-G5-C6 + cadence + sustained chord + bass + sparkle + shimmer, ~3.3 s, ≤ 0.2 | Victory | `PlayScene` | new | `aihell-victory-fanfare` (sequence + stack) |
| `playVictoryExplosionSound` | Layered saw 110→32 Hz boom + sine sub-rumble + LP noise crackle, ~0.65 s; runtime volume ×0.6 (`EXPLOSION_VOLUME_SCALE`, AH-0MVZVMZOQ00076QF) composed with the caller volume | Mini-boss death-sweep finale burst (`MINI_BOSS_SWEEP_SFX_FINALE_CUE`); retained after the victory firework removal (AH-0MX5EBPGL0027CMH) | `miniBossDeathSweep` | new | `aihell-victory-explosion` |
| `playDefeatStingSound` | Five-note descent G4-F4-D4-B3-G3 + sinking 98→73.42 Hz drone + LP rumble tail, ~2.9 s, ≤ 0.2 | Defeat | `GameOverScene` | new | `aihell-defeat-sting` (sequence + stack) |
| `playVolumeFeedback` | Player hull-breach cue at selected gain, pitch unchanged | Settings volume feedback | `SettingsScene` | **existing** | `aihell-player-hull-breach` (gain-scaled) |
| `updateThrusterSound` | Continuous: triangle 60 Hz + sine 35 Hz + BP noise 700–1100 Hz, thrust-scaled (≤ 0.05) with an amplitude tremolo + counter-phase filter sweep on the shared beat clock's cannon cadence (2 subdivisions/beat) while thrusting; optional side profile (50% gain, both pitched oscillators one semitone up) selected when a side engine fires | Thruster hum (held thrust) | `Player`, `movementModel`, `utils/thrusterProfile` | new | `aihell-thruster-hum` (runtime shim delivery) |
| `stopThrusterSound` | Stops/releases the thruster hum nodes | Thruster hum | `Player` | control | (companion to `aihell-thruster-hum`) |
| `playMysteryUfoWarbleSound` | Loopable square siren sweeping A5→F5→D5→B4 and back, ~2.4 s; looped for the whole sortie | Mystery UFO warble (seek + collect) | shared-core UFO feel seam (consumed by the UFO feel slices of AH-0MVI4J8R4002WTT6) | new | `aihell-mystery-ufo-warble` |
| `stopMysteryUfoWarbleSound` | Stops/releases the shared warble voice | Mystery UFO warble | shared-core UFO feel seam (AH-0MVI4J8R4002WTT6) | control | (companion to `aihell-mystery-ufo-warble`) |
| `playMysteryUfoRewardSound` | Rising A-minor arpeggio A4→E5→A5 + sine sparkle, ~0.9 s | Mystery UFO payout fanfare | shared-core UFO feel seam (AH-0MVI4J8R4002WTT6) | new | `aihell-mystery-ufo-reward` |
| `playMysteryUfoDestroySound` | Deep saw fall A3→A1 + low-passed noise blast + sine sub thump, ~0.55 s | Mystery UFO destruction explosion | shared-core UFO feel seam (AH-0MVI4J8R4002WTT6) | new | `aihell-mystery-ufo-destroy` |
| `playMineralTinkleSound` | Bright E7→A6 triangle chime + sine shimmer + noise tick, ~0.2 s | Dropped-mineral tinkle | shared-core UFO feel seam (AH-0MVI4J8R4002WTT6) | new | `aihell-mineral-tinkle` |
| `playMineralCollectChimeSound` | Player pickup chime — steady A5 triangle + quiet A6 sine shimmer, gentle decay, ~0.2 s, ≤ 0.2 peak; playback is **fill-based**, mapping the **post-credit** hold state through `mineralChimeStepForFill(store, capacity)` onto the quantised A-minor ladder `MINERAL_CHIME_SEMITONES = [0, 2, 3, 5, 7, 8, 10]` (first mineral = base note, full hold = top note, capped at one octave), gated by the `hullFillMineralChime` flag (default ON) whose OFF value restores the legacy streak ladder and its `MINERAL_CHIME_RESET_GAP_MS` (1.5 s **game-time**) reset | Player mineral pickup — one chime per collected mineral, silent on enemy absorption | one shared `CombatCoreScene.noteMineralCollected()` dispatch, consumed by `PlayScene`, every formation gym, `GymLevel`, `GymPowerUpsUtility` and the leveling gyms (AH-0MWNMRDY60005Z4K) | new | `aihell-mineral-chime` |

### Runtime mix trims (AH-0MVZVMZOQ00076QF)

A producer-requested **−40% mix trim** (linear ×0.6) is applied at playback to
two cue families through named constants in `src/audio/effects.ts`. It is a
**runtime** change only: no baked asset, recipe, manifest entry or
`public/audio/sfx/checksums.json` checksum changed, so the amplitude-tier and
A-minor balance guards stay green. The scales **compose multiplicatively** with
the existing per-sequence scales and any caller-supplied `volume`.

| Family constant | Cues trimmed (effective gain after the trim) |
|---|---|
| `ENEMY_WEAPON_FIRE_VOLUME_SCALE` (0.6) | `playTankAdvanceCue` / `playTankFireSound` / `playScoutAdvanceCue` / `playScoutFireSound` / `playPhaserAdvanceCue` / `playPhaserFireSound` → **0.30** (0.5 × 0.6); `playDiverFireSound` / `playBossFireSound` / `playSwarmBurstSound` → **0.60** |
| `EXPLOSION_VOLUME_SCALE` (0.6) | `playDestructionSound` / `playBossDestructionSound` / `playPlayerDestructionSound` / `playVictoryExplosionSound` → **0.6 × caller volume**; `playDiverDestructionSound` / `playBulletDestructionSound` / `playBossHitSound` → **0.60**; `playEnemyForceFieldBreakSound` (alias of the bullet-destruction tick) → **0.60** |

**Single application:** `playSwarmBurstSound` is in both families and is scaled
exactly once (0.60, not 0.36); `playEnemyForceFieldBreakSound` now dispatches
through `playBulletDestructionSound()` so the alias path is trimmed exactly
once too. **Composed caller trims:** the mini-boss death sweep's 0.55 / 0.30 /
0.40 / 0.65 become 0.33 / 0.18 / 0.24 / 0.39. **Out of scope:** spawn, dive-loop/dive-start, Boss
spawn/phase-cue/phase-transition, thruster hum, the player-weapon fire/impact
family, Force Field reflect, pickups, countdown tick, mineral tinkle, Mystery
UFO cues, victory/defeat stingers and the (now-removed) non-explosive victory
firework accents. See [Enemy audio balance §4.4](AUDIO_ENEMY_BALANCE.md#44-sfx-mix-trim--explosions-and-enemy-weapons-ah-0mvzvmzoq00076qf)
for the full before→after table.

### Per-cue amplification — the wave laser (AH-0MW10K39E006CG0A)

The producer asked for the wave laser **1.5× louder** than before, because the
long red screen-spanning beam is visually the heaviest player weapon but was
one of the quieter cues in the mix. The change is a **runtime** level change
through one named constant in `src/audio/effects.ts` — no baked asset, recipe,
manifest entry or `public/audio/sfx/checksums.json` checksum changed, so the
amplitude-tier and A-minor balance guards stay green.

| Constant | Value | Cues |
|---|---|---|
| `WAVE_LASER_VOLUME_SCALE` | `1.5` (amplify) | `playWaveLaserFireSound` (live fire through the shared `playWeaponFireSound` dispatcher, and the hold-full metronome ghost), `playWaveLaserImpactSound` (through `playWeaponImpactCue`) |

**Composition, never replacement.** The scale multiplies any caller-supplied
`volume`, so the hold-full metronome's `HOLD_FULL_FIRE_VOLUME_SCALE` (0.3)
plays the wave laser at **0.45** — still proportionally quieter than live fire
(1.5). Both fire entry points are scaled: the live path is the shared
dispatcher (`case 'wave_laser'`), and the direct export used by tests matches
it, so the two cannot drift.

**Above unity is deliberate, and bounded.** This is the first cue that
*amplifies*: the per-play cue gain (`SfxPlayOptions.volume`,
`src/audio/sfxPlayback.ts`) is clamped to `[0, MAX_CUE_GAIN]` (`MAX_CUE_GAIN` =
2) rather than the old `[0, 1]`, so an approved boost reaches the mix instead
of being silently flattened to unity; the ceiling keeps a corrupt or runaway
value from blasting the mix. No clipping risk: the baked assets peak at 0.20
(fire) and 0.32 (impact), so 1.5× peaks at ~0.30 / ~0.48, far below full scale.
If the producer ever hears distortion, lower `WAVE_LASER_VOLUME_SCALE` (1.3 /
1.25) rather than editing the recipes.

### Beat-synced explosion accents (AH-0MV01HNLU008S5E3)

The non-weapon destruction booms — `playDestructionSound`,
`playDiverDestructionSound` and `playPlayerDestructionSound` — are scheduled
onto the **next 16th note** of the current tempo (`beatPeriodMs(bpm) / 4`,
187.5 ms at the default 80 BPM) instead of firing on the exact kill frame, so
kills land as a rhythmic accent against the silent player-fire grid. Several
cues inside one 16th-note window stack onto the same tick, capped at
`EXPLOSION_PER_TICK_CAP` (4) per tick so a mass kill cannot clip the mix. The
delay is the **game-time** distance to the tick (`nextTick(now) − now`), never
a wall-clock read, so a paused scene never queues audio into the future. Only
the cue is deferred — all explosion VFX stays on the death frame. Weapon cues
(Mortar detonation; Nova/Mortar/Arc fire) and `playBulletDestructionSound`
stay immediate. The quantisation is implemented once in the shared audio seam
(`setExplosionBeatClock`) and registered by the shared combat core, so the
game and every gym behave identically.

### Advance cues (≥ 500 ms) — explicitly carried forward

The parent epic AC8 requires advance cues to remain ≥ 500 ms with gap-free
cue→fire scheduling. These are the only advance cues in the palette and their
baked durations must preserve the existing 0.6 s lead:

| Advance cue | Duration constant | Fire cue scheduled at cue end |
|-------------|-------------------|-------------------------------|
| `playScoutAdvanceCue` | `SCOUT_ADVANCE_CUE_DURATION` 0.6 s | `playScoutFireSound` |
| `playPhaserAdvanceCue` | `PHASER_ADVANCE_CUE_DURATION` 0.6 s | `playPhaserFireSound` |
| `playTankAdvanceCue` | `TANK_ADVANCE_CUE_DURATION` 0.6 s | `playTankFireSound` |

### Amplitude tiers (AC2 — AH-0MVD02WZI004QCTP)

Every **enemy** cue is gain-staged onto a documented category-relative RMS tier, enforced by the
balance guard (`scripts/audio-balance-guard.mjs`) as part of `npm run build-audio:verify`:

| Tier | RMS target (±1.5 dB) | Peak ceiling | Cues |
|---|---|---|---|
| Ambience | ≤ 0.02 | 0.50 | `aihell-diver-dive-loop` (`playDiveSound`) |
| Subtle one-shots | 0.055 | 0.50 | `aihell-enemy-spawn`, `aihell-tank-advance`, `aihell-scout-advance`, `aihell-phaser-advance`, `aihell-phaser-fire`, `aihell-diver-fire`, `aihell-swarm-burst`, `aihell-diver-dive-start`, `aihell-bullet-destruction`, `aihell-enemy-hit` |
| Heavy one-shots | 0.090 | 0.50 | `aihell-scout-fire`, `aihell-enemy-destruction`, `aihell-mine-destruction`, `aihell-seeker-destruction`, `aihell-laser-destruction`, `aihell-diver-destruction`, `aihell-boss-destruction`, `aihell-tank-fire`, `aihell-boss-fire`, `aihell-boss-hit`, `aihell-boss-phase-cue`, `aihell-boss-spawn`, `aihell-boss-phase-transition` |

The tier is realised by the recipe's `mix` bus gain (one value per out-of-tier cue was retuned in AC2);
multi-seed variant ranges (enemy/diver destruction, boss-phase-cue) are additionally checked to stay
within < 0.5 dB of each other. See [`docs/AUDIO_ENEMY_BALANCE.md`](AUDIO_ENEMY_BALANCE.md) for the
analysis report (pre-change spread ~7.9× peak / ~9.3× RMS and post-change per-asset values). The
Scout fire cue was re-created as the in-repo `aihell-scout-fire` recipe under AC4
(AH-0MVCRR2H2007VPDU) and sits in the Heavy tier; `TANK_SCOUT_FIRE_VOLUME_SCALE` (0.5×) runtime
behaviour is unchanged.

The two Phaser fire-sequence cues (`playPhaserAdvanceCue`, `playPhaserFireSound`) are **runtime-
trimmed** at ×0.5 (`PHASER_FIRE_VOLUME_SCALE`, AH-0MVFHE6VP006GEX0) even though their baked assets
sit inside the Subtle tier — a deliberate constraint deviation (doc `AUDIO_ENEMY_BALANCE.md` §4.3) so
the Phaser sequence reads level with the Tank/Scout ×0.5 advance+fire pairs. The `mix`-bus tier
tables above are the **baked** tier; effective playback RMS is half of the baked value for these two
cues (advance 0.0564→0.0282, fire 0.0550→0.0275).

**Player feedback cue outside the enemy guard (AH-0MVRDMMYO002SC5V):** `playForceFieldReflectSound`
(`aihell-forcefield-reflect`) is a **subtle one-shot** (rendered RMS 0.0552, target 0.055 ±1.5 dB,
peak 0.204) but is deliberately placed **outside** the enemy balance tiers: it is the player Force
Field's own reflect feedback, not an enemy sound, and `scripts/audio-balance-guard.mjs` only analyses
cues it identifies as enemy-family. The recipe is therefore tagged `player`/`force-field`/`reflect`
(no enemy tag) and has **no `AMPLITUDE_TIERS` key** — registering one would be inert (the guard never
reads a non-enemy cue's tier) while implying the guard covers it. The 0.055 target is documented in
the recipe header and this row; the rendered asset is verified byte-for-byte by `build-audio --verify`.

**Mystery UFO feel cues outside the enemy guard (AH-0MVSAJMLL00835T8).** The
four UFO feel cues (`aihell-mystery-ufo-warble`, `aihell-mystery-ufo-reward`,
`aihell-mystery-ufo-destroy`, `aihell-mineral-tinkle`) are **player** feedback:
the Mystery UFO is the player's collector reward drone, not an enemy. Their
recipes are therefore tagged `mystery-ufo`/`ufo`/`player` (and
`destroy`/`tinkle` where relevant) with **no enemy tag**, so
`scripts/audio-balance-guard.mjs` — which only analyses the enemy family — does
not assign them a tier. The rendered levels instead follow the parent item's
budget (≤ ~0.2 peak per layer; the layered destruction sums higher, like every
other destruction cue): warble RMS 0.055 / peak 0.078, reward 0.039 / 0.202,
destruction 0.098 / 0.356, tinkle 0.041 / 0.198. The warble is a **looping**
continuous cue delivered by `playMysteryUfoWarbleSound` /
`stopMysteryUfoWarbleSound` (control companion in the manifest `controlCues`),
so its start/stop lifetime is covered by the effects-contract suite like the
dive and thruster continuous cues.

### A-minor scale conformance (AC3 — AH-0MVCRR203005HKVZ)

Every pitched oscillator automation point (static frequency, `set`/ramp start,
ramp end, waypoints) in every **enemy** recipe snaps to the nearest **A natural
minor** note (`A B C D E F G`, equal temperament, A4 = 440 Hz, within 10 cents).
The multi-seed jitter ranges were converted to **scale-degree variants**: integer
`startSlot`/`endSlot` parameters map each seed onto a distinct A-minor note pair
via ToneForge's declarative override expressions (e.g. `startSlot * 220`),
preserving per-kill variation without off-scale pitches. Filtered-noise-only
cues (only `aihell-diver-dive-loop` / `playDiveSound` today) are unpitched and
conformant by nature — the guard exempts them.

The A natural minor note ladder used (equal temperament): A0 27.5, B0 30.87,
C1 32.70, D1 36.71, E1 41.20, F1 43.65, G1 49.00, A2 110, B2 123.47, D3 146.83,
E3 164.81, F3 174.61, G3 196, A3 220, B3 246.94, C4 261.63, D4 293.66, E4 329.63,
F4 369.99, G4 392, A4 440, B4 493.88, C5 523.25, D5 587.33, E5 659.26, F5 698.46,
G5 783.99, A5 880, B5 987.77, D6 1174.66, E6 1318.51. The balance guard
(`scripts/audio-balance-guard.mjs`) asserts this invariant over every enemy cue
as part of `npm run build-audio:verify` (AC5).

## Enemy weapon-variety destruction & hit SFX (AH-0MXCCKKOS005GRWU)

The enemy kill and hit audio varies by weapon/archetype through one
centralised, data-driven mapping (`src/audio/enemyDestructionAudio.ts`), so no
scene branches on the enemy's identity:

- **Destruction families** (resolved by `resolveEnemyDestructionFamily`): the
  mapped **weapon identity wins** (`minefield` → `playMineDestructionSound`,
  `seeker` → `playSeekerDestructionSound`, `laser` → `playLaserDestructionSound`),
  then the **archetype fallback** (`diver` → `playDiverDestructionSound`,
  `boss` → `playBossDestructionSound`), then the **generic**
  `playDestructionSound`. `BaseEnemy.playDestructionAudio()` resolves the
  entity's configured weapon id (CSV-backed, legacy fallback) and calls
  `playEnemyDestructionSound`, so the game (`PlayScene` / shared
  `finaliseEnemyKill`) and every gym play the same family through the shared
  `playDestructionAudio?()` seam.
- **Non-lethal hit cue:** `playEnemyHitSound` plays from the shared
  `CombatScene.resolveNonLethalEnemyHit` seam on both the bullet and AOE damage
  paths when a hit lands on a surviving hull; a force-field-absorbed hit stays
  silent (the barrier break owns that cue) and the Boss keeps its own
  `playBossHitSound`.
- **Voice limiter and mix:** every new destruction cue routes through
  `playExplosionCue` (beat-synced accent + per-tick cap, and the shared
  per-cue `cueVoiceLimiter` in the `playCue` funnel); the hit cue routes
  through `playCue` (limiter-bounded). All four cues compose
  `EXPLOSION_VOLUME_SCALE` (×0.6) with any caller volume, and their recipes are
  tagged as enemy cues so the balance guard enforces their amplitude tier and
  A-minor scale conformance.

## New recipes to author (input to AH-0MUTYV8480019Z51)

Seed block **32100–32399** is reserved for game-specific recipes to keep them
clear of ToneForge's existing card/impact seeds. (The block was originally
declared as `32100–32199`; live game seeds now run to **32304** — the enemy
weapon-variety destruction/hit cues added by AH-0MXCCKKOS005GRWU, after the hex
matchup effective/resisted impact pair, the mineral pickup chime, the net-new
weapon packages and the Mystery UFO / mining-laser cues — so the reservation was
widened to cover them, matching
`manifest.json`'s `seedBlock` field. No shipped seed was renumbered.) One-shots are rendered at a
single seed; cues whose original character used per-invocation jitter
(`EXPLOSION_PITCH_JITTER` ±15 %) are baked as a **3-variant seed range** so
repeated kills still vary. Under **A-minor scale conformance (AC3,
AH-0MVCRR203005HKVZ)** the multi-seed jitter ranges were re-derived as
**scale-degree variants**: each seed anchors on a distinct A-minor note pair
(start + end), so per-kill variation is preserved without off-scale pitches.

| Proposed slug | Source cue | Character to reproduce | Seed(s) |
|---------------|------------|------------------------|---------|
| `aihell-enemy-spawn` | `playSpawnSound` | Rising square blip 220→880 Hz, 0.18 s | 32101 |
| `aihell-enemy-destruction` | `playDestructionSound` | Descending saw 440→60 Hz, 0.28 s — scale-degree variants: starts A3/A4/E5 → A1 (AC3) | 32113, 32128, 32144 |
| `aihell-player-hull-breach` | `playPlayerDestructionSound` | Layered thump + body + HP noise tail (stack of three primitives) | 32120 |
| `aihell-bullet-destruction` | `playBulletDestructionSound` | Square tick 1400→900 Hz, 0.07 s | 32130 |
| `aihell-forcefield-reflect` | `playForceFieldReflectSound` | Bright rising bounce 880→1320 Hz + sine sparkle, ~0.11 s | 32276 |
| `aihell-tank-advance` | `playTankAdvanceCue` | Saw 150→320 + square sub 75→160 Hz, 0.6 s | 32140 |
| `aihell-tank-fire` | `playTankFireSound` | Saw+sine thump ~90→25 Hz | 32141 |
| `aihell-pickup-spawn` | `playPowerUpSpawnSound` | Bright ascending blip | 32150 |
| `aihell-pickup-despawn` | `playPowerUpDespawnSound` | Short descending blip | 32151 |
| `aihell-pickup-pop` | `playPowerUpCollectPopSound` | Saw 600→100 Hz + filtered noise, ≤ 0.08 s | 32152 |
| `aihell-pickup-blocked` | `playPowerUpBlockedSound` | Low descending square buzz 200→120 Hz, 0.18 s | 32153 |
| `aihell-swarm-burst` | `playSwarmBurstSound` | Saw buzz + sine whoosh, ~0.2 s | 32160 |
| `aihell-phaser-advance` | `playPhaserAdvanceCue` | Rising sine 660→880 Hz, 0.6 s | 32170 |
| `aihell-phaser-fire` | `playPhaserFireSound` | Triangle 1000→500 Hz, ~0.08 s | 32171 |
| `aihell-scout-advance` | `playScoutAdvanceCue` | Rising sine above the Phaser tell, 0.6 s | 32180 |
| `aihell-scout-fire` | `playScoutFireSound` | High square laser sweep (square, E5→A4), 0.108 s — AC4 swap (AH-0MVCRR2H2007VPDU) | 32181 |
| `aihell-diver-dive-start` | `playDiverDiveStartSound` | Rising saw 150→600 Hz + noise, ~0.25 s | 32190 |
| `aihell-diver-dive-loop` | `playDiveSound` | Bandpass noise sweep 300→900 Hz, loopable ~2 s | 32191 |
| `aihell-diver-fire` | `playDiverFireSound` | Saw 280→120 Hz, 0.08 s | 32192 |
| `aihell-diver-destruction` | `playDiverDestructionSound` | Saw 280→40 Hz + sine undertone, 0.35 s — scale-degree variants: starts E3/B3/E4 → E2, undertone E2→G0 (AC3) | 32173, 32176, 32197 |
| `aihell-mine-destruction` | `playMineDestructionSound` | Mine-family destruction — sub sine pressure thump A2→A1 + low-passed (700 Hz) noise blast + short triangle pressure crack A4→A3, ~0.32 s (AH-0MXCCKKOS005GRWU) | 32301 |
| `aihell-seeker-destruction` | `playSeekerDestructionSound` | Seeker-family destruction — collapsing square warble D6→A3 + band-passed noise fizz + short triangle tail A4→A3, ~0.24 s (AH-0MXCCKKOS005GRWU) | 32302 |
| `aihell-laser-destruction` | `playLaserDestructionSound` | Laser-family destruction — high saw zap A6→A3 + high-passed (3.2 kHz) noise crackle + low sine undertone E3→A1, ~0.26 s (AH-0MXCCKKOS005GRWU) | 32303 |
| `aihell-boss-fire` | `playBossFireSound` | Saw 200→50 Hz + low sine undertone | 32200 |
| `aihell-boss-hit` | `playBossHitSound` | Punchy saw impact 320→60 Hz + square click + HP noise crack, ~0.16 s | 32208 |
| `aihell-enemy-hit` | `playEnemyHitSound` | Non-lethal enemy hit — short dull triangle hull thud E4→E3 + high-passed (2.6 kHz) noise contact tick, ~0.1 s (AH-0MXCCKKOS005GRWU) | 32304 |
| `aihell-cannon-fire` | `playCannonFireSound` | Square 800→400 Hz, ~0.08 s | 32210 |
| `aihell-cannon-impact` | `playCannonImpactSound` | Punchy saw impact 520→90 Hz + square click + HP smack, ~0.13 s | 32209 |
| `aihell-spread-impact` | `playSpreadImpactSound` | Warm amber triangle wedge 900→150 Hz + soft noise tick, ~0.14 s | 32218 |
| `aihell-spread-fire` | `playSpreadFireSound` | Triangle 600→1200→800 Hz, ~0.12 s | 32211 |
| `aihell-dual-fire` | `playDualFireSound` | Saw 900→300 Hz + sine tick | 32212 |
| `aihell-dual-impact` | `playDualImpactSound` | Bright twin square snap 1400→600 Hz + sine echo + HP tick, ~0.11 s | 32265 |
| `aihell-rapid-impact` | `playRapidImpactSound` | Tight staccato square tick 2400→1100 Hz + triangle shimmer + HP tap, ~0.06 s | 32266 |
| `aihell-rapid-fire` | `playRapidFireSound` | Triangle 500→900 Hz, ~0.05 s | 32213 |
| `aihell-nova-fire` | `playNovaFireSound` | Saw 160→40 Hz + rising triangle ring | 32214 |
| `aihell-nova-impact` | `playNovaImpactSound` | Bright expanding ring ping 1600→300 Hz + HP noise shimmer | 32273 |
| `aihell-mortar-fire` | `playMortarFireSound` | Triangle 220→90 Hz + barrel tick | 32215 |
| `aihell-mortar-impact` | `playMortarImpactSound` | Sharp shell-impact crack 900→150 Hz + HP noise smack | 32274 |
| `aihell-mortar-detonation` | `playMortarDetonationSound` | Saw 180→40 Hz + LP noise wash | 32216 |
| `aihell-orbital-strike` | `playOrbitalStrikeSound` | Falling triangle 1800→150 Hz + BP noise descent 3000→260 Hz into saw thump 130→34 Hz + HP crack, 0.62 s two-act fall-then-impact (AH-0MVS2SZBY004HJ2D) | 32195 |
| `aihell-arc-fire` | `playArcFireSound` | Square 1400→500→1120 Hz + HP noise crackle | 32217 |
| `aihell-arc-impact` | `playArcImpactSound` | Sharp electric crack 2400→900→220 Hz + fast HP noise zipper | 32275 |
| `aihell-quake-fire` | `playQuakeFireSound` | Low bass-drum ground thump 95→42 Hz + 180 Hz LP noise shudder, fronted by a slap-bass attack (saw pluck 160→110 Hz + 2 kHz bandpass click), ~0.34 s (F3, AH-0MXF0K0ND0049VAG) | 32297 |
| `aihell-quake-impact` | `playQuakeImpactSound` | Low ground-wave thud 110→48 Hz + 260 Hz LP noise rumble, fronted by a slap-bass attack (saw pluck 170→115 Hz + 2.4 kHz bandpass click), ~0.18 s (F3, AH-0MXF0K0ND0049VAG) | 32298 |
| `aihell-depth-charge-fire` | `playDepthChargeFireSound` | Low bass-drum double thump 82→38 Hz + 160 Hz LP deep-water shudder, ~0.32 s (F4, AH-0MXF0K194003R5CD) | 32299 |
| `aihell-depth-charge-impact` | `playDepthChargeImpactSound` | Low pressure thud 96→44 Hz + 220 Hz LP deep-water rumble, ~0.17 s (F4, AH-0MXF0K194003R5CD) | 32300 |
| `aihell-railgun-fire` | `playRailgunFireSound` | Heavy electromagnetic discharge — deep saw slam 220→90→55 Hz + square snap 1800→900 Hz + HP noise crack, ~0.2 s (AH-0MVMIGVCE004VSNA) | 32277 |
| `aihell-railgun-impact` | `playRailgunImpactSound` | Short metallic crack 1400→500→240 Hz + 1760 Hz sine ring + HP noise tick, ~0.14 s (AH-0MVMIGVCE004VSNA) | 32278 |
| `aihell-shard-swarm-fire` | `playShardSwarmFireSound` | Tight multi-shard *chk* burst — three HP noise ticks 0 / 0.03 / 0.06 s + glassy triangle 2600→1700 Hz + brittle square 3400→2200 Hz edge, ~0.15 s (AH-0MVV0WMTE0007NGS) | 32279 |
| `aihell-shard-swarm-impact` | `playShardSwarmImpactSound` | Bright glassy lime tink — triangle 2800→1900 Hz + 4200 Hz sine overtone + HP noise contact tick, ~0.10 s (AH-0MVV0WMTE0007NGS) | 32280 |
| `aihell-rear-guard-fire` | `playRearGuardFireSound` | Muted rearward *thup* — low-passed saw 260→70 Hz + LP noise air + 90 Hz sine, no square click, ~0.14 s (AH-0MVV0WN96007TU9J) | 32281 |
| `aihell-rear-guard-impact` | `playRearGuardImpactSound` | Soft rose pop — rounded triangle 380→190 Hz + quiet 760 Hz sine + LP noise contact tick, no square click, ~0.12 s (AH-0MVV0WN96007TU9J) | 32282 |
| `aihell-broadside-fire` | `playBroadsideFireSound` | Wide two-sided swish — two band-passed noise sweeps 40 ms apart (900→3200 Hz rising then 3200→900 Hz falling) + glassy teal-toned triangle tail 1800→1200 Hz, ~0.16 s (AH-0MVV0WNOX0078G9G) | 32283 |
| `aihell-broadside-impact` | `playBroadsideImpactSound` | Short teal dart tick — triangle 2400→1600 Hz + quiet 3600 Hz sine + 3000 Hz HP noise contact tick, no square click, ~0.10 s (AH-0MVV0WNOX0078G9G) | 32284 |
| `aihell-heavy-slug-fire` | `playHeavySlugFireSound` | Heaviest single shot — low saw boom 110→55 Hz + metallic square clank 1800→900 Hz + 60→40 Hz sine sub + LP noise air, ~0.26 s (deepest fundamental, longest decay; never aliases `aihell-mortar-detonation`) (AH-0MVV0WO4M001KEDG) | 32285 |
| `aihell-heavy-slug-impact` | `playHeavySlugImpactSound` | Dull red thud — low triangle 220→60 Hz + quiet 110 Hz sine + 700 Hz LP noise debris burst, no square edge, ~0.15 s (duller/lower than the `aihell-mortar-impact` dry crack) (AH-0MVV0WO4M001KEDG) | 32286 |
| `aihell-matchup-effective-impact` | `playMatchupEffectiveImpactSound` | Bright critical shatter — hot triangle 3200→2400 Hz + glassy 4800 Hz sine overtone + high-passed (5200 Hz) noise shard crack, ~0.12 s, played at the raised matchup state rate (AH-0MWL88YYO0053DWH) | 32293 |
| `aihell-matchup-resisted-impact` | `playMatchupResistedImpactSound` | Dull armour clang — low-passed (900 Hz) square 300→110 Hz + quiet 120 Hz sine body + low-passed (700 Hz) noise scuff, ~0.16 s, played at the lowered matchup state rate (AH-0MWL88YYO0053DWH) | 32294 |
| `aihell-wave-laser-fire` | `playWaveLaserFireSound` | Sci-fi laser "pew": sawtooth sweep 2400→320 Hz + square harmonic 1200→240 Hz + band-passed noise sizzle, ~0.16 s | 32219 |
| `aihell-wave-laser-impact` | `playWaveLaserImpactSound` | Sharp neon snap 800→200 Hz + square click + BP noise crack, ~0.12 s | 32231 |
| `aihell-ricochet-fire` | `playRicochetFireSound` | Bright springy ping 1400→500 Hz + square tick, ~0.1 s | 32267 |
| `aihell-ricochet-impact` | `playRicochetImpactSound` | Soft high bounce tick 1800→900 Hz + HP noise smack, ~0.09 s | 32268 |
| `aihell-cluster-fire` | `playClusterFireSound` | Low missile launch 300→90 Hz + swept noise whoosh + ignition click, ~0.16 s | 32269 |
| `aihell-cluster-impact` | `playClusterImpactSound` | Heavy detonation thump 260→60 Hz + lowpass noise smack, ~0.18 s | 32270 |
| `aihell-options-fire` | `playOptionsFireSound` | Bright soft two-tone twinkle 900→1600 Hz + light sine overtone, ~0.07 s | 32271 |
| `aihell-options-impact` | `playOptionsImpactSound` | Soft bright aqua pop 1300→550 Hz + light HP noise tick, ~0.11 s | 32272 |
| `aihell-pickup-spread` | `playSpreadPickupSound` | Triangle 500→1500→800 Hz, ~0.15 s | 32220 |
| `aihell-pickup-dual` | `playDualPickupSound` | Two saw drops 1000→500 / 1200→700 Hz | 32221 |
| `aihell-pickup-rapid` | `playRapidPickupSound` | Triangle 400→1600 Hz, 0.1 s | 32222 |
| `aihell-pickup-reset` | `playResetPickupSound` | Sine 900→300 Hz, ~0.2 s | 32223 |
| `aihell-pickup-wave-laser` | `playWaveLaserPickupSound` | Triangle 800→2000 Hz, 0.09 s | 32228 |
| `aihell-pickup-speed` | `playSpeedBoostCollectSound` | Square 600→1800 Hz, 0.1 s | 32224 |
| `aihell-pickup-extralife` | `playExtraLifeCollectSound` | Two warm sine chimes 440→880 / 660→990 Hz | 32225 |
| `aihell-pickup-magnet` | `playMagnetCollectSound` | Square 180→90→180 Hz + sine undertone | 32226 |
| `aihell-phase-shift` | `playPhaseShiftSound` | Triangle chirp + bandpass noise swing | 32230 |
| `aihell-teleport-grow` | `playTeleportGrowSound` | Triangle chirp 180→1400 Hz + rising bandpass-noise swell | 32295 |
| `aihell-teleport-collapse` | `playTeleportCollapseSound` | Triangle chirp 1400→180 Hz + falling bandpass-noise swell | 32296 |
| `aihell-victory-fanfare` | `playVictoryFanfareSound` | Two-phrase fanfare (sequence of arpeggio + cadence + chord + bass + sparkle + shimmer) | 32240 |
| `aihell-victory-explosion` | `playVictoryExplosionSound` | Layered saw/sub boom + LP noise crackle | 32250–32254 |
| `aihell-countdown-tick` | `playCountdownTickSound` | Bright square blip 1046→784 Hz (C6→G5), ~0.12 s — one beat of the 3-2-1 restart countdown (AH-0MV55OA93008OUL1) | 32264 |
| `aihell-defeat-sting` | `playDefeatStingSound` | Descending five-note line + sinking drone + LP tail | 32241 |
| `aihell-thruster-hum` | `updateThrusterSound` | Continuous triangle 60 Hz + sine 35 Hz + BP noise 700–1100 Hz (runtime shim delivery, not baked); side profile halves the gain and shifts both pitched oscillators up one semitone when a side engine fires | — |
| `aihell-mystery-ufo-warble` | `playMysteryUfoWarbleSound` | Loopable square siren gliding A5→F5→D5→B4 and back up, 2.4 s; low-passed (2.2 kHz) for a soft arcade warble (AH-0MVSAJMLL00835T8) | 32287 |
| `aihell-mystery-ufo-reward` | `playMysteryUfoRewardSound` | Rising A-minor arpeggio A4 (0 s) → E5 (0.16 s) → A5 (0.32 s), triangle voices + 1760 Hz sine sparkle, ~0.9 s (AH-0MVSAJMLL00835T8) | 32288 |
| `aihell-mystery-ufo-destroy` | `playMysteryUfoDestroySound` | Deep saw fall A3→A1 + low-passed noise blast + 110→55 Hz sine sub thump, ~0.55 s (AH-0MVSAJMLL00835T8) | 32289 |
| `aihell-mineral-tinkle` | `playMineralTinkleSound` | Bright E7→A6 triangle chime + 3520 Hz sine shimmer + high-passed noise tick, ~0.2 s (AH-0MVSAJMLL00835T8) | 32290 |
| `aihell-mining-laser-fire` | `playMiningLaserFireSound` | Short amber cutting tick — saw chirp 1320→660 Hz + high-passed (4.2 kHz) noise bite, ~0.07 s, peak 0.12 / RMS 0.032; played ×0.6 by `MINING_LASER_FIRE_VOLUME_SCALE` (AH-0MW9QMQ7B005WFH9) | 32291 |
| `aihell-mineral-chime` | `playMineralCollectChimeSound` | Quiet bright player pickup chime: steady A5 triangle + quiet A6 sine shimmer, gentle decay, ~0.2 s, ≤ 0.2 peak; playback is **fill-based** — the post-credit hold state maps through `mineralChimeStepForFill` onto the quantised A-minor ladder (first mineral = base note, full hold = top note, capped at one octave), gated by the `hullFillMineralChime` flag (default ON) whose OFF value restores the legacy streak ladder and its 1.5 s game-time reset; recipe and seed unchanged (AH-0MWNMRD6I002CCVT) | 32292 |

### New recipes outside `effects.ts` (Boss.ts surface)

`src/entities/Boss.ts` defines four additional cue functions inline using the
exported `blip()` helper. They are outside the child's stated file scope but
they are part of the same audio surface and must be migrated by the rewrite to
avoid a partially migrated palette. Discovered during this audit.

| Inline function (`src/entities/Boss.ts`) | Character | Proposed slug | Seed |
|------------------------------------------|-----------|---------------|------|
| `playBossSpawnSound` | Sine 80→220 Hz, 0.45 s | `aihell-boss-spawn` | 32201 |
| `playBossPhaseTransitionSound` | Square 220→880 Hz, 0.35 s | `aihell-boss-phase-transition` | 32202 |
| `playBossDestructionSound` | Saw 180→20 Hz, 0.6 s | `aihell-boss-destruction` | 32203 |
| `playBossPhaseCue(phase)` | Per-phase square rise — scale-degree variants: phases rise A3/A4/E5/A5 → A5 (AC3) | `aihell-boss-phase-cue` | 32242, 32227, 32207, 32204 |

The mini-boss death sweep (`src/scenes/core/miniBossDeathSweep.ts`,
AH-0MVOFGB6K003YD0Z, audio added by AH-0MVVEI7FD004TR2M) is a **reuse-only**
consumer: the mini-boss's own body plays `playBossDestructionSound`,
the swept-enemy/scatter/anchored bursts reuse `playDestructionSound` and the
20-burst finale reuses `playVictoryExplosionSound`. **No new recipe, baked
asset or manifest entry is introduced** — the cue-manifest contract suite
(`src/audio/cueManifest.test.ts`, `src/audio/effects.contract.test.ts`)
passes unchanged, which is the guard that proves the palette stayed reuse-only.
Every cue is dispatched through the one shared helper
`playMiniBossSweepSound(cue, { delay, volume, variantPick })` in
`src/audio/effects.ts`, scheduled with the burst's explicit `delay` and a
per-role mix trim. Visual-timed rather than beat-quantised: the explicit delay
is honoured verbatim (bypassing the 16th-note accent grid and its 4-per-tick
cap), because a scripted cascade must land with the explosions on screen. The
baked variant is drawn from the run seed (`variantPick`) rather than
`Math.random()`, so the same seed replays the same audio. Per-role thinning and
the density bound are owned by the sweep module's `MINI_BOSS_SWEEP_SFX_*`
constants.

## Retired cues

| Cue | Justification | Consumer-analysis evidence |
|-----|---------------|----------------------------|
| `playMajorExplosionSound` | The wave-timeout detonation was retired (AH-0MUNS3ZQ1002DJ9S): survivors now carry over and `detonateWaveTimeoutSurvivors` is a no-op. GDD §7.3 marks it "retained but unused by the timeout path". No gameplay path should produce it. | `grep -rlE "\bplayMajorExplosionSound\(" src --include='*.ts' \| grep -v '\.test\.ts'` → **no matches**. References exist only in `*.test.ts` files and `src/scenes/core/waveTimeout.ts` comments. |
| `playTankDestructionSound` | Tank destruction reuses the shared `playDestructionSound()` owned by `GymFormationScene`; the JSDoc marks it "Intentionally UNWIRED (dead code)". Wiring it would double-play destruction audio. | `grep -rlE "\bplayTankDestructionSound\(" src --include='*.ts' \| grep -v '\.test\.ts'` → **no matches** (test-only: `src/audio/effects.test.ts`). |
| `playWeaponChangeSound` | Weapon replacement already emits the per-type pickup activation cue and the generic collection pop; no production or test consumer references this cue. | `grep -rlE "\bplayWeaponChangeSound\(" src --include='*.ts'` → **no matches** in production **or** tests. |

Removing these three cues also lets the rewrite delete the `MAJOR_EXPLOSION_*`
constants, the `majorExplosionVoices` limiter state and the `TankDestruction`
synthesis branch, shrinking the dead-code surface.

## Weapon category SFX registers (F5, AH-0MXF0K6AM006CZ2D)

Each drawn weapon category owns one **SFX register** declared on its fire cue's
manifest entry (`audio/toneforge/manifest.json` `register` field, typed by
`src/audio/cueManifest.ts::CueManifestEntry.register`) and applied as a runtime
family playback-rate trim on the shared `playWeaponFireSound` dispatcher
(`src/audio/effects.ts::WEAPON_REGISTER_PLAYBACK_RATES`):

| Category | Register | Fire cues | Runtime rate trim |
|---|---|---|---|
| **rapid** | `high` | `playSpreadFireSound`, `playDualFireSound`, `playRapidFireSound`, `playOptionsFireSound`, `playShardSwarmFireSound` | ×1.25 |
| **long** | `mid` | `playWaveLaserFireSound`, `playRicochetFireSound`, `playClusterFireSound`, `playRailgunFireSound`, `playHeavySlugFireSound` | ×1.00 |
| **area** | `low` | `playNovaFireSound`, `playMortarFireSound`, `playArcFireSound`, `playQuakeFireSound`, `playDepthChargeFireSound` | ×0.80 |

Exempt weapon cues (`playCannonFireSound`, `playRearGuardFireSound`,
`playBroadsideFireSound`) carry no `register` field and play untrimmed. The
trim composes multiplicatively with the existing per-cue volume scales (wave
laser ×1.5, hold-full metronome ×0.3) and is pinned, together with the
Euclidean cadence ordering invariant, by
`src/audio/weaponCategoryRegister.test.ts`.

## Control API and helpers (not cues — no recipe)

| Export | Disposition in migration |
|--------|--------------------------|
| `setSfxVolume(value)` | Retained. In baked form it routes to the shared Phaser sound manager's master SFX volume (parent AC5). |
| `setSfxMuted(on)` | Retained. Routes to the shared Phaser sound manager mute (parent AC5). |
| `getAudioContext()` | Retained as the single shared-context accessor; must continue to resolve to exactly one `AudioContext` under Phaser (parent AC6). |
| `blip(freqStart, freqEnd, duration, type, volume)` | Retired synthesis helper: replaced by recipe-backed WAV playback. Its remaining caller (`Boss.ts`) is migrated to dedicated Boss recipes (above). |
| `explosionPitchFactor()` / `EXPLOSION_PITCH_JITTER` | Retired as a runtime function; the ±15 % pitch variation is approximated at build time by the **3-variant scale-degree seed ranges** for `aihell-enemy-destruction` and `aihell-diver-destruction` (each seed anchors on a distinct A-minor note pair — AC3, AH-0MVCRR203005HKVZ). |
| `_get*ForTests()` / `_reset*ForTests()` accessors | Retained and re-pointed at the new playback layer so the contract tests (parent child AH-0MUTYV8RJ009MWKJ) can still assert the single-context and no-op invariants. |
| Exported `*_HZ` / `*_VOLUME` / `*_DURATION` constants | Retained as the reference character for recipe authoring and for the audible-character audition on AH-0MUTYV8480019Z51; they are no longer runtime synthesis parameters. |

## Coverage check against the parent epic's acceptance criteria

| Parent AC | Mapping coverage |
|-----------|------------------|
| AC2 Cue-to-recipe mapping | This document: every `effects.ts` cue + the `Boss.ts` surface has exactly one disposition. |
| AC3 Recipes in ToneForge | "New recipes to author" lists 38 game slugs + the 4 Boss slugs; two existing recipes reused. |
| AC4 Audible character preserved | "Original character" and "Character to reproduce" columns feed the audition on AH-0MUTYV8480019Z51. |
| AC5 Global volume/mute | `setSfxVolume`/`setSfxMuted` + `playVolumeFeedback` retained (reuses `aihell-player-hull-breach`). |
| AC6 Single shared context | `getAudioContext` retained as the single accessor. |
| AC7 No-op when unavailable | No-op contract re-asserted by the contract tests over the new playback layer. |
| AC8 Advance cues ≥ 500 ms | The three 0.6 s advance cues are enumerated and flagged above. |
| AC9–AC11 Build/pinning/bundle | Out of scope for this audit; owned by the build-pipeline, pin/hygiene children. |

## Open questions

None. Every cue has a disposition; no cue is left undecided.
