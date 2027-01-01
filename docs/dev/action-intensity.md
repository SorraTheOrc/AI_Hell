# On-screen action intensity: research and decision

> **Status: decision recorded** — work item
> *Screen action intensity tracking and analysis (AH-0MUZCSJXQ004TREN)*. This
> document is the deliverable of that research/decision item: it surveys how
> games measure action/excitement, compares six candidate approaches, selects a
> **hybrid layered metric**, and specifies the scoring model, the recorded
> artefact, and its integration with the telemetry pipeline. It makes **no
> runtime changes**; the implementation is tracked by the sibling epic
> *Implement on-screen action intensity metric (recording + video join)*
> (AH-0MUZMTTYH008KVS2)
> (see [§10](#10-follow-up-implementation-epic)).

## 1. Problem & scope

AI_Hell has no recorded measure of on-screen action. Without one:

- designers cannot see where a run is boring or unreadably crowded;
- future pacing / adaptive-difficulty systems have no signal to react to;
- the gameplay-capture pipeline cannot automatically identify exciting
  moments for highlight clips (it can only probe a *whole* clip for
  non-black pixels, colour variety and inter-frame motion — a coarse,
  video-only proxy; see [§3.5](#35-physics--rendering-proxies)).

This document answers three questions:

1. **How** — what single, cheap, deterministic measure of on-screen action
   should AI_Hell record per run?
2. **What** — what is the recorded artefact (schema, sample rate, file
   location, and how it joins to captured video)?
3. **Where** — how does it integrate with the telemetry pipeline and the
   shared gym↔game core, without adding a parallel instrumentation path?

**In scope:** research, the decision, the refined scoring model, the output
format, telemetry integration, and the creation of the implementation epic.

**Out of scope (deferred to consumers):** using the metric to drive pacing /
adaptive difficulty; ML excitement prediction; automatic highlight editing.
These are separate work items that *consume* the recorded series.

## 2. What "action intensity" means

We want a scalar we can plot against time for a run, where "more is
happening on screen". Two properties distinguish a useful measure from a
naive object counter:

- **Presence** — how crowded the screen is right now (steady-state pressure).
- **Burstiness** — how spiky the change is (explosions, boss phases, deaths).

A raw "objects on screen" count captures presence but is insensitive to
moments; a pure event count captures bursts but ignores sustained crowding.
The decision below combines both.

We use **action intensity** as a deliberately neutral, game-logic term — it
is **not claimed to equal player excitement**. Player excitement is
affective and better ground-truthed with physiological signals
([§3.2](#32-player-experience--affective-modelling)); the metric is at best a
*proxy* that must be calibrated before it drives difficulty ([§9](#9-risks-limitations--calibration)).

## 3. Prior art

### 3.1 Pacing / director systems

- **Left 4 Dead AI Director (Valve, 2008)** is the canonical example. It
  computes a smoothed per-player *stress* / *intensity* from health, recent
  damage taken, whether the player is being attacked, and proximity/situational
  factors, then drives horde spawns, item placement and adaptive music with a
  **build-up / release** curve (Booth, *The AI Systems of Left 4 Dead*, GDC
  2009). The key ideas we borrow: a **scalar intensity**, an **exponential
  smoothing** over raw signals, and a separate **build-up/release** envelope.
- **Alien: Isolation (2014)** adapts the Alien's behaviour to player state
  rather than a fixed script; **Back 4 Blood** (a spiritual Left 4 Dead
  successor) and **Deep Rock Galactic** (a "director"-like wave director)
  are descendants of the same pattern.
- **Dynamic Difficulty Adjustment (DDA)** — Resident Evil 4, God Hand, the
  Mario Kart rubber-band AI — adapts challenge from performance metrics. DDA
  is the closest shipped precedent for *reacting* to intensity, and the reason
  a pacing consumer needs a stable, smoothed signal rather than per-frame
  noise.

### 3.2 Player-experience / affective modelling

- **Player Experience Modelling (PEM)** — Yannakakis & Hallam (2007; 2009)
  model satisfaction/arousal/frustration from gameplay metrics and
  physiological signals. Accurate but data-hungry and model-specific.
- **Psychophysiology of games** — Ravaja et al. (2006), Mandryk et al. (2006):
  event-locked electrodermal activity (EDA), heart rate (ECG) and muscle
  activity (EMG) as ground truth for "excitement". Excellent as *calibration*
  data, invasive at runtime — not a shipping signal.

### 3.3 Domain-specific density metrics

- **Bullet-hell / shmup design** — bullet density (bullets on screen, or
  bullets/second) is a standard quantitative difficulty axis (e.g. Touhou
  tooling). Directly analogous to the weighted object count.
- **Rhythm games** — note density (notes/second) drives the star-rating
  difficulty model in osu! and StepMania.
- **RTS / esports** — Actions Per Minute (APM), supply/unit counts as
  engagement proxies.
- **Adaptive / interactive music** — Wwise and FMOD expose an **Intensity**
  parameter that scales layered music from game state. A mature, shipped
  precedent for a single scalar "action" value driving output.

### 3.4 Video / highlight detection

- **NVIDIA ShadowPlay Highlights, Medal, Twitch Clips** — mostly use
  game-specific event hooks (kills, objectives) and/or audio-loudness and
  motion spikes. They are event/AV-driven rather than a game-logic metric.
- **Film / edit research** — action and edit intensity from shot length,
  motion vectors and audio RMS. The capture pipeline's existing probe is a
  crude cousin of this.

### 3.5 Physics / rendering proxies

- **Kinetic-energy metrics** — sum of `speed²·mass` over entities as a motion
  proxy.
- **Screen entropy / edge density** — renderer-side pixel statistics; cheap
  *from a recording*, unavailable to in-game logic. Audio loudness is the
  same story.

## 4. Alternative approaches compared

| # | Approach | What it measures | Deterministic | In-game available | Cost | Weakness |
|---|---|---|---|---|---|---|
| A | **Weighted on-screen object count** (seed proposal) | Steady crowding | Yes | Yes | O(entities) | Blind to bursts; no threat awareness |
| B | **Event-window intensity** | Discrete events in a sliding window (shots, hits, kills, explosions, pickups) | Yes | Yes | O(1) per event | Ignores steady crowding; sparse in quiet waves |
| C | **Player-stress model (AI-Director style)** | Player health, recent damage, incoming-bullet proximity, nearest-enemy distance | Yes | Yes | O(entities) | Measures *perceived pressure*, not population; tanking mutes it |
| D | **Physics / motion proxy** | Sum of entity speeds or kinetic energy + projectile count | Yes | Yes | O(entities) | Treats harmless drift and threatening movement alike |
| E | **Rendering / AV proxy** | Pixel entropy / edge density + audio loudness | No (encode-dependent) | **No** | High (render/encode) | Unavailable to in-game pacing; only usable post-hoc |
| F | **Hybrid layered metric** | Weighted count **+** event window, normalised, smoothed, with a burstiness derivative | Yes | Yes | O(entities) + O(1)/event | More to specify/tune than A — mitigated below |

All of A–D are deterministic and available to in-game logic. E is the only
one that is *not* available live, but it is the only one that is inherently
tied to what the player actually sees and hears — which is why the existing
capture pipeline uses a scaled-down version of it.

**Comparison verdict.**

- A alone is cheap and deterministic but flat: it cannot distinguish a
  steady-ish wave from a burst, and it counts a harmless drifting asteroid
  as equal to a dive-bomb.
- B alone captures the moments a highlight reel cares about but collapses
  between events (a long dense wave with few kills can read as "quiet").
- C is the best *perceived-pressure* signal but is player-relative and
  volatile; it is a strong candidate for a **second, later** signal (pacing),
  not for the canonical recording.
- D is dominated by A: motion without threat is not action.
- E is complementary (a post-hoc validation layer), not a substitute.

## 5. Decision

**Adopt approach F — a hybrid layered metric — as `actionIntensity`.**

Specifically:

1. **Layer 1 — weighted on-screen presence** (deterministic, per tick, from
   the shared core registries). This is the seed proposal, refined in
   [§6](#6-scoring-model).
2. **Layer 2 — event-window burst** over the discrete events the telemetry
   instrumentation child already records ([§3.3](#33-domain-specific-density-metrics)
   density reasoning; [§8](#8-telemetry-integration--gymgame-parity)).
3. **Aggregate** into a raw score and a normalised `intensity` in `[0, 1)`.
4. **Smooth** with an exponential moving average (EMA) to expose the
   Left-4-Dead-style trend, and expose a **`burstiness`** derivative for
   moment detection.
5. **Record** the series through the telemetry pipeline — no parallel path.

**Why not the simpler seed (A)?** Because the two headline consumers need
different things: a pacing system wants a *stable, smoothed* signal (EMA of
presence), while a highlight picker wants *peaks* (high `burstiness` /
`intensity`). F serves both from one recorded series at negligible extra
cost (O(entities) + O(1)/event).

**Why not C as the canonical metric?** The decision is that C is valuable but
belongs to a **later pacing** work item, layered *on top of* the recorded
presence+burst series. The recording should be as objective and
reproducible as possible; a player-stress scalar is better derived than
recorded as the primary artefact.

**Why not E?** It cannot drive in-game pacing and would re-introduce a
second, encode-dependent pipeline. E remains a **post-hoc calibration
check** ([§7.5](#75-joining-to-captured-video-join-anchor), [§9](#9-risks-limitations--calibration)).

## 6. Scoring model

### 6.1 Object categories and weights

Weights are **dimensionless relative units**; only their ratio matters. The
seed weights are refined below. `n_c(t)` is the count of live objects in
category `c` at tick `t`.

| Category | Source registry (shared core / snapshot) | Seed | **Refined** | Rationale for the refined weight |
|---|---|---|---|---|
| Player bullets | `getPlayerBullets()` (`PlayerBullet`) | 1 | **0.5** | The ship auto-fires, so this is a near-constant baseline present in almost every sample. It carries little *marginal* information and would otherwise inflate every quiet frame; halving keeps it a mild contributor. |
| Enemy bullets | `getEnemyBullets()` (`CombatEnemyBullet`) | 1 | **1.0** | The primary readability / threat signal. Density scales with difficulty and is the shmup-analogue of bullet density ([§3.3](#33-domain-specific-density-metrics)); kept at seed weight as the reference unit. |
| Enemies | `getEnemies()` / `getAliveCount()` (`CombatEnemyEntity`) | 2 | **2.0** | Each enemy is a *persistent* threat **and** a fire source, so it is worth more than a single projectile. |
| Asteroids | enemies with archetype `asteroid` | 1 | **1.0** | Split out from "enemies" so an asteroid is not double-counted at weight 2. Mostly passive screen clutter; kept weight 1. |
| Upgrades / drops | `getDrops()` (`CombatDrop`) | 1 | **1.0** | Positive engagement moments (pickups) that are sparse and meaningful. |
| Enemy explosions | enemy destruction VFX | 2 | **2.0** | A burst of visual activity plus a reward cue. |
| Boss explosions | boss destruction / phase VFX | 5 | **5.0** | Larger, multi-frame, screen-dominating VFX. |
| Player explosions | `playerExplosions` + death juice | 20 | **20.0** | Rare and run-defining: camera shake, flash, debris and a shockwave (`PLAYER_DEATH_SEVERITY_*`). Deliberately dominant — losing a life should spike the metric. |
| Bosses | `getBoss()` (`Boss`) | 5 | **5.0** | A persistent, large presence with its own attack cadence. |

**Refinements vs. the seed:**

1. **Split bullets and asteroids out of grouped categories** (seed grouped
   "player/enemy bullets" and folded asteroids into generic objects) so each
   category has one unambiguous source and no double counting.
2. **Player bullets halved to 0.5** for the auto-fire baseline reason above.
3. **Weights become config/tunable** (defaults above) rather than hard-coded
   constants — the seed's subjective-weight risk is mitigated here.

Weights remain **subjective defaults**, chosen for ordering (impact ≫
presence) rather than calibrated precision; [§9](#9-risks-limitations--calibration)
requires calibration before the value drives difficulty. New content (mines,
new enemy types) adds a row/config entry, never a new code path.

### 6.2 Aggregation formula

Let `w_c` and `n_c(t)` be as above, and `cap_c` an optional generous
per-category cap (default `Infinity`, used to stop a pathological swarm from
drowning every other signal).

**Presence layer:**

```
P(t) = Σ_c  w_c · min( n_c(t), cap_c )
```

**Event-window layer.** Over a sliding window of width `W` (default **2.0 s**),
sum the discrete events the instrumentation child already emits, each with a
value `v_e`:

```
E(t) = Σ_{ e : t−W < t_e ≤ t }  v_e
```

Default event values (same units as the weights, tunable):

| Event | `v_e` | Rationale |
|---|---|---|
| `enemy_killed` | 2 | Matches the enemy presence weight it removes. |
| `player_hit` / `life_lost` | 20 | A life loss is the run-defining event (split for respawn vs fatal). |
| `boss_phase` | 5 | A phase transition is a scripted spike. |
| `powerup_collected` | 1 | Matches the drop presence weight it removes. |
| `wave_clear` / `level_clear` | 3 | A pacing beat (build-up → release). |
| `run_started` / `run_ended` | 0 | Bounds only, not action. |

**Combined raw score:**

```
R(t) = P(t) + k_E · E(t)
```

with `k_E` (default **1.0**) a tunable blend weight between presence and
burst.

### 6.3 Normalisation

Normalise with a **saturating hyperbola** rather than a hard clamp, so the
value is smooth, monotonic and bounded in `[0, 1)`:

```
intensity(t) = R(t) / ( R(t) + B )
```

where `B` is the **reference budget** (default **30**) — roughly the raw
score of a "busy but readable" screen. `B` is chosen so an average wave maps
to a middling intensity and only genuinely crowded/impactful moments approach
1.0.

Both the unbounded `rawScore = R(t)` and the bounded `intensity` are recorded
([§7](#7-recorded-artefact--schema)) so a consumer can choose. A consumer
that prefers a linear scale can recover `R = B·intensity/(1−intensity)`.

### 6.4 Smoothing and burstiness

The stable signal a pacing system wants is an exponential moving average; the
derivative is what a highlight picker wants.

```
S(t) = α · intensity(t) + (1 − α) · S(t−1)
α    = 1 − 2^(−Δt / h)                (Δt = 1 / sampleRateHz)
burstiness(t) = intensity(t) − S(t)   (positive ⇒ a spike above trend)
```

Default half-life `h = 0.5 s`. `S` is the "how hot is it overall" signal;
`burstiness` is the "something just happened" signal. `S(0) = intensity(0)`.

### 6.5 Sampling

- The metric is **computed every simulation tick** (O(entities) + O(1) per
  event) but **recorded at a bounded sample rate**, default **10 Hz**,
  independent of frame rate. This decouples the series size from render
  performance and matches the telemetry sampling model
  (`VITE_TELEMETRY_SAMPLE_RATE`).
- The telemetry `run_header` still carries the **run seed**, so any recorded
  sample is reproducible from the seeded run (given deterministic RNG — see
  the determinism gap in [§8.3](#83-determinism)).
- When telemetry is disabled the metric is a **strict no-op** (no allocation,
  no records) — it is computed only when a recorder is active.

### 6.6 Tuning

All knobs — weights, caps, `W`, `B`, `k_E`, `h`, sample rate — live in one
config object with the defaults above, documented at the definition site.
The values are **not** expected to be final; they are the starting point for
the calibration work in [§9](#9-risks-limitations--calibration).

## 7. Recorded artefact & schema

### 7.1 Primary record — rides the telemetry tick

The canonical recording reuses the telemetry pipeline: each sampled `tick`
record's opaque `state` object gains one field, `actionIntensity`, whose
shape is:

```jsonc
{
  "rawScore": 41.5,        // unbounded R(t)
  "intensity": 0.58,       // normalised [0,1)
  "smoothed": 0.49,        // EMA S(t)
  "burstiness": 0.09,      // intensity(t) − S(t)
  "breakdown": {           // per-category live counts n_c(t)
    "playerBullets": 4,
    "enemyBullets": 11,
    "enemies": 6,
    "asteroids": 0,
    "drops": 1,
    "enemyExplosions": 0,
    "bossExplosions": 0,
    "playerExplosions": 0,
    "bosses": 0
  },
  "nearMisses": 3          // ADDITIVE OPTIONAL: near misses since the previous sample
}
```

**Near-miss measure (AH-0MX5BJWVE008B7W1).** The retired danger/graze
multiplier's near-miss rule survives only as a **promo-recording signal**. Each
sample may carry `nearMisses`, the number of near misses credited since the
previous recorded sample. It is **additive and optional**: it is *not* one of
the nine weighted categories, so it never changes `rawScore`, `intensity`, the
`breakdown` shape or the header `categories` list. A series recorded before the
field existed has no `nearMisses` key at all — a consumer must treat that as
*absent data*, never as zero. The promo planner warns and skips a capture whose
series has no near-miss samples rather than failing the whole arc.

Because this lives inside the versioned telemetry envelope, the **schema
version is already carried** by every record (`schemaVersion`, currently 1):
adding a field to `state` is a backwards-compatible payload change owned by
the instrumentation layer, not a framework schema bump. The concrete shape
above is owned by the instrumentation child
([§8](#8-telemetry-integration--gymgame-parity)).

**Per-tick wall clock.** Outside the opaque `state`, every `tick` record also
carries `recordedAt` (epoch ms) — the tick's own timestamp, stamped by the
recorder (AH-0MVFI5OQN008XGBV). The tick **counter** cannot date a sample: it
advances once per game-loop iteration, whose real cadence depends on the host
(a headless capture can step ~4–7 times per second, a desktop run ~60 Hz).
`recordedAt` is what the derived series' `t` axis is built from
([§7.2](#72-derived-time-series-artefact)).

```jsonc
{"schemaVersion":1,"kind":"tick","tick":22,"recordedAt":1792428675300,"state":{...},"input":{...}}
```

### 7.2 Derived time-series artefact

For consumers that want the series alone (video editing, analysis), the run's
samples are serialised to a standalone **JSONL** file — one sample per line,
tolerant of partial runs and append-friendly:

```jsonc
{"schemaVersion":1,"runSeed":123456789,"sampleRateHz":10,"categories":["playerBullets","enemyBullets","enemies","asteroids","drops","enemyExplosions","bossExplosions","playerExplosions","bosses"]}
{"t":20,"tick":0,"rawScore":8.0,"intensity":0.21,"smoothed":0.21,"burstiness":0.0,"breakdown":{"playerBullets":3,"enemyBullets":0,"enemies":1,"asteroids":0,"drops":0,"enemyExplosions":0,"bossExplosions":0,"playerExplosions":0,"bosses":0},"nearMisses":0}
{"t":1145,"tick":22,"rawScore":0.0,"intensity":0.31,"smoothed":0.24,"burstiness":0.07,"breakdown":{...},"nearMisses":2}
```

- **First line** is a self-describing header: `schemaVersion`, `runSeed`,
  `sampleRateHz`, and the ordered `categories` list (so a consumer can map
  the breakdown without hard-coding it). The header is unchanged by the
  near-miss field — the nine `categories` stay exactly as they were.
- **Subsequent lines** are samples: `t` (ms since run start), `tick`
  (zero-based simulation tick), the four scores, the `breakdown`, and — when
  present — the additive optional `nearMisses` count (since the previous
  sample).
- **Schema version** is on the header **and** on every sample line, so a
  truncated file is still self-identifying.

**`t` is real time, derived from the tick's own wall clock.** Since
AH-0MVFI5OQN008XGBV every telemetry `tick` record carries `recordedAt`
(epoch ms, stamped by the recorder), and the exporter sets
`t = recordedAt − run_header.startedAt`. The `tick` counter alone cannot date
a sample: it advances once per game-loop iteration, whose real cadence
depends on the host (a headless capture can step ~4–7 times per second while
a desktop run steps at ~60 Hz). Identical consecutive samples are still
**collapsed** (the metric is computed on its own 10 Hz sampler and reused
between its ticks), so the series has one line per *recorded* sample — and
collapsing duplicates never compresses the timeline: a run whose values
repeat for many ticks still reports its true duration on the `t` axis.

Edge cases: when the run header has no `startedAt`, the first sample's
`recordedAt` is the origin (`t = 0`); a clock that predates the origin is
clamped to 0; a clock that steps backwards never rewinds the series
(monotonic). A **legacy capture** whose ticks predate the clock has no
`recordedAt`, so the exporter falls back to the documented sample grid
(`t = i * 1000 / sampleRateHz`), which is only as accurate as that grid —
re-capture if the timeline matters.

### 7.3 Location, format and naming

- **Format:** JSONL (primary, streaming) — optional gzip for size. A tiny
  aggregation step may also emit a JSON summary (min/max/mean, peak times)
  for quick inspection.
- **Location:** git-ignored output directory, alongside the capture output,
  e.g. `capture-output/<run-id>.action.jsonl`, where `<run-id>` matches the
  WebM basename (`capture-output/gameplay-<timestamp>.webm` →
  `gameplay-<timestamp>.action.jsonl`). Dev runs may alternatively read the
  run from the page's in-memory telemetry buffer and export on demand.
- **Capture wiring (AH-0MVDV4DMY001Z7CU):** `npm run capture` now performs
  that export automatically — it opts the page into telemetry
  (`VITE_TELEMETRY_ENABLED=true`/`VITE_TELEMETRY_SINK=jsonl`), reads the
  recorded run back from the page's in-memory buffer (dev-gated
  `window.__aiHellTelemetry`) at run end, and writes
  `<run-id>.action.jsonl` next to each WebM using the canonical serialiser
  format (ported byte-for-byte into `scripts/capture-series.mjs`; parity
  asserted by `scripts/capture-gameplay.test.ts`). It also writes the §7.5
  join anchor as `<run-id>.capture.json` (chosen over extending the versioned
  series header, so the series format stays the documented one). See
  [docs/dev/gameplay-capture.md](./gameplay-capture.md) →
  [Action-intensity export](./gameplay-capture.md#action-intensity-export).
- **Size bound:** at 10 Hz and ~120 B/sample, a 30-minute run is ≈ 18000
  samples ≈ 2.2 MB raw — negligible next to the WebM. (The telemetry sink
  that feeds the export records the full per-tick state in memory and is
  reset at the start of each run, so there is no storage-quota bound on how
  much of a very long run the export can cover.)

### 7.4 Run identity and clock anchor

Every artefact carries:

- `runSeed` — the per-run RNG seed, already in the telemetry run header
  (AH-0MUY08V6W001SJJN); it makes the series reproducible.
- `schemaVersion` — from the telemetry envelope.
- a run-start epoch timestamp — from the telemetry run header's
  `startedAt` (epoch ms), giving a common wall-clock anchor.
- `t` is **ms since run start** (real time, from the per-tick `recordedAt`
  clock — see [§7.2](#72-derived-time-series-artefact)), so the series is
  independent of wall-clock drift and directly comparable across runs.

### 7.5 Joining to captured video (join anchor)

The capture pipeline (`scripts/capture-gameplay.mjs`,
[docs/dev/gameplay-capture.md](./gameplay-capture.md)) records from the
in-game demo and detects the end via the dev-gated `aihell:run-ended` signal.
The join needs a single shared clock anchor between the `t`-series and the
WebM playback timeline.

**Anchor:** record a dev-gated **`capture_started`** marker (epoch ms) at the
moment `MediaRecorder` starts — the same injection point that already hosts
the run-end listener. `npm run capture` now **persists the anchor**: after
each run it writes `<run-id>.capture.json` (sidecar, §7.3) containing the
`capture_started` marker, the telemetry run-header `startedAt` (epoch ms),
and the precomputed `offsetMs = capture_started − run_startedAt`
(`kind: 'capture-join-anchor'`, `schemaVersion: 1`), so a consumer can map
series time to video time **offline and deterministically** without
re-running the game (AH-0MVDV4DMY001Z7CU, AC2). Then, for a WebM whose first
frame is `capture_started`:

```
videoTimeMs(t)  ≈  t − offsetMs          (offsetMs = capture_started − run_startedAt)
```

Because the first recorded sample may predate `capture_started` (warm-up), a
consumer clamps at 0. If the marker is absent (e.g. an older capture, or the
anchor flags itself `approximate`), fall back to the telemetry `startedAt`
plus the known `--warmup` value, and flag the join as approximate.

### 7.5.1 The promo edit consumes the series (current consumer)

**`npm run capture:promo` plans a promo edit from the series and the anchor.**
The tooling lives in this repository (`scripts/render-promo.mjs` →
`scripts/intensity-arc.mjs` → `scripts/otio-write.mjs`); **rendering** is
delegated to the `vidc` CLI in the sibling `video_compiler` project
(AH-0MWOUY9IK004QWCU, AH-0MWPCLYYG007NUJY).

The planner:

1. reads `<stem>.action.jsonl` + `<stem>.capture.json` for every candidate
   capture in `--dir` and joins series time to video time with the anchor
   above (`videoTimeMs(t) = t − offsetMs`; samples recorded **before**
   `capture_started` have no footage and are excluded, not clamped);

   Recorded series do **not** sample at a perfect 10 Hz: measured runs carry a
   ~100–305 ms per-series median inter-sample delta against the declared
   `sampleRateHz`. The ingest therefore **resamples each series onto the
   declared grid** (linear interpolation; a gap wider than one dropped sample at
   the series' own cadence is treated as missing footage and breaks a run), so
   the planner's sample-index arithmetic and the fade quantisation below stay in
   real seconds (AH-0MX0Q680V00951NR);
2. selects the **intensity arc** the promo is cut to — 8.4 s high → 8 s medium
   → 8 s medium+ → 10 s very high — as the fewest non-overlapping windows that
   reach each band's target, with every edge nudged (≤ 0.25 s) onto a local
   `smoothed` minimum so a cut never lands mid-spike. **Near misses drive the
   choice** (AH-0MX5BJWVE008B7W1): a capture whose series has no near-miss
   samples is warned about and skipped rather than failing the arc, and at
   **each** window-selection opportunity a deterministic seeded bit picks one
   of two strategies — **A** (the intensity band is authoritative and the
   longest free run is taken; near-miss density only biases/tie-breaks) or
   **C** (near-miss density decides inside the band, cutting the densest
   slice). The seed is a fixed default (`DEFAULT_INTENSITY_ARC_CONFIG.seed`),
   overridable with `--seed`, and recorded in the `.otio` metadata. The same
   seed reproduces a byte-identical `.otio`; a different seed changes which
   clips use A vs C. Each planned window records the strategy and its near-miss
   density;
3. joins consecutive cuts with a **dip-to-black** — 333 ms fade out, 250 ms
   hold on pure black, 333 ms fade in (AH-0MX8097QJ005LUUV). `vidc` has no
   native fade-to-black, so the document composes one from a pure-black filler
   clip cross-faded on each side; the two fades overlap the filler, so the
   junction consumes no gameplay footage (no fade compensation is applied) and
   the holds extend the rendered timeline: 34.4 s of gameplay renders as
   ≈35.15 s, within one 10 Hz sample step of the reported total; and
4. writes the edit as an OpenTimelineIO 0.16.0 document,
   `<dir>/promo.otio`, which `vidc render --timeline` compiles.

**Filling the arc from a fresh machine.** A corpus that cannot fill every band
starts a **fill loop** (`fillIntensityArc` in `scripts/render-promo.mjs`)
instead of failing outright: it records additional **crafted promo scenarios**
into `--dir` (programmatically through `scripts/capture-gameplay.mjs`'s exported
`runCapture`, never by shelling out to `npm run capture`), re-plans after each
batch of one run per missing band, and renders only once the arc is fillable.
The loop records the hand-authored **promo catalogue** (dense fleets, high-tier
tanks/phasers/raiders and spawned hordes, each flown by an aggressive curated
bot preset) rather than the plain demo: a demo run starts on the weak
early-game campaign and rarely sustains the arc's `very high` band, so the
desired intensity seldom appears (the manual audit's finding). Rotating through
the catalogue means dense scenes feed `high`/`very high` and the sparser
movement showcases feed `medium`/`medium+`, covering the whole arc.
A **missing or empty `--dir`** is treated the same way — every band short by its
full target with no footage — so running `npm run capture:promo` on a fresh
machine records instead of exiting with `Capture directory not found` or
`No usable capture remains`. The first attempt's per-band lines read
`needs 10s, longest available 0s` until footage arrives; the capture itself
creates `--dir` and writes into it.
The attempt is bounded by `--max-runs` (default 60) and `--max-wall-clock <ms>`
(default 30 minutes); the run cap sits well above a normal fill so the earlier
three-attempt exhaustion (a batch records one run per short band) cannot recur,
and the wall-clock budget is the real guard. When either is spent the planner's
own per-band `needs Xs, longest available Ys` error is printed and no render is
spawned.
Every attempt prints, per band, the required seconds, the longest available
seconds and the deficit, taken verbatim from the shortfall entries. Recording is
**additive** — each batch writes a fresh, collision-checked
`promo-fill-…` stem, so pre-existing captures are never deleted or overwritten
(and a re-run of the same timestamped stem is bumped rather than clobbered).
`--dry-run` reports the per-band deficits and how many runs the first batch
would record, then writes nothing, records nothing and spawns no `vidc` — so it
still works on a machine with no `vidc` installed.

**Fill batches snapshot before the defeat-restart dwell**
(AH-0MY7T2BC90075QP8). The demo `GameOverScene` restarts the run ≈5.0 s after
`run_end` and resets the page's in-memory telemetry buffer, so a clip captured
with the default 5 000 ms tail snapshots only **after** the restart and exports
a header-only / unusable series. Every fill batch therefore captures with
`PROMO_FILL_TAIL_MS` (`scripts/render-promo.mjs`), derived as
`DEMO_GAME_OVER_DWELL_MS − PROMO_FILL_SNAPSHOT_MARGIN_MS` (3 000 ms at the
shipped 5 000 ms dwell), so the telemetry snapshot always lands before the
restart; a regression test pins fill-tail < dwell. The dwell clamp
(`resolveDemoGameOverDwellMs`) stays clamped to the 5 000 ms
`DEMO_GAME_OVER_DWELL_MS` **constant**, never the caller's `--tail` — do not
change it to track `--tail`, as that would re-open the race for any
tail ≥ dwell.

**The fill loop observes its own captures.** A recorded run is not progress
until its footage is usable (AH-0MXQ4DSHX002RCEZ). `runCapture` returns a
per-clip record and reports a failed clip as `{ ok: false, error, partialPath,
salvageMessage }` rather than throwing, and the salvage path leaves
`<stem>.partial.webm` behind — which the default `--pattern` deliberately
excludes. So the loop classifies every batch it records:

- a **failed clip** — `ok: false`, or a clip whose `<stem>.webm` never landed
  (only `<stem>.partial.webm` exists) — is a **capture failure**: the run stops
  after that one attempt, prints the clip's own reason and its salvage path, and
  spawns no render. The message never advises retuning
  `DEFAULT_INTENSITY_ARC_CONFIG`, because the arc was never the problem;
- a batch that reported **usable** footage but left every short band's
  `longest available` unchanged is a **non-improving batch**: the stop is
  **rotation-aware** (AH-0MY8UJUFL004OCJB). One non-improving batch is one
  rotated scenario, not a verdict — the loop keeps recording while the promo
  catalogue (`PROMO_FILL_SCENARIOS`) still has scenarios untried since the last
  improving batch, advancing `scenarioOffset` each time. Once a usable,
  non-improving batch closes a **full catalogue rotation**, the loop stops with
  `PromoFillNoProgressError` (naming the bands it stopped on and how many
  catalogue scenarios were tried) instead of re-recording until `--max-runs` or
  `--max-wall-clock` is spent. A batch that improves or fills a short band
  resets the tried-scenario tracking, so the next plateau again gets a full
  rotation before the guard fires. An empty catalogue (the plain-demo fallback)
  has nothing to rotate through, so it keeps the single-non-improving-batch
  stop. A shortfall that persists despite successful captures still prints the
  per-band `needs Xs, longest available Ys` detail;
- a runner that reports no per-clip outcome (an injected stub, a bare run count)
  trips neither guard, so the bounded retry is unchanged for callers that do not
  report outcomes.

The 21-attempt run that motivated this spent its whole budget recording runs
whose only output was a `.partial.webm`, re-planning the unchanged corpus each
time — and the arc was blamed for it.

The arc is the command's **only** behaviour — there is no flag that selects,
tunes or disables it. The fill-loop flags bound *how much gameplay is recorded
to reach* the arc; they do not select, tune or disable it. The bands,
thresholds and targets live in one config
object, `DEFAULT_INTENSITY_ARC_CONFIG` in `scripts/intensity-arc.mjs`, and are
retuned by editing that object (a plain Node script, no rebuild). The retuned
arc sets `minWindowSeconds` to `8` (no cut shorter than 8 s), the `high` band
threshold to `0.62` (with `medium+`'s upper bound following it) and its target
to `8.4 s`, the `medium` and `medium+` band targets to `8 s`, and the
dip-to-black junction to `fadeSeconds` `0.333` / `holdSeconds` `0.25`; the
totals are 34.4 s of gameplay rendering ≈35.15 s.

The artefacts and the join are unchanged; what matters here is that the series
and anchor are **live inputs** again, not retained history. Two consequences
are deliberate and documented on the CLI and in
[gameplay-capture.md](./gameplay-capture.md): a capture with no usable series
(or an `approximate`/missing anchor) cannot appear in the promo and is skipped
with one warning, and clip order is arc order rather than filename order. A
plain whole-clip concat remains available from `vidc` itself
(`vidc render --dir … --output …`).

**Renderable input.** `vidc` can only apply a document's `source_range` to a
clip whose **duration it can read**. The raw capture is Chromium
`MediaRecorder` webm with no duration and no frame rate, so the promo prefers
the seek-index remux `<stem>.seekable.webm` (the pipeline's own
`ffmpeg -c copy`, AH-0MVMIK8EM001JAYR) over the raw `<stem>.webm` for the same
base stem; `captureSeriesStem` strips that derivative suffix so the remux
still pairs with `<stem>.action.jsonl`. The document's `target_url` therefore
names the remux (AH-0MX0RJJJ7003C44O).

**Rendering is no longer external.** Both prerequisites are implemented in
`video_compiler`: `VC-0MWNOFIBI007J8UK` (clip bounds) resolves a clip's
`source_range` to frame-snapped bounds, so the in points and durations this
planner records are applied to the footage, and `VC-0MWNW4SPX002J2SE`
(transition-aware filter graph) renders a declared transition. The two rules
below are what makes that work end to end (AH-0MX6DN1KH003XTW6).

**The document must not restate the window as the whole media.**
`media_reference.available_range` describes the **source file's** known extent —
the video time of the capture's last series sample, carried on the plan window
as `sourceDurationSeconds` — never the planned window. `vidc` reads a
`source_range` equal to the declared `available_range` as a clip that spans its
whole source and renders the file untrimmed; a zero in point has no other
offline evidence of an edit, so the available range is also what keeps a window
that starts at `t = 0` bounded.

**Joins are a dip-to-black, declared in the document.** `vidc` does not
consult `--fade-duration` for a document source, so a document that declares
nothing — and worse, one that declares a zero-length `Cut` after each clip —
renders hard cuts. The writer therefore emits, **between** consecutive clips,
a `fade` of `DEFAULT_INTENSITY_ARC_CONFIG.fadeSeconds` (333 ms), a pure-black
filler clip of `2 × fade + hold` frames, and a second `fade` (AH-0MX8097QJ005LUUV;
structure proven by AH-0MX8091QB005Q5YC). The two fades overlap the filler,
leaving `holdSeconds` (8 frames ≈ 267 ms at 30 fps) of untouched black on
screen — the visible hold. Never after the last clip (a trailing transition has
no incoming clip and the reader rejects it), and any odd fade frame goes to the
incoming clip exactly as `vidc` splits it. The filler is trimmed from the
packaged `public/assets/promo/black-filler.webm` (10 s, no audio), which
`capture:promo` copies next to the document because every `.otio` `target_url`
is a bare basename; the project owns no ffmpeg logic, so the asset is committed
and regenerated only by hand (`public/assets/promo/README.md`). A
`fadeSeconds` of `0` with `holdSeconds` of `0` emits no junction at all (a
hard cut).

**Validating the document with `vidc`.** `vidc inspect <file>.otio` and
`vidc compile <file>.otio` report the clips, their bounded durations and the
rendered transitions with no schema diagnostics, and `vidc render --timeline
<file>.otio --output <file>.mp4` renders it. (`vidc timeline` is the *writer*
command — it builds a document from a directory of clips — so it is not the
validator.)

### 7.5.2 Acceptance record — the rendered arc (AH-0MWPD518W004Z24Q)

> **Historical (pre-retune).** This section retains the 2026-12-02 measurement
> of the earlier 10/7/7/10 s arc joined by a 300 ms cross-fade (34.3 s). The
> current arc raised the cut floor to 8 s and replaced the cross-fade with the
> dip-to-black (AH-0MX8094H3008GET6 / AH-0MX8097QJ005LUUV), which set the arc at
> 10/8/8/10 s of gameplay rendering ≈36.75 s (since retuned again to 8.4/8/8/10 s
> ≈35.15 s, AH-0MY69WT6J003XRCY); the numbers below are kept as the
> record of that superseded configuration.

Measured on 2026-12-02 against the `capture-output/` corpus (91 raw clips, 35 of
them with a series, 35 `.seekable.webm` remuxes) with `vidc` built from
`video_compiler` `dev` (dist `2026-12-02T16:57Z`, so clip bounds and the
transition-aware filter graph are both in the binary). The run was a bare
`npm run capture:promo` — no flag, no environment override.

| Band | Planned window | Rendered segment (ffprobe) | Delta |
|---|---|---|---|
| high | 10.300 s (`gameplay-2026-10-23T12-28-08-402Z-3.seekable.webm`, in 138.70 s) | 10.300 s | 0 ms |
| medium | 7.500 s (`gameplay-2026-10-23T12-28-08-402Z-1.seekable.webm`, in 92.44 s) | 7.500 s | 0 ms |
| medium+ | 7.500 s (`gameplay-2026-10-23T12-49-16-796Z-2.seekable.webm`, in 1.86 s) | 7.500 s | 0 ms |
| very high | 9.900 s (`gameplay-2026-10-23T12-28-08-402Z-3.seekable.webm`, in 166.40 s) | 9.900 s | 0 ms |

- **Rendered total:** 34.300 s of video (34.312 s in the container, the extra
  12 ms being AAC padding) — inside the 34 s ± 0.5 s acceptance tolerance, and
  exactly the `35.20 s footage − 3 × 0.30 s dissolve` the plan predicts.
- **Per-band segments:** each segment was cut from the rendered MP4 at the
  document's own timeline extent (clip start → clip start +
  `source_range.duration`, i.e. `[0, 10.3] [10.0, 17.5] [17.2, 24.7]
  [24.4, 34.3]`) and `ffprobe`'d. Every one matches its planned per-band
  duration to the frame, which is the ±100 ms check: `vidc` applied every
  `source_range` exactly (AH-0MX6DN1KH003XTW6).
- **Diagnostics:** `vidc inspect capture-output/promo.otio` reports 4 clips,
  `Transitions: 3 (3 rendered)`, and `vidc compile capture-output/promo.otio`
  reports `Diagnostics: 0` — no schema diagnostics for the generated document.

Reading the per-band numbers: the planner's per-band durations are the nominal
arc target plus that band's share of the 0.9 s fade compensation, rounded up to
the 10 Hz sample grid (AH-0MWXJKONT0059CT6), so the rendered *clip* segments sit
at 10.3 / 7.5 / 7.5 / 9.9 s rather than the nominal 10 / 7 / 7 / 10 s. Excluding
the overlaps, the visible band regions are 10.0 / 7.2 / 7.2 / 9.9 s — the two
7 s bands carry +200 ms from that sample-grid rounding. The delivered arc is
therefore the planned arc, and the total lands on 34.3 s.

## 8. Telemetry integration & gym↔game parity

### 8.1 Dependencies

| Dependency | Relationship |
|---|---|
| **AH-0MUY089KR003F8S4** — Realistic demo/attract bot framework + playtester telemetry (epic) | The parent epic; `actionIntensity` is recorded **through** its telemetry pipeline. |
| **AH-0MUY08VJ9006BHJO** — Telemetry framework: versioned schema, pluggable sinks, consent flag (child) | Provides the versioned envelope, sinks and consent gating this metric rides on. |
| **AH-0MUY08VVQ007HSSH** — Game telemetry instrumentation: per-tick state and events (child) | The canonical integration point: `actionIntensity` becomes a field of the per-tick `state` vector, and the event-window layer consumes the discrete events it records. |
| **AH-0MUY08W7Y004GATZ** — Dev recording, analysis and replay/ghost tooling | Consumer that serialises/analyses the derived time series. |
| **AH-0MUWMFF3C002WOBK** — Automated gameplay capture spike | Consumer that joins the series to captured WebM. |

**Priority confirmation:** the telemetry items
(AH-0MUY089KR003F8S4 / AH-0MUY08VJ9006BHJO / AH-0MUY08VVQ007HSSH) are
verified at **`high`** priority, satisfying the operator's requirement that
telemetry remain at least `high` (Appendix Q2 of AH-0MUZCSJXQ004TREN). No
priority change is required.

### 8.2 Integration point

1. A **pure** `computeActionIntensity(state, config)` function lives in the
   **shared core** (`src/scenes/core/`), taking a minimal structural state
   (counts + events) and returning the sample shape in
   [§7.1](#71-primary-record--rides-the-telemetry-tick).
2. The instrumentation child builds the per-tick telemetry `state` from the
   existing `BotSnapshot` builder (`src/ai/botSnapshot.ts`) — the natural
   place to add `actionIntensity`, since `BotSnapshot` already exposes
   `player`, `enemies`, `enemyBullets`, `playerBullets`, `drops`, `minerals`,
   `boss` and the seed.
3. The recorder calls the pure function once per sampled tick and folds the
   result into `state`; the derived JSONL is produced by the analysis tooling
   from the same stream (no second computation).

This **reuses, never duplicates**: one counter, one schema, one sink path.

### 8.3 Determinism

`computeActionIntensity` is a **pure function** of (a) the live entity
counts and (b) the events since the last sample, both already part of the
seeded run. Given a fully seeded run it is reproducible. Today wave/spawn RNG
is only partially seeded (see the *Determinism gaps* section of
[docs/dev/gameplay-capture.md](./gameplay-capture.md)); the metric inherits
that gap and does not widen it. It introduces **no new RNG**.

### 8.4 Gating

- The metric is a **no-op when telemetry is disabled** — it is only computed
  when a recorder is active, mirroring the framework's strict no-op contract.
- Any game→tooling signal used for the video join (`capture_started`) is
  gated behind `import.meta.env.DEV`, mirroring
  `src/core/runEndedSignal.ts` and `src/core/devScenario.ts`, so it never
  enters the shipped production bundle.
- The standalone JSONL artefact is written by **tooling**, never `src/`, so
  it cannot bloat the shipped bundle.

### 8.5 Gym↔game parity

Per the repo convention
([docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md](./../ENEMY_DESIGN_AND_IMPLEMENTATION.md)
§5.1), the counter is authored **once** in the shared core
(`src/scenes/core/`) and consumed by both `PlayScene` and the gym scenes —
never a divergent copy. The implementation epic must:

- read only shared, already-tracked registries;
- ensure the shared core exposes a single count-able registry (or per-kind
  live counters) for **enemy/boss explosion VFX**, so explosion categories are
  not double-bookkept; player explosions are already tracked in
  `CombatCoreScene.playerExplosions`;
- satisfy the duplicate-body guard in
  `src/scenes/core/CombatScene.equivalence.test.ts`.

### 8.6 Live consumer — adaptive music (AH-0MY90LU7O003E7O9)

Action intensity also has a **live runtime consumer**: the shipped
intensity-driven music variation. The shared core constructs its own
`ActionIntensityMonitor` (`src/scenes/core/actionIntensityMonitor.ts`),
independent of any telemetry recorder, so the live sample exists even when
telemetry is disabled (the production default). The recorded series and its
no-op gating ([§8.4](#84-gating)) are unchanged: **one counter, one scoring
model, no parallel instrumentation path** — both consumers read the same
`computeActionIntensity` scoring through the shared monitor.

The shared `CombatCoreScene` publishes the sample alongside the §6.3 music
parameters (`EnemyDensity`, `WaveProgress`, `LivesRemaining`) to the shared
`CombatMusicDriver`, which builds the seeded arrangement timeline with the
variation scheduler (`src/audio/music/variationScheduler.ts`). Intensity
carries weight **0.55** in the clamped variation drive
(`drive = 0.55·intensity + 0.35·EnemyDensity + 0.07·WaveProgress + 0.03·(1 −
LivesRemaining/3)`) that selects the percussion density tier, the arpeggio
note-rate tier and the layer gain trims, committed on bar boundaries of the
shared beat clock.

The wiring, the seeded determinism and the traceability are documented in
[docs/dev/music-system.md](./music-system.md) (*Intensity-driven variation*)
under work item AH-0MY90LU7O003E7O9 (epic AH-0MY8V8FZ7008YN1G).

## 9. Risks, limitations & calibration

| Risk / limitation | Mitigation |
|---|---|
| **Metric ≠ excitement.** Object count is a proxy; it can rate a busy-but-boring screen highly (and vice versa). | State this explicitly; require **calibration** against human ratings or physiological data ([§3.2](#32-player-experience--affective-modelling)) before it drives difficulty. Treat E (AV proxy) as a cross-check. |
| **Subjective weights.** The refined weights are ordered defaults, not measured. | Weights are **config-driven and tunable**; calibration updates the config. |
| **Bursty vs. steady under-weighting.** | The event-window layer + `burstiness` derivative counter this; both present and burst are recorded. |
| **Duplicate instrumentation / scope creep.** | Mandatory reuse of the telemetry pipeline; shared-core placement; parity guard. |
| **Performance / bundle impact.** | O(entities), 10 Hz sampling, no-op when disabled, tooling-only file writes, `import.meta.env.DEV` gating. |
| **Capture de-sync.** | Shared clock anchor (`run_startedAt` + dev-gated `capture_started` marker); `t` in ms since run start. |
| **Reader drift on schema change.** | `schemaVersion` on header **and** every sample; telemetry `isTelemetryRecord` guard. |

The **calibration task** (a follow-up, not this item): collect short labelled
clips (human "highlight / boring" ratings) and fit/check the weights,
`B`, `θ` and `I_hi`. Until then the metric is advisory, never a difficulty
driver.

## 10. Follow-up implementation epic

The implementation is tracked as a **sibling epic** of this research item,
**Implement on-screen action intensity metric (recording + video join)**
(**AH-0MUZMTTYH008KVS2**), linked via
`discovered-from:AH-0MUZCSJXQ004TREN`, so this decision can be recorded and
closed without waiting for implementation. The epic:

- adds the pure `computeActionIntensity` module + config to the shared core;
- wires `actionIntensity` into the telemetry per-tick `state` via the
  instrumentation child (AH-0MUY08VVQ007HSSH);
- adds the derived JSONL serialiser + the dev-gated `capture_started` marker;
- persists the join anchor so an external editor (the `vidc` CLI) can map
  series time to video time — the in-repo highlight-selection helper was
  removed in AH-0MWOUY9IK004QWCU;
- carries its own acceptance criteria and its dependency on the telemetry
  items above.

See AH-0MUZMTTYH008KVS2 for the epic's full acceptance criteria (created by
AH-0MUZCSJXQ004TREN AC5).

## 11. References

- Booth, M. *The AI Systems of Left 4 Dead.* GDC 2009 (Valve).
- Yannakakis, G. N., & Hallam, J. *Modeling and Augmenting Gameplay: A
  Preference Learning Approach.* 2007; *Real-time Game Adaptation for
  Optimizing Player Satisfaction.* IEEE TCIAIG, 2009.
- Ravaja, N., et al. *Phasic Emotional Reactions to Video Game Events.*
  2006. Mandryk, R., et al. *Using Psychophysiological Techniques to Measure
  User Experience.* 2006.
- osu! / StepMania beatmap difficulty (note density); Touhou / Danmakufu
  bullet-density tooling; Wwise/FMOD **Intensity** parameter; RTS APM.
- NVIDIA ShadowPlay Highlights, Medal, Twitch Clips (event/AV highlight
  detection).
- AI_Hell: [docs/dev/gameplay-capture.md](./gameplay-capture.md),
  [docs/TELEMETRY.md](../TELEMETRY.md),
  [docs/Game Design Document.md](../Game%20Design%20Document.md),
  [docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md](../ENEMY_DESIGN_AND_IMPLEMENTATION.md)
  §5.1 (gym↔game parity).
