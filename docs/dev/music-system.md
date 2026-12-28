# Music system contract and traceability

> **Source:** [AUDIO_DESIGN_CHAPTER.md](../AUDIO_DESIGN_CHAPTER.md), produced
> by *Update GDD with Audio Design Chapter* (AH-0MVAUUV1U005UM4W). That chapter
> is the prerequisite dependency for this work item; the contract below was
> written against the verified sections 2.1, 2.2, 2.3, 4, 5.2, 5.3 and 6.3 and
> cannot exist without it.

The typed contract lives in [`src/audio/music/contract.ts`](../../src/audio/music/contract.ts).
It is pure data (no `AudioContext`, no timing) so it is unit-testable in
headless environments, mirroring [`src/audio/cueManifest.ts`](../../src/audio/cueManifest.ts).
The executable guards are:

- [`src/audio/music/contract.test.ts`](../../src/audio/music/contract.test.ts)
  — completeness and internal consistency of the contract;
- [`src/musicSystemDocs.test.ts`](../../src/musicSystemDocs.test.ts) — this
  document's traceability table, the chapter headings, and a loud failure when
  a contract entry loses or misnames its chapter reference.

## Verified chapter sections

| Section | Title | Contract coverage |
|---------|-------|-------------------|
| 2.1 | Tonal Language | scales |
| 2.2 | Core Motifs | motifs |
| 2.3 | Chord Progressions | progressions, tempo zones |
| 4 | Dynamic Mixing Rules | mix states, mixing rules |
| 5.2 | Transition Matrix | transitions |
| 5.3 | Stinger System | stingers, priority, suppression |
| 6.3 | Parameter Mapping Table | parameters |

## Traceability mapping table

State → parameter → stem set → transition → chapter section.

| State | GameState | Parameter | Stem set | Transitions | Chapter section |
|-------|-----------|-----------|----------|-------------|-----------------|
| `AMBIENT` | 0 | GameState, BeatPhase, MusicDuck | Lydian Pad; Star Drift shimmer arpeggio; FM Bass (C); Menu Drone | AMBIENT → ENGAGED | §4 Dynamic Mixing Rules; §5.2 Transition Matrix; §6.3 Parameter Mapping Table |
| `ENGAGED` | 1 | GameState, WaveProgress, BeatPhase, MusicDuck | FM Bass (E); Square Lead; Triangle Arp (16ths); Noise Percussion; Menu Drone | ENGAGED → ESCALATION | §4 Dynamic Mixing Rules; §5.2 Transition Matrix; §6.3 Parameter Mapping Table |
| `ESCALATION` | 2 | GameState, WaveProgress, LivesRemaining, EnemyDensity, BeatPhase, MusicDuck | FM Bass (E); Square Lead; Triangle Arp (16ths); Noise Percussion; Distorted Square Sub-Lead; FM Brass (stabs); Menu Drone | ESCALATION → BOSS; ESCALATION → ENGAGED | §4 Dynamic Mixing Rules; §5.2 Transition Matrix; §6.3 Parameter Mapping Table |
| `BOSS` | 3 | GameState, BossPhase, BeatPhase, MusicDuck | FM Bass (E); Square Lead; Triangle Arp (16ths); Noise Percussion; Distorted Square Sub-Lead; FM Brass (stabs); Menu Drone | BOSS → ESCALATION; BOSS → RESOLVE | §4 Dynamic Mixing Rules; §5.2 Transition Matrix; §6.3 Parameter Mapping Table |
| `RESOLVE` | 4 | GameState, BeatPhase, MusicDuck | Lydian Pad; Bass; Menu Drone | RESOLVE → AMBIENT | §4 Dynamic Mixing Rules; §5.2 Transition Matrix; §6.3 Parameter Mapping Table |

## Implemented slice — menu/attract ambient music

**Work item:** AH-0MVMH34700084SGM (vertical tracer bullet of parent
AH-0MVKXT7O70061FXU). The first end-to-end music slice is implemented:

- **Baked stem.** `music/menu/star-drift` (`aihell-star-drift-ambient`, seed
  32310) is declared in the shared cue/stem manifest
  ([`audio/toneforge/manifest.json`](../../audio/toneforge/manifest.json)) and
  rendered by the deterministic ToneForge pipeline into
  `public/audio/music/aihell-star-drift-ambient.32310.wav` (44.1 kHz mono
  16-bit WAV, 16 bars at 80 BPM = 48 s). Its recipe
  ([`audio/toneforge/recipes/aihell-star-drift-ambient.yaml`](../../audio/toneforge/recipes/aihell-star-drift-ambient.yaml))
  is entirely C Lydian: the menu-expanded ambient progression C–G–D–F#, the
  Star Drift shimmer motif (C–E–F♯–E–D–C), an open-fifth pad, sine bass and a
  quiet C2 menu drone. The loop's composed gain gates close to silence at both
  ends, so looping the buffer is seamless. `scripts/build-audio.mjs` plans,
  renders, verifies and checksums stems through the same deterministic
  seed-based pipeline as SFX; `src/audio/music/stemManifest.ts` is the typed
  runtime view.
- **Bar-boundary state machine.** `src/audio/music/musicStateMachine.ts`
  queues `SILENT` ↔ `MENU_ATTRACT` (the contract's `AMBIENT` menu/attract
  state) to the next bar boundary of the shared beat clock
  (`src/utils/beat.ts`, 4 beats at the configured `beatBpm`), so the menu
  state never enters or leaves mid-bar.
- **Playback facade.** `src/audio/music/musicPlayer.ts` loops the baked stem
  with an `AudioBufferSourceNode` (`loop = true`) through the **single shared
  `AudioContext`** owned by `src/audio/sfxPlayback.ts` (reached via
  `effects.getAudioContext()`). It owns a separate music gain node connected
  to the context destination, so music volume/mute never touches the SFX
  master gain. `MenuScene` constructs the player, keeps it silent until a
  user gesture, then unlocks it and requests `MENU_ATTRACT`; the gesture also
  resumes a suspended context per the GDD §7.3 / §6.7 autoplay discipline.
- **Independent settings.** `SettingsRecord` now carries `musicVolume`
  (default 0.7, the chapter §8 Music default) and `musicMuted` (default
  `false`), persisted under `ai_hell_settings` and applied live through the
  Settings screen's Music Volume slider and Music mute row. Music settings
  are stored, read and applied completely independently of `sfxVolume` /
  `sfxMuted`; `Music: MUTED` is equivalent to music volume 0 and leaves SFX,
  countdown ticks and telegraph cues untouched.
- **Safe degradation.** Without an `AudioContext` (headless tests, autoplay-
  blocked browsers, dead context) the facade never throws and every operation
  is a silent no-op; a missing or undecodable stem leaves music silent rather
  than stalling (chapter §6.5 delivery note).

**Accessibility and autoplay compliance (parent AC5, chapter §8, GDD §7.3):**
no music is fetched or played before a user gesture; the first pointer or
keyboard interaction on the menu resumes the shared context and unlocks the
ambient loop. Music and SFX expose independent volume and mute controls, both
persisted across sessions, and muting music is equivalent to zero music volume
without affecting SFX. Gameplay-critical information remains carried by visual
telegraphs and SFX only — the music adds no audio-only information.

Guard tests: `src/audio/music/musicStateMachine.test.ts` (bar-boundary
entry/exit), `src/audio/music/musicPlayer.test.ts` (gesture guard, looping,
shared context, independent routing, no-context no-op),
`src/audio/music/stemManifest.test.ts` (manifest, checksum, 48 s loop seam,
C Lydian pitches, Star Drift motif), `src/scenes/MenuScene.music.test.ts`
(gesture-driven menu wiring), `src/scenes/SettingsScene.music.test.ts` and
`src/core/settingsStore.music.test.ts` (independent persisted music controls).

## Implemented slice — wave combat music

**Work item:** AH-0MVMH3B84007LT7Q (parent AH-0MVKXT7O70061FXU). The combat
layer extends the proven ambient path end-to-end:

- **Baked combat stems.** Three stems are declared in the shared manifest
  ([`audio/toneforge/manifest.json`](../../audio/toneforge/manifest.json)) and
  baked deterministically into `public/audio/music/`:

  | Stem id | Recipe | Seed | Motif / role | Loop |
  |---------|--------|------|--------------|------|
  | `music/combat/motif-a` | `aihell-combat-motif-a` | 32311 | Combat Motif A — "Incoming Wave" (E–F–G♯–F–E–D) lead | 16 bars at 160 BPM = 24 s |
  | `music/combat/motif-b` | `aihell-combat-motif-b` | 32312 | Combat Motif B — "Survival Pulse" (G♯–A–G♯–F–E) lead | 16 bars at 160 BPM = 24 s |
  | `music/combat/progression` | `aihell-combat-progression` | 32313 | Combat progression bed (E–F–E–D): chord-tone arpeggio + roots | 16 bars at 160 BPM = 24 s |

  All three are E Phrygian Dominant, 44.1 kHz mono 16-bit WAVs with a
  silent loop seam. Motif A's lead opens with the Incoming Wave contour, so it
  introduces the wave-combat state; Motif B and the progression bed layer
  underneath. `src/audio/music/stemManifest.ts` is the typed runtime view
  (`COMBAT_STEMS` in start order: Motif A, Motif B, progression).
- **Wave-combat state.** `src/audio/music/musicStateMachine.ts` adds
  `WAVE_COMBAT` (the contract's `ENGAGED` state) to `SILENT` and
  `MENU_ATTRACT` on the same bar-boundary rule: `request('WAVE_COMBAT')` queues
  to the next bar boundary of the shared beat clock and commits there, never
  mid-bar. The state machine can be retargeted to a combat scene's shared beat
  clock when the scene adopts the session player.
- **Tempo coherence.** Combat stems are baked at the chapter's combat tempo
  zone of **160 BPM**, exactly **2 × the default 80 BPM `beatBpm`** shared beat
  grid. A combat bar (4 beats at 160 BPM = 1500 ms) is exactly two shared
  beats (2 × 750 ms), so every combat bar boundary lands on the player-fire
  grid and the combat bar pattern never fights auto-fire. State transitions
  stay on the shared beat clock's 4-beat bar boundary (3000 ms at the default
  tempo). A non-default `beatBpm` is a development/config override: the baked
  stems keep their authored chapter tempo zones (80 / 160 BPM) — documented
  here as intentionally independent of runtime `beatBpm` overrides, while the
  state machine still follows the configured shared clock; at the shipped
  default (80 BPM) the two are exactly coherent.
- **Per-layer volume targets.** `src/audio/music/mixing.ts` reads each
  combat layer's target straight from the chapter §4 contract table:
  lead −6 dB (Motif A), arp −9 dB (Motif B), bass −3 dB (progression bed) in
  `ENGAGED`. `MusicPlayer` applies each target as its own stem gain on the
  music bus, so the layer mix tracks §4 rather than duplicating magic numbers.
- **Ducking and SFX priority tiers.** The music bus gain is
  `musicVolume × 10^(duckDb/20)`. Key SFX cues dispatched through the shared
  SFX funnel (`src/audio/effects.ts` `playCue`) notify the active music player
  (`setMusicSfxDuckHook`), and `mixing.ts` resolves them by priority tier:

  | Tier | Priority | Duck | Hold | Cues |
  |------|----------|------|------|------|
  | `critical` | 3 | −12 dB | 1500 ms | countdown tick, boss spawn/phase/destruction cues, victory/defeat stingers, player destruction |
  | `telegraph` | 2 | −6 dB | 600 ms | ≥ 500 ms advance cues: Tank, Phaser, Scout |
  | `routine` | 1 | 0 dB | — | every other fire/impact/mineral cue |

  A higher-priority cue overrides and refreshes an active duck; a lower-priority
  cue never weakens or shortens it. The telegraph duck keeps music at least
  6 dB below the in-flight advance cue (§4 rule 6 / `never-mask-telegraph`),
  and the critical offset matches the chapter's −12 dB choice/pause duck. Duck
  holds expire in game time (`MusicPlayer.update(dtMs)`), restoring full level;
  death (−18 dB) lives in the same `MUSIC_DUCK_DB` table for the run-end slice.
- **Gym↔game parity driver.** `src/scenes/core/combatMusicDriver.ts` is the
  single shared driver bound to a scene's shared `beatClock`
  (`advanceClock: false`). `CombatCoreScene` lazily creates it on wave start
  and exposes the shared hooks `notifyWaveStartForMusic()`, `tickCombatMusic()`
  and `unlockCombatMusic()`. `PlayScene.spawnWave` and
  `GymFormationScene._spawnFormation` call the same core hook, and both scenes'
  ticks call the same `tickCombatMusic`; neither constructs a music player. On
  menu → game handoff the menu's unlocked ambient player is adopted (clock
  retargeted) so the wave start is a genuine `AMBIENT → WAVE_COMBAT`
  bar-boundary transition; the player is disposed on scene teardown. Key SFX
  cues from every scene duck the same active player.

Guard tests: `src/audio/music/mixing.test.ts` (layer targets from the contract,
duck offsets, SFX priority tiers and expiry),
`src/audio/music/musicPlayer.combat.test.ts` (ambient → combat at a bar
boundary, Motif A first, per-layer gains, SFX-funnel ducking and priority
behaviour, tempo coherence, clock adoption),
`src/audio/music/combatStemManifest.test.ts` (manifest, checksum, 24 s loop
seam, Phrygian Dominant pitches, motif and progression content),
`src/audio/music/musicStateMachine.test.ts` (bar-boundary entry/exit for
`WAVE_COMBAT`) and `src/scenes/combatMusic.parity.test.ts` (PlayScene and a
formation gym drive the identical shared state and stem stack, plus the gym
wave-respawn path).

## Musical identity

### Scales

| Identifier | Scale | Key centre | Pitches | Registered flag | Chapter section |
|------------|-------|------------|---------|-----------------|-----------------|
| `phrygian-dominant` | Phrygian Dominant | E | E – F – G♯ – A – B – C – D | `music/state/engaged` | §2.1 Tonal Language |
| `lydian` | Lydian | C | C – D – E – F♯ – G – A – B | `music/state/ambient` | §2.1 Tonal Language |

### Motifs

| Identifier | Motif | Scale | Notes | Usage | Chapter section |
|------------|-------|-------|-------|-------|-----------------|
| `incoming-wave` | Incoming Wave | phrygian-dominant | E – F – G♯ – F – E – D | Wave-start stinger; ENGAGED loop statement; ESCALATION fragmentation | §2.2 Core Motifs |
| `survival-pulse` | Survival Pulse | phrygian-dominant | G♯ – A – G♯ – F – E | Mid-combat loop; ESCALATION crescendo; boss-phase bed | §2.2 Core Motifs |
| `star-drift` | Star Drift | lydian | C – E – F♯ – E – D – C | Menu and attract mode; upgrade and mineral-choice screens; post-wave lull | §2.2 Core Motifs |

### Progressions and tempo zones

| Identifier | Progression | Chords | States | BPM | Chapter section |
|------------|-------------|--------|--------|-----|-----------------|
| `combat` | Combat | E – F – E – D | ENGAGED, ESCALATION | 160 | §2.3 Chord Progressions |
| `combat-boss-extension` | Combat (boss extension) | E – F – G♯ – F – E – D – C – D | BOSS | 160 | §2.3 Chord Progressions |
| `boss` | Boss | E – C – D – F – E | BOSS | 160 | §2.3 Chord Progressions |
| `ambient` | Ambient | C – D – E – F♯ | AMBIENT, RESOLVE | 80 | §2.3 Chord Progressions |

| Identifier | Tempo zone | BPM | States | Chapter section |
|------------|------------|-----|--------|-----------------|
| `ambient` | Ambient | 80 | AMBIENT, RESOLVE | §2.3 Chord Progressions |
| `combat` | Combat | 160 | ENGAGED, ESCALATION, BOSS | §2.3 Chord Progressions |

## Mixing rules

| Rule | Summary | Chapter section |
|------|---------|-----------------|
| `bar-boundary-commits` | Every stem-level change commits on the next bar boundary of the current tempo zone, except the boss-arrival cut-in (§5.1). | §4 Dynamic Mixing Rules |
| `no-direct-escalation-ambient` | No direct ESCALATION → AMBIENT; step down through ENGAGED and hold for at least four bars. | §4 Dynamic Mixing Rules |
| `choice-overlay-duck` | Choice overlay ducks the music bus by −12 dB over one bar until gameplay resumes. | §4 Dynamic Mixing Rules |
| `death-duck` | Player death ducks to −18 dB over 0.5 s and holds while the death sequence plays; RESOLVE then fades in. | §4 Dynamic Mixing Rules |
| `pause-duck` | Pause, blur or loss of focus ducks to −12 dB over one bar; resume restores the previous state over two bars. | §4 Dynamic Mixing Rules |
| `never-mask-telegraph` | Music stays at least 6 dB below any in-flight advance cue (≥ 500 ms telegraph). | §4 Dynamic Mixing Rules |
| `no-new-sfx` | The mixer adds no sound effects; SFX remain the baked ToneForge assets of GDD §7.3. | §4 Dynamic Mixing Rules |

## Transitions

| Transition | From | To | Trigger | Method | Duration | Chapter section |
|------------|------|----|---------|--------|----------|-----------------|
| `ambient-engaged` | AMBIENT | ENGAGED | Wave 1 spawns; player gains control of the ship | Crossfade: bass moves C → E, arp and noise percussion fade in, pad fades out, shimmer arpeggio fades out over two bars | 2 bars | §5.2 Transition Matrix |
| `engaged-escalation` | ENGAGED | ESCALATION | Any ESCALATION trigger in §4 becomes true on a bar boundary | Crossfade: sub-lead and brass stabs fade in; arp rate may double; bass and lead levels step up | 1–2 bars (minimum one full bar) | §5.2 Transition Matrix |
| `escalation-boss` | ESCALATION | BOSS | Boss encounter starts | Boss cut-in stinger fires immediately; stems crossfade from the combat progression to the boss progression on the next bar | Immediate (stinger); 2 bars (stems) | §5.2 Transition Matrix |
| `escalation-engaged` | ESCALATION | ENGAGED | Escalation trigger clears (life restored, wave thinned) | Crossfade out sub-lead and brass over two bars; arp rate returns; 4-bar ENGAGED hold before any further downward transition | 2 bars + 4-bar hold | §5.2 Transition Matrix |
| `boss-escalation` | BOSS | ESCALATION | Boss phase ends but the encounter continues at reduced pressure | Crossfade: boss brass steps back, combat progression returns | 2 bars | §5.2 Transition Matrix |
| `boss-resolve` | BOSS | RESOLVE | Boss destroyed (victory) | Combat stems fade over two bars; the victory resolution stinger fires on the bar after the boss death frame; ambient bed fades in | 2 bars (stems); stinger immediate | §5.2 Transition Matrix |
| `any-resolve` | ANY | RESOLVE | Player death | Duck to −18 dB over 0.5 s, then crossfade to ambient bed; the defeat resolution stinger fires on entry | 0.5 s (duck); 2 bars (bed) | §5.2 Transition Matrix |
| `resolve-ambient` | RESOLVE | AMBIENT | Player leaves the game-over screen (menu, replay, attract) | Pad and drone continue; combat stems remain silent; no restatement needed | 2 bars | §5.2 Transition Matrix |
| `any-ducked-choice` | ANY | DUCKED | Choice overlay opens (mineral/upgrade, including 3-2-1 countdown) | Music bus ducks to −12 dB over one bar | 1 bar | §5.2 Transition Matrix |
| `ducked-any` | DUCKED | ANY | Choice overlay closes and gameplay resumes | Music bus restores over one bar; any state change is queued to the next bar boundary | 1 bar | §5.2 Transition Matrix |
| `any-ducked-pause` | ANY | DUCKED | Pause, blur or loss of focus | Music bus ducks to −12 dB over one bar; state is held | 1 bar | §5.2 Transition Matrix |

## Stingers

| Stinger | Name | Duration | Trigger | Priority | Chapter section |
|---------|------|----------|---------|----------|-----------------|
| `wave-incoming` | Wave Incoming | 1 bar (≈ 1.5 s at 160 BPM) | Wave spawn, once per wave, aligned to the wave-spawn advance cue in GDD §7.3 | 6 | §5.3 Stinger System |
| `boss-arrival` | Boss Arrival | 2 bars (≈ 3 s at 160 BPM) | Boss spawn; fires as an immediate cut-in (no bar wait) | 1 | §5.3 Stinger System |
| `boss-phase-shift` | Boss Phase Shift | 1 bar (≈ 1.5 s) | Boss phase transition, aligned to the shipped rising-tone advance cue | 4 | §5.3 Stinger System |
| `last-life` | Last Life | 1.5 s | First frame on which the player's lives drop to 1 | 5 | §5.3 Stinger System |
| `victory` | Victory | 4 bars (≈ 6 s at 80 BPM) | Boss destroyed | 3 | §5.3 Stinger System |
| `defeat` | Defeat | 2 bars (≈ 6 s at 80 BPM) | Player death, fires on entry into RESOLVE | 2 | §5.3 Stinger System |

Stingers do not stack: a **2000 ms** suppression window follows any stinger
fire. Priority order when triggers coincide: Boss Arrival > Defeat > Victory >
Boss Phase Shift > Last Life > Wave Incoming.

## Parameters

| Parameter | Range | Driven by | Affects | Chapter section |
|-----------|-------|-----------|---------|-----------------|
| `GameState` | 0 (AMBIENT) → 4 (RESOLVE), integer | The game-state machine, updated on every state change | Primary stem levels on music/main_adaptive; tempo zone selection (80 or 160 BPM); which stinger family is legal | §6.3 Parameter Mapping Table |
| `WaveProgress` | 0.0 → 1.0, continuous | Wave logic: elapsed wave time ÷ wave duration | ESCALATION trigger evaluation; triangle-arpeggio octave span within ENGAGED (wider as the wave progresses) | §6.3 Parameter Mapping Table |
| `LivesRemaining` | 0 → 3, integer | Player state | Last Life stinger trigger (first frame at 1); ESCALATION trigger; lead/brass level trim | §6.3 Parameter Mapping Table |
| `EnemyDensity` | 0.0 → 1.0, continuous | Live enemy count ÷ the level's escalationEnemyThreshold, clamped | ESCALATION trigger; noise-percussion density; arpeggio note rate | §6.3 Parameter Mapping Table |
| `BossPhase` | 0 (no boss) → 4 | Boss state machine | Boss progression selection (combat extension vs boss chromatic); Boss Phase Shift stinger; brass level | §6.3 Parameter Mapping Table |
| `BeatPhase` | 0.0 → 1.0, continuous, from the shared 80 BPM beat clock | The shared beat clock (src/utils/beat.ts) | Transition and stinger quantisation (next bar boundary, next 16th-note tick) — the single clock shared with player fire and explosion accents | §6.3 Parameter Mapping Table |
| `MusicDuck` | 0.0 (full level) → 1.0 (ducked), continuous | Choice overlay, pause/blur, death sequence | Music-bus gain offset (0 dB → −12 dB choice/pause, 0 dB → −18 dB death) | §6.3 Parameter Mapping Table |
