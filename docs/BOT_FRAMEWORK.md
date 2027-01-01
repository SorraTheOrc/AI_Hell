# Bot Framework

The attract/demo bot is built on a small, testable framework rather than a
per-frame priority ladder. This document is the overview of that framework
and the guide to extending it with goals and behaviours.

> **Status:** framework core (AH-0MUY08WKB002N1N6) plus the structured
> competent bot content (AH-0MUY08WX3000ZEVO) and its content-adaptive
> configuration (AH-0MUY08X98002TRHT) described in
> [section 9](#9-the-structured-competent-bot) and
> [section 11](#11-teaching-the-bot-about-new-content). The framework still
> ships the legacy survival heuristic as the brain's default fallback (see
> [Legacy adapter](#7-legacy-adapter)).

## 1. Why a framework

The original bot (`src/ai/botDecision.ts`) evaluated a fixed survival →
clear-wave → divert → asteroid ladder every frame. It worked, but:

- every new priority was an edit to the ladder's `if`-chain;
- it had no commitment, so two close-scoring options flip-flopped;
- prediction and policy were entangled, so prediction could not be tested in
  isolation; and
- it had no place to put new content (enemies, power-ups, weapons) as data.

The framework splits the problem into four interchangeable pieces:

| Piece | Module | Responsibility |
|---|---|---|
| World model | `src/ai/framework/worldModel.ts` | Predict positions/velocities and incoming fire from a snapshot. Pure. |
| Goals & behaviours | `src/ai/framework/registry.ts` | Id-keyed content; the core never switches on ids. |
| Commitment | `src/ai/framework/commitment.ts` | Hold a selected goal until achieved, invalidated, or outranked by a margin. |
| Brain / policy | `src/ai/framework/botBrain.ts` | Map `BotSnapshot` (+ world + memory) to a `BotSteeringIntent` over an injected `dt`. |

```
BotSnapshot
   │  buildBotWorld()            ← predictor layer (AC3)
   ▼
BotWorld ──► goal.utility()/isValid()/isAchieved()   ← registry content (AC2)
   │
   ▼
selectCommittedGoal()           ← commitment / hysteresis (AC1)
   │
   ▼
behaviour.run()  ──►  BotSteeringIntent
```

## 2. World model

`buildBotWorld(snapshot, tunables?, content?, hazardVelocities?)` derives a
`BotWorld` from a read-only `BotSnapshot`. It partitions the live entities,
computes proximity and timed-wave pressure, and predicts incoming fire:

```ts
const world = buildBotWorld(snapshot);
world.liveEnemies;          // live non-asteroid enemies (+ boss)
world.liveAsteroids;        // live asteroids
world.hazards;              // every alive enemy/asteroid plus the live boss
world.incomingFire;         // predicted shots and their threat to the player
world.nearestEnemyDistance; // or Infinity
world.wavePressure;         // 0..1, 0 when no timed wave is running
```

Hazards are `BotHazardPoint`s: each carries the entity's stable bot-side `id`,
its **movement class** (`formation` / `diver` / `chaser` / `patroller` /
`roamer`) and, when the caller supplies a velocity lookup, an estimated
`vx`/`vy`
(the bot-side hazard-velocity tracker of
[section 9.10](#910-predictive-hazard-avoidance-ah-0mvi4qdn90037din)).
The class is resolved bot-side from the archetype by the frozen map in
`src/ai/framework/enemyMovementClass.ts`, which mirrors the `movementClass`
column of `src/data/enemy-configs.csv`; an unknown archetype resolves to
`roamer` and the boss resolves to `formation`. The class is consumed by the
class-shaped trajectory sampler
([section 9.10](#910-predictive-hazard-avoidance-ah-0mvi4qdn90037din)).
With no lookup — the default for direct callers — hazards stay stationary
`{ x, y }` points, exactly as before.

`predictIncomingFire` classifies every in-flight enemy bullet and every enemy
inside a fire **tell** (whose shot does not exist yet, so it is estimated as a
straight line at `assumedBulletSpeed`). Each `IncomingFireThreat` carries the
predicted time-to-closest-approach, closest distance, whether it is closing
and whether it threatens. Because the player's own velocity is included in
the relative motion, prediction captures a dodge.

The world model is a **pure function** — no memory, no wall clock — so a
prediction is exactly reproducible and testable in isolation.

### 2.1 The arena is a torus

The playfield wraps at all four edges, so the world model measures geometry on
the **shortest wrapped route**, not the raw straight line: `predictIncomingFire`
classifies a shot that will arrive across a seam, `nearestEnemyDistance` is the
wrapped distance, and the reported threat distance/time are computed on the
torus. The bot-facing helpers live in `src/ai/framework/wrapGeometry.ts` and
delegate to the single shared implementation in `src/utils/wrapGeometry.ts`
(see [section 9.11](#911-wrap-aware-torus-model-ah-0mvmisf0q00314lg)).

## 3. Goals and behaviours

A goal and a behaviour are **data**. Both register under a stable string id in
an ordered `Registry`; adding one is a registration call, never an edit to the
core (there is no `switch`/`if`-chain over ids).

### Goal

```ts
interface BotGoal {
  id: string;                 // stable, also the deterministic tie-break key
  behaviourId: string;        // behaviour that executes it
  utility(view: BotGoalView): number;      // higher wins; must be finite
  isValid?(view): boolean;                 // false => release the commitment
  isAchieved?(view): boolean;              // true  => release the commitment
}
```

- `utility` scores the current situation. Any finite comparable number works
  (probabilities, distances, counts).
- `isValid` invalidates a committed goal whose premise no longer holds
  (e.g. its target died).
- `isAchieved` releases a committed goal that is done (e.g. the mineral was
  collected).
- Registration order breaks utility ties, so selection is deterministic.

### Behaviour

```ts
interface BotBehaviour {
  id: string;
  run(context: BotBehaviourContext): BotSteeringIntent | null;
}
```

A behaviour executes the committed goal and returns a `BotSteeringIntent`
(the same intent the legacy governor consumes: cardinal booleans plus the
precise `dirX`/`dirY` bearing and the forward-model `thrust` flag). Returning
`null` means "cannot act this tick"; the brain then falls back.

### The view

Both `utility`/`isValid`/`isAchieved` and `run` receive a `BotGoalView`:

```ts
interface BotGoalView {
  snapshot: BotSnapshot;  // read-only game state
  world: BotWorld;        // derived predictions (section 2)
  memory: BotMemory;      // commitment, tick count, goal scratch
  dt: number;             // injected seconds since the previous tick
}
```

Behaviours additionally receive `goal` (the committed goal).

## 4. Commitment / hysteresis

`selectCommittedGoal(candidates, current, dt, tunables)` is a pure transition
function. A goal is held until one of three things happens:

1. it becomes **invalid** (`isValid === false`) — released immediately;
2. it is **achieved** (`isAchieved === true`) — released immediately; or
3. a challenger **outranks it by `switchMargin`** *and* the incumbent has been
   held for at least `minCommitSeconds` *and* the challenger has outranked it
   for `challengerPersistenceSeconds`.

Defaults live in `BOT_COMMITMENT_TUNABLES`:

```ts
{ minCommitSeconds: 0.2, switchMargin: 0.15, challengerPersistenceSeconds: 0 }
```

`challengerPersistenceSeconds` defaults to `0` (switch as soon as the hold and
margin are satisfied); raise it to debounce a one-tick utility spike.

One extra release rule, for the **idle** fallback only: an `idle` candidate
(the `reposition` sweep band) is never *soaked* — a real contender takes over
on the tick it appears, ignoring the minimum hold, the switch margin and the
persistence window. The hold rules exist to protect a *course*, and "drift
with no purpose" is not one (AH-0MX8U1T4T006UYOG · AC1).

## 5. Brain / policy

`BotBrain` implements the framework's policy seam:

```ts
interface BotPolicy {
  decide(snapshot: BotSnapshot, dt: number): BotSteeringIntent;
}
```

Each tick the brain:

1. builds the `BotWorld` for the snapshot;
2. resolves every registered goal's `utility`/`isValid`/`isAchieved`;
3. advances the commitment state via `selectCommittedGoal`;
4. looks up the committed goal's behaviour and runs it; or
5. falls back to its `fallback` policy when no goal applies or the behaviour
   declines.

All cross-tick state lives in an explicit `BotMemory` (commitment, `ticks`,
goal-keyed `scratch`). Call `reset()` when a run restarts so nothing leaks
between runs.

## 6. Determinism

The framework never reads a wall clock. Every time-dependent decision uses the
caller-injected `dt`, and all state is carried in `BotMemory`. Given the same
snapshot sequence pre-seeded the same way, `BotBrain` produces the same intent
sequence bit-for-bit. This is what makes headless same-seed evaluation
possible later in the epic.

## 7. Legacy adapter

The original pure decision is preserved unchanged behind `BotPolicy`:

```ts
import { createLegacyBotPolicy } from './framework';

const policy = createLegacyBotPolicy();      // decide(snapshot, dt)
```

`BotBrain` uses it as the default `fallback`, so the demo keeps working while
content goals are migrated. A parity test
(`src/ai/framework/legacyPolicy.test.ts`) pins the adapter's output to
`decideBotIntent`, so the two can never drift.

## 8. Adding a goal and behaviour

A new goal is a `BotGoal` plus the `BotBehaviour` it names, registered on the
brain. For example, a mineral-collect goal:

```ts
import {
  BotBrain,
  createBehaviourRegistry,
  createGoalRegistry,
  type BotBehaviour,
  type BotGoal,
} from './framework';

const collectGoal: BotGoal = {
  id: 'collect-mineral',
  behaviourId: 'collect-mineral',
  utility: ({ world, snapshot }) => {
    if (!snapshot.player || world.minerals.length === 0) return 0;
    const nearest = Math.min(
      ...world.minerals.map((m) =>
        Math.hypot(m.x - snapshot.player!.x, m.y - snapshot.player!.y),
      ),
    );
    return Math.max(0, 1 - nearest / 500);
  },
  isAchieved: ({ world }) => world.minerals.length === 0,
};

const collectBehaviour: BotBehaviour = {
  id: 'collect-mineral',
  run: ({ world, snapshot }) => {
    const player = snapshot.player;
    const target = world.minerals[0];
    if (!player || !target) return null;
    const dx = target.x - player.x;
    const dy = target.y - player.y;
    const len = Math.hypot(dx, dy) || 1;
    return {
      up: false, down: false, left: false, right: false,
      dirX: dx / len, dirY: dy / len,
      thrust: true, longTravel: len > 250,
    };
  },
};

const brain = new BotBrain({
  goals: createGoalRegistry([collectGoal]),
  behaviours: createBehaviourRegistry([collectBehaviour]),
});
```

No core file changes — the brain discovers the goal through the registry. The
full competent goal set (minerals > power-ups > enemies > asteroids, plus
survival) is documented in
[section 9](#9-the-structured-competent-bot).

## 9. The structured competent bot

The concrete content added by AH-0MUY08WX3000ZEVO lives in
`src/ai/framework/competent/` and is bundled by
`createCompetentBotBrain()`:

```ts
import { createCompetentBotBrain } from './framework';

const brain = createCompetentBotBrain(); // BotBrain / BotPolicy
brain.decide(snapshot, dt);              // -> BotSteeringIntent
brain.reset();                           // on run restart
```

### 9.1 Goals and priorities

Goals are registered in priority/tie-break order and score in separated
**utility bands**, so the operator's order is structural (a closer
lower-priority target can never outrank a higher-priority one):

| Band | Goal id | Behaviour |
|---|---|---|
| survival | `survive` | `evade` |
| secure-life | `secure-life` | `collect` |
| boss | `engage-boss` | `engage` |
| minerals | `collect-mineral` | `collect` |
| power-ups | `collect-powerup` | `collect` |
| enemies | `engage-enemy` | `engage` |
| asteroids | `engage-asteroid` | `engage` |
| reposition (sweep) | `reposition` | `reposition` |

The `engage-boss` band (AH-0MVBMESIE003YQ68 · AC2) sits directly below
`secure-life` and above every collection band. It is only valid while a live
boss is inside `COMPETENT_BOT_TUNABLES.enemySeekRange`, and its target set is
the boss **alone** — so while it is committed the `engage` behaviour cannot
pick a nearer minion (hard priority, not a weighted bias). Once the boss dies
or leaves the seek range the goal is achieved/invalid and the boss falls back
to the `enemyTargets()` set weighted by its content `threat` (2, twice the
neutral enemy weight). The band base (`bossBase`) is a competent tunable; the
boss weight lives once in `COMPETENT_BOT_CONTENT` (see [section 11](#11-teaching-the-bot-about-new-content)).

A goal's utility rises as its target gets closer (`prioritySpan`) but stays
inside its band. `survive` is only valid while a shot urgently threatens, and
releases immediately when the threat clears; collection/engagement goals are
released when their target type is gone. The hysteresis (hold, margin,
challenger persistence) is the framework's commitment mechanism from
[section 4](#4-commitment--hysteresis).

#### Never idle while a target is actionable (AH-0MX8U1T4T006UYOG)

The `reposition` band is the **sweep** fallback and is only **valid** while
nothing is actionable — no live enemy, live asteroid, mineral or power-up on
screen (`hasActionableTarget`, the derived-world form of the activity
harness's reachability predicate). The moment any of those exists the idle
band is invalid (and achieved), so the commitment releases it on that tick and
the bot commits to an active goal instead. The guarantee is structural, not a
utility accident: raising `repositionBase` above every band still cannot
resurrect idling (AC1). A committed idle goal is also never *soaked* —
`primaryMinHoldSeconds`/`secondaryMinHoldSeconds` protect a course, and "drift
with no purpose" is not one, so a target takes over immediately rather than
after the hold.

The reachability predicate is deliberately the same shape as the measured
`idleWhileActionableTicks` (`src/ai/eval/activity.ts`), so the invariant and
the behaviour cannot drift apart.

The `secure-life` band sits directly below survival and above minerals: while
the ship is below its life cap and a live **Extra Life** drop is on screen,
the bot pursues that drop over every other objective (an offered Extra Life is
also the demo bot's preferred hold-full choice). At the cap the goal is
invalid, so the drop falls back to its normal power-up value; survival still
dominates, so the bot never trades its life for a life
(AH-0MV03GXZQ00801T4). The life count and cap come from the scene's run state
via the read-only snapshot — the bot introduces no cap constant of its own.

#### Two-layer primary/secondary objective model (AH-0MWJ1680Z001QYV2)

The bands above are the **ordering**; on top of them the live competent brain
runs a **two-layer** objective model that keeps the bot from oscillating:

- **Primary** — a sticky, standing objective: survival, `secure-life`, `boss`,
  `engage-enemy`, or `reposition`. It changes only when it is achieved,
  invalidated, or a genuinely higher-value primary takes over. `survive`,
  `secure-life` and `engage-boss` are **hard** primaries: they pre-empt
  everything and block diversion while valid.
- **Secondary** — an opportunistic diversion: `collect-mineral`,
  `collect-powerup`, or `engage-asteroid`. A secondary may preempt the primary
  **only** when its diversion payoff clears `diversionThreshold` and the
  primary's urgency is at or below `secondaryUrgencyCap`. When it completes or
  is abandoned the bot returns to the suspended primary.

The payoff is deliberately **not** the raw band utility (a lone gold mineral
still bands high), so **presence alone never pulls the bot off its course**:

- a mineral's payoff is its cluster's content worth (summed value around the
  nearest mineral, normalised by `mineralDepositValue`) **blended with how
  cheap it is to take** — a nearby lone gold dot can earn a diversion, a red
  deposit still out-earns it, and the same dot across the arena cannot;
- a power-up's payoff normalises its content value above neutral **and** blends
  the same proximity term, so a nearby ordinary weapon upgrade is grabbed while
  a strong drop (smart bomb, force field) still diverts from farther out;
- an asteroid diverts only when it is within `dangerMargin` (a collision-path
  asteroid).

The shared proximity term is `opportunisticRange` (px) wide: `1` at the ship,
falling to `0` at that radius, scaled by `opportunisticProximityWeight` and
blended with the content worth as `worth + (1 - worth) × cheapness × weight`.
The term is gated by a **no-U-turn guard**: a pickup lying behind the ship's
heading earns only `opportunisticUTurnFactor` of the proximity bonus (default
`0`), so proximity can never reward a reversal for a pickup the bot just
passed. `opportunisticProximityWeight = 0` is the kill switch that reproduces
the pre-change content-value-only payoff. The blend is then relaxed toward `1`
by `diversionOpportunity` exactly as before, so a thinning screen still hands
more weight to collecting.

**On-route diversion (AH-0MXLSW8A6009B3KE).** A pickup lying between the ship
and the enemy the bot is **engaging** is cheap because the bot is already
flying that way — its cost is the detour from the current route, not its
isolation distance. Cheapness is therefore the **larger** of the proximity
term and an on-route alignment term:
`max(proximity, onRoute × onRouteDiversionWeight)`. The route reference is
`engagedEnemyTarget` — the same `bestWeightedTarget` over `enemyTargets` with
the content threat weighting that the `engage` behaviour makes, wrap-aware,
or `null` when no live non-asteroid enemy exists. The alignment
(`onRouteAlignmentFactor`) is the product of a lateral corridor and an
along-route window: full on the wrapped ship→enemy line, falling linearly to
`0` at `onRouteCorridorWidth` px of cross-track offset; zero behind the ship,
rising with along-route coverage of the ship→enemy segment, and falling to `0`
across `onRouteBeyondEnemyWindow` px beyond the enemy. Because the blend takes
the maximum, the bonus is **not** capped by `opportunisticRange`: a mineral or
power-up on the way to the enemy beyond 180 px can still clear
`diversionThreshold`, and both pickups inherit the term through the shared
payoff so the band order is untouched. The heading guard still scales the
whole cheapness, so an on-route pickup behind the ship's heading earns
nothing, and the hard primaries (`survive`, `secure-life`, `engage-boss`) keep
blocking diversions. `onRouteDiversionWeight = 0` is the kill switch that
reproduces the pre-change payoff bit-for-bit.

**Review follow-up — more eager on-route collection and the slow reverse
retreat into minerals behind the ship (2026-12-23, `AH-0MXLSW8A6009B3KE`).**
The shipped defaults were retuned upward for eagerness:
`onRouteDiversionWeight = 1` (was `0.8`), `onRouteCorridorWidth = 120` (was
`90`) and `onRouteBeyondEnemyWindow = 250` (was `150`), so a pickup on the way
to the engaged enemy earns the full cheapness across a wider strip and past
the enemy. In addition, the `engage` behaviour now backs **slowly** into a
mineral lying directly behind the ship while it is firing: the fixed-forward
guns keep the nose on the enemy, so reverse thrust travels straight away from
it, and `reverseIntoMineralsTarget` (`goals.ts`) only accepts a mineral that is
(a) behind the ship along the ship→aim line, (b) inside the retreat corridor
`reverseIntoMineralsCorridorWidth` (25 px, matching the hull+pickup overlap),
(c) within `reverseIntoMineralsRange` (240 px) and (d) reachable before the
enemy leaves weapon reach: `distance + mineralDistance ≤ weaponRange −
reverseIntoMineralsRangeMargin` (60 px). The `engage` behaviour starts the
retreat only when calm and already at its standoff (`holdStation`/`inRange`) or
already backing, keeps the aim bearing, suppresses forward thrust and requests
reverse only while its backward speed is at or below `reverseIntoMineralsSpeed`
(45 px/s), coasting on friction above it — so it backs in slowly instead of
sprinting. The boss goal, a threat, a disabled reverse thruster and an unknown
weapon range ceiling disable the retreat, and `reverseIntoMineralsRange = 0` is
its kill switch.

Mineral utility is **value-aware** (`mineralValueWeight`): a red deposit is
weighted fully and an ordinary gold dot a tenth, so a red deposit outranks a
closer gold dot within the mineral band (**red over yellow**) without ever
leaving the band's span. Engagement's **urgency** composes the time-based
**wave pressure** with a content-**threat**-weighted **threat pressure** over
the live screen (plus a live boss): a threat-heavy screen raises the diversion
bar even with plenty of wave time left, while a thinning screen hands back to
the opportunistic relaxation. `enemyThreatPressureWeight = 0` restores the
pre-change wave-pressure-only urgency. The signal lives on the world model as
`BotWorld.threatPressure` and is computed by `computeThreatPressure`
(`threatPressureEnemyCount` sets the saturating count and
`threatPressureBossPort` the boss term).

All layering thresholds are `CompetentBotTunables` and surfaced in the
bot-tuning gym: `layeringEnabled`, `primaryMinHoldSeconds`,
`secondaryMinHoldSeconds`, `diversionThreshold`, `secondaryUrgencyCap`,
`mineralDepositValue`, `mineralClusterRadius`, `opportunisticRange`,
`opportunisticProximityWeight`, `opportunisticUTurnFactor`,
`onRouteDiversionWeight`, `onRouteCorridorWidth`,
`onRouteBeyondEnemyWindow`, `enemyThreatPressureWeight`,
`collectionLicenceBodyThreshold`, `collectionLicenceMinPlentyTime`,
`collectionLicenceRelaxation`, `collectionLicenceMinHoldSeconds`,
`reverseIntoMineralsRange`, `reverseIntoMineralsCorridorWidth`,
`reverseIntoMineralsRangeMargin` and `reverseIntoMineralsSpeed` (plus the
`world.threatPressureEnemyCount` / `world.threatPressureBossPort` world-model
overrides). Disabling
`layeringEnabled` restores the flat single-layer selection, which is the
purposefulness **baseline** the AC5 metric compares against.

#### Thin-screen collection licence (AH-0MY6201HX008YXIR)

`collectionLicenceActive(view, t)` is the one gate for the bot's collection
eagerness while a fight is on. It is a **conjunction** of the producer's two
conditions:

- **few bodies** — the **combined** count of live non-boss enemies plus live
  asteroids (the world model partitions asteroids out of `liveEnemies`, and
  the boss sits in its own slot) is strictly below
  `collectionLicenceBodyThreshold` (the shipped `Default` preset sets `8`;
  `7` grants it, `8` does not); and
- **plenty of time** — a timed wave is running (`wave.active === true`) and
  its remaining-time fraction `1 - wavePressure` is at least
  `collectionLicenceMinPlentyTime` (`0.5` in the shipped preset). A nearly
  expired wave gets no licence, and a continuous horde with no wave clock
  (`wave: null`, e.g. the seeded skirmish) never gets one.

Under the licence `diversionOpportunity` relaxes collection by
`plentyTime × collectionLicenceRelaxation` (`0.4` in the shipped preset),
which is enough for an ordinary gold dot, an orange Salvage dot and an
ordinary power-up **inside the opportunistic radius** to clear
`diversionThreshold` while a far ordinary pickup does not. The licence also
softens the `engage-enemy` hard primary: when it holds, a `collect-mineral`
or `collect-powerup` secondary may break off the fight even while a live
enemy is on screen (`permitsCollectionBreakOff` / `isCollectionBreakOff`).
`survive`, `secure-life` and `engage-boss` keep their hard-primary status and
still pre-empt any running collection sweep, and a collision-path asteroid
(`engage-asteroid`) is not on the whitelist. Once a collection sweep starts,
it finishes its sweep while the `engage-enemy` primary is the only target
(`isCollectionLicencePrimary`), so a wave respawn does not throw the bot back
and forth on every boundary. The break-off is rate-limited by
`collectionLicenceMinHoldSeconds` (`9 s` in the shipped `Default` preset): the
fight must have been held that long before the licence may interrupt it,
which is the purposefulness/churn guard for this change.

**Kill switch and factory neutrality.** All four knobs are neutral in
`COMPETENT_BOT_TUNABLES` (`collectionLicenceBodyThreshold = 0`,
`collectionLicenceRelaxation = 0`, `collectionLicenceMinHoldSeconds = 0`, with
`collectionLicenceMinPlentyTime = 0.5` inert while the threshold is `0`), so
the compiled defaults stay byte-identical and every pinned pre-change fixture
is unchanged. Setting `collectionLicenceBodyThreshold = 0` reproduces the
pre-change relaxation (`max(fewEnemy, plentyTime ×
diversionOpportunityWeight)`) and the undivertable hard primary exactly. The
shipped `src/data/bot-tuning.json` `Default` preset enables the licence
(`8` / `0.5` / `0.4` / `9`).

#### Measured campaign effect (AH-0MWXMI93200916Z7 · AC1/AC5/AC6)

The payoff and urgency change is measured on the **same seeded campaign runs**
as the collection figures, with one harness and two arms: the pre-change arm
flies the same code with the two documented kill switches zeroed
(`opportunisticProximityWeight = 0`, `enemyThreatPressureWeight = 0`), and the
shipped arm flies the compiled defaults. Both arms use the shipped full
campaign, seeds 1–3, 18 000 ticks (five simulated minutes), and the same
traces for the counters:

```bash
node scripts/bot-churn.mjs --pre-change --out eval-output/churn-baseline
node scripts/bot-churn.mjs --out eval-output/churn-candidate
node scripts/bot-churn.mjs --compare eval-output/churn-baseline/churn-report.json
```

The last command exits non-zero when any of the AC5/AC6 counters regresses
against the baseline arm. The counters are the folds documented in §9.12 and in
`src/ai/eval/botChurn.ts`; `minerals`/`mineralsPerMinute` use the balance
report's **gross collected** definitions (`mineralsCollected`), which is why
they differ from the single-run report's peak-hold "Minerals / min".

| Figure (mean per deployment) | Pre-change arm | Shipped arm |
|---|---|---|
| Power-ups collected | 23.33 | **23.67** |
| Enemies destroyed | 236.33 | 234.33 |
| Avoidable hits | 0 | 0 |
| Minerals collected | 252.33 | **404.67** |
| Minerals / minute | 50.47 | **80.94** |
| Goal-switch rate (per s) | 0.1545 | **0.0711** |
| Mean committed hold (s) | 6.34 | **13.80** |
| Turn duty cycle | 0.6373 | 0.6433 |
| Turn flips | 23.33 | 19.33 |
| Turn reversals | 150.00 | 153.33 |
| Forward toggles | 734.67 | 747.00 |
| Reverse presses | 0 | 0 |

The **purposefulness** result is a strict improvement on every seed (switch
rate 0.153–0.157 → 0.057–0.087; mean hold 6.25–6.38 s → 11.11–16.67 s): the bot
holds a course far longer than before. The turn-churn counters move by ≤2.2 %
and not in the same direction on every seed — reversals change by +33 / −3 /
−20 across seeds 1–3, forward toggles by −51 / −22 / +110 — which is the same
order as the cross-seed spread of a chaotic campaign, not the directional
thrash the producer rejected. The AC6 guard therefore compares the
purposefulness counters strictly and allows a 5 % relative rise on the turn
counters (`CHURN_TURN_COUNTER_TOLERANCE` in `src/ai/eval/botChurn.ts`); the raw
turn-press count is reported but not compared, per the producer's re-baseline
on the oscillation counters.

#### Measured campaign effect — on-route diversion (AH-0MXLSW8A6009B3KE · AC5)

The on-route diversion bonus was measured on the same configuration: shipped
campaign, seeds 1–3, 18 000 ticks. Three arms were flown: the harness
`--pre-change` arm (the three documented kill switches zeroed), the isolated
on-route pre-change arm (`--tunable onRouteDiversionWeight=0`, all else
shipped), and the shipped compiled defaults after the review retune
(`onRouteDiversionWeight = 1`, `onRouteCorridorWidth = 120`,
`onRouteBeyondEnemyWindow = 250`).

```bash
node scripts/bot-churn.mjs --pre-change --out eval-output/churn-onroute-baseline
node scripts/bot-churn.mjs --tunable onRouteDiversionWeight=0 --out eval-output/churn-onroute-isolated
node scripts/bot-churn.mjs --out eval-output/churn-onroute-shipped
node scripts/bot-churn.mjs --compare eval-output/churn-onroute-isolated/churn-report.json --out eval-output/churn-onroute-shipped
```

| Figure (mean per deployment) | `--pre-change` | On-route off | Shipped default |
|---|---|---|---|
| Minerals collected | 469.33 | 428.00 | **438.00** |
| Minerals / minute | 93.87 | 85.60 | **87.60** |
| Power-ups collected | 26.67 | 21.00 | **24.00** |
| Enemies destroyed | 277.33 | 261.67 | **261.00** |
| Avoidable hits | 0 | 0 | **0** |
| Goal-switch rate (per s) | 0.0989 | 0.0889 | **0.0844** |
| Mean committed hold (s) | 12.30 | 11.48 | **12.56** |
| Turn duty cycle | 0.6595 | 0.6391 | **0.6430** |
| Turn flips | 14.67 | 18.00 | **18.00** |
| Turn reversals | 154.67 | 151.00 | **145.00** |
| Forward toggles | 741.67 | 725.33 | **733.67** |
| Reverse presses | 0 | 0 | **0** |

Against the isolated on-route-off arm (the item's own pre-change arm) the
shipped default now collects **strictly more minerals** (428.00 → 438.00,
+2.3 %) and power-ups (21.00 → 24.00), holds enemies destroyed inside the 5 %
combat tolerance (261.67 → 261.00, −0.3 %), keeps avoidable hits at zero, and
**improves** both purposefulness counters (goal-switch rate 0.0889 → 0.0844,
mean hold 11.48 → 12.56 s). Every shipped turn-churn counter is at or better
than the off arm except forward toggles (+1.1 %, inside tolerance); the
`--compare` command above exits 0. Against the harness `--pre-change` arm (the
three kill switches, which also remove the earlier proximity and threat
urgency terms) the shipped default reads 438.00 vs 469.33 minerals and 261.00
vs 277.33 enemies — that arm is a different historical baseline, reported for
context. The earlier producer ruling (2026-12-18) had shipped
`onRouteDiversionWeight = 0.8` with AC5's strict-inequality clause waived; the
2026-12-23 manual review asked for more eager mineral collection, and this
retune makes the isolated comparison strictly positive without a waiver.

On the single-level ring sorties the retuned bot re-measures ring 1 grind
**33.1 min** (in-window of its 30–90 window) and ring 2 grind **60.2 min**
(in-window of its 60–180 window) at that time; once the arena began modelling
the hex strength/weakness charge (AH-0MXHFY230007CTR8) the same lines read
38.8 min (in-window) and 55.8 min (within-tolerance), after the edge
clearance term retired (AH-0MXROBAX0002NNT0) they read 39.3 min (in-window)
and 51.1 min (within-tolerance), the producer-approved Quake/Arc AOE radius
increase (AH-0MXTO6GDK003K79Y) re-measured ring 2 to 57.3 min (ring 1 unchanged
at 39.3 min), and judging bounded hazards on their raw route
(AH-0MXROBKRU0035UDM) re-measured them to **39.4 min** (in-window)
and **57.8 min** (within-tolerance). The ring-timing and one-level-income
artifacts and quoted figures were re-recorded
(`docs/dev/ring-timing-baseline.json`,
`docs/dev/one-level-income-baseline.json`, `docs/EVALUATION.md`,
`docs/BALANCING.md`, the GDD §8.2 and `docs/OUTER_LOOP_CANDIDATES.md`).

**Producer ruling (2026-12-18, `AH-0MXLSW8A6009B3KE`):** option (a) — ship at
the then-compiled default (`onRouteDiversionWeight = 0.8`) and waive AC5's
strict-inequality clause for the three-seed campaign; the figures above are
the recorded evidence after the 2026-12-23 review follow-up. The
production-guard consequences are in `src/ai/eval/botChurn.ts`: `minerals` and
`enemiesDestroyed` are non-regression counters with
`CHURN_COMBAT_COUNTER_TOLERANCE` (5 %, so an equal draw passes and only a
larger drop regresses), and `avoidableHits` gets an absolute zero-baseline
allowance of `CHURN_AVOIDABLE_HIT_ALLOWANCE` (1 hit per run) on top of the
relative tolerance, so a single stray hit in a three-seed campaign is not a
regression.

#### Measured campaign effect — thin-screen collection licence (AH-0MY6201HX008YXIR · AC4)

The licence was measured on the same shipped campaign (seeds 1–3, 18 000 ticks)
with the documented pre-change arm (`--pre-change`: the four kill switches
zeroed on the compiled defaults) and two arms that fly the shipped `Default`
preset's competent block, including a campaign wave clock
(`--preset Default --wave-clock`, which feeds the bot the shipped timed-wave
signal the arena campaign normally leaves as `wave: null`):

```bash
node scripts/bot-churn.mjs --pre-change --out eval-output/churn-licence-baseline
node scripts/bot-churn.mjs --preset Default --wave-clock \
  --tunable collectionLicenceBodyThreshold=0 --out eval-output/churn-licence-off
node scripts/bot-churn.mjs --preset Default --wave-clock \
  --out eval-output/churn-candidate
node scripts/bot-churn.mjs --compare \
  eval-output/churn-licence-baseline/churn-report.json \
  --out eval-output/churn-candidate
```

The `--preset Default` licence-off arm is the shipped preset's pre-change
behaviour (its `engagementPriorityEnabled` hard primary kept the bot on
`engage-enemy` the whole run); the documented pre-change arm is the
churn/purposefulness guard baseline, whose figures the `--compare` command
checks. The kill switch itself is exact: the compiled defaults and every
pre-change fixture are byte-identical, covered by the unit tests in
`goals.test.ts` / `commitment.test.ts`.

| Figure (mean per deployment) | Documented pre-change arm | Shipped Default preset (licence off) | Shipped Default preset (candidate) |
|---|---|---|---|
| Minerals collected | 493.33 | 75.00 | **500.67** |
| Minerals / minute | 98.67 | 15.00 | **100.14** |
| Power-ups collected | 31.00 | 15.00 | **40.00** |
| Enemies destroyed | 319.67 | 511.33 | **412.00** |
| Avoidable hits | 0 | 1.33 | **0** |
| Goal-switch rate (per s) | 0.1189 | 0 | **0.0811** |
| Mean committed hold (s) | 9.14 | 300 | **11.96** |
| Turn duty cycle | 0.6601 | 0.2491 | **0.5540** |
| Turn flips | 19.33 | 0 | **0** |
| Turn reversals | 172.67 | 122.67 | **89.67** |
| Forward toggles | 692.67 | 28 | **445.00** |
| Reverse presses | 0 | 0 | **0** |
| Turn presses (reported) | 431.67 | 310.00 | **361.33** |

Against the documented pre-change arm the candidate collects **more gross
minerals** (493.33 → 500.67, +1.5 %) and **more power-ups** (31.00 → 40.00,
+29 %), keeps **avoidable hits at zero** (0 → 0, also better than the shipped
preset's licence-off arm at 1.33), destroys more enemies (319.67 → 412.00),
and improves every churn/purposefulness guard: goal-switch rate falls
0.1189 → 0.0811 (and improves on each seed), mean committed hold rises
9.14 s → 11.96 s (improves on each seed), and every turn-churn counter is
lower or equal (all well inside the 5 % tolerance). Against the shipped
preset's own pre-change arm the collection rise is much larger (75.00 →
500.67 minerals, 15.00 → 40.00 power-ups) while avoidable hits fall 1.33 → 0.
The measured per-seed minerals are 538 / 520 / 444 against the documented
pre-change arm's 546 / 523 / 411: seeds 1–2 are within the campaign's cross-seed
chaos (−1.5 % / −0.6 %) and seed 3 collects 8 % more, while the pooled figure
rises; power-ups rise on all three seeds (42/48/30 vs 36/37/20). The remainder
of the churn table stays inside the documented `CHURN_TURN_COUNTER_TOLERANCE`
(5 %) and `churnRegressions` reports no regression (`--compare` exits 0). No
pinned experience-target or fixture baseline moves, because the compiled
defaults that those baselines fly stay byte-identical.

### 9.2 Behaviours

- **`collect`** (mineral/power-up/secure-life): approach and scoop, braking
  via the forward model so the ship arrives rather than barrelling through,
  and using reverse retro-thrust only to correct an **imminent overshoot**
  (AH-0MV2WJSY70070HK2 · AC2).
  The `secure-life` goal restricts this behaviour to live Extra Life drops.
- **`engage`** (enemy/asteroid/boss): line the target up inside
  `engagementRange`, then hold the **aim axis** and coast so the forward-
  firing weapon stays on target (aim/fire reasoning, AC3) instead of aiming
  only by accident of travel. The `engage-boss` goal restricts the target set
  to the boss alone (AH-0MVBMESIE003YQ68 · AC3). A target whose velocity is
  exposed is **led** — the objective is the iterated intercept rather than the
  current position
  (AH-0MV1DUSM2005HL98 · AC2, [section 9.8](#98-rotation-skills-ah-0mv1dusm2005hl98)).
  Inside `reverseRetreatRange` it retreats under reverse thrust while
  keeping its nose on the target (kiting) **only when a genuine threat is
  present** — an incoming threatening shot or an imminent hazard collision —
  never merely because the target is close (AH-0MV2WJSY70070HK2 · AC3). The
  imminent-collision half uses the predictive hazard test when the bot has a
  velocity estimate for the hazard, and the positional `dangerMargin` rule
  otherwise ([section 9.10](#910-predictive-hazard-avoidance-ah-0mvi4qdn90037din)).
  One hazard-driven kite is a **bounded correction**: `reverseKiteBurstMs`
  (shipped `Default` **500 ms**, `0` in the compiled factory defaults, which
  keeps the unlimited pre-change kite byte-identical) buys at most that much
  reverse per threatening episode and the kite then rests, re-arming only
  after the threat has cleared (AH-0MY8QWVK20045ADQ, [section
  9.21](#measured-campaign-effect-ac4)). A threatening incoming shot still
  kites for as long as it threatens.
- **`evade`**: head away from the weighted centroid of the shots that
  threaten the ship (predictive path-around, AC2), not merely direction
  rejection.
- **`reposition`** (the **sweep** fallback): while nothing is actionable the
  ship patrols an orbit around the playfield centre — `patrolRadius` (px) wide,
  advancing at `patrolAngularSpeed` (rad/s) — steering at the moving orbit
  point through the usual safety fan, so it never freezes with a zero intent
  (AH-0MX8U1T4T006UYOG · AC2). `repositionRadius` is the arrival tolerance: the
  ship stops thrusting inside it instead of micro-positioning onto the exact
  orbit point (AH-0MWJ1680Z001QYV2 audit rejection). There is no idle branch:
  when the ship is already on the orbit point it follows the orbit's tangent.
  The goal is only valid while nothing is actionable
  ([section 9.1](#91-goals-and-priorities)).

### 9.3 Survival is a hard constraint (AC4)

Every behaviour routes its intent through the pure `planSteering` helper,
which samples a **fan of bearings around the objective**, evaluates each one
for predicted clearance against hazards and incoming fire, and picks
the safe bearing that best trades objective progress for clearance. The four
arena edges are a **wrap, not a wall** (see
[section 9.11](#911-wrap-aware-torus-model-ah-0mvmisf0q00314lg)), so reaching
an edge neither makes a bearing unsafe nor discounts its clearance
(AH-0MXROBAX0002NNT0). Hazards
are evaluated at their **predicted** positions when the bot has a velocity
estimate for them (and `hazardPredictionEnabled` is on): a bearing is also
unsafe when the ship and a moving hazard are predicted to come within
`threatRadius` inside `hazardPredictionHorizon`
([section 9.10](#910-predictive-hazard-avoidance-ah-0mvi4qdn90037din)). When
no bearing is safe it takes the greatest-clearance bearing — the least-bad
escape — so the ship always moves rather than freezing. The never-suicide
property therefore holds regardless of which goal is committed.

### 9.4 Single-sourced tuning (AC5)

All competent-bot numbers live in `COMPETENT_BOT_TUNABLES`
(`src/ai/framework/competent/tunables.ts`): the priority bands, ranges,
safety margins, steering-fan/scoring weights, playfield size, aim-lead
parameters and the commitment/world-model overrides. The human-like input
cadence itself is the governor's `reactionTimeMs`
([section 5](#5-brain--policy)); the competent tunables set a compatible
`minCommitSeconds` so a goal cannot be re-picked faster than a human can
change input. The rotation-skill knobs — `skill`, `maxAimErrorRad`,
`aimErrorRad`, `aimErrorDecay`, `aimErrorResetDistance`, `aimLeadEnabled`,
`aimLeadAlignSeconds`, `aimLeadIterations` — live in the
same two sources ([section 9.8](#98-rotation-skills-ah-0mv1dusm2005hl98)),
as do the predictive-hazard-avoidance knobs `hazardPredictionEnabled` /
`hazardPredictionHorizon`
([section 9.10](#910-predictive-hazard-avoidance-ah-0mvi4qdn90037din)).
Reverse-thrust gating and timing live in the same two sources — see
[section 9.7](#97-reverse-thrust-ah-0mv2wjsy70070hk2).  The reverse forward
model consumes live reverse physics from the snapshot
(`reverseAcceleration` / `reverseMaxSpeed`, default/override entries like the
forward terms) — see [section 9.7](#97-reverse-thrust-ah-0mv2wjsy70070hk2).

**The physics terms are fallback defaults + tuning overrides, never the
ship's truth (AH-0MV85WH2V005NZTX).** `playerSpeed`, `frictionDeceleration`
and the reverse pair are *not* authoritative: the steering layer resolves
them against the snapshot's live thruster config with the precedence
`explicit tuning override > live ship config > compiled default` (the
`resolvePlayerSpeed` / `resolveFrictionDeceleration` / `resolveReverse*`
helpers in `tunables.ts`). A value equal to the compiled default is a
fallback and loses to the live config; a value differing from the compiled
default — e.g. a `GymBotTuning` slider or a persisted config — is an explicit
override and wins over the live config. The compiled defaults mirror the
shipped ship config (`playerSpeed: 175`, `frictionDeceleration: 100`,
`reverseAcceleration: 200`, `reverseMaxSpeed: 120`), so a ship running
defaults behaves bit-for-bit as before (default-equivalence).

### 9.5 Module layout

| Module | Responsibility |
|---|---|
| `competent/tunables.ts` | Single source of tuning + `resolveCompetentTunables`. |
| `hazardVelocity.ts` | Bot-side hazard-velocity tracker (position deltas → clamped velocity). |
| `hazardMotionModel.ts` | Class-shaped trajectory sampler: per-movement-class path over the horizon → minimum separation (and the shared closest-approach primitive). |
| `competent/steering.ts` | Pure bearing fan, safety evaluation, predictive hazard avoidance, forward model, intercept solve. |
| `competent/goals.ts` | The registered goals (survival, boss-focus, collection, engagement, reposition) and their utility bands. |
| `competent/behaviours.ts` | collect / engage / evade / reposition. |
| `competent/index.ts` | `createCompetentBotBrain()` factory. |

### 9.6 Wiring

`PlayScene`'s demo bot feeds `this.botBrain.decide(buildBotSnapshot(this),
dt)` into the human-like governor (instead of the legacy `decideBotIntent`),
and resets the brain on run (re)start. The competent brain keeps the legacy
adapter as its default fallback, so the demo still behaves sensibly if a
behaviour declines.

### 9.7 Reverse thrust (AH-0MV2WJSY70070HK2)

The demo bot reserves reverse thrust for **trouble and correction** — an
imminent overshoot or a genuine threat — never for routine positioning
(AC1–AC5). This tightens the earlier first-class reverse-thrust feature
(AH-0MV1J0OHP0072XA5), which the producer rejected for using reverse far too
often:

- **Brake assist restricted to imminent overshoot (AC2).** While closing on
  a collection or combat target, the `collect`/`engage` behaviours request
  reverse only when the remaining gap to the target falls within the
  imminent-overshoot threshold (`reverseImminentOvershootGap`, default
  `2 × collectArrivalRadius`) **and** the forward model would overshoot
  (`mayThrust` is `false`).  During a normal approach the ship coasts on
  friction; `mayReverse` exposes the predicate and never fires when the ship
  is stopped, the gap is above the threshold, or reverse braking is disabled.
- **Heading-aware reverse removed entirely (AC1).** The governor no longer
  latches a reverse mode when the travel bearing is behind the nose.  The
  ship always **turns to face** its travel bearing (including 180° turns),
  so no reverse press is emitted from this path.  The
  `reverseHeadingThresholdRad` / `reverseHeadingHysteresisRad` tunables and
  their latch are gone.
- **Kiting restricted to genuine trouble (AC3).** The `engage` behaviour
  retreats under reverse inside `reverseRetreatRange` only when there is an
  actual threat — an incoming shot flagged as threatening, or a hazard within
  `dangerMargin` (imminent collision).  Calm close combat no longer holds
  reverse.
- **Config-respecting enable flag (AC4).** `Player.isReverseEnabled()`
  is carried through `buildBotSnapshot()` → `BotSnapshot.reverseEnabled` →
  `BotWorld.reverseEnabled` and into the governor's `BotControlContext`. Every
  reverse intent is gated on it (intent **and** flag, defence in depth), so a
  player who switched the retro-thruster off sees `reverse: false` on every
  bot input and today's behaviour unchanged.
- **Human-like reverse cadence (AC5).** When reverse is legitimately
  requested, the governor holds each press for a duration drawn from
  `[reversePressMinMs, reversePressMaxMs]` (reduced by a per-press gentle
  factor), using separate seeded RNG streams so the forward press sequence is
  unchanged. The bot never toggles reverse every frame.

**Reflex vs. cadence (AH-0MWPD1IH8005GHSK).** The reverse *request* is a fast
braking reflex, exactly like forward thrust: while the chosen bearing stays
committed for the human reaction window, `BotInputGovernor.update`
re-evaluates `decision.reverse` every tick (the same `else if (typeof
decision.thrust === 'boolean')` branch) so a brake engages on time instead of
overshooting inside a held pulse. The human-like element is the *press
duration* hold (`reversePressMinMs`/`reversePressMaxMs`), which keeps the key
down for a perceptible burst rather than toggling it frame by frame. The
committed target *bearing* (`dirX`/`dirY` plus the cardinal booleans,
`longTravel` and `aim`) is what the reaction cadence governs: it is held for
`reactionTimeMs` and only re-chosen at a commit. So a cadence assertion must
project out both fast-reflex fields (`thrust` **and** `reverse`) and compare
the held bearing — otherwise an in-window brake reads as a cadence failure.

The relevant tunables are single-sourced in `COMPETENT_BOT_TUNABLES`
(`reverseBrakeEnabled`, `reverseImminentOvershootGap`, `reverseRetreatRange`)
and `BOT_HUMAN_INPUT_TUNABLES` (`reversePressMinMs`, `reversePressMaxMs`,
`reversePressGentleMinPct`, `reversePressGentleMaxPct`, plus the two human
limits `reverseReleaseHoldMs` and `reverseCooldownMs` documented under
§9.21).  The reverse *request*
is re-evaluated every tick like forward thrust; only the press duration is
humanised, and the committed bearing is held for `reactionTimeMs`.  A
deterministic seeded run pins the regression: the restricted model cuts
reverse presses over an integration demo window from 38 to 9
(528 → 138 reverse ticks) versus the pre-change baseline.

**The reverse forward model consumes the live reverse physics
(AH-0MV85WGOO0066I9X).** The `collect`/`engage` brake-assist does not just ask
"would the ship overshoot": it models the correction with the ship's snapshot
`reverseAcceleration` and `reverseMaxSpeed` (default/override fields with the
same precedence as `playerSpeed`/`frictionDeceleration` — explicit tuning
override > live ship config > compiled default, all coinciding at the shipped
`200`/`120`).  A reverse press decelerates the ship at the live reverse
acceleration (the game model suppresses friction while the press is held), so
the reverse-assisted stopping distance is `v²/(2·a_r)`.  Reverse is requested
only when that distance fits inside the remaining gap — a press that cannot
stop the ship in time is futile and is suppressed (the pre-AC1 model omitted
reverse physics entirely) — and only while the approach speed is within the
ship's configured retro envelope (at or below the live reverse max speed), so
a player who capped the retro lower sees the bot reserve it for gentler
corrections.  The rule therefore remains strictly trouble/correction: it can
only narrow the circumstances in which reverse fires, never widen them.

#### Observing the retro-thruster

Because reverse is deliberately reserved for trouble, it is easy to miss. On
screen it reads as the **nose (front) engine flame** — the full-size
forward-pointing flame at the hull front, while the forward engines fire at
the rear — and it fires in only two situations: the final
`reverseImminentOvershootGap` (36 px) of an approach (imminent-overshoot
brake) and a threat escape inside `reverseRetreatRange` (90 px) while the nose
stays on the aim target (kiting) — and the hazard-driven kite is bounded by
`reverseKiteBurstMs` (shipped `Default` 500 ms), so one collision threat buys
one deliberate burst rather than a sustained retreat
(AH-0MY8QWVK20045ADQ). A deterministic 60 Hz run with the shipped
ship physics and seed `0x0b16` measures it directly in
`src/ai/framework/competent/competentBot.integration.test.ts` ("reverse
overuse regression bound"); the individual gates are covered by the
calm-vs-threat unit tests in `behaviours.test.ts` and `steering.test.ts`.

> History: the parent feature AH-0MV1J0OHP0072XA5 introduced reverse; the
> producer's review follow-up AH-0MV2WJSY70070HK2 restricted it to
> trouble/correction. See that item's RCA for why the original, more frequent
> reverse was replaced.

### 9.8 Rotation skills (AH-0MV1DUSM2005HL98)

The Asteroids turn now ramps angular velocity (`asteroidsRotationAcceleration`
/ `asteroidsRotationDeceleration`, [section 2.2 of the
game-design document](Game%20Design%20Document.md#22-movement)), so a release
chosen on the **instantaneous** heading error leaves the hull coasting a few
degrees past (or short of) the target and the forward-firing weapon misses.
This feature makes the demo bot aim with that inertia and lead moving targets.
It lives entirely in the shared `src/ai/` code, so `PlayScene` and the
bot-tuning gym fly identically.

- **Inertia-aware turn hold (AC1).** `toAsteroidsInput`
  (`src/ai/botHumanLike.ts`) resolves the turn from the ship's **predicted stop
  heading** = live facing + `angularStopDisplacement(angularVelocity,
  rotationDeceleration)` (`src/utils/movementModel.ts`) instead of the raw
  error: it keeps turning while the predicted stop is outside
  `alignmentToleranceRad`, and applies the **opposite** turn when the coast
  would overshoot (braking the spin) — except inside the reversal hysteresis
  margin (§9.12), where the turn is released so a small overshoot coasts out.
  The governor threads the ship's live
  `angularVelocity` and rotation config through `BotControlContext`, so no
  rotation constant is hard-coded in the bot layer. With `angularVelocity = 0`
  the predicted stop equals the current heading and the result is
  byte-for-byte the legacy release.
- **Lead prediction (AC2; AH-0MWR04X10002VNDG, AH-0MWR04ZDU0005O8J,
  AH-0MWR051U6003BDB9).** `engage` solves the **iterated intercept**: the
  target advances over the ship's estimated time-to-align plus the shot's time
  of flight, refined for `aimLeadIterations` passes.
  - **Velocity source (tracked → snapshot → current).** The lead velocity is
    resolved with an explicit precedence — the **bot-side tracker's** estimate
    for the target's stable id (`BotWorld.hazards[].vx/vy`, the same estimate
    the hazard predictor consumes), then the snapshot's optional `vx`/`vy`
    (sourced from entities that expose a physics body — `Asteroid`,
    `LaneTraffic`), then the current position (AH-0MWR04X10002VNDG · AC1). The
    first step is what leads scripted formation/`chaser`/`diver`/`patroller`
    enemies, whose motion the snapshot seam does not carry. A zero/absent
    estimate falls through the list, so a cold start reduces exactly to the
    current position. The source is held at the pre-change snapshot fallback
    in the avoidance sweep and in the pinned aim-accuracy baseline
    (`aimLeadFromTracker: false`), so neither comparison is moved by an aim
    feature.
  - **Live shot speed (AC2).** The time-of-flight speed is the **ship's own**
    travelling-shot speed (`resolveShotSpeed`: explicit tuning override > live
    ship speed > the compiled `shotSpeed` default, `PLAYER_BULLET_SPEED` =
    **350 px/s**). It replaces the enemy-bullet tell constant
    (`assumedBulletSpeed`, 200 px/s) that was reused here before this feature;
    `assumedBulletSpeed` now models **enemy fire tells only** and is never the
    ship's time of flight.
  - **Live turn time (AC2).** The alignment term is derived from the ship's
    live rotation model (`resolveAimAlignSeconds` → `deriveTurnAlignSeconds`,
    acceleration/deceleration + `angularStopDisplacement`), with the fixed
    `aimLeadAlignSeconds` retained only as the no-config fallback.
  - **Class-sampled intercept (AC3).** When the tracked estimate names a real
    movement class, the lead advances the target along its **sampled class
    trajectory** (`advanceHazardMotion`, the same definition the hazard
    predictor uses in
    [section 9.10](#910-predictive-hazard-avoidance-ah-0mvi4qdn90037din)) and
    re-estimates time of flight each iteration; a `roamer`, an unknown/absent
    class, a disabled motion model or a stationary target falls back to the
    pure `interceptPoint` constant-velocity solve **bit-for-bit**. The reusable
    sampler scratch lives on `aimMotion`, so the per-tick solve allocates none.
  - **Seam-aware (torus).** Both the lead solve and the route to the aim point
    run on the torus (AH-0MVT2VZR7000GS15), so a target whose shortest path
    crosses an edge is led and aimed at through that edge.
- **`skill` aim error (AC3).** A single normalised `skill` tunable in
  `BOT_HUMAN_INPUT_TUNABLES` (default **1.0**) perturbs the committed aim
  bearing by a seeded error whose bound is
  `maxAimErrorRad × (1 − skill)` (default **0.35 rad**). The draw lives in a
  dedicated governor RNG stream, so the press-length sequences are unchanged;
  `skill = 1` returns the decision untouched and consumes no draw. Only
  intents flagged as **aim** (`SteeredIntent.aim`, set by `engage` when it
  holds its weapon axis) are perturbed, so the survival/evade tier is never
  degraded.
- **Adaptive aim error (AH-0MWR057Q8004PBOD · AC4).** `aimErrorRad`
  (default **0.02 rad**) is a live, *learning* aim error, independent of
  `skill`: only **aim** intents that carry the engaged target's bot-side id
  (`SteeredIntent.targetId`, set by `engage`) are perturbed, from a sibling
  seeded stream (`seed + 5`) so the `skill` and press sequences are unchanged.
  Every confirmed hit on that target — delivered through the shared
  `notifyAimHit` seam (`CombatScene.onPlayerBulletHitEnemy` →
  `src/ai/aimHit.ts`) — multiplies the live error by `aimErrorDecay` (default
  **0.5**), floored at 0. The full error returns after a **repositioning
  move**: the ship having moved `aimErrorResetDistance` px (default **60**,
  torus-aware, measured from its position at the last hit) or changing
  engagement target. `aimErrorRad = 0` consumes no draw and is byte-for-byte
  the pre-adaptive behaviour. All three knobs are live sliders; the boss has
  no bot-side id in the hit seam, so it keeps the fixed `skill` error only.
  The curated promo presets pin `aimErrorRad = 0` so their seed-tuned
  recordings stay byte-identical to the pre-adaptive baseline (no draw at 0);
  the shipped gameplay `Default` config carries the live 0.02 rad error.
  When **aim damping** is on (§9.12), the error *angle* is drawn once per
  magnitude (arm, decay, reposition re-arm or target change) and held between
  hits, so the fallibility biases the aim instead of jittering the bearing
  every reaction; with damping off it is redrawn every commit, as before.
- **Aim damping (AH-0MWT4BBYO0085CN8 · RAC1).** The producer's play-test of
  the aim-accuracy epic showed the bot **oscillating again in both the turn
  actuator and the forward/backward control**. Two damping knobs, both live
  and both switched on in the shipped `Default` preset; the factory defaults
  stay off, so every pre-change harness baseline is byte-identical:
  - **`aimDampingEnabled`** (toggle, factory **off**, shipped preset **on**)
    is the master switch. With it on, an established **aim** turn direction
    cannot flip for `aimTurnHoldMs`, and the adaptive aim-error angle is held
    between hits (above). With it off the governor is exactly the pre-change
    code.
  - **`aimTurnHoldMs`** (default **300 ms**, the reaction window) releases a
    requested aim reversal inside the window instead of pressing the opposite
    key, so the closed-loop turn coasts through an overshoot rather than
    dithering left/right. The per-tick *release* is untouched — aim precision
    is unchanged, and `0` disables only the flip hold.
- **Standoff hysteresis (AH-0MWT4BBYO0085CN8 · RAC2).**
  `engagementRangeHysteresis` (default **40 px** in the shipped preset, **0**
  factory) makes the engage behaviour's in/out-of-standoff decision sticky:
  once inside `engagementRange` it stays inside until the target is
  `engagementRange + band` away, and outside it keeps closing until it is back
  inside. The same state gates the reverse brake, so thrust and reverse cannot
  chase each other across the boundary. A `0` band is the pre-change
  single-boundary rule. With the **weapon-aware engagement** rule on
  ([section 9.22](#922-weapon-aware-engagement-distance-ah-0mxlufs5t001g8dj),
  AH-0MXLUFS5T001G8DJ) the derived standoff replaces `engagementRange` as the
  band's centre; the stickiness is unchanged.
- **Oscillation measurement (RAC3).** Two deterministic harnesses, both
  folded by the same `countControlOscillation` rule (turn sign flips,
  thrust/reverse on↔off transitions, and forward↔reverse **drive sign flips**
  — the "lunge" count):
  - `src/ai/eval/oscillation.ts` drives the shipped competent brain, the
    shipped `BotInputGovernor` and the shipped `AsteroidsModel` against a
    scripted target that breathes across the standoff boundary while its
    bearing sweeps (the two live symptoms). Both arms see the identical
    script, so a change in the counts is attributable to the damping.
    `src/ai/eval/oscillation.test.ts` asserts the shipped arm is strictly
    below the pinned pre-fix baseline (`src/ai/eval/oscillation.baseline.json`)
    and below the documented caps.
  - `runAimOscillation` in `src/ai/eval/aimAccuracy.ts` runs the **live
    arena fight** with the arena's opt-in `measureControlInputs` trace and
    `liveControlContext` (the ship's angular velocity, rotation model and
    reverse flag, as the game supplies them), reporting the same counts beside
    shots/hits/hit-rate/miss-distance per movement class and seed. Its pre-fix
    observation is pinned in `src/ai/eval/aimOscillation.baseline.json`.
- **Live tuning (AC4).** `skill`, `maxAimErrorRad`, `aimErrorRad`,
  `aimErrorDecay`, `aimErrorResetDistance`, `aimLeadAlignSeconds` and
  `aimLeadIterations` are sliders and `aimLeadEnabled` a toggle in
  `BOT_TUNING_NUMERIC_FIELDS` / `BOT_TUNING_TOGGLES`
  ([section 12](#12-tuning-the-bot-live-the-bot-tuning-gym)), applied live by
  `GymBotTuning` exactly like the existing knobs. The posture knobs
  `holdFireEnabled` (toggle), `holdFireHorizonSeconds` and
  `holdFireLineRadiusPx` (sliders) sit on the same surface — see
  [section 9.13](#913-hold-station-posture-stay-still-and-shoot-ah-0mww2pfu8001j0pm).
- **Validation (AC5).** `src/ai/botHumanLike.test.ts` covers the turn hold,
  the skill error and the adaptive decay/re-arm/determinism,
  `src/ai/framework/competent/steering.test.ts` and `behaviours.test.ts` cover
  the intercept solve and the engage aim/target id, and
  `src/ai/botRotationSkills.integration.test.ts` wires the shared
  competent brain + governor + shipped `AsteroidsModel` into a deterministic
  60 Hz run that tracks an off-axis moving enemy with a settled bearing error
  ≤ **0.05 rad**, and zeroes the live adaptive error in under repeated hits.
- **Accuracy harness (AH-0MWR05EZE0044Z01 · AC5).** The proof that the solve
  is more accurate is a number, not an opinion:
  `src/ai/eval/aimAccuracy.test.ts` measures the **shipped** aim path in the
  headless arena over a fixed seed list (`AIM_ACCURACY_SEEDS` = `[1, 7, 42]`),
  `AIM_ACCURACY_TICKS` = 1 800 ticks at `AIM_ACCURACY_DT` = 1/60 s, one
  scenario per movement class (`chaser` / `diver` / `patroller` / `formation` /
  `roamer`). Each shot is graded by `tallyAimShots`: **hit rate** =
  `shotsHit / shotsFired` and **mean miss distance** = the mean of
  `ArenaAimShot.missDistance` over shots that did not connect with the aimed
  target. The current solve is measured with `aimErrorRad = 0`
  (`runAimAccuracy({ aimErrorRad: 0 })`) so the comparison is of the solve, not
  of the fallibility knob; the pre-change baseline is reproduced with
  `aimLeadFromTracker: false` and pinned in `src/ai/eval/aimAccuracy.baseline.json`.
  The regression test `beats the pinned pre-change baseline, pooled, with
  aimErrorRad = 0` asserts the **pooled hit rate** is strictly higher and the
  **pooled mean miss distance** strictly lower, printing the per-class
  before/after table (`formatAimAccuracyComparison`) on failure. Recorded
  pooled reached **0.5624 vs 0.5099** hit rate and **22.3498 vs 23.6664** px
  mean miss distance (current vs baseline). The fixture is a recorded
  observation: a future deliberate tuning change must re-baseline on purpose,
  never silently re-snap it to pass.

### 9.9 Live thruster config carried in the snapshot (AH-0MV85WFWD0029DL7)

The `BotSnapshot` player carries the ship's **live thruster physics** so the
bot sees exactly the tuning the player configured, with no hard-coded physics
in the decision layer:

- `Player.getThrusterConfig()` exposes the forward trio
  (`thrustAcceleration` / `maxSpeed` / `frictionDeceleration`) plus the
  reverse trio (`reverseEnabled` / `reverseAcceleration` / `reverseMaxSpeed`),
  mirroring the `getRotationConfig()` precedent by reading the live/effective
  `_config`.
- `buildBotSnapshot` copies it onto `BotPlayer.thruster` through the
  optional `getThrusterConfig` seam on `BotPlayerSource` — when the source
  does not expose the getter the field is omitted, so pre-existing sources
  (and the fixture snapshots the harness builds) keep today's exact shape.
- `BotWorld.player` passes the snapshot player through unchanged: no
  re-derivation and no live-game access inside the decision layer.
- The shipped demo path (`PlayScene._advanceDemoBot` →
  `buildBotSnapshot(this)`) and the bot-tuning gym (`GymBotTuning` source)
  pick the values up automatically because the live `Player` satisfies the
  seam.

**Fallback/override precedence (AH-0MV85WH2V005NZTX).** The steering layer
resolves the carried physics against the tunables with `explicit tuning
override > live ship config > compiled default` ([section 9.4](#94-single-sourced-tuning-ac5)): at the compiled defaults the live config wins bit-for-bit
as before, while a `GymBotTuning` override (a value differing from the
compiled default) wins over the live config — through the same
`resolveCompetentTunables` seam in `PlayScene` and the bot-tuning gym
(`GymBotTuning`), so the gym and the shipped demo can never resolve the
tunables differently.

### 9.10 Predictive hazard avoidance (AH-0MVI4QDN90037DIN)

The demo bot avoids **where a moving hazard will be**, not just where it is
now. Aim lead ([section 9.8](#98-rotation-skills-ah-0mv1dusm2005hl98)) covers
leading a target; this section covers the avoidance half.

- **Bot-side velocity estimation (AC1).** The snapshot seam exposes no
  per-archetype entity velocity for formation enemies, so `buildBotSnapshot`
  assigns every enemy a **stable bot-side `id`** (a module-local `WeakMap`
  keyed by the source object; a source that already exposes a numeric `id`
  keeps it) and `trackHazardVelocities(memory, snapshot, dt)`
  (`src/ai/framework/hazardVelocity.ts`) derives each live hazard's velocity
  from its position delta across consecutive decision ticks, divided by the
  injected `dt`. The estimate lives in `BotMemory.hazardVelocities` (keyed
  `enemy:<id>` / `boss`), so it is deterministic for an identical
  snapshot+`dt` sequence and is cleared by `resetBotMemory`. Spurious jumps
  (wrap-around, respawn, teleport) are clamped to
  `HAZARD_MAX_ESTIMATED_SPEED` (900 px/s); a hazard with no history, no
  estimate, or no stable id is treated as **stationary** (today's
  behaviour); an unseen hazard keeps its last estimate for
  `HAZARD_VELOCITY_STALE_TICKS` (30) ticks before it is pruned.
- **Predictive steering (AC2).** `evaluateDirection` keeps the positional
  `dangerMargin` rule and, when `hazardPredictionEnabled` is on and the
  hazard's estimate is non-zero, additionally solves the closest approach of
  the ship (at the candidate bearing's speed) and the hazard over
  `hazardPredictionHorizon`, rejecting the bearing when they come within
  `threatRadius` — the same relative-motion primitive the incoming-fire
  prediction uses. The `engage` behaviour's kiting gate calls the shared
  `hazardThreatensPlayer` predicate, so "imminent hazard collision" means the
  same thing in both places. With prediction off — or a stationary/untracked
  hazard — both paths reduce bit-for-bit to the positional rule.
- **Class-shaped sampling (AH-0MWM0C9F9006HNXV; per-class horizon
  AH-0MWM0CB2Q003Y6AB; reconciled and shipped on by AH-0MWOKL79Z0051ZXO).** A
  single fixed-velocity solve predicts a curving hazard where it *was*.
  `predictMinimumSeparation` (`src/ai/framework/hazardMotionModel.ts`) instead
  advances the hazard's **movement-class trajectory** over its class-scaled
  threat window in a fixed sample count (`ceil(horizon / 0.05 s)`, capped at
  64 — no clock, no RNG) and returns the minimum separation over the sampled
  path with its time. The class models are documented approximations built from
  the fitted velocity: `chaser` **pure pursuit** (each sample re-aims at the
  ship's predicted position — the shipped ghost steering's own rule, so the
  fitted curvature is not used as a turn rate), `diver` a committed straight
  dive vector (aimed at the ship before the commit cone), `patroller` a straight
  patrol that runs straight at the ship once in commit range or inside the
  commit cone, `formation` a linear drift that reflects at the arena edges, and
  `roamer` linear extrapolation.
  **One trajectory definition:** `advanceHazardMotion` is the single
  implementation of each class path. The evaluation arena's opt-in
  moving-hostile mode advances its live bodies through the *same* call, so a
  harness profile cannot describe a trajectory the predictor does not (an
  unknown class throws). `src/ai/eval/arena.test.ts` pins that seam and
  `src/ai/eval/hazardMotionSweep.test.ts` is the evidence.
  **One predictive test, every consumer:** `evaluateDirection`'s hazard
  rejection, `hazardThreatensPlayer` and the `engage` kiting gate all call the
  sampler, so a change to the models, the horizon or the toggle lands in all
  three at once. The window is `hazardPredictionHorizon` scaled per movement
  class (`hazardClassHorizonScale`): only a class whose threat is a **discrete
  commit later in the window** is judged further ahead (`diver` 1.4,
  `patroller` 1.25), while a continuous closing geometry (`chaser`) or a
  straight line (`roamer`, `formation`) stays at exactly the configured horizon.
  The **drift** classes also earn a bounded boost from the fitted curvature
  (≤ 1.5×, saturating at `HAZARD_CURVATURE_SATURATION_RATE`), because their
  model is straight and an observed turn is new information; an aiming class
  already models its own turn, so boosting its window would only lengthen the
  predicted chase and make the pilot over-dodge. An exempt engagement target
  keeps only the positional `dangerMargin` rule, never the predictive test. A
  hazard that cannot reach `threatRadius` inside the horizon is dismissed by a
  triangle-inequality **early-out** without sampling (its reported separation is
  a proven lower bound); a class path that stays on its fitted velocity for the
  whole window (`roamer`, or a `formation` that does not reach a bound) returns
  the fixed-velocity solve **bit-for-bit**, which is what makes the sweep's
  straight-line controls provably unaffected; and a stationary hazard, a
  disabled `hazardMotionModelEnabled` or an unknown class reproduces the
  previous positional / fixed-velocity result exactly — on the configured
  horizon.
  **It ships on** (`hazardMotionModelEnabled` defaults to `true`) on the seeded
  per-class sweep evidence in `src/ai/eval/hazardMotionSweep.test.ts`: the
  curving classes record strictly fewer avoidable enemy-body contacts on a
  strict majority of a documented 12-seed list, the chaser arm never regresses,
  and the `roamer`/`formation` controls never increase. Two earlier dark
  defaults' causes were real model errors, both fixed in this item: the chaser's
  constant-turn-rate arc (fitted from the last two position deltas) predicted a
  threat on *every* escape bearing, so the pilot hovered beside a pursuer
  instead of fleeing it; and the chaser's 1.6 horizon made the pilot kite
  instead of fight in `promo-ghost-hunt`. `hazardMotionModel.test.ts` pins the
  default (and `promo-ghost-hunt`'s 45 s survival target stays green with the
  model on) so neither can regress silently.
- **Live tuning (AC3).** `hazardPredictionEnabled` (toggle, default **on**)
  and `hazardPredictionHorizon` (slider, default **0.6 s**) live in
  `COMPETENT_BOT_TUNABLES`, are registered in `src/ai/tuningFields.ts` with
  documented bounds/descriptions, and are applied live by `GymBotTuning`
  exactly like the aim-lead knobs ([section 12](#12-tuning-the-bot-live-the-bot-tuning-gym)).
  The motion model's own knobs are designer-facing too (AH-0MWM0CCJE000AANE):
  the `hazardMotionModelEnabled` toggle (default **on**; off reproduces the
  constant-velocity control arm) and one `hazardClassHorizonScale.<class>`
  slider per movement class (`chaser` 1, `diver` 1.4, `patroller` 1.25,
  `formation` 1, `roamer` 1 — the multiplier on `hazardPredictionHorizon`; the
  sliders are inert while the model toggle is off), applied live without a
  scene restart and carried in `src/data/bot-tuning.json`.
- **Validation (AC4).** `hazardVelocity.test.ts` covers the estimator
  (stable velocity, stationary zero, clamp, stale retention/pruning, reset,
  determinism); `steering.test.ts` and `behaviours.test.ts` cover the
  predicted rejection and the kiting gate against the disabled/stationary
  baselines; and `src/ai/botSteering.integration.test.ts` runs the shared
  competent brain in a deterministic 60 Hz kinematic loop (the steering
  model's own assumption, isolating the prediction from ship inertia) where a
  straight crossing enemy collides with prediction off and is evaded (minimum
  ship–hazard distance ≥ `threatRadius` minus tolerance) with it on.

**Movement classes at a glance.** `advanceHazardMotion`
(`src/ai/framework/hazardMotionModel.ts`) is the single definition of each
class path; the sampler walks it and the evaluation arena's opt-in
moving-hostile mode advances its live bodies through the same call (an unknown
class throws rather than diverging). The table pairs each class with the
prediction that follows from it and how it changes the threat window. The
shipped default values, slider bounds and plain-English descriptions live in
the registry (`src/ai/tuningFields.ts`) and `COMPETENT_BOT_TUNABLES` — this
document names the registry rather than duplicating them, and the bundled
baseline is `src/data/bot-tuning.json`.

| Movement class | Predicted path | Threat window (urgency) | Shipped archetypes |
|---|---|---|---|
| `chaser` | Pure pursuit: every sample re-aims at the ship's predicted position at its observed speed (the ghost steering's own `steerToward` rule); the fitted curvature is deliberately **not** a turn rate | `hazardPredictionHorizon` × the class scale (1), **no** curvature boost — the pursuit already turns the hazard onto the ship | `ghost-chase`, `ghost-ambush`, `ghost-flank`, `ghost-wander`, `grunt` |
| `diver` | Committed straight dive vector inside the ~60° commit cone; before commitment it flies the dive vector at the ship | Longer than configured (1.4) — the discrete dive commit later in the window must be seen early enough | `diver` |
| `patroller` | Straight patrol, switching to a straight attack run inside `HAZARD_PATROL_COMMIT_RANGE` or once aimed at the ship | Longer than configured (1.25) — the patrol→attack switch is a discrete later event | `raider` |
| `formation` | Linear drift plus a reflection at the arena bounds | Configured (1), plus the bounded curvature boost: its model is straight, so an observed turn is new information | the formation archetypes (`scout`, `tank`, `phaser`, `swarm`, `march`, …) |
| `roamer` | Linear extrapolation — the “assume it keeps going” control | Configured (1), same bounded curvature boost | `asteroid`, `harvester`, `lane-traffic`, `orbital-strike` |

**Anchored (free-path) hazards (AH-0MYAIN37B0072UMH).** The epic's five
free-path archetypes — Scout, Tank, Phaser, Swarm, Sine Waver — stopped
drifting as a formation and now fly a bounded shape about their spawn anchor,
but their `movementClass` stays `formation` (that column drives wave balance).
The class model's straight drift is therefore wrong for them, and because
their shapes are bounded it is systematically optimistic. The bot carries the
free-path classification alongside the class (`BotHazardPoint.anchored`,
resolved through the shared `FREE_PATH_ARCHETYPE_PATH_ID` table in
`src/scenes/core/movementPaths.ts` and `isAnchoredHazardArchetype`), and for
the two shapes a **constant-curvature arc** describes well — the Phaser's
circular orbit and the Swarm's spiral (`ANCHORED_ARC_ARCHETYPES`) — it
predicts the hazard along its own fitted turn rate
(`advanceAnchoredHazardMotion`) instead of a straight line: measured over the
shipped shapes, `hazardMotionModel.freePath.test.ts` shows the mean absolute
prediction error falling from 21–26 px to 10–11 px on those two. The other
three shapes (the straight diagonal run, the slow vertical patrol and the Sine
Waver's weave, which reverses inside the horizon) are not described by an arc
and keep the class model byte-identical. The whole behaviour sits behind
`anchoredHazardArcsEnabled` — off in the compiled factory defaults so every
pinned pre-change fixture stays byte-identical, on in the shipped `Default`
preset (`src/data/bot-tuning.json`).

**No enemy–enemy interaction is added (GDD §2.6).** GDD §2.6 makes enemies
pass through one another unconditionally, and neither half of the free-path
change touches that rule: the bot-side anchored model is an *observation* of a
hazard's motion (it decides where the ship should dodge, never where an enemy
may move), and the transit-side classification only picks the wormhole
destination for an enemy that already owns its position. The destination is a
per-entity pure function — its own run, its own anchor, no neighbour input —
so overlapping free-path enemies stay co-located instead of being separated
(`src/scenes/core/spawnTransit.test.ts`, "free-path transit adds no
enemy–enemy collision (GDD §2.6)"). On the roster side the anchor is limited
to the five free-path archetypes: every other shipped archetype — the boss,
the roamers and steerers, the tethered formation archetypes — keeps its
existing model, and a mini-boss wave (a composition of shipped archetypes)
necessarily does too (`src/ai/framework/enemyMovementClass.test.ts`, the
whole-roster completeness guard).

**The disabled-path guarantee is exact.** With `hazardMotionModelEnabled` off,
prediction is the pre-existing constant-velocity solve **bit-for-bit** on the
configured `hazardPredictionHorizon` — the same separation, time and threat
verdict as before the motion model existed. An **unknown movement class**
(fixed-velocity solve) and a **zero-velocity hazard** (current positional
separation) take the same pre-existing path, and even with the model on a class
path that stays on its fitted velocity for the whole window — `roamer` always,
`formation` until it reaches a bound — returns the fixed-velocity solve
exactly. That exactness is what makes the sweep's straight-line controls
provably neutral.

**Evidence.** The seeded per-class sweep
(`src/ai/eval/hazardMotionSweep.test.ts`) records, on its documented 12-seed
list, strictly fewer avoidable enemy-body contacts with the model on for every
curving class on a strict majority of seeds, a chaser arm that never regresses
on any seed, and `roamer`/`formation` controls that never increase. The
deterministic 60 Hz proof (`src/ai/botSteering.integration.test.ts`) flies a
scripted curving chaser twice: the constant-velocity predictor's least
separation is 25.7 px — 4.3 px inside the game's 30 px contact radius — while
the class model stays clear at 38.8 px, and the test pins both margins.

### 9.11 Wrap-aware (torus) model (AH-0MVMISF0Q00314LG)

The playfield is a **torus**: the ship, bullets, asteroids and wrap-aware
enemies cross any edge and reappear on the opposite one. The bot reasons on
that same torus rather than on a bounded rectangle, so a target across a seam
is genuinely nearer and the four edges are no longer walls.

- **One shared geometry.** `src/utils/wrapGeometry.ts` is the single
  implementation: `wrapAxis`, `wrapPosition`, `wrappedAxisDelta`,
  `wrappedDelta`, `wrappedDistance`, `wrappedBearing` and
  `chooseWrappedRoute` (the near-tie hysteresis). The enemy seam modules
  (`src/scenes/core/enemyTargeting.ts`, `enemyWrap.ts`) re-export it, and
  `src/ai/framework/wrapGeometry.ts` is the bot-facing binding (`botWrapWorld`,
  `wrappedDeltaToPlayer`, …). No behaviour carries its own seam maths.
- **Wrapped steering and aim.** `bearingTo` / `interceptPoint` accept an
  optional `WrapWorld`; with it the bearing and the lead solve follow the
  shortest wrapped route (firing off one edge to arrive from the opposite
  one). The legacy `approachIntent` uses the same route chooser.
- **Wrapped nearest-selection and behaviours.** `nearestTarget`,
  `bestWeightedTarget`, the boss/enemy proximity gates, `nearestEnemyDistance`
  and the collect/engage/evade distances measure wrapped distance, so a
  mineral or enemy just across a seam wins. `evade` flees along the wrapped
  route, away from a shot that arrived across a seam.
- **Wrapped threat and hazard prediction.** `predictIncomingFire`, the
  competent `closestApproach` solves and the legacy path-crossing checks use
  the shortest wrapped relative delta, so a seam-crossing shot is predicted
  and dodged. `trackHazardVelocities` wraps its position delta, so a hazard
  that crosses a seam yields its true velocity instead of a clamped jump;
  a respawn/teleport is still clamped.
- **Near-tie hysteresis.** `chooseWrappedRoute` keeps the caller's previous
  route (else the raw route) when the raw and wrapped lengths differ by less
  than `DEFAULT_WRAP_ROUTE_TOLERANCE` (1 px), so a target near the half-width
  cannot flip duplicates tick-to-tick; a genuinely shorter route (by more than
  the tolerance) is always taken.
- **`wallMargin` retired.** The tunable no longer exists: an edge is not a
  wall, so it is neither a safety nor a clearance constraint
  (`botDecision.ts`, `competent/tunables.ts`, `style/fitting.ts`,
  `tuningFields.ts`, `src/data/bot-tuning.json`). A saved config that still
  carries the field loads and ignores it.
- **An edge is not a clearance sink on a wrap arena.** The distance-to-edge
  clearance term is retired from both `evaluateDirection` and the legacy
  `evaluateVector` (AH-0MXROBAX0002NNT0), so a seam-crossing bearing is never
  out-scored by a seam-hugging one; clearance comes only from genuine hazards
  and incoming fire, and `clearanceCap` still clamps and ranks that clearance
  unchanged.
- **Seam crossing rule (AH-0MXRLSINN007930D).** The decision made just before
  a seam crossing is re-anchored rather than recomputed from discontinuous
  post-crossing geometry ("the target is now behind me on the other side of
  the seam"):
  - **Committed-course carry-across-crossing.** A crossing is a raw position
    jump of more than half the torus on either axis between consecutive
    decision ticks. On the crossing tick the bearing chosen on the previous
    tick is carried across it (`applyCommittedCourse` in
    `competent/steering.ts`; state in `BotMemory.committedBearing`, no
    per-tick allocation and no wall clock). The wrapped objective geometry
    must still be within the angular hysteresis
    `committedBearingToleranceRad` (radians); a larger genuine geometry change
    re-chooses immediately.
  - **Hysteresis window.** The carry is bounded by
    `postSeamCrossingWindowSeconds` (1 s compiled default, 60 ticks at 60 Hz):
    when the window expires the normal fan takes over again, so a deliberate
    later course change is never attributed to the crossing. The boundary
    harness reads this same field as its post-crossing measurement window
    ([docs/EVALUATION.md](./EVALUATION.md#boundary-confusion-harness)).
  - **Threat-release escape.** A genuine threat invalidates the carry
    immediately: if the carried bearing is no longer safe under
    `evaluateDirection` (hazards, incoming fire) it is dropped for the fresh
    safe decision, mirroring the invalidation rule of `commitment.ts`.
  - **Knobs and kill switch.** `committedBearingToleranceRad` is a
    `CompetentBotTunables` field wired through `src/ai/tuningFields.ts`, the
    style/fitting path and `src/data/bot-tuning.json` (saved configs that
    predate it still load). Its compiled default is `0` — the kill switch —
    so every pre-change measurement (aim-accuracy, oscillation, engagement,
    the boundary-confusion baseline and the gym-parity fixtures) stays
    byte-identical; the shipped `Default` tuning preset turns the carry on at
    `0.35` rad.
  - **Seam-aware stickiness and bounded hazards.** `holdEngagedTarget`
    (`competent/behaviours.ts`) matches the committed engagement target on the
    wrapped torus within `STICKY_TARGET_RADIUS_PX` (48 px), so a body that
    re-enters through the opposite edge stays the same target. A bounded
    archetype (`wrapAware: false`, e.g. `march`) never crosses a seam, so its
    threat and hazard queries are judged on the raw straight line instead of
    the unreachable wrapped route; `wrapAware` is a single-sourced content
    profile flag defaulting to `true`.
- **Human-like governor preserved.** `src/ai/botHumanLike.ts` is unchanged:
  reaction cadence, W/A/D control mapping, reverse control, seeded aim-skill
  noise and human-feel thrust presses all still apply. Wrap-awareness is a
  **model** property — the same governor flies the wrap-aware bot.
- **Eval parity.** The headless arena (`src/ai/eval/arena.ts`) wraps player and
  enemy bullets at all four edges, expires them by their game lifetimes and
  aims hostile fire along the shortest wrapped path, so eval scores measure the
  same wrap-around world the bot faces in the game
  ([docs/EVALUATION.md](./EVALUATION.md#fidelity-boundary-and-limitations)).

### 9.12 Smooth turning and overshoot tolerance (AH-0MWJ1680Z001QYV2 audit rejection)

The producer's review of the two-layer objective model was
**"still too much left/right turning ... trying to be very precise with its
positioning ... it should allow for a little overshoot and not rely so much on
thrusters for precise positioning"**. The objective layer was not the problem;
the *control* layer was. The ship drifts in a frictionless arena, so chasing a
bearing to a fraction of a degree with A/D — and braking onto every pickup
with S — is both impossible and unwatchable. The governor and the collection
behaviour now treat flying as a coarse, human action.

- **Turning deadband.** `alignmentToleranceRad` is `0.16 rad` (~9°) in the
  compiled factory defaults and **0.26 rad** (~15°) in the shipped `Default`
  preset (AH-0MXLSTZFM0086W20, §9.21): no turn key is pressed for a smaller
  heading error, so the ship simply flies on.
- **Reversal hysteresis.** `turnHysteresisRad` (**0.25 rad**) requires the
  predicted error to exceed the deadband by that margin before an established
  turn is **reversed**. Inside the margin the turn is released instead (the
  small overshoot coasts out) rather than braked with the opposite key. It is
  `0`-able and inert when the ship's live `angularVelocity` is unavailable
  (no coast to predict).
- **Turn-press hold.** `turnPressMinMs` (`30 ms` in the compiled factory
  defaults) holds an established turn key for a human-like burst instead of
  toggling on and off within a reaction; a flip requested inside the window is
  **released**, never dithered to the opposite key. Thrust and reverse are
  untouched, so a safety brake is never delayed. **Aim intents are exempt from
  this hold** — holding the weapon axis on a target is a precision task, so an
  `aim` intent keeps the closed-loop per-tick release (§9.8). Aim intents
  instead get their own, narrower anti-dither guard: with `aimDampingEnabled`
  on, an established aim turn cannot flip for `aimTurnHoldMs` while releases
  stay immediate (AH-0MWT4BBYO0085CN8 · RAC1, §9.8). The shipped `Default`
  preset widens this into a banded press floor and a re-press cooldown — see
  §9.21.
- **Pass-through collection.** Pickups are collected on **contact**, so the
  collect behaviour no longer retro-brakes onto one (`collectReverseBrake`
  defaults to `false`; the retro thruster is still available behind the
  toggle). It flies through the pickup and accepts the overshoot.
- **Overshoot is accepted, not chased.** A mineral/power-up inside
  `collectOvershootMargin` (**60 px**) that is **behind the ship's velocity
  vector** drops out of the collection target set (`isOvershot` /
  `withoutOvershot` in `competent/goals.ts`), so the bot does not U-turn for a
  pickup it has just passed; the pickup becomes collectable again once it is
  ahead. Both the collection goals and the collect behaviour apply the same
  filter, so the goal that is scored is the target that is flown at.
- **Reposition stops at the band edge.** The idle `reposition` behaviour gives
  the forward model `repositionRadius` as its arrival radius, so the ship
  coasts to a stop near the edge of its idle band instead of thrusting at the
  exact playfield centre, overshooting it and drifting back.
- **Measurement.** `src/ai/eval/turnChurn.ts` summarises a per-tick input trace
  (turn duty cycle, turn presses and mean press length, direct left/right
  flips, reversals and course changes, forward toggles, retro presses) and
  reads the arena's recorded input, so any seeded run is measurable.
  `competentBot.integration.test.ts` A/Bs the pre-change and shipped control on
  one seeded scenario; the smoother control halves the turn-key presses and
  cuts the turn duty cycle by roughly a third while keeping the objective
  score, and the bullet-free objective sweep still wins the large majority of
  seeds.
- **Live tuning.** All knobs (`alignmentToleranceRad`, `turnHysteresisRad`,
  `turnPressMinMs` / `turnPressMaxMs` / `turnCooldownMs` — §9.21 — plus the
  `collectReverseBrake` toggle and `collectOvershootMargin` slider) are in the
  bot-tuning surface (`src/ai/tuningFields.ts`) and the bundled baseline
  (`src/data/bot-tuning.json`).

### 9.13 Hold-station posture: stay still and shoot (AH-0MWW2PFU8001J0PM)

The aim solve (§9.8) made the bot *able* to hit a moving target, but a
play-test rejected the result for the opposite reason: **the bot kept driving
while it engaged**, and the movement spoiled the aim.

> "It is still moving when it doesn't need to and this movement means it is
> inaccurate. When it is not under threat from an incoming bullet, enemy or
> asteroid and it is not collecting powerups or minerals it should stay still
> using only the left and right thrusters to aim. … In short the bot should
> predict future hits and only move if there is no likely hit within the next
> 1s" — producer audit rejection, 2026-11-25

The posture is therefore a **prediction**, not a tuning preference.

- **Fire solution (`src/ai/framework/competent/hitPrediction.ts`).**
  `evaluateFireSolution` judges a shot aimed at a solved lead point: the
  horizon covers **the time to finish the turn** (derived from the live
  rotation model, §9.8) **plus the shot's time of flight** on the torus, so a
  distant or fast target the shot would reach too late does not justify
  holding. `resolveFireSolution` solves the lead first — the same
  `interceptPointClassAware` solve the aim uses, advancing the target along
  `advanceHazardMotion` (no second trajectory model) — and `classSampling:
  false` is its documented bit-for-bit fallback to the legacy
  constant-velocity lead, which is the cheap screen the target scan uses.
  `countShotLineTargets` is the producer's "line of targets": how many other
  hazards the shot line sweeps, on the torus.
- **Hold station while a hit is likely (`holdFireEnabled`).** While `engage`
  is **calm** — nothing incoming threatens the hull (`threatens` shots) and no
  hazard other than the engagement target is on a collision course
  (`hazardThreatensPlayer`, the class-shaped predictive test) — and a solution
  exists inside `holdFireHorizonSeconds` (**1 s**), the intent requests **no
  forward and no reverse thrust**, whatever the distance to the target, and
  `planSteering`'s `hold` option suppresses the fan's "force the throttle on
  while turning" rule. The hull only rotates onto the solved lead, so the
  weapon axis stays still instead of the ship chasing a standoff.
- **Move only when nothing can be hit.** With no solution inside the horizon
  the ordinary approach/standoff policy runs unchanged and the ship closes to
  where its shot lands in time. Danger still overrides everything: a
  threatening shot keeps diverting to `evade`, and the kiting / retro-brake
  paths still fire on a genuine threat.
- **Back into a mineral behind the ship, slowly (`reverseIntoMinerals*`).** A
  calm firing bot with a mineral directly behind it and spare weapon reach
  backs into the mineral instead of holding still (review follow-up,
  `AH-0MXLSW8A6009B3KE`): the fixed-forward guns keep the nose on the enemy, so
  reverse thrust travels straight away from it. The retreat starts only at the
  standoff (`holdStation`/`inRange`) or while already backing, needs
  `distance + mineralDistance ≤ weaponRange − reverseIntoMineralsRangeMargin`
  so the enemy stays in reach for the whole trip, stays inside the narrow
  `reverseIntoMineralsCorridorWidth` strip, and requests reverse only while
  the backward speed is at or below `reverseIntoMineralsSpeed` (coasting above
  it) so the ship backs in slowly. It never fires on the boss goal
  (`engage-boss`), under a threat, with the thruster disabled or past the
  `reverseIntoMineralsRange = 0` kill switch.
- **Line-of-fire target preference (`holdFireLineRadiusPx`, default 14 px).**
  With the posture on, the engaged target is chosen from the candidates the
  ship can **actually hit** — and, among those, the one whose line also sweeps
  more bodies (`countShotLineTargets`) — instead of the merely nearest body.
  With no hittable candidate the ordinary weighted choice stands. The
  preference lives entirely inside the behaviour: goal utilities and the hard
  priority bands are untouched, and the boss goal keeps its boss-only target
  set.
- **Measurement (AC5).** `src/ai/eval/holdStation.ts` folds the scripted
  control-loop trace (§9.12's calm scenario: nothing fires, nothing dies, no
  other hazard or pickup) into **drive duty** (ticks with forward or reverse
  held) and **drift** (the distance the hull travelled), because a steady
  pointless throttle never shows up in a transition count. Measured over the
  documented matrix (5 movement classes × seeds 1/7/42 × 1 800 ticks):
  - **drive duty 9.33 % → 0.24 %** and **drift 6 087.94 px → 67.26 px**
    (forward-held ticks 2 247 → 49, reverse-held 272 → 16);
  - live accuracy on the same seeded fights (chaser/diver/patroller × the same
    seeds) **63.50 % → 71.68 %** hit rate (395/622 → 453/632 hits) — standing
    still does not cost hits.
- **Factory default off, shipped preset on.** `holdFireEnabled` is `false` in
  the compiled defaults, so every pre-change measurement (aim accuracy,
  oscillation, arena telemetry and the gym-parity fixtures) stays byte-for-
  byte identical; the shipped `Default` preset turns it on, exactly like the
  oscillation damping (AH-0MWT4BBYO0085CN8). `holdFireHorizonSeconds` and
  `holdFireLineRadiusPx` are ordinary live sliders
  ([section 12](#12-tuning-the-bot-live-the-bot-tuning-gym)).

### 9.14 Fire discipline: a tunable, shipped off (fire like a player) (AH-0MX5DHSYB004ZYXR)

> **This section was reshaped by AH-0MX5DHSYB004ZYXR.** The discipline below was
> introduced by AH-0MWPOET5A002IPTP (2026-11-25) as the shipped default. A later
> producer play-test reversed that default (2026-12-02): *"It seems like the bot
> is firing its weapons at will. They should fire automatically just as the
> players do."* The gate now rides the bot-tuning field `fireDisciplineEnabled`,
> **off by default**, so the demo/attract bot fires on the same automatic beat a
> player holding the trigger gets. Turning the field on restores the 2026-11-25
> behaviour unchanged. The reversal is recorded deliberately rather than
> silently flipped.

The hold-station posture (§9.13) stopped the bot driving while it engaged. The
same producer session then rejected the result from the other side:

> "The bot will sometimes appear to be firing at nothing. It should be aware of
> the range of its weapons … The ship should never be firing away from targets,
> unless maneuvering for a defined purpose." — producer audit rejection,
> 2026-11-25

The cause was structural. The player **auto-fires along its committed facing**
(`CombatCoreScene._autoFire` → `player.tryFire`) with no aim gate, which is the
intended "hold the trigger" feel for a human. A bot that is collecting, evading
or repositioning points its nose away from every target for much of a run, so the
unconditional trigger keeps shooting into empty space. Separately, the fire
solution judged a shot only by **time** against the horizon, never by the active
weapon's **reach**, so the hold-station posture could hold at `engagementRange`
(140 px) with a short-reach weapon (Rapid ≈ 131 px) and fire at nothing.

The 2026-11-25 fix is now the **opt-in** `fireDisciplineEnabled` field:

- **Shipped default: off — fire like a player.** The bot's auto-fire runs
  unconditionally on the shared beat, exactly as a human holding the trigger.
  Shots into empty space while it collects, evades or repositions are accepted
  (that is what the human path does). `PlayScene` (demo), the promo capture and
  `GymBotTuning` all resolve the field and apply the one shared rule.
- **On — the 2026-11-25 discipline.** The shared `hasFireLine` gate suppresses
  the bot's auto-fire unless a live target is on its line, with the reach
  awareness and torus handling described below.
- **Weapon-range awareness (used by the gate when on).**
  `Player.getEffectiveWeaponRange()` derives the ship's reach from the live
  active loadout — `PLAYER_BULLET_SPEED × bulletLifetime` for a travelling shot,
  `hitscan.length` for a beam, `aoe.projectileSpeed × bulletLifetime` for a
  random-detonation AOE and the effect radius for an instant AOE — and takes the
  **farthest** active weapon (the ship fires them all together). It is carried
  on the snapshot seam as `BotPlayer.weaponRange` (the `shotSpeed` precedent), so
  `src/ai` never hard-codes a weapon constant. `evaluateFireSolution` /
  `resolveFireSolution` report `inRange` and only count a shot as a hit inside
  that reach; the hold-station posture and the line-of-fire target preference
  require it. A snapshot **without** a range (`0`/absent) disables the gate and
  reproduces the pre-change time-of-flight-only judgement byte-for-byte.
- **The fire-line gate (`src/ai/framework/competent/fireLine.ts`).**
  `hasFireLine` is the single definition of "this shot has a target": a live body
  lies **ahead of the muzzle**, inside the weapon's reach, and close enough to
  the shot's ray that the body and the bullet would meet (perpendicular offset ≤
  the body's hit radius + `BOT_FIRE_LINE_RADIUS_PX`, the shared bullet radius).
  It is torus-aware and pure.
- **One shared seam.** `CombatCoreScene.botFireAllowedByTuning(enabled)` is the
  single decision both bot scenes call: `enabled === false` → fire like a player;
  `enabled === true` → `CombatCoreScene.botHasFireLine()` (the shared
  `hasFireLine` over the same targets the shared hitscan path intercepts).
  `PlayScene` (demo mode) and `GymBotTuning` resolve the field and call it, so the
  game, the promo capture and the bot gym cannot diverge. When the gate withholds
  fire the shared player step spawns no bullets, muzzle flashes or fire cues,
  exactly like the run-end suppression, and the beat clock keeps advancing so the
  beat-modulated hum and explosion grid do not stall. A held shot resumes on the
  first tick the nose finds a target in reach. The base `botFireAllowed()` hook
  still defaults to `true` for scenes with no bot, and a human session keeps the
  unconditional trigger (`playerFireSuppressed` is untouched).
- **Measurement.** `src/ai/eval/fireDiscipline.test.ts` flies the documented
  accuracy matrix (5 movement classes × seeds 1/7/42 × 1 800 ticks) twice — the
  shipped default (gate off) and the opt-in discipline (gate on) — and reports
  shots fired / hits / hit rate / **shots-at-nothing** per arm. The arena models
  the opt-in gate behind `ArenaConfig.botFireGate`, whose `false` default is the
  shipped posture, so the measurement drives the real predicate rather than a
  harness-only copy. Recorded pooled comparison (same matrix, produced by the
  harness for this item):

  | Posture (`fireDisciplineEnabled`) | Shots fired | Hits | Hit rate | Shots at nothing |
  | --- | ---: | ---: | ---: | ---: |
  | **off — shipped default (fire like a player)** | 1075 | 551 | 0.5126 | 208 |
  | **on — 2026-11-25 discipline** | 653 | 427 | 0.6539 | 0 |

  The gate-on arm fires nothing at nothing, never fires more shots than the
  default arm and keeps at least its hit rate. The shipped default deliberately
  trades that quietness for the player's relentless on-beat cadence.
- **Scope boundary.** The gate applies to the demo/attract bot only, and only
  when the tuning field is on. A human holding fire keeps the unconditional
  trigger; a level-resolved loadout can extend the reach, and `hasFireLine`
  reports `true` when the reach is unknown so an older snapshot or fixture can
  never be silently silenced.

### 9.15 Measure bot activity and idle share (AH-0MX8U1SF10071ZEF)

> "The AI bot is spending a lot of time doing nothing, not collecting
> minerals, not collecting pickups, not shooting enemies." — seed, producer

Survival, minerals, power-ups, kills, hit rate and shots-at-nothing were all
measured, but never "was the bot doing anything useful this tick?". The
activity measurement turns that complaint into a number: every decision tick
is classified into one activity bucket, and the run reports the idle share and
the longest idle streaks beside it.

**Measurement only.** The trace is an observation seam on the headless arena
(`measureActivity`) and the engine (`runEvaluation({ measureActivity: true })`).
It changes no position, draw, decision or telemetry record, it is off by
default, and it is a pure fold of the trace (`src/ai/eval/activity.ts`), so the
same seed produces a byte-identical report.

**The trace.** One {@link ActivitySample} per decision tick carries:

- the committed goal id (`BotBrain.committedGoalId`);
- the resulting intent's **drive** flag (forward or reverse thrust), its
  **hold-station** flag (aim on a target while not driving) and whether it is
  the all-false **idle intent**;
- whether an actionable target (a live enemy, asteroid, mineral or power-up)
  was reachable.

**Idle.** A tick is idle when the committed goal is the idle fallback
(`reposition`) or the intent is the all-false idle intent. The hold-station
posture that aims and fires from a standstill (§9.13) is **active**: it is
"shooting at enemies". The playfield is a closed torus, so any live body is
reachable given the run's time; an **empty screen** — between waves, during a
spawn — is the only window in which none of the three activities is possible.
That is exactly what `idleWhileActionableTicks` separates out: idle ticks that
happened while a target *was* there to act on.

**Activity buckets.** `ACTIVITY_KINDS` fixes the report order and the shares
sum to ~1: `collect-mineral`, `collect-power-up` (which includes the Extra
Life `secure-life` goal), `engage-enemy`, `engage-boss`, `engage-asteroid`,
`survive-evade`, `reposition` (the idle centre-drift fallback), `patrol` (the
lifecycle spawn-region posture, an active bucket — [section
9.18](#918-no-dead-time-between-waves-and-during-spawns-ah-0mx8u1uha008y0oq))
and `other` (uncommitted or unknown goal ids). The summary also reports `ticks`, `idleTicks`, `idleShare`,
`holdStationTicks`, the raw `counts`, and `longestIdleStreakSeconds` /
`longestIdleWhileActionableStreakSeconds` computed from the **injected**
tick duration.

**The recorded baseline.** `src/ai/eval/activity.baseline.json` pins the
shipped **compiled-default** competent brain (`createCompetentBotBrain()` —
deliberately not the live designer preset, so editing a preset cannot silently
redefine the baseline) on the seeded skirmish over the documented matrix:
**seeds 1/7/42 × 1 800 ticks at 60 Hz**, default mineral/power-up/enemy/
asteroid density. The fixture is reproduced exactly by
`src/ai/eval/activity.test.ts`:

| matrix | collect mineral | collect power-up | engage enemy | evade | idle | hold-station ticks |
|--------|-----------------|------------------|--------------|-------|------|--------------------|
| seed 1 | 65.22 % | 0 % | 34.61 % | 0.17 % | 0 % | 235 |
| seed 7 | 45.06 % | 0 % | 51.11 % | 3.83 % | 0 % | 76 |
| seed 42 | 26.06 % | 0 % | 64.17 % | 9.78 % | 0 % | 34 |
| **pooled** | **45.44 %** | **0 %** | **49.96 %** | **4.59 %** | **0 %** | **345** |

The recorded observation is that the shipped bot is engaged on every sampled
tick of this matrix — `idleTicks`, `idleShare` and `idleWhileActionableTicks`
are all `0`, and the pooled `longestIdleStreakSeconds` is `0`. The value of the
baseline is as a **before/after reference**: the later invariant and its
regression guard compare against these numbers, so a change that introduces an
idle posture fails on the metric rather than on a reviewer's memory.

**The invariant (AH-0MX8U1T4T006UYOG).** The baseline is now a pass/fail
guard rather than an observation: `idleWhileActionableTicks` must be `0` on
every documented seed, and the longest idle-while-actionable streak must stay
inside the documented reaction window (`IDLE_REACTION_WINDOW_SECONDS`, 0.25 s
— one human reaction). The sweep fallback (`reposition`) is only valid while
nothing is actionable ([section 9.1](#91-goals-and-priorities)) and patrols
instead of returning a zero intent ([section 9.2](#92-behaviours)), so idle
time on this matrix can only be a *committed* idle posture, which no longer
exists while a target is reachable. A test in `activity.test.ts` asserts both
on the shipped matrix.

### 9.17 Shoot at enemies: engagement posture and aim (AH-0MX8U1TT60084LW7)

> "The AI bot is spending a lot of time doing nothing, not collecting
> minerals, not collecting pickups, not shooting enemies." — seed, producer

The third activity from the parent plan is the one the producer named last:
**shooting at enemies**. The trigger was never missing — the demo bot fires on
the same automatic beat a player holding the trigger gets
([section 9.14](#914-fire-discipline-a-tunable-shipped-off-fire-like-a-player-ah-0mx5dhsyb004zyxr))
— so "not shooting" is a **posture** problem. The weapon fires along the hull
heading, and the heading follows the committed goal's objective, so the nose is
only on an enemy while the bot is *engaged*: the `engage` behaviour holds the
aim axis, while a collection run or the sweep points the nose at the pickup or
the orbit and the shots go along the travel bearing.

**The standing engagement posture.** Engagement is the standing posture
whenever enemies are reachable: while at least one enemy is on screen and no
collection diversion clears `diversionThreshold`
([section 9.1](#91-goals-and-priorities)) the committed goal is a combat band
(`engage-enemy`, or `engage-boss`/`engage-asteroid` when those are the valid
combat band) and `engage` holds the firing line on the enemy. The priority
order is untouched — a diversification that genuinely pays still wins — this
feature fixes the posture *when engagement wins*.

**Nearest hittable, not merely nearest.** The target choice now screens the
candidate set with the **one** fire-solution solve the hold-station posture
already used (`resolveFireSolution` — no second targeting rule) and only
engages a target the ship can actually hit from where it is:

- **reach-aware** — a candidate beyond the live weapon's reach (`weaponRange`
  from the snapshot, AH-0MWPOET5A002IPTP) is not engaged while another
  candidate is hittable;
- **seam-aware** — the solve runs on the torus, so a target across an edge is
  judged on the route the shot would fly;
- **aim-aware** — a target whose solved lead does not fit the turn-plus-flight
  horizon is not engaged either.

Among hittable candidates the ordering is the ordinary weighted proximity
choice, refined by the hold-station **line-of-fire preference** (the shot that
sweeps more bodies, RAC4,
[section 9.13](#913-hold-station-posture-stay-still-and-shoot-ah-0mww2pfu8001j0pm))
when `holdFireEnabled` is on. With no hittable candidate the weighted choice
stands and the ship closes the distance. The rule is the
`engagementPostureEnabled` toggle (on the gym surface). Like the hold-station
posture it ships **off in the compiled factory defaults** — so the
ring-timing, activity and aim-accuracy fixtures that fly the compiled brain
stay byte-identical — and **on in the shipped `Default` preset**, which is what
`PlayScene`, the promo capture and every gym fly. Off reproduces the pre-change
weighted target choice exactly and is the control arm the engagement baseline
was recorded from.

**Measuring "the nose is on an enemy".** The activity harness
([section 9.15](#915-measure-bot-activity-and-idle-share-ah-0mx8u1sf10071zef))
says *which* activity the bot is in; it cannot see whether the weapon line is
actually on a body. `src/ai/eval/engagement.ts` folds the arena's opt-in
engagement trace into that number on the documented aim-accuracy matrix
(5 movement classes × seeds 1/7/42, 1 800 ticks at 60 Hz), reusing the shared
`hasFireLine` predicate:

- **combat tick** — a decision tick on which an enemy was reachable (every tick
  of a duel matrix);
- **engaged tick** — a combat tick committed to a combat band, with the aim
  axis held **and** the resolved firing line meeting an enemy inside the
  weapon's reach (the "shooting at enemies" tick);
- **engaged share** — `engagedTicks / combatTicks`;
- **aimed share** — combat ticks whose intent held the aim axis;
- plus the accuracy harness's own `shotsFired` / `shotsHit` / `hitRate` and
  `shotsAtNothing`, so a posture change cannot appear to improve by missing;
- plus `holdStationTicks` / `holdStationEngagedTicks` — the stay-still-and-shoot
  posture is **shooting**, never idle (AC4, [section 9.15](#915-measure-bot-activity-and-idle-share-ah-0mx8u1sf10071zef)).

The trace is observation only: it is off by default, is never handed back to
the brain, and leaves the run's telemetry byte-identical.

**The recorded baseline.** `src/ai/eval/engagement.baseline.json` pins the
**pre-change posture** (`preFixEngagement`, i.e.
`engagementPostureEnabled: false`) on the matrix; `engagement.test.ts`
reproduces it exactly, so later features cannot redefine "baseline":

| matrix | engaged share | aimed share | hit rate | shots at nothing | hold-station ticks (engaged) |
|--------|---------------|-------------|----------|------------------|------------------------------|
| chaser | 50.35 % | 100 % | 37.33 % | 13 | 5 167 (2 591) |
| diver | 58.22 % | 100 % | 43.44 % | 8 | 4 619 (2 440) |
| patroller | 49.96 % | 100 % | 35.48 % | 19 | 4 887 (2 495) |
| formation | 67.81 % | 100 % | 76.67 % | 81 | 3 683 (3 040) |
| roamer | 62.85 % | 100 % | 66.82 % | 83 | 3 047 (2 389) |
| **pooled** | **57.84 %** | **100 %** | **51.67 %** | **204** | **21 403 (12 955)** |

**Root-cause reading of the numbers.** On this matrix the aim axis is held on
**every** combat tick (`aimedShare` = 100 %): the bot is engaged, not pudding
about. The 42.4 % of combat ticks that are not *engaged* ticks are the honest
turn-and-lead transient — the shared fire line is judged on the hull's
**resolved** facing against the body's **current** position, so while the nose
is still rotating onto the solved lead point (or while the shot is led ahead of
a crossing body) the current line does not sweep the current position. That is
also the number the pose cannot fake: a regression that lets the nose drift off
a reachable enemy, or that drops out of the combat band, lowers the engaged
share. Off the duel matrix (the seeded skirmish,
[section 9.15](#915-measure-bot-activity-and-idle-share-ah-0mx8u1sf10071zef))
the pre-change nose was on a mineral for 45.44 % of sampled ticks — the
documented, payoff-gated combination of minerals > enemies — and the engaged
ticks were 49.96 % of the run.

**The guard (AC3).** `engagement.test.ts` asserts, per class and pooled, that
the shipped posture never falls below the baseline floor: engaged share and
aimed share do not fall, `shotsAtNothing` does not rise, and `hitRate` does not
regress — neither against the engagement fixture nor against the recorded
aim-accuracy baseline (`aimAccuracy.baseline.json`, pooled hit rate 0.5099).
The shipped posture measures **57.84 % engaged / 100 % aimed / 0.5167 hit rate
/ 204 shots at nothing** — a **hold** on every guarded number, because the
duel matrix fields one archetype at a time (the weighted choice is already the
nearest, and both bodies are hittable), so the hittability screen can only
replace an unhittable pick with a hittable one. The posture's effect is pinned
where it bites, at the behaviour seam: a nearer target whose solved lead
misses the horizon is passed over for a farther one it can hit, a target beyond
the live weapon reach is passed over, and the pre-change arm still chases both.

**Where it lives.** `engagementPostureEnabled` in
`COMPETENT_BOT_TUNABLES` (toggle in `BOT_TUNING_TOGGLES`, factory default
off, authored `true` in the shipped `Default` preset, exactly like
`holdFireEnabled`), consumed by the shared
`src/ai/framework/competent/behaviours.ts` `engage` behaviour — so
`PlayScene`, the promo capture and every gym fly the one rule (gym↔game
parity, [section 12](#12-tuning-the-bot-live-the-bot-tuning-gym)).

> **Audit rejection (AH-0MX8QSRT8000GPL8).** The numbers above are the
> **compiled-default** posture on the **duel** matrix; the producer watched the
> **shipped preset** on the **skirmish**, which is not the same configuration.
> On the shipped preset the bot held `engage-enemy` with `aim` set on ~99 % of
> ticks while its firing line met an enemy on only ~6 % of them. The posture was
> right; the safety fan re-pointed the nose — and with it the fixed-forward guns
> — away from the target. See
> [section 9.20](#920-how-the-bot-makes-its-decisions-pseudocode) for the
> pipeline and [section 9.21](#921-the-firing-axis-is-authoritative-ah-0mx8qsrt8000gpl8)
> for the fix and the shipped-configuration measurement.

### 9.18 No dead time between waves and during spawns (AH-0MX8U1UHA008Y0OQ)

> "The AI bot is spending a lot of time doing nothing, not collecting
> minerals, not collecting pickups, not shooting enemies." — seed, producer

The activity measurement ([section 9.15](#915-measure-bot-activity-and-idle-share-ah-0mx8u1sf10071zef))
made the empty screen explicit: between waves, during the wave/level
transition pause and while a wave's enemies are still growing in the wormhole
none of the three activities is possible, so the idle fallback is the only
posture left. On the old centre drift that was several seconds of visible dead
time per wave. This section defines what the bot does instead.

**The lifecycle posture, in precedence order.** While no enemy, mineral or
power-up is actionable, `resolveLifecyclePosture` in
`src/ai/framework/competent/goals.ts` states the posture once:

1. **Leftover sweep** — a leftover mineral or power-up is still on the field,
   so the ordinary collection goals own the tick: the bot flies to the nearest
   leftover *wherever it is*. Nothing new is needed for this step; it is the
   documented collection priority doing its job, and it outranks both fallbacks
   structurally (they are only valid while nothing is actionable).
2. **Spawn-region patrol** (`patrol`) — the screen is empty and the snapshot
   reports a **lifecycle gap**, so the bot sweeps around the *next spawn
   region* instead of the centre. The region is the quadrant centre with the
   greatest clearance from the ship (`farthestSpawnRegion` in
   `src/ai/framework/worldModel.ts`), which mirrors the scene's own portal
   rule: `placeWavePortal` opens each wave's wormhole at the in-bounds point
   with the maximum clearance from the ship and its projected trajectory. As
   the ship crosses the halfway line the estimated region flips, so the patrol
   keeps covering the arena rather than parking in a corner. It reuses the
   existing sweep knobs (`patrolRadius`, `patrolAngularSpeed`,
   `repositionRadius`) — no new slider — and the same hazard-aware `planSteering`
   fan as every other course, and it advances its orbit phase by
   `patrolAngularSpeed · dt`, so it is deterministic (the seeded governor
   jitter is the only randomness, exactly as before).
3. **Centre drift** (`reposition`) — neither applies (a source that reports no
   wave at all, e.g. the headless skirmish), so the pre-change patrol around
   the playfield centre stands, unchanged.

The two fallbacks are **mutually exclusive goals** (`patrol` and `reposition`,
both on the `repositionBase` band and both flagged `idle`), so the precedence
cannot drift from the documentation: `reposition` is valid only for posture
`drift` and `patrol` only for `patrol`. The commitment treats both as the idle
band, so any real objective releases them on the tick it appears — the
never-idle guarantee of [section 9.15](#915-measure-bot-activity-and-idle-share-ah-0mx8u1sf10071zef)
is untouched.

**Snapshot data only.** The lifecycle phase is derived, never reached for:
`BotWorld.lifecycle` (`resolveLifecycleState`) is a pure function of the
snapshot's `wave` — `wave.active` (is the timed wave running?), `wave
.timeRemaining` and `wave.spawning` (are the wave's enemies still emerging?).
`wave.spawning` is an **additive optional** snapshot field that `PlayScene` and
`GymLevel` fill from the live spawn animation (`isSpawning`) in
`getWaveState()`, so the AI layer never reads a scene field. A source that
omits it behaves exactly as before.

**Which windows are gaps.** No wave reported (`wave === null`, the seeded
skirmish) is not a gap — the centre drift stays. A stopped clock (inter-wave,
the wave/level transition pause) is a gap. A running clock with `spawning:
true` is a gap too: the wave exists but its enemies are not on the field yet,
which is the wormhole spawn window.

**Idle vs active in the metric.** `patrol` is its own activity bucket
(`ACTIVITY_KINDS`) and is **not** idle: it is purposeful motion on an empty
screen. Only `reposition` (the centre drift) is idle. That makes the
inter-wave window measurable instead of a matter of opinion.

**The documented inter-wave scenario (AC3).** `INTER_WAVE_SCENARIO` in
`src/ai/eval/activity.ts` is an **empty field** (no enemy, asteroid, mineral or
power-up) with the **wave clock stopped**, over the documented seed list,
600 ticks (ten simulated seconds — several times the shipped 1.5 s transition
pause) at 60 Hz. `runInterWaveActivity()` flies the shipped posture; the
control arm (`runInterWaveActivity({ lifecyclePatrol: false })`) flies the
compiled default. The measured result (reproduced by `activity.test.ts`):

| arm | idle ticks | idle share | longest idle streak | patrol ticks |
|-----|-----------|-----------|---------------------|--------------|
| shipped (`patrol`) | **0** | **0** | **0 s** | every tick |
| control (centre drift) | every tick | 100 % | the whole gap | 0 |

So the documented inter-wave scenario has **zero idle ticks** and the longest
idle streak (0 s) is inside the documented reaction window
(`IDLE_REACTION_WINDOW_SECONDS`, 0.25 s) — the dead time the producer saw is
the gap between those two rows.

**Every other scenario stays byte-identical (AC3).** The toggle ships **off in
the compiled factory defaults**, so every pre-change measurement (the activity
baseline, aim-accuracy, engagement, oscillation and gym-parity fixtures) flies
the pre-change posture unchanged; the seeded skirmish reports no wave at all,
so even the shipped arm's telemetry is byte-identical with the posture on and
off (asserted in `activity.test.ts`).

**The documented exceptions are untouched (AC4).** The patrol only **steers**:
it never sets `aim`, never carries a target id and never asks to fire, so the
run-end fire suppression (`playerFireSuppressed`, `VICTORY_TRANSITION_HOLD_MS`)
and the wave/level transition hold keep exactly their behaviour. The
transition pause is the one window where the bot is explicitly in full control,
so patrolling through it is the intended posture, not a fight with the pause.

**Where it lives.** `lifecyclePatrolEnabled` in `COMPETENT_BOT_TUNABLES`
(toggle in `BOT_TUNING_TOGGLES`, factory default `false`, authored `true` in
the shipped `Default` preset), consumed by the shared competent core
(`goals.ts` posture + fallback goals, `behaviours.ts` orbit sweep,
`worldModel.ts` lifecycle state and spawn-region estimate). `PlayScene`, the
promo capture and the bot-tuning gym therefore fly the one rule (gym↔game
parity, [section 12](#12-tuning-the-bot-live-the-bot-tuning-gym)); the toggle is
the designer-facing knob, and off reproduces the pre-change centre drift
exactly.

### 9.19 Activity model and the activity invariant guard (AH-0MX8U1V56001IOD6)

The activity measurement ([section 9.15](#915-measure-bot-activity-and-idle-share-ah-0mx8u1sf10071zef)),
the standing engagement posture ([section 9.17](#917-shoot-at-enemies-engagement-posture-and-aim-ah-0mx8u1tt60084lw7))
and the lifecycle posture ([section 9.18](#918-no-dead-time-between-waves-and-during-spawns-ah-0mx8u1uha008y0oq))
add up to one model. This section states it once and names the guard that keeps
it from silently regressing.

**The three purposeful activities.** Every decision tick should be doing one
of: **collecting minerals**, **collecting pickups** (power-ups, including the
Extra Life `secure-life` goal) or **shooting at enemies** (the `engage-enemy`,
`engage-boss` and `engage-asteroid` combat bands). Evading (`survive`) is the
hard-constraint survival posture rather than a fourth objective, and the
lifecycle patrol (`patrol`) is the purposeful posture for an empty screen. A
tick is **idle** when the committed goal is the centre-drift fallback
(`reposition`) or the resulting intent is the all-false idle intent — never
because the hold still or the nose is off the travel bearing.

**Hold-station is shooting, not idling.** A tick that aims and fires from a
standstill (`aim` held, no forward or reverse thrust) is an active engagement
([section 9.13](#913-hold-station-posture-stay-still-and-shoot-ah-0mww2pfu8001j0pm)),
so the idle definition excludes it. Likewise the lifecycle patrol is an active
bucket: on an empty screen it closes on the next spawn region instead of
drifting at the centre. Only the centre drift is idle.

**The tuning surface.** The model's knobs are all live in the bot-tuning gym
([section 12](#12-tuning-the-bot-live-the-bot-tuning-gym)): `patrolRadius` /
`patrolAngularSpeed` (the sweep), `lifecyclePatrolEnabled` (the lifecycle
posture), `engagementPostureEnabled` (the standing engagement posture) and the
hold-station `holdFireEnabled` / `holdFireHorizonSeconds` /
`holdFireLineRadiusPx`. Moving one rebuilds the live brain; off restores the
pre-change posture exactly.

**The regression guard.** `src/ai/eval/activityGuard.ts`, exercised by
`src/ai/eval/activityGuard.test.ts`, folds the **existing** deterministic
harness reports into pass/fail. It adds no scenario sweep: it reuses the
seeded skirmish (seeds 1/7/42 × 1 800 ticks, `runActivity`), the documented
inter-wave scenario (`runInterWaveActivity`) and the aim-accuracy matrix
(5 classes × seeds 1/7/42, `runEngagement`). Four families are guarded, each
with a stated tolerance beside the recorded baseline:

- **Never idle while actionable** — `idleWhileActionableTicks` must be `0` on
every documented seed. This is a hard invariant with no tolerance.
- **No dead time on an empty screen** — the shipped inter-wave run's idle
share must stay at or below `NOTHING_ACTIONABLE_IDLE_SHARE_MAX` (2.5 %,
derived as one `IDLE_REACTION_WINDOW_SECONDS` across the ten-second gap, never
copied from a run) and its longest idle streak inside
`IDLE_REACTION_WINDOW_SECONDS` (0.25 s).
- **The engaged share floor** — the shipped posture's engaged share of combat
ticks may not fall more than `ENGAGED_SHARE_TOLERANCE` (1 percentage point)
below the recorded pre-change floor (`engagement.baseline.json`), per class and
seed and pooled.
- **No aim-accuracy regression** — `hitRate` may not fall more than
`HIT_RATE_TOLERANCE` (1 percentage point) below either the engagement baseline
or the recorded aim-accuracy baseline (`aimAccuracy.baseline.json`), and
`shotsAtNothing` may not rise above `SHOTS_AT_NOTHING_TOLERANCE_RATIO` (10 %)
over the recorded count.

A failure names the scenario, the movement class (where it applies), the seed
(or `pooled`), the metric and the measured value, so a regression is
diagnosable from the message alone. The guard is a pure function of the
reports and their pinned baselines — no wall clock, no random source — so the
same seed reproduces the same verdict.

**Parity.** The activities, the idle definition and the lifecycle posture live
once in the shared competent core (`src/ai/framework/competent/goals.ts`,
`behaviours.ts`, `worldModel.ts`), which `PlayScene`, the promo capture and
every gym fly; the guard reads the shared harness. `docs/GYM_PARITY.md` records
the inherited, no-divergence position for the bot-tuning gym.

### 9.20 How the bot makes its decisions (pseudocode)

> "Explain, in pseudocode, how the bot makes its decisions. Let's see if we can
> work out what is going on and fix this properly." — audit rejection,
> AH-0MX8QSRT8000GPL8

The short answer to "why is the bot not shooting at enemies?" was that it
**was** deciding to shoot: on the shipped `Default` preset it committed
`engage-enemy` with `aim` set on ~99 % of ticks on the seeded skirmish, while
its firing line actually met an enemy on only ~6 % of them. The decision was
right; the *steering* took the guns off the target. This section states the
whole pipeline once, because the bug lived in the seam between two pieces that
each looked correct in isolation.

```
# ── Every tick (60 Hz), PlayScene._advanceDemoBot(dt) ────────────────────
snapshot        ← buildBotSnapshot(scene)          # read-only game view
intent          ← botBrain.decide(snapshot, dt)     # pure: no wall clock
input           ← botGovernor.update(intent, dt, liveShipContext)
player.applyInput(input)                            # abbreviations/scheme

# ── botBrain.decide: which goal, then which behaviour ────────────────────
world      ← buildBotWorld(snapshot)     # partition hazards, predict fire
candidates ← [ { goal.id, goal.utility(world), valid, achieved,
                 layer, hardPrimary, urgency, diversionPayoff } ]   # all goals
committedGoal ← selectTwoLayerGoal(candidates, memory.commitment, dt)
                 # hard primaries (survive/secure-life/boss) win outright,
                 # and so does engage-enemy except under the thin-screen
                 # collection licence (mineral/power-up break-off only, with
                 # collectionLicenceMinHoldSeconds soak);
                 # a secondary (mineral/power-up/asteroid) may divert from a
                 # non-hard primary only when diversionPayoff ≥ diversionThreshold
                 # AND primary urgency ≤ secondaryUrgencyCap;
                 # the running goal is sticky (min-hold + challenger persistence).

# diversionPayoff for a mineral / power-up (opportunisticDiversionPayoff):
#   worth      ← content worth (mineral cluster / drop value, normalised 0–1)
#   onRoute    ← lateral(d, engagedEnemyTarget) × alongRoute(projection)
#                # wrapped ship→engaged-enemy route (bestWeightedTarget over
#                # enemyTargets, threat-weighted); 0 behind the ship, past the
#                # enemy window, or off the onRouteCorridorWidth corridor
#   cheapness  ← max(proximity(d, opportunisticRange),
#                    onRoute × onRouteDiversionWeight) × headingGuard
#   payoff     ← clamp01(worth + (1-worth)·cheapness·opportunisticProximityWeight)
#                then relaxed toward 1 by diversionOpportunity(world)
#                # shipped defaults: onRouteDiversionWeight = 1,
#                # onRouteCorridorWidth = 120, onRouteBeyondEnemyWindow = 250;
#                # onRouteDiversionWeight = 0 reproduces the pre-change payoff
behaviour  ← behaviours.get(committedGoal.behaviourId)
intent     ← behaviour.run(world, goal, tunables)   # engage | collect | evade
                 # …or the legacy fallback policy when no goal/behaviour applies

# ── engage behaviour: pick a target, solve the aim, plan the steering ────
targets    ← enemyTargets(world)          # engage-enemy owns the enemy set only
if engagementPostureEnabled or holdFireEnabled:
    hittable ← resolveHittableTarget(targets)   # same solve as hold-station:
                 # reach-aware (live weaponRange), seam-aware, aim-aware
target     ← hittable ?? bestWeightedTarget(targets, threat / (1 + distance))
aimPoint   ← interceptPointClassAware(player, target, trackedVelocity, …)
             # or the target's current position when aimLeadEnabled is off
objective  ← wrappedDelta(player, aimPoint)        # direction to aim along
inRange    ← distance ≤ engagementRange (+ hysteresis band)
solution   ← evaluateFireSolution(player, aimPoint, horizon=1 s, weaponRange)
holdStation← holdFireEnabled ∧ solution.hit ∧ no threatening shot
             ∧ no imminent collision ∧ not mustReposition
mineralBehind ← reverseIntoMineralsTarget(player, aimPoint, distance,
                   world.minerals, weaponRange, tunables)
             # behind the ship on the retreat strip (corridor 25 px), within
             # reverseIntoMineralsRange (240 px), and reachable before the
             # enemy leaves weapon range (distance + mineralDistance ≤
             # weaponRange − reverseIntoMineralsRangeMargin)
backing    ← isEnemy ∧ holdAim ∧ calm ∧ world.reverseEnabled ∧ weaponRange > 0
             ∧ mineralBehind ≠ null ∧ (holdStation ∨ inRange ∨ wasBacking)
backwardSpeed ← −(player.v · aimUnit)       # positive when moving away
reverseInto← backing ∧ backwardSpeed ≤ reverseIntoMineralsSpeed (45 px/s)
thrust     ← backing ∨ holdStation ? false : …       # hold = aim only, never drive
reverse    ← mustReposition ? false
           : backing ? reverseInto : kite ∨ brake
aim        ← holdAim ∧ ¬mustReposition
intent     ← planSteering(objective, world, tunables,
                          { thrust, reverse, aim, hold: holdStation ∨ backing,
                            aimLock })

# ── planSteering: where does the NOSE point? ─────────────────────────────
# The guns are fixed forward, so this bearing is also the weapon axis.
if aim ∧ aimLock:
    chosen ← chooseAimDirection(objective, hold)
             # hold: keep the objective exactly (not thrusting ⇒ no collision
             #       risk from rotating)                            §9.21
             # drive: keep the objective when it is safe; otherwise fan
else:
    chosen ← chooseSteeringDirection(objective)
             # 17-bearing fan scored progress·progressWeight
             #                    + clearance·clearanceWeight
             # rejects bearings a hazard or loose shot is predicted to cross;
             # picks a clearance-preserving offset when the direct is unsafe
intent ← buildIntent(chosen, thrust ∧ aligned-or-paying-around, reverse, aim)

# ── governor: human-like input, then the ship's own scheme ───────────────
intent is re-sampled every reactionTimeMs (260 ms); between samples the
committed intent is re-resolved against the ship's CURRENT facing, so the
aim turn is closed-loop. Aim intents use the tight aimAlignmentToleranceRad
(0.05 rad) with inertia-aware release; travel intents use alignmentTolerance
plus turn hysteresis. The governor then maps (bearing, thrust) onto the
asteroids scheme (W + A/D turn) or four-directional keys.
```

Two consequences fall out of the pipeline and are worth stating explicitly:

- **A collection or travel goal points the nose at the pickup, not at an
  enemy.** With fire-like-a-player auto-fire the weapon still fires, but along
  the travel bearing. "Shooting at enemies" therefore requires the committed
  goal to be a combat band *and* the nose to stay on the target.
- **The safety fan is a travel planner.** It exists to keep the hull out of
  bodies and to spend as little as possible on dodges. Applying it unchanged to
  an **aim** plan silently re-points the weapon axis, which is what made the
  bot look passive while its committed goal said `engage-enemy`.

### 9.21 The firing axis is authoritative (AH-0MX8QSRT8000GPL8)

The producer's acceptance targets (agreed after the audit rejection) are
measured on the **shipped `Default` preset on the seeded skirmish**, with the
**enemy inside the weapon's reach** as the denominator — a bot still closing
the range cannot be aiming at an enemy yet:

| target | value |
|---|---|
| engaged share, over ticks with an enemy inside weapon reach | **≥ 85 %** |
| hit rate (lowered from 95 %, which the fixed-forward gun cannot reach) | **≥ 15 %** |

**Fire-like-a-player is kept.** The bot still fires on the shared beat whether
or not the nose is aligned (`fireDisciplineEnabled` stays off), so most shots
leave while the hull is turning and a large share lands nowhere. The hit-rate
target is lowered to reflect that posture; gating fire on alignment was
explicitly rejected by the producer.

The posture that meets the engaged-share target is a small package, all gated
so the compiled defaults (and every recorded fixture) stay byte-identical:

- **`aimLockEnabled`** — an aim plan's bearing **is** the weapon axis: the
  intent bearing is exactly the aim objective instead of the safety fan's
  travel bearing, while the ship drives *and* while it holds station. A
  genuinely dangerous bearing no longer deflects the guns; the `survive` goal
  owns dodging.
- **Target stickiness** (`holdEngagedTarget`) — keep the committed body while
  it is still valid instead of re-picking between equally good bodies every
  tick; every flip costs a turn and leaves the nose off *both*.
- **Hold on weapon reach** — stop and finish the turn once an enemy is inside
  the weapon's reach, instead of only when an already-solved lead exists.
- **`engagementPriorityEnabled`** — while `engage-enemy` is valid it is an
  **undivertable primary** except under the thin-screen collection licence
  (AH-0MY6201HX008YXIR, §9.1): no mineral/power-up diversion may interrupt the
  fight, and collection resumes on the leftover pickups once the screen is
  clear. The licence softens only `collect-mineral` / `collect-powerup` while
  fewer than 8 combined asteroids+enemies and plenty of the timed wave remain;
  `survive`, `secure-life` and `engage-boss` stay undivertable.
- **`aimTrackingEnabled`** (human) — an aim intent is re-sampled every tick
  rather than on the 260 ms reaction cadence (a target change otherwise leaves
  the guns on the *previous* target), and a reverse/brake press never rotates
  the nose 180° away to line up a reverse run.
- **`survivalUrgencyHorizon: 0.4`** in the shipped preset — evade only what is
  genuinely about to hit, so the aim posture is not broken by loose fire.

**The measured effect** (`runShippedSkirmishEngagement()`, seeds 1/7/42,
1 800 ticks at 60 Hz, live governor context):

| pooled metric | aim posture off | shipped | target |
|---|---|---|---|
| engaged share, enemy in weapon reach | 10.74 % | **87.33 %** | ≥ 85 % |
| strict engaged share (any enemy alive) | 10.04 % | **56.36 %** | — |
| hit rate (fire-like-a-player) | 8.65 % | **18.23 %** | ≥ 15 % |
| shots at nothing | 198 | 169 | — (fire on the beat) |
| hull strikes / deaths | 0 / 0 | 3 / 0 | — |

The guard (`engagement.test.ts`) reproduces the control arm exactly and asserts
the two producer targets, so a later change cannot quietly take the guns off
the target again.

**Metric fix that made this measurable.** The engagement trace's
`enemyReachable` counted **asteroids** as enemies, inflating the denominator
with ticks that had no enemy at all; it now excludes them, and a new
`enemyInReach` sample/`engagedShareInReach` fold supplies the agreed
denominator.

**What is not attempted.** A fixed-forward gun cannot aim while dodging, and an
independent turret is explicitly out of scope. Fire discipline (fire only when
aligned) is deliberately not enabled: the demo bot must fire on the player's
rhythm.

### 9.22 Weapon-aware engagement distance (AH-0MXLUFS5T001G8DJ)

The engage standoff used to be **weapon-agnostic**: `engage` held at
`engagementRange` (default **140 px**, overridable per enemy content profile)
— the **maximum** reach across the whole loadout (`getEffectiveWeaponRange()`
returns the largest of hitscan length / AOE reach / `bulletSpeed ×
bulletLifetime`) — so a ship carrying a long-range cannon **and** a
short-range spread parked where only the longest weapon could fire.

**The per-weapon-reach seam.** `Player.getWeaponReaches()` exposes every
active weapon's own reach, and the snapshot builder carries it as
`BotPlayer.weaponReaches` beside the existing scalar `weaponRange` (the
structural getter `getWeaponReaches?()`): a player source without the getter
omits the field and the bot falls back to the old rule, so the seam is
additive.

**The coverage-count rule.** `weaponAwareStandoff` in
`src/ai/framework/competent/behaviours.ts` chooses the candidate distance
that maximises how many active weapons are in range **there** (ties broken
toward the longer reach), **clamped** against the `engagementRange` ceiling
(the content profile's override when it sets one). Every candidate is
clamped, so the bot never opens the standoff beyond today's range, and the
hysteresis band ([section 9.8](#98-rotation-skills-ah-0mv1dusm2005hl98))
applies around the derived distance exactly as it applied around
`engagementRange`.

**Degenerate cases are byte-identical.** A single-weapon loadout, an empty or
absent `weaponReaches`, non-finite reaches and the disabled toggle all return
the `engagementRange` ceiling unchanged — the no-regression guarantee for
single-weapon loadouts holds with the rule on.

**The toggle.** `weaponAwareEngagementEnabled` (`COMPETENT_BOT_TUNABLES`,
toggle in `BOT_TUNING_TOGGLES`) — **on by default** in the compiled factory
defaults and authored `true` in the shipped `Default` preset, so the rule is
one documented switch that is cheaply reversible; off reproduces the fixed
max-reach standoff exactly.

**Gym↔game parity.** The rule lives once in the shared competent core, so
`PlayScene`'s demo run and the bot-tuning gym fly the same standoff; the gym
only edits the toggle live — recorded in
[`docs/GYM_PARITY.md`](../GYM_PARITY.md) (Shared weapon-aware engagement
standoff). `GymWeaponTuning` is player-flown and runs no competent-bot code,
so the standoff rule never runs there — absence of the bot is not a
divergence.

**Tests.** `src/entities/Player.test.ts` (the per-weapon reaches),
`src/ai/botSnapshot.test.ts` (the seam and its omission),
`src/ai/framework/competent/behaviours.test.ts` and
`competentBot.integration.test.ts` (the coverage-count rule, the clamp and
the degenerate cases).

## 10. Testing

### 9.21 Human-length turn presses: a banded press floor and a re-press cooldown (AH-0MXLSTZFM0086W20)

The demo bot still read as a machine gun on the **rotation** thrusters: the
flat `turnPressMinMs = 30 ms` hold allowed ~2-tick A/D taps, there was no gap
between a release and the next press, and `alignmentToleranceRad = 0.16` rad
(~9°) was tighter than a person's "good enough" heading. The governor now
treats a turn press as a human key burst.

- **Banded press floor (AC1).** A turn press is held for a duration drawn per
  press from `[turnPressMinMs, turnPressMaxMs]` on a dedicated seeded stream
  (`seed + 6`), so the draw cannot shift the thrust/reverse/aim sequences.
  `turnPressMaxMs = 0` keeps the flat `turnPressMinMs` hold and consumes no
  draw, which is the compiled factory default. A release or flip request
  inside the drawn window cannot cut the press short; when the ship is still
  turning at the window's end the press continues with a fresh draw ("at
  least" the floor). Aim intents share the floor and hold a flip, but a
  **closed-loop release is still honoured immediately**, so aim precision is
  unchanged (AC1).
- **Re-press cooldown (AC2).** `turnCooldownMs` opens a released gap after a
  press ends, so release → press → release dithering cannot happen inside a
  human re-press latency. `0` restores the immediate re-press (the compiled
  default).
- **Brake exemption (AC7).** A requested **reversal** whose predicted
  stop-heading error exceeds `alignmentToleranceRad + turnHysteresisRad`
  bypasses the cooldown, so a genuine large correction — a hazard brake — is
  never delayed. The magnitude is the one the resolver already computes, read
  through a small out-parameter rather than a second prediction.
- **Wider travel deadband (AC5).** The shipped `Default` preset carries
  `alignmentToleranceRad = 0.26` rad (~15°), `turnPressMinMs = 120`,
  `turnPressMaxMs = 180`, `turnCooldownMs = 100` and `turnHysteresisRad = 0.25`
  (unchanged). The compiled factory defaults keep 0.16 rad and the inert band
  and cooldown, so every pinned pre-change harness that flies the compiled
  defaults stays byte-identical.
- **Sticky direction for hysteresis.** In band mode the committed turn
  direction stays set across the release, so the hysteresis margin still
  guards the next reversal instead of letting a released key reverse at the
  bare deadband edge.
- **Live tuning (AC5).** `turnPressMaxMs` and `turnCooldownMs` are registered
  in `src/ai/tuningFields.ts` (group `human`) so the `GymBotTuning` panel edits
  them live; `PlayScene`'s demo bot and every gym fly the one shared governor.
- **Reverse-press emission carry (AH-0MXTGQ8PE0053GBZ · AC4).** A **held**
  reverse press stays emitted through the alignment gate: while the press hold
  is still running, `resolveReversePress` records that the hold owned the tick
  and the asteroids post-processing keeps `reverse: true` even when
  `toAsteroidsInput` drops it for an off-band travel bearing, so one press is
  one visible burn instead of a flicker. The carry is gated on
  `humanTurnPressBandEnabled()` — the same predicate the turn-press band uses,
  so the compiled factory defaults stay byte-identical — and on
  `reverseEnabled`, touches only the `reverse` flag (the turn keys keep
  following the live intent), and consumes no RNG draw.
- **Style fit (AC6).** `src/ai/style/fitting.ts` raises the turn-press clamp to
  **100–240 ms** (never below a human tap) and re-derives the mapping so a
  typical human (300 ms mean hold) reproduces the shipped 120 ms floor with a
  180 ms band top and a 100 ms gap; see [`STYLE_MATCHING.md`](./STYLE_MATCHING.md).

#### Measured campaign effect (AC4)

The measurement flies the **shipped `Default` preset's** human block (the
configuration the game plays) over the AC4 sweep (seeds 1/2/3, 18 000 ticks):

```bash
node scripts/bot-churn.mjs --human-preset Default --out eval-output/churn-candidate
```

The pre-change baseline was recorded on the branch base with the same sweep
and the same preset values before this change (`PRE_CHANGE_PRESS_BASELINE` in
`src/ai/eval/botChurn.ts`):

| Figure (mean per deployment) | Pre-change baseline | Shipped cadence |
|---|---|---|
| Turn presses | 588.67 | **365.33** |
| Shortest turn press | 16.7 ms | 16.7 ms (aim tap) |
| Mean turn press | 340 ms | **527 ms** |
| Turn presses under 100 ms | 152.33 | **20.67** |
| `turnDutyCycle` | 0.6633 | **0.6414** |
| `turnFlips` | 25.67 | **0** |
| `turnReversals` | 196.67 | **135** |
| `forwardToggles` | 766 | **504.67** |
| `reversePresses` | 0 | 0 |
| `goalSwitchRate` | 0.0967 | **0.0889** |
| `meanHoldSeconds` | 10.03 | **11.04** |
| Power-ups / enemies | 28 / 269.7 | 26.3 / 272.3 |
| Minerals / minute | 86.07 | 87.87 |

**Residual short presses.** Every *travel* press now clears the 100 ms human
tap floor. The remaining sub-100 ms presses are **aim** releases: the
closed-loop weapon-axis release stays immediate so aim precision — and with
it the engagement and oscillation baselines — is unchanged (AC1). Holding an
aim press through its floor instead (the alternative) removes the 20.67 but
regresses the shipped-preset skirmish engaged share from 0.90 to 0.64 (target
0.85) and the oscillation control-loop flip rate from 0.10/s to 1.45/s (cap
1.0/s), i.e. it makes the bot a visibly worse pilot. The seeded AC4 guard
(`src/ai/eval/botChurn.test.ts`) therefore pins the press floor, the mean, the
strictly-fewer presses/reversals and the >75 % reduction in short presses.
Producer decision (2026-12-18, delegated): keep the aim release immediate and
re-baseline the two shipped-preset targets the AC5 values move.

**Re-baselined shipped-preset targets.** Two pinned shipped-preset measures
moved with the AC5 values (0.26 rad / 120–180 ms / 100 ms) and were
re-recorded, keeping every *pre-change* fixture untouched:

| Measure | Old (0.16 rad / 30 ms) | New shipped preset |
|---|---|---|
| Skirmish `engagedShare` (strict) | 0.5636 | **0.5015** |
| Skirmish `engagedShareInReach` (target 0.85) | 0.8733 | **0.9002** |
| Arena oscillation `reverseTransitionsPerSecond` (cap) | 0.627 (cap 1.7) | **0.9844 (cap 1.7)** |
| Arena oscillation `turnSignFlipsPerSecond` (cap 2.0) | 1.664 | **1.0889** |
| Control-loop flip rate (cap 1.0) | 0.191 | **0.1022** |

After the edge clearance term retired (AH-0MXROBAX0002NNT0) the shipped-preset
skirmish reads **0.4998** strict engaged share and **0.9089** in-reach
(control 0.1000 / 0.1089); the pre-change fixtures stay untouched. The retro
human limits below moved the shipped-preset skirmish once more (strict engaged
share **0.4860**, in-reach **0.8996**, hit rate **0.1921**, player deaths 0).

`alignmentToleranceRad = 0.26` alone accounts for most of the engaged-share
move (a flat 120 ms / no-band control at 0.26 rad measures 0.5588 strict,
0.8029 in reach), so it is the mandated wider deadband rather than the band or
cooldown. The style-match representative seed moved from 31 to 23 when the
fitted governor's press floor changed; the 32-seed sweep still passes.

**Reverse-press emission carry and the restored cap (AH-0MXTGQ8PE0053GBZ ·
AH-0MY31G7TP006H5KG).** The reverse-transition rise was retro-channel flicker:
at the human cadence the nose crossed the burn alignment that gates the retro
press more often, and each crossing dropped an in-progress reverse press for a
tick. The governor now **carries a held reverse press through the alignment
gate** — `resolveReversePress` records a still-running hold and the asteroids
post-processing keeps `reverse: true` while that hold runs — gated on the same
`humanTurnPressBandEnabled()` predicate as the turn-press band, so the compiled
factory defaults stay byte-identical. The carry touches only the `reverse`
flag, consumes no RNG draw, adds no tuning knob, and never bypasses the ship's
`reverseEnabled` flag or the safety brake.

With the carry the arena oscillation sweep (seeds 1/7/42) measures pooled
`reverseTransitionsPerSecond` **3.8911 /s → 0.9844 /s** (per class: chaser
1.3444, diver 2.0778, patroller 1.2444, formation 0.0889, roamer 0.1667), so
the cap in `src/ai/eval/oscillation.test.ts` is **restored to its measured
1.7 /s**. The control-loop caps still hold (measured
`reverseTransitionsPerSecond` 0 /s < 0.35, `driveSignFlipsPerSecond` 0 /s <
0.25, `thrustTransitionsPerSecond` 0 /s < 1.7), and every pre-change fixture
(`oscillation.baseline.json`, `aimOscillation.baseline.json`,
`engagement.baseline.json`, and the `.control` arm of
`engagementShippedSkirmish.baseline.json`) stays byte-identical.

**Shipped-preset skirmish movement (recorded, not re-snapped).** The hold's
output carry moves the shipped `Default` skirmish arm; per the *Fixture and cap
policy* the `.shipped` block was re-recorded from the measured run and the
`.control` block left untouched. Before carry → after carry (shipped `Default`):

| Measure | Before carry | After carry | Target |
|---|---|---|---|
| Skirmish `engagedShare` (strict) | 0.4998 | **0.4876** | recorded |
| Skirmish `engagedShareInReach` | 0.9089 | **0.8622** | ≥ 0.85 (met) |
| Skirmish `hitRate` | 0.1754 | **0.2114** | ≥ 0.15 (met) |
| Skirmish `playerDeaths` | 0 | **0** | ≤ control 0 (met) |
| Skirmish `playerHits` | 3 | **2** | recorded |

**Retro human limits: release window and re-press gap (AH-0MXTGQ8PE0053GBZ ·
AH-0MY8QWOC5008EEMH).** The carry removed the alignment-gate flicker but the
producer still saw the retro pressing too frequently: measured on the shipped
`Default` preset, 226 retro presses pooled (0.502 /s) with the retro on 39.8 %
of the arena window, and **100 of 198 inter-press gaps shorter than 3 ticks
(50 ms)** — the key lifting for a frame or two and re-pressing. Two causes,
both fixed in the governor:

1. **The press did not own its draw tick.** The emission carry only covered a
   press that had *already* been running (`reversePressHeld` was set on the
   hold-decrement path, not when a fresh press was drawn), so a press drawn
   with the nose outside the 0.26 rad burn alignment band was emitted one tick
   late: on, one frame off, then on. `resolveReversePress` now flags the draw
   tick as held too, so a press is emitted from the tick it starts.
2. **No human limits on the reverse key.** Two knobs join
   `BOT_HUMAN_INPUT_TUNABLES`, both `0` (inert) in the compiled factory
   defaults and both gated on `humanTurnPressBandEnabled()` so every pinned
   pre-change fixture stays byte-identical:
   - `reverseReleaseHoldMs` (Default **250 ms**) — the key stays down after
     its drawn press hold has run out until the request has been absent for
     this window; a brief brake-assist dropout then continues one visible burn
     (a request returning inside the window draws a fresh press with no on/off
     transition).
   - `reverseCooldownMs` (Default **150 ms**) — the released gap after a lift,
     mirroring `turnCooldownMs`; a release can never read as a one-frame
     blink.

Measured on the documented arena matrix (seeds 1/7/42), shipped `Default`:

| Measure | Before (dev, carry only) | After (draw-tick carry + human limits) |
|---|---|---|
| Pooled `reverseTransitionsPerSecond` (cap 1.7) | 0.9844 | **0.4822** |
| chaser | 1.3444 | **0.7889** |
| diver | 2.0778 | **0.7444** |
| patroller | 1.2444 | **0.6778** |
| formation | 0.0889 | **0.0667** |
| roamer | 0.1667 | **0.1333** |
| Pooled `driveSignFlipsPerSecond` (cap 0.25) | 0.1933 | **0.1978** |
| Pooled `thrustTransitionsPerSecond` (cap 1.7) | 1.2467 | **1.4467** |
| Pooled `turnSignFlipsPerSecond` (cap 2.0) | 0.5378 | **0.4867** |

The arena cap stays at **1.7 /s** and the control-loop caps still hold
(measured `reverseTransitionsPerSecond` 0 /s, `driveSignFlipsPerSecond` 0 /s,
`thrustTransitionsPerSecond` 0 /s). The `.shipped` block of
`engagementShippedSkirmish.baseline.json` was re-recorded from the measured run
(strict engaged share 0.4876 → 0.4860, in-reach 0.8622 → 0.8996, hit rate
0.2114 → 0.1921, player deaths 0 → 0 — the producer sanctioned the re-record),
the `.control` arm and every pre-change fixture are byte-identical, and the
`botChurn` press measures are unchanged (reverse presses 0, turn presses 310,
forward toggles 28 over the three-seed campaign arm).

**Bounded hazard-kite correction (AH-0MY8QWVK20045ADQ).** The carry and the
human release limits fixed the retro *flicker*, but the retro **volume** under
the human turn cadence was still far above the pre-cadence bot: the shipped
`Default` preset was retro-braking for 42 % of the arena oscillation window
with 112 presses pooled (0.249 /s). Measuring the request trace showed the
driver: the cadence keeps the nose inside the burn alignment more of the time,
so the `engage` behaviour's **hazard-driven kite** (back off from the aim
target under reverse while a hazard is on a collision course) is emitted as a
sustained burn — `hazardThreatensPlayer` keeps reporting a threat while the
bodies are inside `threatRadius`, and the ship's 120 px/s retro barely
out-runs a 110 px/s diver, so the kite held the key down for seconds at a
time. The engage brake-assist (`mayReverse`) was measured and ruled out: it is
not what fires on this matrix (`reverseBrakeEnabled: false` moves the retro
duty by under a point).

`reverseKiteBurstMs` (factory default `0` — inert, so every pinned pre-change
fixture stays byte-identical; shipped `Default` **500 ms**) bounds one
hazard-driven kite to a deliberate reverse burst per threatening episode; once
spent the kite rests and re-arms only after the threat has cleared. The aim
axis is never released and a threatening incoming shot still kites as before.
Levers measured and rejected before it: release-on-separating (duty 42.2 →
38.1 %, contacts 68 → 111), a closing-speed entry gate ahead of the aim
(22.9 %, contacts 96), and handing the collision to the steering fan with a
released aim lock (duty 1.8 % but the shipped skirmish in-reach engaged share
fell 0.8996 → 0.7891, under its 0.85 target). Swept burst windows: 300 ms →
6.50 % duty / 0.071 presses per second, **500 ms → 7.34 % / 0.071**, 800 ms →
7.27 % / 0.064; the press hold dominates the duty at every window, and
**500 ms** is chosen as a human-length correction that still leaves the diver
class a real correction.

Measured on the documented arena matrix (seeds 1/7/42), shipped `Default`,
before → after this gate (dev `3c2f9386f` → this change):

| Measure | Before (dev) | After (burst 500 ms) |
|---|---|---|
| Pooled retro duty (on-ticks) | 42.19 % | **7.34 %** |
| Pooled retro presses | 112 | **32** |
| Pooled retro press rate | 0.249 /s | **0.071 /s** |
| chaser duty / press rate | 67.9 % / 0.400 /s | **6.8 % / 0.067 /s** |
| diver duty / press rate | 75.0 % / 0.389 /s | **10.2 % / 0.089 /s** |
| patroller duty / press rate | 57.4 % / 0.356 /s | **6.8 % / 0.067 /s** |
| formation duty / press rate | 3.1 % / 0.033 /s | **3.1 % / 0.033 /s** |
| roamer duty / press rate | 7.6 % / 0.067 /s | **9.9 % / 0.100 /s** |
| Pooled `reverseTransitionsPerSecond` (cap 1.7) | 0.4822 | **0.1400** |
| Pooled `driveSignFlipsPerSecond` (cap 0.25) | 0.1978 | **0.0622** |
| Pooled `thrustTransitionsPerSecond` (cap 1.7) | 1.4467 | **1.1244** |
| Pooled `turnSignFlipsPerSecond` (cap 2.0) | 0.4867 | **0.6422** |
| Arena enemy-body contacts (avoidable) | 68 (56) | **30 (29)** |

The arena cap stays at **1.7 /s** and every control-loop cap still holds
(measured 0 /s on the control-loop arms). Every pinned pre-change fixture is
byte-identical — `oscillation.baseline.json`, `aimOscillation.baseline.json`,
`engagement.baseline.json`, the `.control` arm of
`engagementShippedSkirmish.baseline.json`, `aimAccuracy.baseline.json` and
`activity.baseline.json` — because the knob is `0` in the compiled factory
defaults and each pre-change control arm pins it explicitly (the pre-fix arms
fly the shipped preset, so a new preset knob has to be pinned there too). No
shipped-preset skirmish measure moved: the `.shipped` block reads exactly
before → after (engaged share 0.4860, in-reach 0.8996, hit rate 0.1921, player
deaths 0), so it was not re-recorded. `src/ai/eval/oscillation.test.ts` pins
the retro volume itself (duty and press rate below 0.15 on the shipped
preset), and `behaviours.test.ts` covers the burst, the re-arm and the
unchanged shot kite.

### 9.16 Boss attack awareness (AH-0MX2HTNV3004IKEV)

A live boss is already the bot's engagement target (`engage-boss`, §9.1). This
section covers the bot's awareness of the boss's **attacks and movement** on
top of that focus-fire. All of it lives once in the shared competent core, so
`PlayScene` and every boss-capable gym run identical code.

**Exposure (read-only, additive).** The snapshot builder carries optional
boss-attack state from the structural `BotBossSource` seam:

- `BotBoss.telegraph` — `{ active, remainingMs }`, from the boss entity's ≥500 ms
  wind-up (`isTelegraphing` / `getTelegraphRemainingMs`).
- `BotBoss.pulse` — `{ x, y, radius, speed, harmful }`, from the live pulse ring
  (`getPulseWaveState`). The centre is pinned where the ring spawned; `harmful`
  is `false` for the shipped ring until AH-0MX35D7AI006ZMUA makes it lethal.
- `BotDrop.bossMatchup` — the drop weapon's verdict against the current boss
  (`strong | weak | neutral`), resolved by the scene from the run's hex matchup
  (`getBossMatchupForDrop`, backed by `resolveBossMatchup`).

Every field is optional: a source that does not expose it produces the
pre-change snapshot shape exactly.

**World model.** `buildPulseHazard` (§9.10) classifies the ring: it is
`outside` while the ship is beyond the front and `threatens` only when the ring
is `harmful` and the front reaches the ship inside the look-ahead horizon. A
harmful `threatens` front also feeds `survivalUrgency`, so the `survive` goal
pre-empts and `evade` flees the ring centre.

**Boss-body future avoidance.** The `engage` behaviour exempts its target from
the *predictive* hazard test only while the candidate bearing aims **through**
it. On every other bearing the boss's future body is avoided like any moving
hazard, so a figure-of-8 boss path cannot be flown into. The positional
`dangerMargin` rule still applies on every bearing.

**Repositioning.** When the boss telegraphs a volley, `engage` breaks its
hold-station posture (§9.13) and slides laterally across the incoming-fire
line; a harmful pulse front does the same. Neither changes the committed goal —
the bot stays on the boss while it repositions.

**Break-off whitelist (producer Q2=B).** While `engage-boss` is the committed
hard primary the bot diverts for **exactly two** things and nothing else:

- an **Extra Life**, which already outranks the boss on the higher `secure-life`
  hard-primary band; and
- a **boss-`strong` weapon**, the one secondary the boss primary marks
  `permitsBossBreakOff` and the power-up goal marks `isBossBreakOff`. Ordinary
  minerals and power-ups never divert.

When the weapon is collected (or gone) the break-off is invalid and the boss
resumes as the active primary. The whitelist is data (content value +
snapshot verdict), never a `switch` on weapon ids.

The framework's unit tests live beside it:

- `worldModel.test.ts` — prediction in isolation, including a player dodge.
- `registry.test.ts` — registration, lookup, duplicate protection, order.
- `content.test.ts` — content lookup, the documented unknown-content default,
  and duplicate protection.
- `commitment.test.ts` — the three release rules and deterministic replay.
- `botBrain.test.ts` — selection, dispatch, fallback, world integration and
  deterministic replay of a decision sequence.
- `legacyPolicy.test.ts` — parity with the original pure decision.

The competent content is tested in `src/ai/framework/competent/`:

- `steering.test.ts` — safe/unsafe bearings, path-around, aim, forward model,
  predictive hazard avoidance.
- `hazardVelocity.test.ts` — the bot-side hazard-velocity estimator.
- `goals.test.ts` — utility bands and priority order.
- `behaviours.test.ts` — collect/engage/evade/reposition intents.
- `content.test.ts` — synthetic enemy/asteroid/drop content, the shipped
  registry completeness guard, and graceful unknown content (AC3/AC4).
- `competentBot.test.ts` — commitment/hysteresis and dispatch.
- `competentBot.integration.test.ts` — a deterministic seeded run, the
  hard-constraint dodge, the priority-weighted A/B against the legacy ladder
  (AC6), a majority-based **objective-advantage seed sweep** that compares
  the objective sub-score (minerals, power-ups, enemies) on a bullet-free
  scenario over a documented 32-seed set, so a small feel tweak cannot fail
  the suite by flipping one representative run, and the boss attack-awareness
  break-off/telegraph/pulse branches (AH-0MX2HTNV3004IKEV).

`botFrameworkDocs.test.ts`, `competent/competentBotDocs.test.ts` and
`contentDocs.test.ts` guard the presence of this document and its key
sections.

## 11. Teaching the bot about new content

New enemies, power-ups and weapons are handled through the **content
registry** (`src/ai/framework/content.ts`) — no core, goal or behaviour code
changes (AH-0MUY08X98002TRHT). The registry has two profile kinds.

### 11.1 Enemy archetype profiles (`EnemyContentProfile`)

```ts
export interface EnemyContentProfile {
  id: string;                     // archetype key, e.g. 'diver'
  threat: number;                 // relative threat, neutral 1
  engagementRange?: number;       // preferred standoff px (optional)
  aim: 'none' | 'direct' | 'lead';// how to hold the aim axis
  asteroidLike: boolean;          // true = asteroid-band hazard
}
```

- **`threat`** scales the archetype's proximity score inside the enemy band,
  so a more dangerous enemy is engaged first. It is relative and **never**
  lets the enemy band outrank the collection bands.
- **`engagementRange`** is the preferred standoff. Omit it to use the
  behaviour tunable (`COMPETENT_BOT_TUNABLES.engagementRange`), keeping ranges
  single-sourced unless an archetype needs its own.
- **`aim`** is how the bot holds its aim axis. `direct` points the hull at the
  target and coasts once in range; `none` closes without aim reasoning (e.g.
  the mineral-seeking harvester); `lead` is reserved for predictive lead and
  currently behaves as `direct` because the read-only snapshot exposes no
  enemy velocity.
- **`asteroidLike`** is what the world model uses to partition the archetype
  into `liveAsteroids` (the `engage-asteroid` band). An unknown archetype is
  treated as a non-asteroid combat target.

**The shipped boss profile.** `COMPETENT_BOT_CONTENT` registers
`{ id: 'boss', threat: 2, aim: 'direct', asteroidLike: false }`
(AH-0MVBMESIE003YQ68 · AC1) — twice the neutral enemy weight, aimed directly,
with no `engagementRange` override so its standoff stays single-sourced in
the tunables. The final boss and every per-level mini-boss arrive at the bot
through the same `boss` snapshot slot, so they share this profile. While a
live boss is inside the enemy seek range the `engage-boss` band (section 9.1)
gives it hard priority regardless of nearer enemies; the `threat: 2` weight
is the *fallback* value used when the band is invalid (boss out of range).

### 11.2 Power-up / weapon drop profiles (`DropContentProfile`)

```ts
export interface DropContentProfile {
  id: string;      // drop id, e.g. 'extra_life' or 'nova'
  value: number;   // collection desirability, neutral 1
}
```

`value` is consumed twice: the `collect-powerup` goal scorer scales its
utility by it, and the `collect` behaviour prefers the best
`value / (1 + distance)` target. A higher value therefore beats a slightly
nearer lower-value drop, while a value of `1` reproduces the legacy
nearest-first behaviour exactly.

### 11.3 Registering synthetic or custom content

Build a registry and pass it to the brain; the factory's `content` option
defaults to the shipped `COMPETENT_BOT_CONTENT`:

```ts
import { createBotContent, createCompetentBotBrain } from './framework';

const content = createBotContent({
  enemies: [
    { id: 'sapper', threat: 1.4, engagementRange: 180, aim: 'direct',
      asteroidLike: false },
    { id: 'void_rock', threat: 1, aim: 'direct', asteroidLike: true },
  ],
  drops: [{ id: 'quantum_core', value: 1.5 }],
});

const brain = createCompetentBotBrain({ content });
```

The brain now treats `sapper` as a priority combat target, `void_rock` as an
asteroid-band hazard, and `quantum_core` as a high-value collection target —
with no code change anywhere in the framework or the competent content.

### 11.4 Unknown content (documented default)

Lookup for an id that is not registered resolves to the documented default
rather than throwing:

| Unknown | Resolves to | Effect |
|---|---|---|
| enemy archetype | `DEFAULT_ENEMY_PROFILE` | `threat: 1`, `aim: 'direct'`, `asteroidLike: false`, tunable engagement range |
| drop id | `DEFAULT_DROP_PROFILE` | `value: 1` (neutral, nearest-first collection) |

This mirrors the enemy factory, which falls back to `Scout` for a custom
Save-As archetype, so a new entity never freezes or derails the bot.

### 11.5 Where the shipped content lives

The shipped profiles are in `src/ai/framework/competent/content.ts`
(`COMPETENT_BOT_CONTENT`): every archetype `createEnemyFromConfig` can spawn
plus the boss (`BOSS_ENEMY_ID`, spawned by its own layer), and every id in
`POWER_UP_CATALOGUE` / `WEAPON_DROP_IDS` has an entry. A guard test fails if a
new game id is added without a profile.

## 12. Tuning the bot live (the bot-tuning gym)

The **Bot Tuning** gym (`src/scenes/gym/GymBotTuning.ts`, listed as
`BotTuning` on the gym index) is the hands-on companion to the headless
evaluation arena. It lets a designer watch the structured competent bot play
and adjust its parameters in real time.

- **Random, reproducible levels.** `src/utils/randomLevel.ts` wraps the
  runtime auto-sequencer (`src/core/difficultySequencer.ts`) to generate a
  `LevelDefinition` from a seed. The same seed produces the same level, so a
  before/after tuning comparison is apples to apples. When a level is cleared
  the gym generates a fresh one (or press **New Random Level**).
- **Shared bot behaviour.** The gym drives the player through the shared
  `CombatCoreScene.getBotInput()` seam with the same
  `createCompetentBotBrain()` policy and `BotInputGovernor` that `PlayScene`
  uses — no divergent copy. The only gym-specific state is the scenario (the
  tuning UI; the inherited supply layer below).
- **Shared supply layer.** `GymLevel` plays every level with the game's
  supply mechanics: a mineral field is seeded, a destroyed enemy leaves
  minerals via the shared `resolveMineralKillDrops` rule, and power-up/weapon
  drops appear on the field on the shared `buildDefaultDropSpawner` +
  `RandomAvoidingPlacement` cadence. Minerals and drops are collected through
  the shared `collectMinerals` / `_updateDropLayer` paths, so the bot's
  `collect-mineral`, `collect-powerup` and `secure-life` goals are exercised
  exactly as they are in the game. The live drops and minerals are exposed in
  the bot snapshot (`getBotSnapshot()`); a full mineral hold resolves through
  the shared `applyMineralChoiceReward` **without** the modal choice scene, so
  an autonomous run never pauses (the single documented gym-only divergence).
- **Live sliders.** The collapsible panel exposes one slider per entry in
  `BOT_TUNING_NUMERIC_FIELDS` (`src/ai/tuningFields.ts`) plus boolean toggles:
  the utility bands, seek ranges, standoff/danger margins, prediction
  horizons and speeds, steering weights, commitment hysteresis, the world
  model, the human-input reaction/press cadence (including the smooth-turning
  knobs `alignmentToleranceRad` / `turnHysteresisRad` / `turnPressMinMs` / `turnPressMaxMs` / `turnCooldownMs`),
  collection's `collectReverseBrake` toggle and `collectOvershootMargin`
  slider, the idle-time sweep `patrolRadius` / `patrolAngularSpeed` sliders
  (with `repositionRadius` as the sweep's arrival tolerance —
  AH-0MX8U1T4T006UYOG, [section 9.1](#91-goals-and-priorities)), the
  rotation-skill knobs `skill` / `maxAimErrorRad` /
  `aimErrorRad` / `aimErrorDecay` / `aimErrorResetDistance` /
  `aimLeadAlignSeconds` / `aimLeadIterations` (`aimLeadEnabled` toggle), and
  the hold-station posture `holdFireEnabled` (toggle) /
  `holdFireHorizonSeconds` / `holdFireLineRadiusPx` (sliders), the lifecycle
  posture `lifecyclePatrolEnabled` (toggle, AH-0MX8U1UHA008Y0OQ,
  [section 9.18](#918-no-dead-time-between-waves-and-during-spawns-ah-0mx8u1uha008y0oq))
  and the standing
  engagement posture `engagementPostureEnabled` (toggle,
  AH-0MX8U1TT60084LW7,
  [section 9.17](#917-shoot-at-enemies-engagement-posture-and-aim-ah-0mx8u1tt60084lw7)),
  and the weapon-aware engagement standoff
  `weaponAwareEngagementEnabled` (toggle, AH-0MXLUFS5T001G8DJ,
  [section 9.22](#922-weapon-aware-engagement-distance-ah-0mxlufs5t001g8dj))
  (AH-0MV1DUSM2005HL98 · AC4; posture: AH-0MWW2PFU8001J0PM,
  [section 9.13](#913-hold-station-posture-stay-still-and-shoot-ah-0mww2pfu8001j0pm);
  smooth turning:
  AH-0MWJ1680Z001QYV2 audit rejection, [section 9.12](#912-smooth-turning-and-overshoot-tolerance-ah-0mwj1680z001qyv2-audit-rejection)).
  Moving a slider rebuilds the live brain and governor immediately. The `playerSpeed` / `frictionDeceleration` sliders
  are **overrides**: moving one away from its default makes it win over the
  live ship config; left at the default it is a fallback and the ship's live
  config wins (the same precedence the shipped demo resolves —
  [section 9.4](#94-single-sourced-tuning-ac5)).
- **Adaptive aim-error knobs (AH-0MWR057Q8004PBOD · AH-0MWR05J320041SAA).**
  Three live sliders drive the learning aim error described in
  [section 9.8](#98-rotation-skills-ah-0mv1dusm2005hl98):
  - **`aimErrorRad`** (default **0.02** rad) — the live aim-error magnitude.
    It starts at this value and only perturbs intents flagged as **aim**
    (never survival/evade/travel). At **`0`** the governor consumes no draw and
    the committed decision is byte-for-byte the pre-adaptive aim.
  - **`aimErrorDecay`** (default **0.5**) — the multiplier applied to the live
    error on every confirmed hit on the engaged target (`notifyAimHit` seam),
    floored at **0**, so a bot that keeps connecting zeroes in. At **`1`** the
    error never decays (a fixed aim error); at **`0`** a single hit removes it.
  - **`aimErrorResetDistance`** (default **60** px, torus-aware) — the ship
    travel, measured from its position at the last hit, after which the error
    is restored to `aimErrorRad` (a **repositioning move**). Changing the
    engagement target also re-arms it. At **`0`** any movement re-arms
    immediately (the error never stays reduced).
  All three are ordinary `BOT_TUNING_NUMERIC_FIELDS` sliders (live-rebuild,
  persisted in `src/data/bot-tuning.json`), and the boss — which has no
  bot-side id in the hit seam — keeps the fixed `skill` error only.
- **Oscillation-damping knobs (AH-0MWT4BBYO0085CN8 · RAC5).** Three controls
  complete the anti-oscillation surface described in
  [section 9.8](#98-rotation-skills-ah-0mv1dusm2005hl98):
  - **`aimDampingEnabled`** (toggle, factory **off**, shipped `Default` preset
    **on**) — damps the aim actuator: an established aim turn cannot flip for
    `aimTurnHoldMs`, and the adaptive aim-error angle is held between confirmed
    hits instead of being redrawn every reaction. Off restores the exact
    pre-change actuator.
  - **`aimTurnHoldMs`** (default **300 ms**) — the aim flip-hold window. A
    requested reversal inside it is released (the ship coasts); a release is
    still honoured immediately, so aim precision is unchanged. At **`0`** only
    the flip hold is disabled.
  - **`engagementRangeHysteresis`** (default **40 px** in the shipped preset,
    **0** factory) — the sticky band around `engagementRange`. Inside the
    standoff the bot stays inside until the target is this much farther away,
    and the band also suppresses the reverse brake, so the forward and retro
    thrusters cannot toggle across the boundary. At **`0`** the pre-change
    single-boundary rule is restored.
- **Per-parameter tooltips.** Every slider and toggle carries a plain-English
  `description` in its `BotTuningFieldSpec`/`BotTuningToggleSpec`
  (`src/ai/tuningFields.ts`), authored in lockstep with the tunables' JSDoc.
  The gym attaches each description through the reusable `attachTooltip`
  helper (`src/utils/gymTooltip.ts`, styles in `src/style.css`): hover a
  control to read what it does, or tab-focus it — keyboard and screen-reader
  users get the same help because each control's `aria-describedby` points at
  its tooltip (which is appended to `<body>` and `position: fixed`, so the
  panel's scroll container never clips it). Adding a new tunable requires a
  non-empty `description` on its spec — a unit test in
  `src/ai/tuningFields.test.ts` fails otherwise, so no future slider can
  ship unlabelled.
- **Named configurations.** **Save** overwrites the current configuration,
  **Save As…** creates a named one, and the selector loads any saved
  configuration. Presets are persisted by `src/core/botTuningStore.ts` as a
  versioned, corrupt-safe JSON blob in `localStorage` (the same
  browser-native pattern as `src/core/rules.ts`); a missing or malformed blob
  falls back to the **bundled baseline** (`src/data/bot-tuning.json`, shipped
  via `src/core/bundledConfig.ts`) and only then to the built-in `Default`
  (AH-0MV9GZD2C005IIU3). Every Git-tracked build therefore ships the tuned
  configurations, so a fresh checkout or a distributed build (e.g. the GitHub
  Pages alpha) flies the same definitions instead of generic factory defaults.
- **Save to repo (dev server only).** The **Save to repo** button writes the
  current store state back to the Git-tracked baseline
  `src/data/bot-tuning.json` through a dev-only Vite middleware
  (`vite/plugins/botTuningPlugin.ts`, `PUT /api/bot-tuning/src/data/bot-tuning.json`),
  so refreshing the shipped baseline no longer needs the manual
  Export → overwrite → commit dance (AH-0MVBJ0DUI009B6AM). It mirrors the CSV
  write-back precedent: `apply: 'serve'` only, a one-entry allowed-path
  allowlist, schema validation before any file access, and an atomic
  temp-file + rename write. Outside the dev server the control is disabled
  and the store reports the write as unavailable, so a production/static
  build can never mutate the shipped baseline.
- **Watch Demo and recordings fly the saved config.** The shipped attract
  demo (`PlayScene` demo mode) reads the same store when it starts — and when
  the demo is re-enabled mid-session — and rebuilds its `BotBrain` /
  `BotInputGovernor` from the currently-selected configuration through the
  same `toCompetentOverrides` / `toHumanOverrides` mapping the gym uses
  (AH-0MV6MFDYG001E6PL). Outside demo mode the bot seam is inert, so a human
  run never consults the store. Because the recording tools launch a fresh
  browser, the gym's **Export** button downloads the store as JSON for
  `npm run capture -- --bot-config file.json` (and
  `npm run record -- --bot --bot-config file.json`), which injects that state
  into the recording page before the game boots — so a recorded demo flies the
  designer's tuning. Without `--bot-config` the fresh recording browser flies
  the bundled baseline (see above) — not factory defaults.

**Precedence rule:** `localStorage` (a designer's saved selection) → bundled
baseline (`src/data/bot-tuning.json`) → built-in `Default`. A user who saves a
configuration locally keeps it locally; every other context sees the shipped
baseline.

**Curated promo presets (AH-0MVSDM5T1007KBB8):** the bundled baseline also ships
a small catalogue of named presets that the dev-only promo scenarios
([gameplay capture](dev/gameplay-capture.md#promo-scenario-wave-definitions))
select **by name** at run start, so footage varies across scenarios without a
new ShipConfig row (producer answer Q1 = b on AH-0MVI5XI73000ZVYA). Each preset
is authored as a **sparse override map** — only the keys it changes are in the
file, and `coerceTuningValues` fills the rest from `Default` — and `Default`
stays the current selection, so the Watch Demo is unchanged.

| Preset | One-line intent | Distinctive tuning |
|---|---|---|
| `Default` | The shipped tuned bot; the current selection everywhere. | — |
| `aggressive-hunter` | Closes in and picks fights sooner across the whole screen. | higher `enemyBase`/`enemySeekRange`/`enemyWavePressurePort`, tighter `engagementRange`, lower `mineralBase` |
| `cautious-collector` | Collection-first: long mineral/life/power-up reach with a wide safety margin. | higher `mineralBase`/`powerUpBase`, longer `mineralSeekRange`/`powerUpSeekRange`/`lifeSeekRange`, wider `dangerMargin` |
| `evasive` | Survival above all: a wide threat bubble and room to retreat. | higher `survivalBase`/`survivalUrgencyPort`, wider `dangerMargin`/`threatRadius`, longer `reverseRetreatRange` |
| `glass-cannon` | All-out offence at point-blank range with thin defence. | higher `enemyBase`, much tighter `engagementRange`, lower `clearanceWeight`/`dangerMargin`/`survivalBase`, precise aim |
| `relentless-hunter` | The promo opener: hunts across the screen with a wide threat bubble and retreat room. | higher `enemyBase`/`enemySeekRange`, wider `dangerMargin`/`threatRadius`/`reverseRetreatRange`, longer reaction time |
| `barrage-dodger` | The promo crossfire: survival above all against an orbital threat bubble. | high `survivalUrgencyPort`, wide `dangerMargin`/`threatRadius`, long `hazardPredictionHorizon` |
| `cordon-breaker` | The promo cordon: kites the player-targeting duo at long standoff range. | high `survivalBase`, wide `reverseRetreatRange`/`dangerMargin`, patient engagement |
| `gauntlet-runner` | The promo finale: outlasts the every-showcase gauntlet between dense waves. | high `survivalBase`, wide `dangerMargin`, long `reverseRetreatRange` |

The four `promo-*`-facing presets (`relentless-hunter`, `barrage-dodger`,
`cordon-breaker`, `gauntlet-runner`) were calibrated with the authoritative
real-`PlayScene` check `src/scenes/PromoScenarioSurvival.integration.test.ts`
so every promo scenario sustains ≥45 s of bot-flown action before the run ends
(AH-0MVSDMDA1003ARV5, AH-0MW06XJKA009WX4B). The fast arena suite
`src/waves/promoScenario.survival.test.ts` is a bounded **smoke signal** only
(parity, measurement shape, determinism, tick budget) — it omits formation
descent, so it makes no ≥45 s claim.

The catalogue is pinned by `src/data/bot-tuning.test.ts` (preset lookup, sparse
authoring, deterministic coercion, slider bounds, distinctness from `Default`)
and `src/core/botTuningStore.test.ts` (every preset is served by
`getBotTuningConfig`); the same test cross-checks that every `preset` a
registered promo scenario names exists in the bundled state, so a typo in an
scenario entry fails the suite instead of producing a run with the wrong bot.

**Refresh workflow (dev server: Save to repo):** with `npm run dev` running,
tune in the gym and click **Save to repo**. The button PUTs the current store
state to the dev-only endpoint (`PUT /api/bot-tuning/src/data/bot-tuning.json`,
served by `vite/plugins/botTuningPlugin.ts`), which validates the blob against
the shared schema (`src/core/botTuningSchema.ts`) and atomically rewrites
`src/data/bot-tuning.json` in the committed format (pretty-printed JSON plus a
trailing newline). Review the diff and commit it with Git; the next build and
every fresh machine/browser fly the updated baseline. An invalid blob is
rejected with a `SaveResult` reason and the committed file stays byte-identical,
and the write path exists **only** on the dev server (a production/static build
has no endpoint and the button is disabled).

**Refresh workflow (no dev server: tune → Export → commit):** without a dev
server (e.g. a static preview), click **Export** (`bot-tuning.json`) and
overwrite `src/data/bot-tuning.json` with that exact file, then commit. Export
writes every configuration fully coerced, whereas the committed curated
presets are authored as sparse overrides (see above), so re-sparsify the
presets after an Export round-trip — the two files describe the same tuning
state either way. The GitHub
Pages alpha is cut from release tags, so a baseline committed to `dev` reaches
it at the next `dev` → `main` release.

Keep the file as the single source of the shipped
baseline — like the committed CSVs — so a stale committed baseline is the only
risk, mitigated by documenting this workflow here. Do **not** pin the file to
the built-in factory defaults in tests: the shipped baseline is expected to
carry the *tuned* values, and an equality assertion against
`defaultBotTuningValues()` would reject the very Export → commit refresh. The
end-to-end wiring is instead guarded by the discriminating tests named in
[docs/dev/gameplay-capture.md](dev/gameplay-capture.md#which-bot-values-ship-and-verifying-they-are-used).

The tuning surface is a curated subset of `COMPETENT_BOT_TUNABLES` /
`BOT_HUMAN_INPUT_TUNABLES`; `tuningFields.ts` reconstructs the nested
`commitment.*` and `world.*` overrides the brain expects. Tests live in
`src/ai/tuningFields.test.ts`, `src/core/botTuningStore.test.ts`,
`src/core/botTuningWriteBack.test.ts`, `vite/plugins/botTuningPlugin.test.ts`,
`src/utils/randomLevel.test.ts` and `src/scenes/gym/GymBotTuning.test.ts`
(the last covers the write-back affordance and the mineral/drop supply layer
end to end).

## References

- `src/ai/botSnapshot.ts` — the read-only snapshot contract.
- `src/ai/botDecision.ts` — the legacy pure decision (the adapter reference).
- `src/ai/botHumanLike.ts` — the human-cadence governor that consumes the
  steering intent.
- Epic: **Realistic demo/attract bot framework + playtester telemetry**
  (AH-0MUY089KR003F8S4).
