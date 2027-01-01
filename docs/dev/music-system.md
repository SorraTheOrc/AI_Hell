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

## SFX non-regression (parent AC8)

The chapter's §6.4 technical specifications cover **music assets only**; its
scope note leaves every sound-effect specification with GDD §7.3 and the
authoritative cue catalogue
[`AUDIO_TONEFORGE_CUE_MAPPING.md`](../AUDIO_TONEFORGE_CUE_MAPPING.md). The
music system therefore adopts **no** procedural SFX recipes: any future
procedural SFX recipe must be decisioned and tracked in its own work item
before it can enter `src/audio/effects.ts` or the cue manifest.

[`src/audio/sfxNoRegression.test.ts`](../../src/audio/sfxNoRegression.test.ts)
pins `audio/toneforge/manifest.json` and
`docs/AUDIO_TONEFORGE_CUE_MAPPING.md` byte-for-byte (SHA-256) and asserts that
no music stem/stinger recipe leaks into the SFX cue manifest or the SFX asset
URL set. An authorised SFX change — or a music-stem addition to the shared
manifest — re-baselines the manifest pin in the same commit, under its own
tracked work item.

## Traceability mapping table

State → parameter → stem set → transition → chapter section.

| State | GameState | Parameter | Stem set | Transitions | Chapter section |
|-------|-----------|-----------|----------|-------------|-----------------|
| `AMBIENT` | 0 | GameState, BeatPhase, MusicDuck | Lydian Pad; Star Drift shimmer arpeggio; FM Bass (C); Menu Drone | AMBIENT → ENGAGED | §4 Dynamic Mixing Rules; §5.2 Transition Matrix; §6.3 Parameter Mapping Table |
| `ENGAGED` | 1 | GameState, WaveProgress, BeatPhase, MusicDuck | FM Bass (E); Square Lead; Triangle Arp (16ths); Noise Percussion; Menu Drone | ENGAGED → ESCALATION | §4 Dynamic Mixing Rules; §5.2 Transition Matrix; §6.3 Parameter Mapping Table |
| `ESCALATION` | 2 | GameState, WaveProgress, LivesRemaining, EnemyDensity, BeatPhase, MusicDuck | FM Bass (E); Square Lead; Triangle Arp (16ths); Noise Percussion; Distorted Square Sub-Lead; FM Brass (stabs); Menu Drone | ESCALATION → BOSS; ESCALATION → ENGAGED | §4 Dynamic Mixing Rules; §5.2 Transition Matrix; §6.3 Parameter Mapping Table |
| `BOSS` | 3 | GameState, BossPhase, BeatPhase, MusicDuck | FM Bass (E); Square Lead; Triangle Arp (16ths); Noise Percussion; Distorted Square Sub-Lead; FM Brass (stabs); Menu Drone | BOSS → ESCALATION; BOSS → RESOLVE | §4 Dynamic Mixing Rules; §5.2 Transition Matrix; §6.3 Parameter Mapping Table |
| `RESOLVE` | 4 | GameState, BeatPhase, MusicDuck | Lydian Pad; Bass; Menu Drone | RESOLVE → AMBIENT | §4 Dynamic Mixing Rules; §5.2 Transition Matrix; §6.3 Parameter Mapping Table |

## Musical identity audit — delivered stems and cues

Every baked asset declared in the shared manifest
([`audio/toneforge/manifest.json`](../../audio/toneforge/manifest.json)) and
surfaced through
[`src/audio/music/stemManifest.ts`](../../src/audio/music/stemManifest.ts) is
audited below against the chapter's scales, motifs and progressions. Scale
degrees are relative to the named key centre (chapter §2.1, Appendix A); the
motif, scale and progression columns name the contract entries each stem
ships, and the usage state is the shipped mix state / trigger. This table is
the explicit verification that the delivered cues and stems use the chapter's
musical identity — no stem ships outside the documented scales, motifs or
progressions.

| Stem / cue | Motif | Scale | Scale degrees | Progression | Usage state | Chapter section |
|------------|-------|-------|---------------|-------------|-------------|-----------------|
| `music/menu/star-drift` | Star Drift | Lydian (C) | 1 – 3 – ♯4 – 3 – 2 – 1 | Ambient (C–D–E–F♯; menu expansion C–G–D–F♯) | AMBIENT — menu/attract loop, unlocked on the first user gesture | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions |
| `music/combat/motif-a` | Incoming Wave | Phrygian Dominant (E) | 1 – ♭2 – 3 – ♭2 – 1 – ♭7 | Combat (E–F–E–D) | ENGAGED — lead layer; opens the wave-combat state | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions |
| `music/combat/motif-b` | Survival Pulse | Phrygian Dominant (E) | 3 – 4 – 3 – ♭2 – 1 | Combat (E–F–E–D) | ENGAGED — arpeggio layer | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions |
| `music/combat/progression` | Incoming Wave (harmonic bed — roots E–F–E–D) | Phrygian Dominant (E) | 1 – ♭2 – 1 – ♭7 | Combat (E–F–E–D) | ENGAGED / ESCALATION — bass layer | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions |
| `music/combat/perc-sparse` | Survival Pulse (rhythm-only percussion variation — no melodic statement) | Phrygian Dominant (E) | 1 – ♭2 – 1 – ♭7 (progression roots, unpitched noise ticks) | Combat (E–F–E–D) | ENGAGED / ESCALATION — sparse noise-percussion density variant (`EnemyDensity` low) | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions |
| `music/combat/perc-dense` | Survival Pulse (rhythm-only percussion variation — no melodic statement) | Phrygian Dominant (E) | 1 – ♭2 – 1 – ♭7 (progression roots, unpitched noise ticks) | Combat (E–F–E–D) | ENGAGED / ESCALATION — dense noise-percussion density variant (`EnemyDensity` high) | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions |
| `music/combat/arp-slow` | Incoming Wave (arpeggio variation — chord-tone bed) | Phrygian Dominant (E) | 1 – 3 – 5 / ♭2 – 4 – ♭6 / ♭7 – ♭2 – 4 (E / F / D chord tones) | Combat (E–F–E–D) | ENGAGED / ESCALATION — slow (8th-note) triangle-arpeggio rate variant (`EnemyDensity` low) | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions |
| `music/combat/arp-fast` | Incoming Wave (arpeggio variation — chord-tone bed) | Phrygian Dominant (E) | 1 – 3 – 5 / ♭2 – 4 – ♭6 / ♭7 – ♭2 – 4 (E / F / D chord tones) | Combat (E–F–E–D) | ENGAGED / ESCALATION — fast (16th-note) triangle-arpeggio rate variant (`EnemyDensity` high) | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions |
| `music/boss/progression` | Incoming Wave (harmonic bed — boss progression roots E–C–D–F–E) | Phrygian Dominant (E) | 1 – ♭6 – ♭7 – ♭2 – 1 | Boss (E–C–D–F–E) | BOSS — bass layer | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions |
| `music/boss/extension` | Incoming Wave (fragment E–F–G♯–F–E–D–C–D) | Phrygian Dominant (E) | 1 – ♭2 – 3 – ♭2 – 1 – ♭7 – ♭6 – ♭7 | Combat (boss extension) (E–F–G♯–F–E–D–C–D) | BOSS phase 2+ — brass layer | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions |
| `music/escalation/tension` | Survival Pulse (fragment G♯–A–G♯–F–E) | Phrygian Dominant (E) | 3 – 4 – 3 – ♭2 – 1 | Combat (E–F–E–D) | ESCALATION — sub-lead layer | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions |
| `music/stingers/wave-incoming` | Incoming Wave | Phrygian Dominant (E) | 1 – ♭2 – 3 – ♭2 – 1 – ♭7 | Combat (E pedal) | Wave spawn — once per wave | §2.1 Tonal Language; §2.2 Core Motifs; §5.3 Stinger System |
| `music/stingers/boss-arrival` | Incoming Wave (fragment E–F–G♯) | Phrygian Dominant (E) | 1 – ♭2 – 3 | Boss (E–C turn) | Boss spawn — immediate cut-in | §2.1 Tonal Language; §2.2 Core Motifs; §5.3 Stinger System |
| `music/stingers/boss-phase-shift` | Survival Pulse (inflected rise G♯–A–B) | Phrygian Dominant (E) | 3 – 4 – 5 | Boss (E–C–D–F–E) | Boss phase transition | §2.1 Tonal Language; §2.2 Core Motifs; §5.3 Stinger System |
| `music/stingers/last-life` | Survival Pulse (fragment G♯–A–G♯–F) | Phrygian Dominant (E) | 3 – 4 – 3 – ♭2 | Combat (E pedal / drone) | First frame at 1 life — once per life loss | §2.1 Tonal Language; §2.2 Core Motifs; §5.3 Stinger System |
| `music/stingers/victory` | Incoming Wave (resolved upward E–F–G♯–F–E–D → E–G♯–B–E) | Phrygian Dominant (E) | 1 – ♭2 – 3 – ♭2 – 1 – ♭7 → E–G♯–B–E | Ambient (C–D–E arpeggio) | Boss destroyed — victory hold | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions; §5.3 Stinger System |
| `music/stingers/defeat` | Survival Pulse (falling D–C fragment) | Phrygian Dominant (E) | ♭7 – ♭6 | Ambient (fading drone, no progression statement) | Player death — RESOLVE entry | §2.1 Tonal Language; §2.2 Core Motifs; §2.3 Chord Progressions; §5.3 Stinger System |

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
  | `music/combat/perc-sparse` | `aihell-combat-perc-sparse` | 32323 | Density-variant noise percussion (sparse quarter-note hits) | 8 bars at 160 BPM = 12 s |
  | `music/combat/perc-dense` | `aihell-combat-perc-dense` | 32324 | Density-variant noise percussion (dense 16th-note hits) | 8 bars at 160 BPM = 12 s |
  | `music/combat/arp-slow` | `aihell-combat-arp-slow` | 32325 | Density-variant triangle arpeggio (slow 8th-note rate) | 8 bars at 160 BPM = 12 s |
  | `music/combat/arp-fast` | `aihell-combat-arp-fast` | 32326 | Density-variant triangle arpeggio (fast 16th-note rate) | 8 bars at 160 BPM = 12 s |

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

## Implemented slice — boss and low-health tension

**Work item:** AH-0MVMH3H0D0083NQT (parent AH-0MVKXT7O70061FXU). This slice
adds the boss encounter and low-health tension states, their baked stems and
the §5.3 stinger system, all driven through the shared combat core.

- **Baked stems.** Declared in the shared manifest
  ([`audio/toneforge/manifest.json`](../../audio/toneforge/manifest.json)) and
  baked deterministically into `public/audio/music/` (44.1 kHz mono 16-bit
  WAV, E Phrygian Dominant, 160 BPM, silent loop seam):

  | Stem id | Recipe | Seed | Role | Loop |
  |---------|--------|------|------|------|
  | `music/boss/progression` | `aihell-boss-progression` | 32314 | Boss progression E–C–D–F–E bed (triangle arp, sine bass, low square brass) | 10 bars = 15 s |
  | `music/boss/extension` | `aihell-boss-extension` | 32315 | Extended combat progression E–F–G♯–F–E–D–C–D (phase 2+) | 16 bars = 24 s |
  | `music/escalation/tension` | `aihell-escalation-tension` | 32316 | Low-health tension stem: Survival Pulse fragment (G♯–A–G♯–F–E) sub-lead + brass stabs over an E pedal | 16 bars = 24 s |

  `src/audio/music/stemManifest.ts` exposes `BOSS_PROGRESSION_STEM`,
  `BOSS_EXTENSION_STEM`, `ESCALATION_TENSION_STEM`, `BOSS_STEMS` and the
  stinger views (`STINGER_STEMS`, `stingerStemEntry`, `stingerStemUrl`).

- **Boss and low-health state machine.** `src/audio/music/musicStateMachine.ts`
  extends the playback states with `ESCALATION` (the contract's low-health
  tension state), `BOSS` and `RESOLVE`. Every stem-level transition still
  commits only on the next **bar boundary** of the shared beat clock, while
  `ALLOWED_PLAYBACK_TRANSITIONS` projects the §5.2 matrix onto the playback
  states: undocumented requests (such as `ESCALATION → MENU_ATTRACT`, forbidden
  by the §4 `no-direct-escalation-ambient` rule) are **rejected** and leave the
  machine untouched. The §5.2 `escalation-engaged` **4-bar ENGAGED hold** is
  enforced by deferring any downward request to the hold end (itself a bar
  boundary), and `reset()` returns the machine to `SILENT` with no pending
  transition or hold. `src/audio/music/transitionMatrix.ts` validates the
  chapter's matrix rows (including the `ANY`/`DUCKED` wildcards) as a pure
  predicate.

- **Per-state stem stacks and §4 targets.** `MusicPlayer` selects the stack
  for the committed playback state and reads each voice's gain from the
  contract's §4 table via `layerTargetDb(contractState, layer)`:

  | Playback state | Contract state | Stems (layer) | Layer targets |
  |----------------|----------------|---------------|---------------|
  | `WAVE_COMBAT` | `ENGAGED` | Motif A (lead), Motif B (arp), combat progression (bass) | −6 / −9 / −3 dB |
  | `ESCALATION` | `ESCALATION` | combat stack + tension stem (subLead) | −4 / −7 / −1 / −10 dB |
  | `BOSS` (phase 1) | `BOSS` | boss progression (bass), Motif B (arp) | 0 / −6 dB |
  | `BOSS` (phase 2+) | `BOSS` | boss stacks + boss extension (brass) | 0 / −6 / −4 dB |
  | `RESOLVE` | `RESOLVE` | ambient bed (run-end slice wires the cue) | §4 RESOLVE |

  `setBossPhase(phase)` re-layers the BOSS stack on the next update so the
  boss track extends with the documented progression for later phases without
  leaving the BOSS state.

- **Stinger system (§5.3).** `src/audio/music/stingers.ts` implements the
  deterministic `StingerScheduler` bound to the shared beat clock, and
  `MusicPlayer.playStinger(id)` plays the baked one-shot over the score
  (`loop = false`) **without changing the underlying playback state**:

  | Stinger id | Baked asset | Seed | Duration | Trigger |
  |------------|-------------|------|----------|---------|
  | `wave-incoming` | `aihell-stinger-wave-incoming` | 32317 | 1 bar = 1.5 s | Wave spawn, once per wave |
  | `boss-arrival` | `aihell-stinger-boss-arrival` | 32318 | 2 bars = 3 s | Boss spawn, immediate cut-in |
  | `boss-phase-shift` | `aihell-stinger-boss-phase-shift` | 32319 | 1 bar = 1.5 s | Boss phase transition |
  | `last-life` | `aihell-stinger-last-life` | 32320 | 1.5 s | First frame at 1 life |

  Every stinger file carries the §6.4 250 ms silent tail. Scheduling follows
  the chapter rules: `boss-arrival` is the only immediate cut-in (no bar or
  beat wait); every other stinger quantises to the next **16th-note tick** of
  the shared beat clock (187.5 ms at 80 BPM, matching the explosion-accent
  grid), never bar-boundary-only. A **2000 ms suppression window** follows any
  fire (no stacking), coincident triggers resolve by the priority order (Boss
  Arrival > Defeat > Victory > Boss Phase Shift > Last Life > Wave Incoming),
  and an in-flight ≥ 500 ms advance cue delays a stinger to the next beat.
  `victory` and `defeat` one-shots and the RESOLVE wiring ship in the
  run-end coda slice (AH-0MVMH3MP20008CZ8), documented below.

- **Shared driver and parity.** `src/scenes/core/combatMusicDriver.ts` adds
  `onBossStart`, `onBossPhaseShift(phase)` and `onPlayerLives(lives)`;
  `CombatCoreScene` exposes the shared hooks `notifyBossSpawnForMusic()`,
  `notifyBossPhaseShiftForMusic(phase)` and `notifyPlayerLivesForMusic(lives)`.
  `PlayScene.spawnBoss` / `_applyBossHit` and `GymBoss.create` / `damageBoss`
  call the same boss hooks; the shared `_collectDrop` `extra_life` path and the
  game's lose-life / checkpoint-restore seams call the same lives hook. Crossing
  into low health (`Lives ≤ 1`, §4 ESCALATION trigger) requests `ESCALATION`
  and fires `last-life` once per life loss; restoring a life returns to the
  underlying combat state (`WAVE_COMBAT` or `BOSS`). On a gym boss spawn the
  coincident Wave Incoming trigger loses the priority contest to Boss Arrival,
  so Wave Incoming never plays over the boss intro.

Guard tests: `src/audio/music/musicStateMachine.transitions.test.ts` (every
§5.2 matrix row, BOSS/ESCALATION/RESOLVE bar-boundary transitions, invalid
transitions, the 4-bar hold and reset paths),
`src/audio/music/stingers.test.ts` (cut-in, 16th-tick quantisation, 2 s
suppression, priority, advance-cue delay, one-shot),
`src/audio/music/bossStemManifest.test.ts` (manifest, checksums, loop seams,
Phrygian pitches, boss progression roots, tension motif, stinger silent tail),
`src/audio/music/musicPlayer.boss.test.ts` (BOSS/ESCALATION stacks and layer
targets, phase extension, stinger playback over the unchanged state, invalid
request rejection, reset) and `src/scenes/bossMusic.parity.test.ts` (PlayScene
and gyms drive identical boss/low-health/stinger behaviour through the shared
core).

## Implemented slice — run-end coda and accessibility controls

**Work item:** AH-0MVMH3MP20008CZ8 (parent AH-0MVKXT7O70061FXU). This final
slice closes the player-facing music lifecycle and documents the chapter §8
accessibility guarantees.

- **Baked run-end stingers.** Victory and defeat are declared in the shared
  manifest ([`audio/toneforge/manifest.json`](../../audio/toneforge/manifest.json))
  and baked deterministically into `public/audio/music/` like the earlier
  §5.3 stingers (44.1 kHz mono 16-bit WAV, one-shot, 250 ms silent tail,
  checksummed):

  | Stinger id | Recipe | Seed | Bars / tempo | Length | Content |
  |------------|--------|------|--------------|--------|---------|
  | `music/stingers/victory` | `aihell-stinger-victory` | 32321 | 4 bars at 80 BPM | 12 s | Square lead resolves Incoming Wave upward (E–F–G♯–F–E–D → E–G♯–B–E) over a C–D–E triangle arpeggio, landing on a sustained E |
  | `music/stingers/defeat` | `aihell-stinger-defeat` | 32322 | 2 bars at 80 BPM | 6 s | Pitch-falling bass glissando E → A, one square-lead D–C fragment and a fading drone |

  `src/audio/music/stemManifest.ts` exposes both through `STINGER_STEM_IDS`,
  `stingerStemEntry` and `stingerStemUrl`.
- **RESOLVE run-end wiring.** The shared `CombatMusicDriver.onRunEnd(won)`
  hook (called from `CombatCoreScene.notifyRunEndForMusic(won)`) requests the
  `RESOLVE` playback state and fires the terminal `victory` (won) or `defeat`
  (lost) stinger; both cues **bypass the 2-second stacking window** so a
  `boss-phase-shift` or `last-life` stinger fired moments earlier cannot
  swallow the run's final cue. On defeat the player first applies the §4
  **death duck** (−18 dB for 500 ms, `applyDeathDuck()`), then the RESOLVE
  ambient bed fades in. When `RESOLVE` commits at the shared bar boundary the
  combat voices are stopped and only the ambient Lydian bed remains
  (`isAmbientState` covers `RESOLVE`; `getCombatLayerTargets()` is empty).
  `PlayScene` calls the hook at the boss-death frame (`_applyBossHit`) and at
  `_finishRun` (idempotent per driver), so both the victory hold and every
  defeat/hex run end resolve exactly once. `GymBoss` calls the identical
  shared hook when its boss is destroyed — one implementation, no per-scene
  copy.
- **Result-screen handoff.** `PlayScene._finishRun` detaches the live player
  from the combat driver (`detachCombatMusicForRunEnd()`) and passes it to
  `GameOverScene`, which adopts it as the active music player, switches it to
  a self-advancing clock and keeps updating the RESOLVE bed / stinger until
  the scene shuts down, where the player is disposed and the active-player
  registration cleared. A standalone `GameOverScene` (no handoff) creates no
  player, preserving the autoplay guard. The shared driver refuses to adopt a
  leftover `RESOLVE` player into a fresh run; only menu/attract players are
  adopted on the menu → game handoff.

### Accessibility controls (chapter §8, GDD §7.3, parent AC5)

- **Independent Music and SFX volume + mute.** `SettingsRecord` carries
  `musicVolume` (default 0.7, chapter §8 Music default), `musicMuted`
  (default `false`), `sfxVolume` and `sfxMuted`. Music routes through its own
  gain node to the `AudioContext.destination`; SFX use the separate master
  gain, so muting or lowering music never affects SFX, countdown ticks or
  telegraph cues, and vice versa. **Music: Off** (`musicMuted`) is equivalent
  to music volume 0 while preserving the stored volume. All four fields are
  persisted in `ai_hell_settings`, applied live through the Settings screen
  (Music Volume slider, Music ON/MUTED row) and restored across reload.
- **Reduced-range option.** `SettingsRecord.reducedRange` (default `false`)
  is persisted and edited from the Settings screen's
  `Reduced-range audio: ON/OFF` row (keyboard-focusable, applied live). When
  enabled, the music bus is routed through a Web Audio `highshelf` biquad
  filter at **2500 Hz / −12 dB**
  (`REDUCED_RANGE_HIGH_SHELF_HZ` / `REDUCED_RANGE_HIGH_SHELF_DB` in
  `src/audio/music/mixing.ts`), lowering the noise-percussion and
  shimmer-arpeggio high-frequency content for listeners sensitive to bright,
  harsh material. It operates downstream of the independent volume/mute gain
  and never touches SFX; when disabled the bus connects straight to the
  destination as before.
- **No sudden level spikes.** Every one-shot stinger voice passes through a
  shared −3 dB headroom trim (`STINGER_GAIN_DB`), keeping stinger loudness
  within the §8 "never more than 6 dB over the mix" guideline.
- **Autoplay discipline.** No music is fetched, decoded or played before a
  user gesture (`MusicPlayer.unlock()` records the gesture and resumes a
  suspended `AudioContext`); `RESOLVE`/run-end cues ride the same already
  unlocked player. A standalone result screen starts no audio.
- **Visual companions / no audio-only information.** Every musical event has
  its gameplay visual (wave banner, boss entrance and health bar, phase
  colour, lives HUD + last-life flash, and the full VICTORY/DEFEAT result
  screen with explicit outcome text); music carries no game-critical
  information.
- **Reset to defaults.** `resetSettings()` and the Settings screen's Reset to
  defaults restore `musicVolume` 0.7, `musicMuted` false, `reducedRange`
  false, SFX defaults, bindings, dev telemetry sharing and control scheme
  (telemetry consent stays in its own store and is untouched).

Guard tests: `src/audio/music/runEndCoda.test.ts` (RESOLVE transition and
combat-layer stop, victory/defeat cues and suppression bypass, death duck,
reduced-range filter graph/toggle, stinger headroom trim),
`src/scenes/runEndMusic.parity.test.ts` (PlayScene defeat/victory and GymBoss
all drive the shared run-end hook; GameOver handoff/disposal; standalone
GameOver stays silent), `src/scenes/SettingsScene.accessibility.test.ts`
(reduced-range toggle/keyboard/persistence/live application, reset to
defaults), `src/core/settingsStore.music.test.ts` (defaults, legacy/corrupt
coercion, persistence and reset) and `src/audio/music/bossStemManifest.test.ts`
(manifest declarations, checksums and 250 ms silent tails for all six
stingers).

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
| `EnemyDensity` | 0.0 → 1.0, continuous | Live enemy count ÷ the active wave's enemy budget, clamped (0 when no budget) | ESCALATION trigger; noise-percussion density; arpeggio note rate | §6.3 Parameter Mapping Table |
| `BossPhase` | 0 (no boss) → 4 | Boss state machine | Boss progression selection (combat extension vs boss chromatic); Boss Phase Shift stinger; brass level | §6.3 Parameter Mapping Table |
| `BeatPhase` | 0.0 → 1.0, continuous, from the shared 80 BPM beat clock | The shared beat clock (src/utils/beat.ts) | Transition and stinger quantisation (next bar boundary, next 16th-note tick) — the single clock shared with player fire and explosion accents | §6.3 Parameter Mapping Table |
| `MusicDuck` | 0.0 (full level) → 1.0 (ducked), continuous | Choice overlay, pause/blur, death sequence | Music-bus gain offset (0 dB → −12 dB choice/pause, 0 dB → −18 dB death) | §6.3 Parameter Mapping Table |

### Live battle-signal seam

`EnemyDensity`, `WaveProgress` and `LivesRemaining` are derived in one place —
the pure `deriveCombatMusicParameters` in
[`src/scenes/core/musicParameters.ts`](../../src/scenes/core/musicParameters.ts) —
and published per tick by the shared `CombatCoreScene.publishCombatMusicParameters`
seam to `CombatMusicDriver` (readable through `getLatestSample()`, reset on a
fresh run). Scenes supply only raw state through the core hooks, so no scene
derives the parameters itself (gym↔game parity).

The live action-intensity sample rides on the same publication. Both
`RunTelemetry` and the music path construct the shared
`ActionIntensityMonitor` ([`src/scenes/core/actionIntensityMonitor.ts`](../../src/scenes/core/actionIntensityMonitor.ts)),
so the sample exists even when the telemetry recorder is disabled (the
production default). Documented fallbacks: no wave budget reports calm
`EnemyDensity` 0; no wave duration (or no running wave clock) reports
`WaveProgress` 0.

The §6.3 `EnemyDensity` density variants are baked as four 8-bar 160 BPM
stems in the combat family — sparse/dense noise percussion
(`music/combat/perc-sparse`, `music/combat/perc-dense`) and slow/fast triangle
arpeggio (`music/combat/arp-slow`, `music/combat/arp-fast`) — exported from
`src/audio/music/stemManifest.ts` as `VARIATION_STEMS` (plus
`PERCUSSION_DENSITY_STEMS` and `ARPEGGIO_RATE_STEMS` for the two tiers).

## Intensity-driven variation (AH-0MY90LU7O003E7O9)

The shipped variation layer turns the live battle signals into a seeded,
bar-indexed arrangement timeline — **density, not melody change**
([AUDIO_DESIGN_CHAPTER.md](../AUDIO_DESIGN_CHAPTER.md) §7.1) — and is the
shipped realisation of the §6.3 Parameter Mapping Table for `EnemyDensity`,
`WaveProgress` and `LivesRemaining`. Tracked by AH-0MY90LU7O003E7O9 under the
parent epic *Music needs variety* (AH-0MY8V8FZ7008YN1G).

### Live signal → scheduler → player wiring

1. **Live signal.** The shared `CombatCoreScene`
   ([`src/scenes/core/CombatCoreScene.ts`](../../src/scenes/core/CombatCoreScene.ts))
   derives the §6.3 combat parameters in the one pure place
   ([`src/scenes/core/musicParameters.ts`](../../src/scenes/core/musicParameters.ts),
   `deriveCombatMusicParameters`) and publishes them per tick — with the live
   action-intensity sample from the shared
   [`ActionIntensityMonitor`](../../src/scenes/core/actionIntensityMonitor.ts)
   — through `publishCombatMusicParameters` to the shared
   [`CombatMusicDriver`](../../src/scenes/core/combatMusicDriver.ts)
   (`getLatestSample()`). There is no second instrumentation path, and no
   scene derives or schedules variation itself (gym↔game parity —
   [docs/GYM_PARITY.md](../GYM_PARITY.md), *Combat-music variation parity*).
2. **Scheduler.** `CombatMusicDriver` turns each published sample into
   per-bar scheduler inputs and builds the seeded arrangement timeline with
   the pure scheduler `buildVariationSchedule`
   ([`src/audio/music/variationScheduler.ts`](../../src/audio/music/variationScheduler.ts)),
   projecting a `VARIATION_LOOKAHEAD_BARS` (8) bar window ahead of the live
   signal. Each bar decides: layer gain trims (the §4 `levelDb` ceiling
   trimmed down by a seeded 1 dB-step amount), layer activation (non-core
   layers can drop), the percussion density tier, the arpeggio note-rate tier
   and phrase rests. Every decision is checked against the invariant harness
   ([`src/audio/music/variationInvariants.ts`](../../src/audio/music/variationInvariants.ts)):
   only stems legal for the committed mix state, §4 gain ceilings (trims only
   go down), the 4-bar ENGAGED hold, and bar-boundary commits on the shared
   beat clock. The drive is a clamped blend dominated by `EnemyDensity` —
   `0.55·intensity + 0.35·EnemyDensity + 0.07·WaveProgress + 0.03·(1 −
   LivesRemaining/3)` (`variationDrive`) — and the density tiers are a pure
   monotone function of it: percussion `sparse` → `dense` at drive 0.4
   (`PERC_DENSE_THRESHOLD`), arpeggio `slow` (8ths) → `fast` (16ths) at 0.6
   (`ARP_FAST_THRESHOLD`).
3. **Player.** `MusicPlayer.setVariationSchedule`
   ([`src/audio/music/musicPlayer.ts`](../../src/audio/music/musicPlayer.ts))
   adopts the timeline and applies each bar exactly at its bar-boundary time
   `anchorMs + barIndex × barPeriodMs(bpm)` on the shared beat clock
   ([`src/utils/beat.ts`](../../src/utils/beat.ts)) — never mid-bar: bars
   that already elapsed at adoption are skipped, and every target is clamped
   to the committed mix state's §4 ceiling (`clampLayerTargetDb`,
   [`src/audio/music/mixing.ts`](../../src/audio/music/mixing.ts)). Applied
   bars are inspectable through `getAppliedVariationBars()`.

Anti-repetition: the scheduler guarantees every adjacent-bar pair of
arrangement signatures is unique across the timeline, so no window of two or
more bars repeats within a session (frozen ENGAGED-hold bars are exempt by
design).

### Seeded determinism

The timeline is built from one deterministic seed — `DEFAULT_VARIATION_SEED`
(20270101) in `CombatMusicDriver`, overridable per driver or in tests — and a
seeded PRNG (mulberry32) inside the scheduler. No wall-clock time and no
ambient randomness: **the same seed over the same published signal sequence
replays an identical arrangement timeline; a different seed changes the
trims, layer activation and rest placement but never the density tiers** (the
tiers are a pure function of the drive). A captured run therefore reproduces
the same music decisions.

### New variation stems (manifest ids)

The §6.3 `EnemyDensity` density variants are four baked 8-bar 160 BPM stems
in the combat family, bound to the scheduler's tiers:

| Manifest id | Layer | Tier bound | Selector |
|-------------|-------|------------|----------|
| `music/combat/perc-sparse` | `perc` | percussion `sparse` | `PERCUSSION_DENSITY_STEMS` |
| `music/combat/perc-dense` | `perc` | percussion `dense` | `PERCUSSION_DENSITY_STEMS` |
| `music/combat/arp-slow` | `arp` | arpeggio `slow` (8ths) | `ARPEGGIO_RATE_STEMS` |
| `music/combat/arp-fast` | `arp` | arpeggio `fast` (16ths) | `ARPEGGIO_RATE_STEMS` |

All four are exported from
[`src/audio/music/stemManifest.ts`](../../src/audio/music/stemManifest.ts) as
`VARIATION_STEMS` (plus the two tier maps `PERCUSSION_DENSITY_STEMS` and
`ARPEGGIO_RATE_STEMS`), declared in `audio/toneforge/manifest.json` and baked
through the ToneForge recipe → `scripts/build-audio.mjs` pipeline within the
§6.5 budget (measurements above).

### Traceability

| Concern | Reference |
|---------|-----------|
| Documentation and traceability (this section) | AH-0MY90LU7O003E7O9 |
| Parent epic *Music needs variety* | AH-0MY8V8FZ7008YN1G |
| Live battle-signal seam (§6.3 parameters) | AH-0MY90LR3S002N3FK |
| Density-variant stems | AH-0MY90LRQC001SUCP |
| Seeded deterministic scheduler | AH-0MY90LSBP002PSVZ |
| Player applies bar-boundary variation | AH-0MY90LSX4003YZYM |
| Gym↔game parity of driving variation | AH-0MY90LTJU0041AMM |
| Chapter §4 Dynamic Mixing Rules | layer targets, dB ceilings, duck tiers |
| Chapter §6.3 Parameter Mapping Table | `EnemyDensity`, `WaveProgress`, `LivesRemaining` wiring |
| Chapter §6.5 Audio Budget Table | stem-count and compressed-size budget |
| Chapter §7.1 | density, not melody change |

## Audio budget (§6.5)

The chapter's [§6.5 Audio Budget Table](../AUDIO_DESIGN_CHAPTER.md) is encoded
as pure typed data in
[`src/audio/music/budget.ts`](../../src/audio/music/budget.ts) — no
`AudioContext`, no timing, no filesystem — and enforced by
[`src/audio/music/budget.test.ts`](../../src/audio/music/budget.test.ts), which
diffs the encoded limits against the chapter table, measures the shipped stem
set and the baked WAVs, and fails loudly if any recorded number below drifts
from the module's own output.

Music polyphony is the number of §4 layers actually sounding in the widest mix
state plus one stinger voice (§5.3 forbids stacking, so a 2000 ms suppression
window follows any fire). The platform voice ceiling also covers sound effects,
which are capped independently by `MAX_CONCURRENT_CUE_VOICES`
([`src/audio/cueVoiceLimiter.ts`](../../src/audio/cueVoiceLimiter.ts)).
Compressed sizes are estimated at the chapter's 128 kbps Vorbis delivery
bitrate from each stem's manifest duration; the baked WAV byte counts are the
shipped 44.1 kHz / 24-bit build inputs (§6.4).

### Budget limits (§6.5)

| Target | Platform | Max simultaneous voices | Music stems | Ambience layers | Compressed asset budget (MB) | Streamed on demand |
|--------|----------|-------------------------|-------------|-----------------|------------------------------|--------------------|
| `windows-desktop` | Windows desktop (primary target) | 32 | 8 | 2 | 6–10 | no |
| `desktop-browser` | Desktop browser (Chrome/Edge) | 24 | 8 | 2 | 6–10 | yes |
| `low-power-laptop` | Low-power laptop / integrated GPU | 16 | 5 | 1 | 4–6 | no |

The low-power row collapses the full ensemble — "BOSS collapses to bass, lead,
arp, percussion and one intensity stem" — onto the five layers `bass`, `lead`,
`arp`, `perc` and `subLead`, and suppresses the `shimmer` ambience layer so the
Menu Drone is the only ambience left.

### Measurements — shipped build

Measured from the shipped stem manifest (`audio/toneforge/manifest.json`) and
the baked WAVs in `public/audio/music`.

| Target | Widest mix state | Music stems | Music stem layers | Ambience layers | Music voices | Largest family | Largest family (MB) | Verdict |
|--------|------------------|-------------|-------------------|-----------------|--------------|----------------|---------------------|---------|
| `windows-desktop` | ESCALATION | 6 | bass; lead; arp; perc; subLead; brass | drone | 8 | Combat (wave + escalation) | 2.30 | within budget |
| `desktop-browser` | ESCALATION | 6 | bass; lead; arp; perc; subLead; brass | drone | 8 | Combat (wave + escalation) | 2.30 | within budget |
| `low-power-laptop` | ESCALATION | 5 | bass; lead; arp; perc; subLead | drone | 7 | Combat (wave + escalation) | 2.30 | within budget |

Every supported target sits inside its ceilings with wide margin: the widest
mix state (ESCALATION, seven §4 layers) is six music stems against a budget of
eight on the full platforms and five on low power after the documented
collapse, and the largest stem family (combat, 144 s of audio) is 2.30 MB
compressed against the 6 MB low-power ceiling.

### Baked stem measurements

| Stem | Family | Bars | BPM | Loop | Duration (s) | Baked WAV (bytes) | 128 kbps Vorbis (MB) |
|------|--------|------|-----|------|--------------|-------------------|----------------------|
| `music/menu/star-drift` | Ambient (menu / attract) | 16 | 80 | loop | 48 | 4233644 | 0.768 |
| `music/combat/motif-a` | Combat (wave + escalation) | 16 | 160 | loop | 24 | 2116844 | 0.384 |
| `music/combat/motif-b` | Combat (wave + escalation) | 16 | 160 | loop | 24 | 2116844 | 0.384 |
| `music/combat/progression` | Combat (wave + escalation) | 16 | 160 | loop | 24 | 2116844 | 0.384 |
| `music/combat/perc-sparse` | Combat (wave + escalation) | 8 | 160 | loop | 12 | 1058444 | 0.192 |
| `music/combat/perc-dense` | Combat (wave + escalation) | 8 | 160 | loop | 12 | 1058444 | 0.192 |
| `music/combat/arp-slow` | Combat (wave + escalation) | 8 | 160 | loop | 12 | 1058444 | 0.192 |
| `music/combat/arp-fast` | Combat (wave + escalation) | 8 | 160 | loop | 12 | 1058444 | 0.192 |
| `music/boss/progression` | Boss | 10 | 160 | loop | 15 | 1323044 | 0.240 |
| `music/boss/extension` | Boss | 16 | 160 | loop | 24 | 2116844 | 0.384 |
| `music/escalation/tension` | Combat (wave + escalation) | 16 | 160 | loop | 24 | 2116844 | 0.384 |
| `music/stingers/wave-incoming` | Stingers | 1 | 160 | one-shot | 1.5 | 132344 | 0.024 |
| `music/stingers/boss-arrival` | Stingers | 2 | 160 | one-shot | 3 | 264644 | 0.048 |
| `music/stingers/boss-phase-shift` | Stingers | 1 | 160 | one-shot | 1.5 | 132344 | 0.024 |
| `music/stingers/last-life` | Stingers | 1 | 160 | one-shot | 1.5 | 132344 | 0.024 |
| `music/stingers/victory` | Stingers | 4 | 80 | one-shot | 12 | 1058444 | 0.192 |
| `music/stingers/defeat` | Stingers | 2 | 80 | one-shot | 6 | 529244 | 0.096 |
