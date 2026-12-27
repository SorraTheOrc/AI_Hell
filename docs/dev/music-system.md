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
