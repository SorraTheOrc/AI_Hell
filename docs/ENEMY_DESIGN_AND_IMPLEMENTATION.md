# Enemy Design and Implementation

This document is the **authoritative guide for implementing enemy gym scenes and
enemy entities** in AI_Hell. It maps the enemy design from the Game Design
Document (GDD §4.x) to concrete implementation rules, and documents the shared
**core gym formation-scene library** so every enemy gym scene is a thin,
focused scene class instead of a copy of the same ~200-line boilerplate.

Audience: **AI agents and developers implementing AI_Hell** — especially the
E4 Phaser, E5 Swarm and Boss gym scene work items, and any future enemy.

---

## 1. Enemy catalog (GDD §4.1 / §4.3)

| ID | Name | Movement | Attack | GDD | Behaviour | Appearance | Fires (L1–3 → L4+) |
|----|------|----------|--------|-----|-----------|------------|---------------------|
| E1 | Scout | `formation` | `projectile` | §4.1 | **Free** unique `diagonal-run` shape anchored at spawn: constant-speed diagonal crossing (120 px/s at π/4) reflecting inside a ±120 px × ±80 px travel box, no return to a formation slot — the shared movement path (AH-0MYAIN24X003UT2E), superseding the local 2 px wiggle | Small angular chevron, neon green | none → aimed **accelerating** pellet (the shared `accelerate` bullet movement component, capped at 170 px/s; AH-0MXCCKK16008EMUC) |
| E2 | Diver | `diver` | `projectile` | §4.1 | Diagonal parabolic dive toward the player's position snapshotted at dive start (both x and y follow the quadratic bezier arc — no x-lock; AH-0MTGBOKLC006N8UX), traversed at a **fixed, data-driven speed** (the `diveSpeed` column, **320 px/s** default) so the **dive duration is proportional to the arc length** — a close dive (arc ≈ 130 px) finishes in ≈ 0.41 s, a mid dive (≈ 243 px) in ≈ 0.76 s and a full-height dive (≈ 399 px) in ≈ 1.25 s, with a **≈ 0.15 s minimum-duration floor** (`MIN_DIVE_DURATION`) so a dive started on top of the player never teleports (AH-0MW0TY1AY003TDFC), then the Diver group re-forms around the attack end: when the pause ends the Diver-group origin re-bases so the Diver's slot coincides with its attack end; only the Diver group moves (the Divers glide to their new slots) while every non-Diver enemy stays put (no return glide, no formation hold; AH-0MUAYB957002EMYV, AH-0MUL15N63003PUDB) | Medium razor-shard body, neon yellow; deployed mines are spiked hazard bodies (`mine` primitive) with a warning-yellow rim/core (dim arming blink → bright armed pulse) | none → telegraphed **minefield** (AH-0MXCCKHYY004C4PR); the registered `spread` short-burst spread (3–5) remains selectable via `weaponId` |
| E3 | Tank | `formation` | `projectile` | §4.1 | **Free** unique `vertical-patrol` shape anchored at spawn: purely vertical oscillation (48 px amplitude at 2 rad/s) that keeps its column and never returns to a formation slot (AH-0MYAIN24X003UT2E), replacing the old local `tank-hold-move` default (kept registered for an explicit `movementId`) | Large hexagonal/blocky, neon | none → **rotating/spiral** radial burst (10 shots; each volley advances the ring phase by `RADIAL_RING_ROTATION_STEP_RAD`, AH-0MXCCKK16008EMUC) |
| E4 | Phaser | `formation` | `projectile` | §4.1 (L5) | **Free** unique `circular-orbit` shape anchored at spawn: a continuous constant-radius 40 px orbit at 4 rad/s with no return to a formation slot (AH-0MYAIN24X003UT2E), layered over the retained orbital ring; predictable firing cycles, group members take distinct, evenly spaced phases (`phase_i = i × 2π / N`) on one ring, and spawn from the wormhole straight onto the live orbital slot (AH-0MVEXVME1004SIIS) | Circular ring with central core; laser lane-band charge tell and violet beam column | yes — patterned, telegraphed **laser** beam (2000 ms flashing, growing lane-band charge tell, 12 px beam / 16 px corridor half-width, 0.4 s contact dwell, 3-beam per-arena cap; AH-0MXCCKJD8007AVNT, AH-0MYA3MBTV005QEY3); `radial-bullets` stays selectable via `weaponId` |
| E5 | Swarm | `formation` | `projectile` | §4.1 | **Free** unique `spiral` shape anchored at spawn: a tight repeating spiral whose radius winds between 8 px and 32 px at 8 rad/s with no return to a formation slot (AH-0MYAIN24X003UT2E), over the retained `swarm-cluster-drift` weave, with sudden direction changes | Small diamonds, groups | none → **staggered** coordinated burst (3 fanned flecks, 2 × 16th-note steps apart; AH-0MXCCKK16008EMUC) |
| E6 | Asteroid | `roamer` | `contact` | §4.1 | Free-roaming straight-line drift (screen wrap), continuous rotation, splits into two smaller rocks when shot | Jagged procedural neon polygon (grey), 3 size tiers | **never fires** |
| E7 | Harvester | `roamer` | `contact` | §4.1 | Large, slow roaming mineral-seeker: always steers to the nearest live mineral and absorbs it on overlap; holds station with no mineral; **5 HP**; rare Levels 4–5 roaming spawn (wave-accounted) | Large violet hexagonal "collector" | **never fires** |
| N1 | Swooper (`swooper`) | `formation` | `projectile` | §4.1 | Net-new Galaxian-style swooper (**AH-0MXCE2GCY007CE69**): `rect` formation whose unique **tethered** shape is the shared **`swoop`** movement path alone — every 2.2 s idle gap each member breaks away on a 1.1 s curved sortie (90 px lateral / 36 px vertical peaks) that returns exactly to its slot and mirrors side on the next sortie | Swept-wing "hawk" silhouette, turquoise (`0x00e5c0`), white cockpit core | none → aimed shot |
| N2 | Sine Waver (`sine-waver`) | `formation` | `projectile` | §4.1 | Net-new R-Type-style sine waver (**AH-0MYAIN24X003UT2E**): `rect` formation whose unique **free** shape is the shared **`diagonal-wave`** movement path alone — diagonal travel (120 px/s at π/7) with a faster perpendicular weave (18 px at 6 rad/s) in a reflecting travel box, anchored at spawn with no slot return | Forward-pointing dart with swept delta wings and inner fuselage spine, violet-indigo (`0x8a6cff`), white core | none → aimed shot |
| N3 | Looper (`looper`) | `formation` | `projectile` | §4.1 | Net-new looping figure-eight flyer (**AH-0MXCE2HH9004ZEHJ**): `rect` formation whose unique **tethered** shape is the shared **`loop`** movement path alone, running continuously — a 2.6 s figure-eight with 64 px lateral radius and ±24 px vertical excursion (`radiusY = 48`), returning exactly to its slot on every cycle and seeded per entity | Figure-eight (infinity) twin-lobe silhouette with bright crossing core, neon rose (`0xff5fa2`) | none → aimed shot |
| Boss | The Central AI | `formation` | `projectile` | §4.3 | 4 attack phases, 50 hits per phase (200 total; 4-phase screen-fixed bar), figure-of-eight movement, per-hit SFX/VFX | Large neon geometric structure with core | complex patterns per phase |

**Diver drops the minefield (AH-0MXCCKHYY004C4PR).** The shipped `diver`
CSV row carries `weaponId: minefield` (a configuration-only selection through
the weapon registry); the `spread` weapon stays registered and selectable. The
deployed mines, their visual identity, the ≥ 500 ms telegraph and the
shared detonation branch are documented in §8.7 and §2.11.

**Raider fires the seeker (AH-0MXCCKIO3004O9HA).** The shipped `raider` CSV
row carries `weaponId: seeker` (likewise a configuration-only selection); the
`aimed` weapon (and the raider's `dart` shot identity) stays registered and
selectable via `weaponId`. The bounded-turn homing missile, its visual identity,
the ≥ 500 ms launch tell and the concurrency caps are documented in §8.7 and
§2.11.

**Phaser fires the laser (AH-0MXCCKJD8007AVNT).** The shipped `phaser` CSV
row carries `weaponId: laser` (a configuration-only selection through the
weapon registry); the `radial-bullets` weapon stays registered and selectable.
The laser charges a 2000 ms high-contrast lane-band telegraph (drawn along the
exact lethal corridor: a 12 px beam, 16 px capsule half-width with the
player's 10 px hull; the band flashes at an accelerating rate from every
0.5 s and grows from 4 px to the lethal 12 px width), then fires a
bounded-duration straight beam/hitscan hazard that must stay in contact with
the ship for 0.4 s before damage lands, through the shared `enemyBeamHazard`
layer, with at most 3 beams charging or live at once per arena (extra Phasers
defer deterministically to the next free slot, AH-0MYA3MBTV005QEY3). The beam's source tracks the firing
Phaser's live position while its destination endpoint stays fixed at the aim
point locked at activation — a telegraphed threat the player
dodges by stepping out of the line, distinct from the player's amber mining
laser and the Capturer's magenta tractor beam. The weapon, its identity,
telegraph, balance numbers and gym coverage are documented in §8.7 and §2.11.

**Existing-weapon variety pass (AH-0MXCCKK16008EMUC).** Three shipped
firing archetypes gained a deliberate behavioural change through the shared
weapon layer: **Scout** fires an accelerating pellet (`accelerate` bullet
movement component, launch heading preserved, speed ramps to the bounded
170 px/s ceiling), **Tank** radii spiral (each successive volley rotates the
ring by `RADIAL_RING_ROTATION_STEP_RAD = π/8`, the first volley keeping phase
0), and **Swarm** coordinates a **staggered** burst (the shipped CSV row
authors `burstCount: 3`, `shotProbability: 0.15`, `fireInterval: 1500 ms`; the
flecks leave 2 × 16th-note steps apart — `COORDINATED_STAGGER_MS = 375 ms` —
fanned ±0.12 rad around the aim line with one probability roll per volley, a
5-fleck hard cap). The march block and unknown/custom keys keep the historical
straight aimed shot. Every runtime CSV enemy `fireInterval` is an exact
multiple of the shared 16th-note lattice (187.5 ms at 80 BPM); the
catalogue-wide guard is `src/data/enemyCadenceLattice.test.ts`.

**Movement-path vocabulary (epics AH-0MXBYRJ1G005YWRW, AH-0MYA3O5SQ00179KN).** The shared seam now has two tiers: five **free** structural shapes anchored at spawn (`diagonal-run`, `vertical-patrol`, `spiral`, `circular-orbit`, `diagonal-wave`) and the six **tethered** legacy paths (`weave`, `swoop`, `loop`, `strafe`, `bounce`, `slot-swap`) that layer on the retained global `driftX` base. Every in-scope archetype owns one unique shape: **Scout** (free `diagonal-run`), **Tank** (free `vertical-patrol`), **Phaser** (free `circular-orbit` over its orbital ring), **Swarm** (free `spiral` over its cluster drift), **Sine Waver** (free `diagonal-wave`), **Swooper** (tethered `swoop`), **Looper** (tethered `loop`), and the classic **march** block (tethered grid-stepping descent, `MARCH_PATH_ID`). `weave`, `strafe`, `bounce` and `slot-swap` stay registered for explicit configs. The net-new archetypes are catalogued below as N1–N3. The pure seam, exact parameters and per-archetype gym scenes are in §2.9 and [`docs/GYM_PARITY.md`](./GYM_PARITY.md#shared-movement-path-seam-ah-0mxce29y80029adh).

Regular-enemy health is **data-driven** (`EnemyConfig.health`, default **1**):
E1–E6 are 1 HP (one bullet destroys them) and E7 Harvester is **5 HP**; the
Boss is multi-hit via its 4-phase bar — **50 hits per phase (200 total)**. All enemies **never collide with each
other** (GDD §2.6) — no collision system is installed in the gym scenes.

### 1.0 Mini-boss roster — ten net-new archetypes (AH-0MVCRBXSS008JSV0)

Beyond the regular-enemy catalogue, every level's **wave 10** is a bespoke
mini-boss built on the reusable `MiniBoss` entity family (epic
AH-0MVCC8XSS007P01Z). Each is a **net-new named archetype** (bringing the
campaign to **30 enemy/mini-boss archetypes**: the 20 regular ones plus these
10), driven by `src/waves/miniBossDesigns.ts` and exercised in `GymMiniBoss`.
Phases map onto the shared Boss pattern implementations (`spread`, `spiral`,
`pulse`, `combined`), so no firing code is duplicated.

| Level | Archetype | Hops | Phases (pattern set) | HP/phase | Minions |
|-------|-----------|------|----------------------|----------|---------|
| 1 | Pulse Warden | 2 | spread → pulse | 12 | — |
| 2 | Coil Sentinel | 2 | spiral → combined | 14 | — |
| 3 | Shard Matron | 3 | pulse → spiral → pulse | 16 | Scouts (phase 1) |
| 4 | Void Herald | 3 | combined → spread → pulse | 18 | — |
| 5 | Ion Tyrant | 3 | spiral → spiral → pulse | 20 | Divers (phase 2) |
| 6 | Cinder Maw | 3 | pulse → combined → spread | 22 | — |
| 7 | Prism Wraith | 3 | spread → pulse → combined | 24 | Scouts (phase 2) |
| 8 | Gravemind | 4 | spiral → combined → spiral → pulse | 26 | — |
| 9 | Star Eater | 4 | combined → pulse → spiral → spread | 28 | Divers (phase 3) |
| 10 | The Hollow King | 4 | spread → spiral → pulse → combined | 32 | Scouts (phase 4) |

Mini-boss health is multi-hit per phase (the shared `MiniBoss` bar); the
mini-boss wave has **no time limit** and gates the level, so the level only
completes on the mini-boss's defeat (parity: `PlayScene` and `GymMiniBoss` read
the same config helper). `docs/Game Design Document.md` §3.3 documents the
design intent; the catalogue is validated by
`src/waves/miniBossDesigns.test.ts`.

### 1.1 Classic arcade research (AH-0MUYAQ6YH0010G52)

When the classic-arcade research epic (AH-0MUYAQ6YH0010G52) was commissioned,
the then-current roster (E1–E7 + Boss) was a self-contained set of seven
archetypes. That research selected eight classic arcade enemy
archetypes for future implementation: Space Invaders, Galaga, Pac-Man Ghosts,
Centipede, Robotron 2084 Horde, Defender Raider, Missile Command Strike, and
Frogger Lane Traffic. Each selected archetype has its own child work item that
implements the full lifecycle (code + tests + gym parity + docs). All eight are
now implemented:

| Archetype | Source game | Config key | Formation / seam | Fires |
|-----------|-------------|------------|------------------|-------|
| Space Invaders | Space Invaders (1978) | `march` | `march` formation (`Scout` body); **tethered** grid-stepping descent | aimed (L4+) |
| Galaga capturer | Galaga (1981) | `capturer` | `Capturer` + capture beam | never |
| Pac-Man ghosts | Pac-Man (1980) | `ghost-chase`, `ghost-ambush`, `ghost-flank`, `ghost-wander` | `Ghost` + ghost steering | never |
| Centipede | Centipede (1981) | `centipede` | `Centipede` + chain model | never |
| Robotron horde | Robotron 2084 (1982) | `grunt` | `Grunt` + grunt steering | never |
| Defender raider | Defender (1981) | `raider` | `Raider` + patrol state machine | telegraphed **seeker** homing missile (L4+, attack run); `aimed` stays selectable via `weaponId` |
| Missile Command strike | Missile Command (1980) | `orbital-strike` | `OrbitalStrike` + strike spawner (non-blocking hazard) | never |
| Frogger lane traffic | Frogger (1981) | `lane-traffic` | `LaneTraffic` + lane-traffic spawner (non-blocking hazard) | never |

The full research catalogue — source game, original behaviour, AI_Hell
adaptation, pipeline fit, difficulty scoring inputs, and gym scenes — is in
[`CLASSIC_ENEMY_RESEARCH.md`](CLASSIC_ENEMY_RESEARCH.md). The "considered but
not selected" section (Joust, Dig Dug, Q*bert, Star Castle) is also recorded
there for future roster expansion.

The **Pac-Man ghost personality pursuers** (AH-0MV01EH2U008XT3Q) are the first
of these to be implemented as a full vertical slice. Four non-firing CSV rows
(`ghost-chase`, `ghost-ambush`, `ghost-flank`, `ghost-wander`) share the pure
`src/scenes/core/ghostSteering.ts` targeting policy and the
`src/entities/Ghost.ts` entity; `src/waves/GhostSpawner.ts` plans the
four-personality group as a tight cluster from one entry point (released
within a single ~90 ms window, AH-0MV9G78DO0053MGK) and `PlayScene` registers
every released ghost with the
`WaveManager`, gated behind a per-wave `ghosts: true` opt-in (so existing wave
data is unchanged). The entity never fires — body contact is the threat — and
its `tryFireNone` dispatch entry keeps it out of the aimed-shot fallback.

The **Centipede linked chain** (AH-0MV01EJ92008ZZ86) is the second delivered
classic archetype and the first that is **not** expressible as a CSV
formation: a coordinated chain of segments is delivered by a dedicated
`src/entities/Centipede.ts` entity (one segment) plus the pure shared model
`src/scenes/core/centipedeChain.ts` and the `src/waves/CentipedeSpawner.ts`
planner. The lead weaves laterally (reversing at the left/right bounds) while
descending, wrapping at the bottom edge; every following segment trails at a
fixed arc-length. Destroying a **middle** segment splits the chain into two
independent sub-chains (lead/tail deaths simply shorten it), and the chain
speeds up monotonically as segments die. Segments **never fire** — body
contact is the threat — its `tryFireNone` dispatch entry keeps it out of the
aimed-shot fallback, and every spawned segment is registered with the
`WaveManager`, gated behind a per-wave `centipede: true` opt-in. The dedicated
`GymCentipede` scene runs the same shared entity/chain code, so the game and
the gym cannot diverge. Because it is not a CSV config it is surfaced as a
dedicated **Centipede** option inside `GymFodderEnemies`'s in-panel enemy
selector (`src/scenes/gym/core/centipedeFormation.ts` owns the single shared
formation config both scenes use), not as a separate ENEMIES row on the gym
index (AH-0MV4ZOIZR0086T66).

The **Robotron 2084 homing horde** (AH-0MV01EKTL001NRE6) is the third
delivered classic archetype and is **partly** a CSV row and partly a new
entity: the horde size, group size, spawn cadence and homing speed are
data-driven (`count`, `hordeGroupSize`, `hordeSpawnInterval`, `driftSpeed` on
the `grunt` row), while the movement lives in the pure shared policy
`src/scenes/core/gruntSteering.ts` and the `src/entities/Grunt.ts` entity. The
pure `src/waves/HordeSpawner.ts` planner releases small groups from the four
arena edges over time and **bounded steering** turns each grunt toward the
live player at a capped turn rate, so it homes in an arc rather than
snap-reversing. Grunts **never fire** — the swarm of bodies, resolved by the
existing enemy-body contact rule, is the whole threat — and the explicit
`tryFireNone` dispatch entry keeps them out of the aimed-shot fallback. Every
spawned grunt is registered with the `WaveManager`, gated behind a per-wave
`horde: true` opt-in, and the existing `GymFodderEnemies` scene runs the same shared
entity/steering code with a live player for gym↔game parity.

The **Defender patrol-and-attack raider** (AH-0MV01EM7U0033W7L) is the fourth
delivered classic archetype. It is a single, fast CSV row (`raider`,
`formationKind: single`) backed by a dedicated `src/entities/Raider.ts` entity
and the pure shared state machine `src/scenes/core/raiderPatrol.ts`: the raider
sweeps the arena in a horizontal patrol (wrapping at the side edges), then
commits to a straight high-speed attack run toward the player position
snapshotted at the commit moment, overshoots, wraps at the first edge and
re-enters patrol, so it can commit repeatedly. The `driftSpeed` column is the
patrol speed; the raider-specific `attackSpeed` and `commitRange` columns tune
the attack run and the commit proximity. The entity fires only during a committed
attack and only when the level's fire rule enables firing, so it never fires in
Levels 1–3; since AH-0MXCCKIO3004O9HA its shipped CSV row selects the
telegraphed `seeker` homing missile (via its thin `tryFireSeeker` attack-run
gate around the shared weapon layer), while the Scout's aimed-shot tell and
`dart` identity remain selectable via `weaponId`. It passes through every other
enemy (GDD §2.6 — no enemy–enemy collision). The existing `GymFodderEnemies`
scene runs the same shared entity/state-machine code with a live player for
gym↔game parity.

The **Missile Command telegraphed orbital strike** (AH-0MV01ENX00055CG1) is the
fifth delivered classic archetype and is a **non-blocking world hazard**
rather than a wave-gating ship. It is a single CSV row (`orbital-strike`,
`formationKind: single`, `shotPattern: none`) backed by a dedicated
`src/entities/OrbitalStrike.ts` entity and the pure planner
`src/waves/StrikeSpawner.ts` (modelled on `AsteroidSpawner`). The entity
lifecycle is a three-phase state machine — **telegraph → fall → detonate**:
a visible marker pulses at the predicted impact point for a configurable tell
of at least 500 ms (`TELEGRAPH_DURATION`, reusing the Scout advance cue), then
a fast projectile falls from off-screen to that exact point and detonates in a
`burstCount`-shrapnel radial burst. The strike never fires on the fire cycle
(`tryFireNone`), so its only threat is the telegraphed projectile and the
detonation burst; it never collides with or damages other enemies (GDD §2.6),
and — matching the asteroid accounting (AH-0MUJM746P000QAEO) — it is **not
registered with the `WaveManager`**, so a wave can neither stall nor clear
early on it. The radial detonation burst is hoisted into the shared
enemy-bullet path (so it can damage the player) while the strike entity itself
is skipped once destroyed. Because the tell is driven by the simulation `dt`
accumulated in `update(dt)`, the game and every gym run the identical
lifecycle. The existing `GymFodderEnemies` scene runs the same shared entity code
with a live player for gym↔game parity.

The **Frogger lane-traffic hazard** (AH-0MV01EPM40008N8T) is the sixth
delivered classic archetype. It is a CSV row (`lane-traffic`) backed by the
`src/entities/LaneTraffic.ts` entity and the pure
`src/waves/LaneTrafficSpawner.ts` planner. Each wave plans one to three
horizontal lanes of fast-moving, non-firing hazards that cross the arena at a
constant speed (`driftSpeed`) and wrap at the edges; `count` is the members per
lane, `spacingX` the within-lane gap and the neutral `laneCount`/`laneSpacing`
columns the lane count and vertical gap. Lane traffic is a **non-blocking
world hazard** (the Asteroid accounting): the `LaneTrafficSpawner` events are
spawned directly and never registered with the `WaveManager`, so traffic can
never stall or prematurely clear a wave, and destroying one never advances the
wave. It **never fires** (an explicit `tryFireNone` dispatch entry keeps it out
of the aimed-shot fallback), is single-hit destructible, passes through every
other enemy (GDD §2.6 — no enemy–enemy collision) and is mineral-inert. The
`formationKind` is `rect` so the existing `GymFodderEnemies` scene displays the lane
as a row of members and runs the same shared `updatePosition` seam with a live
player for gym↔game parity.

### 1.2 Data-driven enemy pipeline (AH-0MTFP7EIC004F1MN, CSV AH-0MTZWZ9TE009CVUA)

Enemy tuning is data, not code. Each archetype is a row in the committed
`src/data/enemy-configs.csv`; at boot the config store parses/validates it into
typed `EnemyConfig` objects and the scenes/factory consume the synchronous
loaders. Retuning an enemy — or adding a new one — is a CSV edit (or a gym
**Save** / **Save As…**), with no TypeScript change required. See §8 for the
full schema, codec, config-store and Vite-plugin reference.

### 1.3 E6 Asteroid — the roaming, self-splitting rock (AH-0MU8BZ2ZM004J47F)

The Asteroid is the first **non-formation** enemy: it does not use the
formation-drift model at all. It drifts in a straight line at constant
velocity, wraps around all four screen edges (matching the player ship's
wrap), rotates continuously, and **never fires** — `shootEnabled` is a
no-op setter and the effective shot pattern is always `none`.

**Three size tiers** (`src/entities/Asteroid.ts`):

| Tier | Half-size | Speed | Rotation | Colour |
|------|-----------|-------|----------|--------|
| large | 28 px | 18 px/s (≈ Tank) | 0.5 rad/s | 0x888888 |
| medium | 18 px | 27 px/s | 0.9 rad/s | 0xaaaa88 |
| small | 12 px | 36 px/s | 1.4 rad/s | 0xccccaa |

**Render layering (AH-0MVBJDP72004VXE5)**: asteroids render at
`ASTEROID_DEPTH` (`-1`, `src/core/constants.ts`) — the **lowest foreground
gameplay layer**. A drifting rock therefore always draws *behind* the player
ship, every other enemy, bullets, minerals and power-ups (all at the gameplay
baseline depth `0`) while staying *above* the background photo, its dim overlay
and the hyperspace warp layers (`BACKGROUND_DEPTH` `-1000`,
`BACKGROUND_DIM_DEPTH` `-950`, `BACKGROUND_WARP_DEPTH` `-900`), so a rock reads
as distant scenery rather than a foreground object. The depth is applied
**once** in the `Asteroid` constructor, so every spawn path — the scheduled
hazard (`createAsteroidFromEvent`), `PlayScene.spawnAsteroidAt`, the shared
`splitAsteroid` children and every gym spawn — inherits the identical value and
cannot drift (gym↔game parity). Only the container's own scene depth changes;
the intra-container body/force-field/explosion depths (`1` / `1.5` / `2`) are
unchanged. Pinned by `src/entities/Asteroid.test.ts` and
`src/scenes/gym/GymAsteroidStress.test.ts`.

**Splitting**: destroying a `large` asteroid spawns exactly **two** `medium`
children at its position; a `medium` spawns two `small`; a `small` destroys
cleanly with no children (the chain from one large is 1 + 2 + 4 = **7**
destroyed enemies). `getSplitChildren()` returns the child specs (tier +
position + velocity + rotation); the two children always move in directions
**different from the parent and from each other** (≥ π/3 separation). The spawn
loop lives **once** in the shared helper `src/scenes/core/asteroidSplit.ts`
(`splitAsteroid({ scene, parent, register })`), consumed by
`PlayScene._splitAsteroid` and the `GymFodderEnemies`/`GymMinerals` destruction seams,
so a split-physics change is made in one place.

**Wave-aware splitting**: split children are **not** registered with the
`WaveManager` and do **not** count toward `enemiesAlive`. A wave clears once
its **enemy ships** are destroyed, regardless of how many asteroids remain,
and the children persist in the field across wave and level transitions
(AH-0MUJM746P000QAEO). See `PlayScene._splitAsteroid`.

**Scoring** (GDD §4.5): large and medium asteroids award **no** points; small
asteroids award **50** (`SCORE_VALUES.asteroid`, tier-checked in
`PlayScene._onEnemyKilled`). Collision (ramming) kills award no points, as
always.

**Kill reward (AH-0MV6M2M9P0078N4S, default off by AH-0MW10ZVLH005IJRM)**: in
addition to the generic per-kill power-up roll, a fully destroyed **small**
asteroid additionally rolls the configurable **Extra Life** chance
(`GameRules.asteroidExtraLifeDropChance`, default **0**); a winning roll leaves
exactly one `extra_life` pickup at the death site. At the shipped default the
roll never fires, so rocks do not hand out lives; the rule and key are retained
so a designer can re-enable it. The roll lives **once** in the shared helper
`src/scenes/core/asteroidKillDrops.ts`
(`rollAsteroidExtraLife(entity, rng, chance)` — tier gate first, then
`rng() < chance`), consumed by `PlayScene._onEnemyKilled` and the gym kill
seams (`GymFormationScene.onEnemyDestroyed`/EXPLODE and
`GymLevel.onEnemyDestroyed`), so the game and the gyms cannot drift. Large and
medium asteroids never roll it.

**Wave placement — random offscreen spawner**: Asteroids are **not** a fixed
group in Level 1 Wave 1. Every regular wave plans its asteroid spawns with the
pure planner `src/waves/AsteroidSpawner.ts` (`computeSpawns`), and
`PlayScene.planAsteroidSpawns()` / `_releaseDueAsteroidSpawns()` release each
one on schedule during `tick(dt)`:

- **Offscreen origin**: a random edge (top/bottom/left/right, uniform), placed
  half-size + `ASTEROID_SPAWN_OUTWARD_MARGIN` beyond the viewport, with inward
  velocity (perpendicular to the edge, ±30° spread) at the tier's canonical
  speed. Offscreen spawns defer screen-wrap until their centre enters the
  viewport (`AsteroidConfig.enterFromOffscreen`), so they visibly drift in
  rather than teleporting to the opposite edge.
- **Count escalation**: 2 per wave, doubling when the large weight reaches the
  reset threshold (2 → 4 → 8 …).
- **Size weighting**: medium **80** (fixed); large **20 + 20 per wave**, reset
  to 20 when it reaches 2× medium (**160**), at which point the count doubles.
- **Timing**: the wave window is split into equal segments with ±5% jitter; the
  first asteroid is constrained to the first 10% of the window.
- **Registration**: asteroids are **not** registered with the `WaveManager`,
  so they do not gate wave completion and persist across wave/level
  transitions. (The generic `registerDynamicSpawn` / `unregisterDynamicSpawn`
  seam remains on `WaveManager` for any future dynamically spawned enemy that
  must be wave-accounted.) The asteroid is therefore **excluded from the
  difficulty auto-sequencer's candidate pool** (`defaultCandidatePool()`) — a
  sequenced asteroid group would be counted as a wave enemy but never un-counted
  (AH-0MUR1HZLQ001ELX9).

The **boss encounter spawns no asteroids**: `planAsteroidSpawns()` clears the
plan outside a regular wave and the release loop is guarded on boss state.
`PlayScene.setAsteroidSpawnerEnabled(false)` is a tuning/test seam that
suppresses the spawner entirely.

The **level-based gyms run the same hazard** (AH-0MV9AWR7A0084XJ0): the
plan → release → spawn lifecycle lives once in the shared layer
`src/scenes/core/asteroidHazard.ts` (`AsteroidHazardLayer`,
`createAsteroidFromEvent`) and is consumed by both `PlayScene` and `GymLevel`
(hence the bot-tuning gym), so a gym and the demo cannot drift on the hazard.
The gyms additionally opt into the shared timed-wave window
(`CombatScene.getWaveTimeoutDuration`), so a tuning gym bot sees the same wave
pressure (`getWaveState()`) the demo bot does.

**Gym support**: the asteroid is selectable in the enemy gym (auto-discovery
via `DEFAULT_ENEMY_CONFIGS`). `GymFormationScene` gained two small seams —
optional `updatePosition(dt)` on `FormationSceneEntity` (roamer motion) and
optional `onEntityDestroyed(entity)` on `EnemyFormationConfig` (dynamic split
children) — so EXPLODE, player bullets and body-rams all cascade splits and
the wipe→respawn cycle runs only once the whole chain is cleared. Split
children are registered through the base's `registerDynamicEntity(child)` seam
(no casting into `entities`), and the base also exposes the protected
`respawnFormation()` and `setPlayerEnabled(enabled)` seams
(AH-0MUII3F7Q002O7WX, gap 9) so `GymFodderEnemies._onRespawn`/`_onTogglePlayer`
consume the shared respawn and player lifecycle instead of re-implementing
them.

**Auto-targeting never picks the rock** (AH-0MVNSIG1O0049G69). The `asteroid`
archetype is excluded from **all** auto-targeting offence — the Arc chain
(`selectChainTargets` driven by the shared `isEligibleAutoTarget` predicate)
and the Orbital Strike bolt (`selectOrbitalStrikeTarget`) — because it is an
inert world hazard, not an enemy. Aimed and area weapons (cannon fire, Nova,
Mortar, the Smart Bomb pulse) may still hit asteroids. The eligibility rule
lives once in the pure shared helper `src/utils/targetEligibility.ts`
(`INERT_WORLD_HAZARD_ARCHETYPES`, `isInertWorldHazard`, `isEligibleAutoTarget`)
and identifies the hazard by **archetype string**, never `instanceof`, so a
gym entity and a game entity with the same archetype are treated identically
(gym↔game parity, AH-0MUGZDTFX004RBD1). An absent archetype is never a
hazard, which is why `GymWeapons`' archetype-less `TrainingTarget`s stay
Arc-targetable — the documented divergence in §5.1 still holds. Coverage:
`src/utils/targetEligibility.test.ts`, `src/utils/aoe.test.ts` and the
Arc-vs-asteroid block in `src/scenes/core/AoeWeapons.test.ts`.

Enemy archetypes are **data, not code**. The runtime type is `EnemyConfig`
(`src/core/configTypes.ts`) — a record of formation, visual and shot tuning.
Seven **seed configs** (scout/diver/tank/phaser/swarm/boss/asteroid) live in
`src/core/configDefaults.ts` as the built-in fallbacks. Every other behaviour
— formation geometry, bullet dispatch, gym index listing — derives from the
config + small registries instead of per-enemy scene classes.

**Persistence.** Each archetype is one row in the committed CSV
`src/data/enemy-configs.csv` (the single source of truth). At boot the entry
point (`src/core/boot.ts`) awaits `loadConfigs()` before the Phaser game is
constructed, and the config store (`src/core/configStore.ts`) reads, parses and
validates it; a missing or malformed file falls back to the seed defaults
without throwing. A row that is
partly invalid coerces to defaults (malformed numbers → `0`, invalid hex →
`0x000000`, invalid enums → the default enum). For seed keys the registry
`displayName` is **authoritative**, so a stale CSV label (for example an older
"Boss") cannot shadow a rename; only `Save As…` (a new key) introduces a new
label. The available keys come from the CSV-backed registry
(`listEnemyConfigKeys()` / `loadAllEnemyConfigs()`), so a new `Save As…` row
becomes discoverable without code changes.

> **Breaking change:** `localStorage` is no longer the source of truth for
> config values. The old `ai-hell-enemy-config:<key>` / `ai-hell-ship-config`
> entries are ignored (leaderboard and settings still use `localStorage`).

**Gym surface.** `GymFodderEnemies` (`src/scenes/gym/GymFodderEnemies.ts`,
key `GymFodderEnemies`; renamed from `GymEnemies`, AH-0MV13G5EV008D41E) is the
**single reusable *fodder* enemy gym scene**. It is parameterized by
`{ enemyKey }` via `init()` → `loadEnemyConfig(enemyKey)` and derives
formation/bullet behaviour from the loaded config; the key is also the
optional deep-link default for the **in-panel enemy selector** (an `<select>`
listing every non-boss config plus the Centipede chain — see §8.5). The same
panel carries the **weapon-mix selector** (every registered enemy weapon,
resolved from the shared registry, applied as a session-only harness override
that is never persisted — see §8.7). The gym
index (`GymIndex`) no longer enumerates one row per config: its **ENEMIES**
column has a single **"Fodder Enemies"** row that boots `GymFodderEnemies`
bare (the dropdown picks the archetype, default `scout`) and a dedicated
**"Boss"** row that boots `GymBoss` directly (AH-0MUAYB28C004KK7X). The
Centipede chain (a wave opt-in, not a CSV config) is **not** a separate row —
it appears as a dedicated **"Centipede"** option inside the fodder gym's
enemy selector, which swaps in the shared linked-chain formation the game and
`GymCentipede` run (`src/scenes/gym/core/centipedeFormation.ts`,
AH-0MV4ZOIZR0086T66). The index renders three columns — plain scenes,
**ENEMIES** and **Dev Utilities** — so the Bosses column, the redundant `boss`
"Boss Swarm" config row and the per-config rows were retired
(AH-0MV13G5EV008D41E; formerly AH-0MTV8OV9V002D8B7/AH-0MUAYB28C004KK7X).
`GymBoss` and `GymCentipede` are excluded from the plain scene list (left
column) so enemy testbeds are not duplicated as bare scenes. Legacy
`GymScout`/`GymDiver`/… scenes have been
retired; their formation/bullet assertions now live in `GymFodderEnemies.test.ts`
keyed by `enemyKey`.

### 1.4 Behavioural classification (AH-0MV29NWI1007NKN7)

Every CSV archetype carries two coarse, **descriptive** behavioural fields
that sit above the low-level `formationKind` / `shotPattern` axes and exist so
wave composition can be reasoned about and validated for balance:

- **`movementClass`** — how the archetype moves:
  `formation` (coordinated/patterned, no independent pursuit), `diver` (a
  formation that breaks off into a targeted dive), `chaser` (homes on the
  player), `patroller` (independent path that may commit to an attack run),
  `roamer` (independent trajectory/hazard that ignores the player).
- **`attackClass`** — the archetype's *ranged/special* attack: `contact`
  (contact-only), `projectile` (fires projectiles), `beam` (tractor beam),
  `area` (telegraphed area detonation).

**Contact invariant:** *every* enemy damages the player on contact, so
`attackClass` describes only the additional ranged/special attack — `contact`
means contact-only. There is deliberately no `none` value.

Both fields are validated (`validateEnemyConfig`) and coerced
(`coerceEnemyConfig`) by the CSV codec. Absent values fall back to the
documented defaults — `movementClass` → `formation`, `attackClass` derived
from the effective `shotPattern` (`none` → `contact`, otherwise `projectile`) —
so legacy files without the columns still parse. The classification is
**consumed**: it drives the wave balance rules R1–R3 (§1.5), which the
runtime wave generator enforces for generated waves and the campaign audit
validates. The consuming module is `src/core/waveBalance.ts`.

The agreed mapping for all 21 CSV archetypes:

| Config key | movementClass | attackClass |
|------------|---------------|-------------|
| `scout` | `formation` | `projectile` |
| `diver` | `diver` | `projectile` |
| `tank` | `formation` | `projectile` |
| `phaser` | `formation` | `projectile` |
| `swarm` | `formation` | `projectile` |
| `boss` | `formation` | `projectile` |
| `march` | `formation` | `projectile` |
| `capturer` | `formation` | `beam` |
| `ghost-chase` | `chaser` | `contact` |
| `ghost-ambush` | `chaser` | `contact` |
| `ghost-flank` | `chaser` | `contact` |
| `ghost-wander` | `chaser` | `contact` |
| `grunt` | `chaser` | `contact` |
| `raider` | `patroller` | `projectile` |
| `asteroid` | `roamer` | `contact` |
| `harvester` | `roamer` | `contact` |
| `lane-traffic` | `roamer` | `contact` |
| `orbital-strike` | `roamer` | `area` |
| `swooper` | `formation` | `projectile` |
| `sine-waver` | `formation` | `projectile` |
| `looper` | `formation` | `projectile` |

**The demo bot consumes the same classification (AH-0MWM0C6OW006G5SE).**
`movementClass` is not only a wave-design field: the competent demo bot
resolves each hazard's class from its archetype and predicts the hazard along
that class's trajectory (`advanceHazardMotion` in
`src/ai/framework/hazardMotionModel.ts`). `chaser` is pure pursuit, `diver` a
committed straight dive, `patroller` a straight patrol that becomes a straight
attack run, `formation` drift with an arena-edge reflection, and `roamer` (and
any unknown archetype, via `DEFAULT_BOT_ENEMY_MOVEMENT_CLASS`) linear
extrapolation. The bot-side map is a frozen mirror of this table, guarded in
both directions by `src/ai/framework/enemyMovementClass.test.ts`, and the
evaluation arena's opt-in moving-hostile mode advances its bodies through the
same stepper, so a harness cannot describe a trajectory the predictor does not
model (an unknown class throws). The class table, the per-class threat window
and the disabled-path guarantee are in `docs/BOT_FRAMEWORK.md` §9.10.

The `centipede` linked chain (AH-0MV01EJ92008ZZ86) is a dedicated entity, not
a CSV row, so it carries no classification pair; it is a contact-only chaser.

### 1.5 Wave balance rules R1–R4 (AH-0MV29XQ0H009P9WP, AH-0MVSE6XIO007BXYM)

The classification in §1.4 is consumed by the **wave balance rules**, a pure,
Phaser-free module (`src/core/waveBalance.ts`) that is the single source of
truth for four hard design constraints (R1–R3 balance, R4 sequential
distinctness). The runtime auto-sequencer (F3,
`src/core/difficultySequencer.ts`) enforces the rules when composing generated
(`curve` / `dynamic`) waves; the same rule functions are reused by a pure audit
validator (F5) and by the classification-driven opening curation (F4,
`src/waves/sequencedLevels.ts`). Hand-authored `fixed` waves are never
sequenced and are exempt from the rules by design.

#### 1.5.1 Rule definitions

- **R1 — opening-wave purity.** Opening waves (the `dynamic` onboarding slots,
  see `OPENING_WAVE_POSITIONS`) may contain only archetypes whose
  `movementClass` is in `OPENING_MOVEMENT_CLASSES` — formation or diver
  movement; chasers, patrollers and roamers are excluded. `attackClass` is
  deliberately unconstrained for R1: onboarding waves are no-fire and their
  openers are ranged-class.
- **R2 — no all-chaser wave.** A wave may not be composed entirely of
  archetypes with `movementClass === CHASER_MOVEMENT_CLASS`. At least one
  non-chaser group must be present.
- **R3 — bounded ranged mix.** A *firing* wave may not be composed entirely of
  ranged attackers (`attackClass` in `RANGED_ATTACK_CLASSES`); the share of
  ranged groups must stay strictly below `RANGED_SHARE_CAP`, so every firing
  wave includes at least one effective-*contact* group.
- **R4 — sequential distinctness.** No two sequential waves inside a level may
  share the same composition signature (`compositionSignature()`); see §1.5.4.
  R1–R3 take precedence over R4 (`RULE_PRECEDENCE`).

#### 1.5.2 Effective-attack semantics (R3)

R3 judges a wave's **effective** attack, not its raw `attackClass` values. When
a wave's shooting is disabled (`shootEnabled === false`), every group counts as
effective contact and R3 is satisfied by construction. This resolves the R1↔R3
tension: the R1-permitted openers are all ranged-class, yet the no-fire opening
waves are compliant. The generator consequently never forces a contact group
into a no-fire wave.

#### 1.5.3 Named tunable constants

All rule constants live in `src/core/waveBalance.ts` — the module is the single
source of truth, so this section references the constants by name rather than
restating their values.

| Constant | Role | How to tune |
|---|---|---|
| `OPENING_WAVE_POSITIONS` | The `(level, wave)` slots R1 treats as opening waves. | Add or move entries to change which waves are openings; `isOpeningWavePosition()` generalises the lookup. |
| `OPENING_MOVEMENT_CLASSES` | Movement classes an opening wave may contain (R1). | Widen or narrow to admit or exclude behaviours in the opening. |
| `CHASER_MOVEMENT_CLASS` | The movement class R2 forbids from filling a whole wave. | Change only if the "no all-chaser" rule should target a different behaviour. |
| `RANGED_ATTACK_CLASSES` | Attack classes counted as ranged (R3). | Add or remove classes to redefine which attackers count toward the mix. |
| `RANGED_SHARE_CAP` | The maximum ranged share of a firing wave (strict `<`), R3. | Lower it to force more contact groups (a tighter mix); raising it relaxes the rule. |
| `DEFAULT_MOVEMENT_CLASS` | Fallback `movementClass` for unknown archetype keys. | Change to alter the classification fixture's fallback, not the rules. |
| `deriveAttackClassFromShotPattern()` | Derives the fallback `attackClass` from a shot pattern (no-fire ⇒ contact). | Change to alter the fixture's attack-class fallback. |
| `COMPOSITION_SIGNATURE_SEPARATOR` | Separator joining the sorted archetype keys of a composition signature (R4). | Change only if an external consumer parses the signature string. |
| `compositionSignature()` / `groupsComposition()` | The single "same enemies" definition shared by the sequencer and the campaign audit (R4). | Change to redefine what counts as a composition repeat. |
| `RULE_PRECEDENCE` | Documented rule precedence: the balance rules R1–R3 win over distinctness R4. | Change only with a producer decision; the sequencer's fallback follows it. |

#### 1.5.4 R4 — sequential distinctness (AH-0MVSE6XIO007BXYM)

R4 is the fourth rule: **no two sequential waves inside a level share the same
enemy composition**. "Same enemies" is defined once, by
`compositionSignature()` in `src/core/waveBalance.ts` — the sorted,
de-duplicated archetype set (the spawner opt-in flags are folded in by
`waveComposition()` for the campaign audit). Counts, spacing, group order and
duplicate groups cannot make a repeat look distinct.

- **Sequencer enforcement.** The campaign builder hands each generated
  (`curve`/`dynamic`) wave the preceding built wave's composition through
  `SequencerOptions.avoidCompositions`. When the error-minimising composition
  is avoided, the sequencer deterministically rebuilds the wave from the
  next-best eligible start candidate (ascending evaluated error, then
  candidate-pool order) and accepts the first distinct composition.
- **Fixed waves stay exempt.** A `fixed` wave is never passed to the
  sequencer, so R4 never constrains it as the *produced* wave; it still acts
  as the predecessor a generated wave must avoid. Fixed-wave adjacency is
  covered by the authored data and the campaign variety audit.
- **Precedence — the balance rules win.** Every R4 alternative is fully
  R1–R3-enforced, so distinctness only ever chooses *between* balance-compliant
  compositions (`RULE_PRECEDENCE` is `R1, R2, R3, R4`). If no distinct
  compliant composition exists (a one-candidate pool, or no alternative), the
  best eligible composition is emitted rather than an empty or rule-breaking
  wave — the degenerate-input fallback is deliberate.
- **Determinism.** The rule adds no randomness: the same (curve, candidate
  pool, seed, predecessor composition) always yields the same wave, so the
  seeded campaign stays reproducible. The constraint is measured like R1–R3 —
  the campaign balance audit records per-wave enforcement cost, reports an R4
  verdict per generated wave, and asserts every wave stays inside the sequencer
  acceptance band. A wave that cannot satisfy R4 inside that band therefore
  fails the audit visibly and is recorded as follow-up authoring work (an
  authored `fixed` wave or a re-tuned target), never tolerated silently.

#### 1.5.5 Generator enforcement (F3)

The sequencer evaluates R2 and R3 **after** greedy composition, because its
scorer has no intrinsic notion of the classification constraints. On a
violation it repairs the wave in place: it adds — or, when the wave is at its
group limit, swaps in — a compliant candidate tuned to the remaining target
gap, preferring candidates not yet at the per-level archetype cap. When no
compliant candidate exists, the wave is returned unchanged so it is never
empty.

**Rules win over exact target match.** A repair may grow the wave's difficulty
error; the sequencer returns the best error-minimising compliant composition
available within the constrained candidate space rather than an exact but
invalid one. R1 is position-dependent (the pure sequencer cannot know which
wave is an opening), so the campaign builder passes the R1-allowed movement
classes through `SequencerOptions` / `SequencerRuleConstraints`; the sequencer
consults the shared `OPENING_MOVEMENT_CLASSES` rather than re-implementing the
rule.

#### 1.5.6 Opening curation (F4)

`src/waves/sequencedLevels.ts` derives the opening-wave candidate pool from R1
(via `OPENING_MOVEMENT_CLASSES` and `classifyArchetype`) and then narrows it to
a curated sub-selection kept as data, because the opening target band is narrow
and a full R1 pool would make openers degenerate. The curated band may narrow
the R1 pool but never widen it.

#### 1.5.7 Audit validator (F5)

`auditWaves()` / `auditWave()` reuse the exact same rule functions to audit a
list of waves, returning a per-wave, per-rule verdict plus a human-readable
message. `fixed` waves are reported as exempt (no rules evaluated). A campaign
audit test (`src/waves/campaignBalanceAudit.test.ts`) runs the shipped campaign
built from `defaultDifficultyCurves()` through the validator and pins the
per-wave target-difficulty error, so any rule, curve or pool change that moves
the enforcement cost fails the test and forces a documentation update.

#### 1.5.8 Enforcement cost on the shipped campaign

Enforcement is free on most waves: for 13 of the 15 generated waves of the
shipped campaign the rule-constrained composition matches the raw greedy
composition exactly. The two late-campaign waves whose raw composition is
all-ranged are repaired with a tuned contact group that lands *closer* to the
target than the invalid composition, so enforcement reduced their error rather
than growing it. The largest remaining per-wave error stays within the
sequencer's default tolerance. The measured vector is pinned in
`campaignBalanceAudit.test.ts`.

#### 1.5.9 Design principles

- **Single source of truth.** Generator enforcement, opening curation and the
  audit validator all consume `src/core/waveBalance.ts`; no rule logic is
  duplicated.
- **Gym↔game parity.** The rules live in the shared core consumed by both the
  game's campaign builder and the `GymCurveSequencer` preview, so parity holds
  by construction.
- **Fixed waves exempt.** Authored `fixed` waves are never sequenced, altered
  or rejected.
- **No Phaser dependency.** The module runs under Vitest as pure functions; the
  classification fixture resolves through `classifyArchetype` (with the
  documented defaults for unknown keys).

#### 1.5.10 Campaign-wide variety invariant (AC1–AC3, AH-0MVSE6D2L0034SKG)

The parent epic (AH-0MVI5XXOU00954EA) turns "waves need more variation in
enemy types" into three campaign-wide invariants measured over the built
campaign (`buildSequencedLevels()` — all ten levels, all 100 waves):

- **AC1 — sequential distinctness.** No two adjacent waves *inside a level*
  share an enemy composition. This is rule R4 (§1.5.4) applied to the whole
  campaign, not just the generated waves. "Same enemies" means the same *set*
  of archetypes: counts, spacing, group order and duplicate groups cannot
  manufacture variety. Adjacency is within a level; a level's final wave is
  never compared with the next level's first wave.
- **AC2 — whole-campaign coverage.** Every level delivers **at least two**
  distinct archetypes across its ten waves.
- **AC3 — level identity preserved.** Each level keeps the dominant archetype
  its GDD §3.2 identity documents and mixes secondary archetypes around it —
  **dominance, not purity**. A level whose documented identity is a deliberate
  mix (Level 4 Firestorm, Level 8 Gridlock, Level 10 The Gauntlet) has no
  single dominant anchor and is asserted through its showcase archetypes
  instead.

##### Single source of truth — `LEVEL_IDENTITY`

The identity of every level is defined once in `src/waves/campaignVariety.ts`
and consumed by the tests, the GDD §3.2 identity column and this table. Do not
restate it anywhere else: change the module and let the docs guard
(`src/waves/campaignVarietyDocs.test.ts`) fail until the prose is updated.

| Level | Identity (label) | Dominant | Showcase archetypes |
|------:|------------------|----------|---------------------|
| 1 | Entry — scout-led V-formation ramp | `scout` | `scout` |
| 2 | Descent — dive-led single-enemy waves | `diver` | `diver` |
| 3 | The Core — tank cores in mixed pairs | `tank` | `tank` |
| 4 | Firestorm — firing debut with a mixed core | — (deliberate mix) | `diver`, `tank`, `swarm` |
| 5 | Predictable Death — phaser crosshair grid | `phaser` | `phaser` |
| 6 | Invasion — marching columns and the capturer | `march` | `march`, `capturer` |
| 7 | Segmented Assault — tank line with centipede and ghosts | `tank` | `centipede`, `ghost-chase` |
| 8 | Gridlock — lane traffic, horde and raider showcase | — (deliberate mix) | `lane-traffic`, `grunt`, `raider` |
| 9 | Orbital Siege — phaser siege line with ghosts | `phaser` | `phaser`, `ghost-chase` |
| 10 | The Gauntlet — dense player-targeter finale | — (deliberate mix) | `raider`, `capturer`, `grunt` |

Dominance is measured by **spawned weight** across the level, not by declared
group counts: a `single`-formation group spawns one entity whatever its
`count`, and a spawner opt-in counts one per scheduled archetype. Ties break
alphabetically so the measurement is stable across runs.

##### Shared composition-signature definition

"The same enemies" has exactly one definition, shared by the sequencer and the
audit so the two cannot drift:

- `compositionSignature()` in `src/core/waveBalance.ts` sorts and de-duplicates
  a wave's archetype keys and joins them with `COMPOSITION_SIGNATURE_SEPARATOR`
  (`scout+tank`). Counts, spacing, group order and duplicate groups are
  deliberately excluded.
- `groupsComposition()` is the generated path's view: the signature of a
  wave's groups (generated waves are composed from groups only).
- `waveComposition()` in `src/waves/campaignVariety.ts` is the audit path's
  view: it folds a wave's **spawner opt-ins** into the key list before calling
  `compositionSignature()`, so all four `ghost-*` personalities, the
  `centipede` chain, the `grunt` horde and `lane-traffic` are part of the
  composition even though they are not wave groups. A flag-only change therefore
  counts as a different enemy set.

##### Where R4 is enforced and measured

- **Generated (`curve` / `dynamic`) waves — the sequencer.** The campaign
  builder hands each generated wave the preceding built wave's composition
  through `SequencerOptions.avoidCompositions` (`src/waves/sequencedLevels.ts`),
  and the sequencer deterministically rebuilds the wave from the next-best
  eligible candidate until the composition differs (§1.5.4). Balance rules
  R1–R3 keep precedence (`RULE_PRECEDENCE`), so distinctness only chooses
  between compliant compositions.
- **Authored (`fixed`) waves — data plus audit.** A `fixed` wave is never
  passed to the sequencer, so R4 does not constrain it as the *produced* wave;
  it still acts as the predecessor a generated wave must avoid. Its own
  adjacency is covered by the authored `LEVELS` data in
  `src/waves/Formations.ts` and verified by the campaign variety audit.
- **Audit — `auditCampaignVariety()`** (`src/waves/campaignVariety.ts`). A
  pure, read-only module that returns every adjacent duplicate pair (AC1), the
  per-level distinct archetypes and counts (AC2), and each level's dominant
  archetype + showcase presence (AC3). It has no Phaser/runtime dependency, so it
  runs in the fast unit project.

##### Mixed `fixed` / `curve` / `dynamic` mechanism (producer Q3 = c')

The default campaign is deliberately mixed: hand-authored `fixed` waves where a
specific showcase, mini-boss or identity pin must be guaranteed, deterministic
`curve` waves from `targetDifficulty`, and seeded `dynamic` filler/openers for
per-run variety. The shipped mix is **5 `dynamic` + 10 `curve` + 85 `fixed`**
waves; every wave's mode and the reason it holds it is published as the
generated ledger in GDD §3.2 (`src/waves/modeLedger.ts`, pinned by
`src/waves/modeLedger.test.ts`). The distinctness rule binds on **all three
modes**: generated waves through R4, authored waves through their data.

##### Verification evidence

- `src/waves/campaignVariety.test.ts` — the audit module's unit tests plus the
  per-level and campaign-wide AC1–AC3 assertions at the default seed.
- `src/waves/campaignVerification.test.ts` — the C1 evidence item
  (AH-0MVSE7ILL000Y27B): re-runs AC1–AC3 over the seed sweep 0/1/7/42, asserts
  the byte-identical same-seed rebuild, keeps `curve`/`fixed` waves
  seed-independent while `dynamic` waves diverge, and pins the recorded
  per-level evidence snapshot.
- `src/waves/campaignBalanceAudit.test.ts` — the R1–R4 enforcement cost and
  the sequencer acceptance band on the shipped campaign.
- `src/waves/modeLedger.test.ts` — the mode mix and the generated-wave R4
  constraint across ten seeds.
- Gym↔game parity — `PlayScene` and the gyms consume the same shared modules,
  so the invariant holds by construction (see §5.1).

### 1.6 Enemy force fields (AH-0MVJ8W4GE007OMNT)

Deeper campaign levels spawn shielded enemies behind a **force field** — a
visible bubble that absorbs a number of player hits **before** the hull
(`EnemyConfig.health`) is exposed. Barrier first, hull second: every absorbed
hit still consumes the bullet and plays the normal impact feedback, but the
enemy's hull is undamaged until the field breaks; only then does normal health
apply (a 1-HP enemy dies on the next hit, the 5-HP Harvester still needs five).
All player damage sources (normal bullet, piercing, AOE, Smart Bomb, Orbital
Strike, Frenzy bonus hits) deplete the field through the existing shared
`takeDamage()` seam — there is no parallel damage path.

#### 1.6.1 Resolver (`src/core/enemyForceField.ts`)

The pure, Phaser-free resolver `enemyForceFieldHits(level, config)` is the
**single source of truth** for an archetype's field strength at a campaign
level — the game (`PlayScene` spawn path, run level from `WaveManager`), the
level gym (`GymLevel`) and the headless balance harness all consume the same
values, so parity holds by construction:

```
fieldHits(level) = clamp(round(lerp(forceFieldStartHits @ forceFieldStartLevel
                                     → forceFieldMaxHits @ 10)), 0, 5)
```

- `forceFieldStartLevel` — first level at which the archetype is shielded;
  `0` = **never shielded** (every level resolves to 0).
- `forceFieldStartHits` — field hits when the field first appears.
- `forceFieldMaxHits` — field hits at the campaign maximum level (10).
- `Math.round` (half-up) rounding between the two anchors ⇒ monotonically
  non-decreasing; output clamped to `[0, 5]` (`FORCE_FIELD_HIT_CAP`).
- Level resolution mirrors `clampLevel` (`src/core/levelScaling.ts`):
  fractional levels round first, `NaN`/non-numeric → 1, `±Infinity` → campaign
  ends; output is never `NaN`, config is never mutated.
- **Level 1 is untouched**: every shipped archetype's neutral defaults
  (`0` / `1` / `1`) resolve to 0 at level 1, so onboarding, existing tests and
  the balance baseline are unchanged. Deterministic: same level + config ⇒
  identical shields, preserving the campaign determinism contract.

#### 1.6.2 Entity layer (`src/entities/BaseEnemy.ts`)

`BaseEnemy` carries the field state (`forceFieldHits`, `forceFieldBroken`,
`lastHitAbsorbed`), draws the shared bubble and routes `takeDamage()` through
the field before `health`. The effective field hits are threaded in at spawn
from the config via `enemyFactory` (game and level gym through the same shared
path). The gym enemy editor (`GymFodderEnemies`) gains force-field sliders that
set the three config fields directly (**documented divergence**: a formation
gym has no campaign context, so the slider sets hits directly instead of the
level curve; it must never leak a field value into the campaign CSV by hand).

#### 1.6.3 Ram rule (Q6 = B)

A player **contact/ram** on a shielded enemy is absorbed by the field: exactly
**one** field hit is consumed, the enemy survives and the player survives the
collision. A shared **re-arm** (≈ 0.5 s, `ENEMY_FIELD_RAM_REARM_MS`) prevents a
sustained overlap from draining the whole field frame-by-frame — one hit per
ram contact, not per overlapping frame — mirroring the Thorn Field ram
absorption in `CombatScene._handleCollisions` (`tryConsumeThornsRam`, step 4).
Once the field is down the original contact rule (both destroyed,
AH-0MTV7JOLU006W8PT) applies unchanged. The change lives once in the shared
core `_handleCollisions`, so the game and every gym inherit it.

#### 1.6.4 Feedback surface (AC3)

- Shared bubble drawn by `CombatEffectVisuals` — visually distinct from the
  player's Shield and Force Field bubbles.
- Each absorbed hit reuses the existing shared impact feedback.
- The breaking hit runs a distinct break flash and audio cue (reusing the
  audio registry; `src/audio/effects.ts`).

#### 1.6.5 Shipped tuning table

Authored in `src/data/enemy-configs.csv` (header comments document the three
columns and neutral defaults `0` / `1` / `1`):

| Archetype | Config key | Start level | Start hits | Max hits (L10) |
|-----------|------------|:-----------:|:----------:|:--------------:|
| Scout | `scout` | 3 | 1 | 2 |
| Diver | `diver` | 2 | 1 | 2 |
| Tank | `tank` | 2 | 2 | 4 |
| Phaser | `phaser` | 3 | 1 | 3 |
| Swarm | `swarm` | 4 | 1 | 2 |
| Boss | `boss` | 2 | 3 | 5 |
| Harvester | `harvester` | 3 | 3 | 5 |
| March (Space Invaders) | `march` | 4 | 1 | 2 |
| Capturer (Galaga) | `capturer` | 3 | 2 | 3 |
| Grunt (Robotron) | `grunt` | 5 | 1 | 2 |
| Raider (Defender) | `raider` | 3 | 1 | 3 |
| Orbital strike (Missile Command) | `orbital-strike` | 4 | 2 | 4 |
| Asteroid (E6) | `asteroid` | 0 (never) | 1 | 1 |
| Ghosts, lane traffic (non-firing hazards) | `ghost-*`, `lane-traffic` | 0 (never) | 1 | 1 |

Heavier archetypes (Tank, Boss, Harvester, Orbital strike) carry the higher
values; light fodder starts later and caps lower. All values are tunable in the
CSV or the gym editor with no scene-code change.

#### 1.6.6 Balance evidence (bot batch, L1/L5/L10)

See the AH-0MVM8GYPM002Z3PR work-item comment for the before/after batch —
`node scripts/evaluate.mjs --batch --level N --force-fields off|on --games 15`
(`off` = hull-only pre-change baseline via level-1 resolution; `on` = shipped
curve). L1 is byte-identical on/off (no shipped archetype shields at L1); at
L5/L10 the field measurably reduces kills of shielded archetypes while the
campaign stays playable (bot still reaches the level; survival comparable).

### 1.7 Seam awareness (`wrapAware`, AH-0MV9G3DZ9003P7P8)

The playfield wraps on all four edges (player ship, player bullets and
asteroids already cross the seam). Every enemy archetype now carries one
**data-driven seam-awareness flag**, `wrapAware`, in the same `EnemyConfig`
pipeline as the rest of the tuning:

- **`EnemyConfig.wrapAware?: boolean`** (CSV column `wrapAware`, editable in
  the gym editor's AI Config panel). The documented default is **`true`**:
  absent, blank or malformed-absent cells resolve wrap-aware, so seam
  awareness is the out-of-the-box behaviour.
- **Explicit exclusions** are seeded in `src/core/configDefaults.ts`
  (`WRAP_AWARE_EXCLUSION_KEYS`): `march` (Space Invaders reverses and drops at
  the arena edge) and `centipede` (a linked chain with no CSV row — see §8.5 —
  which weaves within bounds). No other module hard-codes an archetype key
  list; the resolver (`resolveWrapAwareDefault`) is the single source of truth.
- **One accessor for scenes:** `BaseEnemy.wrapAware` returns the resolved flag
  (default `true` when absent), threaded through `enemyFactory`. Scenes never
  re-parse the config, so enabling or disabling seam-awareness is a one-field
  change and the game and every gym read the same value.

The flag is a **pure data switch**: it selects between two shared code paths
(seam-aware and bounded) and never forks an archetype's implementation. The
neutral value is **`true`** — an archetype that says nothing about seam
awareness is wrap-aware — so opting out is always an explicit `false`.

#### 1.7.1 Seam-aware aimed fire

The shared aimed-shot method (`Scout.tryFireAimedBullet`, reused by march and
the Raider through the `ENEMY_FIRE_METHODS` dispatcher in
`src/entities/enemyFire.ts`) computes its launch heading through the single
pure helper `aimVectorToTarget` in `src/scenes/core/enemyTargeting.ts`:

- `wrapAware: true` — each axis goes through `wrappedAxisDelta`, which picks
  the shortest signed delta on that wrapped axis. When the wrap-around route
  is shorter than the direct line the shot leaves one edge and arrives from
  the opposite edge, exactly as the bullet itself will travel.
- `wrapAware: false` — the raw `to − from` deltas are used, so the launch
  heading is **bit-identical** to the pre-seam direct aim.
- A delta of exactly half the axis is a tie; the direct delta is kept, so the
  heading never flips arbitrarily at dead centre.

The wrapped-axis maths itself lives **once** in the neutral
`src/utils/wrapGeometry.ts`; `enemyTargeting` re-exports it, so the bot
decision layer consumes the same implementation instead of a second seam copy
(AH-0MVT2VT4W006QP9N).

The bullet wrap model is **unchanged**: enemy bullets already wrap all four
edges and expire by lifetime (AH-0MU960UTE001PTV0). Only the launch direction
is computed here — radial and spread patterns stay direction-symmetric and are
out of scope for seam-aware aiming.

#### 1.7.2 Wrap-aware movement

The shared post-motion step is `applyPostMotionWrap` /
`applyPostMotionWrapAll` in `src/scenes/core/enemyWrap.ts`, the single seam
that carries an enemy across a playfield edge:

- Every scene positions its enemies in its own loop, then calls the helper
  **once** after that positioning pass: `PlayScene._moveEnemies`,
  `GymFormationScene.tick` and `GymLevel._moveEnemies`. No per-scene or
  per-entity copy exists.
- The world is `PLAYFIELD_WORLD` (`GAME_WIDTH` × `GAME_HEIGHT`) — the same
  period the player ship, player bullets, asteroids and enemy bullets already
  wrap on — and the same `WrapWorld` the aim maths consumes, so there is one
  wrap model in the codebase. `wrapPosition`/`wrapAxis` are defined once in the
  neutral `src/utils/wrapGeometry.ts` and re-exported here
  (AH-0MVT2VT4W006QP9N).
- The step is **position-only**: velocity, heading, rotation and every other
  state field are preserved (nothing is reflected), so a steering state
  machine (dive arcs, ghost pursuit, grunt homing, formation drift) stays
  authoritative and cannot fight the seam.
- Non-aware archetypes are skipped structurally by the flag, and a body with
  no resolved flag at all (the Boss, which is out of scope for seam
  awareness, and test stubs) is never wrapped.

#### 1.7.3 Why `march` and `centipede` are excluded

The two classic set pieces are recognisable *because* they respect the walls,
so seam awareness would destroy the archetype rather than improve it:

- **`march` (Space Invaders)** — a stepping block that must reach the arena
  edge, reverse and drop one row (`marchStep` / `marchDrop`, §8.1). Wrapping
  it would teleport the block to the opposite side instead of reversing.
- **`centipede`** — a linked chain that must weave *within* bounds; the chain
  segments and the shared `CentipedeChain` logic assume a bounded arena
  (`src/scenes/gym/core/centipedeFormation.ts` passes
  `wrapAware: loadEnemyConfig('centipede').wrapAware`). It has no CSV row
  (see §8.5), so its default comes from `resolveWrapAwareDefault`.

Both are **statically seeded** in `WRAP_AWARE_EXCLUSION_KEYS`
(`src/core/configDefaults.ts`): `march` carries `wrapAware: false` in its seed
config *and* in `src/data/enemy-configs.csv`, and `centipede` resolves to
`false` through the same list. No module hard-codes a separate key list.

#### 1.7.4 Adding an exclusion, and the gym↔game parity obligation

The seam is **shared code, not per-archetype code** (the parity convention in
[§5.1](#51-gym-parity), AH-0MUGZDTFX004RBD1; also stated in
[`AGENTS.md`](../AGENTS.md#game-architecture-conventions)). Consequently:

- **Every new archetype is wrap-aware by default.** `resolveWrapAwareDefault`
  returns `true` for any key not in `WRAP_AWARE_EXCLUSION_KEYS`, so a new
  `Save As…` archetype needs no work to get seam-aware aim and movement.
- **A new exclusion is data plus documentation, never a fork.** To exclude an
  archetype, in one change:
  1. add its key to `WRAP_AWARE_EXCLUSION_KEYS` in `src/core/configDefaults.ts`
     (the single source of truth) and set `wrapAware: false` on its seed
     config and CSV row;
  2. record *why* the classic behaviour needs the walls in a code comment next
     to the archetype's movement/formation logic (e.g.
     `src/scenes/gym/core/centipedeFormation.ts`);
  3. document the divergence in §5.1 as a **documented divergence** with the
     reason, per the parity convention;
  4. pin the exclusion with a unit test (the `enemyWrap` / `enemyConfig` suites
     assert the resolved flag for the shipped seed configs).
- **Gyms and the game run the same seams.** Seam-aware aim and movement are
  exercised by `PlayScene` and the affected gym scenes (`GymFodderEnemies` via
  `GymFormationScene`, `GymLevel`, `GymCentipede`) through the shared helpers
  above; a gym must never re-implement wrapping, and a disabled feature is the
  only legitimate difference. The repo-wide duplicate-body / parity guards
  (`src/scenes/core/CombatScene.equivalence.test.ts`) stay green because the
  behaviour lives only in `src/scenes/core/`.

Tuning an archetype is therefore a **one-field change**: flip `wrapAware` in
the CSV (or the gym editor's `wrapAware` checkbox, §8.5) and the game and every
gym pick up the same behaviour on the next load.

### 1.8 Elite (anomaly) mechanics — numbers and per-death decisions (AH-0MWU665XK000ZT4S, AH-0MWZERK75006FD3B)

An elite is **not** a new entity class: it is one ordinary, counted spawn of an
existing archetype, elevated to carry one bounded behaviour and a bonus hit
pool at spawn (`EliteSpawnModifiers` through `createEnemyFromConfig`). The
authored vocabulary lives in `src/core/eliteVocabulary.ts`; the numbers and the
per-death decisions live **once** in the shared `src/scenes/core/eliteMechanics.ts`
(no Phaser, no scene import), consumed by the game and every gym — never a
divergent per-scene copy.

- **`splitter`** — on the **lethal blow**, *while the hull is still visible*, the
  shared dispatcher asks the scene's `spawnEliteSplitChild` seam for two ordinary
  children. Each child appears **at — or within a few pixels of — the wreck**
  (`ELITE_SPLITTER_CHILD_SPAWN_JITTER_PX`) and leaves it on a deterministic,
  mirrored left/right **outward burst**: a transient displacement
  (`ELITE_SPLITTER_CHILD_BURST_SPEED_PX` / `…_DISTANCE_PX`, ease-out so it settles
  to rest) computed by `startEliteSplitBurst`/`stepEliteSplitBurst` and applied by
  each scene's *existing* position pass, because both scenes derive enemy
  positions each frame and formation enemies carry no per-entity velocity. The
  game seeds the child's spawn slot from the parent's own formation slot (never
  its world x), so the per-frame `startX + driftX` derivation adds the drift
  exactly once and the children stay on the wreck instead of appearing a whole
  formation drift clear of it. The
  split never consumes an RNG draw, so the same seeded run reproduces the same
  fan; the children are wave-registered **before** the parent's death is
  accounted (the wave can never clear in the gap); and after the burst they
  settle into their ordinary archetype movement, fully combat-ready — the burst
  is not a movement class and there is no immunity window.
- **`reinforced`** — one extra force-field hit on top of the shared
  `enemyForceFieldHits` curve (`eliteForceFieldBonus`), rendered by the shared
  bubble layer.
- **`volatile`** — on death it leaves a short radial burst of ordinary
  enemy bullets through the shared enemy-bullet seam.

**Ordering seam.** Every kill path (bullet, AOE, ram, hitscan, the gyms'
EXPLODE control) ends in `BaseEnemy.destroySelf()`, which now runs the shared
**pre-destruction** seam (`CombatCoreScene.onEnemyBeforeDestroyed`) *before* the
body is hidden — so a splitter's children visibly burst out of the doomed elite
and the hull then explodes (previously the dispatch ran in
`finaliseEnemyKill`, after the hull was already hidden). The children are
ordinary counted enemies of the archetype, so wave accounting is unchanged.
The official elite parity matrix lives in
[`docs/GYM_PARITY.md`](./GYM_PARITY.md#elite-anomaly-parity-ah-0mwu6673n008fo1d);
the headless bot arena models the same shared decisions
(`docs/BALANCING.md`, *Harness fidelity boundary*).

---

## 2. Core library architecture

### 2.1 What the core library is

`src/scenes/gym/core/GymFormationScene.ts` is a generic base class that
**extends the shared `src/scenes/core/CombatScene.ts` abstract combat
core** (which itself extends the narrower `src/scenes/core/CombatCoreScene.ts`;
type parameters `<TEntity, TBullet>`) and encapsulates everything
the first three enemy gym scenes duplicated:

- **Shared combat/lifecycle core** — inherited from `CombatScene` /
  `CombatCoreScene` (AH-0MUD8E015004C4JO; standalone-gym consolidation
  AH-0MUDCT7EU0061OSZ). The eight combat/lifecycle template methods
  (`_handleCollisions`, `_hitPlayer`, `_autoFire`, `_collectDrop`,
  `_spawnPlayerExplosion`, `_clearEnemyBullets`, `_updateAutoDefence`,
  `_readPlayerInput`) are defined exactly once across all production scenes —
  the input/auto-fire/drop-collection group in `CombatCoreScene`, the
  combat-only collision/hit/teleport group in `CombatScene` — and dispatch to
  overridable hooks. The gym supplies
  its participant accessors (`getEnemyEntities()` → `entities`,
  `getEnemyBullets()`/`setEnemyBullets()` → `bullets`) and its hooks
  (`canTeleport()` → `powerUpsEnabled || hasTeleport()`, `getEnemyBulletRadius()` →
  `config.bulletHitRadius`, `onEnemyDestroyed()` →
  `config.onEntityDestroyed`, teleport-radius hooks); the game supplies its
  own. Bullet-vs-bullet impact feedback is likewise hosted once in the
  shared path. The shipped game and the gyms therefore cannot diverge on
  collision, auto-fire, drops, teleport or player-hit behaviour.

  **Shared Shield/Phase Shift hit-gating (**AH-0MUHM66ES0027QQV**).** The shield/phase
  hit-gating hooks are part of the shared core and are **not** per-scene
  overrides: `CombatScene` provides the registry-backed defaults
  `isPlayerPhased()` → `getEffectsRegistry().isPhased` and
  `tryAbsorbPlayerHit()` → `getEffectsRegistry().tryAbsorbShield()` (consume
  **one** shield, run the `onShieldAbsorbed()` cue seam, start the shared
  post-hit invulnerability window, return `true`). `CombatCoreScene` keeps
  its safe non-combat `false` defaults for threat-free direct subclasses
  (`GymWeapons`, `GymPowerUpsUtility`). Every `CombatScene` subclass
  inherits the gating exactly once — `PlayScene`, `GymPowerUpsCombat`, and
  `GymFormationScene` (`GymFodderEnemies`/`GymBoss`/`GymMinerals`) — so collecting
  Shield or Phase Shift behaves identically in the shipped game and
  the enemy gym. **No scene should re-implement these hooks**; a scene may
  add a per-type cue only through the `onShieldAbsorbed()` seam. The Shield
  shield-bubble and phase-ghost player visuals live once in
  `src/scenes/core/CombatEffectVisuals.ts` and are used by all three scenes
  (see §7.2).

  **Hold-full rewards in the mineral gym (**AH-0MUHMXWGC0058BO4**).**
  `GymMinerals` drops only the Mining Laser (AH-0MW9QMSI7005UU9P), so its
  Shield/Phase Shift/Teleport rewards come from the hold-full choice overlay. Because the choice can grant Teleport, the shared
  automatic-defence feed (`_updateAutoDefence()`) runs every tick —
  independent of `powerUpsEnabled` — so the ready Teleport warp is spent
  automatically when the ship is in danger; `canTeleport()` accepts a ready warp in addition to the opt-in drop layer. The effects registry ticks (and the
  HUD refreshes) every frame in all formation gyms, so a Phase Shift granted on
  teleport arrival expires normally. The overlay renders the caller's
  stored options, so the displayed label is the option applied.

- **Formation spawn** — builds offsets, creates each entity at
  `(baseX + col * spacingX, baseY + row * spacingY)`, and calls
  `add.existing()` so entities actually render (see §4.1).
- **HUD controls** — the `EXPLODE` / `SHOOT: ON/OFF` buttons, the status
  line, the bottom hint line, and the shared `← INDEX` back button. The
  in-canvas controls and right-aligned status line sit in the **bottom-right**
  (the hint line stays centred) so they never collide with the bottom-left
  anchored gym editor panels (AH-0MUAYB7O4009LWBF).
- **Update loop** — formation drift + respawn off the left edge,
  per-entity `applyFormationPosition()`, fire-bullet collection, bullet
  advance with four-edge wrap, and lifetime-based bullet expiry.
- **Shared projectile lifecycle** (AH-0MUII3CF00024EDM, gap 3) — the
  enemy-bullet advance + four-edge wrap + lifetime expiry above is owned
  once by `src/scenes/core/bulletLifecycle.ts` (`advanceWrappingBullets`),
  and player-bullet advancement (`advancePlayerBullets`, delegating to
  `advanceAndCull`) is shared too. Consumed by `PlayScene`,
  `GymFormationScene`, `GymWeapons` and `GymPowerUpsCombat` so the
  semantics cannot drift; bullets are never culled off-screen — they wrap
  across the seam and expire only by lifetime (AH-0MU960UTE001PTV0). The
  helper also **fades an enemy bullet out over the last 20 % of its
  lifetime** (AH-0MWJ9PMYF005N588): the sprite scales linearly from full
  size to nothing so expiry reads as a smooth dissolve, and the collision
  footprint tracks the shrinking sprite bounds (`getEnemyBulletRadius() ×
  graphics.scale`) so the bullet stays dangerous until it vanishes. The
  single definition and the cross-scene equivalence are pinned by
  `src/scenes/core/CombatScene.equivalence.test.ts`.
- **Shared enemy-fire dispatch** (AH-0MUII3BBW000XZ46, gap 2) — the
  archetype-key → `tryFire*` mapping lives once in
  `src/entities/enemyFire.ts`: `fireForEnemy(entity, enemyKey, now)` reads a
  single `ENEMY_FIRE_METHODS` table and normalises a `null`/single/array
  result to a bullet array. `PlayScene`, `GymFodderEnemies` and
  `GymPowerUpsCombat` all route through it, so a new archetype is wired by
  one table entry and every scene fires it with the same cadence. The helper
  takes the scene clock as an explicit `now` argument — never a frame-count
  accumulator — so the combat gym's fire timing matches the game's. The
  single definition is pinned by
  `src/scenes/core/CombatScene.equivalence.test.ts` and the
  dispatch/fallback behaviour by `src/entities/enemyFire.test.ts`.
- **Shared boss integration** (AH-0MUII3E5E006A93F, gap 6) — the boss
  advance (`_advanceBoss(dt)`) and the teleport boss-avoidance
  (`getAdditionalTeleportBodies()`) live once in `CombatScene` and are
  driven by each scene's own `tick(dt)`, so a single deterministic tick
  advances the boss with the same ordering relative to collisions in the
  shipped game and in `GymBoss`. A scene exposes its boss through the
  `getBoss()` accessor (`GymBoss` returns its single formation entity); the
  boss is also added to the teleport-avoidance body list. Phase minions are
  summoned from the shared `planMinionSpawns(phase)`
  (`src/waves/BossMinions.ts`) — the same plan the game uses — and advanced
  and fired on the shared tick through the overridable `onBossAdvanced(dt)`
  hook. The single definition is pinned by
  `src/scenes/core/CombatScene.equivalence.test.ts` and `GymBoss.test.ts`.

- **Wipe → 3 s countdown → respawn** (AH-0MTFXKA5Q003LBH5) — when every
  enemy is killed (`aliveCount === 0`, i.e. `alive === false` after
  `destroySelf()` — mid-explosion counts), the base scene starts a
  visible 3-second centred countdown (`Respawning in 3…2…1…`, driven by
  `tick(dt)` wall-clock seconds), clears enemy bullets, recreates the
  full formation at `config.startX/startY` with the original
  `count/spacing` geometry, resets `formationBaseX/Y`, hides the
  countdown, and plays `playSpawnSound()`. `shootEnabled` carries over;
  player bullets persist. The countdown is torn down on scene
  `SHUTDOWN` so a restart never leaks. Test seams:
  `isRespawnCountdownActive()`, `getRespawnCountdownRemaining()`,
  `getRespawnCountdownText()`. Core-library owned — every formation gym
  (`GymFodderEnemies` for every `enemyKey`) inherits it with no per-scene code.
- **Shared restart/teardown lifecycle** (AH-0MUII3FYN0072QRT, gap 10) — the
  per-run reset/teardown lives once in `CombatCoreScene.resetRunState()` /
  `teardownRunState()`. `create()` calls `resetRunState()`, which clears the
  active `EffectsRegistry` through the polymorphic `getEffectsRegistry()`
  accessor — so a gym that owns its own registry (every gym) is cleared by
  the same code as the shipped game — plus the shared bullet/effect/animation
  registries; `SHUTDOWN` calls `teardownRunState()`, which destroys those
  registries and resets the effects registry. `CombatScene` overrides both to
  add invulnerability, hit-count, teleport-arrival and bullet-impact state;
  `GymFormationScene`, `GymWeapons`, `GymPowerUpsCombat`,
  `GymPowerUpsUtility` and `GymPlayer` override them to add their own object
  families (enemies, drops, minerals, player, obstacles, HUD) and call
  `super` first. `GymPlayer` (now based on the shared `CombatScene`,
  AH-0MUAYB2XR007N10W) resets its ship, deterministic obstacle course and
  input bindings through the same pair. A stop/restart of any instance
  therefore starts with a clean registry
  and no leaked display objects, and the behaviour is pinned by the
  restart/teardown parity tests in `GymFormationScene.test.ts` and each gym's
  test file.

The generic geometry (formation offsets) lives in
`src/utils/formations.ts`:
`FormationOffset`, `buildVFormationOffsets`, `buildDiverFormationOffsets`,
`buildRectFormationOffsets`. These are pure functions — unit-test them
directly without booting a scene.

The `single` formation is **count-independent**: `buildSingleOffset` always
returns one centred offset because a `single` group represents exactly
**one** entity (the Boss), so its declared `count` must be `1`. Wave
accounting derives the number of enemies a group spawns from its builder via
`formationSpawnCount` — not the raw `count` field — so a wave's declared size
(`WaveManager.waveEnemyCount()`) always equals its planned spawns
(`planSpawns().length`). `validateWaveGroups` reports any `single` group whose
`count !== 1` (see §8.3).

**Formation & shot registries** (see §2.4): formation kinds map to builder
functions (`FORMATION_BUILDERS` / `getFormationBuilder(kind)` with a safe
`buildVFormationOffsets` fallback for unknown kinds), and shot patterns are
validated by `src/utils/enemyShotPatterns.ts` (`VALID ShotPattern` set,
`sanitizeShotPattern` → `'none'`). Together they keep `EnemyConfig` small
and `GymFodderEnemies` free of per-type branches.

### 2.2 Configuration contract

A concrete scene supplies an `EnemyFormationConfig<TEntity, TBullet>`:

```ts
const SCOUT_CONFIG: EnemyFormationConfig<Scout, ScoutBullet> = {
  sceneKey: 'GymScout',           // Phaser scene key == class name
  buildOffsets: buildVFormationOffsets, // (count) => FormationOffset[]
  count: SCOUT_FORMATION_COUNT,   // enemies in the formation
  spacingX: SCOUT_FORMATION_SPACING_X,
  spacingY: SCOUT_FORMATION_SPACING_Y,
  driftSpeed: SCOUT_FORMATION_DRIFT_SPEED,
  startX: SCOUT_FORMATION_START_X,
  startY: SCOUT_FORMATION_START_Y,
  player: PLAYER_SPAWN,        // spawn the Player ship here (see §7)
  statusLabel: 'scouts',          // status line: "SCORE: n/a — scouts: 6"
  hintText: 'E1 Scout gym — V-formation demo',
  createEntity: (scene, x, y, formationOffset) =>
    new Scout(scene, { x, y, formationOffset }),
  collectBullets: (scout, now) => fireForEnemy<ScoutBullet>(scout, 'scout', now),
};
```

| Field | Purpose |
|-------|---------|
| `sceneKey` | Phaser scene key — must equal the class name (`GymScout`). |
| `buildOffsets` | Formation geometry; reuse the builders in `src/utils/formations.ts`. |
| `count` / `spacingX` / `spacingY` / `driftSpeed` / `startX` / `startY` | Formation tuning constants — export them from the scene for tests. |
| `statusLabel` | Lowercase plural noun shown in the status line. |
| `hintText` | Bottom hint line. |
| `createEntity` | Factory for one enemy at an absolute position + its formation offset. |
| `collectBullets` | Called per entity per frame; returns any bullets that entity fired (empty array if none). Configs normally delegate to the shared `fireForEnemy(entity, enemyKey, now)` dispatcher (see §2.1) rather than mapping `tryFire*` names themselves. |
| `player` | *Optional* player spawn position `{x, y}` — when present the scene spawns the keyboard-controlled Player ship there with live combat interaction (see §7). |

### 2.3 Entity & bullet contracts

Entities must satisfy `FormationSceneEntity` (extend
`Phaser.GameObjects.Container` — this is what makes `add.existing` work):

```ts
interface FormationSceneEntity extends Phaser.GameObjects.GameObject {
  readonly alive: boolean;
  shootEnabled: boolean;
  readonly offset: FormationOffset;
  destroySelf(): void;
  applyFormationPosition(baseX, baseY, dt, spacingX, spacingY): void;
  /** Optional live-aim seam: update the fire/dive target to the player's
   *  current position. The base scene pushes this each frame (see §7). */
  setAimTarget?(x: number, y: number): void;
}
```

Bullets must satisfy `FormationSceneBullet`:

```ts
interface FormationSceneBullet {
  readonly graphics: Phaser.GameObjects.GameObject;
  vx: number;
  vy: number;
  lifetime: number;
  elapsed: number;
  /** Optional shared movement component driving the bullet's path (§2.10). */
  movement?: BulletMovementHandle;
}
```

A bullet's **path** is a shared `MovementComponent` (§2.10); `vx`/`vy` are the
launch kinematics it seeds the `constant` default from, so an entity that
configures no pattern keeps the shipped straight line.

See `src/entities/Scout.ts`, `src/entities/Diver.ts`, `src/entities/Tank.ts`
for reference implementations (the base class drives them).

---

## 3. Best practice: adding a new enemy gym scene

### 3.1 New-scene checklist

1. **Entity first.** Create `src/entities/<Name>.ts` with:
   - a `Container`-based class satisfying `FormationSceneEntity`,
   - a `tryFire…(now)` method returning `null`, a single bullet, or an
     array (whichever fits — the shared `fireForEnemy` dispatcher
     normalises it to an array),
   - `export`ed tuning constants and bullet types,
   - the shared `FormationOffset` type (import from `../utils/formations`).
2. **Formation geometry.** Reuse an existing builder from
   `src/utils/formations.ts`, or add a new pure builder there **with its own
   unit tests** (`src/utils/formations.test.ts`).
3. **Thin scene.** Create `src/scenes/gym/Gym<Name>.ts`:
   - `export class Gym<Name> extends GymFormationScene<Entity, Bullet>` —
     **no copied boilerplate**; only the config, constants, and thin
     type-preserving accessors (e.g. `get formationScouts()`).
   - Keep exporting the formation constants — tests import them.
   - Add test accessors matching this project's convention
     (`formation<Name>s`, `aliveCount`, `shootingEnabled`,
     `activeBullets`, `formationX`, `formationY` — the latter five come
     from the base class). Player accessors also come from the base
     (`getPlayer`, `getCursors`, `getPlayerHitCount`,
     `isPlayerInvulnerable`, `toggleShooting`).
4. **Discovery.** Put the scene at `src/scenes/gym/Gym<Name>.ts` — the gym
   index auto-discovers it (no registry edit). Put any shared/helper code in
   a **subfolder** (`src/scenes/gym/core/`, or `src/utils/` for pure
   helpers) so it is never listed as a scene entry.
5. **Tests.** Write `src/scenes/gym/Gym<Name>.test.ts` (auto-excluded from
   the index). Assert at minimum:
   - spawn count + display-list membership (every entity visible),
   - formation geometry (offset slots),
   - drift over time,
   - EXPLODE destroys one random alive enemy, no-op at zero,
   - SHOOT toggles off→on→off and gates new bullets,
   - the `← INDEX` button exists,
   - the player spawns at the scene's `player` config position, responds
     to the cursor keys, fights (player bullet ↔ enemy / enemy bullet →
     ship respawn), and live enemy aim tracks it (see §7),
   - wipe → 3 s countdown → respawn is automatic and needs **no
     per-scene code** — it is core-library owned (see §2.5); observe it
     via `isRespawnCountdownActive()` / `getRespawnCountdownRemaining()`.
6. **Audio + navigation.** `playSpawnSound()` / `playDestructionSound()`
   and `addBackToIndexButton()` are handled by the base class — do not
   re-add them. Entity-specific fire sounds go in `src/audio/effects.ts`
   and are orchestrated where the shots are produced: Swarm plays a
   single buzzing volley burst sound (`playSwarmBurstSound()`) from its
   entity-level `tryFireBurstBullet()` (no warning cue); Scout uses a
   per-entity two-phase tell — an advance cue (≥ 500 ms
   lead) at tell start, with the fire sound scheduled to start exactly at
   the cue's end so the two flow back-to-back with no dead gap; Phaser
   uses the same two-phase tell pattern (`playPhaserAdvanceCue()` +
   `playPhaserFireSound()`, scheduled at the cue's end); Tank plays an
   entity-level `playTankAdvanceCue()` mechanical-whine flowing with
   **no gap** into a heavy `playTankFireSound()` cannon thump, one
   cue+thump pair per radial burst inside `tryFireRadialBurst()` (the
   whine's ≥ 500 ms duration provides the advance
   lead); the Boss keeps its per-phase telegraph cue (`playBossPhaseCue()`)
   and plays `playBossFireSound()` once per attack volley; Diver plays
   `playDiverFireSound()` (short low/nasal crack)
   exactly once per spread burst from its entity-level `tryFireSpreadBurst()`
   (no advance cue — the fire sound alone is the tell).
   Audio-character decisions are made **per-enemy at implementation
   time** and may deviate from the GDD §7.3 catalog defaults (e.g. Tank's
   heavy thump vs the generic "short zap") — see the GDD §7.3 note.

7. **Destruction sound ownership.** The base class `GymFormationScene.explodeRandom()`
   plays `playDestructionSound()` for all enemies, unless the entity opts
   into a distinct sound via the optional `playDestructionAudio?()` seam on
   `FormationSceneEntity` — the base scene prefers the hook and falls back
   to the shared sound when it is absent. Every `BaseEnemy` implements the
   hook by delegating to the single centralised, data-driven mapping in
   `src/audio/enemyDestructionAudio.ts` (AH-0MXCCKKOS005GRWU, parent
   AH-0MXBYUK0W004CJVD AC4): the entity's resolved **weapon identity wins**
   (`minefield` → `playMineDestructionSound`, `seeker` →
   `playSeekerDestructionSound`, `laser` → `playLaserDestructionSound`), then
   the **archetype fallback** (`diver` → `playDiverDestructionSound`, `boss` →
   `playBossDestructionSound`), then the generic `playDestructionSound`.
   `PlayScene`, `GymFormationScene` and the shared `CombatScene.finaliseEnemyKill`
   all reach the same seam, so no scene branches on the enemy's identity.
   The shared **non-lethal enemy-hit** cue (`playEnemyHitSound`) is played
   from `CombatScene.resolveNonLethalEnemyHit` on both the bullet and AOE
   damage seams when a hit lands on a surviving hull (a force-field-absorbed
   hit stays silent; the Boss keeps its own `playBossHitSound`). Entity
   classes should NOT call `playDestructionSound()` in their `playExplosion()`
   — doing so would double-play the sound. This is a design decision per
   GDD §7.3 and the core-library best practices.

### 2.5 Wipe → countdown → respawn lifecycle (AH-0MTFXKA5Q003LBH5)

- **Signal:** `aliveCount === 0` — every `FormationSceneEntity.alive ===
  false` (single-hit enemies via `destroySelf()`; multi-hit enemies only after
  their last hit point is spent). Explosion VFX still playing
  counts as killed.
- **Countdown:** 3 s wall-clock (`tick(dt)`), visible centred text
  (`GAME_WIDTH/2, GAME_HEIGHT/2`, depth 100): `Respawning in 3…` → `2…`
  → `1…` → `Respawning…` (expiry). Observable via
  `isRespawnCountdownActive()` / `getRespawnCountdownRemaining()` /
  `getRespawnCountdownText()` (text overlay, hidden when inactive and
  reusable across wipes). Starts on the tick *after* the wipe is
  observed; races with drift respawn (`_respawnX()`) are orthogonal —
  wipe/respawn resets `formationBaseX/Y` to `startX/Y`.
- **Respawn:** clears enemy bullets only (player bullets persist),
  destroys old entities, recreates the formation via
  `config.buildOffsets(count)` + `config.createEntity()` at
  `startX/startY`-derived positions, restores `shootEnabled` across the
  respawn, refreshes `statusText`, hides the countdown, and calls
  `playSpawnSound()`. Fully repeatable — the next wipe starts a fresh
  countdown. The shared seam is `GymFormationScene.respawnFormation()`
  (protected); a subclass's manual respawn (e.g. `GymFodderEnemies._onRespawn`)
  syncs its live config then calls it (and clears player bullets itself when
  it wants a clean slate) rather than re-implementing the rebuild.
- **Scope:** core-library owned in `GymFormationScene`; inherited by
  every formation gym (including `GymFodderEnemies` for every `enemyKey`).
  `GymBoss` (multi-phase) is out of scope.
- **Tear-down:** `SHUTDOWN` cancels the countdown and hides the overlay
  so a scene restart never double-fires or leaks.

### 2.6 Wave-timeout carry-over in the enemy gyms (AH-0MUNS3ZQ1002DJ9S, AH-0MUNR5LM1004B223, AH-0MUK5ONAA0007YEX)

The shipped game's wave time-limit is mirrored by the enemy gyms as a
single shared implementation so the two cannot diverge. On timeout the
survivors are **kept** and carry over — there is no detonation and no
life/formation wipe (carry-over semantics, AH-0MUNS3ZQ1002DJ9S):

- **Shared state machine.** The timer, the depleting bar and the
  wipe→3 s countdown→respawn lifecycle live once in the shared
  `CombatScene` core (`startWaveTimeout` / `_advanceWaveTimeout` /
  `_onWaveTimeout` / `_drawWaveTimeoutBar` and the shared respawn countdown),
  so every combat gym opts in through the same hooks — a single kind of
  scene. `GymFormationScene` (and every `GymFodderEnemies` / `GymBoss` /
  `GymMinerals` subclass) and `GymPowerUpsCombat` all consume it.
- **Shared helper is a no-op.** `detonateWaveTimeoutSurvivors` in
  `src/scenes/core/waveTimeout.ts` is retained as a stable API but returns 0
  and destroys nothing; `WAVE_TIME_LIMIT_SECONDS` and the bar-geometry
  constants live there too. `PlayScene._timeoutWave` and the shared
  `CombatScene._onWaveTimeout` both call it, so the game and the gyms cannot
  diverge on the (now absent) penalty.
- **Opt-in.** `GymFormationScene` subclasses enable it through
  `EnemyFormationConfig.timeoutDuration` (seconds); `GymPowerUpsCombat` opts in
  by overriding `getWaveTimeoutDuration()`. `GymFodderEnemies` sets it to
  `WAVE_TIME_LIMIT_SECONDS` for every non-boss `enemyKey`, `GymMinerals`
  enables it for its asteroids-only field, and `GymPowerUpsCombat` enables it
  for its scout wave. The boss (`GymFodderEnemies` with the `boss` config) and
  `GymBoss` leave it unset, as do the enemy-free `GymPlayer`, `GymWeapons`
  and `GymPowerUpsUtility`.
- **Expiry flow.** On expiry survivors persist, the bar hides, and the shared
  3 s wipe→respawn countdown starts. At the countdown's end a **fresh
  formation spawns alongside the survivors** (`GymFormationScene`'s
  `respawnWithCarriedSurvivors`, or `GymPowerUpsCombat.respawnWave`), so both
  the survivors and the fresh formation must be cleared before the wipe is
  complete. A full wipe with no survivors falls back to a clean-slate
  `respawnFormation`/base reset. The timeout pauses while a countdown is
  active and restarts on every respawn.
- **The game keeps survivors physically continuous (AH-0MV9FUG4J008OHKA).**
  In `PlayScene`, `spawnWave()` was resetting the shared formation state on
  every wave boundary, so carried-over survivors snapped back to their spawn
  origins the moment the next wave spawned. It now preserves the continuing
  base whenever a formation survivor carries over: the drift position,
  direction and Diver anchors stay put, and a carried march block keeps its
  march state (fresh march spawns join the continuing block as one rigid
  body, mirroring `respawnWithCarriedSurvivors`). The fresh wave's enemies
  join the continuing base. A clean start with no survivors resets exactly
  as before.
- **UI.** A depleting top-of-screen bar mirrors `PlayScene._drawWaveTimer()`
  and shares its geometry constants and drawing code.
- **Parity guard.** `CombatScene.equivalence.test.ts` asserts the shared
  wave-timeout / countdown methods are defined exactly once (in the shared
  core) and that both gym bases resolve them to the same function objects, so
  a divergent copy cannot be re-introduced.
- **Tests.** `src/scenes/core/waveTimeout.test.ts` covers the no-op helper;
  `GymFormationScene.test.ts` covers the opt-in/expiry/carry-over-respawn
  behaviour (survivors + fresh formation must both be cleared),
  `GymFodderEnemies.test.ts` asserts every non-boss key enables it while the boss
  does not, and `GymMinerals.test.ts` / `GymPowerUpsCombat.test.ts` cover the
  newly-enabled gyms.

### 2.7 Wormhole spawn animation (AH-0MURBER4L00821RR)

When a wave (or formation gym) spawns enemies, each enemy emerges **at the
wormhole**, **transits** from there to its formation slot and grows from
**1 pixel to its full size** instead of appearing fully formed at its final
position. The same code runs in `PlayScene` and every formation gym, per the
gym-parity convention (§5.1).

**Timeline** (scene-tick seconds, not wall-clock — so deterministic
`scene.tick(dt)` tests drive it identically to a live run):

| Phase | Duration | Behaviour |
|-------|----------|-----------|
| Wormhole opens | 1 s | The wormhole VFX scales from 0.01 to full at the portal position. Each enemy holds at the wormhole origin, still at 0.01 scale. |
| Enemy grows & transits | 1.5 s | Each enemy eases from 0.01 scale to its full scale **and** travels from the wormhole origin to its formation slot (both ease-out cubic, in lock-step). It is fully arrived by the end of this phase (t = 2.5 s). |
| Wormhole closes | 0.5 s | The wormhole scales to zero and fades out. Enemies have already arrived. |

Total spawn-protection window = **3 s**. During that window the spawning
enemy is protected (AC4):

- **Player bullets pass through** — `CombatScene.onPlayerBulletHitsEnemy`
  returns `false` for a spawning enemy, so the bullet is not consumed and no
  damage is applied.
- **No body collision** — the player-body-vs-enemy pass in
  `CombatScene._handleCollisions` skips spawning enemies.
- **No shooting** — `fireForEnemy` returns `[]` for a spawning enemy, so
  firing is suppressed regardless of `shootEnabled`.
- **No mineral absorption** — the enemy-absorption loop in
  `collectMinerals` (`src/scenes/core/mineralLayer.ts`) skips spawning
  enemies.

**Transit movement (AH-0MV8BSMXC0097KLW).** Enemies do not pop into place:
they emerge from the wormhole and traverse to their formation slot, so the
spawn reads as cinematic and diegetic.

- `SpawnState` records the **origin** (`originX`/`originY`, captured at spawn
  time) and the **destination** (`destX`/`destY`, the formation slot).
- `startSpawnAnimation(enemy, scale, delay?, destination?)` accepts an
  optional destination — a fixed `{x, y}` or a **resolver function**
  re-evaluated every frame (so a drifting/marching formation's live slot is
  tracked and the enemy lands exactly on it, with no position pop when the
  spawn window ends). Callers that omit it (e.g. boss minions, which are not
  part of the wave's wormhole entry) keep the legacy in-place growth, so
  nothing else changes.
- During the wormhole-open delay the enemy **holds at the origin**; during
  the growth phase `updateSpawnAnimation` interpolates its position from the
  origin to the destination using the **same ease-out-cubic progress** as the
  scale growth. Because the eased progress reaches 1 at the end of the growth
  phase, the enemy is fully arrived at **t = 2.5 s — 0.5 s before the
  wormhole closes** and strictly inside the 3 s protection window. A final
  snap to the live destination guarantees the resting position is exact.
- Spawn positions and timing are otherwise unchanged: the formation slot is
  the destination, and nothing about wave pacing, counts, spacing or the
  protection window moves.
- Entities with autonomous positioning (`autonomousPositioning`, e.g. the
  Raider, whose patrol/attack state machine drives its own position) are
  exempt: they emerge at the portal and their own motion carries them out,
  avoiding a position pop when the spawn window ends. Entities without the
  spawning seam (`setSpawning` — the Boss, test stubs) are created straight
  on their slot with **no** spawn animation: shrinking them would strand them
  at 1 px, and the game spawns them fully formed (`PlayScene.spawnBoss`).
- The Diver's existing movement pipeline (dive phase, re-anchor glide) is
  untouched: transit only writes the container position while the entity is
  spawning, and the formation/dive logic takes over once the spawn state is
  cleared.
- **Boss phase minions** (`PlayScene._spawnMinions` / `GymBoss._spawnBossMinions`)
  are not part of a wave's wormhole entry, so they emerge **in place** with
  the same 1 px → full-size growth and the same spawn protection in both the
  game and the gym. `GymFormationScene`'s spawn-animation pass walks
  `getEnemyEntities()` (not just the formation entities), so a summoned
  minion's animation advances on the shared tick exactly as the Boss's own
  formation does.
- **Wave play in the level gyms** (`GymLevel`, and `GymBotTuning` which
  extends it) enters the same way the game's waves do: `spawnWave()` is given
  the wave's wormhole origin, creates every enemy there and starts the shared
  spawn animation with a live slot resolver. The portal opens at the
  **centre of the wave's formation** (`formationCentre` of the same shared
  formation builders that lay the wave out) — gyms have no ship, so
  `placeWavePortal()` returns that anchor unchanged. Enemies therefore travel
  at most **half the formation's diagonal**, never the full extent.

**Implementation.**

- `src/vfx/wormholeSpawn.ts` owns the wormhole VFX (`spawnWormholeOpen` /
  `spawnWormholeClose`), the dt-driven growth helpers
  (`startSpawnAnimation`, `updateSpawnAnimation`, `isEnemySpawning`) and the
  `WormholeController` shared lifecycle. The spawn state is stored as entity
  data, so any `Container`-based entity works.
- `BaseEnemy` exposes `isSpawning` / `setSpawning()` — the single flag every
  shared collision/fire/absorption gate reads.
- `PlayScene._spawnEnemy` instantiates each enemy **at the wave's resolved
  wormhole portal** (`_spawnEnemy(spawn, wormholeOrigin)`) instead of its
  formation slot, starts the animation with a destination resolver for the configured
  formation position (`spawn.startX/startY + offset × spacing`, tracking live
  drift/march state), and `PlayScene._updateSpawnAnimations` advances it
  before collisions so an enemy that finishes growing this frame is
  collidable on the same frame; the wormhole closes once every wave enemy has
  finished.
- `GymFormationScene` builds the same pattern for each formation entity
  through the shared `_spawnFormation()` helper (used by `create()` and the
  wipe→respawn / carry-over respawn paths): the entity is created at the
  portal (where the wormhole opens) with a destination resolver for its live
  formation slot. `_updateSpawnAnimations` advances/closes it, so
  `GymFodderEnemies` and the other formation gyms are in lock-step with the
  game — a respawned formation enters through a fresh wormhole exactly as the
  game's next wave does.
- `GymLevel.spawnWave()` does the same for the launched level's waves: the
  wormhole opens at the wave formation's **centre**
  (`GymLevel._resolveWavePortal()` → the shared `placeWavePortal()` with no
  player), every enemy is created there and transits to its live slot (drift
  tracked per frame), and `GymLevel._updateSpawnAnimations` advances/closes
  it before the shared collision pass — the same ordering as `PlayScene`.
- Both scenes expose a `finishSpawnAnimations()` test seam that completes the
  animation without advancing wave timers/asteroid spawns, so collision tests
  can observe fully-spawned enemies deterministically.

**Single-live lifecycle (AH-0MV9KHLV8006GMX6).** At most **one** wormhole is
live at a time. Both scenes owns a `WormholeController` (`vfx/wormholeSpawn.ts`):
`open(x, y)` first closes any still-open wormhole (so a second `spawnWave()` /
formation respawn never strands the previous one), and `close()` is idempotent.
The close is driven everywhere a live wormhole could otherwise be left behind:

- `_updateSpawnAnimations`/`finishSpawnAnimations` close once every entity has
  finished growing (scale→0, alpha→0, registry removal, destroy).
- `PlayScene._startTransition` closes any wormhole still open when a
  wave/level/boss transition begins — the normal close tick is gated behind
  the non-transition branch, so a mid-spawn timeout/carry-over no longer
  leaves the wormhole frozen on screen.
- `resetRunState` closes on run reset/restart.
- Gym formation respawns re-open a wormhole through the controller (which
  closes any previous first), keeping the gym matched to the game.

**Portal placement (AH-0MV8BR9Y70079TKC).** The wave wormhole is opened at
an **independent position well away from the player** — never at the first
enemy's formation slot — and every formation enemy is anchored **relative to
the portal** rather than to the screen. The shared rule lives once in
`src/vfx/wormholeSpawn.ts` (gym↔game parity, §5.1):

- `placeWavePortal()` is a pure function of (formation geometry, playfield
  bounds, player state) with an injected RNG (used only for exact-distance
  ties — deterministic replays stay deterministic). With **no player** (the
  formation gyms have no in-game ship) it returns the formation base
  unchanged, so gym behaviour is unchanged.
- **`D_MIN` = the largest of the formation's height or width**, derived from
  the planned wave's bounding box (`formationExtents(spawns)`) — the single
  source, never hard-coded per call site. The portal keeps `D_MIN` Euclidean
  distance from the player's live position **and** from its position
  projected `WAVE_PORTAL_TRAJECTORY_HORIZON_SECONDS` (2 s ≈ the
  open+growth window) along its current velocity vector (AC1/AC2).
- When the planned anchor already satisfies `D_MIN` it is kept untouched —
  the formation stays exactly where the wave designer placed it. Otherwise
  the nearest conforming candidate is chosen, so the formation displaces as
  little as possible. When **no** in-bounds candidate meets `D_MIN`, the
  furthest-available candidate is used and the position is still **never
  placed inside the player's hull radius + a safety margin** (AC4).
- `PlayScene.spawnWave()` derives the extents, calls `placeWavePortal()`
  with the player's live movement state, then translates every planned spawn
  onto the portal with `anchorSpawnsToPortal()` (portal-relative offsets —
  spacing, counts, offsets and wave pacing unchanged; a moved portal moves the
  whole formation with it). The gyms call the same `placeWavePortal()`
  without a player and lay the formation out from the returned base.
- `GymFormationScene._spawnFormation()` routes its entity placement through
  `computeFormationPosition(portal, …)` so both scenes share one code path;
  with the portal pinned to the formation base this is byte-for-byte the old
  arithmetic.

**Orbital-slot entry (AH-0MVEXVME1004SIIS).** A formation entity may expose a
**live formation-slot seam** (`formationSlot(baseX, baseY)` — currently the
Phaser). When it does, the wormhole transit targets the entity's **live
orbital slot** rather than its grid/line slot, so a spawning Phaser streams
out of the wormhole and settles directly onto the ring instead of appearing
in a line and snapping. This reuses the existing per-frame destination
resolver (`startSpawnAnimation`'s `destFn`):

- `PlayScene._spawnEnemy` and `GymFormationScene._spawnFormation` resolve
  `entity.formationSlot(baseX, baseY)` every frame when the seam is present;
  every other enemy keeps the grid destination, unchanged.
- The orbital maths lives **once** in `src/utils/formations.ts` —
  `orbitalPhaseAngle(index, count)` (`phase_i = i × 2π / count`, default count
  `DEFAULT_ORBITAL_FORMATION_COUNT = 4`), `orbitalPhaseIndex(offset)` and
  `computeOrbitalSlot(baseX, baseY, phase, radius, elapsedAngle)` — and is
  consumed by `PhaserEntity.applyFormationPosition` and, through the same
  seam, by the two scene resolvers, so the game and the gym cannot diverge
  (gym↔game parity, §5.1).
- `buildOrbitalPhaseOffsets(count)` stamps the group's actual size on each
  offset (`phaseCount`), so a scaled group (e.g. the difficulty sequencer's
  `phaser × 12`) produces twelve distinct slots rather than repeating four
  phases; single-entity constructors keep the four-point square.
- Because the destination is re-resolved each frame and `applyFormationPosition`
  uses the **same** shared helper, the Phaser lands on its live orbital slot
  with no visible position jump when the spawn window ends (post-spawn delta
  ≤ 1 px). The `isSpawning` gates and the 3 s protection window are unchanged.

**Tests.** `src/vfx/wormholeSpawn.test.ts` covers the VFX tween parameters,
  the dt-driven growth curve, the **transit movement** (origin/destination
  recorded in the spawn state, holding at the origin through the open delay,
  moving toward the destination in lock-step with growth, arriving exactly on
  it by the end of the 3 s window, monotonically dt-driven and never
  overshooting, and staying put when no destination is supplied), the
  `WormholeController` single-live lifecycle, and the placement/anchoring
  helpers (`placeWavePortal`:
  far-anchor fast path, near-player rejection, trajectory projection,
  no-safe-candidate fallback, hull safety, gym no-player path;
  `anchorSpawnsToPortal`: portal-relative translation preserving spacing);
  `PlayScene.test.ts` (describe “wormhole spawn animation” and “wave portal
  placed away from the player”) and
  `GymFodderEnemies.test.ts` (describe “wormhole spawn animation parity”)
  cover the transit from the wormhole origin to the formation destination
  (game and gym, including arrival within the 3 s window) and the
  spawn-protection gates **during transit** in both scenes plus the regression cases
  (second `spawnWave()` while a wormhole is live, transition/timeout
  mid-spawn, a gym wipe→respawn re-opening one wormhole, and the portal
  staying ≥ `D_MIN` away from the player and its trajectory).
  `GymLevel.test.ts` (describe “wormhole emergence parity") covers the level
  gym side: every wave enemy emerges from a wormhole **centred on the wave's
  formation** (no enemy travels more than half the formation diagonal),
  arrives exactly on its slot, transits dt-driven inside the 3 s window, and
  keeps the spawn-protection gates mid-transit. `GymBoss.test.ts` covers the
  boss-minion case (in-place growth + protection, matching the game) and
  asserts the Boss itself is **not** shrunk to the 1 px starting scale.

### 2.8 Formation movement components (AH-0MXCF2Q1F0054NCU, survey AH-0MXCF2UUN005QUAQ)

An enemy's movement is a **swappable component**, not a method body. The
contract (`MovementComponent`: a pure, seeded `step(state, dt) → { x, y }`
plus an id) lives in `src/scenes/core/movementComponent.ts`; the archetype →
component map and the one shared registry, `ENEMY_MOVEMENT_REGISTRY`, live in
`src/scenes/core/enemyMovement.ts`. Because every entity registers with that
singleton and every scene spawns through the shared factory, gym↔game parity
is structural — a scene owns no movement registry of its own (§2.8.1).

**One seam.** `BaseEnemy.applyFormationPosition` is the only formation-body
seam: it writes the frame's live inputs into the component state, steps the
registered component, adds the returned offset to
`movementOrigin(...)` and calls `setPosition`. Archetypes customise it through
three hooks — `prepareMovementState` (per-frame inputs), `movementOrigin`
(what the offset is applied to) and `afterMovement` (non-movement side effects
the old bodies also did: dive audio, the Swarm's tilt, the Phaser's tell).

| Archetype | Component id | Notes |
|-----------|--------------|-------|
| Scout | `scout-wiggle` (explicit only) | No default component (AH-0MYAIN24X003UT2E): its motion is the shared free movement path — the unique `diagonal-run` shape (§2.9). `scout-wiggle` stays registered so an explicit `movementId` still attaches it |
| Tank | `tank-hold-move` (explicit only) | No default component (AH-0MYAIN24X003UT2E): its motion is the shared free movement path — the unique `vertical-patrol` shape (§2.9). `tank-hold-move` stays registered so an explicit `movementId` still attaches it |
| Phaser | `phaser-orbit` | orbital slot around the formation centre; the initial phase comes from the formation offset as a pre-seed (no extra rng draw), and `formationSlot()` reads the same component phase. Keeps this component and layers the shared free `circular-orbit` movement path on top (AH-0MYAIN24X003UT2E, §2.9) |
| Swarm | `swarm-cluster-drift` | spacing is written into the component state each tick; the cluster index is a pre-seed. Keeps this component and layers the shared free `spiral` movement path on top (AH-0MYAIN24X003UT2E, §2.9) |
| Diver | `diver-state-machine` | returns absolute world coordinates (its dive arc runs from an absolute slot to an absolute target), so it anchors at the origin; audio and the re-anchor latch run from the component's state transitions in `afterMovement` |

**Runtime switching.** `enemy.movementId = '<registered-id>'` swaps the
component on a live enemy; the registry replaces the state and re-seeds it, so
the new motion starts on the next tick with no stale phase. A config's
optional `movementId` field (on every formation archetype's config) selects a
component at construction instead of the archetype default. Entities release
their registry entry on `destroy()`, so long runs do not accumulate state.

When adding a new formation archetype, register a component in
`scenes/core/enemyMovement.ts` and let `BaseEnemy` drive it — do not add a new
`applyFormationPosition` body.

**Intentional exceptions (the complete survey).** Every entity class that
still overrides `applyFormationPosition` is listed here with the reason and,
where it delegates, the shared module that owns its arithmetic. The survey is
complete over `src/entities/` — the only other definition is the
`BaseEnemy` seam above — and `src/entities/movementComponentSurvey.test.ts`
fails if a class is added, removed or left undocumented, or if a wired
archetype reintroduces a local body. Documenting an exception here is part of
the convention: do not silently fork a formation archetype.

| Entity | Why it keeps its own seam | Shared module it delegates to |
|--------|---------------------------|-------------------------------|
| `Asteroid` | No-op: asteroids move independently (roaming physics) | — |
| `Boss` | Anchor only: boss movement is driven by its own `update()` phases | — |
| `Capturer` | Formation slot plus its own steal-beam phase | — |
| `Centipede` | Chain-driven; autonomous positioning | `scenes/core/centipedeChain.ts` |
| `Ghost` | Own wander steering | `scenes/core/ghostSteering.ts` |
| `Grunt` | Own homing steering | `scenes/core/gruntSteering.ts` |
| `Harvester` | No-op: seeks minerals independently | — |
| `LaneTraffic` | No-op: lane movement is independent | — |
| `OrbitalStrike` | Targets its own strike target (uninitialised strikes sit on the slot for gym parity) | — |
| `Raider` | Patrol steering; autonomous positioning | `scenes/core/raiderPatrol.ts` |

`Grunt`, `Ghost`, `Centipede` and `Raider` therefore keep their own seam but
still compute their motion through the shared pure module — the exception is
the *seam*, never a private copy of the steering arithmetic.

#### 2.8.1 Gym↔game registry parity

The registry is a **seam below every scene**: `PlayScene` and every gym spawn
formation enemies through the shared `createEnemyFromConfig` factory, each
entity registers with the one `ENEMY_MOVEMENT_REGISTRY`, and
`BaseEnemy.applyFormationPosition` steps that registration. No scene touches
the registry, and none constructs one — so the same component drives an
archetype in a gym and in the game by construction (AGENTS.md § Game
Architecture Conventions). `GymBotTuning` inherits the seam through
`GymLevel`; gyms whose only enemies are documented exceptions (`GymMinerals`
— `Asteroid`, `GymCentipede` — `Centipede`, `GymRechargeTuning` — `Raider`)
run their own seam as recorded above. The per-gym record lives in
[`docs/GYM_PARITY.md` § Formation movement components](./GYM_PARITY.md#formation-movement-components-ah-0mxcf2uun005quaq).

The automated proof is `src/scenes/core/movementComponent.test.ts` (contract
and registry, including swap-state reset),
`src/entities/enemyMovementWiring.test.ts` (a swap-in/swap-out case for every
ordered pair of registered components on a live enemy) and
`src/entities/movementComponentSurvey.test.ts` (the §2.8 survey, the single
registry construction/consumer, and the factory-only spawn path).

### 2.9 Shared movement-path vocabulary (AH-0MXCE29Y80029ADH)

The formation enemies used to ride one global horizontal oscillation (`driftX`
in `PlayScene` / `GymLevel`), so every archetype traced the same path. The
shared, pure, seeded **movement-path vocabulary** in
[`src/scenes/core/movementPaths.ts`](../src/scenes/core/movementPaths.ts)
(epics AH-0MXBYRJ1G005YWRW and AH-0MYA3O5SQ00179KN, foundation item
AH-0MXCE29Y80029ADH) defines eleven paths as pure step functions: the six
confirmed legacy paths plus five **structural** shapes.

| Path | Mode | Character | Pure step |
|------|------|-----------|-----------|
| `weave` | tethered | lateral sinusoidal travel (configurable amplitude / frequency) | `stepWeave` |
| `swoop` | tethered | periodic curved break-away sortie that rejoins the slot | `stepSwoop` |
| `loop` | tethered | figure-eight excursion that returns to the slot | `stepLoop` |
| `strafe` | tethered | descend a fixed distance, traverse, then hold | `stepStrafe` |
| `bounce` | tethered | curved bank in from an edge that settles on the slot | `stepBounce` |
| `slot-swap` | tethered | ease over to a partner slot and back, over time | `stepSlotSwap` |
| `diagonal-run` | free | constant-speed diagonal crossing reflecting in a travel box (120 px/s at π/4, ±120 px × ±80 px) | `stepDiagonalRun` |
| `vertical-patrol` | free | purely vertical oscillation about the spawn anchor (48 px amplitude at 2 rad/s) | `stepVerticalPatrol` |
| `spiral` | free | tight repeating spiral whose radius winds in and out (8–32 px at 8 rad/s) | `stepSpiral` |
| `circular-orbit` | free | continuous constant-radius circular orbit (40 px at 4 rad/s) | `stepCircularOrbit` |
| `diagonal-wave` | free | diagonal travel (120 px/s at π/7) with a faster perpendicular weave (18 px at 6 rad/s) | `stepDiagonalWave` |

**Free vs tethered anchoring.** `MOVEMENT_PATH_ANCHOR_MODE` publishes each
path's `free` or `tethered` classification. A **free** run
(`isFreeMovementPathRun`) anchors at the entity's spawn base: the shared
`driftX` slide is dropped for it and it never returns to a formation slot.
A **tethered** run (or no path) keeps the retained `driftX` base (or the live
march state) and returns exactly to its slot. The one shared
`resolveMovementPathBase` helper resolves the anchor base (writing into the
caller's scratch, allocation-free) so the game and every gym make the same
choice; `FREE_PATH_ARCHETYPE_PATH_ID` names the five shipped free-path
archetypes for the bot hazard layer.

**Tethered grid-stepping descent (march).** The classic Space Invaders block
is the eighth in-scope archetype. It layers no per-entity path: its unique
shape is the **tethered** grid-stepping descent of
[`src/scenes/core/marchFormation.ts`](../src/scenes/core/marchFormation.ts)
(`MARCH_PATH_ID = 'march'`, `MARCH_ANCHOR_MODE = 'tethered'`) — it steps
sideways, reverses and drops at the arena edge, speeding up as it thins.

**Layering vs anchoring.** A tethered path returns an **offset** (px) relative
to the formation slot the scene's positioning pass derives from the retained
`driftX` base (or the live march state); a free path returns an offset around
the spawn anchor itself. `BaseEnemy` owns the per-entity run
(`movementPathRun`, built once from `config.movementPath` via
`createMovementPathRun` with the entity's existing seeded `rng`), so two
seeded runs replay identically.

**One seam, consumed by every scene.** The scene positioning loops resolve the
anchor base with `resolveMovementPathBase` and add
`advanceMovementPath(entity.movementPathRun, dt)`:

- `PlayScene._moveEnemies` — the game;
- `GymFormationScene.tick` — every formation gym (inherited by
  `GymFodderEnemies`, `GymPerformance`, …);
- `GymLevel._moveEnemies` — the level/launch gym.

`advanceMovementPath` returns the run object itself (or the frozen
`ZERO_PATH_OFFSET` when the entity carries no path), so the hot loop allocates
nothing per frame and an entity without a path stays byte-for-byte where the
drift alone puts it. A run composes several paths in spec order; a run is free
only when every entry is free.

**Relation to §2.8.** The movement components drive an archetype's *local body
motion* (the Phaser orbit, …); a movement path is the *formation-layer flight
path* added on top of the base drift. Archetype upgrades and the net-new path
owners attach their path through `config.movementPath` without a per-scene
copy.

**Adopted archetypes.** Every in-scope archetype now owns one unique shape,
pinned by the eight-archetype roster test in
`src/entities/enemyMovementWiring.test.ts`. The **Scout**'s default
`movementPath` is `SCOUT_MOVEMENT_PATH` — the free `diagonal-run` shape
anchored at spawn (a constant 120 px/s diagonal at π/4 reflecting inside its
±120 px × ±80 px travel box), replacing its old local 2 px `scout-wiggle`
component (kept registered for an explicit `movementId`). `Scout.test.ts` pins
the trajectory against `stepDiagonalRun` and fails if the path is replaced by
plain `driftX`; `CombatScene.equivalence.test.ts` proves the game and
`GymLevel` position a Scout identically.

The **Tank**'s default `movementPath` is `TANK_MOVEMENT_PATH` — the free
`vertical-patrol` shape (a 48 px vertical amplitude at 2 rad/s about its spawn
anchor, never leaving its column), replacing its old local `tank-hold-move`
component (kept registered for an explicit `movementId`). `Tank.test.ts` pins
the trajectory against `stepVerticalPatrol`, and
`CombatScene.equivalence.test.ts` proves the game and `GymLevel` position a
Tank identically.

The **Phaser** keeps its `phaser-orbit` ring component and layers
`PHASER_MOVEMENT_PATH` — the free `circular-orbit` shape (a continuous
constant 40 px radius at 4 rad/s about its spawn anchor) — through
`config.movementPath`, so the ring and the path compose without either owning
the other and the Phaser never returns to a formation slot. `Phaser.test.ts`
pins the trajectory against `stepCircularOrbit` and the retained ring, and
`CombatScene.equivalence.test.ts` proves the game and `GymLevel` position a
Phaser identically.

The **Swarm** keeps its `swarm-cluster-drift` component and layers
`SWARM_MOVEMENT_PATH` — the free `spiral` shape (radius winding between 8 px
and 32 px at 8 rad/s about its spawn anchor) — through `config.movementPath`,
so the cluster swirls about its anchor instead of sliding on the formation
base. `Swarm.test.ts` pins the path against `stepSpiral` and the retained
cluster drift, and `CombatScene.equivalence.test.ts` proves the game and
`GymLevel` position a Swarm identically.

The net-new **Swooper** (AH-0MXCE2GCY007CE69) owns the **tethered** `swoop`
excursion as its unique shape: `SWOOPER_MOVEMENT_PATH` is the `swoop` entry
alone — a 2.2 s idle gap and 1.1 s arc with 90 px lateral / 36 px vertical
peaks and a seeded lateral side that mirrors after every completed sortie,
returning exactly to the slot. `Swooper.test.ts` pins the trajectory
tick-for-tick against the shared `stepSwoop` (bounded, seeded and mirrored)
and a distinct body silhouette; `CombatScene.equivalence.test.ts` proves the
game and `GymLevel` position a Swooper identically, and the dedicated
`GymSwooper` scene runs the shared factory + path code and is recorded in
[`docs/GYM_PARITY.md`](./GYM_PARITY.md).

The net-new **SineWaver** (AH-0MYAIN24X003UT2E) owns the **free**
`diagonal-wave` shape as its unique behaviour: `SINEWAVER_MOVEMENT_PATH` is
the `diagonal-wave` entry alone — diagonal travel at 120 px/s and π/7 while
weaving perpendicular to the travel axis (18 px at 6 rad/s) inside its
reflecting ±120 px × ±60 px travel box, anchored at spawn with no slot return.
`SineWaver.test.ts` pins the trajectory tick-for-tick against the shared
`stepDiagonalWave` (bounded and reflecting) and a distinct body silhouette;
`CombatScene.equivalence.test.ts` proves the game and `GymLevel` position a
SineWaver identically, and the dedicated `GymSineWaver` scene runs the shared
factory + path code and is recorded in [`docs/GYM_PARITY.md`](./GYM_PARITY.md).

The net-new **Looper** (AH-0MXCE2HH9004ZEHJ) owns the **tethered**
figure-eight `loop` excursion as its unique shape: `LOOPER_MOVEMENT_PATH` is
the `loop` entry alone, running continuously (zero idle gap) at a 2.6 s period
with a 64 px lateral radius and ±24 px vertical excursion (`radiusY = 48`),
returning exactly to the slot on every cycle with the phase seeded per entity.
`Looper.test.ts` pins the trajectory tick-for-tick against the shared
`stepLoop` (continuous, bounded and returning to the slot) and a distinct
figure-eight body silhouette; `CombatScene.equivalence.test.ts` proves the
game and `GymLevel` position a Looper identically, and the dedicated
`GymLooper` scene runs the shared factory + path code and is recorded in
[`docs/GYM_PARITY.md`](./GYM_PARITY.md).

The automated proof is `src/scenes/core/movementPaths.test.ts` (the legacy
six-path vocabulary, geometry, determinism and the allocation-free run
stepper), `src/scenes/core/movementPaths.structural.test.ts` (the five
structural shapes, free/tethered metadata, bounds and non-repeating motion),
the `EPIC_SHARED_HELPERS` registration of the path step functions and
`advanceMovementPath` in `src/scenes/core/CombatScene.equivalence.test.ts`,
and the eight-archetype roster + free/tethered classification test in
`src/entities/enemyMovementWiring.test.ts`. The per-gym record lives in
[`docs/GYM_PARITY.md` § Shared movement-path seam](./GYM_PARITY.md#shared-movement-path-seam-ah-0mxce29y80029adh).

### 2.10 Shared bullet movement components (AH-0MXC4421N000KJ76)

Projectile motion now consumes the **same `MovementComponent` contract** as
enemy movement (§2.8): a bullet's path is its component, not hard-coded
`vx`/`vy` integration. The bullet-specific registry lives once in
[`src/scenes/core/bulletMovement.ts`](../src/scenes/core/bulletMovement.ts)
(`BULLET_MOVEMENT_REGISTRY`, a `MovementComponentRegistry`), and the one
shared lifecycle
([`src/scenes/core/bulletLifecycle.ts`](../src/scenes/core/bulletLifecycle.ts))
steps the bullet's component and adds the returned **displacement** to the
view position before the unchanged four-edge wrap, fade and lifetime expiry.

| Pattern id | Character | State / tuning |
|------------|-----------|----------------|
| `constant` | straight line at `vx`/`vy` — the shipped default for every existing weapon and enemy bullet | `vx`, `vy` (no rng draw; returns exactly `vx·dt`, `vy·dt`) |
| `weave` | forward travel at launch speed plus a lateral sinusoid perpendicular to the heading | seeded `phase`, `amplitude` (px, default 28), `frequency` (rad/s, default 6) |
| `sine` | heading sweeps sinusoidally around the launch angle at constant speed | seeded `phase`, `amplitude` (rad, default 0.5), `frequency` (rad/s, default 5) |
| `accelerate` | forward travel along the launch heading, speed ramps up to a bounded ceiling | `acceleration` (px/s², default 60), `maxSpeed` (px/s; defaults to launch speed × 2) — draws no rng |

**Seeded and deterministic.** `weave` and `sine` seed their initial phase
from the firing entity's existing seeded `rng` seam (`BaseEnemy._rng`) via
`createBulletMovement`'s `seedState`; `constant` never draws from the rng, so
wiring bullets onto components perturbed no existing enemy's rng sequence.
Both non-straight patterns preserve the launch heading at `t = 0` and derive
the whole path from the seeded phase, so seeded runs and replays are stable.

**Config surface.** Any enemy can select any registered pattern through its
`bulletMovement` config (`BulletMovementSpec`: `{ pattern, params? }`) — the
`BaseEnemy` subclasses' firing methods attach `createBulletMovementHandle(...)`
to each bullet as `movement`; a bullet identity (`EnemyBulletVisual` in
`src/utils/bulletVisuals.ts`) may also declare a default `movement` alongside
its shape/colour. An entity's own `bulletMovement` wins over the identity
default. Shipped wiring: **SineWaver** fires seeded `sine` shots, **Swooper**
fires seeded `weave` shots and the **Scout** fires bounded `accelerate` shots
(the march block and custom keys pass an explicit `constant` spec, so they keep
the historical straight aimed shot); every other existing shooter keeps
`constant` (no `movement` handle ⇒ the lifecycle lazily attaches the
`constant` component from `vx`/`vy`, bit-identical to the old integration). A
plain bullet object can also carry `movementPattern` to pick a pattern
directly.

**Why a lightweight handle.** Enemies use `MovementComponentRegistry.create`
for long-lived swap/release tracking; bullets are numerous and short-lived, so
`createBulletMovement` resolves the component from the shared registry and
holds a per-bullet state object + handle directly. The contract, seeding and
pattern definitions are still shared, and `bulletLifecycle`'s hot loop keeps
its allocation and per-bullet operation budget.

**Scope.** Wrap, lifetime expiry, the final 20 % shrink/cull window and
collision hit-radius stay in `bulletLifecycle.ts`; player bullets keep their
reflective wall-bounce seam and also advance through the `constant` component.
The shared lifecycle is consumed unchanged by `PlayScene`,
`GymFormationScene`, `GymWeapons`, `GymPowerUpsCombat` and `GymLevel`, so a
pattern used in a gym behaves identically in the game.

**Automated guards.** `src/scenes/core/bulletMovement.test.ts` pins the
registry, `constant` bit-identity, seeded determinism for `weave`/`sine`, the
arena-crossing proof (a seeded patterned enemy bullet reaches the player's
side), wrap/fade/expiry preservation and game↔gym path identity;
`src/entities/bulletMovementWiring.test.ts` pins the SineWaver/Swooper defaults,
the config override and that straight shooters still draw no extra rng.

### 2.11 Per-frame projectile behaviour seam (AH-0MXCCKH9S0061NC7)

The threats that need non-straight projectiles — homing missiles, mines and
telegraphed beams — do not add a second projectile loop. The shared lifecycle
`advanceWrappingBullets` takes an optional target (the live player position)
and steps an optional per-bullet **behaviour** (`bullet.behaviour`) before
integration, through [`src/scenes/core/bulletBehaviour.ts`](../src/scenes/core/bulletBehaviour.ts)
(`createBulletBehaviour`), so `PlayScene` and every combat gym run the same
code.

| Kind | Per-frame behaviour |
|------|---------------------|
| `straight` | none — the absent-behaviour fast path |
| `homing` | rotates `heading` toward the live target, bounded by `turnRate` rad/s and clamped at the target heading (no overshoot); the lifecycle steers the bullet's velocity at its own speed |
| `mine` | arms after `armDelayMs`, then latches `triggered`/`live` when the target enters `triggerRadius` (proximity); the deployed bullet's bounded weapon-owned lifetime expires it harmlessly |
| `beam` | telegraph clamped up to `MIN_BULLET_TELEGRAPH_MS` (500 ms), then `live` for `durationMs`, then over |

The behaviour step is pure and allocation-free (a spawn-time handle, no
per-frame object) and runs on the bullet's scaled `step` (Chrono slow motion
applies). The shipped `seeker` weapon (AH-0MXCCKIO3004O9HA) is the first
consumer of the `homing` kind: its missile rotates toward the live player at a
bounded turn rate for a bounded lifetime, so out-turning or outlasting it is
real counterplay (§8.7). A mine's armed/triggered state is consumed by the **shared combat
collision pass** (`CombatScene._handleCollisions`): an armed, triggered mine
detonates with the shared impact flash/cue and player-hit path (Force Field
defuses one charge, invulnerability respected), so `PlayScene` and every gym
resolve mines through the same code (AH-0MXCCKHYY004C4PR). A bullet with no behaviour — or an explicit `straight` one — is
unchanged: four-edge wrap, lifetime expiry and the 20 % fade window stay
byte-identical. With no target supplied nothing steps, so a scene that forgets
the player leaves behaviours frozen rather than mis-firing.

**Hard caps.** `MAX_BEHAVIOUR_PROJECTILES` (64) bounds the behaviour-driven
projectiles stepped per advance call (oldest-first; the newest excess advance
straight until a slot frees on expiry) and `MAX_BEHAVIOUR_STEPS_PER_FRAME`
(64) bounds behaviour step invocations per call (one per kind today; tracked
separately so a future multi-step behaviour cannot raise the ceiling
silently). `PlayScene`, `GymFormationScene`, `GymPowerUpsCombat`,
`GymLevel` and `GymRechargeTuning` all pass their live player as the target.

**Beam hazard.** `src/scenes/core/enemyBeamHazard.ts` is the shared stationary
telegraphed-beam hazard (`createEnemyBeamHazard`): it reuses the beam timing
(telegraph clamp, live window, expiry), adds the non-wrapping segment capsule
test, a 0.4 s continuous-contact dwell (`BEAM_CONTACT_DAMAGE_MS`) before the
damage-once-per-activation latch, the shared charge-tell flash/width schedule
(`beamTellFlashOn` — accelerating from every 0.5 s; `beamTellWidthPx` —
growing to the lethal width) and the shared escape-margin/corridor geometry
helpers (`beamEscapeDistancePx`, `beamHitCorridorHalfWidthPx`). The
shipped `laser` weapon (AH-0MXCCKJD8007AVNT) consumes it: the weapon spawns a
station-keeping marker bullet carrying the hazard handle, `bulletLifecycle`
steps the hazard clock, `CombatScene._handleCollisions` consumes its
damage-once hit, and `src/vfx/enemyLaserBeam.ts` renders the lane-band charge
tell and violet beam column from the hazard geometry — so `PlayScene` and
every gym resolve the beam with no scene-local code. The shared laser
tunables are a 2000 ms charge tell (`LASER_TELL_MS`), a 700 ms bounded live
window (`LASER_DURATION_MS`), a 12 px beam width (`LASER_BEAM_WIDTH_PX`,
capsule half-width = width / 2 + target radius, 16 px with the 20 px ship),
the 0.4 s contact dwell, and a per-arena cap of 3 beams charging or live at
once (`MAX_CONCURRENT_LASER_BEAMS`; extra Phasers defer deterministically
without consuming cadence or RNG, AH-0MYA3MBTV005QEY3).

**Automated guards.** `src/scenes/core/bulletBehaviour.test.ts` (every kind,
the no-behaviour fast path, lifecycle stepping, target absence and cap
enforcement), `src/scenes/core/enemyBeamHazard.test.ts` (telegraph, geometry,
damage-once, no wrap), the behaviour-path budget/allocation guard in
`src/scenes/core/bulletLifecycle.test.ts` (two target-relative view reads per
behaviour bullet-frame) and the target-wiring guard in
`src/scenes/core/CombatScene.equivalence.test.ts`.

### 3.2 Existing scenes (reference implementations)

| Scene | Entity | Formation | Fire pattern | Audio |
|-------|--------|-----------|--------------|-------+-------|
| `GymScout` | `Scout` | V (offset columns +2/row) | aimed shot (single) | advance cue (≥ 500 ms) + fire sound scheduled at cue end (entity-level, per aimed shot, no gap between cue and fire sound) |
| `GymDiver` | `Diver` | diamond/chevron | spread burst (array) | `playDiverFireSound()` once per spread burst (entity-level, no advance cue); dive-phase sounds — `playDiverDiveStartSound()` once at the FORMATION→DIVING transition plus a refcounted shared sustained dive voice (`playDiveSound()`/`stopDiveSound()`, a ~2 s **baked loop**, stopped at the end of the dive / destroy regardless of the **variable** dive duration — the dive runs at a fixed speed, so its duration scales with path length, AH-0MW0TY1AY003TDFC); distinct `playDiverDestructionSound()` via the optional `playDestructionAudio?()` seam (once per destruction) |
| `GymTank` | `Tank` | 3-column rectangle | radial burst (array) | mechanical-whine advance cue (≥ 500 ms) + cannon thump (entity-level, one cue+thump pair per burst inside `tryFireRadialBurst()`, no gap between cue and thump) |
| `GymSwarm` | `Swarm` | loose 3–5 clusters (`buildSwarmClusterOffsets`) | coordinated burst (single per member) | volley burst sound (`playSwarmBurstSound()`, entity-level, once per volley, no advance cue) |
| `GymSwooper` | `Swooper` | config-driven `rect` formation (`swooper` CSV row) | aimed shot (single, shared Scout tell) | shared Scout advance cue + fire sound at cue end (entity-level, per aimed shot, no gap) |
| `GymSineWaver` | `SineWaver` | config-driven `rect` formation (`sine-waver` CSV row) | aimed shot (single, shared Scout tell) | shared Scout advance cue + fire sound at cue end (entity-level, per aimed shot, no gap) |
| `GymLooper` | `Looper` | config-driven `rect` formation (`looper` CSV row) | aimed shot (single, shared Scout tell) | shared Scout advance cue + fire sound at cue end (entity-level, per aimed shot, no gap) |
| `GymBoss` | `Boss` | single entity (centred) | spread / spiral / pulse / desperation (phase-gated) | per-phase telegraph cue (`playBossPhaseCue()`) at telegraph start + `playBossFireSound()` once per volley (entity-level) |
| `GymMiniBoss` | `MiniBoss` | single entity (centred) | config-driven per-phase set (spread / spiral / pulse / combined) with configurable HP, colour and optional per-phase minions | shared Boss cues (per-phase telegraph + once-per-volley fire sound) |

`GymBoss` also consumes the shared boss hooks (§2.1): its `tick(dt)`
advances the Boss through `CombatScene._advanceBoss`, teleports avoid the
boss via the shared `getAdditionalTeleportBodies()`, and its phase minions
are summoned from the shared `planMinionSpawns()` plan and advanced on the
same tick path through `onBossAdvanced()` — so the gym Boss runs the same
code as the shipped game's Boss (AH-0MUII3E5E006A93F).

### 3.3 Config-driven mini-bosses (`MiniBoss` / `GymMiniBoss`)

The mini-boss family (`src/entities/MiniBoss.ts`, AH-0MVCRAYSH0014BQJ) is the
config-driven parallel of the Boss: it **extends** `Boss`, so the telegraph →
volley → interval cycle, the per-phase health bar, the damage/defeat result,
figure-of-eight movement and the shared `CombatScene._advanceBoss` tick are
the single shipped implementation. `Boss` gained only additive,
default-preserving config hooks (`phaseCount`, `hitPointsPerPhase`,
`bodyColor`, `desperationColor`, overridable `firePhase()`); the shipped
four-phase Boss behaviour is unchanged.

A `MiniBossConfig` supplies a per-level identity (`level`, `name`), a
`pattern` per phase, a uniform `hpPerPhase`, a body colour and optional
per-phase minion waves:

```ts
new MiniBoss(scene, {
  level: 4,
  name: 'Violet Warden',
  x, y, formationOffset,
  color: 0xcc44ff,
  hpPerPhase: 20,
  phases: [{ pattern: 'spread' }, { pattern: 'spiral' }, { pattern: 'pulse' }],
  minions: [
    { phase: 1, groups: [{ enemyKey: 'scout', formation: 'v', count: 4,
      spacingX: 28, spacingY: 24, startX: 120, startY: 140 }] },
  ],
});
```

- **No-config-safe default** — `{ x, y, formationOffset }` alone is valid
  (one `spread` phase, `MINI_BOSS_DEFAULT_HP_PER_PHASE` hits, default colour).
- **Validation** — `resolveMiniBossConfig()` / `validateMiniBossConfig()`
  throw `MiniBossConfigError` for an empty phase list (phases ≥ 1), a
  non-positive HP value, an unknown pattern, or an out-of-range minion phase.
- **Pattern set reuses Boss code** — each phase dispatches to the shipped
  `tryFireSpreadBullets` / `tryFireSpiralBullets` / `tryFirePulseBullets` /
  `tryFireDesperationBullets`, so there is no forked firing logic.
- **Optional minions live in the entity** — they spawn from the shared
  `planGroupSpawns()` planner, are built through `createEnemyFromConfig()`,
  and fire through the shared `fireForEnemy()` dispatcher on the same tick,
  so the game and every gym run identical minion code. The entity owns them
  (`activeMinions`, torn down on phase advance/defeat); both consumers only
  make them **reachable** to the shared damage passes through the same
  `getEnemyEntities()` surface. `GymMiniBoss` returns
  `[...entities, ...getMinions()]`; `PlayScene.getEnemyEntities()` appends them
  through the allocation-free `MiniBoss.appendMinions()` (AH-0MXB3UT9W008012P)
  so the game's per-bullet collision enumeration stays garbage-free and the
  mini-boss's escorts are damageable by bullets, AOE and hitscan exactly as in
  the gym. Without this append the game's minions lived only in the entity and
  were permanently invulnerable.

`GymMiniBoss` boots one `MiniBoss` through `GymFormationScene` and mirrors
`GymBoss`: `getBoss()` feeds the shared tick, `getEnemyEntities()` includes the
config-summoned minions in the shared collision pass, and the DAMAGE button
advances phases at the configured HP. It is surfaced as a dedicated
**Mini-Boss** row in the gym index's ENEMIES column
(`MINI_BOSS_SCENE_KEY`).

**Game wiring (AH-0MVCRBISU006NUN5).** `PlayScene` spawns the active level's
mini-boss when the `WaveManager` opens the level's flag-driven mini-boss wave
(wave 10 of the shipped arcade levels; wave 5 of a hangar-war deployment,
AH-0MWDCBVQ700579WS — `miniBossTriggered`/`miniBossActive`,
AH-0MVCRAV3B0069AIJ) and registers it as
a gating dynamic spawn, so the level completes only once the mini-boss **and**
the wave's escorts are destroyed. It builds the entity through
`miniBossConfigFor(level)` — the generic no-config-safe default until the
per-level mini-boss designs land — and routes it through the shared
`getBoss()`/`_advanceBoss()` tick, so phases, the screen-fixed health bar and
Teleport avoidance are the same `Boss` machinery as the final boss. The
mini-boss wave has **no wave time limit** (like the final boss), so a timeout
can never carry the run past an undefeated encounter. On defeat, `PlayScene`
fires the reward then checkpoint hooks exactly once
(`setMiniBossRewardHook` / `setMiniBossCheckpointHook`, guarded while the
reward/checkpoint features are absent) before advancing the level.

**Defeat sweep (AH-0MVOFGB6K003YD0Z, GDD §3.3.1).** The defeat frame now runs
the shared `miniBossDeathSweep` machinery
(`src/scenes/core/miniBossDeathSweep.ts`) — one implementation, consumed by both
`PlayScene` and `GymMiniBoss` (no divergent copy; the duplicate-body guard
covers it):

- **Capture before teardown.** `PlayScene._damageMiniBoss` snapshots the
  mini-boss's death position and its live `getMinions()` **before**
  `takeDamage()` (whose lethal blow clears the minions) and before
  `miniBoss.destroy()`; the sweep targets are those minions plus every live
  wave-gating escort (`isNonBlockingHazard` entities — asteroids, lane traffic
  — are excluded and survive).
- **Planner ⇒ executor.** The planner is pure and Phaser-free
  (`collectSweepTargets`, `planMiniBossDeathSweep`, `miniBossSweepExtras`) and
  emits `n` staggered enemy bursts, `max(0, 30 − n)` scattered bursts sampled
  inside the inset playfield, exactly 10 bursts anchored on the captured
  death point, and a **20-burst finale** clustered in and around the death
  point fired in pairs (two every 0.25 s, the producer-reviewed "make the
  mini-boss more explosive" tweak) — `n + max(0, 30 − n) + 10 + 20 ≤ 60`
  bursts; all randomness comes from the run seed. The thin executor
  (`spawnMiniBossDeathSweep`) plays them through the shared
  `spawnExplosionParticles` VFX and holds `onComplete` until the last finale
  pair has finished animating.
- **Mini-boss burst magnitude (AH-0MVY06X16005EO8R).** The two roles clustered
  on the mini-boss itself are deliberately **huge** and at least twice their
  original budget-conscious sizing: the **anchored** bursts use
  `MINI_BOSS_SWEEP_ANCHORED_SCALE` **1.8** (base size 16 ⇒ 28.8 px) and **32
  particles** (was 0.9/16), and the **finale** uses
  `MINI_BOSS_SWEEP_FINALE_SCALE` **2.4** (base size 18 ⇒ 43.2 px) and **40
  particles** (was 1.2/20). The **swept-enemy** (`MINI_BOSS_SWEEP_ENEMY_SCALE`
  0.8 / 14 particles) and **scattered celebration** (`..._SCATTER_SCALE` 0.7 /
  12 particles) bursts keep that original modest sizing on purpose, so the
  display's focus sits on the death point (`scatter < enemy < anchored <
  finale`). Only the 30 mini-boss bursts (10 anchored + 20 finale) grow; the
  burst counts, per-role stagger windows, cadence, the 360 ms per-burst
  lifespan and the ~2.95 s completion delay are all unchanged, so the reward
  overlay timing is untouched. The mini-boss **body's** own death burst
  (inherited from `Boss`) is also unchanged. The doubled magnitudes and the
  unchanged enemy/scatter values are pinned by
  `miniBossDeathSweep.test.ts`.
- **Completion is real animation time.** `spawnExplosionParticles` gained an
  optional `onComplete` seam; the executor completes when the last burst tween
  reports, with a `scene.time.delayedCall` watchdog at
  `plan.completionDelayMs + margin` for scenes whose loop does not tick tweens
  (the deterministic test harness). Neither signal is a frame count, and a
  paused scene freezes both identically.
- **Cosmetic teardown.** Swept enemies are removed with the shared
  `BaseEnemy.destroySilently()` seam (alive flag cleared, body hidden,
  force-field bubble cleared, **no** explosion of its own — the sweep supplies
  the burst) and never route through the reward-bearing `_onEnemyKilled` path:
  no score, no drops, no kill telemetry.
- **Sound.** Every planned burst schedules its matching explosion cue through
  the one shared dispatcher
  (`playMiniBossSweepSound` in `src/audio/effects.ts`,
  AH-0MVVEI7FD004TR2M): the swept-enemy, scatter and anchored bursts reuse
  `playDestructionSound`, and the finale pairs reuse
  `playVictoryExplosionSound` (the mini-boss's own body boom,
  `playBossDestructionSound`, stays on the entity's shared death seam so the
  sweep never doubles it). Each cue carries the burst's explicit `delay`
  (honoured verbatim by `playExplosionCue` instead of being snapped to the
  beat grid), a per-role mix trim and a run-seeded baked-variant draw, so no
  burst in the display is silent (producer audit: "explosions with no SFX")
  and the same seed replays the same audio. `spawnMiniBossDeathSweep`
  exposes `soundEnabled` and `playSound` seams for custom routing/tests.
  `PlayScene` and `GymMiniBoss` therefore dispatch the identical palette —
  pinned on the game side by the `PlayScene.test.ts` AC3 case and on the gym
  side by `GymMiniBoss.test.ts`, both spying on the shared dispatcher.
- **Deferred finalisation.** `PlayScene._finaliseMiniBossDefeat` runs from the
  executor's `onComplete`: it opens the reward overlay
  (`openMiniBossReward`, `miniBossRewardOpen` latch ⇒ exactly one overlay per
  defeat) and then advances the wave/level accounting exactly once — after the
  sweep, never mid-display, never twice.
- **Gym parity.** `GymMiniBoss.explodeRandom()` overrides the generic
  "destroy one random entity" EXPLODE handler with the same sweep (capturing
  the minions before the teardown) and exposes `isMiniBossSweepActive()` /
  `getMiniBossSweepTargets()` so the gym verifies exactly what ships; the gym
  has no reward overlay or wave accounting, so completion only reports itself
  on the status line.

---

## 4. Known gotchas (browser rendering & conventions)

### 4.1 `add.existing()` — containers are not auto-added

`Phaser.GameObjects.Container` is **not** added to the display list by the
scene automatically. Without `add.existing()`, enemies are invisible in a
real browser while headless tests stay green. The core base class always
calls `this.add.existing(entity)` in its spawn loop — never skip it in a
custom spawn.

### 4.2 `lineStyle()` must come **after** `clear()` in `_drawBody()`

Phaser `Graphics` is command-buffered: `clear()` wipes any styles queued
before it and re-applies the default white 1 px stroke. Entity body drawing
must call `lineStyle()`/`fillStyle()` **after** `clear()`, otherwise the
body renders with the default style (near-invisible white outlines in a
browser — no console error, headless tests stay green). This is regression
tested in `src/entities/Scout.test.ts`.

The failure mode is not limited to an invisible body. Phaser's WebGL
renderer keeps the current stroke tint in a **module-global**
(`strokeTint` in `GraphicsWebGLRenderer.js`), not per Graphics object: a
`strokePath()` with no `LINE_STYLE` queued before it reuses whatever the
previously rendered Graphics left behind. A body with its style wiped by
`clear()` therefore *inherits an unrelated colour* that changes whenever
another Graphics redraws (e.g. the player's per-frame thrust flames), and
because only the **first-rendered** body has no preceding sibling to set a
sane tint, the "wrong" colour appears to move to the next entity as the
first is destroyed. `Tank` hit this variant (AH-0MTVYBL2L0085G6G): its
outer hexagon had no `lineStyle()` after `clear()`, so the first alive tank
changed colour with thrust input and on destruction. Body colour must be
owned by the entity; add a regression test whenever an entity gains a new
`_drawBody()` (Scout, Diver, Swarm and Tank each have one).

### 4.3 Test accessor convention

Scene tests drive the public scene API (`formationScouts`, `aliveCount`,
…). Keep the accessors on the concrete scene class (thin wrappers over the
base's `formationEntities`) so tests never reach into privates.

### 4.4 Keep the scene thin

If a new enemy needs movement that does not fit the registered formation
components, add a `MovementComponent` in `src/scenes/core/` and register it in
`enemyMovement.ts` (see §2.8) — do not grow a new `applyFormationPosition`
body. If the base class genuinely needs a new seam, that belongs in
`src/scenes/gym/core/GymFormationScene.ts` (plus its tests) — see §5. The E4
Phaser's orbital slot is computed by the shared pure helpers in
`src/utils/formations.ts` (`computeOrbitalSlot`, `orbitalPhaseAngle`) and
exposed through the entity's `formationSlot()` seam, so the wormhole-transit
resolver reuses the same geometry rather than duplicating it
(AH-0MVEXVME1004SIIS). The Phaser keeps that orbital component and layers the
shared periodic `loop` movement path on top (AH-0MXCE2F92004P1H0, §2.9);
`formationSlot()` also adds the live loop offset so the transit destination
stays the point the orbit will occupy.

---

## 5. Extending the core library

When a new enemy needs the base scene to behave differently:

1. Add the smallest seam that serves the need (a config field, an optional
   callback, or a protected method).
2. Update `src/scenes/gym/core/GymFormationScene.test.ts` with a stub
   entity — the stub drives the new behaviour.
3. Keep the configuration contract backward compatible (new fields
   optional or defaulted) so existing scenes need no changes.
4. Update this document's checklist if the convention changes.

### 5.1 Gym parity

A gym may enable only a **constrained set of features** (one enemy type, the
editor, fixed formations, no campaign/wave progression), but the code that
runs an enabled object must be the **same code** as the shipped game. The
only legitimate difference is a disabled feature — never a divergent copy.
Every shared behaviour therefore lives once: the core template methods and
hooks (§2.1), the pure helpers under `src/scenes/core/`
(`bulletLifecycle`, `dropLayer`, `mineralLayer`, `mineralKillDrops`,
`asteroidKillDrops`, `asteroidSplit`, `enemyTargeting`, `enemyWrap`,
`movementPaths` — the shared formation flight-path vocabulary of §2.9 —
`miniBossDeathSweep` — the mini-boss defeat cascade shared by `PlayScene` and
`GymMiniBoss`, §3.3 — whose anchored/finale bursts are deliberately huge
(scale 1.8/2.4, particles 32/40) while the swept-enemy/scatter bursts stay
small (scale 0.8/0.7, particles 14/12), and `spawnTransit`, the wormhole-transit destination
rule below), the shared dispatcher
`src/entities/enemyFire.ts`, the scheme→input helper
`mapControlInput` in `src/utils/movementModel.ts`, and the spawn-range
helpers `resolveSpawnRange` / `pickInRange` in `src/core/configTypes.ts`
(consumed identically by `planGroupSpawns` in the game and
`GymFormationScene` in the gyms). The repo-wide
duplicate-body guard in `src/scenes/core/CombatScene.equivalence.test.ts`
(`EPIC_SHARED_HELPERS` / `EPIC_SHARED_METHODS`) fails the suite if a
production scene re-introduces a copy, and the cross-scene equivalence
tests boot `PlayScene` and each gym to prove identical outcomes under the
same input and `dt`. See
[AGENTS.md § Game Architecture Conventions](../AGENTS.md#game-architecture-conventions)
for the governing principle (tracked by AH-0MUGZDTFX004RBD1).

**Shared spawn-transit seam.** Where a newly emerged enemy travels is resolved
once, by `resolveSpawnTransitTarget` in
[`src/scenes/core/spawnTransit.ts`](../src/scenes/core/spawnTransit.ts)
(AH-0MVRMHQC9003VDNN). The rule has three branches:

1. **Autonomous movers are exempt.** An entity that owns its motion
   (`autonomousPositioning`, e.g. the Raider) gets **no** destination: it
   emerges at the wormhole and its own motion carries it out, so the spawn
   window never fights its patrol/attack state.
2. **Orbital entities target their live slot.** An entity exposing the live
   `formationSlot(baseX, baseY)` seam (the Phaser) travels to that slot, so it
   tracks the advancing orbit and lands exactly on the ring instead of
   travelling to the grid line and snapping into place when the spawn window
   ends.
3. **Everything else keeps the grid slot.** A non-orbital enemy travels to
   `base + offset × spacing` — the formation slot it occupies once the spawn
   window closes.

Each scene owns only the **base** (its formation, drift or live march state)
and passes it in; the rule itself is defined exactly once. All four spawn
sites resolve through it: the shipped `PlayScene._spawnEnemy`, the formation
gyms (`GymFormationScene._spawnFormation`), the level-launch gym
(`GymLevel.spawnWave`) and the boss gym's phase minions (`GymBoss`, which asks
for the in-place `transit: false` exemption exactly as the game spawns its
boss). `GymBotTuning` inherits the seam through `GymLevel`. The helper is
registered in `EPIC_SHARED_HELPERS` (`CombatScene.equivalence.test.ts`), so a
further copy fails the suite.

**The level-launch path adopts the rest of the spawn contract.** A wave
launched from the curve editor — or played in `GymBotTuning` — is a faithful
preview of the shipped level, so `GymLevel.spawnWave` copies the wave's
per-enemy `shootEnabled` onto every spawned entity (campaign levels 4+ carry
`shootEnabled: true`, and `BaseEnemy` defaults to `false`, so omitting the
hand-off made a launched level silently non-threatening) and drives a `march`
wave through the shared `createMarchState` / `advanceMarch` block, re-anchoring
each spawn to the live march base exactly as `PlayScene._spawnEnemy` does
(AH-0MVRMHSKH0066J9B). Spawning, transit, marching and firing are therefore
all part of the parity contract: a launched level behaves like the game.

The per-gym verdicts — which shipped objects each gym runs, its spawn seam,
whether it inherits the shipped start-of-wave/combat code and every retained
divergence with its reason — are recorded in
[`docs/GYM_PARITY.md`](./GYM_PARITY.md). The guard tests that enforce this
convention are `src/scenes/gym/spawnParity.test.ts` (level-launch orbital
transit, fire cadence and the march block), `src/scenes/gym/levelParity.test.ts`
(level scaling and supply cadence), `src/scenes/core/CombatScene.equivalence.test.ts`
(the repo-wide duplicate-body guard) and `src/scenes/core/gymParityDocs.test.ts`
(the parity matrix and this section's rule text).

**Documented divergence — `march` and `centipede` opt out of seam awareness.**
The `wrapAware` flag (§1.7) is data, not a code fork: the shared aim maths
(`aimVectorToTarget`) and post-motion wrap (`applyPostMotionWrapAll`) are the
same code in the game and in every gym, and the classic set pieces simply
carry `wrapAware: false`. That is a *disabled feature*, not a divergent copy:
Space Invaders keeps reversing and dropping at the arena edge and the
Centipede keeps weaving within bounds, exactly as before the epic. The
exclusion list lives once, in `WRAP_AWARE_EXCLUSION_KEYS`
(`src/core/configDefaults.ts`), and the rationale and the process for adding a
future exclusion are documented in §1.7.3–§1.7.4 (AH-0MV9G3DZ9003P7P8).

The classic-arcade power-up and weapon roster
([`CLASSIC_POWERUP_WEAPON_RESEARCH.md`](CLASSIC_POWERUP_WEAPON_RESEARCH.md),
epic AH-0MV14SO0G0095IJ4) follows the same rule: every behaviour it adds runs
in shared code — the shared damage-budget collision, bullet-bounce and
missile-split seams (`src/scenes/core/CombatCoreScene.ts`), the pure
`src/scenes/core/optionsEscort.ts` orbit geometry, the screen-wide
`AoEDescriptor` (`screenPulse`) pulse, and the shared `_reflectEnemyBullet`
Force Field seam — so the game and every gym (`GymWeapons`,
`GymPowerUpsCombat`, `GymPowerUpsUtility`) run identical arsenal behaviour.
The Force Field's bounce-point flash and dedicated `playForceFieldReflectSound`
cue are emitted inside that same shared branch (AH-0MVRDMMYO002SC5V), and its
persistent/dimmed bubble is drawn by the single shared `drawForceFieldBubble`
helper (AH-0MVRDMG0N000Y03Z), so neither can drift between the game and a gym.

**Enemy weapon behaviour is one shared registry-backed layer (parent
AH-0MXBYUK0W004CJVD).** Every archetype selects its weapon through the
data-driven `weaponId` config field; the shared dispatcher
`src/entities/enemyFire.ts` resolves it through `ENEMY_WEAPON_REGISTRY`
(`src/entities/enemyWeapons.ts`, §8.7). The registry owns the cadence, projectile
construction, telegraph lead, visual identity, SFX hooks and per-frame
behaviour of every weapon — the five shipped behaviours (`none`, `aimed`,
`spread`, `radial`, `radial-bullets`, `coordinated`), the three net-new
weapons (`minefield`, `seeker`, `laser`) and the existing-weapon variety pass
(Scout accelerating pellet, Tank spiral ring, Swarm staggered burst). No scene
or archetype owns a firing body, homing/mine/beam update loop or projectile
constructor: `PlayScene`, `GymFormationScene` (and its subclasses, including
`GymFodderEnemies` whose weapon-mix selector reads the same registry), and
`GymLevel`/`GymPowerUpsCombat`/`GymRechargeTuning` all consume the one
dispatcher and the shared `src/scenes/core/` lifecycle. Every enemy
`fireInterval` stays on the shared 16th-note beat lattice
(`src/data/enemyCadenceLattice.test.ts`), and the weapon layer adds no
game-vs-gym divergence — see
[`docs/GYM_PARITY.md`](./GYM_PARITY.md#shared-enemy-weapon-layer-parent-ah-0mxbyuk0w004cjvd).

**Projectile identity & per-shot feel are shared (per-enemy visuals epic,
AH-0MV2K5SR0005RTTE).** Every weapon/attack's in-flight look, fire-time
launch pop and impact feedback is resolved from the shared bullet-shape
seams consumers run in both the game and every gym: the per-weapon bullet
looks from the weapon catalogue → `resolvePlayerBulletVisual` (consumed by
`PlayerBullet._draw` and the shared combat-core spawn path), the per-enemy
identities from `ENEMY_BULLET_VISUALS` → `resolveEnemyBulletVisual`
(consumed by `bulletUtils.createBullet` inside each shared entity's own fire
method), the enemy launch pop from `src/vfx/enemyMuzzleFlash.ts`, and the
impact flash/cue from the shared `CombatScene` interception + hit passes.
The repo duplicate-body guard and the gym↔game equivalence suite therefore
cover the new visuals exactly as they do behaviours: a weapon or enemy
renders the same code-drawn silhouette, muzzle flash and hit feedback in
`PlayScene` and in `GymWeapons` / `GymFodderEnemies` / `GymBoss` / the
classic-arcade gyms — a disabled feature is the only permitted divergence.
See "Projectile identity & per-shot feel" in this document for the full
per-attack roster.

**Unmistakable VFX layers are shared, not scene-copies (AH-0MVNTY0700053T9E).** The
player Phase Shift treatment (`src/vfx/phaseShiftJuice.ts`, including the WebGL
camera-filter driver in `src/vfx/cameraFilters.ts`) is advanced in exactly one
place — `CombatCoreScene._updatePhaseShiftJuice` — which `PlayScene`,
`GymFormationScene` (and its subclasses), `GymPowerUpsCombat` and `GymLevel` all
consume; the per-enemy emergence treatment is driven by the one shared step
`updateSpawnEmergence` in `src/vfx/wormholeSpawn.ts` (growth + shimmer in a
single call, so a scene cannot silently drop one), and the wormhole
ring/shockwave is registered through the shared `WormholeController` into each
scene's `wormholeEffects` registry. A scene gets the effect or none of it —
there is no per-scene layer copy to drift — and the cross-scene equivalence
suite boots the game and each gym to prove identical outcomes while the ship is
phased or an enemy is emerging.

**Shared background layer, adopted by every combat gym
(AH-0MVSEC0J0004YNJC).** The backdrop is a shipped gameplay object, so the
gyms run the *same* code as `PlayScene`: `CombatCoreScene._createSceneBackground`
→ `createBackgroundLayer` (`src/scenes/core/backgroundLayer.ts`) — full-canvas
photo at `BACKGROUND_DEPTH`, readability dim overlay at `BACKGROUND_DIM_DEPTH`,
both non-interactive and camera-fixed. `GymFormationScene` (inherited by every
formation gym) and the direct `CombatScene`/`CombatCoreScene` gyms
(`GymLevel`/`GymBotTuning`, `GymPlayer`, `GymWeapons`, `GymWeaponLeveling`,
`GymPowerUpsCombat`, `GymPowerUpsUtility`, `GymPowerUpLeveling`) all override
the one core hook `backgroundLevel()` with the gym family's single decision in
[`src/scenes/gym/core/gymBackground.ts`](../src/scenes/gym/core/gymBackground.ts),
so no gym owns background draw/swap code and the duplicate-body guard stays
green. The family's single opt-in/opt-out is `GYM_BACKGROUNDS_ENABLED` in that
module, so the backdrop is removed or restored in every gym at once — never
per scene. **Documented divergence:** a gym pins the representative level-1
backdrop (`backgroundForLevel(1)`, so silhouettes are compared against a
constant) and never swaps or warps it, because a gym has no campaign
level-change flow — `GymLevel` previews a level's enemies but keeps the same
constant backdrop. Pinned by
[`src/scenes/gym/backgroundParity.test.ts`](../src/scenes/gym/backgroundParity.test.ts)
and recorded in [`docs/GYM_PARITY.md`](./GYM_PARITY.md).

**Documented divergence — the Player gym's obstacle course.** `GymPlayer`
spawns a deterministic set of indestructible obstacles
(`src/entities/Obstacle.ts`) that the shipped `PlayScene` does not yet have.
This is a gym-only training feature, so there is no game counterpart to
enable; the reason is recorded here and in the `GymPlayer` scene header. The
entity itself is shared and reusable, and the input, auto-fire and collision
handling all run through the shared core (`_tickPlayer`, `_autoFire`,
`_handleCollisions`) — the gym overrides only the two destruction hooks
(`onPlayerBulletHitsEnemy` absorbs the bullet; `onPlayerRamsEnemy` leaves the
obstacle alive), so no collision loop is copied (AH-0MUAYB2XR007N10W).

**Documented divergence — the weapon gym's AOE practice targets.**
`GymWeapons` spawns three inert, static `TrainingTarget`s that the shipped
`PlayScene` has no counterpart for. They exist solely so the inherited AOE
dispatch/VFX (`CombatScene.onAoeFired` → `applyAoeEffect` / `applyArcChainEffect`)
can visibly demonstrate the Nova ring, Mortar blast and Arc chain in a
theatre that otherwise has no enemies; they never move and never fire, so the
gym stays threat-free. The AOE resolution itself is **not** duplicated — the
gym exposes the targets through the shared `getEnemyEntities()` participant
contract and inherits every AOE hook from the shared core, so the game and the
gym resolve the same effect from one implementation (parent
AH-0MQUYHY0000MZ2F, F6 AC3/AC5). The targets carry **no** `archetype`, so the
shared auto-targeting eligibility rule (`src/utils/targetEligibility.ts`,
AH-0MVNSIG1O0049G69) admits them: they stay valid **Arc** targets and the gym
still visibly demonstrates the bolt under the rule that excludes the
`asteroid` world hazard from auto-targeting offence.

**Documented divergence — formation gyms keep a flat supply cadence.**
The campaign now scales two axes with the level (`src/core/levelScaling.ts`):
wave group counts multiply by `enemyCountMultiplier(level)` (1.00→2.00 over
levels 1–10) at the shared campaign-build seam, and each kill rolls
`powerUpDropChance(level)` (0.09→0.025, the pre-v5 `0.18`→`0.05` halved by
AH-0MW10ZVLH005IJRM). `GymLevel` and `GymBotTuning` apply
both: they scale launched counts through the same `applyEnemyCountScaling`
seam and lengthen their seeded supply interval by the inverse drop-chance
ratio, so a launched level matches the game. `GymFormationScene` and its
scenes (`GymBoss`, `GymCentipede`, `GymFodderEnemies`, …) have **no
campaign-level input at all**, so they keep their scene-specific flat
`rules.powerUpSpawnInterval` supply source unchanged. The divergence is
intentional and recorded in the `GymLevel` scene header, in the parent work
item AH-0MVHT1M6O003PU7P and in
[`docs/BALANCING.md`](./BALANCING.md) (AH-0MVLJF886009584F).
---

## 6. Testing strategy

- **Pure geometry** (`src/utils/formations.test.ts`) — no scene boot
  needed; assert offset counts and symmetry.
- **Base class** (`src/scenes/gym/core/GymFormationScene.test.ts`) — a stub
  `Container` entity + stub bullets exercise spawn, HUD, drift/respawn,
  explode, shoot toggle, bullet advance with four-edge wrap, and
  lifetime-based expiry.
- **Per-scene** (`src/scenes/gym/GymScout.test.ts`, `GymDiver.test.ts`,
  `GymTank.test.ts`, `GymPhaser.test.ts`, `GymSwarm.test.ts`) —
  behaviour-preserving tests that must pass unchanged after a refactor;
  they are the regression net for the scene rewrites and each also
  asserts the player-in-the-gym convention (spawn, keyboard, live aim,
  combat, respawn — see §7). `GymSwarm.test.ts` additionally asserts
  cluster drift bounds and the pass-through (no-collision) invariant
  (GDD §2.6).
- **Browser smoke test** — run `npm run dev`, open the gym index, and
  confirm formations render with the correct neon colours (headless tests
  cannot see pixels; this is a manual step).

---

## 7. Player in the enemy gym — live combat convention

Every enemy gym scene now includes the **real, keyboard-controlled Player
ship** (`src/entities/Player.ts`) with live combat interaction, so enemy
behaviour is demonstrated against an actual target and the scenes double as
combat testbeds.

### 7.1 Spawn & input

- **Config seam:** a scene opts in by setting `player: {x, y}` in its
  `EnemyFormationConfig` (an optional, backward-compatible extension —
  scenes without it spawn no ship, e.g. the future Boss gym until built).
  All five enemy gyms use `PLAYER_SPAWN` from `src/core/constants.ts`
  (`{x: 920, y: 30}` — top-right, so auto-fire heads right across the
  screen away from the formations).
- **Input:** the base scene binds the cursor keys (arrows) AND `W/A/S/D`,
  clamped to the game bounds; `maxSpeed` 175 px/s. The bound keys are
  routed through the player's **saved control scheme** — keyed off
  `player.getScheme()` inside the shared
  `CombatScene._readPlayerInput` (inherited by `GymFormationScene`), which
  dispatches to `FourDirectionalInputHandler` (default) or
  `AsteroidsInputHandler` (both in `src/utils/movementModel.ts`):
  - **4-directional scheme (default):** arrows and `W/A/S/D` move the ship
    up / down / left / right as before.
  - **Asteroids scheme:** `W`/Arrow Up thrust the ship **forward** (in its
    current facing direction), `A`/Arrow Left turn it **left**, and
    `S`/Arrow Right turn it **right** (3 rad/s) — never 4-directional.
  `GymPowerUpsUtility` and `GymWeapons` inherit the same scheme-aware routing
  from `CombatCoreScene._readPlayerInput` (their former private `_readInput`
  copies were removed in AH-0MUDCT7EU0061OSZ); `GymPlayer` (the
  thruster-navigation training scene, re-based onto the shared `CombatScene`)
  now inherits the same routing too, and adds a deterministic, indestructible
  obstacle course consumed through the shared collision pass
  (AH-0MUAYB2XR007N10W).
  > **Data-driven successor:** the per-scene wiring described in this §7
  > is complemented by the Enemy Config pipeline (AH-0MTFP7EIC004F1MN,
  > CSV AH-0MTZWZ9TE009CVUA): enemy tuning also lives in
  > `src/data/enemy-configs.csv` (`EnemyConfig`) and is exercised through
  > the single `GymFodderEnemies` scene (see §1.2 / §8). The per-scene `player`
  > seam itself is unchanged — `GymFodderEnemies` reuses it.
- **Auto-fire:** while the SHOOT toggle is on, the ship auto-fires
  `PlayerBullet`s toward its current heading.

### 7.2 Collisions & respawn

Resolved in the shared `CombatScene._handleCollisions` (inherited by
`GymFormationScene`; the same path `PlayScene` uses) each tick:

1. Player bullets → enemies (hit radius 20): the entity takes one hit
   (`takeDamage()` for multi-hit entities, otherwise `destroySelf()`); on the
   killing blow `alive=false` + explosion SFX + `onEnemyDestroyed` run exactly
   once, and the bullet is consumed either way.
2. Player bullets → enemy bullets (radii 3 + 6): both consumed (mutual
   destruction — bullets pass through *aliens* per GDD §2.6, but not each
   other). The shared `onBulletVsBulletImpact` hook then plays the dedicated
   `playBulletDestructionSound()` cue and spawns the small impact flash
   (`src/vfx/bulletImpact.ts`).
3. Enemy bullets → player hull (`SHIP_SIZE/2` = 10 + bullet 6): ship
   explosion + SFX, `getPlayerHitCount()` increments, the ship respawns
   **in-place** at its current position and orientation (velocity zeroed) with
   a scale-pulse VFX (ship expands to 150% then contracts back to 100%),
   followed by a short invulnerability window; **infinite lives** — the
   demonstration never ends.

> **Initial spawn unchanged:** the player still spawns centre screen
> (`PLAYER_SPAWN = { x: 480, y: 270 }`) at scene start; only the *post-hit
> respawn* is in-place. Supersedes the respawn clause of AH-0MTVYBCUW008BEQT
> AC4 ("the respawn position matches the initial spawn position").

**Power-up hit-gating (Shield / Phase Shift).** The Shield/Phase Shift gating is
inherited from the shared `CombatScene`, not re-implemented in the gym:

- **Phase Shift** — `CombatScene.isPlayerPhased()` returns
  `getEffectsRegistry().isPhased`; while active, `_handleCollisions()` skips
  both the enemy-bullet-vs-player and player-body-vs-enemy passes, so the
  ship passes through bullets and bodies for the **1.5 s** effect window (no
  `getPlayerHitCount()` increment, no respawn). Since the automatic Phase
  Shift change (parent AH-0MUIYX1EE008FVS8) the phase is triggered by the
  shared per-frame danger feed (`CombatScene._updateAutoDefence`,
  called in `PlayScene`, `GymFormationScene` and `GymPowerUpsCombat`
  immediately before `_handleCollisions`): when **3 or more** hostile
  bodies/bullets are within **40 px** (`2 × SHIP_SIZE`) of the ship and
  Phase Shift is **ready** (its single activation, readied by a pickup or the
  permanent hold-full reward), the phase
  activates automatically; after expiry it re-arms only once danger has
  dropped below the threshold and a **~0.5 s** cooldown has elapsed. While
  phased the shared mineral layer (`collectMinerals({ playerPhased: true })`)
  also blocks **mineral collection**; power-up/weapon drops stay collectable
  and mineral pickup resumes the instant the phase expires. **Exception —
  between waves/levels:** during the wave/level transition pause `PlayScene`
  runs the shared scoop + collection passes and calls
  `collectMinerals({ playerPhased: false })`, so a phase active at wave-clear
  still collects minerals; the Q7 gate is unchanged during normal wave play
  (AH-0MUX96GJF006CAZP).
- **Shield** — `CombatScene.tryAbsorbPlayerHit()` consumes exactly one
  shield (`tryAbsorbShield()`), runs the `onShieldAbsorbed()` cue seam (the
  play scene plays `playDestructionSound()`; the gym stays silent), starts
  the shared post-hit invulnerability window and reports the hit absorbed,
  so an absorbed hit costs no life; the following hit lands normally.
- **Visuals** — `GymFormationScene` draws the same shield bubble
  (colour `0x3399ff`, line width 2, radius `SHIP_SIZE * 1.6`, fill alpha
  `0.12`) and Phase Shift ghost (alpha `0.45`, blink-aware) as `PlayScene` and
  `GymPowerUpsCombat`, through the shared `CombatEffectVisuals` helper. Test
  seams: `isShieldBubbleVisible()`, `isPhaseGhostActive()`.

`GymFormationScene`-based scenes therefore record **and** apply Shield/Phase Shift
identically to the other combat scenes — a regression is guarded by the
enemy-gym phase/shield tests and the cross-scene equivalence tests. The
mineral gate is unit-tested in `src/scenes/core/mineralLayer.test.ts` and
exercised in the gym by `GymMinerals.test.ts`.

### 7.3 Live aim tracking

Every player-bearing enemy base scene — `PlayScene`, `GymFormationScene` and
the Level Gym (`GymLevel`, and therefore the Bot Tuning gym built on it) —
pushes the player's live position into every alive enemy each frame through
the single shared helper `pushAimTargets` in
`src/scenes/core/enemyTargeting.ts` (an optional seam, forward-compatible
with entities that have no target concept). The push runs **before** that
frame's bullets are collected in all three scenes — `PlayScene._collectEnemyFire`,
`GymFormationScene`'s entity loop and `GymLevel.tick` (immediately before
`fireLiveEnemies`) — so that frame's shots use the current position and the
ordering can never drift between game and gyms (AH-0MV4XFQ0J0082BN6). The
same file's `pushSeekTargets` forwards each scene's **live mineral field** to
roaming seekers (Harvester) in the same passes; `GymLevel._moveEnemies`
passes its live field, not the empty array it previously sent, so Harvesters
seek minerals exactly as they do in the game:

- **Scout / Swarm** — retarget `target`/burst aim continuously; bullets arc
  toward the player's live position at fire time.
- **Phaser** — rotates its 8-spoke radial pattern so one spoke points at the
  live player; telegraph rules (two-phase tell ≥ 600 ms advance cue, then
  the volley) are unchanged.
- **Diver** — **snapshots the target at dive start** (recorded seam
  decision): a mid-dive aim change does not alter the in-flight dive arc.
  The dive is a **diagonal parabolic arc** — both x and y follow the
  quadratic bezier from the formation slot to the snapshotted player
  position (`computeDivePoint`; AH-0MTGBOKLC006N8UX); there is no x-lock.
  The arc is traversed at a **fixed, data-driven speed** (`diveSpeed`,
  320 px/s default), so the per-dive duration is
  `max(arcLength / diveSpeed, MIN_DIVE_DURATION)` — proportional to the
  path length (AH-0MW0TY1AY003TDFC).
  When the attack ends (`DIVING`/`PAUSING`) the Diver group re-anchors to the
  attack-end location (non-Divers do not move) — see §7.6.
- **Tank** — deliberately **direction-agnostic**: its 10-spoke radial burst
  is untouched (no aim seam).

### 7.4 Testing the convention

Per-scene test files carry a `player in the gym (epic per-scene AC1-AC4)`
block:

1. **spawn** — player is a `Player` at the scene's `player` config position
   and the formation is undisturbed;
2. **keyboard** — hold a cursor key across `tick(dt)` calls and assert
   displacement (deterministic — no real waits);
3. **aim/combat** — fire gates are advanced by mutating `scene.time.now`
   between `tick()` calls (enemy fire/tell gates read the clock), then
   assert: aimed bullets track the live position, a parked
   `spawnPlayerBullet(x, y, 0, 0)` destroys an enemy, and the volley hits
   the ship (`getPlayerHitCount() > 0`) with respawn + invulnerability;
4. **regression** — EXPLODE/SHOOT toggling and formation drift still work
   with the player present.

Deterministic combat loops stop on the first `getPlayerHitCount()` increment
(a hit-count guard) so post-hit invulnerability can be asserted.

### 7.5 Boss gym

The Boss gym (`GymBoss`) follows this convention: it spawns the player via
the same `player` config seam, reuses the live-combat collision/respawn
machinery, and routes the Boss itself through the shared boss hooks
(`CombatScene._advanceBoss` / `getAdditionalTeleportBodies`, §2.1). Its
phase minions are summoned from the shared `planMinionSpawns()` plan and
advanced on the shared `tick(dt)` path via `onBossAdvanced()`, so the gym
Boss and the shipped game's Boss run the same code
(AH-0MUII3E5E006A93F, gap 6).

### 7.6 Attack-end re-anchor when a Diver finishes its attack (AH-0MUAYB957002EMYV, AH-0MUL15N63003PUDB)

A Diver leaves the formation for the whole `DIVING → PAUSING` attack window.
There is **no return glide**: when the pause ends the Diver re-enters
`FORMATION` and latches a re-anchor request at its attack-end position (the
player position snapshotted at dive start). The owning scene consumes the
request through the optional `consumeFormationReanchor?()` seam (on
`FormationSceneEntity` and the shared `EnemyEntity` type alongside
`DestructionAudioSeam`):

- `Diver.consumeFormationReanchor()` returns and clears the latched
  `FormationReanchorRequest` (`{ offset, x, y }`); a destroyed Diver never
  returns a request.
- Both independent drift implementations apply the same shared rule,
  `computeFormationReanchorDelta(request, originX, originY, spacingX,
  spacingY)`, which returns the translation that makes the requester's slot
  (`origin + offset * spacing`) coincide with its attack end.
- **Only the Diver group moves.** The `(dx, dy)` translation is applied to a
  **Diver-only offset**, not to the shared formation base, so non-Diver
  enemies keep their own positions (producer review: *"Only the divers should
  move"* / *"they should stay where they are"*):
  - `GymFormationScene.tick()` adds `diverAnchorX`/`Y` to
    `formationBaseX`/`formationBaseY` for entities that expose the seam; the
    shared base — and therefore every non-Diver — is untouched. The
    `diverFormationX`/`Y` getters expose the Diver-group origin.
  - `PlayScene._moveEnemies()` adds a `diverAnchorX`/`Y` offset only to Diver
    spawns; every other spawn uses `startX + driftX` / `startY` alone.
- The re-anchor is applied after the drift and before the positioning pass,
  so the Divers use the new origin in the same frame. The drift itself is
  never frozen — no entity can hold the cluster (the interim formation-hold
  seam was removed).
- When Divers become desynchronised (destruction + later respawn) the most
  recent attack-end wins — a documented assumption, since the shared rule is
  a single translation and can satisfy only one requester's slot.
- Non-Diver entities have no re-anchor request and are not part of the Diver
  group, so a Diver's attack does not move them at all.

#### 7.6.1 Animated re-anchor glide (AH-0MUL15N63003PUDB)

The Diver-group origin re-base is a translation, so applying it directly made
the Divers **teleport** to their new slots in one frame. The transition is now
animated by the shared `FormationGlide` helper
(`src/scenes/core/formationGlide.ts`), consumed identically by
`GymFormationScene` and `PlayScene` (gym↔game parity):

- On the frame a re-anchor is applied, the scene calls `glide.begin(targets)`
  with every **re-anchor-capable** entity — the Divers that expose the
  `consumeFormationReanchor()` seam. Non-Diver formation members (Scouts,
  Tanks, Phasers, Swarms) are **not part of the Diver group and stay exactly
  where they are** — they are not tracked by the glide and receive no
  re-anchor delta (producer review: *"they should stay where they are"*).
  Roamers (asteroids, harvesters) are likewise excluded: their own motion must
  not be eased. `begin` captures each entity's current position as the glide's
  `from` point.
- After the normal `applyFormationPosition` positioning pass the scene calls
  `glide.update(dt)` exactly once. For each tracked entity the helper reads
  the **live** target already set by `applyFormationPosition` and renders
  `target + (from − target₀) × (1 − smoothstep(elapsed / FORMATION_GLIDE_SECONDS))`.
  Because the target is read live each frame, the glide tracks the drifting
  slot and lands on the **current** slot, not a stale re-anchor-time snapshot.
- `FORMATION_GLIDE_SECONDS` (`0.32 s`) is the single tunable duration,
  exported from the helper.
- When `elapsed ≥ FORMATION_GLIDE_SECONDS` the entity is left exactly on the
  live slot (residual `0`) and its glide state is dropped — the Diver group's
  relative offsets are preserved on completion.
- The attacking Diver is tracked (it is the re-anchor requester). Its
  re-based slot coincides with its attack end, so its residual is only the
  idle x-wiggle; it eases that out and keeps drifting with the Diver group.
  Passing Divers in a multi-Diver group are also tracked and glide to their
  shifted slots.
- `clear()` is called from each scene's `teardownRunState()` and from
  `GymFormationScene.respawnFormation()` so a stop/restart or a formation
  respawn starts with no active glide.

---

## 8. EnemyConfig reference & adding a new enemy

### 8.1 EnemyConfig shape (`src/core/enemyConfig.ts`)

| Field | Type | Purpose |
|-------|------|---------|
| `key` | `string` | Stable slug (lowercase/numbers/hyphens, ≤40 chars) and CSV row identity. Validated by `isValidEnemyKey` / `sanitizeEnemyKey`. |
| `displayName` | `string` | Human label shown in the index and `GymFodderEnemies` hint. |
| `formationKind` | `EnemyFormationKind` | `'v' \| 'diver' \| 'rect' \| 'swarm' \| 'orbital' \| 'single' \| 'march'` — selects the builder in `src/utils/formations.ts`. `march` is the Space Invaders stepping block (AH-0MV01EDZS0005R20) and additionally reads `marchStep`/`marchDrop`. |
| `marchStep` | `number?` | Horizontal step (px) for the `march` formation; neutral/absent otherwise. |
| `marchDrop` | `number?` | Vertical drop per arena-edge reversal (px) for the `march` formation; neutral/absent otherwise. |
| `count` | `number` | Formation size. Must be `1` for the `single` formation (one entity); `validateWaveGroups` reports violations. |
| `spacingX` / `spacingY` | `number` | Slot spacing (px). |
| `driftSpeed` | `number` | Rightward drift (px/s). |
| `diveSpeed` | `number?` | Fixed dive-path speed (px/s) for the `diver` movement class. The Diver's per-dive duration is `max(arcLength / diveSpeed, MIN_DIVE_DURATION)`, so it scales with the bezier arc length instead of a constant 2 s; neutral/blank on other archetypes and a blank cell (or an omitted gym value) falls back to the code default of **320** px/s (AH-0MW0TY1AY003TDFC). |
| `startX` / `startY` | `number` | Legacy scalar base position (px); used verbatim when the range fields below are absent or degenerate. |
| `startXMin` / `startXMax` | `number?` | Optional spawn-band X (px). When a genuine range (`min !== max`), each wave group / gym formation draws a random base X within it; when absent or `min === max`, the scalar `startX` is used (backward compatible). |
| `startYMin` / `startYMax` | `number?` | Optional spawn-band Y (px); see `startXMin` / `startXMax`. |
| `size` | `number` | Body radius/half-size (px). |
| `health` | `number` | Hit points before destruction (positive integer, default **1**). Data-driven so multi-hit archetypes need no code branch; the Harvester (E7) is **5**. |
| `color` | `number` | Body colour `0xRRGGBB`. |
| `bulletColor` / `bulletSize` | `number` | Bullet colour / radius. |
| `shotPattern` | `EnemyShotPattern` | `'none' \| 'aimed' \| 'spread' \| 'radial' \| 'orbital' \| 'coordinated'` — validated in `src/utils/enemyShotPatterns.ts`. |
| `weaponId` | `string?` | Registered enemy weapon id from `src/entities/enemyWeapons.ts` (`none \| aimed \| spread \| radial \| radial-bullets \| coordinated \| minefield \| seeker \| laser`). Selects the weapon behaviour (cadence, projectile construction, telegraph, visual identity, SFX hooks). An absent/blank cell defaults from the effective `shotPattern` (`aimed` for unknown patterns); an unknown/custom value (e.g. a stale `Save As` key) falls back safely to `aimed`. See §8.7. |
| `movementClass` | `EnemyMovementClass` | `'formation' \| 'diver' \| 'chaser' \| 'patroller' \| 'roamer'` — coarse behavioural movement class for wave-design/balance tooling (AH-0MV29NWI1007NKN7). Validated by `validateEnemyConfig`; an absent/invalid value falls back to `formation` (see §1.4). |
| `attackClass` | `EnemyAttackClass` | `'contact' \| 'projectile' \| 'beam' \| 'area'` — coarse behavioural attack class; `contact` is contact-only (every enemy still damages on contact). Validated by `validateEnemyConfig`; an absent/invalid value is derived from the effective `shotPattern` (`none` → `contact`, otherwise `projectile`). See §1.4. |
| `wrapAware` | `boolean?` | Seam-awareness switch (§1.7). **Default `true`** — absent, blank or malformed-absent cells resolve wrap-aware, so seam-aware aim and movement are the out-of-the-box behaviour; an explicit `false` is the only way to opt out. `march` and `centipede` ship `false`. Read through the single `BaseEnemy.wrapAware` accessor — scenes never re-parse it. |
| `fireInterval` | `number` | ms between volleys. |
| `shotProbability` | `number` | Fraction `0.0`–`1.0` chance an individual enemy fires per shot cycle; rolled once at the fire decision point, a failed roll consumes the cycle (no bullet, no tell). Seed default `1.0` everywhere except the Swarm (`0.25`). |
| `bulletSpeed` | `number` | Bullet velocity (px/s). Enemy archetype values were halved by AH-0MUWZ5GST003NMFQ (Scout **90**, Diver **110**, Tank **75**, Phaser **90**, Swarm **90**, Boss **80**, Asteroid **50**, Harvester **50**); because `bulletLifetime` is unchanged, each enemy's effective range (`bulletSpeed × lifetime`) is halved too. The player's `PLAYER_BULLET_SPEED` (350 px/s) is unchanged. |
| `burstCount` | `number` | Burst / radial spoke count. |
| `[extra]` | `unknown` | Open passthrough — future axes without breaking JSON. **Not representable in a flat CSV row and dropped for CSV-sourced configs** (documented limitation). |

Types live in `src/core/configTypes.ts`; seed fallbacks in
`src/core/configDefaults.ts` (`DEFAULT_ENEMY_CONFIGS` scout/diver/tank/phaser/
swarm/boss/asteroid/harvester, `DEFAULT_ENEMY_KEYS`). `createEnemyFromConfig()` in
`src/entities/enemyFactory.ts` maps a config to its entity class (unknown keys
fall back to Scout; Swarm's `clusterIndex` is `row / SWARM_CLUSTER_ROW_STRIDE`).

### 8.2 CSV files, codec & config store

The CSV files are the **single source of truth** for enemy and ship tuning:

- `src/data/enemy-configs.csv` — one row per enemy archetype.
- `src/data/ship-config.csv` — the single player-ship row.
- `src/data/difficulty-curves.csv` — one row per `(level, wave)` for the optional
  runtime-sequenced campaign (AH-0MUH6LEYY0054E63; per-wave modes
  AH-0MUJSUQD8003FSUT): `level`, `levelName`, `wave`, `targetDifficulty`
  (0–100) and an optional `generation` (`curve` | `fixed` | `dynamic`, default
  `curve`). See §9.6.
- `enemy-configs.csv` starts with a `#` comment header listing every column,
  the enum values and how to add an entry. The header is optional and is **not**
  rewritten by the dev save path, so `ship-config.csv` is currently headerless.
  Colours are `0xRRGGBB`; `formationKind` and
  `shotPattern` are the plain enum strings; numeric columns are plain numbers.
- **Spawn-position ranges (AH-0MUKCLXLW0032R67):** `enemy-configs.csv` may carry
  four optional columns — `startXMin`, `startXMax`, `startYMin`, `startYMax` —
  emitted after `startY` in `ENEMY_COLUMN_ORDER`. A missing column falls back to
  the scalar `startX`/`startY` (so legacy files without them load unchanged and
  spawn at exactly the same point). A genuine band (`min !== max`) makes the
  game's `planGroupSpawns` and the gym's `GymFormationScene` draw a random base
  within it through the **shared** `resolveSpawnRange` / `pickInRange` helpers
  in `src/core/configTypes.ts`; reversed bounds are normalised so `min ≤ max`.
- **Behavioural classification (AH-0MV29NWI1007NKN7):** `enemy-configs.csv`
  carries two further columns, `movementClass` and `attackClass`, emitted near
  the end of `ENEMY_COLUMN_ORDER` (ahead of `wrapAware`, which was appended
  after them). They are the coarse wave-design groupings documented in
  §1.4; both are optional for backward compatibility (absent/invalid values fall
  back to the documented defaults via `coerceEnemyConfig`), and the committed
  CSV always carries explicit values.
- **Enemy weapon id (AH-0MXCCKGLV000DE22):** the `weaponId` column is emitted **last** in `ENEMY_COLUMN_ORDER` (after `eliteBonusHp`) so the leading columns stay byte-compatible. Every shipped CSV row carries an explicit registered id (`none` for `shotPattern: none` archetypes). An absent/blank cell is validated as neutral and defaults from `shotPattern` at coerce time; an unknown id fails `validateEnemyConfig` loudly. See §8.7.
- **Seam awareness (AH-0MV9G3DZ9003P7P8):** the `wrapAware` column is emitted
  **after** `movementClass`/`attackClass`, last in `ENEMY_COLUMN_ORDER`, so
  legacy rows without it stay byte-compatible on the leading columns and
  resolve to the documented default. It accepts `true`/`false` (and `1`/`0`);
  an absent or blank cell resolves to `DEFAULT_WRAP_AWARE` (`true` — the
  neutral, seam-aware value), and any other value fails validation. The
  column is documented in the CSV's own `#` header block and the field
  semantics, exclusions and parity obligation are in §1.7.

Supporting modules:

- `src/core/csv.ts` — hand-rolled RFC 4180 parser/serialiser plus typed
  coercion and validation. `parseCsvRows(csv)` → `Record<string, string>[]`
  (skips `#` comments/blank rows, strips a leading BOM);
  `coerceEnemyConfig` / `coerceShipConfig` convert strings to typed fields
  (missing → default, malformed → `0` / `0x000000`); `validateEnemyConfig` /
  `validateShipConfig` return `{ ok, errors }`; `serializeEnemyConfigs` /
  `serializeShipConfigs` round-trip back. `ENEMY_COLUMN_ORDER` /
  `SHIP_COLUMN_ORDER` are the stable exported column orders. The
  difficulty-curve codec (`DIFFICULTY_CURVE_COLUMN_ORDER`,
  `parseDifficultyCurves`, `serializeDifficultyCurves`,
  `validateDifficultyCurveRow`, `coerceDifficultyCurveRow`) mirrors these for
  the sequenced-campaign CSV (§9.6).
- `src/core/configStore.ts` — in-memory registry. `loadConfigs()` (async,
  awaited by `src/core/boot.ts` before the game/scenes are constructed) fetches
  both CSVs through the dev plugin (or reads the bundled CSV in production),
  parses/validates them and populates the registry;
  a failed fetch falls back to `DEFAULT_ENEMY_CONFIGS` / `DEFAULT_CONFIG`
  without throwing. `loadEnemyConfig` / `loadShipConfig` / `listEnemyConfigKeys`
  / `loadAllEnemyConfigs` are synchronous reads of the registry. The
  difficulty-curve loader (`DIFFICULTY_CURVES_CSV_PATH`,
  `loadDifficultyCurves()`, `saveDifficultyCurves()`,
  `seedDifficultyCurves()`, `defaultDifficultyCurves()`) follows the same
  pipeline and never throws (§9.6).
  **Save semantics** (`saveEnemyConfig` / `saveShipConfig` /
  `saveDifficultyCurves`, each returning `{ ok, reason? }`): outside dev mode
  they are a no-op reporting `WRITE_UNAVAILABLE`; under `npm run dev` they PUT
  through the plugin and re-read the registry; **under vitest
  (`MODE === 'test'`) they are registry-only** — the in-memory registry is
  updated with the same normalisation as the success path, but no fetch and no
  disk I/O happen (`isTestMode()`). That keeps a save in a test from ever
  reaching a stray dev server rooted at another checkout; the test-time bridge
  and suite guard are described in
  [`docs/dev/test-suite-timing.md`](./dev/test-suite-timing.md#tracked-csv-write-safety-in-tests).
- `vite/plugins/configCsvPlugin.ts` — dev-only Vite middleware. `GET
  /api/csv/src/data/<file>.csv` returns the file; `PUT` upserts the supplied
  row(s) after validation and writes atomically (temp file + rename).
  `?mode=append` rejects a duplicate key with **409**. Registered in
  `vite.config.ts`; `apply: 'serve'` keeps it out of production builds.
  **Root isolation:** the read/write root is resolved inside `configureServer`
  from the Vite-resolved `server.config.root`, with an explicit `root` option
  as the test/fixture override — never `process.cwd()`. Any request (GET **or**
  PUT) whose target resolves outside that root is refused with **403**
  (`target escapes project root`) and a logged reason **before any file I/O**;
  containment is checked with `path.relative` (+ `realpath` where the paths
  exist), so `..`, URL-encoded traversal and absolute targets cannot escape
  even through a symlinked `node_modules`. When no root can be resolved the
  middleware refuses to register rather than guessing one.
- `src/core/bundledConfig.ts` — the build-time `?raw` CSV imports used by the
  production read-only path.

Public loader helpers (unchanged signatures): `loadEnemyConfig(key)`
(fallback without throw), `saveEnemyConfig(cfg)` (async, returns
`{ ok, reason? }`), `listEnemyConfigKeys()`, `loadAllEnemyConfigs()`. There is
**no `deleteEnemyConfig`** any more — remove a row by editing the CSV.

### 8.3 FormationKind & shot-pattern registries

- `src/utils/formations.ts`: `buildOrbitalPhaseOffsets` (stamps each offset
  with the group's actual size via `phaseCount`), `buildSingleOffset`,
  `orbitalPhaseAngle` / `orbitalPhaseIndex` / `computeOrbitalSlot` (the shared,
  pure, count-based orbital geometry; `DEFAULT_ORBITAL_FORMATION_COUNT = 4`),
  `EnemyFormationKind`, `FORMATION_BUILDERS`, `getFormationBuilder(kind)` (unknown → `buildVFormationOffsets`),
  `formationSpawnCount(kind, count)` — the number of offsets a builder
  produces, used as the source of truth for a group's spawned size.
- `src/utils/enemyShotPatterns.ts`: `VALID_SHOT_PATTERNS`, `sanitizeShotPattern` (unknown → `'none'`), `isValidShotPattern`.
- `src/waves/WaveManager.ts`: `wavePlannedSpawnCount(groups)` (total planned
  spawns) and `validateWaveGroups(groups)` (returns an error naming any
  `single` group whose `count !== 1`). The **declared-vs-planned invariant**
  is that `waveEnemyCount() === planSpawns().length` for every wave; the
  declared size is derived from the builders so an over-declared `single`
  group cannot inflate the alive count, while `validateWaveGroups` surfaces
  the misconfiguration at authoring time.

### 8.4 Entity seam

`Scout`/`Diver`/`Tank`/`Phaser`/`Swarm`/`Boss` (`src/entities/*.ts`) accept an
optional seam config (`size? color? bulletColor? bulletSize? bulletSpeed?
fireInterval? burstCount? shotProbability? rng?`) and store `private readonly
_*` fields derived as `config.xxx ?? CONST` so hard-coded constants remain the
default and old tests stay green. Getters (`effectiveSize`, `effectiveColor`, …)
are used by the entity's own drawing/fire paths.

**Shot probability gate:** each entity stores `_shotProbability`
(`config.shotProbability ?? 1.0`) and an injectable `_rng`
(`config.rng ?? Math.random`). When the fire interval elapses the entity rolls
`this._rng() < this._shotProbability` at the *decision point*: on success it
continues the existing fire path; on failure it consumes the cycle
(`_lastFireTime/_lastBurstTime = now`) and produces no bullet. For the tell
entities (Scout/Phaser) the roll happens *before* a tell is scheduled, so a
skipped cycle never plays an advance cue with no shot; Diver/Tank/Swarm gate at
their interval check; the Boss gates in `_shouldFire` *after* its telegraph
guard (never while a telegraph is scheduled).

### 8.5 Gym surface — GymFodderEnemies + editor panel

`GymFodderEnemies` is the only enemy gym scene. `init({ enemyKey })` loads the
config and calls `getFormationBuilder(cfg.formationKind)` to build
`EnemyFormationConfig` via `enemyConfigToFormationConfig`. `collectBullets`
delegates to the shared `fireForEnemy(entity, cfg.key, now)` dispatcher
(`src/entities/enemyFire.ts`, §2.1), so per-enemy quirks stay behind the
seam and a new archetype is wired once, in the dispatcher table.

**Panel anchoring (AH-0MUAYB7O4009LWBF).** Every plain-DOM gym panel
(`#gym-config-panel` in `GymPlayer`, `#enemy-gym-panel` here and
`#boss-gym-panel` in `GymBoss`) carries the shared `gym-panel` class and is
anchored **bottom-left** (`position: fixed; bottom: 8px; left: 8px`) with a
viewport-relative `max-height: calc(100vh - 120px)` and `overflow-y: auto`.
This keeps the panel clear of the top-left Phaser HUD (lives, power-ups,
weapons, minerals) and caps a tall panel (e.g. the ~21-row enemy editor) so it
scrolls internally instead of extending above the viewport. The in-canvas
`EXPLODE`/`SHOOT`/`DAMAGE` controls and the right-aligned status line moved to
the **bottom-right** in the same change so both the panel and the controls stay
usable. The stylesheet contract is regression-tested in `src/style.test.ts`
(computed styles for each panel id) plus per-scene class/coordinate assertions.

**Collapsible panels (AH-0MUDYFMUX007Q0W3).** Every gym panel is made
collapsible by the shared `makeCollapsible({ panel, title })` helper in
`src/utils/gymPanel.ts`: it wraps the panel's existing children in
`.gym-panel-body` and prepends a `.gym-panel-header` containing a native
`<button class="gym-panel-toggle">`. The button carries `aria-expanded` and
`aria-controls` pointing at the body, and activating it flips the panel's
`data-collapsed` attribute; `src/style.css` hides `.gym-panel-body` when
`data-collapsed="true"`, so a collapsed panel shrinks to its header only. The
header/toggle stay visible, keeping the control discoverable and keyboard
activatable. Panels start **expanded** (`data-collapsed="false"`); the state
is per-scene and deliberately not persisted. Toggle titles are `Ship Config`
(`GymPlayer`), `AI Config` (`GymFodderEnemies`) and `Boss Config` (`GymBoss`). The
helper is unit-tested in `src/utils/gymPanel.test.ts`, the collapsed CSS
contract in `src/style.test.ts`, and the per-scene toggle in each scene's test
file.

The **editor panel** (`src/scenes/gym/GymFodderEnemies.ts`, plain-DOM under
`#game-container`, id `enemy-gym-panel`) mirrors `GymPlayer`: sliders for
`count/spacingX/spacingY/driftSpeed/startX/startY/startXMin/startXMax/startYMin/startYMax/size/bulletSize/fireInterval/shotProbability/bulletSpeed/bulletLifetime/burstCount`,
colour pickers for `color/bulletColor`, selects for
`formationKind`/`shotPattern`/`movementClass`/`attackClass` (the last two are
persisted through the same CSV save path — AH-0MV29NWI1007NKN7), a
**`wrapAware` checkbox** (checked = seam-aware, the default; unchecked = the
bounded classic behaviour — persisted through the same CSV save path, §1.7),
plus **Save** (overwrite active row in `src/data/enemy-configs.csv` via the dev
plugin) and **Save As…** (sanitize → validate → duplicate check via
`listEnemyConfigKeys()`, displayName = raw input; appends a new CSV row).

**In-panel enemy selector (AH-0MV13G5EV008D41E).** The panel also carries the
**enemy selector** (id `enemy-gym-select`): a single `<select>` whose options
are every non-boss `EnemyConfig` key discovered from the config store
(`loadAllEnemyConfigs()`, so seed and `Save As…` entries both appear with no
hard-coded key list) **plus the dedicated Centipede linked-chain archetype**
(AH-0MV4ZOIZR0086T66) — labelled by `displayName` / `Centipede` and seeded from
the scene's active key. Choosing a different config enemy rebuilds the scene
through the shared `respawnFormation()` clean-slate seam — it destroys every
live formation entity and the player's in-flight bullets, loads the selected
config, then reloads every other panel control from that config (discarding
unsaved edits) — so the running scene always matches the selection. Choosing
**Centipede** instead swaps in the shared centipede formation
(`src/scenes/gym/core/centipedeFormation.ts`, the *same* `CentipedeChain` /
`Centipede` code `PlayScene` and `GymCentipede` run) and hides the config-tuning
controls (id `enemy-gym-config-body`) — the Centipede is a wave opt-in, not a
CSV row, so it has no tunable/saveable config. The `boss` archetype is
deliberately excluded (it has its own gym entry).
The four spawn-range sliders (`startXMin/startXMax/startYMin/startYMax`, bounds
`0..GAME_WIDTH` / `0..GAME_HEIGHT`, step 1) are clamped to the canvas and
auto-corrected so `min ≤ max` before the value is used or saved; editing the
legacy scalar `startX`/`startY` collapses its range to that point so the scalar
slider keeps moving the formation base.
Both flows are async: the panel shows `Saving…`, then `Saved`/`Saved as <key>`
or a red **`Save failed — …`** status (`enemy-gym-save-status`). In production
builds writes are unavailable and the status reports it. After a successful
write the scene re-reads the config from the store.
Live `input`/`change` events patch `config.buildOffsets/spacing/drift/start/count`
and best-effort mutate entity `_*` fields (including `_bulletLifetime`, so the
`bulletLifetime` 0.1–5.0 s TTL slider live-applies to already-spawned entities).
Panel is removed on scene
`SHUTDOWN`; stale panels are cleared on rebuild for test isolation.
Queryable DOM ids: `enemy-gym-panel`, `enemy-gym-select`,
`enemy-gym-config-body`, `enemy-gym-save`,
`enemy-gym-save-as`, `enemy-gym-save-as-input`, `enemy-gym-save-status`,
`data-config` / `data-config-value` on controls. The panel also shows a
**live difficulty readout** (id `enemy-gym-difficulty`) that recomputes the
0–100 archetype score on every control change — see §9.

Archetype discovery now lives inside the scene: the enemy selector enumerates
the config store (`loadAllEnemyConfigs()`), so a `Save As…` entry appears on
the next boot with no code change (the retired `src/utils/enemyGymDiscovery.ts`
used to build one index row per config). The gym index lays out three columns:
plain scenes (left), **ENEMIES** (middle) and **Dev Utilities** (right). The
**ENEMIES** column holds a single **"Fodder Enemies"** row that boots
`GymFodderEnemies` bare plus the dedicated **"Boss"** row (scene key
`GymBoss`) that boots the multi-phase `GymBoss` scene directly. Bare
`GymFodderEnemies` is excluded from the plain scene
list, and `GymBoss` is likewise excluded there so the real boss is not
duplicated (AH-0MV13G5EV008D41E; formerly AH-0MUAYB28C004KK7X,
AH-0MTV8OV9V002D8B7). Index rows are
keyboard-operable through the shared `src/utils/focusManager.ts`
(`FocusManager`), which the index opts into in **grid** mode: the first row is
focused by default, **Left**/**Right** move between the three columns
(wrapping at both ends and clamping to a shorter column's last valid row),
**Up**/**Down** move within the current column (wrapping top ↔ bottom), and
**Tab**/**Shift+Tab** keep their linear reading-order cycling; Enter/Space
launch the focused row through the same path as a pointer click
(AH-0MUDZFBYY008P7ZE, AH-0MV1BKZ0J00946EX).

**Level Gym (`GymLevel`, AH-0MUNU6MGM007CI45).** The left column also lists
`GymLevel` (label **Level**). It is a parameterised level-playback gym that
takes a `LevelDefinition` (`{ level, name, waves }`) and plays the waves
sequentially through the shared `CombatScene` core (input, auto-fire,
collision/hit lifecycle and formation drift are the same code as the game and
the other gyms). It shows the level name plus `Wave n/N` in the HUD, starts
the ship with the **spread** and **dual** weapons equipped, and offers the
standard "← INDEX"/ESC navigation. Like every player-bearing gym it binds the
arrow/WASD keys for the shared `_tickPlayer` control step and plays the shared
spawn cue (`playSpawnSound`) as each wave spawns, so the launched level is
fully playable and audible (parity with the game and the other gyms). It is
the launch target of the
difficulty-curve editor's **Launch Level** / **Launch Wave N** buttons: the
editor folds its generated waves into level groups of `CURVE_WAVES_PER_LEVEL`
(3) and offers one **Launch Level** button per group (full level) plus one
**Launch Wave** button per row (single wave). Because the runtime sequencer is
a pure function of its target, a flat curve would otherwise play the *same*
wave three times in a level; regeneration therefore runs each level group
through `sequenceVariedWaves()` (`GymCurveSequencer.ts`), which nudges a
wave's target deterministically (bounded, alternating, at most
`CURVE_WAVE_VARIATION_JITTER` per step) until the composition differs from the
level's earlier waves, while still reporting the designer's authored target on
each wave. This is what fixed the producer-audit rejection of this work item.

### 8.6 Adding a new enemy (convention)

1. **Tune in the gym.** Run `npm run dev`, open the **Gym Index → any
   Enemies entry** (e.g. Scout). Use the **Enemies panel** sliders/selects/
   colour pickers to dial in movement, formation and shot feel — changes
   live-apply without reload.
2. **Save As…** Enter a new name (e.g. `My New Enemy`) and click **Save
   As…**. The name is slugified (`my-new-enemy`), validated
   (`isValidEnemyKey`, ≤40 chars, hyphen slug, unique), and a new row with
   that displayName is appended to `src/data/enemy-configs.csv`.
3. **Appears in the index.** Reload / return to the gym index — the new
   entry appears under the **ENEMIES** section without editing
   `GymIndex.ts` (the CSV is re-read after the write).
4. **Code archetype (when a truly new entity is needed).** If the enemy
   needs new movement/shot code beyond the existing registries: add a new
   entity in `src/entities/<Name>.ts` with the same seam (`size? color? …`),
   a builder in `src/utils/formations.ts` or a shot pattern in
   `src/utils/enemyShotPatterns.ts` with tests, add its archetype key →
   `tryFire*` method to `ENEMY_FIRE_METHODS` in
   `src/entities/enemyFire.ts` (the single fire-dispatch seam; non-firing
   archetypes get an explicit `tryFireNone` entry so they never fall back to
   the aimed shot), wire it in `src/entities/enemyFactory.ts`, and add a seed
   fallback to `DEFAULT_ENEMY_CONFIGS` in `src/core/configDefaults.ts` plus a
   `health` value (default 1). If the entity is multi-hit, implement
   `takeDamage()` (extend `BaseEnemy`, which already provides it from the
   configured `health`).
5. **CSV hygiene.** The committed CSV is the source of truth; a missing or
   malformed file (or a failed dev fetch) falls back to the seed defaults
   without throwing, and the full suite (`npm --silent test`, i.e.
   `/skill:test --type full`) resets the registry between suites. The
   dev plugin validates every write before touching the file and writes
   atomically, so an interrupted write cannot corrupt the committed CSV.

### 8.7 Enemy weapon layer (`weaponId`)

Enemy weapon behaviour is defined independently of the enemy entity classes in
`src/entities/enemyWeapons.ts` (AH-0MXCCKGLV000DE22, parent
AH-0MXBYUK0W004CJVD AC1). An enemy archetype selects a weapon id through the
data-driven `weaponId` config field (`src/data/enemy-configs.csv` →
`EnemyConfig`); the shared dispatcher `src/entities/enemyFire.ts` resolves it
through the registry.

- **Registry.** `ENEMY_WEAPON_REGISTRY` maps each registered id to exactly one
  `EnemyWeaponDefinition`: cadence (`cadence.intervalMs`), projectile/behaviour
  construction (`construct`), telegraph lead (`telegraph.durationMs`), visual
  identity (a key in the shared `ENEMY_BULLET_VISUALS` registry), SFX cue hooks,
  the per-frame behaviour (`straight | homing | mine | beam`) and an opt-in
  per-frame update/collision policy. Registered ids: `none`, `aimed`, `spread`,
  `radial`, `radial-bullets`, `coordinated` (the shipped behaviours) plus the
  three net-new shipped weapons: `minefield` (AH-0MXCCKHYY004C4PR), `seeker`
  (AH-0MXCCKIO3004O9HA) and `laser` (AH-0MXCCKJD8007AVNT).
- **Resolution and fallback.** `defaultWeaponIdForShotPattern()` defaults an
  absent/blank `weaponId` from `shotPattern` (unknown patterns → `aimed`);
  `effectiveEnemyWeaponId()` lets a registered explicit id win and falls back to
  the pattern default for unknown/custom values; `resolveEnemyWeapon()` maps any
  unknown/custom id to the `aimed` definition. The same helpers are exported by
  the leaf `src/core/enemyWeaponIds.ts` so config load needs no engine import.
- **Entity delegation.** `Scout`, `Diver`, `Tank`, `Phaser`, `Swarm`, `Boss`,
  `Raider` and `OrbitalStrike` no longer own firing or projectile-construction
  bodies: their `tryFire*` methods delegate to `fireEnemyWeapon()` /
  `constructBossWeaponVolley()` (Boss phase patterns) and their projectile views
  go through `createEnemyBulletView()`. The source guard
  `src/entities/__tests__/enemyWeaponDelegation.test.ts` fails if a
  per-archetype firing body is re-introduced.
- **Dispatch.** `enemyFire.ts` resolves the archetype's configured `weaponId`
  (with the legacy archetype adapter only as the pre-boot/unknown fallback) and
  calls the weapon's legacy method on the entity when present — entities
  delegate it to the shared layer — or fires the assigned weapon directly
  through the shared engine using the entity's weapon host, so any registered
  weapon can be assigned to any archetype by editing one CSV row. Gameplay is
  pinned unchanged by `src/entities/__tests__/enemyFireRegression.test.ts`.
- **Gym↔game parity.** `enemyFire.ts` remains the single seam consumed by
  `PlayScene` and every gym; the weapon layer lives in the shared
  `src/entities/` module and adds no scene-local firing code.
- **Gym weapon-mix selector (AH-0MXCCKLDJ005BXJE).** `GymFodderEnemies` exposes
  an in-panel `weapon` `<select>` (`ENEMY_WEAPON_SELECT_ID`) whose options are
  read straight from `ENEMY_WEAPON_REGISTRY`, so a designer can assign any
  registered weapon to any non-boss archetype at runtime and watch it fire the
  same shipped code the game runs. Choosing a weapon sets a **session-only
  harness override** (never persisted to `src/data/enemy-configs.csv`), re-arms
  the active archetype through the shared `respawnFormation` seam, and is
  passed as the optional `weaponIdOverride` argument of `fireForEnemy` /
  `collectEnemyFire` (resolved by `resolveEnemyFireWeapon`, which returns the
  same registry definition the game resolves from the config `weaponId`).
  Choosing the archetype's own configured `weaponId` clears the override; the
  override survives archetype and elite-scenario switches; the Centipede chain
  (a non-config archetype whose segments never fire in the game either) keeps
  the neutral `none` weapon. There is no gym-local weapon table, construction
  or cadence rule; pinned by `src/scenes/gym/GymFodderEnemies.weaponMix.test.ts`.

#### Existing-weapon variety pass (AH-0MXCCKK16008EMUC)

Three shipped firing archetypes changed visibly through the shared weapon
layer, without touching their identities:

- **Scout — accelerating aimed pellet.** The Scout default `bulletMovement` is
  the shared `accelerate` component (`src/scenes/core/bulletMovement.ts`,
  launch heading preserved, `acceleration: 60` px/s², `maxSpeed: 170` px/s).
  The 600 ms advance-cue telegraph and pellet identity stay unchanged; the
  threat change is the shot's motion. The march block and custom keys keep the
  historical straight aimed shot.
- **Tank — rotating/spiral ring timing.** The radial weapon advances its ring
  phase by `RADIAL_RING_ROTATION_STEP_RAD = π/8` on each successive volley,
  tracked by the bridged `EnemyWeaponCadence.volleyIndex`. The first volley is
  the historical phase-0 ring; bullet count, speed and the two-phase advance
  cue/fire tell are unchanged.
- **Swarm — staggered coordinated burst.** The coordinated weapon fires its
  `burstCount` flecks one every `COORDINATED_STAGGER_MS` (two 16th-note lattice
  steps = 375 ms at 80 BPM, `COORDINATED_STAGGER_STEP_MULTIPLES = 2`), fanned
  across `COORDINATED_STAGGER_FAN_RAD = 0.24` rad around the aim line and
  capped at `COORDINATED_MAX_FLECKS_PER_BURST = 5`. The shot probability rolls
  once per volley (a failed roll produces no burst); the CSV authors
  `burstCount: 3`, `shotProbability: 0.15`, `fireInterval: 1500 ms`. The
  stagger keeps the volley on the shared beat grid.

**Beat-grid rule for enemy cadence.** Every shipped and new enemy
`fireInterval` is an exact multiple of the shared 16th-note lattice (187.5 ms
at 80 BPM, `beatSubdivisionMs(SIXTEENTH_NOTE_SUBDIVISIONS)` in
`src/utils/beat.ts`). The shipped CSV rows and registered weapon-definition
cadences were snapped to the nearest lattice multiple (for example Scout
1200 → 1125 ms, Diver minefield 2600 → 2625 ms, Tank 2400 → 2437.5 ms, Raider
seeker 1800 → 1875 ms, Phaser laser 2000 → 2062.5 ms, Swarm 900 → 1500 ms with
the new 3-fleck burst and 0.15 probability). `src/data/enemyCadenceLattice.test.ts`
enforces the invariant catalogue-wide across the CSV catalogue, the registered
weapon definitions and the entity default constants, so no off-grid enemy
cadence can be authored. The `DEFAULT_ENEMY_CONFIGS` seed fallback keeps the
documented legacy cadence divergence (as with the minefield/seeker/laser
slices) so the difficulty model, campaign composition and recorded evaluation
baselines stay byte-stable; the CSV remains the runtime source of truth.

**Gym↔game parity.** All three behaviours live in the shared weapon layer and
are exercised through `fireForEnemy` / `collectEnemyFire` and the shared bullet
lifecycle in `PlayScene` and `GymFodderEnemies`; pinned by
`src/entities/__tests__/enemyVarietyPass.test.ts`,
`src/scenes/PlayScene.test.ts` and `src/scenes/gym/GymFodderEnemies.test.ts`.

#### Minefield weapon (AH-0MXCCKHYY004C4PR)

The first shipped net-new weapon. `minefield` is a registered,
**implemented** weapon (`pattern: 'minefield'`, `behaviour: 'mine'`,
`visual: 'mine'`, dedicated `legacyMethod: 'tryFireMinefield'` that no entity
class implements, so any archetype assigned `weaponId: minefield` in the CSV
dispatches through the shared `construct` host).

- **Fair two-phase telegraph (≥ 500 ms).** The deployment tell plays the
  advance cue and lasts `definition.telegraph.durationMs` (600 ms). Deployed
  mines are then **harmless** until the configurable arming delay
  (`MINE_ARM_DELAY_MS` 600 ms, host override `mineArmDelayMs` clamped up to
  `MIN_BULLET_TELEGRAPH_MS` 500 ms), so a player always sees the tell before
  the hazard arms.
- **Deployment and hard caps.** One volley deploys a downward fan of mines
  capped at `MAX_MINES_PER_VOLLEY = 3` (a larger `burstCount` is clamped).
  Mines drift at `bulletSpeed × 0.35` (`MINE_DEPLOY_DRIFT_FACTOR`) and the
  shared lifecycle's `MAX_BEHAVIOUR_PROJECTILES = 64` behaviour cap bounds
  the concurrent behaviour-driven projectiles.
- **Bounded linger.** Mines own their lifetime as a **weapon property**
  (`MINE_LINGER_SECONDS = 4.5`, host override `mineLingerSeconds`); the
  archetype's `bulletLifetime` column is not repurposed (the Diver row keeps
  its pinned 1.5 s bullets). A mine that is never triggered expires harmlessly
  at the end of that lifetime.
- **Proximity trigger + shared detonation.** The `mine` behaviour arms after
  the delay and latches `triggered`/`live` when the live player enters
  `triggerRadius` (40 px default, host override `mineTriggerRadius`). The
  shared `CombatScene._handleCollisions` branch then detonates an armed,
  triggered mine: the shared impact flash + cue plus `_hitPlayer()` — Force
  Field defuses a triggered mine for one charge instead of reflecting it, and
  invulnerability still suppresses the hit. Unarmed and untriggered mines are
  harmless on contact and stay alive. No scene owns mine logic.
- **Visual identity.** `src/utils/bulletVisuals.ts` registers the `mine`
  enemy identity and the shared `mine` shape primitive: a spiked hazard body
  with an eight-spike warning rim, hot core and inner ring. The weapon's
  state redraw hook pulses the dim arming blink while unarmed and a brighter
  breathing pulse once armed; the `mine` muzzle pop marks deployment and the
  shared impact cue/flash marks detonation.
- **Balance numbers.** The shipped `diver` row carries `weaponId: minefield`
  with mining tuned through the existing columns: `fireInterval` 2625 ms,
  `burstCount` 3, `shotProbability` 0.85, `bulletSpeed` 110 px/s (pinned),
  `bulletLifetime` 1.5 s (pinned), `bulletColor` `0xff5544`, `bulletSize` 5.
  See `docs/BALANCING.md` for the recorded tuning evidence.
- **Gym coverage.** `PlayScene` and `GymFodderEnemies` (the Diver route) both
  fire the weapon through `fireForEnemy` and resolve detonation through the
  inherited `CombatScene._handleCollisions`; pinned by
  `src/entities/__tests__/minefieldWeapon.test.ts`,
  `src/scenes/core/CombatScene.test.ts`, `src/scenes/PlayScene.test.ts` and
  `src/scenes/gym/GymFodderEnemies.test.ts`.

#### Seeker missile weapon (AH-0MXCCKIO3004O9HA)

The second shipped net-new weapon. `seeker` is a registered, **implemented**
weapon (`pattern: 'seeker'`, `behaviour: 'homing'`, `visual: 'seeker'`,
dedicated `legacyMethod: 'tryFireSeeker'`). The Raider implements
`tryFireSeeker` as a thin attack-run gate around the shared weapon layer (so it
still never fires from patrol, and the level fire rule `shootEnabled` is
unchanged); any other archetype assigned `weaponId: seeker` lacks the method
and fires directly through the shared `construct` host.

- **Fair two-phase telegraph (≥ 500 ms).** The launch tell plays the advance
  cue and lasts `definition.telegraph.durationMs` (`SEEKER_TELL_MS` 600 ms);
  the launch itself plays the fire cue and spawns the missile's muzzle pop. A
  failed `shotProbability` roll consumes the cycle at the decision point
  without starting a tell or playing the advance cue.
- **Bounded homing (real counterplay).** Each missile carries the shared
  `homing` behaviour handle (`bulletBehaviour.ts`) created with
  `SEEKER_TURN_RATE_RAD_PER_S` (~1.73 rad/s, ~99°/s; host override
  `seekerTurnRate`, clamped to the fairness ceiling
  `MAX_SEEKER_TURN_RATE_RAD_PER_S` = π rad/s). It launches aimed at the live
  target through the wrap-aware aim seam, then turns toward the live player
  with no overshoot. Its lifetime is **weapon-owned** (`SEEKER_LIFETIME_SECONDS`
  3.2 s; host override `seekerLifetimeSeconds`, clamped to
  `MAX_SEEKER_LIFETIME_SECONDS` 5 s) — the archetype's `bulletLifetime`
  column is untouched — so a player can out-turn it or outlast it; no hit is
  unavoidable.
- **Hard caps.** One volley launches at most `MAX_SEEKERS_PER_VOLLEY = 2`
  (a larger `burstCount` is clamped) and a per-scene spawn-window budget caps
  concurrent live seeker missiles at `MAX_CONCURRENT_SEEKERS = 6` (each entry
  expires after the bounded lifetime); the shared lifecycle's
  `MAX_BEHAVIOUR_PROJECTILES = 64` cap additionally bounds behaviour-driven
  projectiles.
- **Visual identity + impact.** `src/utils/bulletVisuals.ts` registers the
  `seeker` enemy identity on the shared `missile` shape primitive: a finned
  missile body with a hot-orange fill (`0xffb347`), crimson rim (`0xff3b6b`),
  short fading tail and an orange launch pop — distinct from the Raider's
  `dart` aimed shot, the OrbitalStrike's `warhead` and every straight-line
  bullet. The missile's sprite nose follows its homing heading; the shared
  collision pass plays the shared impact flash tinted with the missile colour
  and `playBulletDestructionSound`, and Force Field/invulnerability behave
  exactly as for any enemy bullet.
- **Balance numbers.** The shipped `raider` row carries `weaponId: seeker`
  with tuning through the existing columns: `fireInterval` 1875 ms,
  `shotProbability` 0.7, `bulletSpeed` 150 px/s, `burstCount` 1,
  `bulletLifetime` 1.4 s (pinned/unused by the seeker), `bulletColor`
  `0xffb347`, `bulletSize` 5. The recorded eval-harness evidence lives in
  `docs/BALANCING.md`.
- **Gym coverage.** `PlayScene` and `GymFodderEnemies` (the Raider route) both
  fire the weapon through `fireForEnemy` and steer it through the inherited
  `advanceWrappingBullets(..., this.player)` seam; no scene owns homing logic.
  Pinned by `src/entities/__tests__/seekerWeapon.test.ts`,
  `src/entities/Raider.test.ts`, `src/utils/bulletVisuals.test.ts`,
  `src/scenes/PlayScene.test.ts` and
  `src/scenes/gym/GymFodderEnemies.test.ts`.

#### Laser beam weapon (AH-0MXCCKJD8007AVNT)

The third shipped net-new weapon. `laser` is a registered, **implemented**
weapon (`pattern: 'laser'`, `behaviour: 'beam'`, `visual: 'laser'`, dedicated
`legacyMethod: 'tryFireLaser'`). The Phaser implements `tryFireLaser` as a
thin delegation (re-enabling the shared weapon layer's SFX for that
archetype); any other archetype assigned `weaponId: laser` lacks the method
and fires directly through the shared `construct` host.

- **Fair charge tell (2000 ms).** Each activation spawns a telegraphed beam
  hazard whose charge telegraph is `definition.telegraph.durationMs` /
  `LASER_TELL_MS` (2000 ms: raised from 600 ms to 900 ms for
  AH-0MYA3MBTV005QEY3 AC1, then to 2000 ms by review; host override
  `tellDurationMs`, clamped up to `MIN_BULLET_TELEGRAPH_MS` 500 ms). From a
  standing start with the 250 ms reaction budget (`BEAM_REACTION_BUDGET_MS`),
  `THRUST_ACCELERATION` 300 px/s² and `MAX_SPEED` 175 px/s cover ≈ 255 px —
  ≈ 16× the 16 px hit-corridor half-width (`LASER_BEAM_WIDTH_PX` 12 px / 2 +
  `SHIP_SIZE` / 2 = 16 px), clearing the ≥ 2× escape margin many times over.
  The charge tell draws the **whole lethal lane** as a high-contrast band
  (`ENEMY_LASER_TELL_MIN_WIDTH_PX` 4 px floor, alpha never below
  `ENEMY_LASER_TELL_MIN_ALPHA` 0.7) along the hazard segment plus a bright
  inner core and growing emitter core. It **flashes at an increasing rate**
  starting every 0.5 s (`beamTellFlashIntervalSeconds`, ×0.75 per flash down
  to a 0.1 s floor) and the band **grows** from the 4 px floor to the exact
  lethal 12 px width as the shot nears (`beamTellWidthPx`), so the player can
  read both urgency and the exact lane. It only becomes lethal when the tell
  elapses. The weapon plays its charge advance cue and fire cue at the
  decision point.
- **Bounded beam, 0.4 s contact dwell, damage once.** The live window is
  `LASER_DURATION_MS` (700 ms, long enough for the dwell; host override
  `laserDurationMs`, clamped to `MAX_LASER_DURATION_MS` 800 ms). The shared
  `enemyBeamHazard` handle owns the telegraph → live → expiry clock, the
  finite segment capsule test and the **0.4 s continuous-contact dwell**
  (`BEAM_CONTACT_DAMAGE_MS`): a live beam only damages a ship that stays in
  contact with it for a full 400 ms (contact accumulates frame by frame and
  resets the moment contact breaks), so a glancing clip or a ship that clears
  the lane in time costs no life. The **damage-once-per-activation** latch
  still caps a full dwell at one hit. The beam is **not** a projectile:
  player bullets pass through it, Force Field does not reflect it, and
  invulnerability is respected through the shared `_hitPlayer()` path.
- **No wrap.** A beam is a finite straight segment fired from the enemy's
  position along the **direct** (unwrapped) bearing to the live target, with
  length `LASER_BEAM_LENGTH_PX` (the arena diagonal). Unlike straight bullets
  it never wraps at the arena seam, so a beam leaving the right edge never
  hits a wrapped point on the left. The source tracks the firing enemy's live
  position (`source` on the weapon host) while the destination endpoint locked
  at activation stays fixed, so the segment pivots around that fixed far
  endpoint and the drawn beam, lethal corridor and hit test stay one segment.
- **Cooldown and concurrency cap.** `fireInterval` (the Phaser row's
  2062.5 ms cadence) is measured from activation start to the next activation;
  `shotProbability` rolls at the decision point (a failed roll consumes the
  cycle with no cue). At most `MAX_CONCURRENT_LASER_BEAMS` (3) beams may be
  charging or live per arena (counted from the first tell frame to live-window
  expiry); a Phaser whose shot is due while the cap is full **defers**
  deterministically — it leaves its cadence cycle unconsumed and does not roll
  RNG, then fires in arena order on the next free slot (no random drop, seeded
  cadence preserved). The existing level fire gating (`shootEnabled`, `alive`)
  is unchanged.
- **Visual + SFX identity.** `src/vfx/enemyLaserBeam.ts` draws the lane-band
  charge tell (the exact lethal corridor, high contrast for the whole tell,
  flashing faster and widening to the lethal width as the shot nears) and the
  live **electric-violet** column with a white-hot core
  (`ENEMY_LASER_BEAM_COLOR` `0x9b5cff`, core `0xf4eaff`), and
  `src/utils/bulletVisuals.ts` registers the `laser` emitter spark identity
  with a violet launch pop. The look is deliberately distinct from the
  player's amber mining laser, the wave laser's red hitscan and the
  Capturer's magenta tractor beam. SFX reuse the Phaser's charge/fire pair
  (`playPhaserAdvanceCue` + scheduled `playPhaserFireSound`); no new baked
  cue or asset is required.
- **Hard caps.** Width defaults to `LASER_BEAM_WIDTH_PX` (12 px; host
  override `laserWidthPx`, capped at `MAX_LASER_BEAM_WIDTH_PX` 28 px), so the
  drawn beam stays equal to the capsule hit test. Concurrent beams per arena
  are capped at `MAX_CONCURRENT_LASER_BEAMS` (3); beams are station-keeping
  marker bullets and share the behaviour-projectile caps
  (`MAX_BEHAVIOUR_PROJECTILES` 64) and the scene's bounded bullet list.
- **Balance numbers.** The shipped `phaser` row carries `weaponId: laser`
  with `fireInterval` 2062.5 ms, `shotProbability` 1, `burstCount` 1,
  `bulletColor` `0x9b5cff`, `bulletSize` 5, `bulletSpeed` 90 px/s (pinned) and
  `bulletLifetime` 1.75 s (pinned/unused by the laser, which owns its
  telegraph + duration). See `docs/BALANCING.md` for the recorded tuning
  evidence.
- **Gym coverage.** `PlayScene` and `GymFodderEnemies` (the Phaser route) both
  fire the weapon through `fireForEnemy`, step the hazard through the inherited
  `advanceWrappingBullets(..., this.player)` lifecycle and resolve the damage
  through the inherited `CombatScene._handleCollisions` pass — no scene owns
  beam logic. Pinned by `src/entities/__tests__/laserWeapon.test.ts`,
  `src/vfx/enemyLaserBeam.test.ts`, `src/utils/bulletVisuals.test.ts`,
  `src/scenes/PlayScene.test.ts` and
  `src/scenes/gym/GymFodderEnemies.test.ts`.

#### Adding an enemy weapon (recipe)

A new weapon is a small, parity-safe change because it adds data and shared
code, never a per-scene or per-archetype branch. The recommended sequence:

1. **Declare the id** in `src/core/enemyWeaponIds.ts` (`ENEMY_WEAPON_IDS`), so
   CSV/config validation accepts it without pulling engine code into boot.
2. **Define the weapon** in `ENEMY_WEAPON_REGISTRY` (`src/entities/enemyWeapons.ts`)
   with a lattice-exact `cadence.intervalMs` (an exact multiple of
   `beatSubdivisionMs(SIXTEENTH_NOTE_SUBDIVISIONS)`, 187.5 ms at 80 BPM), a
   ≥ 500 ms `telegraph.durationMs`, a visual identity registered in
   `src/utils/bulletVisuals.ts` (`ENEMY_BULLET_VISUALS`), its SFX hooks, its
   behaviour kind and a `construct` host. Add the `EnemyWeaponBehaviour` kind to
   `src/scenes/core/bulletBehaviour.ts` if it is genuinely non-straight, keeping
   the step pure and allocation-free (the shared `bulletLifecycle` steps it).
3. **Keep the collision seam shared.** Any bespoke hit/detonation behaviour
   (mines, beams, homing) belongs in the inherited combat collision pass or a
   shared `src/scenes/core/` helper — never in `PlayScene` or a gym scene.
4. **Assign it through data.** Set `weaponId: <id>` on the row in
   `src/data/enemy-configs.csv` (and, for a new behaviour by default, the entity
   default constant). Unknown/custom ids must keep falling back to `aimed`.
5. **Wire the feedback.** If the weapon has its own destruction/hit cue, extend
   `src/audio/enemyDestructionAudio.ts`, `src/audio/effects.ts`,
   `audio/toneforge/manifest.json` and the cue-mapping doc rather than branching
   in a scene.
6. **Cover it.** Add a unit/behavioural test for the behaviour and a game↔gym
   check through `fireForEnemy` + `advanceWrappingBullets`; the catalogue guards
   (`src/data/enemyCadenceLattice.test.ts`,
   `src/entities/__tests__/enemyWeaponDelegation.test.ts` and
   `src/scenes/core/CombatScene.equivalence.test.ts`) must stay green.
7. **Document it** here (§1 catalogue and §8.7), in `docs/GYM_PARITY.md`, the
   cue/balance/perf docs as applicable, and, when the user-facing roster changes,
   GDD §2.5/§4.1 and the README.

## 9. Enemy difficulty scoring (AH-0MTZWZ7MC002B01K)

A pure, deterministic, **absolute** 0–100 difficulty index for enemies,
waves and levels. It exists so level authoring is *measured* rather than
guessed: a designer can compare two archetypes, a reviewer can audit the
campaign ordering, and a regression test pins the intended progression.

- **Module:** `src/core/enemyDifficulty.ts` (no Phaser, no browser globals;
  runs under Vitest/happy-dom).
- **Unit tests:** `src/core/enemyDifficulty.test.ts` (monotonicity per axis,
  `shotPattern === 'none'` independence, health factor (monotonicity and
  non-firing independence), Asteroid split chain, wave mix).
- **Calibration test:** `src/waves/enemyDifficulty.campaign.test.ts` (pins the
  non-decreasing ten-level configured curve and the real `LEVELS`), plus
  `src/waves/campaignInvariants.test.ts` (style variety, difficulty continuity,
  authoring mix) and `src/waves/campaignRoster.test.ts` (roster coverage and
  player-targeter pairing).

### 9.1 The three functions

| Function | Scores | Returns |
|----------|--------|---------|
| `enemyDifficulty(config)` | one `EnemyConfig` archetype | `{ score, breakdown, factors }` |
| `waveDifficulty(wave)` | one `WaveDefinition` (count-sensitive total threat) | `{ score, breakdown, factors }` |
| `levelDifficulty(waves)` | a level (ordered waves) | `{ score, breakdown, factors }` |

The score is **absolute** (Producer decision Q3): it depends only on enemy
properties — never on player HP, lives, weapons or power-ups. Same input ⇒
same output; no game instance is required. Scores are fractional (0–100);
rounding is a presentation concern only.

### 9.2 Factors, weights and ranges

Each factor is clamped to its range and linearly normalised to 0–100, then the
weighted mean is taken (`WEIGHT_SUM` normalisation keeps the total 0–100). All
constants live in `FACTOR_WEIGHTS` / `FACTOR_RANGES` in the module.

| Factor | Weight | Range | Notes |
|--------|-------:|-------|-------|
| `count` | 25 | 1–200 | Enemies in the formation (ceiling = gym slider max). |
| `driftSpeed` | 8 | 0–200 px/s | Formation movement speed. |
| `shotPattern` | 15 | ordinal 0–5 | Dodging difficulty: none 0, aimed 1, coordinated 2, spread 3, radial 4, orbital 5. |
| `fireInterval` | 12 | 100–5000 ms | **Inverted** (fire rate) — a shorter interval scores higher. |
| `shotProbability` | 5 | 0–1 | Chance an enemy fires per cycle. |
| `bulletSpeed` | 5 | 40–600 px/s | Bullet velocity. |
| `bulletLifetime` | 6 | 0.1–5.0 s | Bullet TTL — **not** inverted: a longer-lived bullet wraps the screen and stays lethal, so a higher value scores higher. Matches the gym slider range. |
| `burstCount` | 12 | 1–24 | Bullets per volley / radial spokes. |
| `formationKind` | 8 | ordinal 0–5 | Positional threat: single 0, v 1, diver 2, rect 3, march 3 (rigid block, shares the rect ordinal), swarm 4, orbital 5. |
| `asteroidSplit` | 10 | 1–7 | Split-chain entity count; one large Asteroid = 7 destroyed enemies (GDD §4.1 E6). |
| `health` | 10 | 1–5 HP | Enemy durability; **not** inverted — a durable multi-hit archetype is harder to survive, so a higher value scores higher. Range covers the single-hit default (1) and the 5-HP Harvester (GDD §4.2). |

**Non-firing axes** (`count`, `driftSpeed`, `shotPattern`, `formationKind`,
`asteroidSplit`, `health`) always contribute. The **firing factors**
(`fireInterval`, `shotProbability`, `bulletSpeed`, `bulletLifetime`,
`burstCount`) **contribute zero** when
`shotPattern === 'none'` (e.g. the Asteroid) or when `waveDifficulty` scores a
wave with `shootEnabled: false` (GDD §2.4 — Levels 1–3). Health is a *non-firing*
axis — durability is not an attack behaviour — so it contributes even for an
archetype or wave whose firing is suppressed.

### 9.3 Composition

- **Wave** (count-sensitive total threat):

  `totalThreat = Σ enemyScore × count`, then
  `score = 100 × totalThreat / (totalThreat + 900)`.

  The saturating (diminishing-returns) curve is strictly increasing in total
  threat, so the score rises with group count, enemy count and mix, while a
  wave of many weak enemies does not swamp a wave of few strong ones. The
  Asteroid split chain is represented by the `asteroidSplit` factor, so counts
  are used verbatim (no double counting).

- **Level** (content quality): the **enemy-count-weighted mean** of the
  per-enemy difficulty across every group in every wave. Weighting by count
  means the level score reflects the *average threat of the content*, which
  is what makes the campaign progression meaningful: Level 5
  (**Predictable Death**) is uniformly high-threat even though it has
  *fewer* enemies than earlier levels. Total wave threat remains available
  from `waveDifficulty`.

- **Breakdowns:** every function returns `breakdown` (weighted per-factor
  contributions for enemies; per-group or per-wave scores for waves/levels)
  and `factors` (raw normalised values and derived counts) so any score can
  be explained.

### 9.4 Recomputed campaign table (GDD §3.2)

Scores computed from the real `LEVELS` in `src/waves/Formations.ts`. The
campaign is **ten levels**: Levels 1–3 are the no-fire onboarding section,
Levels 4–5 introduce enemy fire, and Levels 6–10 interleave the classic-arcade
roster as hand-authored showcase waves. The **configured target curve**
(`defaultDifficultyCurves()`) is non-decreasing across all ten levels and is
enforced by `src/waves/enemyDifficulty.campaign.test.ts` and
`src/waves/campaignInvariants.test.ts`. The **computed** `levelDifficulty` mean
below is a composition property, not the calibrated guarantee: a `fixed`
showcase wave can deliberately feature a weaker archetype, so the computed means
are not strictly monotonic across Levels 6–10.

| Level | Theme | Difficulty (0–100) |
|-------|-------|-------------------:|
| 1 | Entry | 6.75 |
| 2 | Descent | 12.85 |
| 3 | The Core | 14.22 |
| 4 | Firestorm | 21.44 |
| 5 | Predictable Death | 28.64 |
| 6 | Invasion | 17.12 |
| 7 | Segmented Assault | 22.46 |
| 8 | Gridlock | 20.83 |
| 9 | Orbital Siege | 24.07 |
| 10 | The Gauntlet | 22.84 |

Per-archetype scores for the seed enemies (with firing where the archetype
fires): Scout 13.57, Diver 21.46, Tank 27.08, Phaser 29.20, Swarm 18.87,
Boss Swarm 21.40, Asteroid 8.62 (split chain only — it never fires),
Harvester 8.62 (5 HP, non-firing; its durability contribution equals the
Asteroid's split-chain contribution).

> **Tuning guidance.** The weights are subjective by nature; the index is a
> relative, monotonic ordering, not an absolute truth. Tests pin *ordering*
> and *monotonicity*, not the magic numbers. Any weight change must be
> re-checked against both the per-axis monotonicity tests and the campaign
> calibration test.

#### Campaign structure and design rules (10 levels)

The ten-level campaign (parent epic AH-0MV29SBAQ000HQR2; expanded to 10 waves
per level by AH-0MVCC8XSS007P01Z / AH-0MVCYANT6003SG5C) interleaves the
classic-arcade roster with the existing archetypes. Every level spans exactly
ten waves, with wave 10 the level's mini-boss (`miniBoss: true`):

| Level | Theme | Dominant identity archetype | Featured showcase |
|-------|-------|-----------------------------|-------------------|
| 1 | Entry | `scout` | V-formation drift (no fire) |
| 2 | Descent | `diver` | Diver/swarm drift (no fire) |
| 3 | The Core | `tank` | Rect + V pairs (no fire) |
| 4 | Firestorm | — (deliberate mix) | First enemy fire (aimed/spread/radial) |
| 5 | Predictable Death | `phaser` | Fixed orbital Phasers (memorisable radial) |
| 6 | Invasion | `march` | Space-Invaders `march` + Galaga `capturer` tractor pull |
| 7 | Segmented Assault | `tank` | Centipede `centipede` chain + Pac-Man `ghosts` pursuit |
| 8 | Gridlock | — (deliberate mix) | Frogger `laneTraffic` lanes + Robotron `horde` + Defender `raider` dive |
| 9 | Orbital Siege | `phaser` | Missile-Command `orbital-strike` arcs + orbital Phasers + `ghosts` |
| 10 | The Gauntlet | — (deliberate mix) | Dense mixed finale of the remaining roster |

The dominant column is the same `LEVEL_IDENTITY` contract documented in
§1.5.10; the GDD §3.2 identity column is its prose form. A deliberate mix
(Levels 4, 8 and 10) has no single dominant anchor and is asserted through its
showcase archetypes instead.

Wave 10 of **every** level is its bespoke mini-boss (see §1.0): Pulse Warden,
Coil Sentinel, Shard Matron, Void Herald, Ion Tyrant, Cinder Maw, Prism Wraith,
Gravemind, Star Eater and The Hollow King for levels 1–10 respectively.

Four design rules are enforced by tests:

1. **Roster coverage** — every classic-arcade archetype appears at least once
   across the merged campaign (`src/waves/campaignRoster.test.ts`). `march`,
   `capturer` and `raider` ship as wave groups; `ghosts`, `centipede`, `horde`
   and `laneTraffic` are spawner-delivered via per-wave opt-in flags;
   `orbital-strike` is the campaign-wide telegraphed hazard armed by the strike
   planner from global wave index 3.
2. **Player-targeter pairing** — every wave that fields a player-targeting
   archetype (`capturer`, `ghost-*`, `grunt`, `raider`) also fields at least one
   non-player-targeting kind, so a targeter is never the sole threat in a wave
   (`src/waves/campaignRoster.test.ts`).
3. **Style variety** — adjacent levels differ in their dominant movement/attack
   style, and the configured target curve is non-decreasing
   (`src/waves/campaignInvariants.test.ts`).
4. **Campaign-wide variety** — no two sequential waves in a level share the same
   archetype composition, every level fields at least two archetypes across its
   ten waves, and each level keeps its `LEVEL_IDENTITY` dominant archetype and
   showcase (`src/waves/campaignVariety.test.ts`,
   `src/waves/campaignVerification.test.ts`; definition and evidence in §1.5.10).

Levels 1–3 stay `shootEnabled: false` (GDD §2.4); Levels 4–10 fire (GDD §2.5).
Each featured archetype debuts on a hand-authored `fixed` wave so its showcase
is guaranteed for a given run seed; the remaining waves are generated (`curve`).

### 9.5 Where it surfaces

- **Enemy Gym editor panel:** the live `enemy-gym-difficulty` readout shows the
  edited archetype's score and updates on every slider/select/colour change
  (`GymFodderEnemies._updateDifficulty`).
- **Library:** `enemyDifficulty` / `waveDifficulty` / `levelDifficulty` are
  importable for scripts, docs tables and future tooling.

### 9.6 Runtime auto-sequencer & sequenced campaigns (AH-0MUDIWETP003XC3X, AH-0MUH6LEYY0054E63)

The runtime **auto-sequencer** (`src/core/difficultySequencer.ts`,
`sequencer(curve, candidates, options)`) is the delivered, pure primitive that
picks and tunes candidate enemy groups to best approximate a target difficulty
curve (one target per wave). It is wired into the playable run by
`src/waves/sequencedLevels.ts` (`buildSequencedLevels(rows?, candidates?,
options?)`), which calls `sequencer()` per `curve`/`dynamic` wave, converts each
`ShootableWave` to a `WaveDefinition`, and applies the campaign fire rule.

- **Config:** `src/data/difficulty-curves.csv` — one row per `(level, wave)`.
  Columns: `level` (1-based), `levelName`, `wave` (1-based), `targetDifficulty`
  (0–100) and an optional `generation` (`curve` | `fixed` | `dynamic`, default
  `curve`). The number of rows for a level sets its wave count; in the
  expanded campaign every level 1–10 has exactly **ten rows (100 waves)**, and
  row 10 of every level is that level's hand-authored mini-boss wave
  (`generation: fixed`, mapping to the `miniBoss: true` wave in
  `Formations.ts`). The level
  count and names are therefore data-driven. The CSV is loaded through the same
  `configStore` / `configCsvPlugin` pipeline as the enemy/ship CSVs (editable in
  dev via `/api/csv/...`, bundled read-only in production) with the
  `parseDifficultyCurves` / `serializeDifficultyCurves` /
  `validateDifficultyCurveRow` codec (`src/core/csv.ts`). The legacy 4-column
  form keeps working: an absent `generation` defaults to `curve`, and the codec
  always writes the column back.
- **Candidate pool (AH-0MUR1HZLQ001ELX9):** the default pool
  (`defaultCandidatePool()`) deliberately excludes two archetypes that are
  delivered by their own spawners: the **Harvester** (rare later-level roaming
  spawn, `HarvesterSpawner`) and the **Asteroid** (random offscreen spawner,
  `AsteroidSpawner`). The asteroid is explicitly **not wave-accounted**
  (AH-0MUJM746P000QAEO), so a sequenced wave group containing one would be
  counted by `WaveManager.waveEnemyCount()` but never un-counted — the wave
  would never clear, soft-locking the run and making the boss unreachable.
  Excluding it keeps every sequenced group wave-accounted and preserves the
  "asteroids are not wave-accounted" contract for the random spawner and split
  children.
- **Per-level archetype variety cap (AH-0MV2SGIX5005PFJT):** the sequencer
  selects a wave's composition purely by minimising the error against its
  `targetDifficulty`, so without a composition constraint the highest-rated
  archetype — the Phaser's `orbital` formation (ordinal 5 in the
  `formationKind` scale) — became the best fit for **every** wave once the
  target crossed ~30. The late game then collapsed onto one movement style
  ("once an orbital formation appeared, all subsequent waves were orbital").
  `MAX_ARCHETYPE_PER_LEVEL` (`src/core/difficultySequencer.ts`, default **1**)
  caps the number of waves within one level in which a single archetype may
  appear. `buildSequencedLevels()` creates one `archetypeUsage` map per level
  and shares it across the level's per-wave `sequencer()` calls, so the cap
  spans the whole level; `sequencer()` records each wave's archetypes and
  excludes at-cap archetypes from both the primary selection and multi-group
  composition. It falls back to the full pool when every archetype is already
  at the cap, so a wave can never be starved into an empty/soft-locking
  composition. The cap applies **only to generated (`curve`/`dynamic`) waves**:
  an authored `fixed` wave is never passed to the sequencer and may still use
  any archetype, so the orbital Phaser remains an authorable set-piece and is
  still exercised by the gyms (gym↔game parity, §5.1). Raise the constant or
  pass `maxArchetypePerLevel` to relax the rule; `Infinity` disables it. The
  shipped level 5 therefore keeps the orbital Phaser in one wave (W1) and
  composes W2 from non-orbital archetypes.
- **Per-wave generation modes (AH-0MUJSUQD8003FSUT):** `generation` is a
  **per-wave** selector and the three modes may be mixed freely within a level:
  `curve` builds the wave from its target once (fixed for the run); `fixed`
  uses the static `LEVELS` wave at the same `(level, wave)` verbatim (its own
  `shootEnabled` flag) and is **never** passed to the sequencer (its
  `targetDifficulty` is ignored); `dynamic` rebuilds the wave from its curve at
  run start, seeded from the run seed, so successive runs differ while a given
  seed reproduces exactly. The `dynamic` seed shifts the wave's target by up to
  ±`DYNAMIC_TARGET_JITTER` points before sequencing (the saved curve is never
  mutated); the no-fire opening waves (levels 1–3) instead use the tight
  ±`EARLY_DYNAMIC_TARGET_JITTER` (2) and a **curated** candidate pool with a
  minimum count of 4, so the opening (L1W1, L1W2, L2W1, L2W2) stays varied and
  never degenerate (AH-0MUOCJM0N000RW2B). A missing/unknown mode falls back to
  `curve`. The legacy per-level
  `source` column (`generated` | `scripted`, AH-0MUH7Q6HN0006QPD) is still read
  when `generation` is absent: `scripted` → `fixed`, `generated` → `curve`. The
  merged campaign starts from the static `LEVELS` skeleton, so levels 1–5 are
  always present unless a configured level overrides one, and a configured
  level numbered beyond the static five is appended (ordered ascending by
  `level`, because `WaveManager` progresses by array index). An all-`fixed`
  level whose row count matches the static level is returned byte-for-byte.
  This lets designers hand-tune onboarding and set-piece waves while the
  sequencer ramps the rest.
- **Toggle:** the `GameRules.sequencedWavesEnabled` scalar
  (`src/core/rules.ts`, default **`true`** — AH-0MUJSUTLA006Q8E1) in the
  `ai-hell-game-rules` localStorage record. `PlayScene.create()` resolves the
  campaign through `resolveCampaignLevels()` on every run — the sequenced
  campaign when the toggle is `true`, the static `LEVELS` campaign when it is
  `false` — and applies the level enemy-count scaling to either (see below).
  A campaign injected with `WaveManager.setLevels()` (tests, future callers)
  is left untouched. A malformed/non-boolean toggle value falls back to the
  default.
- **Level enemy-count scaling (AH-0MVLJF30O000E3J3):** `resolveCampaignLevels()`
  (`src/scenes/PlayScene.ts`) is the **single** campaign-build seam that applies
  the shared `applyEnemyCountScaling()` helper (`src/core/levelScaling.ts`)
  once per level, to **both** the static `LEVELS` campaign and the sequenced
  campaign. Each group's `count` is multiplied by
  `enemyCountMultiplier(level)` — 1.00 at level 1 rising linearly to 2.00 at
  level 10 — rounded half up, floored at 1 and capped at
  `GameRules.enemyCountCap` (200); `single`-formation groups stay at exactly 1.
  Level 1 is the identity, so the onboarding/calibration data is unchanged. The
  scaling always reads the pristine authored/sequenced source and returns new
  level/wave/group objects, so repeated builds are idempotent (never
  double-scaled) and the authored `LEVELS` data is never mutated. Determinism is
  unaffected: same-seed sequenced builds stay byte-identical. The tuned values
  live in `GameRules` (`enemyCountMultiplierAtMaxLevel`,
  `levelScalingMaxLevel`, `enemyCountCap`), not in the seam.
- **Fire rule:** derived from the 1-based level number for **`curve`/`dynamic`**
  waves — levels 1–3 do not fire, levels 4+ do (GDD §2.4/§2.5) — and passed to
  `sequencer()` as `defaultShootEnabled`; **`fixed`** waves keep their own
  `LEVELS` flags.
- **Determinism:** `curve` and `fixed` waves are a pure function of the config
  and the candidate pool (no RNG, no clock, no I/O), so the same inputs yield
  identical definitions; `dynamic` waves are a pure function of (curve,
  candidate pool, seed), so they differ between runs but reproduce for a given
  seed. `PlayScene` derives one run seed from the scene RNG (`setRunSeed()` is
  the test seam) and threads it into the builder.
- **Fallback:** per level — a level with an empty/malformed curve (or a throw
  from the sequencer) keeps its static `LEVELS` definition when one exists and
  is skipped when it has no static counterpart (a configured level numbered
  beyond `LEVEL_COUNT`). A `fixed` wave with no static counterpart (a level
  beyond `LEVEL_COUNT`, or an out-of-range wave index) falls back to `curve`
  generation for that wave. The whole campaign falls back to static `LEVELS`
  only when there are no rows, the candidate pool is empty, or the merged result
  would be empty. A missing/malformed curve CSV falls back to the computed
  default curve (`defaultDifficultyCurves()`: the first four campaign waves
  `dynamic` on a curated opening, the remaining levels 1–3 waves `fixed` on the
  measured `LEVELS` calibration, levels 4–5 `curve` on hand-tuned targets with
  level 5 wave 2 `dynamic` — AH-0MUOCJM0N000RW2B / AH-0MUJSUTXI008NP8K /
  AH-0MUJSUTLA006Q8E1); and
  `PlayScene` catches any error and leaves the static campaign active. The run
  is therefore never left unplayable.

Related work: the sequencer primitive was delivered by `AH-0MUDIWETP003XC3X`;
the wiring is `AH-0MUH6LEYY0054E63`; per-level generated-vs-scripted mixing was
`AH-0MUH7Q6HN0006QPD` (generalised to per-wave modes by
`AH-0MUJSUQD8003FSUT`); player-state adaptation and runtime curve editing
(`AH-0MUGXDVPH005TIZL`) remain out of scope.

## Audio Best Practices

All enemy audio functions live in
[`src/audio/effects.ts`](../src/audio/effects.ts) — the **single source of
truth**; never inline an audio call anywhere else. Each cue is a **build-time
baked ToneForge WAV asset** (one recipe slug per cue) played by the thin
manifest-driven layer in `effects.ts`; the continuous thruster hum is the only
runtime-synthesised exception and is player-only. The authoritative
cue→recipe catalogue is the
[Audio cue-to-recipe mapping](AUDIO_TONEFORGE_CUE_MAPPING.md), and the assets
are rendered by `scripts/build-audio.sh` into `public/audio/sfx/`. The audio
event catalog and default sound characters are defined in
[GDD §7.3](Game%20Design%20Document.md); per-enemy audio characters are decided
**at implementation time** and may deviate from the catalog defaults (see §3.1
checklist item 6). Scope rules matter — base-class-owned sounds are played
**once by the base scene** and must never be re-played by entities.

### Spawn

- **Function:** `playSpawnSound()`
- **When:** during entity creation, from the base class spawn loop.
- **Scope:** the base class `GymFormationScene` owns spawn sound — the spawn
  loop calls `playSpawnSound()` once when the formation is created (see §3.1
  checklist item 5). Entity constructors must **not** call it.

### Shoot / fire (per enemy type)

| Enemy | Advance cue | Fire sound | Scope & timing |
|-------|-------------|------------|----------------|
| E1 Scout | `playScoutAdvanceCue()` — at tell start, ≥ 500 ms lead | `playScoutFireSound()` — at the shot | **entity-level** two-phase tell, per aimed shot |
| E2 Diver | `playTankAdvanceCue()` via the `minefield` weapon registry def (≥ 500 ms deployment tell; the historical `spread` weapon keeps the no-advance-cue behaviour); `playDiverDiveStartSound()` — rising whoosh/crack once at the FORMATION→DIVING transition (the dive danger cue) | `playDiverFireSound()` — short low/nasal crack via the shared weapon layer; `playDiveSound()`/`stopDiveSound()` — refcounted shared sustained dive whoosh (a ~2 s **baked loop**; stopped at the end of the dive, `destroySelf()`, and `destroy()`, so the **variable** dive duration — fixed-speed model, AH-0MW0TY1AY003TDFC — never overruns it) | **shared weapon layer** (`fireEnemyWeapon` through `fireForEnemy`), one advance/fire pair per minefield deployment; dive-start cue once per dive in `_startDive()` |
| E3 Tank | `playTankAdvanceCue()` — mechanical whine (≥ 500 ms, `TANK_ADVANCE_CUE_DURATION`) | `playTankFireSound()` — heavy cannon thump | **entity-level**, one cue+thump pair per radial burst inside `tryFireRadialBurst()` — the cue flows with **no gap** into the thump |
| E4 Phaser | `playPhaserAdvanceCue()` — rising sine 660→880 Hz at the start of the ≥ 500 ms laser charge tell (`PHASER_ADVANCE_CUE_DURATION`); runtime volume ×0.5 (`PHASER_FIRE_VOLUME_SCALE`) × enemy-weapon family ×0.6 (`ENEMY_WEAPON_FIRE_VOLUME_SCALE`) → effective 0.30 | `playPhaserFireSound()` — short sharp blip, scheduled at the cue's end (the end of the laser charge, when the beam goes live); runtime volume ×0.5 × enemy-weapon family ×0.6 → effective 0.30 | **shared weapon layer**, one advance cue + fire sound pair per laser activation (the Phaser's `tryFireLaser` is a thin delegation); no audio on the firing branch (no double-play) |
| Raider (seeker) | `playTankAdvanceCue()` via the `seeker` weapon registry def (≥ 500 ms launch tell) | `playScoutFireSound()` at launch via the shared weapon layer | **shared weapon layer**, one advance/fire pair per launched missile; only during a committed attack run |
| Diver/Tank/Phaser etc. (any weapon via `weaponId`) | The chosen weapon definition's `sfx.advance` hook | The chosen weapon definition's `sfx.fire` hook | **shared weapon layer** — one definition drives every archetype assigned that weapon |
| E5 Swarm | none (no warning cue) | `playSwarmBurstSound()` | **entity-level** volley burst, once per volley inside `tryFireBurstBullet()` |
| Boss | `playBossPhaseCue()` — per-phase telegraph tone (retained) | `playBossFireSound()` — deep resonant boom (in `src/audio/effects.ts`) | **entity-level**, once per volley in each attack method (`tryFireSpreadBullets`, `tryFireSpiralBullets`, `tryFirePulseBullets`, `tryFireDesperationBullets`) |

Orchestration rule: entity-specific fire sounds are invoked **where the shots
are produced** — the entity's own fire/tell logic (Tank's `tryFireRadialBurst`,
Swarm's `tryFireBurstBullet`, Phaser's tell, the Boss's attack methods, the
Scout's two-phase tell) — never re-added in a thin scene class.

**Runtime volume-scaling precedents.** Loudness is trimmed at playback through named constants in
`src/audio/effects.ts` where a baked asset is already correctly tiered but needs to sit lower in the
mix: `TANK_SCOUT_FIRE_VOLUME_SCALE` (0.5×) for the Tank and Scout advance+fire pairs
(AH-0MV74ROYR009X8U3), `HOLD_FULL_FIRE_VOLUME_SCALE` for the hold-to-full-fire warning, and
`PHASER_FIRE_VOLUME_SCALE` (0.5×) for the Phaser advance+fire pair (AH-0MVFHE6VP006GEX0), which
brought the previously full-volume Phaser sequence level with the Tank/Scout cues. Two **family**
scales now compose on top of those per-sequence trims (AH-0MVZVMZOQ00076QF):
`ENEMY_WEAPON_FIRE_VOLUME_SCALE` (0.6×) trims the whole enemy-weapon fire family — Tank/Scout/Phaser
advance+fire therefore land on an effective **0.30**, while the previously unscaled Diver fire, Boss
fire and Swarm burst land on **0.60** — and `EXPLOSION_VOLUME_SCALE` (0.6×) trims the explosion family
(enemy/Diver/Boss/player destruction, the victory-explosion boom, the bullet-destruction tick and its
enemy-force-field-break alias, and the Boss hit cue), composing multiplicatively with caller volumes
such as the mini-boss death sweep's per-role trims (the victory-explosion boom is retained as the
sweep's finale cue after the victory firework removal, AH-0MX5EBPGL0027CMH). Both are runtime
scales only — the baked assets and their balance guards are untouched. Prefer a runtime scale when
the asset tier is already correct and guard-pinned; prefer a recipe `mix`-bus retune when the baked
amplitude itself is off-tier (see `docs/AUDIO_ENEMY_BALANCE.md`).

**ToneForge recipes per cue:** Scout advance `aihell-scout-advance`, Scout fire
`aihell-scout-fire` (baked, seed 32181 — AC4, AH-0MVCRR2H2007VPDU; replaces the
near-clipping `weapon-laser-zap`); Diver dive-start `aihell-diver-dive-start`, dive loop
`aihell-diver-dive-loop`, fire `aihell-diver-fire`, destruction
`aihell-diver-destruction` (multi-seed 32173/32176/32197 — AC3 scale-degree variants); Tank advance
`aihell-tank-advance`, fire `aihell-tank-fire`; Phaser advance
`aihell-phaser-advance`, fire `aihell-phaser-fire`; Swarm burst
`aihell-swarm-burst`; Boss phase cue `aihell-boss-phase-cue` (per-phase seeds
32242/32227/32207/32204 — AC3 scale-degree variants), Boss fire `aihell-boss-fire`; spawn `aihell-enemy-spawn`;
destruction `aihell-enemy-destruction` (multi-seed 32113/32128/32144 — AC3 scale-degree variants). Full catalogue:
[Audio cue-to-recipe mapping](AUDIO_TONEFORGE_CUE_MAPPING.md).

### Projectile identity & per-shot feel (per-enemy visuals epic)

Each AC-listed enemy attack gets its own in-flight projectile identity
(shape/colour/feel through the shared bullet-shape seam) plus fire/impact
VFX + SFX, gated by its existing fire behaviour (AH-0MV2K5SR0005RTTE —
visuals/feel only: firing logic, speeds, intervals and patterns are
unchanged). The shared seams the children consume: `bulletUtils.createBullet`
(the shared enemy-bullet spawn path), `resolveEnemyBulletVisual`
(`src/utils/bulletVisuals.ts`, the identity registry the roster guard pins),
`src/vfx/enemyMuzzleFlash.ts` (the enemy fire-time launch pop) and the shared
impact passes in `src/scenes/core/CombatScene.ts` (coloured interception
flash + per-identity hit pop through `playBulletDestructionSound`, the reused
per-enemy impact cue).

### Projectile identity roster (AH-0MV2K5SR0005RTTE)

The consolidated per-attack identity — shape primitive, fire-time VFX (launch
pop at the emitter) and impact feel — for every AC-listed enemy attack. All
shapes are code-drawn `src/utils/bulletVisuals.ts` primitives rendered
through the shared seam, so the game and every gym draw them identically
(gym↔game parity by construction; the docs-guard test pins this table).

| Identity | Family/pattern | Shape primitive | Fire VFX (launch pop) | Impact feel |
|---|---|---|---|---|
| Alien pellet | Scout / Space-Invaders March | `pellet` (pulsing rim) | green pop at scout | green flash + shared destruction cue |
| Sharp shard | Diver spread burst | `shard` (two-pass spine + sweeping glint) | one pale-yellow pop per burst | pale-yellow flash + shared destruction cue |
| Heavy shell | Tank radial | `heavy-shell` (breathing glow) | one amber pop per burst | amber flash + shared destruction cue |
| Crisp phaser bolt | Phaser radial | `phaser-bolt` (core streak) | one magenta pop per volley | red flash + shared destruction cue |
| Cometary fleck | Swarm burst | `fleck` (comet tear) | cyan pop per member shot | cyan flash + shared destruction cue |
| Slim dart | Defender raider | `dart` (spearhead) | pale-amber pop per shot | pale-amber flash + shared destruction cue |
| Seeking missile | Seeker weapon (shipped on the Raider, AH-0MXCCKIO3004O9HA) | `missile` (finned body) | orange pop per launch | orange flash + shared destruction cue |
| Laser emitter + beam | Laser weapon (shipped on the Phaser, AH-0MXCCKJD8007AVNT) | `spark` emitter + non-wrapping violet `line` beam (`vfx/enemyLaserBeam`) | violet pop per activation | violet-tinted shared hit path (damage once per activation) |
| Dense boss pellet | Boss spread | `boss-pellet` (ring accent) | one blood-red pop per volley | white flash + shared destruction cue |
| Phase pellet | Boss spiral | `spiral-pellet` (phase core) | one phase-tinted pop per volley | white flash + shared destruction cue |
| Pulse ring | Boss pulse aimed shots | `pulse-ring` (wide wave echo) | one pale pop per volley | white flash + shared destruction cue |
| Tracer | Boss desperation | `tracer` (white-hot streak) | one hot-gold pop per volley | hot-gold flash + shared destruction cue |
| Tractor beam | Galaga capturer | beam field (tapering funnel) | beam-start field shimmer | capture lure + shared destruction cue |
| Falling warhead | Missile-Command orbital-strike | `warhead` (fiery tail) | amber pop at spawn | red detonation flash + shared explosion cue |

**Aliasing note:** the Space-Invaders March (`march`) shares the Scout
identity (same entity class, one roster family); the Boss's four patterns
are separate identities (one child per pattern). The Capturer and
OrbitalStrike never fire a bullet — their identities are the beam field and
the falling warhead respectively.

**E1 Scout / Space-Invaders March (scout-invader family,
AH-0MV822CQL005R4MM):** the aimed shot renders as a **small alien pellet** —
scalloped pod body, a bright **enemy-tinted (green) core** and a **faint
pulsing rim** (time-driven, redrawn each frame through the shared bullet
lifecycle) plus a short fading trail — with a green launch pop at the scout's
body when the shot leaves and a green-tinted impact flash when the shot
connects or is intercepted. The March block shares the identity (same
entity class, same family per the roster guard).

**E3 Tank (tank family, AH-0MV822DF60001EPA):** each radial shell renders as
a **heavy shell** — a visibly larger two-tone amber body with a **white-hot
core** and a **slow breathing glow** ring (a dedicated `heavy-shell` seam
primitive; the glow swells at ~1.8 rad/s with the shell's age and is redrawn
each frame through the shared bullet lifecycle — the lazy ember read of slow
artillery, deliberately the opposite of the Scout's fast-pulsing pellet)
plus a short ember trail. The volley spawns **one amber launch pop** at the
tank's body per burst (the burst is one fire event, matching its single
cue+thump pair — not ten stacked pops), and each shell carries its amber
colour so the shared impact pass tints the flash when a shell connects or is
intercepted. Visuals/feel only: firing logic, speed, interval, burst count
and the direction-agnostic radial pattern are unchanged.

**E2 Diver (diver family, AH-0MV822D2U000LRFV; strengthened for every
consumer in AH-0MVV0WOKU001W2TU):** each spread-burst shot renders as a
**sharp shard/splinter** — a dedicated `shard` seam primitive (razor
arrowhead outline carrying a **two-pass spine**: a colour-tinted outer blade
under a **white-hot inner core**, a 2 px neon rim in the Diver's own body
yellow and a short fading trail) whose bright **glint** — enlarged, and never
dimmer than 0.55 alpha — sweeps up and down the spine with the shot's age
(~1.4 Hz, redrawn each frame through the shared bullet lifecycle) — the
shard echoes the Diver's dart body and dive arc, deliberately the opposite
of the Tank's fat ember shell and the Scout's pulsing pod. The strengthened
spine/rim/glint **read harder against the neon field** at base radius while
keeping the shard's pale-yellow (`DIVER_BULLET_COLOR`, rim `0xffff00`)
palette, and the restyle is **shared with the player's Shard Swarm bullets**
by design (producer decision Q1 = C): both consumers draw this one unchanged
primitive, so the primitive is strengthened once rather than copied per
scene — the roster *signature* (shape, colour, length, rim, thickness, tail)
of both is unchanged, and the Diver's firing behaviour is untouched. The
volley spawns **one pale-yellow launch pop** at the diver's body per burst
(the burst is one fire event, matching its single fire cue — not N stacked
pops), each shard flies nose-first along its own spread heading, and each
shard carries its pale-yellow colour so the shared impact pass tints the
flash when a shard connects or is intercepted. Visuals/feel only: firing
logic, speed, interval, burst count and the spread pattern are unchanged.

**E4 Phaser (phaser family, AH-0MV822DRX009RYUB):** each radial shot renders
as a **crisp-edged phaser bolt** — a dedicated `phaser-bolt` seam primitive
(a smooth hexagonal prism with pointed tips at each end of the flight axis
and parallel long edges — no zig-zag) filled with the shot's lethal red,
with a **bright white velocity-aligned core streak** running the prism's
length, a neon rim in the Phaser's own body magenta and a short fading
trail. The radial volley spawns **one magenta launch pop** at the phaser's
body per volley (the volley is one fire event, matching its single
cue+sound pair — not eight stacked pops), each bolt flies nose-first along
its own spoke, and each bolt carries its red colour so the shared impact
pass tints the flash when a bolt connects or is intercepted. The clean
straight-edged prism is deliberately the opposite of the player's jagged
`bolt` and of every other enemy identity — crisp, telegraphed energy rather
than a splinter, ember or pod. Visuals/feel only: firing logic, speed,
interval, spoke count and the radial pattern are unchanged.

**E5 Swarm (swarm family, AH-0MV822E4T006F37Y):** each coordinated-burst
shot renders as a **tiny fast cometary fleck** — a dedicated `fleck` seam
primitive (a small elongated tear with a **white-hot leading glint**, a
pointed tail, a cyan neon rim and a short fading trail) that reads as one
of a massed fast-moving volley — deliberately the smallest, simplest
silhouette in the roster, so the Swarm's massed fire stays cheap at high
bullet counts while still being visibly distinct from the Scout's pulsing
pod and the Raider's wide diamond. Each member's shot spawns **one cyan
launch pop** at the member's body (each member is its own emitter, so each
fleck gets its own tiny pop), each fleck flies nose-first along its spread
heading, and each fleck carries its cyan colour so the shared impact pass
tints the flash when a fleck connects or is intercepted. Visuals/feel only:
firing logic, speed, interval and spread are unchanged.

**Defender raider (raider family, AH-0MV822EH800780GI):** during a committed
attack run the raider's aimed shot renders as a **slim sharp-nosed dart** —
a dedicated `dart` seam primitive (a long spearhead body with a **white-hot
nose tip**, a hot-pink neon rim and a short fading trail) — a needle-like
fast-attacker read, deliberately distinct from the Scout pellet whose shared
`tryFireAimedBullet` path the raider reuses. The raider resolves its own
identity through the overridable `bulletVisualArchetype` seam on the shared
Scout fire path (the one place the shared aimed-shot code names its
projectile identity), so the game and every gym draw the same dart with no
per-scene copy. Each shot spawns **one pale-amber launch pop** at the
raider's body and each dart carries its pale-amber colour so the shared
impact pass tints the flash when a dart connects or is intercepted.
Visuals/feel only: the patrol/attack state machine, fire gate, speed,
interval and advance-cue tell are unchanged.

**Boss spread (boss-spread pattern, AH-0MV822ETD008LLZX):** the Scan
(Phase 1) spread volley's shots render as **dense boss pellets** — a
dedicated `boss-pellet` seam primitive (a heavy hexagonal body with a
white-hot core and a **menacing concentric ring accent** — a blood-red
targeting halo — plus a short fading trail). The volley spawns **one
blood-red launch pop** at the boss's body (the volley is one fire event
that already plays one Boss fire cue — not 7–9 stacked pops), each pellet
flies nose-first along its spread direction, and each pellet carries its
white colour so the shared impact pass tints the flash when a pellet
connects or is intercepted. The remaining boss patterns (spiral, pulse,
desperation) get their own identities under their own child items.
Visuals/feel only: firing logic, counts, spread angle, speeds and the
telegraph cadence are unchanged.

**Boss spiral (boss-spiral pattern, AH-0MV822F5J006WFR0):** the Firestorm
(Phase 2) spiral volley's shots render as **phase-coloured spiral pellets**
— a dedicated `spiral-pellet` seam primitive (a compact white pellet with a
bright **phase-coloured core** — the Boss's current health-phase colour,
green → yellow → orange → red, resolved live at fire time through the same
mapping the health bar uses — and a **spiral-wake arc** trailing behind, plus
a short fading trail). The volley spawns **one phase-tinted launch pop** at
the boss's body (one pop per volley — the volley is one fire event that
already plays one Boss fire cue), each pellet flies nose-first along its
rotating spiral spoke, and each pellet carries its white colour so the
shared impact pass tints the flash when a pellet connects or is
intercepted. The remaining boss patterns (pulse, desperation) get their own
identities under their own child items. Visuals/feel only: firing logic,
counts, rotation step, speeds and the telegraph cadence are unchanged.

**Boss pulse (boss-pulse pattern, AH-0MV822FHN005PK37):** the Pulse pattern's
aimed shots render as **slow wide pulse rings** — a dedicated `pulse-ring`
seam primitive (a pale ring with a faint filling, a bright outer edge and a
dim inner halo — the compact echo of the screen-wide wave that the pattern
also spawns, which keeps its own dedicated expanding-ring pulse-wave
rendering) plus a short fading trail. The pattern plays **one pale launch
pop** at the boss's body alongside the wave spawn (one pop per volley — the
pattern is one fire event that already plays one Boss fire cue), each aimed
shot flies nose-first along its fan direction, and each carries its white
colour so the shared impact pass tints the flash when a shot connects or is
intercepted. The remaining boss pattern (desperation) gets its own identity
under its own child item. Visuals/feel only: firing logic, wave speed, aim
count, fan spread and the telegraph cadence are unchanged.

**Pulse wave lifecycle and crisp ring (AH-0MW80W5ER005E884):** the screen-wide
expanding wave is drawn by the shared `Boss` entity as a single
native-resolution `Graphics` stroked circle at a **constant 3 px line width**,
redrawn each frame at the current radius and **never scaled** — so it stays
thin and crisp from the core to off-screen instead of magnifying a small baked
ring into a blurry, stair-stepped band. It fades smoothly to zero at its range
limit. Exactly **one live wave exists per boss**: a new volley destroys any
wave still in flight, the wave is destroyed the instant it passes its range
limit, and `Boss.destroy()` removes a live wave — so no orphaned ring is ever
left frozen on the display list. The render path is shared by the game
(`PlayScene`) and every gym that runs the shared boss tick, so parity holds by
construction. Wave speed, fire cadence and the aimed shots are unchanged.

**Opt-in lethal pulse wave (AH-0MX35D7AI006ZMUA).** The expanding ring's
collision is an **opt-in, default-off** capability. `BossConfig.pulseWave:
{ spawn?: boolean; harmful?: boolean }` defaults to `{ spawn: true, harmful:
false }`, so an unconfigured boss (every current mini-boss `pulse` phase and
`GymBoss`) keeps the harmless ring and takes no collision damage. When a
future design sets `pulseWave.harmful: true`, the shared `Boss` computes the
ring-front crossing (`Boss.shouldPulseWaveHitPlayer`) and the shared
`CombatScene._advanceBoss` tick routes at most **one hit per wave** through
`_hitPlayer` (debounced per wave, gated by the invulnerability window, so
Shield / Phase Shift / invulnerability behave as for any projectile). The
collision lives once in the shared boss tick, so the game and every gym that
runs it share identical behaviour. The **current Central AI boss** suppresses
the ring entirely (`pulseWave: { spawn: false }`) because it was visual-only
and misled players; its Phase-3 aimed shots are unchanged. A future boss
enables the capability with `pulseWave: { harmful: true }` (see GDD §4.3).

**Boss desperation (boss-desperation pattern, AH-0MV822FTS00156F5):** every
bullet of the combined desperation volley (spread + spiral + aimed) renders
as a **bright velocity-aligned tracer** — a dedicated `tracer` seam primitive
(a long hot-gold streak with a **white-hot head** and a short tail flare)
plus a short fading trail — the exposed, brighter-core read of the boss's
final phase, hotter and faster-looking than every other boss identity. The
volley plays **one hot-gold launch pop** at the boss's body (one pop per
combined volley — the volley is one fire event that already plays one Boss
fire cue), each tracer flies nose-first along its layer direction, and each
carries its hot-gold colour so the shared impact pass tints the flash when a
tracer connects or is intercepted (the expanding pulse wave keeps its own
rendering). Visuals/feel only: firing logic, counts, layers, speeds and the
telegraph cadence are unchanged.

**Galaga capturer (capturer family, AH-0MV822G6F002JRRY):** the capturer
**never fires a bullet** — its threat is the tractor beam it projects, so
its projectile identity is the beam itself: a **magenta tugging
beam/field** drawn by the shared `Capturer` entity (`_drawBeam`) as a
**tapering funnel** (narrow at the capturer, flaring at the far end) with a
bright core rail, **converging side field-lines** (the "tractor" read),
**flowing energy motes** that travel down the field with the entity's local
phase (time-driven, redrawn each frame so the tug shimmers identically in
the game and every gym) and a **bright capture lure** at the beam's far end
(the hazard point). The archetype's registered visual signature records the
beam tint (`capturer` → `line`, magenta) so the roster guard stays total.
Visuals/feel only: the beam lifecycle, width, length, pull strength and
capture timing are unchanged.

**Missile Command orbital-strike (orbital-strike pattern,
AH-0MV822GIO005B685):** the falling shell renders as a **falling warhead** —
a dedicated `warhead` seam primitive (a cap-shaped shell body with a
**white-hot nose** and a **flickering fiery tail** — a time-driven flame
behind the rear — plus a short fading trail and a hot-amber neon rim). The
strike plays **one amber launch pop** where the shell enters from above (the
enemy-side fire VFX for the strike), the warhead flies nose-first straight
down the fall, and it carries its hot-red colour so the shared impact pass
tints the detonation flash at the impact point. The radial-detonation
shrapnel keeps its plain disc look (the strike's shrapnel is the burst, not
a named identity). Visuals/feel only: telegraph duration, fall speed,
impact timing and the burst pattern are unchanged.

### Explode / destruction

- **Function:** `playDestructionSound()` (shared) — or a family-specific sound
  resolved by the centralised, data-driven `src/audio/enemyDestructionAudio.ts`
  mapping through the optional `playDestructionAudio?()` seam on
  `FormationSceneEntity`. The mapping's precedence is **weapon identity wins**
  (`minefield` → `playMineDestructionSound`, `seeker` →
  `playSeekerDestructionSound`, `laser` → `playLaserDestructionSound`), then
  **archetype fallback** (`diver` → `playDiverDestructionSound`, `boss` →
  `playBossDestructionSound`), then the generic `playDestructionSound`. A
  non-lethal hit on a surviving hull plays the shared `playEnemyHitSound` cue
  from `CombatScene.resolveNonLethalEnemyHit` on both the bullet and AOE damage
  seams (force-field-absorbed hits stay silent; the Boss keeps its own
  `playBossHitSound`).
- **When:** during entity destruction; the cue still schedules on the next
  16th-note beat accent and composes the explosion-family runtime trim.
- **Ownership rule (critical):** the base class `GymFormationScene` owns the
destruction sound — `explodeRandom()` and the player-bullet collision handler
call the entity's `playDestructionAudio?.()` when present, otherwise falling
back to `playDestructionSound()`, once per destroyed enemy. Entities must
**NOT** call a destruction sound in their own `playExplosion()` — doing so
double-plays the sound (see §3.1 checklist item 7; regression-tested in
`src/entities/Scout.test.ts` and `src/scenes/gym/GymDiver.test.ts`).
