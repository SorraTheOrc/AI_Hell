# Outer-Loop Candidates

> **Work item:** AH-0MVTE4EOS008RMQ7 — Add Candidate D (Hangar War) and the discovery-progression rules
> **Parent:** AH-0MVNSSY9L001P1CC — We need an outer loop
> **Slices (complete):** AH-0MVRNIWHG0099ZS3 (framing + guard), AH-0MVRNJ0SL000RNHR (candidates + comparison), AH-0MVRNJ6BB009IGZX (cross-links + verification)
> **Status:** **Candidate D chosen (2026-10-29) and shipped (2026-10-31).** Phase A — the hangar slice, Candidate B's MVP — is specified in GDD §8.1; phase B — the first hex ring, with ring 2 playable — is specified in GDD §8.2, and every ring is now generated from the war seed by the seeded generator (`AH-0MWLE7628003D0V5`, `AH-0MWLE773R001WCC2`) with no authored ceiling. Build-out: AH-0MVU3VNJI00066YE; documentation of record: AH-0MVUXCC5J0028OGQ

This document is the decision-ready catalogue of candidate **outer loops** for
AI_Hell. Four candidates are written up on the same footing. The producer
**chose Candidate D — Hangar War on 2026-10-29**; the choice is recorded in the
[Producer decision record](#producer-decision-record), summarised in GDD §8, and
was built by work item **AH-0MVU3VNJI00066YE** (hangar slice first, then the
first hex ring).

> **Design first, then built.** Every candidate was authored design-only, and
> none of them was scheduled at authoring time: no gameplay code, no
> persistence-schema change and no new scene existed here. **Candidate D has
> since been implemented and shipped** (see its *Build status*), while
> Candidates A, B and C remain **design only, not scheduled**. The design
> rationale below is kept unchanged as the record of what was decided and why.

**Cross-references:**

- `docs/Game Design Document.md` §2.3–2.6 (inner loop), §4.4/§4.6 (middle loop,
  level progression), §6.6 (save model), §8 (future scope).
- `docs/CLASSIC_ENEMY_RESEARCH.md` and
  `docs/CLASSIC_POWERUP_WEAPON_RESEARCH.md` — the sibling research-catalogue
  pattern this document follows.
- Sibling slices of the parent item: the framing/skeleton slice
  (AH-0MVRNIWHG0099ZS3) and the cross-link/verification slice
  (AH-0MVRNJ6BB009IGZX).

---

## Loop tiers

The game has a strong inner loop and a functioning middle loop, but no outer
loop: nothing persists between runs except a leaderboard score, player settings
and a single run checkpoint, and game over is final (GDD §4.6).

| Tier | Timescale | Definition in this game | Exists today? |
|------|-----------|-------------------------|---------------|
| **Inner** | Seconds | Flying, dodging, destroying enemies and formations within a wave (GDD §2.3–2.6) | Yes |
| **Middle** | Minutes (a run) | Ship upgrading: minerals → hold-full power-up/weapon choices, levelled effects, extra lives (GDD §4.4, §4.6) | Yes |
| **Outer** | Hours (a campaign / a season) | What the player carries **between** runs and what they are ultimately trying to achieve | **No** |

---

## Comparison criteria

Every candidate below is ranked against the same eight criteria, stated here
before the candidates so the comparison is auditable:

1. **Fit with the fiction** — how naturally it follows from *pilots in a digital
   hell* and the resistance war it implies.
2. **Reuse of shipped systems** — how much of the existing campaign, mineral
   economy, checkpoint, leaderboard and difficulty curves it can build on.
3. **New-system cost** — how many systems must be built from nothing.
4. **Persistence complexity** — how much new saved state is required under the
   existing `localStorage` model (GDD §6.6).
5. **Session-length fit** — whether it respects the arcade run length the game
   already trains players for.
6. **Legibility of progress** — whether a player can see, without reading a
   wiki, what they have gained and what remains.
7. **Gym / bot testability** — whether its gameplay additions can be exercised
   in a gym scene (AGENTS.md gym↔game parity rule) and traversed by the attract
   bot without stalling.
8. **Risk of trivialising or gutting the shipped campaign** — the chance it
   makes the 10-level campaign feel like a tutorial or replaces it outright.

---

## Progression rules common to every candidate

Two rules apply to **all four candidates** below. They are requirements, not
options, and each candidate states how it complies in its own **Progression
rules** subsection.

**Rule 1 — start small, discover the rest.** Every version starts the player
with a **reduced set of power-ups and upgrades**: the fleet the player brings
into a run is minimal, so new hulls, starting weapons and modifiers arrive
through play instead of being handed out on first boot, and the middle loop keeps
surprising a player hours in.

**Scope of the reduction — what "reduced" does *and* does not mean.** The
reduction is in the **fleet the player owns before a run**, never in the shipped
run itself. A run still uses the whole shipped middle loop unchanged: the **six
shared loadout slots** (§4.4, any mix of power-up and weapon kinds) plus the two
**slot-free** kinds, **Extra Life** and **Mystery UFO** — so a player still builds
a **variety of six upgrades plus Extra Life and Mystery UFO** inside a
deployment. Stripping that variety to create the outer loop's scarcity would
gut the middle loop, which is the opposite of the intent. *Cost:* the first ten
minutes are sparser in *fleet* terms (one hull and its starter weapon, owned
but not equipped by default), so the opening hex must still be fun flown with
the shipped run kit.

**Rule 2 — the boss wields it before you own it.** Mini-bosses can **introduce
new upgrades and weapon types** by using them against the player. An upgrade or
weapon becomes available only after the player **defeats the boss that uses
it** — the sequence is *demonstrated → survived → defeated → unlocked*. A boss
fight therefore doubles as reconnaissance: you learn what the weapon does (and
what it costs you) before you can hold it, which teaches its counter for free.
*Cost:* every new weapon needs a boss or mini-boss that demonstrates it fairly
and legibly, reusing the existing telegraph vocabulary (GDD §4.2,
`docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md`); a weapon must read as a threat
before it reads as a reward.

| Candidate | Rule 1 — reduced starting kit | Rule 2 — boss demonstrates, then grants |
|-----------|-------------------------------|-----------------------------------------|
| **Candidate A — Contested Regions / Home World** | Every new ship leaves home with **no upgrades** (A already rotates unupgraded ships onto the line) | A region's mini-boss demonstrates the region's signature weapon; the stationed-ship upgrade is earned by beating it |
| **Candidate B — Salvage Fleet** | The hangar starts with **one basic hull and one starting weapon** (owned; the default loadout is empty); everything else is bought | A mini-boss's weapon appears in the hangar tree only after that mini-boss has been defeated wielding it |
| **Candidate C — Signal Decode** | The codex starts **empty**, so the campaign starts plain and mutates as it is decoded | The boss's phases *are* the demonstration; each decoded rule unlocks the behaviour/weapon the player has just survived |
| **Candidate D — Hangar War** | The **fleet** starts minimal — one basic hull, its starting weapon owned but **not equipped**, no hangar modifiers — while the **run** keeps the shipped kit in full: six shared loadout slots plus the slot-free Extra Life and Mystery UFO | The hex's wave-5 mini-boss demonstrates the hex's new weapon; defeating it adds that weapon to the hangar for purchase |

---

## Candidate A — Contested Regions / Home World

> The producer's proposal, recorded as proposed and **not** redesigned. Every
> named mechanic is preserved below as specified. **Design only, not
> scheduled.**

### Fantasy / pitch

The digital hell is not a corridor but a **contested map**. Rogue AI factions
have carved the underworld into regions (each with its own **AI aggression
level**) and are at war over them, and somewhere in that map is a dead,
zero-aggression region holding a planet the surviving humans could finally call
home. You are the resistance pilot who must find it and **defend all adjacent
regions** against attack by aggressive AI, keeping the approaches to it safe
until the war is won: not one clean run to a boss, but a campaign of territory
— take a region, leave a fully upgraded ship to guard it under an AI automated
pilot, warp onward, and return stronger when the AI comes for what you have
claimed.

### Loop structure

- **Moment-to-moment (seconds):** unchanged — fly, dodge the enemy formations,
  auto-fire, clear waves (GDD §2.3–2.6).
- **Run (a deployment, minutes):** fly into one region and clear its
  defenders. A region is a normal campaign slice (a level, or a wave set) with
  its own difficulty, drawn from the region's **AI aggression level**.
- **Meta (hours):** the region map. You spend the run finding and securing
  regions, defending them against aggressive AI, and eventually the home world.
- **The ship rotation:** when a region is secure you may leave the **fully
  upgraded ship in that region under an AI automated pilot**, warp home to
  collect **another ship with no upgrades**, and go out again — earning enough
  to make that new ship strong enough to be left guarding another region, one
  stationed ship at a time.
- **What carries between runs — explicitly:** the **region map state**. That is
  the per-region AI aggression level, which faction (if any) holds the region
  and how strong that faction's force is, which regions you have secured and
  which region contains the home world. Also carried: the **ships you have left
  stationed** in regions (each under an AI automated pilot) and their upgrade
  state, plus **minerals banked toward those stationed ships**. A run's
  temporary, in-run loadout (the current ship's temporary power-up stacks and
  its unspent minerals) does **not** carry — it dies with the ship, exactly as
  the middle loop already works.

### States

- **Win:** every region has successfully defended against the **massive AI
  onslaught**, the **home world is safe**, and the game is won.
- **Lose:** the home world is lost (its defending force fails the onslaught
  before it is strong enough) or the resistance is wiped out (no stationed ship
  and no owned ship survives). Because the map persists, "lose" means the
  campaign is lost, not that a single run ended; a fallen region can still be
  retaken while the home world stands.
- **Partial progress:** the map always advances something. A bad deployment
  still lowers a region's aggression level (you killed defenders), still
  damages or weakens a faction's force if it intervened, and still banks any
  minerals extracted back to a stationed ship — so a failed run makes the next
  push into that region cheaper even though it never reaches the home world.
- **What a bad run still advances:** region aggression down, faction strength
  down, stationed-ship upgrades up (banked minerals), and knowledge of the
  region layout toward the home world.

### New systems required

| System | What it does | Rough size |
|--------|--------------|-----------|
| **Region graph** | A small adjacency graph of named regions with a **limited-distance warp** (you may only warp to an adjacent region), each region carrying a rendered map node | Medium — data + a map screen |
| **Per-region AI aggression level** | Drives a region's deployment difficulty (reuses the difficulty-curve vocabulary) and how hard the region fights back on defence | Small–Medium — a per-region scalar mapped onto the existing difficulty resolver |
| **Warp budget** | A per-campaign or per-sortie limit on how far the ship can travel before it must return home | Small |
| **Factional AI warfare simulation** | Warring factions fight over a region between runs; **the winner leaves a stronger force**, so region strength changes over time | Medium — a deterministic between-run resolvers with per-faction strength |
| **Autonomous-pilot defence** | A fully upgraded ship can be **left in a region under an AI automated pilot** that defends it. The defence **resolves algorithmically**: a deterministic comparison of stored strength numbers (defender rating vs. attacking force × region aggression), **not** a live simulated battle — the attract bot supplies the defender's *rating*, it does not fly the engagement | Small — a pure resolver over stored numbers |
| **Stationed-ship mineral accrual** | A stationed ship's income between runs is **algorithmic** too: a per-tick arithmetic rule over the region's holdings, so the player's economy needs no simulation | Small — a per-tick arithmetic rule |
| **Home world discovery + defence** | A zero-aggression region containing a planet that can **become home**; once found it must be defended | Medium |
| **Onslaught clock** | The escalating "massive AI onslaught" that eventually tests every held region and the home world | Medium |

#### Frontier aggression clock — strengths, budget and conservation

The clock is **strength-budgeted and conserving** (AH-0MWB9V9Q3004HD2P):

- **Strength from the fleet.** `resolvePlayerStrength(payload.hangar)` derives a
  pure scalar from the active hull's hangar progression (base defence plus
  upgrade levels, the same `defenderRatingFromUpgrades` vocabulary the defence
  resolver uses). No new persisted field is needed: the payload already carries
  the hangar, so a save written before this change ticks as tick 0.
- **Ring budget.** `ringAggressionBudget(strength, ring, tuning, ceiling)` is
  `authoredBaseMass + round(gainPerStrengthPoint × (strength − minimum))`,
  clamped to the ring's capacity. The minimum fleet carries exactly the
  authored base mass, so a fleet that does not grow never sees the ring's
  aggression mass grow.
- **Conserved redistribution.** `redistributeAggression` moves up to
  `redistributionCap` points a tick from the most aggressive hex to the least,
  so a rise on one hex always costs another hex of the same ring. Every
  aggression stays a whole number in `[0, 9]`.
- **Pay to grow (AH-0MXDWODBK009GAV3).** A hex may only **receive** aggression
  when it is an eligible sink (`hexAggressionEligibleToReceive`): an unheld
  hex, or a held hex whose defender carries a persisted upgrade
  (`defenderHasPersistedUpgrades`, the same emptiness rule the capture cycle
  uses to store `HexDefender.upgradeSnapshot`). An owned, un-upgraded hex may
  still fall — it is a source — but never rises on its own: growth of owned
  ground is a direct consequence of what the player bought (weapons,
  power-ups, consumables), so a battle won today stays winnable tomorrow until
  the player chooses to strengthen the defence. The rule reads only the
  already-persisted payload (no new field, no schema bump), so a save written
  before the rule reads as "un-upgraded". **Producer Q3 (2026-12-15):** the
  promise is "an owned hex rises only when it is upgraded, or when its region's
  mineral richness raises it" — the richness band shift/ramp of
  AH-0MXDY2SPZ000MM62 joins the eligible cases in the same predicate when that
  epic lands; no scene re-derives the rule.
- **Guaranteed beatable hex.** `beatableAggressionCeiling(strength)` inverts the
  existing `hexAggressionLevel` mapping, and the mover keeps trading points
  until at least one hex is at or below it. The budget is clamped to leave room
  for that hex, so the invariant is a runtime guarantee, not a harness-only
  observation. **Last-resort override (producer Q4):** the guarantee wins over
  sink eligibility — when no eligible sink exists, the guarantee trade may
  raise an un-upgraded held hex rather than leave every hex above the ceiling.
  The below-budget top-up has **no** override: an undershooting total is
  acceptable, because the budget is a target, not a floor.

The knobs live in `DEFAULT_FRONTIER_TUNING` (`gainPerStrengthPoint: 1`,
`redistributionCap: 2`, `beatableCeilingSlack: 0`) and are pinned by a test, so
changing one requires touching this rationale in the same change.

Measured with `node scripts/ring-aggression-sweep.mjs` (seed `0x5eed1234`,
50 ticks, the shipped `runFrontierTick`):

| Ring | Snapshot | Strength | Budget (= preserved total) | Min beatable hexes / tick |
|------|----------|----------|----------------------------|---------------------------|
| 1 (6 hexes) | minimal fleet | 2 | 18 | 1 |
| 1 (6 hexes) | first upgrade step (armour 1) | 5 | 21 | 5 |
| 1 (6 hexes) | ring-2 fleet (`hull-2`) | 14 | 30 | 6 |
| 2 (12 hexes) | minimal fleet | 2 | 46 | 1 |
| 2 (12 hexes) | first upgrade step (armour 1) | 5 | 49 | 10 |
| 2 (12 hexes) | ring-2 fleet (`hull-2`) | 14 | 58 | 12 |

The ring total is stable across every one of the 50 ticks at each snapshot, and
at least one hex is beatable on every tick for all six runs.

### Reuse of existing systems

- **Checkpoint store (`src/core/checkpointStore.ts`)** — extends the existing
  `ai_hell_checkpoint` pattern (defensive parse, injectable storage) to hold the
  **region-map state** and the **stationed ships** instead of a single run; a
  stationed ship's permanent weapon/power-up levels and unlocks are exactly the
  fields a checkpoint already persists.
- **Minerals / power-up levels (`MineralHold`, weapon and power-up levels)** —
  the in-run upgrade economy is unchanged; "banking minerals toward a
  stationed ship" reuses the same mineral and permanent-level model, just
  targeted at a hull instead of the current one.
- **Leaderboard (`src/core/Leaderboard.ts`)** — a per-campaign or per-region
  score continues to flow to the existing local leaderboard; no new score
  surface is needed.
- **Difficulty curves (`src/data/difficulty-curves.csv`, `difficultySequencer`)** —
  a region's aggression level selects/perturbs the same curve the campaign
  already uses, so region difficulty needs no parallel scaling system.
- **Mini-boss rewards (`MiniBoss` / §4.4.4)** — each region's deployment ends on
  its mini-boss and its spin-the-wheel upgrade reward (§4.4.4), which is exactly how a ship
  gets strong enough to be left guarding a region.
- **Bot / attract mode** — the same survival-first `decideBotIntent` heuristic
  becomes the **automated pilot** defending a region, and it traverses the map
  screens in demo mode (see *Gym testability and the bot*).

### Persistence and save model

A sketch `localStorage` payload under GDD §6.6 rules (defensive parse, no
backend), as its own key alongside the existing saves:

```jsonc
// ai_hell_regions — defensive parse: corrupt/shape-mismatch/unknown version → null
{
  "version": 1,
  "seed": 123456789,              // run-seeded RNG for deterministic resolution
  "homeWorldRegionId": "region-4" /* or null until found */,
  "onslaughtStage": 0,             // escalation clock
  "regions": [
    {
      "id": "region-4",
      "adjacentTo": ["region-2", "region-5"],
      "aggressionLevel": 0,        // 0 = the zero-aggression home-world candidate
      "controllingFaction": null,  // or a faction id
      "factionStrength": 0,
      "secured": false,
      "hasHomeWorld": true,
      "stationedShip": {           // or null
        "hullId": "hull-1",
        "weaponLevels": [{ "id": "spread", "level": 3 }],
        "powerUpLevels": [{ "id": "shield", "level": 2 }],
        "bankedMinerals": 14
      }
    }
  ],
  "ownedShips": []                 // ships at home, not yet deployed
}
```

**Migration note:** version the payload and treat any unknown/missing field as
the safe default (an earlier build's map must never crash a later one), exactly
as `checkpointStore` already does. A future backend can replace the storage
behind the same injectable interface, per the §6.6 migration note.

### Session shape

- **Target run length:** one region deployment ≈ the existing arcade run (≈5
  simulated minutes; GDD §2.7 targets survival ≈300 s), so a player can make
  map progress in a single sitting.
- **Hours-to-win:** the largest of A/B/C — a full campaign of manipulating
  factions, taking regions, stationing ships and repelling the onslaught is
  plausibly **10–20 hours** depending on map size, which is why this is called
  out as the biggest of the three territorial examples (only Candidate D, which
  wraps this war around a hangar, is larger).

### UI / scene surface

- A **region map screen** (nodes, adjacency, aggression readouts, faction
  ownership), reachable from the main menu.
- A **warp / deploy** selector and a **stationed-ship** panel (which ship guards
  which region, its upgrades, its banked minerals).
- A **faction / aggression readout** showing what changed between runs.
- A **home-world** panel and an **onslaught** countdown.
- In-region play reuses `PlayScene` and every existing in-run screen (choice
  overlay, game over, leaderboard) unchanged.

### Gym testability and the bot

- The **region-war resolution** (aggression tick, faction fight → stronger
  winner, autonomous-defence outcome, onslaught resolution) is pure, seeded
  logic and can be exercised in a dedicated `GymRegionWar` / `GymOuterLoop`
  scene, with an in-region gameplay slice shown through the existing
  `GymFormationScene`-derived gyms (gym↔game parity, AGENTS.md).
- Any new in-region gameplay object must run the **same code** in a gym and in
  the game; the region map screens are ordinary scenes and their transitions are
  testable without a browser boot.
- **Attract mode:** the bot must be able to **traverse or avoid** every new
  outer-loop screen. On the map it auto-picks the adjacent region that advances
  the campaign (or the only legal warp); on the stationed-ship panel it
  auto-confirms/auto-skips; on the home-world/onslaught screens it auto-advances.
  The defending **autonomous pilot** is the same bot, so a defending region is
  played by identical code whether a human is watching or not.

### Pillar impact

- **Changes the "no continue, game over is final" pillar (GDD §4.6).** This is
  the biggest pillar change of the three: losing a run no longer ends the
  campaign, because the **map persists**. Rationale: that is the point of an
  outer loop. Cost: the arcade stakes are softened — so the *run* should stay a
  final arcade run (you lose the current ship and its unbanked loadout, and a
  region can still fall), and only the **campaign** persists. Stated
  explicitly because it must be a deliberate choice, not an accident.
- **Changes the "single final boss" pillar (GDD §3.1/§4.3).** The Central AI is
  no longer the single terminus; the **massive onslaught** and the defence of
  the home world become the campaign's climax. Cost: either the final boss is
  reused as the onslaught's spearhead or a new onslaught encounter is built;
  either way the "one clean boss" shape changes.

### Effort and risk

- **Size:** the **largest** of the three original candidates (A, B and C) — a
  new map, a between-run faction model, a defence resolver and a new set of meta
  screens, on top of reusing the run. **Reduced by the producer's amendment:**
  because bot defence and mineral accrual are **algorithmic resolutions** rather
  than live simulations, the heaviest single system shrinks to a pure resolver —
  this is now a *large* candidate, not a *very large* one, though still bigger
  than B and C on its own.
- **Failure modes that would make the loop unfun:**
  - The simulation is **opaque** — the player cannot see *why* a region fell or
    a faction grew, so map changes feel arbitrary.
  - **Autonomous defence is unfun** — losing progress while not playing (the
    classic "offline raids" frustration) if the defence resolution is not
    legible or not fair.
  - **Repetition** — the same deployment-to-region loop over and over with only
    a difficulty scalar changing.
  - **Bookkeeping tedium** — too many regions and ships to manage for an arcade
    game's pacing.

### Minimal first slice

The smallest version that proves the loop is fun: **three regions** in a line
(A–B–C), with **one** zero-aggression home-world candidate at the end; a single
**aggression-level** scalar per region driving the existing difficulty curve;
**one** stationable ship with its checkpoint-persisted upgrades; **one** faction
that fights over the middle region between runs and leaves a stronger force to
the winner; and **one** onslaught test of the home region. Region defence,
mineral accrual and the faction fight all **resolve algorithmically** from
stored strength numbers — the slice contains **no simulation loop at all**, which
is what makes it buildable. If that slice makes "leave a ship to hold the line,
go home, come back stronger" feel good, the map can grow; if it does not, no
amount of extra regions will save it.

### Progression rules

- **Rule 1 — reduced starting kit.** Satisfied structurally: A already rotates a
  **ship with no upgrades** onto the line whenever one is stationed, so the
  campaign naturally starts each hull bare and power is rebuilt per ship.
- **Rule 2 — the boss wields it first.** A region's mini-boss demonstrates the
  region's signature weapon or upgrade as its attack pattern; the drop or
  unlock that makes a stationed ship strong enough to hold the region is earned
  by defeating it.

---

## Candidate B — Salvage Fleet

> Resource-persistent meta. **Design only, not scheduled.**

### Fantasy / pitch

The resistance does not have a fleet — it has **salvage**. Every wreck is
material; every mini-boss core is the brain of a better weapon. You are not
holding territory, you are **building the fleet that will make the final
assault possible**: strip the hell, bank what you strip, and turn it into
hulls, starting weapons and permanent modifications in a hangar that outlives
every run. The map never changes; the thing that changes is **what you own**.

### Loop structure

- **Moment-to-moment (seconds):** unchanged (GDD §2.3–2.6).
- **Run (a deployment, minutes):** fly one run in **one chosen hull** with its
  hangar-bought starting weapons and modifiers; the run is the existing
  campaign/level slice.
- **Meta (hours):** the **hangar**. Spend banked salvage between runs to unlock
  hulls, starting weapons and permanent modifiers.
- **What carries between runs — explicitly:** **banked salvage** (minerals and
  mini-boss **AI cores**, extracted at the existing checkpoint moments) and the
  **hangar unlocks** (hulls, starting weapons, permanent modifiers). This is a
  **resource/build** persistence axis: what you *own*, not where you are.
  Losing a run **forfeits that run's unbanked salvage but never the hangar** —
  the hangar is the permanent layer, and the unbanked salvage is the risk you
  carry mid-run.

### States

- **Win:** assemble a fleet strong enough to complete the **final assault run
  at maximum threat** — a single, final deployment flown with the best hull and
  loadout the fleet can field.
- **Lose:** a run ends (you lose that run's unbanked salvage). The campaign is
  not lost; you rebuild from the hangar. Only a *failed final assault* sets the
  campaign back, and even then the hangar remains.
- **Partial progress:** a bad run still **banks anything extracted at the
  checkpoint moments it reached** (mini-boss cores are the natural extraction
  points), so even a short run advances the hangar — the "never lose the
  hangar" rule guarantees a bad run is never wasted.
- **What a bad run still advances:** banked salvage (from reached checkpoints),
  mini-boss cores, and therefore hangar progress.

### New systems required

| System | What it does | Rough size |
|--------|--------------|-----------|
| **Banked salvage + extraction** | Convert run rewards into a persistent balance at checkpoint moments; unbanked salvage lost on death | Small–Medium |
| **Persistent hangar** | A menu where salvage is spent; owns the unlock tree | Medium |
| **Hulls** | Distinct starting hulls with different base stats/slots, bought in the hangar | Small–Medium (data + selection) |
| **Starting weapons** | Weapons chosen in the hangar and equipped at run start | Small (reuses the weapon catalogue) |
| **Permanent modifiers** | Hangar-bought run-wide modifiers (e.g. +1 starting life, faster recharge) | Small–Medium |
| **Threat-tier ladder for the final assault** | The escalation that ends in a maximum-threat assault run | Small |

### Reuse of existing systems

- **Checkpoint store (`src/core/checkpointStore.ts`)** — the **extraction
  moments** are the existing mini-boss checkpoints; the hangar payload follows
  the same defensive-parse/injectable-store pattern.
- **Minerals / power-up levels** — the run's mineral economy is unchanged; the
  banked balance is the *persistent* echo of it, and the mini-boss
  spin-the-wheel upgrade reward (§4.4.4) already produces the "cores" that get
  banked.
- **Leaderboard (`src/core/Leaderboard.ts`)** — per-run score continues to the
  existing leaderboard; the hangar can also show a best-fleet/best-score line.
- **Difficulty curves (`src/data/difficulty-curves.csv`)** — the threat tiers
  are the same curve vocabulary; the final assault is the curve at its maximum.
- **Mini-boss rewards** — their spin-the-wheel upgrade reward (§4.4.4) is
  reused for the run and their defeat is the extraction point.
- **Bot / attract mode** — the bot can bank salvage, buy a hangar upgrade and
  pick a hull in demo mode (see *Gym testability and the bot*).

### Persistence and save model

A sketch `localStorage` payload under GDD §6.6 rules (defensive parse, no
backend):

```jsonc
// ai_hell_hangar — defensive parse: corrupt/shape-mismatch/unknown version → null
{
  "version": 1,
  "bankedMinerals": 240,
  "bankedCores": 3,
  "unlockedHulls": ["hull-1", "hull-2"],
  "unlockedStartingWeapons": ["spread", "waveLaser"],
  "ownedModifiers": ["extra-life", "fast-recharge"],
  "activeHull": "hull-2",
  // `powerUps` is optional and tri-state (AH-0MWOV8SMI006W52Z): absent means
  // "install every owned level-bearing power-up" (the pre-feature behaviour),
  // `[]` installs none, a list installs exactly those owned level-bearing ids.
  "activeLoadout": {
    "startingWeapons": ["spread"],
    "modifiers": ["extra-life"],
    "powerUps": ["bomb", "magnet"]
  },
  "threatTierCleared": 2,          // progress toward the final assault
  "bestScore": 18200
}
```

**Migration note:** version the payload and default unknown/missing fields
safely; a hangar written by an earlier build must load as "owned set at its last
valid state" rather than being discarded, so no player loses unlocks on an
upgrade.

### Session shape

- **Target run length:** one deployment ≈ the existing arcade run (≈5 simulated
  minutes), unchanged — the run shape is deliberately preserved.
- **Hours-to-win:** a fleet assembled over roughly **20–40 runs**, plausibly
  **8–12 hours** to a maximum-threat final assault.

### UI / scene surface

- A **hangar scene** (unlock tree: hulls, starting weapons, modifiers; banked
  balance; purchase).
- A **deployment / hull-and-loadout selector** on the way into a run.
- A **threat-tier selector** for the final assault.
- A **salvage-extracted** summary on the game-over screen (what banked, what was
  lost).
- In-run play reuses `PlayScene` and all existing in-run screens unchanged.

### Gym testability and the bot

- The **hangar economy** (banking, costs, unlock validity, loadout resolution)
  is pure logic and ships in a dedicated `GymHangar` / `GymOuterLoop` scene; the
  in-run gameplay is exercised by the existing formation gyms. Any new hull or
  modifier must run the **same code** in a gym and in the game (gym↔game
  parity), and a hull is just a player-config variant, not a divergent ship.
- **Attract mode:** the bot must **traverse or skip** the hangar and deploy
  screens — auto-buy the cheapest useful unlock (seeded RNG), auto-select a
  hull, and skip the threat-tier screen unless a final assault is legal.

### Pillar impact

- **Preserves the "no continue, game over is final" pillar (GDD §4.6) at the run
  level.** The *run* stays final — you lose the ship and its unbanked salvage —
  while the hangar persists. Rationale: this is the least disruptive way to add
  an outer loop, because it changes what you *own*, never how a run plays.
- **Preserves the single final boss (GDD §3.1/§4.3).** The final assault is the
  same Central AI encounter, reached with a fleet rather than a first-try ship;
  the boss is not replaced. Cost: the encounter must be reachable by a
  maxed-fleet player without trivialising, so it may need a threat-scaled
  variant.

### Effort and risk

- **Size:** medium — a hangar/economy layer plus hull/loadout selection, with
  the run and its content reused almost entirely.
- **Failure modes that would make the loop unfun:**
  - **Power creep trivialises the campaign** — hangar unlocks make the shipped
    10 levels a walkover instead of a challenge.
  - **Banking becomes a grind** — the optimal play is to farm the first
    checkpoint repeatedly rather than attempt a deeper run.
  - **The final assault is just the same run again** — no meaningful payoff for
    the fleet you built.

### Minimal first slice

**One** extra hull, the **shipped weapon roster derived into the unlock tree**
(one entry per `src/data/weapons.csv` row bar the documented `cannon`
exclusion — a small purchasable set plus grant-only entries), **one** bankable
currency (minerals banked at checkpoint moments) and **one** threat tier for a
final assault. If "lose the run, keep the salvage, buy a better ship" already
feels like progress, the tree can grow; if it does not, more unlocks will not
fix it.

### Progression rules

- **Rule 1 — reduced starting kit.** The hangar starts with **one basic hull and
  one starting weapon** and no modifiers; every other hull, weapon and modifier
  is earned. The starting weapon is **owned**, not equipped: the stored
  deployment loadout is empty, so an unfitted deployment carries only the
  ship's permanent cannon and equipping the starter is the player's choice
  (producer decision, AH-0MVZJ6V1J001DA9D) — the shipped hangar now auto-fits a
  boss-aware suggestion when it opens on exactly that empty list and offers the
  explicit **⚡ APPLY SUGGESTED BUILDOUT** row for every other case
  (AH-0MWOWEPO2004B0MR; GDD § *The auto-fit loadout rule*). The shipped 10-level
  campaign therefore opens with a
  deliberately thin loadout, and the run's own mineral/power-up economy does the
  rest.
- **Rule 2 — the boss wields it first.** A new weapon or upgrade is **not** in
  the hangar tree until its mini-boss has been defeated: the boss demonstrates
  it as an attack (or carries it visibly), and its defeat both **drops the core**
  that pays for the unlock and **reveals the entry** in the hangar.

---

## Candidate C — Signal Decode

> Knowledge-persistent meta. **Design only, not scheduled.**

### Fantasy / pitch

The hell is a system with rules, and rules can be **decoded**. Every mini-boss
carries a fragment of the signal that explains the AI's origin and the hell it
generates; every fragment you recover assembles a persistent **codex**. The
codex is not lore for its own sake — knowing the core's rules **changes the
campaign**: it unlocks new enemy behaviours, hellscape modifiers and shortcuts,
and the final confrontation only becomes winnable once the core has actually
been decoded. Your weapon between runs is **understanding**.

### Loop structure

- **Moment-to-moment (seconds):** unchanged (GDD §2.3–2.6).
- **Run (a deployment, minutes):** fly a run; mini-bosses and the boss drop
  **data fragments**.
- **Meta (hours):** the **codex**. Fragments assemble entries that reveal a rule
  of the system; decoded rules mutate and unlock the campaign.
- **What carries between runs — explicitly:** **information** — recovered
  fragments, decoded codex entries, and the campaign mutations/shortcuts they
  unlock. This is a **knowledge/campaign-variation** persistence axis: what you
  *understand*, not what you own and not where you are. It differs from A
  (territory) and B (owned resources) by never persisting power or place, only
  decoded rules.

### States

- **Win:** fully decode the core's rules and complete the final confrontation —
  the boss's later phases are the codex's payoff, so "won" means "understood and
  then beat it".
- **Lose:** a run ends; fragments already recovered are banked. A *failed final
  confrontation* means the codex is not yet complete enough, not that the
  campaign is lost.
- **Partial progress:** a bad run still banks the fragments of every mini-boss
  it reached, so it always advances the codex even when it dies.
- **What a bad run still advances:** fragments recovered (codex progress),
  and therefore new decoded rules / campaign mutations.

### New systems required

| System | What it does | Rough size |
|--------|--------------|-----------|
| **Data fragments** | Drops from mini-bosses/boss, persisted as codex progress | Small–Medium |
| **Persistent codex** | Entries that assemble fragments into decoded rules and lore | Medium |
| **Codex-driven campaign mutation** | Decoded rules unlock new enemy behaviours, hellscape modifiers and shortcuts | Medium–Large (each rule needs a visible gameplay effect) |
| **Decode-gated final confrontation** | The boss's later phases only become winnable once key rules are decoded | Medium |
| **Codex UI** | A browsable entries/decoded-rules/mutations surface | Medium |

### Reuse of existing systems

- **Checkpoint store (`src/core/checkpointStore.ts`)** — fragment recovery uses
  the same mini-boss checkpoint moments; the codex payload follows the same
  defensive-parse/injectable pattern.
- **Minerals / power-up levels** — the run economy is unchanged; codex rewards
  are not power, so there is no second power currency to balance.
- **Leaderboard (`src/core/Leaderboard.ts`)** — score continuity unchanged;
  the codex can show a "decode percentage" beside it.
- **Difficulty curves (`src/data/difficulty-curves.csv`)** — a decoded rule can
  apply a **hellscape modifier** to the same curve (e.g. shift the target), so
  campaign variation reuses the sequencer rather than a parallel generator.
- **Mini-boss rewards / boss (`MiniBoss` / §4.3)** — mini-bosses and the boss
  are the fragment sources, and the boss's phases are the codex's payoff; no new
  enemy family is needed.
- **Bot / attract mode** — the bot decodes entries and picks mutations in demo
  mode (see *Gym testability and the bot*).

### Persistence and save model

A sketch `localStorage` payload under GDD §6.6 rules (defensive parse, no
backend):

```jsonc
// ai_hell_codex — defensive parse: corrupt/shape-mismatch/unknown version → null
{
  "version": 1,
  "fragments": ["frag-1", "frag-3", "frag-7"],
  "decodedEntries": [
    { "id": "entry-core-rules", "decodedAt": "2026-10-29" }
  ],
  "unlockedMutations": ["ghost-flank", "dense-asteroids"],
  "discoveredShortcuts": ["level-3-skip"],
  "coreDecodedFraction": 0.35,     // gate for the final confrontation
  "bestScore": 15400
}
```

**Migration note:** version the payload and default safely; a partial codex must
load rather than be discarded, so decoded knowledge is never lost on an upgrade.

### Session shape

- **Target run length:** one deployment ≈ the existing arcade run (≈5 simulated
  minutes), unchanged.
- **Hours-to-win:** roughly **10 hours** to decode enough rules to make the
  final confrontation winnable, plus a longer final confrontation (≈10–15
  minutes).

### UI / scene surface

- A **codex scene** (fragments held, decoded entries, decoded rules, active
  mutations, discovered shortcuts).
- A **fragment-recovered** summary on the game-over screen.
- A **decode-progress** meter on the codex and the final-confrontation gate.
- In-run play reuses `PlayScene`; codex-driven mutations surface through the
  existing difficulty/sequencer seams.

### Gym testability and the bot

- The **codex assembly** (fragment → entry → decoded rule → applied mutation)
  is pure logic and ships in a dedicated `GymCodex` / `GymOuterLoop` scene; every
  **mutation must be observable in a gym** — e.g. a codex-unlocked enemy
  behaviour runs the same shared code in a gym and in the game (gym↔game
  parity), so the mutation is testable without hand-tuning the game.
- **Attract mode:** the bot decodes available entries and picks a mutation
  (seeded RNG), and skips the codex/confrontation-gate screens when nothing
  legal is available — so the demo never stalls.

### Pillar impact

- **Preserves the run-final "no continue, game over is final" pillar (GDD
  §4.6)** while adding a meta — losing a run costs its unbanked power, not the
  codex.
- **Changes the "single final boss" pillar (GDD §3.1/§4.3)** by turning it into a
  **knowledge-gated** encounter: the boss's later phases are only winnable once
  the core's rules are decoded. Rationale: it reinforces the game's own fiction
  (AI rules, a hell generated by a system) and makes mastery the gate rather
  than a gear check. Cost: it changes the boss from a pure reflex test to a
  knowledge test, and every decoded rule must have a visible, fair gameplay
  effect or the codex becomes a wiki chore.

### Effort and risk

- **Size:** medium–high — the codex itself is not huge, but every decoded rule
  needs a real, fair gameplay effect, which is content-heavy and balance-
  sensitive.
- **Failure modes that would make the loop unfun:**
  - **The codex is a chore** — reading entries to progress rather than playing
    to progress.
  - **Mutations make runs unfair or inconsistent** — a decoded modifier that
    breaks balance or makes the campaign unpredictable.
  - **The decode gate feels like a lock, not a skill** — "you cannot win until
    the counter reaches 1.0" rather than "you understand enough to win".

### Minimal first slice

**Three** fragments, **three** codex entries, **one** campaign modifier (a
hellscape modifier applied through the existing sequencer) and a decode gate on
the boss's **third phase**. If "find the fragment, decode the rule, the boss
plays differently and is now beatable" feels like progress, the codex can grow;
if it does not, more entries will not fix it.

### Progression rules

- **Rule 1 — reduced starting kit.** The codex starts **empty**, so the campaign
  starts plain and gains its variety as knowledge arrives; the player meets the
  simplest version of every system before the decoded rules complicate it.
- **Rule 2 — the boss wields it first.** This candidate is the purest form of the
  rule: the boss's phases **are** the demonstration, and each decoded rule
  unlocks the behaviour or weapon the player has just survived. Nothing in the
  codex is available before it has been used against the player.

---

## Candidate D — Hangar War

> Merges Candidate A's map war with Candidate B's hangar progression (producer
> proposal, 2026-10-29). Two outer-loop axes at once. **Implemented and
> shipped** (see *Build status*).

### Build status

**Implemented and shipped on 2026-10-31** by **AH-0MVU3VNJI00066YE**, in the
shipping order this document recommends (B's shape first):

- **Phase A — the hangar slice (Candidate B's MVP), shipped:** the additive
  `🛠 Hangar War` menu entry with `Play Game`/`Continue` unchanged, the versioned
  `ai_hell_hangar_war` store, salvage banking at the existing mini-boss
  checkpoints, the hangar economy and unlock tree, and the hangar screen with
  its deployment/loadout selector. Playable specification: GDD §8.1.
- **Phase B — the first hex ring, shipped:** the hex ring model and seeded
  content generator for **every ring** — the `6 × n` shape is generated, and
  rings 1 and 2 generate from the war seed like every later ring (no authored
  ring table, no CSV seeds, no ring-2 ceiling) — the hex map with known-ahead
  intel, the capture cycle (hex mini-boss, mini-boss-granted discovery,
  defending bot, ring secured), the pure defence resolver and frontier
  aggression clock, the between-sortie defence report rolled into the map,
  attract-mode traversal, and the measured ring timing/playstyle validation.
  Playable specification: GDD §8.2; the seeded generator contract is GDD §8.2
  *The hex ring and ring growth*.
- **The ring-end win/lose gate, shipped (AH-0MVUVL2O2006W4QK):** the *States*
  section's design of record is now the shipped behaviour — securing the ring's
  final hex resolves the AI's **massed hangar assault** from the ring's stored
  numbers, a **repel wins the ring** and opens the next one, and a **fall resets
  the whole campaign**. The map's rolled-in report announces both outcomes;
  the rush line (capstone held, ring not fully held) still opens the next ring
  with no assault. Specification: GDD §8.2.
- **The pre-emptive counter-push, shipped (AH-0MWL7P5T50030229):** a queued
  frontier attack now publishes the **origin** it would launch from and that
  origin's aggression beside the attack's force, rating and margin, so the map
  states the **strike-or-hold trade** before a deployment; a **winning**
  deployment at that natural origin **defuses** the queued attack, while a
  **loss** leaves it intact. It builds on the shipped reinforce half
  (**AH-0MWH48IEG00929GQ**) and fair-origin rule (**AH-0MWH3A87Z005LLOX**), and
  is pure arithmetic over stored ids — no new persisted field and no seeded
  draw. Specification: GDD §8.2; gym parity: `GymHexWar` via
  `setDeploymentWon` (`docs/GYM_PARITY.md`).
- **The hull upgrade-bay reward axis, shipped (parent AH-0MWEUSVJ1007EXJY):**
  a hull may author upgrade bays (`HullRunStats.upgradeBays`); the pure
  `hangarEquipmentCap` rule raises the run equipment cap above the base 6
  (`POWER_UP_SLOT_CAP`) to a clamped total at the 8 (`MAX_EQUIPMENT_SLOTS`)
  ceiling, and the resolved total travels with the deployment as launch data
  (`equipmentCap`). The shipped bay hull is the grant-only `hull-5` **Fitters
  Hull** (one bay, no extra hit points); the special-missions offer wiring
  that rotates the bay hull into the reward pool remains a follow-on under
  **AH-0MVWZYIWX0008C55**. Specification: GDD §8.2.
- **Gym coverage:** `GymHangar` and `GymHexWar` render the same model/renderer
  pairs the game does, with current rows in
  [`docs/GYM_PARITY.md`](./GYM_PARITY.md).

**Ring-end semantics — shipped, not deferred.** The *States* section below is
the design of record and the shipped build now follows it (AH-0MVUVL2O2006W4QK):
the ring is **secured when every hex of the current ring is held**, that final
hex capture triggers the **massed hangar assault** resolved from stored numbers,
and a failed assault is the **hangar-falls lose state** — a full campaign reset
of the hangar and the ring together.

**Post-MVP mitigation backlog (design captured, scheduled separately).** Each
of these adds a choice rather than a chore, and each is out of scope for the
shipped build:

- **Special missions** with special rewards — e.g. a new hull type with extra
  hit points: **AH-0MVWZYIWX0008C55** (shipped; see *Known-ahead intel and
  anti-checklist mitigations*). The hull upgrade bays reward axis is shipped
  too — no longer a post-MVP backlog item (see *Build status*).
- **Upgraded defending bots** with special skills that are more effective
  against certain enemy or boss types: **AH-0MVWZYJ740037EZ1** — **implemented**
  as flat defence skills keyed by the attacker's generated boss identity (see
  *Known-ahead intel and anti-checklist mitigations → Defending-bot skills*).
- **Strengthen a hex's defence** — spend banked salvage on hangar-catalogue
  weapons, hulls and modifiers for the bot defending a held hex:
  **AH-0MWH48IEG00929GQ** — **implemented** (see *Known-ahead intel and
  anti-checklist mitigations → Strengthen a hex's defence*).
- **Hex variety** — per-hex personalities, contracts and ring landmarks:
  **AH-0MVWZYQN8007SXIG** — **implemented** (GDD §8.2 *Hex variety*): the
  seeded generator assigns `personality` (config-tunes plus the bounded set of
  two shared combat mechanics — a projectile-slowing `nebula` and a
  reinforcement-summoning `summoner`), one optional `contract` (bonus banked
  through the existing banking rule, no deadline clock) and one-off ring
  `landmark`s (`cache` = pays out instead of granting) on ordinary hexes, all
  published in the known-ahead intel and
  validated loudly. Each axis passes the anti-checklist test — it adds a
  **choice** (which fight, which optional objective, which set-piece to take
  next) rather than one more box to tick. **Generated content:** every
  generated ring gets one contract and one `cache` on ordinary
  hexes distinct from the weapon, special-mission and each other, and rolls a
  personality per hex from the bounded vocabulary (AH-0MWH4F375000X08G,
  AH-0MWJ4ZDXO007VDJS). No ring authors its own rows; the same seed replays the
  same variety, and the `6 × n` shape and known-ahead intel are untouched.

### Fantasy / pitch

The resistance has exactly one thing left worth defending: **the hangar**. It
sits at the centre of a hex-grid hell with the AI closing in from every side,
and there is no promised planet to escape to — the war is the point, and the
hangar is the home. You push out one ring at a time: take a weak hex, strip its
wreck for **salvage**, kill the boss that guards it and come home with a **new
kind of weapon for the fleet**, then leave a **bot** in the hex to hold it while
you fly the next one. The frontier does not wait: the AI at the border grows
stronger between sorties and takes back what you leave undefended, so every hex
you own is a promise you have to keep. Build the fleet, hold the ring, and the
hangar survives — that is what winning this hell looks like.

### Loop structure

- **Moment-to-moment (seconds):** unchanged — fly, dodge the formations,
  auto-fire, clear waves (GDD §2.3–2.6).
- **Run (a deployment, minutes):** warp into **one hex** and clear it. A hex
  deployment is a normal campaign slice of **exactly one campaign level** whose
  difficulty comes from that hex's **frontier aggression**, ending on that
  level's **mini-boss** (GDD §8.2, AH-0MWBW1B1Z0059CC2); beating the mini-boss
  wins and captures the hex.
- **Meta (hours):** **two progressions running together**:
  1. **The war on the map (Candidate A's axis):** the ring of hexes around the
     hangar, which hexes are held, which hold a **defending bot**, and how
     aggressive the frontier is.
  2. **The range of the fleet (Candidate B's axis):** the **hangar** — hulls,
     starting weapons, loadouts and permanent modifiers bought with salvage.
     The map gives the hangar its **purpose**: a better hull is what lets you
     take a harder hex, and a stronger hull is what you leave behind to hold
     one.
- **The capture cycle:** attack a **weak** neighbouring hex → collect salvage →
  defeat its **boss** → receive a **new kind of power-up or weapon** into the
  hangar → **leave a bot** (flying a hull of yours) in the hex, where it attempts
  to **defend** it.
- **What carries between runs — explicitly:** **both axes**. From B: **banked
  salvage**, unlocked **hulls / starting weapons / modifiers**, the **bought
  permanent weapon levels** (the hangar's buy-to-upgrade path) and the active
  loadout. From A: the **ring state** — which hexes are held, which hull plus bot
  defends each, each hex's **frontier aggression**, and the **ring depth**. A run's
  temporary in-run loadout still dies with the ship (middle-loop semantics
  unchanged), and — unlike B — the **ship that flew a hex battle is a
  one-battle consumable** (parent AH-0MWL5PAP2001XYYF): its hull and the active
  starting weapons and modifiers are spent on **win or loss**, while its bought
  permanent levels are **retained** — a battle spends **ownership only**, so a
  normal-price re-purchase restores the retained level — and every un-flown
  owned item and the free starter kit survive. The hangar itself and the ring
  still never do.

### States

- **Win (per ring):** every hex of the current ring is held and the AI's massed
  counter-attack on the hangar — resolved algorithmically from the ring's stored
  numbers when the final hex is captured — is **repelled**. A repel (including a
  tie, because a tie holds the line) means the hangar is safe and the ring is
  yours. The next ring then opens, so a "win" is the campaign's milestone, not
  its end. The **rush** line (the ring's capstone held while hexes remain
  unheld) opens the next ring with no assault, because the ring was never
  secured.
- **Lose:** the **hangar falls** — the ring's final hex is taken and the massed
  assault **beats** the hangar's stored defence. The consequence is a **full
  campaign reset**: the hangar (hulls, weapons, modifiers, banked salvage and
  cores) and the ring hexes are wiped together and a fresh deterministic
  campaign seed is issued, preserving only the best score. Losing a **run** or
  a **hex battle** never does this: the run's unbanked salvage is forfeit, the
  ship that flew is spent (parent AH-0MWL5PAP2001XYYF), a hex the frontier
  retakes is lost, but the hangar's other owned items and the rest of the ring
  survive (Candidate B's rule, preserved).
- **Partial progress:** a bad run still banks salvage from the checkpoints it
  reached, still **lowers that hex's aggression** (you killed defenders), and
  still leaves a bot defending what is already held. The shipped rule is exact:
  a lost sortie caps the hex it attacked at `max(0, attackTimeAggression − 1)`
  for the following tick — never below the campaign-level floor `0`, because a
  hex already at `0` cannot be weakened — and the landing map announces it as
  `HEX WEAKENED: <hex> AGG <from> → <to>`. The lost point is then **moved, not
  lost** (AH-0MXCHFD8W008IS7A): it goes onto the unheld enemy hex with the most
  edges bordering player-held hexes (ties by highest aggression, then ascending
  hex id, through the shared `selectReinforcedHex` helper — exactly one point,
  no RNG draw and no wall clock), and the map announces it beside the weakening
  as `HEX REINFORCED: <hex> AGG <from> → <to>`. The transfer fires only when
  the failure actually removed a point, so a one-point loss above the floor
  conserves the ring's total; an attacked hex already at the floor `0` still
  reinforces the receiver (that tick's ring total rises by one). A hex the
  clock already took to or below its cap above the floor loses nothing and
  transfers nothing; a raised hex is capped by more than one point, so the
  fixed one-point transfer leaves the ring `removed − 1` below the budget, and
  the next redistribution restores the ring's strength-derived budget. It is a
  next-tick
  reading, not persisted attrition — a won deployment, a notional attack, an
  abandoned run and no eligible receiver all carry no transfer.
- **Regression is possible and intended:** the frontier can **retake** a hex
  between runs, unless the player goes to the attacking neighbour and defeats
  it. Progress can therefore go backwards — the risk the ring creates — but the
  hangar never does.
- **Strategic AI targeting:** which held hex the AI's telegraphed wave attacks
  is a strategic choice, not a uniform draw (AH-0MXCHFD8W008IS7A, producer
  clarification 2026-12-14). The shared `rankAttackTargets` helper orders the
  attackable held hexes by **fewest edges bordering other player-held hexes
  first**, then the **weakest defending bot** (lowest stored `defenceRating`),
  then **ascending hex id** — pure arithmetic with no RNG draw and no wall
  clock, so the seeded stream and every replay are unchanged and the game and
  the `GymHexWar` harness double pick the same target.

### New systems required

| System | What it does | Rough size |
|--------|--------------|-----------|
| **Hangar (Candidate B)** | Salvage spend; the two-panel **plan → equip → upgrade** model: buy a weapon/power-up **plan** once (minerals + cores, includes its first build), **equip/build** a plan-owned weapon for each sortie at **50 % of the plan's mineral price**, and **upgrade** the plan permanently with minerals only; unlock tree (hulls, modifiers, power-ups) and active loadout | Medium |
| **Salvage banking (Candidate B)** | Convert run rewards to a persistent balance at checkpoint moments; unbanked is lost on death | Small–Medium |
| **Hex ring map** | A hex grid whose first **ring** (6 hexes) surrounds the hangar; ring-by-ring growth for later expansions | Small–Medium — data + a map screen + a ring generator |
| **Frontier aggression clock** | Each between-run tick **redistributes** the ring's aggression inside a budget sized from the player's fleet (a rise on one hex is paid for by a fall on another), guarantees at least one beatable hex, and lets the AI **attack a held hex**, retaking it unless the player defeats the attacking neighbour first. Targets are chosen **strategically** (`rankAttackTargets`, AH-0MXCHFD8W008IS7A): fewest player-held borders first, then the weakest defending bot, then ascending hex id (no RNG draw). A lost sortie also **weakens the hex it attacked** — the failed-attack weakening caps it at `max(0, attackTimeAggression − 1)` for the following tick, never below the floor `0` — and **moves the lost point onto the unheld enemy hex with the most edges bordering player-held hexes** (ties by highest aggression then ascending id, exactly one point, no RNG), announced as `HEX REINFORCED: <hex> AGG <from> → <to>` | Small–Medium — a deterministic per-tick rule over the pure strength/budget resolvers |
| **Defending bot assignment** | Leave a hull plus a **bot** in a hex; its **defence rating** carries the run's permanent upgrades at capture time — the hull rating plus the snapshot's contribution under the one formula `3 × armour + 2 × firepower + 2 × systems` (shipped weights) — never from a live battle | Small |
| **Algorithmic defence resolution** | A taken hex falls or holds by comparing stored numbers (defender rating vs. attacking force × aggression) — **no simulated battle** | Small — a pure resolver |
| **Ring-end hangar assault** | Capturing a ring's final hex resolves the AI's massed counter-attack from stored numbers (held-ring defender sum vs. the ring's aggression mass scaled by the same multiplier and jitter); a repel wins the ring, a fall resets the campaign — **no simulated battle** | Small — a second pure resolver over the same stored numbers |
| **Hex deployment + mini-boss** | Reuse the run for exactly one campaign level, with the hex's aggression selecting the difficulty curve and that level's wave-5 mini-boss at the end (mini-boss victory = capture) | Small |
| **Mini-boss-granted weapon discovery** | The hex mini-boss demonstrates the hex's new weapon/power-up (body colour + its catalogue opening volley); defeating it adds the entry to the hangar tree | Small–Medium |

> **Design of record — the rating carries the run's upgrades (AH-0MWH42DWQ004SAOJ).**
> Intake assumption A4 stated that a defending bot's rating derives from the
> hull's hangar upgrades **only**; shipped behaviour supersedes it — a captured
> hex's defending bot keeps the run's permanent weapon levels, permanent
> power-up levels and owned consumable charges from the victory moment,
> converted through GDD §8.1's one mapping table into armour/firepower/systems
> and added to the hull rating (`hull rating + 3 × armour + 2 × firepower +
> 2 × systems`). The frontier aggression budget is **unchanged** (producer
> decision Q3 = A), so defence simply gets easier — an **accepted consequence**, not a bug.

> **Design of record — the hangar is the permanent-upgrade source (AH-0MWHW4ALS0039JFU).**
> An already-owned **level-bearing weapon** can be bought up one permanent level
> at a time with banked **minerals only** (`costToUpgrade`/`buyUpgrade` in
> `src/core/hangarWar/hangarEconomy.ts`; GDD §8.2 *Buying permanent levels*) —
> an upgrade never spends cores, which stay the price of the build's
> first-acquisition purchases.
> This is the fleet's **persistent** upgrade path and it is distinct from the
> run's **in-run** pickup/hold-full path, whose permanent component dies with
> the ship. Two producer decisions fix the rule: the ceiling is the **one
> shared `MAX_PERMANENT_LEVEL`** (`5`; **Q1 = (a)**) read by both the hangar
> economy and the run-path level-up offer, and **only level-bearing kinds**
> are upgradeable (**Q2 = (a)**) — a consumable's charge pool and the
> field-pickup-only kind carry no permanent level and are refused
> `non-upgradeable`. A captured defender inherits the bought levels at
> **capture time** through the shared capture path (AH-0MWH42DWQ004SAOJ), and
> no capture-side change is needed. **Power-ups are bought from the unlock tree
> (AH-0MWKT12BT001106T, producer Q1 = (b), Q2 = (ii), Q3 = (1)).** The unlock
> tree therefore has **four kinds** — hull, weapon, modifier and power-up — and
> a power-up's ownership is an **explicit owned set
> (`hangar.unlockedPowerUps`)**, mirroring `hangar.unlockedWeapons`. Buying a
> power-up spends its two-currency price, records the id in that set and seeds
> its `hangar.powerUpLevels` row at **level 1** in one payload write, so the
> buy-to-upgrade rule (ownership read from the set, with a persisted level row
> still implying ownership) can price the next level toward the shared
> `MAX_PERMANENT_LEVEL` exactly as it does for a weapon. Only level-bearing
> kinds are sold; the hex boss still grants hulls/weapons/modifiers only (the
> hex-grant and run-carry-over routes were deliberately not taken).

### Held-hex income — the per-tick economy rule

The between-run economy stays **algorithmic over stored numbers**, exactly as
Candidate A's *Stationed-ship mineral accrual* requires ("a per-tick arithmetic
rule over the region's holdings"): every between-sortie frontier tick pays the
player for the hexes they still **hold**:

```
hexIncome = Σ over ring.hexes where held: 20 × that hex's aggression
```

(AH-0MWL8CDGN005878A.) The payout is read from the ring **after** the tick's
redistribution and attacks, so a hex lost that tick pays nothing, and it banks
into the same `hangar.bankedMinerals` balance as checkpoint salvage and the fixed
win bonus — the third persistent-mineral source. It is a single pure function
(`hexIncome`, called at the end of `runFrontierTick`) with **no simulated
economy, no wall clock and no new RNG draw**, so a replay reproduces it exactly
and no new persisted field is needed (it derives from the already-stored `held`
and `aggression`). The landing map announces a non-zero payout as
`HEX INCOME BANKED: +N MINERALS` beside the win bonus. **`20 × aggression` is a
balance knob**: at `20` a fully held ring pays `20 ×` the sum of its stored
aggressions each tick (the generated ring for that seed's own total, never a
fixed authored constant), well above the win bonus and the measured
~24-minerals-per-deployment anchor, so
retuning it (a one-line change) is a separate balance follow-up.

### Reuse of existing systems

- **Checkpoint store (`src/core/checkpointStore.ts`)** — one payload holds the
  hangar (B) and the ring state (A), following the existing defensive-parse /
  injectable-store pattern; a defending hull's permanent levels are exactly the
  fields a checkpoint already persists.
- **Minerals / power-up levels** — the run economy is untouched; salvage is its
  persistent echo, banked at the existing checkpoint moments.
- **Leaderboard (`src/core/Leaderboard.ts`)** — per-run score is unchanged; the
  hangar can show the best-held-ring and best-score line.
- **Difficulty curves (`src/data/difficulty-curves.csv`)** — a hex's frontier
  aggression selects/perturbs the same curve, so hex difficulty needs no second
  scaling system.
- **Mini-boss rewards (`MiniBoss`, §4.4.4)** — the hex mini-boss's
  spin-the-wheel upgrade reward is the discovery channel (Rule 2) as well as the
  extraction point; on a winning deployment it is presented over the paused map
  (the map itself carries the between-sortie report), so no separate report
  screen stands between the win and the reward.
- **Bot / attract mode** — the survival-first `decideBotIntent` heuristic
  supplies the **defender's rating** (it is never flown live in defence, so a
  defence cannot stall a demo), and it traverses the hangar/hex screens.

### Persistence and save model

A sketch `localStorage` payload under GDD §6.6 rules (defensive parse, no
backend). Both axes live in **one** key so a defence result can never be written
without the hangar state it depends on:

```jsonc
// ai_hell_hangar_war — corrupt/shape-mismatch/unknown version → null
{
  "version": 1,
  "seed": 123456789,               // deterministic resolution, replayable
  "hangar": {
    "bankedMinerals": 240,
    "bankedCores": 3,
    "unlockedHulls": ["hull-1", "hull-2"],
    "unlockedWeapons": ["spread", "waveLaser"],   // waveLaser granted by beating its boss
    "ownedModifiers": ["extra-life"],
    "activeHull": "hull-1",
    "activeLoadout": { "startingWeapons": ["spread"], "modifiers": [] }
  },
  "ring": {
    "ringIndex": 1,                // MVP = 1 ring; later rings append
    "hexes": [
      {
        "id": "hex-1",
        "q": 1, "r": 0,          // axial hex coordinates
        "held": true,
        "aggression": 2,          // frontier pressure, rises between runs
        "defender": {             // or null when unheld
          "hullId": "hull-1",
          "defenceRating": 7,     // hull rating + the run's permanent-upgrade contribution at capture, not a battle
          "bankedMinerals": 12
        },
        "bossDefeated": true,
        "grantedWeapon": "waveLaser"
      }
    ]
  },
  "pendingAttacks": [ { "hexId": "hex-1", "force": 9 } ],  // resolved next sortie
  "bestScore": 18200
}
```

**Migration note:** version the payload and default unknown/missing fields
safely — an older hangar-only save must load as "hangar at its last valid state,
empty ring", and a partial ring must never be discarded. A future backend can
replace storage behind the same injectable interface (§6.6).

### Session shape

- **Target run length:** one hex deployment ≈ the existing arcade run (≈5
  simulated minutes), unchanged — the hangar and the ring are outside the run.
- **Hours-to-win — an evening per ring, not a grind.** The budget is authored at
  the unit a player actually experiences: **5–15 minutes per hex deployment**.
  A whole ring derives from its hex count (**6 × *n***), so the **one-ring MVP
  (6 hexes) targets 30–90 minutes** for a semi-skilled player — six
  5–15-minute deployments plus build/salvage time on the hangar and the cost of
  a few lost attempts — and **ring 2 (12 hexes) lands at 60–180 minutes**.
  Measured with the ring-timing harness on the shipped one-level **five-wave
  sortie** (a captured hex's grant owned from the next deployment, ring 1's
  grants entering ring 2; AH-0MW9QA2YC009PSF5), each ring's deployments ramp in
  aggression as the ring's hexes are captured and the no-fire levels 1–3 play
  as authored. The ring-2 grind is **57.8 minutes** — 24.3 of measured
  deployments, 24 between sorties, 9.5 of modelled retries (the seven lost
  attempts replaying their own measured length) and 0.0 of re-capture
  (24.3 + 24 + 9.5 + 0.0 = 57.8) — so ring 2 reads **within-tolerance** of its
  derived 60–180 window, 2.2 min below its floor (inside the 12-minute
  tolerance), with its rebalancing
  ruling live on AH-0MWFDQCFV007BZE5; ring 1
  measures **39.4 minutes** (16.75 of measured deployments + 12 between sorties
  + 10.68 of modelled retries + 0.0 of re-capture) and sits **in-window** of the
  derived 30–90 window, 9.4 minutes above its floor (AH-0MWFDQ9EY004NO4X). The
  arena modelling the hex strength/weakness charge (AH-0MXHFY230007CTR8) moved
  the pair from 33.1/60.2 to 38.8/55.8, retiring the edge clearance term
  (AH-0MXROBAX0002NNT0) moved them to 39.3/51.1, the producer-approved Quake/Arc
  AOE radius increase (AH-0MXTO6GDK003K79Y) re-measured them to 39.3/57.3, and
  judging bounded hazards on their raw route (AH-0MXROBKRU0035UDM) moved them to
  these figures. The
  pair was re-measured when the review follow-up retuned the competent bot's
  mineral eagerness after the on-route diversion bonus changed its pickup
  routing (AH-0MXLSW8A6009B3KE), after the F6 one-per-category
  hold-full guarantee landed (AH-0MXF0K6XG008WR7Z), following the area weapons
  Quake and Depth Charge joining the drop pool (F3, AH-0MXF0K0ND0049VAG; F4,
  AH-0MXF0K194003R5CD) and the opportunistic-collection change that moved the
  competent bot's default decisions (AH-0MWXMI93200916Z7). Both figures were lifted by the game-faithful
  kill-drop mineral economy in the harness (AH-0MWT5CRJ600382MS: the arena now
  pays salvage for every wreck instead of a fixed 18-point field) and again by
  hostile mineral **absorption** (AH-0MWT5CSF8003CFQF: a wreck re-drops the
  minerals its killer swallowed); the older fixed-field measurement was
  22.6 / 51.7 minutes.
  Ring *n* holds **6 × *n* hexes**, so every later ring takes progressively
  longer: the campaign is deliberately **extendable rather than finite**, and the
  growth comes from ring size rather than from repeating one fixed tune.

### Playstyles supported

The loop must reward different ways of playing rather than one correct route:

- **The strategist.** Bosses, their strengths and weaknesses, and the weapon each
  hex grants are **known ahead** of a deployment (see *Known-ahead intel and
  anti-checklist mitigations*), so the player can plan "take that hex → I get the
  weapon that counters the boss threatening my home hex" instead of learning the
  map by losing to it. The intel is **mechanically load-bearing**
  (AH-0MWL5376H001WJFZ): a weakness weapon lands **2 hit points per connected
  shot**, a strength weapon **1 per two shots** (resisted, never immune), neutral
  1 — resolved once per hex and applied at the shared player-damage seam, with
  the hex panel, the loadout selector and the in-run feedback sharing one glyph
  vocabulary (`▲ EFFECTIVE` / `▼ RESISTED`).
- **The grinder.** Five of the six hexes grant strength — salvage, hull
  upgrades, better bots — so grinding the weaker hexes first makes the ring's
  hard hex safer. A player can spend as long as they like growing the fleet
  before committing to the push.
- **The completer.** Every hex has a boss, but **only one of the six holds the
  ring's new weapon — and that is the hardest hex in the ring.** A completer
  takes it early and pushes straight into the next ring (faster, but risking
  losses and an under-defended rear), or secures the entire ring first (slower,
  safer).
- **The rusher.** Pushing into the next ring with the current one only partly
  held is legal and is the aggressive line: the frontier keeps pressuring the
  hexes left behind, so speed is bought with risk.

No style is strictly dominant — the aggressive line is **faster but riskier** and
slow grinding is **safer but slower**, which is the intended trade (the 5–15
minute per-hex budget — derived ring windows 30–90 / 60–180 — is where that
trade has to stay live; see *Effort and risk*).

### UI / scene surface

- A **hex ring map screen**: the hangar at the centre, the ring around it,
  each hex showing held/unheld and its aggression on the tile (a readable
  `AGG n` badge), with the full detail — boss, strengths/weaknesses, granted
  weapon, defending hull and any pending attack — in a panel for the
  **focused hex** (AH-0MW3VG6WJ004HRI9).
- The **hangar screen** (Candidate B's unlock tree) reachable from the map, so
  "what I own" and "what I hold" sit one click apart.
- A **deployment / hull-and-loadout selector** on the way into a hex — the
  **target-aware config screen** that sits between map and battle, so a hex is
  reached through `map → config → deployment`: activating an unheld hex opens
  the screen pre-targeted at it, its `TARGET INTEL` block names the target
  boss and its generated strengths/weaknesses, and its `▶ DEPLOY` row launches
  at that same hex (AH-0MWMT4S5U001EGDF, AH-0MWMT4STK001PSK4).
- A **between-sortie defence report, rolled into the hex ring map** (no
  separate screen): the map draws a **red `PAST` attack arrow** per resolved
  attack and a **green `INCOMING` attack arrow** per queued attack on a held
  hex (with a redundant non-colour glyph and a `CONTROLS` key), each carrying
  its own numbers in a hover tooltip — never a `PENDING ATTACK:` text block in
  the detail panel. The frontier tick **telegraphs** the attacks it opens by
  queuing them into `pendingAttacks`, so the green arrows are a real
  pre-deployment threat (the wave grows with the player's held hexes and the
  attack chance is raised) plus a **left-hand attack panel** with
  that resolved attack's numbers — which hexes were attacked, which held,
  which fell, and what it would take to retake them — from the
  frontier-tick record the finished deployment hands over (AH-0MXCHSUB60010V8J).
- A **post-battle results dialog** over the paused map on every deployment
  landing (parent AH-0MWMFGXD6005WTMN): it names the outcome in sentence case
  (`Victory`/`Defeat`) and the run's final score and, on a victory, itemises
  every reward that was **actually paid** — salvage banked, the technology
  recovered, any special-mission reward, any contract and/or cache bonus and
  the banked win bonus, each only when paid; on a defeat it summarises only the
  target hex boss's generated **strengths and weaknesses** (the unclaimed grant
  and forfeited salvage rows were removed). The single
  source of the dialog text is the pure builder `buildSortieResultView`
  (`src/core/hangarWar/sortieResult.ts`) and the overlay that draws it is
  `HexCombatResultScene` (launch → pause → `onDismiss` → resume, the shipped
  `MineralChoiceScene` contract): no scene derives a reward or a weakness. One
  confirm dismisses it, the attract traversal auto-dismisses it after the
  shared dwell, and the thin run result / banked win-bonus lines are folded
  into it on a deployment landing (parent assumption A1).
- In-run play reuses `PlayScene` and every existing in-run screen unchanged.

### Gym testability and the bot

- **Pure logic in gyms:** the hangar economy, the **hex defence resolver** and
  the frontier clock are pure functions and ship in a dedicated `GymHangar` /
  `GymHexWar` scene, so `take hex → leave bot → AI attacks → hex holds or falls`
  is exercised end to end without a browser boot.
- **Parity:** a boss-granted weapon or hull is a config variant on the shared
  player weapon/boss paths, so it must run the **same code** in a gym
  (`GymFodderEnemies` / `GymBoss`) and in the game (AGENTS.md gym↔game parity).
- **Attract mode:** the bot traverses or skips every new screen — on the map it
  auto-picks the **weakest** adjacent hex and, after a sortie, lands back on the
  map where the rolled-in report (arrows plus the left-hand attack panel) is
  read in place; in the hangar it auto-buys the cheapest useful unlock (seeded).
  There is no report step to auto-advance because there is no report screen,
  and the post-battle **results dialog** auto-confirms after the shared dwell,
  so the traversal cannot stall on it either.
  Because defence is **resolved algorithmically**, there is no live defence
  battle for the demo to stall in — the defending bot never needs to be flown.

### Pillar impact

- **Changes "no continue, game over is final" (GDD §4.6) at campaign level.** As
  with B, a lost **run** is still final (its unbanked salvage gone), and a
  completed hex battle now spends the ship it flew (parent
  AH-0MWL5PAP2001XYYF) while the rest of the hangar and the ring persist.
  **Additional cost unique to D:** hexes can be
  *lost* between runs, so the campaign can move backwards — a deliberate,
  legible stake rather than an accident.
- **Changes the "single final boss" pillar (GDD §3.1/§4.3).** Each hex ends on
  its **wave-5 mini-boss** (one campaign level per deployment, played as a
  five-wave sortie) and the ring ends
  on the hangar assault, so the boss encounter becomes a recurring milestone
  rather than a single terminus. Cost: the Central AI needs a
  campaign-role decision (recurring mini-boss vs. the assault's spearhead), and
  "one clean boss" is no longer the shape of the game.
- **Preserves "code-first, no backend"** — everything resolves locally and
  deterministically from seeded numbers.

### Effort and risk

- **Size:** **medium–large** — Candidate B's systems plus a *small* ring layer
  (map, frontier clock, defence resolver, discovery grants). Because hex defence
  and mineral accrual are **algorithmic** rather than simulated, this is
  materially cheaper than Candidate A while giving its war a reason to exist.
- **Failure modes that would make the loop unfun:**
  - **The frontier treadmill** — the AI retakes hexes faster than a casual
    player can hold them, so the map feels like a losing chore. Mitigation: a
    frontier tick the player can always answer (attack the neighbour), and
    aggression that is sized from the player's own fleet, redistributed around
    the ring, and always leaves a beatable hex the rolled-in report makes
    legible.
  - **Opaque defence** — a hex falls and the player cannot see why. Mitigation:
    show the numbers (defender rating vs. attacking force) in the map's attack
    panel, where the tick's arrows already point at the attack.
  - **Two progressions, twice the bookkeeping** — hangar plus ring becomes
    admin. Mitigation: one screen holds both, and the hangar is one click from
    the map.
  - **Power creep** — a large fleet trivialises every hex. Mitigation: the ring
    grows in difficulty with ring depth, and each boss-granted weapon arrives
    only after it has been beaten.
  - **The ring is a checklist** — six identical hexes are six chores, and a
    chore is not a war. Mitigation is **active, not cosmetic**: each hex
    publishes its boss, that boss's **strengths and weaknesses**, its aggression
    and the **exact weapon or upgrade it grants**, so the ring is a set of
    **strategic choices** made before a life is spent; the single weapon hex is
    the hardest in the ring, so one capture is materially different. The first
    post-MVP answer — a **special mission paying a special reward** — is now
    **shipped** (AH-0MVWZYIWX0008C55, recorded below); the remaining post-MVP
    content (upgraded bots with special skills and the other ideas) is still
    design only and recorded in *Known-ahead intel and anti-checklist
    mitigations*.
  - **One playstyle dominating** — if rushing is always right, grinding is
    busywork; if grinding is always right, the aggressive line is a trap. The
    ring timing budget exists to keep both lines alive, and the choice of when to
    take the weapon hex is the lever.

### Known-ahead intel and anti-checklist mitigations

The ring's biggest design risk is that it reads as a **checklist**: six identical
hexes are six chores. The armoury against that is **information first**, then
content.

**MVP — make the choice informed (in scope).** Before committing to a deployment
the player can see, for every hex: which **boss** holds it, what that boss is
**strong and weak against**, the **aggression** it is defended at, and exactly
**which weapon or upgrade it grants** — rendered readably in the map's detail
panel for the focused hex, with the tile itself carrying only the aggression
badge (AH-0MW3VG6WJ004HRI9). The ring stops being a queue and becomes a
set of **strategic weapon grants** — "I need the weapon that is strong against
the boss threatening my home hex, so I take *that* hex next" is a plan the player
can form before spending a life — and the one-weapon hex becomes a real decision
rather than a surprise.

**Shipped tempo choice — the pre-emptive counter-push (AH-0MWL7P5T50030229).**
The same information-first armoury now publishes the **origin** of a queued
frontier attack and the **strike-or-hold trade** over the same salvage: strike
the attacker at its aggression, or hold and absorb the attack. It adds a real
choice about *when* to spend a sortie, not another box to tick — exactly the
anti-checklist test. Specification: GDD §8.2.

The intel is repeated where the player commits. The **target-aware config
screen** sits between the map and the battle (`map → config → deployment`): it
publishes the chosen hex's boss and its generated strengths/weaknesses as a
`TARGET INTEL` block and marks each weapon row `▲ EFFECTIVE` or `▼ RESISTED`
against that boss, **display only** — the mechanical matchup is
AH-0MWL5376H001WJFZ's, never a second combat rule. Because the screen is the one
shared model the game and `GymHangar` render (the gym read-only), the marks can
never drift between them (AH-0MWMT4STK001PSK4). The mark's colour and backing
tint follow the row's **own available action** (AH-0MWOQSV7P002IC5Y): a `buyable`
purchase row, an `upgradable` upgrade row and every `LOADOUT` weapon are
highlighted, while a row the player cannot act on now (`NEED … min`, `RING n`,
`MAX`) keeps its `▲`/`▼` tag and price/shortfall but renders as an ordinary row —
so the intel never promises a purchase the player cannot make.

**Every listed counter is buyable or fieldable at that ring**
(AH-0MXC4LAS70023RD3). The generated `strengths`/`weaknesses` names are
constrained to the weapons available to the player at the hex's ring — the
always-mounted `cannon`, or a purchasable weapon unlocked at or below that ring
(derived from the shop catalogue, never a second weapon list) — and the rule is
validated at load (`matchup-weapon-not-available`), so a `WEAKNESSES:` line is
a real route to beating the hex rather than a ring-gated weapon the player
cannot buy yet.

Going **beyond** strategic weapon grants is **out of scope for the MVP**. The
ideas below are recorded so the loop has room to grow; one mitigation
(**defending-bot skills**, AH-0MVWZYJ740037EZ1) has since been **implemented** as
a post-MVP addition, the rest remain **design only**:

- **Special missions — SHIPPED (AH-0MVWZYIWX0008C55).** A special-mission hex
  generated in every ring (`isSpecialMission` on `HexRingDefinition`) whose
  ordinary one-level capture pays a **special reward** instead of salvage —
  a catalogue hull drawn deterministically from the generator's non-starter
  hull pool, granted through `resolveHexGrant` into the hangar's owned set.
  The pool includes `hull-3` **Juggernaut Hull** with **extra hit points**
  (`5` starting lives, defence `15`, also purchasable at ring 2) and `hull-4`
  **Vanguard Hull** — **4 starting lives**, `baseDefence` **3**, also added by
  AH-0MWJ51KUS005WQK6 — a survivability step over the Scrap Hull that stays
  below the Bulwark. `hull-4` is **grant-only**: its ring gate is beyond every
  reachable ring, so `canBuy` always reports `gated` and the special mission is
  its only source. The offer **rotates between sorties**
  through the shared seeded RNG (`specialMissionOfferFor`, deterministic for the
  payload seed) over the **current ring's** uncaptured specials, and is **known
  ahead**: the map's detail panel publishes the reward — hull, description,
  extra lives — before the player commits a life, with a short `★ SPECIAL` tag
  on the tile. The **hull upgrade bays** reward axis is **shipped** (parent
  AH-0MWEUSVJ1007EXJY): the grant-only `hull-5` **Fitters Hull** authors one
  `upgradeBays` slot above the base 6 (`POWER_UP_SLOT_CAP`), clamped to the 8
  (`MAX_EQUIPMENT_SLOTS`) ceiling by the pure `hangarEquipmentCap` rule and
  carried as the deployment's `equipmentCap` launch data; the special-missions
  offer wiring that rotates the bay hull into the reward pool remains a
  follow-on under AH-0MVWZYIWX0008C55. Gym coverage: `GymHexWar` +
  `GymHangar` (`docs/GYM_PARITY.md`), specification in GDD §8.2 § *Special
  missions*.
- **Upgraded bots with special skills.** Defending bots that are **more effective
  against certain enemy or boss types** — an anti-swarm bot, an anti-armour bot,
  a bot that repairs a neighbour's defence rating — so what the player leaves
  behind is a composition decision, not a number. **Partly implemented
  (AH-0MVWZYJ740037EZ1):** the *matching-boss* half ships as **flat defence
  skills** keyed by the attacking neighbour's generated boss identity, granted by
  the hull flown and/or a purchased modifier (see *Defending-bot skills* below).
  The cross-hex "repairs a neighbour's defence rating" idea remains **design
  only** — deliberately deferred, because it would break the resolver's per-hex
  purity.
- **Hex personalities.** Per-hex environmental or enemy twists (a nebula that
  slows projectiles, a boss that summons reinforcements) so no two captures play
  the same.
- **Contracts and bounties.** Posted objectives with a deadline in frontier
  ticks, giving the map its own rhythm between runs.
- **Ring landmarks.** One-off set-piece hexes per ring (a cache hex that pays
  out instead of granting a weapon). Every hex is held on its first successful
  capture (AH-0MY058T11009BCYE).

Every idea above is judged by the same test as the loop itself: does it give the
player a **choice** — what to take, what to leave, what to risk — rather than one
more box to tick?

### Defending-bot skills (post-MVP, implemented — AH-0MVWZYJ740037EZ1)

The first mitigation was **built**, not just recorded, because it is the one that
turns the defender from a number into a decision. It is **design of record** in
GDD §8.2 (*Defending-bot skills*) and in the resolver's module docs
(`src/core/hangarWar/hexDefence.ts`); the essential rules:

- **A skill is a flat rating bonus against one boss type.** `DefenceSkill` is
  `{ id, name, bossType, bonus }`, stored data on the defender
  (`HexDefender.skills`), never a rule the resolver consults a table for.
- **The type is already generated.** `bossType` is the attacking neighbour
  hex's generated `boss` (the seed-aware `ringDefinitionsFor` source) — the
  same identity the map's known-ahead intel shows — so no new enemy taxonomy
  exists, and an attack from an origin with no ring definition resolves
  **unmodified**.
- **A non-matching attack is byte-for-byte the old behaviour.** The bonus is
  added to the effective rating *before* `effectiveRating ≥ attackStrength`; a
  tie still holds. The resolver publishes the stored rating and the effective one
  side by side, so the defence report shows the skill, its bonus and the numbers
  it decided.
- **Two skill sources may coexist on one defender**: the hull flown
  (`HullDefinition.skill`) and/or a purchased modifier (a `ModifierEffect` of
  kind `defence-skill`).
- **Determinism is untouched.** Skills are numbers in the rating arithmetic and
  never draw from the seeded jitter stream, so the same payload/seed/tick replays
  every hold and fall.
- **Deferred, recorded not built:** the cross-hex "repairs a neighbour's defence
  rating" skill. It would make one hex's resolution depend on another's, which is
  exactly the per-hex purity the algorithmic resolver is built on.

The parity surface is unchanged: `GymHexWar` leaves a bot **with** its skills and
resolves/renders through the shipped `runFrontierTick` / `resolveDefence` /
`buildDefenceReport` code, so the gym shows the numbers the game shows.

### Strengthen a hex's defence (post-MVP, implemented — AH-0MWH48IEG00929GQ)

The second mitigation turns banked salvage into a real commitment: a held hex's
defender can be **upgraded** from the hangar catalogue. Design of record for the
shipped build:

- **One action, one screen.** The held hex's `HIGHLIGHT HEX` detail panel shows
  an `UPGRADE DEFENCES` action (an unheld hex never does; the read-only
  `GymHexWar` render passes no handlers, so it offers nothing). Activating it
  opens `BotUpgradeScene`, a hangar-screen-style surface whose pure model and one
  renderer live in `src/scenes/hangarWar/botUpgradeScreen.ts` — the same
  model/renderer split as the hangar screen.
- **One layout, one registry.** The screen looks like the hangar screen
  (AH-0MXNPC4MD004OS5S): a centred title / banked-salvage / hex-context
  masthead above the hangar's own three-column rects, built from the single
  `BOT_UPGRADE_SECTION_RECTS` table (mirroring `HANGAR_SECTION_RECTS`) and
  published through `buildBotUpgradeSections` as the `sections` registry —
  `HEX INTEL` (the bot hull/slot line and defence rating) above the scrollable
  `SEND AN UPGRADE` catalogue on the left, the `OPTION DETAIL` panel for the
  focused row in the centre, the **read-only** `SHIP LOADOUT` panel on the
  right (the equipped bot's hull, carried weapons and power-ups with levels,
  skills and slot usage — no new technology can be bought and nothing can be
  equipped there) and the fixed `ACTIONS` block (the `◀ HEX MAP` row, the hint
  and the purchase message). Every frame, heading size and body band comes from
  the shared `sectionPanel.ts` helpers, so no screen-local layout and no second
  renderer exists (AH-0MXGI0S79008N6ZO).
- **One pure fit rule.** `src/core/hangarWar/botUpgrade.ts` answers, per catalogue
  entry and per defender: `upgrade-existing` (the bot already carries the weapon
  → raise its level), `add-to-empty-slot` (a weapon kind it does not carry →
  offered **only** when a free permanent slot exists), `re-hull` (a hull entry
  swaps `hullId`, keeping the loadout), `train` (a `defence-skill` modifier adds
  the skill), or a disabled reason (`not-sendable`, `gated`, `slot-full`,
  `capped`, `already-equipped`, `unaffordable`). The bot's slot occupancy is
  **derived** from its stored permanent kinds against the shared
  `POWER_UP_SLOT_CAP`; no second counter or fit copy exists.
- **One scroll window.** The `SEND AN UPGRADE` panel is a fixed-height viewport:
  a catalogue longer than the panel scrolls, and the keyboard (focus following)
  and the pointer (`▲ MORE` / `▼ MORE`) drive the **same** offset through the
  shipped hangar window rule (`hangarWindowMax` and friends, wrapped as
  `botUpgradeWindowMax` / `botUpgradeScrollForFocus` / `botUpgradeRowVisible`) —
  no row is unreachable and the `◀ HEX MAP` footer never scrolls away
  (AH-0MXGI0QGL0079Y47).
- **One detail panel.** The focused row — by keyboard or pointer — fills
  `OPTION DETAIL` from the pure `buildBotUpgradeDetail`: name, kind,
  description, the `currentLevel → nextLevel` step, price and the core's fit
  verdict or refusal reason verbatim; with nothing focused the panel shows the
  documented `DEFENCE SUMMARY`. Nothing is derived at render time
  (AH-0MXGI0R120045NLG).
- **One fixed feedback region.** The transient `SENT …` / `CANCELLED …`
  purchase message renders on the reserved `BOT_UPGRADE_MESSAGE_RECT` line
  inside the `ACTIONS` block, drawn whether or not it is empty, so confirming
  or refusing a purchase never moves a catalogue row (AH-0MXGI0RM5003HUKD).
- **Two prices, one table.** A new weapon kind pays the catalogue's purchase price
  and enters at level 1; an already-carried weapon rises one level for the
  separate, authored **per-level** upgrade price (`BOT_WEAPON_UPGRADE_PRICES`,
  producer Q9 = B), so the two prices tune independently. The per-level rows are
  **minerals-only** (cores stay the first-acquisition price); spending is
  otherwise from the hangar wallet.
- **Spend from the hangar wallet, never the fleet.** A purchase goes through
  `buyBotUpgrade`, spends exactly the displayed price from
  `HangarState.bankedMinerals`/`bankedCores` and persists through the versioned
  `ai_hell_hangar_war` payload; the bot gets the entry, the fleet does not (no
  owned-set change, no active hull/loadout change).
- **One rating formula.** The purchase recomputes the defender's stored
  `defenceRating` through `defenderRatingFromSnapshot` / `UPGRADE_STAT_BUCKETS` —
  never a second derivation.
- **Persistent unless the hex falls.** The upgrade lives on the defender's
  additive permanent-upgrade fields (field-presence parse, the `skills`
  pattern), so it round-trips save→load and survives between sorties; a defence
  tick that falls the hex destroys the bot and its upgrades through the existing
  `applyDefence` path.
- **Balance risk, accepted.** Spendable upgrades can push a well-defended hex
  high; the single rating formula and one price table let a follow-up tuning item
  rescale prices without touching saves.

### Grant economy — level-scaling repeats (AH-0MWLE73WV000Y7RR)

The catalogue holds finitely many grantable entries while ring *n* needs
`6 × n` hex grants, so a deep ring must repeat — and every grant must still pay
a **real effect** rather than a silent no-op:

- **Selection prefers the unowned.** `generateSeededRing(seed, ringIndex, owned?)`
  reads the fleet's owned sets (`unlockedHulls` / `unlockedWeapons` /
  `ownedModifiers` / `unlockedPowerUps`, plus any id with a stored
  `weaponLevels` / `powerUpLevels` row) and is deterministic and **draw-free**:
  with nothing grant-vocabulary owned (a fresh fleet owns only the starter hull)
  the pinned unowned-fleet sequence is unchanged. The weapon and special-mission
  hexes claim their unowned entry first, then ordinary hexes take the remaining
  unowned catalogue entries once each.
- **Exhaustion cycles level-capable entries.** When the ring runs out of unowned
  entries (or its ordinary hex count exceeds the catalogue pool), the remaining
  hexes cycle level-capable entries — weapons and level-bearing power-ups —
  skipping any already at `MAX_LEVEL`. A special-mission hex stays a hull and
  repeats one instead.
- **Repeat rule at capture.** `withGrantedEntry` records a first grant's
  owned entry (and its plan for plan-eligible kinds). A repeat of a
  level-capable entry writes the next effective level row in the shipped
  `weaponLevels` / `powerUpLevels` vocabulary (base `1` → first repeat `2`),
  capped at the campaign `MAX_LEVEL` (10). An unlevellable repeat (hull or
  modifier) — or a level-capable repeat already at the cap — banks
  `GRANT_REPEAT_MINERALS` (`CORE_MINERAL_EQUIVALENT`, 100 minerals) through the
  shipped `bankSalvage` rule.
- **Replay guard.** `resolveHexCapture` applies a hex grant only when the hex
  was not already held and `grantedWeapon === null`, so replaying a held hex
  neither re-raises a level nor double-banks the payout.
- **Resolved follow-up (AH-0MXWT7FDM000Q2DH).** The purchase-ladder normaliser
  used to clamp stored level rows to `MAX_PERMANENT_LEVEL` (5), losing a
  grant-raised level on the next load. The storage bound is now the campaign
  `MAX_LEVEL` (10) — the purchase ladder stays at 5, so a grant repeat above
  the ladder round-trips through the store and the deployment reader.

### Minimal first slice

**Candidate B's MVP plus one ring of hexes**: the hangar from B (one extra hull,
the shipped weapon roster derived into the unlock tree, one banked currency,
one threat tier) plus a **single ring of six hexes** around the hangar, with the algorithmic defence
resolver, one frontier tick that can retake a hex, known-ahead boss/weapon intel
for the ring, and **one boss-granted weapon on the ring's hardest hex**. The
slice is budgeted at **5–15 minutes per hex deployment** (six hexes →
**30–90 minutes of play**) for a semi-skilled player, so "the
ring is a checklist" is answered by the plan the player forms before each
deployment, not by volume. If "take a hex, leave a bot, buy a hull, retake what
the AI stole" already feels like a war worth fighting, more rings can follow; if
it does not, B alone stands (the slice is a strict superset of B's, so nothing is
wasted).

The shipped slice also carries the **ring-end win/lose gate** (AH-0MVUVL2O2006W4QK):
securing the ring's final hex resolves the AI's massed hangar assault from the
ring's stored numbers, a repel wins the ring and opens the next one, and a fall
is the **hangar-falls lose state** — a full campaign reset of both progression
axes. The rush line (capstone held before the ring is secured) is unchanged and
triggers no assault.

### Progression rules

- **Rule 1 — reduced starting kit.** The **fleet** starts as B's does — one basic
  hull, its starting weapon owned but **not equipped**, no hangar modifiers — and
  the *first* hex is taken with that bare fleet, so the fleet's range is earned
  outward from nothing. The **run is not reduced**: it keeps the shipped **six
  shared loadout slots** plus the two slot-free kinds, **Extra Life** and
  **Mystery UFO**, so the opening deployment is the game players already know
  and the scarcity lives in what the hangar owns between deployments.
- **Rule 2 — the boss wields it first.** The hex's wave-5 mini-boss demonstrates
  the hex's new weapon or power-up against the player (body colour and an
  opening volley from the shared weapon catalogue); defeating it both **captures
  the hex** and **adds the entry to the hangar**, where it is then bought with
  salvage. Nothing enters the fleet without being survived first.

---

## Comparison

Each criterion from *Comparison criteria* is scored for all four candidates;
the ranking here drives the **Recommendation** section below. Scores are
**High / Medium / Low** where **High is good for the project** — for
*New-system cost*, *Persistence complexity* and *Risk to the shipped campaign*,
"High" means **expensive / complex / risky**, so the lower rating is the better
one for those rows (called out in each cell).

| Criterion | Candidate A — Contested Regions | Candidate B — Salvage Fleet | Candidate C — Signal Decode | Candidate D — Hangar War |
|-----------|---------------------------------|-----------------------------|-----------------------------|--------------------------|
| Fit with the fiction | **High** — a war over territory and a home world for the humans is the fiction's natural conclusion | **Medium** — salvage/builds follow from stripped wrecks, but the "hell" itself is backdrop | **High** — decoding the AI and its rules is the fiction's core mystery | **High** — a hex frontier closing on the last hangar *is* "pilots in a digital hell", with no promised planet to escape to |
| Reuse of shipped systems | **Medium–High** — checkpoint, minerals/levels, curves, mini-boss rewards; the region war itself is all-new | **High** — checkpoint moments, minerals/levels, mini-boss rewards, curves, run unchanged | **Medium** — mini-boss/boss fragments, curves; mutations are new content | **High** — B's reusable set in full, plus the run unchanged; the ring is the only new surface |
| New-system cost (High = expensive) | **High** — region graph, faction war, autonomous defence, onslaught | **Medium** — hangar economy, hulls/loadouts | **Medium–High** — codex + a real gameplay effect per decoded rule | **Medium** — B's hangar economy plus a *small* ring layer (map, frontier clock, algorithmic defence resolver), because defence and accrual are resolved from stored numbers rather than simulated |
| Persistence complexity (High = complex) | **High** — map + ships + factions + onslaught state | **Medium** — banked balance + unlock flags | **Medium** — fragments + codex + decoded rules | **Medium** — hangar + ring in one versioned key; no simulation state to serialise |
| Session-length fit | **Medium** — the campaign can inflate a sitting; risk to the arcade run | **High** — one run stays a deployment; meta is outside the run | **High** — run shape preserved; meta is a menu | **High** — a hex deployment is exactly the existing run, and a whole ring is an evening (**30–90 minutes** for the one-ring MVP at 5–15 minutes per hex) |
| Legibility of progress | **Medium** — a map is legible if the UI is good, but faction/ship bookkeeping can be opaque | **High** — "you own X" is unmistakable | **Medium** — the codex reads as a list; "what have I learned" needs careful UI | **High** — two visible facts: the hexes you hold (a shape on screen) and the hulls you own (a list); a defence report explains any loss |
| Gym / bot testability | **Medium** — the most simulation to expose; autonomous defence needs a harness | **High** — pure economy functions | **High** — pure codex functions, but every mutation must be exercised in a gym | **High** — pure economy *and* a pure defence resolver; the defending bot never has to be flown, so a demo cannot stall in defence |
| Risk to the shipped campaign (High = risky) | **High** — replaces the run with a region campaign; may gut the 10-level campaign | **Low** — run unchanged; meta wraps it; the final boss stays | **Medium** — mutates the campaign; risks inconsistent or unfair runs | **Medium** — the run is unchanged (B's safety) and the boss stays, but hexes can be *lost* between runs (a front-loading frustration risk) and the boss becomes a recurring milestone rather than a single terminus |

## Recommendation

**Recommend Candidate D — Hangar War, built as its own minimal first slice: Candidate
B's MVP plus one ring.** It is the only candidate that gives the hangar a
**reason** and the war a **shipping order**:

- **It is B plus a small increment, not A plus B.** Because hex defence, mineral
  accrual and the faction/aggression tick are **algorithmic resolutions over
  stored numbers**, D's ring layer is a handful of pure functions — no
  simulation, no offline battle — which takes Candidate A's most expensive
  system out of the bill. D's new-system cost lands at *Medium*, not A's *High*.
- **It keeps B's safety.** The run is untouched, the ship still dies for real
  and the hangar never does; the 10-level campaign is wrapped, not replaced.
- **It supplies the purpose B lacks.** B alone answers "what do I own?"; D also
  answers "what am I doing it *for*?" — the fleet is what holds the ring around
  the hangar. That is the fiction's natural conclusion without A's wholesale
  campaign replacement.
- **It is the most legible of the four.** Progress is a shape on a screen (hexes
  held) plus a list (hulls owned), and a defence report explains any reversal
  with the numbers that produced it.
- **It is the most testable of the four.** Both axes are pure logic; the
  defending bot is never flown, so gym coverage and attract-mode traversal are
  straightforward.
- **It is extendable by construction.** Rings are the expansion unit, so future
  content grows the map without re-cutting the systems.

**Ship it in B's shape first.** D's first slice *is* B's MVP plus one ring, so
implement the hangar slice first and the ring second (see the ranked
justification). If the ring disappoints in play, B stands alone as a shippable
outer loop and nothing is wasted.

**Ranked justification for the non-recommended candidates:**

1. **Candidate D — Hangar War (recommended).**
2. **Candidate B — Salvage Fleet (second).** It is not beaten on its own merits —
   B is subsumed by D and is literally D's first slice. It ranks second because
   shipping B alone leaves the hangar without a purpose and the game without a
   war; D costs one small increment more. **Practical reading: ship B first, then
   extend it into D.**
3. **Candidate C — Signal Decode (third).** Its fiction fit is as strong as D's
   and its knowledge axis is the most original of the four, but every decoded
   rule needs a real, fair gameplay effect, which is content-heavy and
   balance-sensitive, and mutating the campaign risks inconsistent or unfair
   runs. It ranks below B/D on cost and risk, but above A because it preserves
   the arcade run shape and the single final boss.
4. **Candidate A — Contested Regions / Home World (fourth).** The producer's
   original proposal, and now materially cheaper thanks to the algorithmic
   resolution — but it is still the largest *single* commitment (a whole region
   campaign rather than a ring around a hangar), it has the least legible
   progress (faction and ship bookkeeping), and it carries the **highest risk of
   gutting the shipped campaign** by replacing the run with a campaign. Crucially
   **D is the better vehicle for exactly the same war**: D keeps A's territory
   axis, gives it a cheap algorithmic spine and a reason (the hangar), and grows
   in rings rather than arriving all at once. A is therefore superseded rather
   than dismissed — its mechanics live on inside D, and a larger map is D's
   natural expansion.

> The recommendation was a design judgement; the producer has since **chosen
> Candidate D — Hangar War (2026-10-29)**, recorded in the [Producer decision
> record](#producer-decision-record) and scheduled by work item
> **AH-0MVU3VNJI00066YE**.

## Considered but not selected

At least two further outer-loop ideas were considered and are recorded here with
a one-line deferral reason each, so the pool can be revisited later:

- **Arcade-style tiered mutator ladder** (a Hades-style "heat" ladder: beat the
  run at tier N to unlock tier N+1 with escalating, player-chosen modifiers).
  *Deferred:* it overlaps Candidate C's mutation axis and adds a large amount of
  modifier content without introducing a genuinely new persistence axis.
- **Pure daily-seed challenge ladder** (one fixed seed per day, a global ladder
  of scores per seed). *Deferred:* it is not an outer loop at all — nothing
  carries forward between runs, it depends on date seeding and (for a shared
  ladder) a backend the game does not have, and it does not answer "why come
  back after a lost run?".
- **Prestige / New Game+ survival ladder** (reset power for a permanent
  multiplier, climb a survival ladder). *Deferred:* a thin variant of the
  resource axis (B) with less fiction support, and it risks making the shipped
  campaign a stepping stone.

## Producer decision record

| Candidate | Decision | Date | Notes |
|-----------|----------|------|-------|
| Candidate A — Contested Regions / Home World | not selected | 2026-10-29 | Superseded by D, which keeps A's territory axis with an algorithmic spine and a much smaller first slice |
| Candidate B — Salvage Fleet | not selected as a standalone loop | 2026-10-29 | Shipped as the **first slice** of D (the hangar); remains the standalone fallback if the ring disappoints |
| Candidate C — Signal Decode | not selected | 2026-10-29 | Strong fiction fit, but every decoded rule is new content and campaign mutation carries fairness risk |
| Candidate D — Hangar War | **accepted — chosen** | 2026-10-29 | Chosen by the producer. Build-out: **AH-0MVU3VNJI00066YE** (hangar slice first, then the first hex ring). Ring timing set at **5–15 minutes per hex deployment** (ring 1's six hexes → **30–90 minutes**, ring 2's twelve → **60–180 minutes**); boss/weapon strength **known ahead** is MVP; special missions and upgraded bots are post-MVP |

The producer's choice is recorded above. Writing the chosen loop into the GDD as
playable specification was the **follow-on work item**
**AH-0MVU3VNJI00066YE**, and it is now done: GDD §8 keeps the decision and the
design adjustments agreed at the decision (ring timing, known-ahead intel,
supported playstyles, and the clarification that the shipped run loadout — six
slots plus Extra Life and Mystery UFO — is untouched), while **§8.1** specifies
the shipped hangar slice and **§8.2** specifies the shipped first hex ring
(ring 2 playable, the resolver and frontier-tick numbers, the defence report and
the measured ring timings). The documentation of record was published by
**AH-0MVUXCC5J0028OGQ**.

### Build status — shipped, flag ON by default (AH-0MVZ4S9ZU004GXUM)

The Hangar War ships enabled. The entry surfaces were briefly gated behind a
default-OFF feature flag (AH-0MVZ0VGGQ0032KDP) while the loop was broken; the
defect — a between-sortie report screen `PlayScene` started but which was never
registered in the shipped scene array, and no hangar route to the hex map (the
report is now rolled into the map, so that transition is gone) — is fixed and
the flow is verified end to end through `buildGameConfig().scene`
(`src/scenes/hangarWarFlow.integration.test.ts`). The persisted flag
`ai_hell_feature_flags.hangarWar` is kept as a **kill switch**: it now defaults
to ON and `resolveHangarWarEnabled()` honours the stored value in every build,
so the shipped (production) build runs the Hangar War. Only flipping it from a
UI remains dev-gated (the pointer-only `🛠 Hangar War (dev): ON/OFF` footer
toggle). Nothing in the design of record above changes.
