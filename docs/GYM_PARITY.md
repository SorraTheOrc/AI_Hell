# Gym ↔ game parity matrix

**`PlayScene` (`src/scenes/PlayScene.ts`) is the reference.** A gym is a
scenario harness, never a second source of truth: the same gameplay object must
run the same shipped code in a gym as it does in the game, and **the game must
never be changed to match a gym**. When a divergence is found the gym is fixed
by consuming shared code, or the divergence is recorded here with a reason.

Governing rule: [`AGENTS.md` § Game Architecture Conventions](../AGENTS.md#game-architecture-conventions)
(tracked by AH-0MUGZDTFX004RBD1); rationale in
[`docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §5.1](./ENEMY_DESIGN_AND_IMPLEMENTATION.md#51-gym-parity).

| | |
|---|---|
| Sweep item | AH-0MVRMHUOG005P38A (this matrix) |
| Fix item | AH-0MVRMHWNC002H4B5 (consumes the `divergence to fix` rows) |
| Audited at commit | `1e335eb0` (2026-10-29) |
| Fresh-war starter-weapon rule by | AH-0MXBCFE36007SV9C / AH-0MXBCFMZE008TDVZ (a fresh Hangar War is granted **no free slot weapon** — the only free weapon is the ship's always-mounted `cannon`, and `spread` is priced and fitted like its siblings; an existing save keeps the starter it already owns through the legacy `resolveStarterWeaponId`): the `GymHangar` and `GymHexWar` rows are unchanged because both consume the shipped `createDefaultPayload` / `resolveActiveLoadout` / `resolveStarterWeaponId` path — there is no gym-local starter rule. A fresh first deployment the harness builds is cannon-only (the shared `buildHangarDeployment`), and battle-end consumption protects only a legacy resolved starter (never a gym copy). |
| Divergences fixed by | AH-0MVRMHWNC002H4B5 (D1–D4, all rows now `parity`) |
| Hangar War skill surface added by | AH-0MVWZYJ740037EZ1 (defending-bot skills: `GymHexWar` leaves a bot *with* its skills and resolves/renders them through the shipped resolver, report and map model) |
| Hangar War rows refreshed by | AH-0MVUXCC5J0028OGQ (the Hangar War ring specification, GDD §8.2): the `GymHangar` and `GymHexWar` rows were re-checked against the shipped hangar screen, hex map and defence report, so the enabled-objects and reason cells name the same model/renderer pairs the game runs |
| Hangar War consumption/auto-enable refresh by | AH-0MWL5PAP2001XYYF (a completed hex battle spends the flown hull/weapons/modifiers and their permanent levels on win or loss; a hangar purchase auto-enables the bought part): the `GymHangar` and `GymHexWar` rows now record the consuming capture and the auto-arming purchase, both rendered/resolved through the game's own pure rules |
| Map UX refresh by | AH-0MWDBI33V003QQ3U (Hangar Map UX): the `GymHexWar` row was re-checked against the revealed map — adjacency-only reveal, `(q,r)` + `AGG n` + ownership-discriminator tile labels, CVD-safe blue/orange text, owned-hex selection and spatial grid arrows — so it records the same pure model (`src/core/hangarWar/hexIntel.ts`) and shared renderer (`src/scenes/hangarWar/hexMap.ts`) the game's `HexMapScene` runs |
| Fitted tile labels by | AH-0MY1JEXUE00392DT (the hex-map tile label is fitted inside its hexagon by the pure `fitHexTileLabel` helper in the shared renderer `src/scenes/hangarWar/hexMap.ts`: at most four rendered lines — head, coordinates and two tag lines with an ellipsis marker when tags are dropped — each shrunk toward an 8 px floor then ellipsized to the usable width from the shared monospace advance constant, and the whole block vertically centred on the tile centre with ≥ 1 px between line bands; the `GymHexWar` row is unchanged because the gym renders the same `renderHexMap`/`renderHexTile` path as the game's `HexMapScene`, and the full label stays on the row and the `HIGHLIGHT HEX` detail panel) |
| Sectioned map refresh by | AH-0MWL4QCVD007WOAM (Hex Map Information UX): the `GymHexWar` row was re-checked against the sectioned map — four content sections plus a controls footer (`WAR STATUS`, `LAST SORTIE`, the map, `HIGHLIGHT HEX`, `CONTROLS`), each a bordered headed panel, the focused hex's intel and attack row in one section, the transient sortie news (including `WIN BONUS BANKED: +N MINERALS`) gathered in `LAST SORTIE`, the hover preview of the `HIGHLIGHT HEX` section (hovered hex vs focused/default fallback, moving no focus — AH-0MXB2UT43003DP7D), and the `sections` registry (`{ key, heading, rect }`) published by the shared renderer — so it records the same model/renderer pair the game's `HexMapScene` runs |
| Config-step routing added by | AH-0MWMT4S5U001EGDF (a hex activation opens the ship-config/hangar screen pre-targeted at that hex instead of starting `PlayScene`): the `GymHangar` and `GymHexWar` rows were re-checked — both still render the same shared model/renderer the game's `HangarScene`/`HexMapScene` render, and the read-only gyms own no handler or routing, so the new hop lives only in the game's scenes and introduces no gym divergence |
| Target intel and matchup marks added by | AH-0MWMT4STK001PSK4 (the target-aware config screen publishes the target hex's generated boss intel and marks every weapon row `▲ EFFECTIVE` / `▼ RESISTED`): the `GymHangar` row now records the `TARGET INTEL` block and the per-row matchup marks, rendered read-only through the same `buildHangarScreenModel`/`renderHangarScreen` pair the game's `HangarScene` runs, and `GymHangar.test.ts` asserts the gym model equals the game's for a known generated hex (`▲`/`▼` present, no row actionable). **Highlight scoping (AH-0MWOQSV7P002IC5Y):** whether a weapon row's verdict is highlighted is published by the model (`matchupHighlighted`) rather than derived from the render-time `actionable` flag, so the read-only gym shows exactly the game's colour/tint on a `buyable`/`upgradable`/`LOADOUT` row while an `unaffordable`/`gated`/`MAX` row stays an ordinary row; `GymHangar.test.ts` boots both scenes against one payload and asserts the model, the game render and the gym render agree row by row |
| Weapon detail panel recorded by | AH-0MX4WT5LB0015OZG (a hangar weapon explains what it does and, on the purchase side, what the next upgrade changes): the `GymHangar` row now records the weapon detail the centre `OPTION DETAIL` panel shows — every weapon row (the `BUY`/`UPGRADE` rows and the `LOADOUT` option rows) publishes the shared model's derived lines (`buildHangarWeaponDetail`, `src/scenes/hangarWar/hangarScreen.ts`) through `buildHangarDetail`, and the gym reads the identical read-only panel content through the same `renderHangarScreen` the game's `HangarScene` runs (no row is actionable, so nothing can be bought). `GymHangar.test.ts` boots both scenes against one payload and asserts the gym's detail seam (`getDetailFor`) equals the game's model detail row by row, with the copy taken from the catalogue plus the resolved level maths — never a gym-local string. There is no tooltip overlay in either scene |
| Auto-fit loadout rule documented by | AH-0MWOWEYZQ006IR9T (the hangar auto-fits an empty loadout on open and offers the explicit `⚡ APPLY SUGGESTED BUILDOUT` row on demand — behaviour AH-0MWOWEPO2004B0MR): the `GymHangar` row now records the shared boss-aware selector (`selectAutoLoadout`, `src/core/hangarWar/hangarAutoLoadout.ts`) and its new row as the same pure model output the game's `HangarScene` consumes, rendered read-only by the gym |
| Death-blast radius clear recorded by | AH-0MYBO3S4K002Y7GG (the unabsorbed life-loss explosion clears the area around the ship: every ordinary enemy inside `PLAYER_DEATH_CLEAR_RADIUS` (`GAME_HEIGHT / 6`, 90 px at the 540 px design height) dies through the standard kill seam, every enemy bullet in the radius is cleared through the shared `_clearEnemyBulletsInRange` helper, and a boss takes the blast through `onAoeHitsBoss` — one implementation, `CombatScene._applyPlayerDeathBlast`, consumed by the game and every enemy-spawning gym): see [Shared death-blast radius clear](#shared-death-blast-radius-clear-ah-0mybo3s4k002y7gg); no matrix row changes |
| Near-miss surface added by | AH-0MWL7ORK8007LXJI, retained by AH-0MX5BJWVE008B7W1 (the near-miss band lives once in `src/core/graze.ts` and is fed by one pass, `_resolveGrazePass`, inside the shared `CombatScene._handleCollisions` pipeline every combat gym inherits; the player-facing multiplier/tacho/cues are removed, so a gym exercises the same detection purely as a recording signal — [Shared near-miss (graze) band](#shared-near-miss-graze-band-ah-0mx5bjwve008b7w1-retained-from-ah-0mwl7ork8007lxji)) |
| Leave-bot upgrade parity by | AH-0MWHF7488009RTBS (the gym's leave-bot control surface takes the same run permanent-upgrade snapshot the game's boss-victory path reads and threads it into the shipped `resolveHexCapture`, and the harness summary reads the same `defenderUpgradeBreakdown` reducer the shared map model publishes — the stored armour/firepower/systems, upgrade contribution and total rating are the game's numbers) |
| Saved ship configurations added by | AH-0MWL8C6FE008G1E7 (the hangar captures the equipped ship as a named build and re-applies it in one action): the `GymHangar` row now records the compact `SAVED BUILDS` surface (`＋ SAVE`, `◀ ▶` selector, `▶ FLY`, `✎ RENAME`, `✖ DELETE`) — built by the same `buildHangarSavedBuildRows`/`buildHangarScreenModel` model and rendered by the same `renderHangarScreen` the game's `HangarScene` runs, so the gym presents the identical rows read-only (no handler, no apply) and `GymHangar.test.ts` asserts the gym model equals the game's including `savedBuildRows` |
| Installable power-ups added by | AH-0MWOV8SMI006W52Z (owned level-bearing power-ups are selectable in the deployment loadout: the optional tri-state `activeLoadout.powerUps` field, the `POWER-UP` rows beside the weapons, the shared six-slot display-equals-grant predicate and the `toggleHangarPowerUp` handler): the `GymHangar` row now records the `POWER-UP` toggle rows — built by the same `buildHangarPowerUpOptions`/`buildHangarScreenModel` model and rendered by the same `renderHangarScreen` the game's `HangarScene` runs, so the gym presents the identical installed/off/blocked rows read-only (no `onTogglePowerUp` handler) and `GymHangar.test.ts` asserts the gym model equals the game's including `powerUpOptions` |
| Framed sections and centre detail panel added by | AH-0MWW5JJLV000SK95 (the hangar screen is regrouped into the hex map's framed design language, with a new centre detail panel): the `GymHangar` row now records the five bounded, headed panels — `TARGET INTEL` and the `UNLOCKS` tree (left), `OPTION DETAIL` (centre), `DEPLOYMENT SELECTOR` (right) and the framed `ACTIONS` block — from the single rect table (`HANGAR_SECTION_RECTS`) and `buildHangarSections`, plus the model's `detailByKey`/`defaultDetail` (the focused row's description/stats/verdict, or the deployment summary). The gym publishes the identical registry and detail (`getSections()` / `getDetail()`) because both come from the one shared model/renderer; the read-only render focuses nothing, so it shows the no-focus deployment summary, and `GymHangar.test.ts` asserts the gym's sections and detail equal the game's (`docs/GYM_PARITY.md`, GDD §8.2) |
| Plans and per-sortie equip added by | AH-0MX6S3ZQ1009CRMS (a weapon/power-up **plan** is bought once and kept; a plan-owned weapon is **built and fitted** for each sortie at 50 % of the plan's mineral price): the `GymHangar` row now records the two-panel model — the left `UNLOCKS` shop sells the permanent plan and its upgrade, and the right `DEPLOYMENT SELECTOR` grew a build block of plan-owned weapons awaiting a build, each row showing its 50 % price and exact shortfall (the block was plain-heading `EQUIP` with a `Nothing to equip — purchase plans on the left` hint; parent AH-0MXB0G6V4002V0Z4 renamed it to the two-list `LOADOUT`/`BUILD` model — `BUILD` and its `Nothing to build — purchase plans on the left` hint — in AH-0MXB2CCUT0072B0L). Both come from the same `buildHangarScreenModel`/`renderHangarScreen` pair the game's `HangarScene` runs, so the gym presents identical rows read-only (no `onEquipWeapon`/`onBuy` handler) and owns no plan/equip pricing rule; `GymHangar.test.ts` asserts the gym model equals the game's including `equipOptions`, the 45-minute `ricochet` re-fit and the left `UPGRADE` row. |
| Two complementary LOADOUT/BUILD lists added by | AH-0MXB2CCUT0072B0L (parent AH-0MXB0G6V4002V0Z4: every owned item appears in exactly one list — the `LOADOUT` list of equipped hulls/weapons/power-ups/modifiers and the `BUILD` list of owned-but-unequipped ones, with the renamed `BUILD` heading and `Nothing to build — purchase plans on the left` hint): the `GymHangar` row now records the two complementary lists with the membership/labels/prices/actionability/heading/hint produced by the one shared `buildHangarScreenModel`/`buildHangarRightColumnEntries` path the game's `HangarScene` consumes; the gym renders them read-only (no equip/unequip handler, so the game-only weapon scrap-and-refund rule never runs here) and `GymHangar.test.ts` boots both scenes against one payload and asserts the right-column rows agree row by row. Unequipping a fitted weapon in the game **scraps its build and returns the price actually paid for it** — the 50 % `equipPrice` for an explicitly built weapon and `0` for a starter, plan-included or hex-granted build — while the permanent plan and its bought level survive and the weapon reappears in `BUILD` at its rebuild price; the gym presents that resulting state read-only and owns no second scrap/refund rule (parent AH-0MXB0G6V4002V0Z4 AC4). |
| Attacked-hex rule added by | AH-0MWH3A87Z005LLOX (an attacked hex defends, it does not attack: the game passes the deployment's target as `playerAttackingHexId` to `runFrontierTick`, barring it as an attack origin on both the winning and losing tick): the `GymHexWar` row now records the `setPlayerAttackingHex(hexId)` control surface and launch-data `playerAttackingHexId`, threaded into the **shipped** `runFrontierTick` (rendered record + arrows) and mirrored by the harness tick double through the shipped `attackingNeighbour` exclusion — no gym-local copy of the rule, and `null` reproduces the previous behaviour |
| Failed-attack rule added by | AH-0MX2J41Z6007R2HR (a lost sortie weakens the hex it attacked: the game passes the loss target as `failedAttackHexId` to `runFrontierTick`, which caps it at `max(0, attackTimeAggression − 1)` of its attack-time aggression — never above that cap, never below the campaign-level floor `0`, and never raising a hex the redistribution already took lower — for the following tick, and publishes the `HEX WEAKENED: <hex> AGG <from> → <to>` news line from the tick's own figures): the `GymHexWar` row now records the `setFailedAttackHex(hexId)` control surface and launch-data `failedAttackHexId`, threaded into the **shipped** `runFrontierTick` (rendered record + `HEX WEAKENED` line) and mirrored by the harness tick double through the shipped `weakenedAggression` helper — no gym-local copy of the rule, and `null` reproduces the previous behaviour. **Strategic reinforcement (AH-0MXCHFD8W008IS7A):** the same `failedAttackHexId` also moves the lost point onto the unheld enemy hex with the most edges bordering player-held hexes (ties by highest aggression, then ascending hex id; exactly one point, transferred only when the cap actually removed a point or the attacked hex sits at the floor `0` (which still reinforces)), selected by the shipped `selectReinforcedHex` helper and published as `HEX REINFORCED: <hex> AGG <from> → <to>` — the game, the report and the harness double call the one helper, so the game and the gym cannot drift and the line is `null` when no transfer fired |
| Strategic AI target selection added by | AH-0MXCHFD8W008IS7A (producer clarification 2026-12-14: the AI's telegraphed frontier wave attacks the most strategic held hex rather than a uniform random draw — fewest edges bordering other player-held hexes first, then the weakest defending bot (lowest stored `defenceRating`), then ascending hex id): the `GymHexWar` row now records the `rankAttackTargets` helper — the shared pure rule the shipped `runFrontierTick` and the harness tick double (`frontierTickEvent`) both call (no gym-local ranking copy), deterministic with no RNG draw, so the game and the gym pick the same target |
| Pre-emptive counter-push added by | AH-0MWL7P5T50030229 (a queued attack publishes the origin it would launch from and the strike-or-hold trade on the ring's **green incoming arrow** and its hover tooltip (the `PENDING ATTACK` text block is gone), and a **winning** deployment at that origin defuses it: `HexPendingAttackIntel.originId`/`originAggression`, the transparency of the pre-redistribution `attackingNeighbour` derivation, the pure tick's defusal rule behind `FrontierTickOptions.deploymentWon`, `FrontierTickRecord.defusals` and the report's `defusalLine`): the `GymHexWar` row now records the incoming-arrow origin and the defusal rule through the **shipped** `runFrontierTick` → `buildHexMapModel` → `renderHexMap` pair, driven by the `setDeploymentWon(won)` control surface and launch-data `deploymentWon` (gym parity slice AH-0MWR34UFM00518F9) — the gym owns no origin derivation, defusal decision or report wording, and `false`/omitted reproduces the previous behaviour |
| Bot-upgrade control surface added by | AH-0MWH48IEG00929GQ (a held hex's defender can be strengthened from the hangar catalogue: the map's `UPGRADE DEFENCES` action opens `BotUpgradeScene`, whose rows/fit/prices/purchase all come from the pure `src/core/hangarWar/botUpgrade` module and whose pure model/renderer pair is `src/scenes/hangarWar/botUpgradeScreen.ts`): the `GymHexWar` row was re-checked — it still renders the same `buildHexMapModel` + `renderHexMap` pair with **no handlers**, so the read-only gym shows the same held-hex intel but offers no `UPGRADE DEFENCES` action (`isUpgradeVisible()` is always `false`), parity by construction; the bot-upgrade screen is a game-only surface and introduces no gym divergence |
| Bot-upgrade screen laid out by | AH-0MXGI0S79008N6ZO (the held-hex `UPGRADE DEFENCES` screen is rebuilt in the hangar's framed design language; the three-column parity completed by AH-0MXNPC4MD004OS5S): the screen draws five bounded, headed panels in the hangar screen's own three-column layout — `HEX INTEL` (bot hull/slot line and defence rating) above the scrollable `SEND AN UPGRADE` catalogue on the left, the `OPTION DETAIL` panel for the focused row in the centre, the read-only `SHIP LOADOUT` panel on the right (the equipped bot's hull, carried weapons and power-ups with levels, skills and slot usage; never focusable or purchasable) and the fixed `ACTIONS` block (the `◀ HEX MAP` row, the footer hint and the reserved purchase-message line) — from the single `BOT_UPGRADE_SECTION_RECTS` table (mirroring `HANGAR_SECTION_RECTS`) and `buildBotUpgradeSections`, with the shared `sectionPanel` helpers and the reused `hangarWindowMax` scroll rule; every panel's geometry comes from that one table, so there is no screen-local layout and no second renderer. Every verdict, price and level still comes from the pure `src/core/hangarWar/botUpgrade` module, and a purchase still goes through `buyBotUpgrade` and the versioned `ai_hell_hangar_war` payload; the screen stays a game-only surface — `GymHexWar` still offers no `UPGRADE DEFENCES` action (`isUpgradeVisible()` is always `false`) — and if a gym ever renders it, it renders the same `buildBotUpgradeScreenModel` / `renderBotUpgradeScreen` pair read-only: parity by construction, no divergence |
| Resolved-attack LAST SORTIE lines added by | AH-0MXNVH216005CG5W (each resolved attack in the tick record is listed in the map's `LAST SORTIE` section as `<hex> HELD or FELL ← <origin> force N margin ±M` from the report row's own `resultLine`, beside the red `PAST` / green `INCOMING` arrows): the `GymHexWar` row now records the shared `HexMapModel.attackResultLines` and its bounded `LAST SORTIE` rendering — the gym renders the identical `buildHexMapModel` + `renderHexMap` pair, so the lines and their numbers can never drift from the game's map (no gym-local copy) |
| Post-battle results dialog added by | AH-0MWMFGXD6005WTMN (a finished hex deployment lands on `HexMapScene` with a **post-battle results dialog** over the paused map, fed by the pure builder `buildSortieResultView` in `src/core/hangarWar/sortieResult.ts` and drawn by the game-only overlay `src/scenes/HexCombatResultScene.ts`): `GymHexWar` stays an **unchanged read-only ring harness** that runs no deployment and no combat, so it has no sortie result to present — the dialog is a landing-surface presentation of the game's finished deployment rather than a gameplay object, and introducing a gym copy would duplicate a presentation rule with nothing to present. No divergent gym copy; `GymHexWar.ts` and its suite are untouched by that item, and the shared map model/renderer pair is unaffected (the fold of the thin run line and win-bonus line happens in `HexMapScene`, not in the shared renderer) |
| Hazard motion model added by | AH-0MWLUIOH9001XBJ3 (the demo bot's class-shaped hazard prediction is shared `src/ai/` code): the bot-tuning gym only edits its `hazardMotionModelEnabled` toggle and per-class `hazardClassHorizonScale.*` sliders, and the evaluation arena advances live bodies through the same `advanceHazardMotion` stepper — see [Shared hazard motion model](#shared-hazard-motion-model-ah-0mwluioh9001xbj3) |
| Activity model and activity-invariant guard recorded by | AH-0MX8U1V56001IOD6 (the never-idle sweep AH-0MX8U1T4T006UYOG, the standing engagement posture AH-0MX8U1TT60084LW7 and the lifecycle patrol AH-0MX8U1UHA008Y0OQ live once in the shared competent core — `src/ai/framework/competent/goals.ts`, `behaviours.ts`, `worldModel.ts` — and the bot-tuning gym only edits their tunables; `PlayScene`, the promo capture and every gym fly the same brain, so the activity model is inherited with no divergence, recorded in §9.19 of `docs/BOT_FRAMEWORK.md`) |
| Elite (anomaly) behaviours added by | AH-0MWU6673N008FO1D (the formation gym elevates exactly one ordinary spawn to each of the three bounded elite behaviours through the shared `eliteMechanics` seam, and the spawn keeps the inherited `resolveSpawnTransitTarget` transit): see [Elite (anomaly) parity](#elite-anomaly-parity-ah-0mwu6673n008fo1d) |
| Gym weapon-mix selector added by | AH-0MXCCKLDJ005BXJE (the fodder gym's in-panel `weapon` selector lists every registered enemy weapon from the shared `ENEMY_WEAPON_REGISTRY` and passes the choice as the optional weapon-override argument of the shared `fireForEnemy`/`collectEnemyFire` dispatcher, so a designer can mix any weapon with any archetype at runtime through the identical registry definition the game's CSV `weaponId` resolves; the choice is a session-only harness override, never persisted to the CSV): the `GymFodderEnemies` row records the selector and its non-persisted nature, and `src/scenes/gym/GymFodderEnemies.weaponMix.test.ts` pins the selector options, override lifecycle and gym↔game definition parity |
| Derived hangar catalogue recorded by | AH-0MWWI3KIO001DY5C (hangar weapon entries are derived from the runtime `WEAPON_CATALOGUE` and `WEAPON_UNLOCK_ECONOMY` promotes a row to purchasable): this is a **data/economy-only** change — `HANGAR_CATALOGUE` gains derived entries through the same pure module the settled gym↔game seam already renders and scores, no gameplay object or code path changes, and `GymHangar`/`GymHexWar` keep rendering their shipped model/renderer pairs — so the matrix needs **no new divergence row** (parent AC10) |
| Hangar price ladder checked by | AH-0MWWMIN6L009TKDX (the producer's eleven-row `WEAPON_UNLOCK_ECONOMY` price ladder makes every non-excluded weapon sellable and the ring-2 `arc`/`mortar`/`options` halves reachable, activating the three owned-tier fusions): this is a **data-only** change to the unlock economy, so `GymHangar` keeps rendering the same derived `BUY` rows through the shipped `buildHangarScreenModel`/`renderHangarScreen` pair (no gym-local price or gate) and `GymWeapons` already demonstrates all three pairings through the shared `Player.tryFire` path — **no new parity row and no gameplay-code change is required**, so this is a recorded no-op |
| Evolution purchase gate recorded by | AH-0MX4WTJVP009TPT5 (a weapon evolution is a **purchasable** hangar unlock: a fifth `'evolution'` row kind generated from `WEAPON_PAIRINGS`, gated on both halves at `EVOLUTION_MIN_HALF_LEVEL`, recorded in `hangar.unlockedEvolutions` and carried to the run by `HangarWarDeployment.evolutions`): `GymHangar` renders the evolution rows and their `prerequisite`/`gated`/`buyable`/`owned` states read-only through the **unchanged** `buildHangarScreenModel`/`renderHangarScreen` pair (no gym-local gate), `GymWeapons` buys each demonstrated pairing through the shared `Player.grantPurchasedEvolutions` seam so the fusion still runs the shipped resolver, and `GymHangar.test.ts` asserts the gym model equals the game's including the evolution rows — no divergence |
| Mini-boss minion vulnerability fixed by | AH-0MXB3UT9W008012P (the game's mini-boss escorts are damageable, matching the gym): `PlayScene.getEnemyEntities()` returned only `spawned`, so `MiniBoss.activeMinions` were absent from the shared bullet/AOE/hitscan passes and permanently invulnerable — `GymMiniBoss.getEnemyEntities()` was the correct reference. The game now appends them through the allocation-free `MiniBoss.appendMinions()` (keeping the hot loop garbage-free, AH-0MVXV0F0Y004NENT) while ownership/teardown stays with the entity; the `GymMiniBoss` row now records the parity and `PlayScene.test.ts` pins minion destruction, the unchanged body/phase and the untouched final-boss minions |
| Generated-ring parity recorded by | AH-0MWLE79AF0014AHJ (every hex ring is generated from the war's seed by the one seed-aware source, `ringDefinitionsFor(seed, ringIndex)`): the `GymHexWar` row now records that the gym's ring definitions come from the same seeded generator the game reads (no gym-only authored fixture) and that a parity test boots the gym and the game's `HexMapScene` over one generated payload and asserts their read models are deep-equal — including the intel (boss, strengths/weaknesses, aggression, grant) and the `weaponHex`/`isSpecialMission` flags — for three seeds × rings 1–3 (`src/scenes/gym/GymHexWar.test.ts`). The `GymMiniBoss` row now records that its HEX control resolves the ring's generated weapon hex from the generator for the payload's seed and ring index (`ringWeaponHex` → `buildHexBossProfile`), never a hard-coded `hex-r1-6` fixture id |
| Formation movement components surveyed by | AH-0MXCF2UUN005QUAQ (every formation archetype's motion is a swappable `MovementComponent` registered in the one `ENEMY_MOVEMENT_REGISTRY`, and every scene spawns through the shared factory): this matrix now records the registry seam for every affected gym — [Formation movement components](#formation-movement-components-ah-0mxcf2uun005quaq) — and the class survey plus the factory-only spawn path are guarded by `src/entities/movementComponentSurvey.test.ts`, so a gym cannot acquire a divergent movement registry |
| Ring-gated Hex War drop and reward surfaces recorded by | AH-0MXCJOBDU002NG0I and AH-0MXCJOE78002JG9F (parent AH-0MXCGXMUC009G97Q: the ring-eligible set is a **Hex-War-only input** to the shared drop and reward seams — the field drop draw (`drawNextDrop`'s optional `ringEligibleIds`, `src/scenes/core/dropLayer.ts`), the hold-full choice, the mini-boss wheel/empty-owned fallback and the forced capture reward (`ChoiceContext.ringEligibleIds`, `src/powerups/choice.ts`) all read the set resolved once by `availableDropIdsAtRing` (`src/core/hangarWar/availability.ts`), which derives it from the catalogue's `minRing`/`isPurchasableEntry` rather than a second ring list). **Every drop-bearing gym passes no input** (`GymFormationScene` and its subclasses, `GymLevel`, `GymWeaponLeveling`, `GymPowerUpLeveling`, `GymMinerals`, `GymPowerUpsUtility`, `GymWeapons`, `GymPowerUpsCombat`, `GymBoss`), so its draw and reward candidate list, weights and draw sequence are unchanged — the same shared code with the Skirmish no-ring path (gym↔game parity). A Skirmish (no deployment) passes no set and is byte-identical to today; `PlayScene` supplies the set only for a Hangar War deployment. Pinned by `src/scenes/core/dropLayer.ringGate.test.ts`, `src/powerups/slots.parity.test.ts` (no-ring Skirmish↔gym draw path), `src/scenes/core/choicePool.parity.test.ts` (no-ring Skirmish↔gym reward path; `PlayScene` supplies the set, no gym does), so no new divergence row is needed |
| Hull equipment cap displayed by | AH-0MY7ZD3S5007H4HE (parent AH-0MWEUSVJ1007EXJY, dependency AH-0MY7ZCJ2Z003F8WT: a hull may author upgrade bays and the resolved cap travels with the deployment as `equipmentCap`): the `GymHangar` row now records the hull's resolved equipment cap — `getEquipmentCap()` and the summary hull line derive it through the **same** pure chain the deployment builder runs (`resolveActiveHull` → `resolveHullDefinition` → `hangarEquipmentCap`, `src/core/hangarWar/hangarEconomy.ts`), so the gym can never show a capacity the game would not fly. `GymHangar.test.ts` asserts the gym's cap equals `buildHangarDeployment`'s for both a bay hull and a base hull |
| Hull upgrade-bay axis documented by | AH-0MY7ZDITB000YYH7 (parent AH-0MWEUSVJ1007EXJY): the `GymHangar` row records the shipped bay behaviour it now runs — the authored `HullRunStats.upgradeBays` count, the pure `hangarEquipmentCap` resolver with the quoted base 6 (`POWER_UP_SLOT_CAP`) and `MAX_EQUIPMENT_SLOTS` 8 ceiling, and the `GymHangar.test.ts` gym↔deployment equality assertion — alongside the shipped grant-only `hull-5` **Fitters Hull**, so the matrix names the shipped semantics rather than a post-MVP aspiration |
| Scope | every production scene under `src/scenes/gym/` (24) plus the generic base `src/scenes/gym/core/GymFormationScene.ts` |
| Automated guard | [`src/scenes/core/gymParityDocs.test.ts`](../src/scenes/core/gymParityDocs.test.ts) fails if a gym scene has no row here, if a row loses its verdict or evidence, or if this file contains a Git merge-conflict marker (`<<<<<<<`, `=======`, `>>>>>>>`) |

## How to re-audit

The next sweep is cheap because most of the matrix is guarded mechanically.

**Guarded automatically (run `npm test`):**

- **Shared-helper / shared-method uniqueness** —
  [`src/scenes/core/CombatScene.equivalence.test.ts`](../src/scenes/core/CombatScene.equivalence.test.ts)
  (`EPIC_SHARED_HELPERS` at `:2561`, `EPIC_SHARED_METHODS` at `:2624`) fails if a
  production scene re-introduces a copy of a shared helper or template method.
  The wormhole-transit destination rule is registered at `:2615`
  (`resolveSpawnTransitTarget` → `src/scenes/core/spawnTransit.ts`).
  The asteroid silhouette/atlas render path (AH-0MW508UAQ002IC5N) is registered
  the same way — `asteroidPaletteShapes` / `asteroidVariantFromDraws` /
  `drawAsteroidSilhouette` / `asteroidAtlasLayout` / `acquireAsteroidPalette` →
  `src/utils/asteroidTextures.ts` — and the dedicated guard allows
  `bakedBodyFrame` to be defined only by `BaseEnemy` (the `null` default) and
  `Asteroid` (the shared atlas frame), so no game or gym scene can re-introduce
  a divergent asteroid render path.
- **Matrix coverage and classification** —
  [`src/scenes/core/gymParityDocs.test.ts`](../src/scenes/core/gymParityDocs.test.ts)
  scans `src/scenes/gym/Gym*.ts`, requires one row here per scene, requires the
  generic `GymFormationScene` row, rejects an unknown verdict, requires every
  row's reason cell to carry a file/section reference, and fails if this file
  contains a Git merge-conflict marker (`<<<<<<<`, `=======`, `>>>>>>>`),
  reporting the offending line numbers.
- **Cross-scene parity suites** —
  [`src/scenes/gym/spawnParity.test.ts`](../src/scenes/gym/spawnParity.test.ts)
  (level-launch orbital transit `:354`, fire cadence `:496`, march block `:557`,
  and `GymBotTuning` inheritance `:690`),
  [`src/scenes/gym/levelParity.test.ts`](../src/scenes/gym/levelParity.test.ts)
  (level-scaled counts `:215`, level-resolved supply cadence `:319`, level-gym
  inheritance `:403`, documented flat formation cadence `:475`) — each cadence
  probe pins the interval the scene **resolved**
  (`GymLevel.getDropSpawnInterval()`) as well as its timed effect, and the
  `GymBotTuning` probe suppresses that scene's completion-driven random-level
  restart (which legitimately re-resolves the cadence for the fresh level) so
  the timed window measures the level-10 cadence only (AH-0MVWOERDM000YZN0).
  The timed effect is measured in **world** time: the supply timer runs on the
  scene's world delta, so a teleport grow beat (¼ speed for 1.8 s,
  AH-0MWWDJCPS0005UQB) stretches raw tick time by ~1.5 s without changing the
  cadence; a dedicated regression case pins both halves (AH-0MXKRKIOW001WXM0),
  [`src/scenes/gym/backgroundParity.test.ts`](../src/scenes/gym/backgroundParity.test.ts)
  (shared layer adoption + identical depth/dim/non-interactive invariants, the
  fixed level-1 backdrop and the absent level-change warp — divergence 11),
  [`src/scenes/core/consumableChargeParity.test.ts`](../src/scenes/core/consumableChargeParity.test.ts)
  (permanent consumables spend → empty → regenerate → re-use identically in
  `PlayScene` and `GymPowerUpsCombat`, driven through the shared
  `_handleCollisions` pass and the shared charge pool — F6 of the
  consumable-upgrades parent, see the consumable charge section below), and the
  `*.equivalence.test.ts` / `*.parity.test.ts` suites under `src/scenes/core/`
  (combat, drops, minerals, AOE, power-up and weapon leveling).
- **Capture registry** — `src/core/captureDirector.test.ts` pins
  `WATCHABLE_GYM_SCENE_KEYS`, so a gym cannot silently leave the watchable set.

**Human-reviewed on each sweep:**

1. the **enabled shipped objects** roster per row (a newly enabled object must
   be added to the row);
2. the **spawn seam** (shared core template / `spawnTransit` / in place) and
   whether the scene still consumes it;
3. every **intentional divergence** re-justification and every **divergence to
   fix** entry (observed vs expected, `file:line`, reproduction);
4. when a **new gym scene** is added: add its row here (the guard fails until
   you do) and state whether it inherits the shipped start-of-wave/combat code.

## Matrix

Verdict vocabulary: `parity`, `intentional divergence` (reason + evidence in the
last column), `divergence to fix` (detail section referenced in the last
column). No other verdict is accepted by the guard.

| Scene | Derives from | Enabled shipped objects | Spawn seam | Combat loop inherited | Verdict | Reason / evidence |
|---|---|---|---|---|---|---|
| `GymFormationScene` (generic base) | `CombatScene` (`src/scenes/gym/core/GymFormationScene.ts:502`) | every config-driven formation entity (`createEnemyFromConfig`), shared mineral layer + kill drops, opt-in power-up/weapon drop layer, shared wave timeout, shared background layer (`_createSceneBackground` → `createBackgroundLayer`), and the **shared near-miss (graze) band** inherited from `CombatScene._handleCollisions` → `_resolveGrazePass` ([Shared near-miss (graze) band](#shared-near-miss-graze-band-ah-0mx5bjwve008b7w1-retained-from-ah-0mwl7ork8007lxji)) | `_spawnFormation` → `placeWavePortal` + `resolveSpawnTransitTarget` + `startSpawnAnimation` + single-live `WormholeController` (`:1790`, `:1848`, `:1861`) | yes — `_tickPlayer` `:1692`, `_updateAutoDefence` `:1698`, `_handleCollisions` `:1701`, `_advanceWaveTimeout` `:1726`, `applyPostMotionWrapAll` `:1671` | `parity` | Diver re-anchor + glide are applied (`:1644`, `:1662`, `:1898`). Intentional: flat `rules.powerUpSpawnInterval` cadence (`:982`, §5.1 of `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md`), gym HUD/controls and demonstration mineral seeding (`:1371`), no run telemetry (game only, `src/scenes/core/runTelemetry.ts`), fixed level-1 backdrop and no level-change warp (`src/scenes/gym/core/gymBackground.ts`, divergence 11 below) |
| `GymAsteroidStress` | `GymFormationScene` (`src/scenes/gym/GymAsteroidStress.ts:310`) | 200 shared `Asteroid` entities (body rendered from the shared asteroid atlas, [Shared asteroid silhouette atlas](#shared-asteroid-silhouette-atlas-ah-0mw5088la007xyqm), `src/utils/asteroidTextures.ts`) materialised through the shared `createAsteroidFromEvent` seam (`src/scenes/core/asteroidHazard.ts`) and splitting through the shared `splitAsteroid` (`src/scenes/core/asteroidSplit.ts`); a representative late-game wave (`tank`, `swarm`, `phaser`, `diver`, `raider`, `march`) built through the shared `createEnemyFromConfig` and firing through the shared `fireForEnemy` dispatcher; the shared player ship and collision loop | the wave uses the inherited `_spawnFormation` portal/wormhole seam (`GymFormationScene.ts:1879`); the rock field is planned by the pure `buildAsteroidStressSpawnEvents` (`GymAsteroidStress.ts:197`) and spawned in `create()` through `createAsteroidFromEvent`, then registered with `registerDynamicEntity` — the same materialiser `PlayScene` uses for its scheduled asteroid hazard | yes — inherited `CombatScene` loop plus the scene's simulation step, which only refreshes the stress overlay after `super.tick` (`GymAsteroidStress.ts:365`) | `intentional divergence` | Scenario configuration only, no divergent code (see [`docs/PERFORMANCE.md`](./PERFORMANCE.md#the-asteroid-stress-gym-gymasteroidstress)): 200 mixed-tier rocks plus a 12-enemy late-game wave, field seed fixed (`GYM_ASTEROID_STRESS_FIELD_SEED`) so positions, tiers and rotations reproduce, formation drift 0, no wave timeout, no power-up layer and `minerals: false`. **Documented divergence**: the rock field is stationary (zero velocity, a player-safe pocket keeps every rock out of ramming range) so no ram-split can change the composition mid-window, and player auto-fire is disabled (`GymAsteroidStress.ts:382`) so the measured load cannot decay — a disabled feature, never a copied rule; the wave's fire is the shared `fireForEnemy` dispatch and the rocks' motion/wrap/split are the shared `Asteroid` path. **No rendering divergence**: every rock body renders through the shared silhouette/atlas seam ([Shared asteroid silhouette atlas](#shared-asteroid-silhouette-atlas-ah-0mw5088la007xyqm), `src/utils/asteroidTextures.ts`), verified against this row by `src/scenes/core/gymParityDocs.test.ts` |
| `GymBoss` | `GymFormationScene` (`src/scenes/gym/GymBoss.ts:149`) | `Boss` (all four phases), phase minions via shared `planMinionSpawns`, shared `fireForEnemy` dispatcher | Boss in place (matches `PlayScene.spawnBoss`); minions in place through the shared transit exemption (`transit:false` `:287`) + `startSpawnAnimation` (`:295`) | yes — inherits `CombatScene`/`CombatCoreScene`; Boss advances through the shared `_advanceBoss` hook | `parity` | **D1 closed by AH-0MVRMHWNC002H4B5** — the per-phase hit pool is `scaledEncounterHp(BOSS_HIT_POINTS_PER_PHASE, playerPowerScore(...))` from the shared `src/core/difficultyScaling.ts`, resolved from the live setup-upgraded player (`src/scenes/gym/GymBoss.ts:115`); pinned by `src/scenes/gym/GymBoss.test.ts` (D1 parity). Intentional: gym-only health bar, DAMAGE and SHOOT controls (`GymBoss.ts:186`), no wave timer (same as the game's boss) |
| `GymBotTuning` | `GymLevel` (`src/scenes/gym/GymBotTuning.ts:173`) | shared bot brain/governor (`createCompetentBotBrain` `:179`, `getBotInput` `:231`), random generated levels (`generateRandomLevel` `:212`), inherited supply layer, asteroid hazard, wave clock and spawner-delivered content | inherited from `GymLevel` (`src/scenes/gym/GymLevel.ts:359`) | yes — inherited `CombatScene` loop plus the shared bot input seam | `parity` | **D2/D3 closed by AH-0MVRMHWNC002H4B5** (fixed in the inherited `GymLevel`: shared `formationReanchor` controller and shared `dynamicSpawnPlan`); pinned by `src/scenes/gym/spawnParity.test.ts` (D2, D3). Intentional: gym-only tuning panel/export and the random-level scenario, no run telemetry. The **two-layer primary/secondary objective model** (AH-0MWJ1680Z001QYV2) is the shared brain's own behaviour — the gym exposes its tunables (`layeringEnabled`, `diversionThreshold`, `primaryMinHoldSeconds`, `secondaryMinHoldSeconds`, `secondaryUrgencyCap`, `mineralDepositValue`, `mineralClusterRadius`) and runs no second copy of the rule. The same holds for the audit follow-up's **smooth turning / overshoot tolerance** controls (`alignmentToleranceRad`, `turnHysteresisRad`, `turnPressMinMs`, `turnPressMaxMs`, `turnCooldownMs`, `collectReverseBrake`, `collectOvershootMargin`): they are governor/behaviour tunables the gym edits live, not a gym-specific flight model. The turn-press band and re-press cooldown (AH-0MXLSTZFM0086W20) surface through the same tuning-field registry, so the panel gains `turnPressMaxMs` / `turnCooldownMs` with no gym-only copy of the cadence rule. **Fire discipline (AH-0MX5DHSYB004ZYXR):** the `fireDisciplineEnabled` toggle is the field `PlayScene` (demo/promo) also resolves, and both scenes call the one shared `CombatCoreScene.botFireAllowedByTuning` seam — off (the shipped default) fires like a player, on runs the shared `hasFireLine` gate — so the gym shows the game's own firing posture and owns no copy of the rule. **Standing engagement posture (AH-0MX8U1TT60084LW7):** the `engagementPostureEnabled` toggle is the shared `engage` behaviour's own target choice — the same rule `PlayScene` flies — and the gym exposes it live rather than owning a copy; **Never-idle sweep + lifecycle patrol (AH-0MX8U1T4T006UYOG, AH-0MX8U1UHA008Y0OQ):** the `patrolRadius`/`patrolAngularSpeed` sweep and the `lifecyclePatrolEnabled` toggle are the shared competent core's own fallback/posture (`src/ai/framework/competent/goals.ts`, `behaviours.ts`, `worldModel.ts`) — the same code `PlayScene` flies — and the gym exposes them live rather than owning a copy; **Weapon-aware engagement standoff (AH-0MXLUFS5T001G8DJ):** the `weaponAwareEngagementEnabled` toggle is the shared `engage` behaviour's own standoff rule (`weaponAwareStandoff` in `src/ai/framework/competent/behaviours.ts`, fed by the shared `weaponReaches` snapshot seam) — the same rule `PlayScene` flies — and the gym exposes it live rather than owning a copy; inherited, no divergence, see [Shared weapon-aware engagement standoff](#shared-weapon-aware-engagement-standoff-ah-0mxlufs5t001g8dj). **On-route mineral diversion (AH-0MXLSW8A6009B3KE):** the on-route diversion payoff terms (`onRouteDiversionWeight`, `onRouteCorridorWidth`, `onRouteBeyondEnemyWindow`) and the reverse-into-minerals retreat knobs (`reverseIntoMineralsRange`, `reverseIntoMineralsCorridorWidth`, `reverseIntoMineralsRangeMargin`, `reverseIntoMineralsSpeed`) are shared competent-core tunables (`COMPETENT_BOT_TUNABLES`, `src/ai/tuningFields.ts`) applied live by the gym's tuning panel and flown by the same `mineralDiversionPayoff` rule `PlayScene` uses (`src/ai/framework/competent/goals.ts`) — the gym owns no copy of the payoff; `onRouteDiversionWeight = 0` is the kill switch that reproduces the pre-change payoff. |
| `GymCentipede` | `GymFormationScene` (`src/scenes/gym/GymCentipede.ts:41`) | `Centipede` + shared `CentipedeChain` (`src/scenes/gym/core/centipedeFormation.ts:87`); segments never fire by entity override | inherited `_spawnFormation` (`GymFormationScene.ts:1790`) | yes — inherited `CombatScene` loop | `parity` | Chain construction matches the game's direct `new Centipede` spawn (`PlayScene.ts:2196`); classic `wrapAware:false` exclusion applied (`centipedeFormation.ts:87`). Segments never fire in the game either (`src/entities/Centipede.ts:170`) |
| `GymCurveSequencer` | `Phaser.Scene` (`src/scenes/gym/GymCurveSequencer.ts:443`) | none (curve editor UI); launches `GymLevel` with the edited curve/level (`:638`, `:646`) | n/a — no gameplay objects | n/a — not a combat scene | `intentional divergence` | Editor/sequencer UI only; consumes the shared setup seam as a documented no-op and forwards the loadout/seed to the launched `GymLevel` (setup-capable in the capture registry since AH-0MVRMI0Q7001KG4Y), and recorded as the parameterised-launch path for `GymLevel` (`docs/dev/gameplay-capture.md`) |
| `GymHangar` | `Phaser.Scene` (`src/scenes/gym/GymHangar.ts:139`) | none — renders the **shipped** hangar screen (`buildHangarScreenModel` + `renderHangarScreen`, `src/scenes/hangarWar/hangarScreen.ts`) against an injected hangar-war payload: banked salvage, ring progress, the unlock tree (cost/owned/gated), the hull/starting-weapon/modifier deployments: the two complementary lists — `LOADOUT` (the equipped hull, starting weapons, power-ups and modifiers) and `BUILD` (every owned-but-unequipped item of those kinds), with the `BUILD` heading and its non-interactive `Nothing to build — purchase plans on the left` empty hint when nothing is left to fit (parent AH-0MXB0G6V4002V0Z4, AH-0MXB2CCUT0072B0L) — the installable `POWER-UP` rows in `LOADOUT`/`BUILD` (each owned level-bearing power-up shown installed, off, or `BLOCKED` when the shared six-slot cap trims it — AH-0MWOV8SMI006W52Z), the `LOADOUT` weapon rows carrying the same six-slot verdict (a selected weapon the deployment would trim renders `BLOCKED (SLOTS FULL)` read-only instead of a false `EQUIPPED`, and a `BUILD` weapon row renders the `slots-full` refusal reason from the shared model — AH-0MXB390SP003VGMN, `GymHangar.test.ts` asserts the LOADOUT/BUILD rows row by row), the target-aware `TARGET INTEL` block (the target boss plus its generated strengths/weaknesses), each weapon row's `▲ EFFECTIVE` / `▼ RESISTED` matchup mark, the ▶ DEPLOY row, the `⌗ HEX MAP` navigation row and the `⟲ RESTART WAR` reset row (rendered read-only, so it reports non-actionable); the economy, banking, deployment-payload and ring resolvers are pure modules under `src/core/hangarWar/` and `src/scenes/hangarWar/hangarDeployment.ts` exercised by this scene; the shared boss-aware auto-loadout suggestion (`selectAutoLoadout`, `src/core/hangarWar/hangarAutoLoadout.ts`) and its `⚡ APPLY SUGGESTED BUILDOUT` row (`buildHangarBuildoutRow`), rendered read-only from the same model | n/a — no gameplay objects | n/a — not a combat scene | `intentional divergence` | One screen code path: the gym calls the same model builder and renderer as the game's `HangarScene`, with **no handlers**, so it is read-only by construction (no purchase, banking, reset or resolver logic in the scene). **Two complementary lists (AH-0MXB2CCUT0072B0L, parent AH-0MXB0G6V4002V0Z4):** `LOADOUT` carries only the equipped items and `BUILD` only the owned-but-unequipped ones across all four kinds, both from the one `buildHangarRightColumnEntries`/`buildHangarScreenModel` path the game's `HangarScene` consumes; the gym renders the identical membership, labels, prices, actionability verdicts, `BUILD` heading and empty hint read-only, and `GymHangar.test.ts` boots both scenes against one payload and compares the right-column rows row by row. The weapon scrap-and-refund rule runs only in the game's equip/unequip handlers, so the gym shows the resulting build state without owning a second economy rule: unequipping a fitted weapon **scraps its build and returns the price actually paid for it** — the 50 % `equipPrice` for an explicitly built weapon and `0` for a starter, plan-included or hex-granted build — while the permanent plan and its bought level survive and the weapon reappears in `BUILD` at its rebuild price (parent AH-0MXB0G6V4002V0Z4 AC4). **Target intel and matchups (AH-0MWMT4STK001PSK4):** the `TARGET INTEL` block and the `▲ EFFECTIVE` / `▼ RESISTED` marks come from the shared model builder (`buildHangarBossIntel` over the generated ring definitions plus the F1 pure `resolveBossMatchup`), so the gym presents the identical intel and marks the game shows — display only, and the read-only render keeps every marked row non-actionable (`src/scenes/gym/GymHangar.test.ts`). **Action-scoped matchup highlight (AH-0MWOQSV7P002IC5Y):** the strong/weak colour and backing tint follow the model's `matchupHighlighted` flag — true for a `buyable` purchase row, an `upgradable` upgrade row and every `LOADOUT` weapon option, false for `unaffordable`/`gated`/`upgrade-unaffordable`/`capped` rows, which keep the `▲`/`▼` tag and their price/shortfall as ordinary rows. It is deliberately **not** read from the render-time `actionable` flag: this read-only render reports every row non-actionable, so keying it off actionability would blank every mark here and break parity; `GymHangar.test.ts` boots `HangarScene` and `GymHangar` against one payload and asserts the model, the game render and the gym render agree row by row. The `⟲ RESTART WAR` row is built by the shared `buildHangarScreenModel`/`renderHangarScreen` pair and reports non-actionable here, exactly as the read-only render does for every other row (AH-0MW8F7NH1002PQE3). Consumes the shared setup seam as a documented no-op (no player) and uses the setup seed for its deterministic sample payload (`src/scenes/gym/GymHangar.ts:1`, `docs/dev/gameplay-capture.md`). **Special missions (AH-0MWF0CXR4004C9CN):** the captured `hull-3` reward appears in the unlock tree as an owned row, because the screen model is built from the same payload the capture wrote — the hangar's own view of the reward, pinned by `src/scenes/gym/GymHangar.test.ts`. **Buy-to-upgrade (AH-0MWI5AK1E008HDHH, parent AH-0MWHW4ALS0039JFU AC3):** an owned **level-bearing** weapon row renders the level its next purchase **reaches** (`LV <current + 1>/<max>`, or `LV <max>/<max> — MAX` at the shared ceiling) and the priced next-level action (`UPGRADE · 200 min`, disabled visibly with its price and shortfall when unaffordable) through the same shared model builder — the price, cap and affordability verdicts are the pure economy's `costToUpgrade`/`buyUpgrade` (the same pair the sketch's `UPGRADE · 25 min` describes), so the gym shows exactly the row the game shows and owns no second upgrade path; the read-only render keeps every row non-actionable, and a seeded permanent level row is what a hangar purchase writes, pinned by `src/scenes/gym/GymHangar.test.ts`. **Weapon level on the LOADOUT rows (AH-0MX2GVWG600317PY):** each equipped/unequipped `LOADOUT` weapon row also carries the weapon's **current** permanent level (`LOADOUT Spread LV 1 — EQUIPPED`), published as a model field read from the one economy lookup (`currentUpgradeLevel`) rather than formatted in a scene, so the gym renders the identical label and `GymHangar.test.ts` asserts it row by row. **Bought level on the BUILD rows (AH-0MXB1JDJH006S9YM):** each plan-owned `BUILD` weapon row carries the plan's **current** permanent level inline beside its 50 % price (`BUILD Ricochet LV 2 — 45 min`), and its centre `OPTION DETAIL` panel states the same `Permanent level <n>/<max>` line the `LOADOUT` detail uses; both come from the row's one `level` model field read from the same `currentUpgradeLevel`/`hangarPermanentLevels` lookup (never a scene-local formatting or a second level rule), so the gym renders the identical label and panel read-only and `GymHangar.test.ts` asserts them. **Auto-enable (AH-0MWL5PAP2001XYYF):** a purchase through the shipped `purchaseHangarEntry` arms the bought part (hull → active hull, weapon/modifier → active loadout), so the model the gym renders presents the bought row as `EQUIPPED`/`ON` from the same payload the screen owns no second equip rule for. **Auto-fit loadout rule (AH-0MWOWEYZQ006IR9T, behaviour AH-0MWOWEPO2004B0MR):** the suggestion is one shared pure rule (`selectAutoLoadout` via `applyAutoLoadout`) consumed by the game's `HangarScene` and by this gym; the game auto-fits an empty `activeLoadout.startingWeapons` on open (`isDefaultHangarLoadout`) and the `⚡ APPLY SUGGESTED BUILDOUT` row applies the suggestion on demand, while the read-only gym renders the identical `buildoutRow` from the same model and performs no fit and no apply (no handler, no persist), so the rule cannot drift between a gym and the game. **Weapon detail panel (AH-0MX4WT5LB0015OZG):** every weapon row (the purchase/upgrade `BUY` rows and the equipped `LOADOUT` rows) contributes the derived detail the shared model publishes (`buildHangarWeaponDetail` through `buildHangarDetail`) to the centre `OPTION DETAIL` panel: the purchase side lists exactly what the next level changes (`from → to`, or `No further level` at the cap) and the equipped side lists the current-level cadence and capability facts, with no next-level pitch or price. The gym reads the same read-only panel content through `renderHangarScreen` (a hover updates the panel; no row is actionable, so nothing can be bought) and `GymHangar.test.ts` boots `HangarScene` and `GymHangar` against one payload and asserts the gym's detail seam (`getDetailFor`) equals the game's model detail row by row — never a scene-local string. There is no tooltip overlay. **Hull equipment cap (AH-0MY7ZD3S5007H4HE, bay axis documented by AH-0MY7ZDITB000YYH7):** the fleet's resolved equipment capacity is announced in the summary hull line (`equipment cap <n>`) and published via `getEquipmentCap()`, both derived through the same pure resolver chain the deployment builder runs (`resolveActiveHull` → `resolveHullDefinition` → `hangarEquipmentCap`) against the catalogue in use — the bay count is authored on the hull (`HullRunStats.upgradeBays`), raising the run equipment cap above the base 6 (`POWER_UP_SLOT_CAP`) to a clamped total at the `MAX_EQUIPMENT_SLOTS` 8 ceiling — so the gym can never display a capacity the game would not fly, and `GymHangar.test.ts` asserts gym↔deployment equality for a bay hull (`hull-5` **Fitters Hull**) and a base hull. |
| `GymHexWar` | `Phaser.Scene` (`src/scenes/gym/GymHexWar.ts:1`) | none — renders the **shipped hex-map screen** (`buildHexMapModel` + `renderHexMap`, `src/core/hangarWar/hexIntel.ts` / `src/scenes/hangarWar/hexMap.ts`) against an injected hangar-war ring payload, read-only: the hangar at the centre and the ring it **reveals** — only a hex adjacent to the hangar `(0,0)` or to a held hex is drawn, so ring 1 always renders and later rings appear progressively as their neighbours are held (AH-0MWDBI33V003QQ3U); every displayed tile leads with a readable `AGG n` badge and an ownership discriminator (`●` filled = held, `○` hollow = unheld) in the CVD-safe blue/orange text pair, with the axial coordinates `(q,r)` on their own line beneath the badge in a smaller font (AH-0MY1JEXUE00392DT: every tile label is fitted into its hexagon by the shared pure `fitHexTileLabel` — at most four lines, each shrunk then ellipsized to the usable width, the block vertically centred on the tile centre with disjoint line bands, trailing tag lines replaced by an ellipsis marker while the full label stays in the `HIGHLIGHT HEX` detail panel) (owned hexes keep their green border, and every hex is drawn ~1px inside its cell — the shared `drawHexagon` inset — so a held green border and an unheld red border both stay visible where they meet, AH-0MWPO52IE008DDO2), and the screen is laid out as the game's four content sections plus a controls footer (`WAR STATUS`, `LAST SORTIE` when the landing carries news, the map, `HIGHLIGHT HEX`, `CONTROLS`), each a bordered headed panel whose rects the shared renderer publishes as its `sections` registry (`getMapSections()` reads the same list), so the gym and the game describe identical regions (AH-0MWL4QCVD007WOAM); the full known-ahead intel renders in the `HIGHLIGHT HEX` panel for the focused hex — hovering a displayed tile previews that hex's intel body, attack row and upgrade row in the same section (reverting to the focused/default hex on pointer leave, moving no focus and redirecting no activation, and attaching the preview to the read-only render too — AH-0MXB2UT43003DP7D) — every line explicitly titled (`ID:`, `STATE:`, `AGGRESSION:`, `BOSS:`, `STRENGTHS:`, `WEAKNESSES:`, `GRANT:`, `DEFENDER:`, `SKILL:`) so the overview is self-explanatory at a glance, while each resolved attack draws a red `PAST` arrow and each queued attack a green `INCOMING` arrow (with a redundant non-colour glyph and a `CONTROLS` key naming both kinds by colour and glyph) on the ring, each arrow carrying that attack's own numbers in a hover tooltip — never in a `PENDING ATTACK` text block (AH-0MXCHSUB60010V8J), with the shipped `runFrontierTick` telegraphing a passing frontier draw into `pendingAttacks` (attack chance raised above 70 %, wave size scaling with the player's held hexes) so the green incoming arrows render in real play, while the already-headed SPECIAL MISSION / REWARD / PERSONALITY / MECHANIC / LANDMARK / CONTRACT / BONUS sections keep their titles (AH-0MWJ0XHWW009GTKK) — defaulting to the model's default/first hex in the read-only render (AH-0MW3VG6WJ004HRI9) — every displayed hex is selectable, so a **held** hex can be inspected while activating it never deploys, and focus moves spatially over the displayed hexes through the shared `FocusManager` grid with the `◀ HANGAR` row folded in (Tab/Shift+Tab keep linear cycling); also exposes the `take hex → leave bot (with its special skills) → tick` control surface, and renders the **rolled-in report on the same integrated map view**: a red `PAST` attack arrow per resolved attack and a green `INCOMING` attack arrow per queued attack in/against the **shipped** frontier tick's record (`runFrontierTick`, `src/core/hangarWar/hexDefence.ts`) plus that attack's `buildDefenceReport` row as the attack row of the same `HIGHLIGHT HEX` section (either arrow endpoint resolves it), all drawn by the shared `renderHexMap` (there is no separate report screen — and the map's `LAST SORTIE` panel lists **one result line per resolved attack** (`<hex> HELD or FELL ← <origin> force N margin ±M`), copied verbatim from the report row's own `resultLine` through the same shared model/renderer pair, bounded to three visual lines with a `+N MORE ATTACKS` summary (AH-0MXNVH216005CG5W)). The shipped tick derives the ring's aggression budget from the payload's own hangar (`resolvePlayerStrength` / `ringAggressionBudget`) and redistributes the ring's aggression with the conserving, strength-budgeted `redistributeAggression` so a rise on one hex is paid for by a fall on another and at least one hex stays beatable (`aggressionInvariants`, AH-0MWB9V9Q3004HD2P) — with the **pay-to-grow sink rule** (AH-0MXDWODBK009GAV3): the shipped `hexAggressionEligibleToReceive` / `defenderHasPersistedUpgrades` pair is the one eligibility rule, threaded from the payload's own `held` + `defender.upgradeSnapshot`, so every frontier-tick-driving surface (game and gym alike) inherits it through the shared resolver and no gym re-derives it; an owned, un-upgraded hex is never a redistribution sink (the beatable guarantee is the documented last resort). The control-surface tick still uses the deterministic harness double in `src/core/hangarWar/fakeFrontierClock.ts` and the ring fixtures live in `src/core/hangarWar/__fixtures__/ringFixtures.ts`; the **ring-end hangar assault** the shipped capture-cycle gate resolves (`resolveRingAssault` → `resolveHangarAssault`, `src/core/hangarWar/captureCycle.ts` / `src/core/hangarWar/hexDefence.ts`) is exercised through a launch-data `assault` (mirroring `HexMapScene`'s transient data) or the `resolveAssault()` control surface, rendering the game's `RING WON` / `HANGAR FALLS` banner from the resolver's own record. | n/a — no gameplay objects | n/a — not a combat scene | `intentional divergence` | Verification harness for the pure ring logic: the scene owns **no resolver, map or report rule** — each control-surface tick delegates to the documented harness double, the map — including the adjacency reveal, the `(q,r)`-beneath-`AGG n` ownership-discriminator labels in the CVD-safe pair, owned-hex selection, the spatial grid arrows and the sectioned layout's registry, the rolled-in report's attack arrows and the `HIGHLIGHT HEX` attack row — is the same model/renderer path the game's `HexMapScene` renders (no handlers, so every row is non-actionable). The record comes from the shipped strength-budgeted resolver (the same `runFrontierTick` + `redistributeAggression` the game runs), so the arrows and panel numbers the gym shows are the ones the game shows, and the gym exercises `take hex → leave bot → tick → holds or falls` and `attacks → arrows + attack panel` without a browser boot. The read-only render's focus is the renderer's own `focusRow` seam (every displayed hex is focusable, so a watcher can read either arrow endpoint's panel), never a rule. Consumes the shared setup seam as a documented no-op (no player) and uses the setup seed for its deterministic sample payload (`src/scenes/gym/GymHexWar.ts:1`, `src/core/hangarWar/fakeFrontierClock.ts:1`, `docs/dev/gameplay-capture.md`). The mini-boss ending itself is exercised by `GymMiniBoss` (hex-profile mode), not by this read-only ring harness, which runs no deployment and no combat. **Ring-end hangar assault (AH-0MWEZZDJC009FEU7):** the gym drives the shipped capture-cycle gate (`resolveRingAssault` → `resolveHangarAssault`) over its payload and hands the resolver's record to the shared `buildHexMapModel` / `renderHexMap` pair, so the `HANGAR ASSAULT` block inside the game's `LAST SORTIE` section (ring-won or hangar-falls full-campaign-reset) is the game's own model/renderer section — never a gym-local re-derivation. The banner adds no row or handler (every map row stays non-actionable), so the read-only gym and its capture traversal cannot stall on it. **Special missions (AH-0MWF0CXR4004C9CN, post-MVP AH-0MVWZYIWX0008C55):** the gym renders the map's own special-mission intel (`buildHexMapModel` → `specialOffer`, the `★ SPECIAL` tile tag and the reward block in the detail panel, all from `src/core/hangarWar/specialMission.ts`) and resolves a capture through the **shipped** capture cycle (`captureHex` → `resolveHexCapture`), so the extra-hit-points `hull-3` grant, its owned-set landing and the between-sortie rotation (`specialMissionOfferFor` over the payload's own seed and sortie counter) are the game's own code with no gym-local copy; pinned by `src/scenes/gym/GymHexWar.test.ts`. **Hex variety (AH-0MVWZYQN8007SXIG):** the gym publishes the map model's own variety intel — a hex's `personality` (with the shared mechanic summary), its optional `contract` (objective, bonus, `open`/`fulfilled` status) and its `landmark` (a `cache`) in the detail panel and the `☁ NEBULA` / `↻ SUMMONER` / `▣ CACHE` tile tags, and resolves a capture through the shipped `resolveHexCapture`, so contract banking and the cache no-grant payout are the game's own code with no gym-local copy; the summary publishes no capture-pass line (the retired two-pass landmark was removed by AH-0MY058T11009BCYE); the harness summary lines read the same generated definition fields, never a second rule. **Leave-bot upgrade parity (AH-0MWHF7488009RTBS):** the control surface accepts the same run permanent-upgrade snapshot the game's boss-victory path reads (`captureHex(hexId, hullId, salvage, snapshot)` → the shipped `resolveHexCapture`, so the stored defender, its `upgradeSnapshot` and its snapshot-rated `defenceRating` come from the capture cycle's one snapshot-aware economy derivation — never a gym-local formula or bucket table), and both the shared map panel and the harness summary lines show the same stored armour/firepower/systems, upgrade contribution and total rating through the `defenderUpgradeBreakdown` reducer the shared `buildHexMapModel` path publishes; a gym capture and a game capture with identical hull, salvage and snapshot yield a deep-equal defender (pinned by `src/scenes/gym/GymHexWar.test.ts`). **Battle-end consumption (AH-0MWL5PAP2001XYYF):** `captureHex` delegates to the shipped `resolveHexCapture`, which now spends the flown hull and its equipped starting weapons/modifiers on a win (and the same rule runs on a loss through `resolveDeploymentDefeat`) — a battle spends **ownership only**, so the consumed ids' bought permanent level rows are retained — resetting the hangar to the starter kit (basic hull, empty loadout) — the game's own rule, with no gym-local consumption copy. **Attacked-hex rule (AH-0MWH3A87Z005LLOX):** the gym can declare the sortie's target (`setPlayerAttackingHex(hexId)` or launch-data `playerAttackingHexId`), which bars that hex as an attack origin on both surfaces — the rendered shipped record/arrows (`runFrontierTick` → `buildHexMapModel`) and the `tick()` control surface, whose harness double mirrors the same exclusion with the shipped `attackingNeighbour` helper. The gym owns no copy of the rule; `null` reproduces the previous behaviour and the one-hex fixture still ticks. **Failed-attack rule (AH-0MX2J41Z6007R2HR):** the gym can declare the lost sortie's target (`setFailedAttackHex(hexId)` or launch-data `failedAttackHexId`), which the **shipped** `runFrontierTick` weakens on the rendered record — the shared map model copies the report's `HEX WEAKENED: <hex> AGG <from> → <to>` line into `LAST SORTIE` — and which the harness tick double caps through the shipped `weakenedAggression` helper. **Strategic reinforcement (AH-0MXCHFD8W008IS7A):** the same declaration moves the lost point onto the unheld enemy hex with the most edges bordering player-held hexes (ties by highest aggression, then ascending hex id, through the shipped `selectReinforcedHex` helper — exactly one point, transferred only when the cap actually removed a point or the attacked hex sits at the floor `0` (which still reinforces)), and the shared map copies the report's `HEX REINFORCED: <hex> AGG <from> → <to>` line into `LAST SORTIE`; the harness tick double selects the receiver with the same shipped helper and reports it on `GymTickResult.reinforcedHex`. The gym owns no copy of the rule; `null` reproduces the previous behaviour and the one-hex fixture still ticks. **Bot-upgrade control surface (AH-0MWH48IEG00929GQ):** the game's held-hex `UPGRADE DEFENCES` action opens `BotUpgradeScene`, whose rows come from the pure `src/core/hangarWar/botUpgrade` module and whose model/renderer pair is `src/scenes/hangarWar/botUpgradeScreen.ts`; the read-only gym passes no `onUpgradeDefences` handler, so it renders the same intel and offers no upgrade action — `isUpgradeVisible()` is always `false` (`src/scenes/HexMapScene.botUpgrade.test.ts`).  The screen's framed layout (AH-0MXGI0S79008N6ZO, three-column hangar parity AH-0MXNPC4MD004OS5S) changes no gym surface: the `HEX INTEL` / `SEND AN UPGRADE` / `OPTION DETAIL` / `SHIP LOADOUT` / `ACTIONS` panels come from the single `BOT_UPGRADE_SECTION_RECTS` table mirroring `HANGAR_SECTION_RECTS`, so a gym rendering the screen would call the same `buildBotUpgradeScreenModel` / `renderBotUpgradeScreen` pair read-only (the `SHIP LOADOUT` panel is read-only even in the game).**Post-battle results dialog (AH-0MWMFGXD6005WTMN):** the game's `HexMapScene` presents the landing's results dialog (title/rows from `buildSortieResultView`, drawn by `HexCombatResultScene`) when a deployment hands over a sortie result; the read-only gym runs no deployment and carries no sortie result, so it presents no dialog and owns no copy of the builder or the overlay — the shared map model/renderer it renders is unchanged. **Pre-emptive counter-push (AH-0MWL7P5T50030229, gym parity AH-0MWR34UFM00518F9):** the gym renders the queued attack's **origin and the strike-or-hold trade** (`HexPendingAttackIntel.originId`/`originAggression` on the ring's green incoming arrow and its hover tooltip, derived by the shipped `attackingNeighbour` over the stored pre-redistribution ring) and drives the **defusal rule** by declaring the deployment's outcome (`setDeploymentWon(won)` or launch-data `deploymentWon`, beside `setPlayerAttackingHex`): a **winning** deployment at a queued attack's natural origin defuses it inside the shipped `runFrontierTick` (`FrontierTickRecord.defusals`), and the shared map copies the report's own `DEFUSED: struck first at <origin> — the attack on <hex> never launched` line into `LAST SORTIE`, while a **loss** resolves the queue exactly as today (the fair-origin rule re-originates it) and draws no defusal line. Every number and line comes from the shipped `runFrontierTick` → `buildHexMapModel` → `renderHexMap` path — the gym owns no origin derivation, defusal decision or report wording, `false`/omitted reproduces the previous behaviour, and the read-only render adds no row or handler (`isUpgradeVisible()` stays `false`). **Generated rings (AH-0MWLE79AF0014AHJ):** the ring definitions the harness renders are the seed-aware generator's ring for the payload's `seed` and `ring.ringIndex` (`ringDefinitionsFor`, `src/core/hangarWar/hexRing.ts`) — the same source `HexMapScene` reads — never a gym-only authored fixture; `src/scenes/gym/GymHexWar.test.ts` boots the gym and the game's map over one generated payload per `(seed, ring)` and asserts their read models are deep-equal, covering the intel (boss, strengths/weaknesses, aggression, grant) and the `weaponHex`/`isSpecialMission` flags across three seeds × rings 1–3. |
| `GymFodderEnemies` | `GymFormationScene` (`src/scenes/gym/GymFodderEnemies.ts:343`) | every non-boss `EnemyConfig` via the shared factory (`:276`, `:916`), shared `fireForEnemy` dispatcher (`:246`), shared asteroid split/mineral layers, centipede option, and the three bounded elite (anomaly) behaviours (`splitter`/`reinforced`/`volatile`) through the shared `eliteMechanics` seam — `eliteForceFieldBonus`/`eliteForceFieldHits` at spawn and `applyEliteDeathBehaviour` on death — selected by the panel's `elite` scenario control ([Elite (anomaly) parity](#elite-anomaly-parity-ah-0mwu6673n008fo1d)), and the in-panel weapon-mix selector — every registered weapon id from the shared `ENEMY_WEAPON_REGISTRY` through the shared `fireForEnemy` dispatcher's optional weapon override (session-only, never persisted) | inherited `_spawnFormation` (`GymFormationScene.ts:1790`), including the elite slot (one spawn, resolved by the shared `resolveSpawnTransitTarget`) | yes — inherited `CombatScene` loop | `parity` | Intentional (documented): editor/tuning panel, boss excluded from the dropdown (`src/scenes/gym/GymFodderEnemies.ts:652`) and the wave timeout (`:270`), and force-field sliders set hits directly with no campaign level (`:283`, `:431`). The slider is the **enemy** force-field axis (`forceFieldStartHits`, resolved by `enemyForceFieldHits` in `src/core/enemyForceField.ts`), untouched by the player's absorbed-hit Force Field conversion (`src/powerups/effects.ts`, AH-0MVVD8SIT000CO9H). **Elite parity (AH-0MWU6673N008FO1D):** the scenario elevates exactly one ordinary slot-0 formation spawn (the game elevates the plan's one spawn per wave), so the elite keeps the inherited `_spawnFormation` portal/wormhole transit resolved by `resolveSpawnTransitTarget` (`src/scenes/core/spawnTransit.ts`) and the shared factory; the per-death decision is the shared `applyEliteDeathBehaviour`, and the gym seam only performs the shipped spawn (`createEnemyFromConfig` + `registerDynamicEntity`) and the shared cached-texture bullet creation. A `reinforced` elite composes the shared `eliteForceFieldBonus` over this gym's documented direct-hits base (`gymDirectForceFieldHits`), never a second copy of the +1. Pinned by `src/scenes/gym/GymFodderEnemies.elite.test.ts`. **Weapon-mix selector (AH-0MXCCKLDJ005BXJE):** the in-panel `weapon` selector (`enemy-gym-weapon-select`) lists every id in the shared `ENEMY_WEAPON_REGISTRY` and passes the chosen id to the shared `fireForEnemy`/`collectEnemyFire` dispatcher's optional weapon-override argument (`src/entities/enemyFire.ts`), so the gym fires the identical registry definition the game resolves from the CSV `weaponId` (`resolveEnemyFireWeapon`); switching re-arms the active archetype through the shared `respawnFormation` seam, the choice is a session-only harness override never written to the CSV, the config body is hidden for the Centipede chain (its segments never fire in the game either), and the gym owns no weapon table, construction or cadence rule. Pinned by `src/scenes/gym/GymFodderEnemies.weaponMix.test.ts` |
| `GymLevel` | `CombatScene` (`src/scenes/gym/GymLevel.ts:509`) | wave-group enemies via the shared factory + `fireForEnemy`, march block, supply layer (minerals/drops), asteroid hazard, spawner-delivered ghosts/centipede/horde/lane traffic/orbital strikes, shared wave timeout | `spawnWave` → `resolveSpawnTransitTarget` + `startSpawnAnimation` + `WormholeController`; `shootEnabled` hand-off, march and the shared `formationReanchor` controller; dynamic content planned/released through shared `dynamicSpawnPlan` (`src/scenes/gym/GymLevel.ts:946`, `:981`) | yes — `_tickPlayer`, `_handleCollisions`, shared wrap and shared boss hooks | `parity` | **D2/D3 closed by AH-0MVRMHWNC002H4B5** — the Diver group uses the shared `FormationReanchorController` (`src/scenes/core/formationReanchor.ts`) and the per-wave dynamic content uses the shared `dynamicSpawnPlan` planners + `releaseDueSpawns`; pinned by `src/scenes/gym/spawnParity.test.ts` (D2, D3). Intentional: full-hold reward resolves without a modal pause so an autonomous bot keeps playing (`:1144`, `:1312`); mineral field seeded for the demo (`:1176`) |
| `GymLooper` | `GymFormationScene` (`src/scenes/gym/GymLooper.ts:93`) | the net-new `Looper` archetype (`src/entities/Looper.ts`) through the shared `createEnemyFromConfig` factory and shared `fireForEnemy` dispatcher; its motion is the unique **tethered** `loop` movement path (`LOOPER_MOVEMENT_PATH`, the entity's class default — a continuous 2.6 s figure-eight with 64 px lateral / ±24 px vertical bounds returning exactly to its slot), positioned by the inherited `GymFormationScene` loop | inherited `_spawnFormation` (`GymFormationScene.ts:1790`) | yes — inherited `CombatScene` loop | `parity` | Dedicated looping figure-eight gym: formation properties come from the `looper` CSV config row, every spawn is a `Looper` built through the shared factory, and the `loop` path runs through the same `advanceMovementPath` seam as `PlayScene` (AH-0MXCE2HH9004ZEHJ). Formation gyms have no campaign level, so the authored start force-field hits apply directly (`gymDirectForceFieldHits`, the same documented divergence as `GymFodderEnemies`). Pinned by `src/scenes/gym/GymLooper.test.ts` and the `PlayScene`/`GymLevel` Looper path-equivalence test in `src/scenes/core/CombatScene.equivalence.test.ts` |
| `GymMinerals` | `GymFormationScene` (`src/scenes/gym/GymMinerals.ts:110`) | `Asteroid` (shared silhouette/atlas render path, [Shared asteroid silhouette atlas](#shared-asteroid-silhouette-atlas-ah-0mw5088la007xyqm); + shared `splitAsteroid` `:101`), shared mineral kill drops/hold/choice, shared per-kill Extra Life roll (default chance **0**, so it never fires unless a designer raises `asteroidExtraLifeDropChance`; AH-0MW10ZVLH005IJRM), and the **Mining Laser** through the shared `CombatCoreScene._updateMiningLaser` step — which fires on the onsets of the scene's **shared beat clock** handed to `EffectsRegistry.updateMiningLaser` — + shared `selectMiningLaserTarget` rule + shared `CombatScene.onMiningLaserFire` damage/beam seam (`src/scenes/core/miningLaserTargeting.ts`, `src/vfx/miningLaserBeam.ts`), whose ship-anchored beam is drawn through the shared `src/vfx/anchoredBeam.ts` seam (AH-0MWJ8JUEF006XBLB); the laser therefore locks to the same sixteenth-note lattice as every weapon (AH-0MXHFLAWN00146NF) | inherited `_spawnFormation` (`GymFormationScene.ts:1790`) | yes — inherited `CombatScene` loop | `parity` | Asteroid construction matches the game's `new Asteroid` hazard spawn (`PlayScene.ts:4738`); intentional: asteroids-only field with 3 seeded rocks (`GymMinerals.ts:56`) and the base class's 100 demonstration minerals (`GymFormationScene.ts:1371`). The opt-in drop layer's **only** source is the gym-specific mining-laser-only deterministic `RoundRobinSpawner` (`GymMinerals.ts:82`) — a spawn *source*, never a fork: drop lifecycle, collection, the shared beat-clock onset cadence, the asteroid-only target rule and the damage/beam resolution are the shipped code, pinned by `src/scenes/gym/GymMinerals.test.ts` (Mining Laser coverage: field-drop grant, shared cadence, split-chain retarget, mineral payout, silence with no rock) |
| `GymMiniBoss` | `GymFormationScene` (`src/scenes/gym/GymMiniBoss.ts:285`) | `MiniBoss` through the shared config helpers — the arcade per-level design (`miniBossConfigForLevel`) by default, or with HEX mode on the shared hex-profile mapping (`hexMiniBossConfigForLevel`) the game runs for a deployment (`gymMiniBossConfigFor`) — shared minion planner/factory/fire seam, shared `miniBossDeathSweep` | inherited `_spawnFormation` (`GymFormationScene.ts:1790`); `MiniBoss` has no spawning seam so it spawns in place, exactly as `PlayScene` spawns it (`PlayScene.ts:1618`) | yes — inherited `CombatScene`/`_advanceBoss` loop | `parity` | Intentional (documented): gym-only fixed hit pool for fast phase stepping (`MINI_BOSS_GYM_HP_PER_PHASE`, `GymMiniBoss.ts:112`), DAMAGE/EXPLODE/SHOOT controls; the shared death sweep is used for EXPLODE (`GymMiniBoss.ts:465`); the sweep's audio is dispatched from the shared executor (`playMiniBossSweepSound`, AH-0MVVEI7FD004TR2M), so EXPLODE sounds exactly like the game's defeat with no per-scene cue logic. **Hex-profile parity (AH-0MWCOW71U002ZF2O):** the HEX control toggles the deployed encounter, which is built by the same pure `hexMiniBossConfigForLevel` mapping `PlayScene.miniBossConfigFor()` uses, from the ring's **generated weapon hex** — resolved from the seeded generator (`ringWeaponHex`, `src/core/hangarWar/hexRing.ts`) for the selected payload's `seed` and `ring.ringIndex`, never a hard-coded `hex-r1-6` fixture id — through `buildHexBossProfile`, so the body wears the granted weapon's own colour and phase 1 opens with its catalogue volley (Rule 2), with the hex's hit-pool multiplier applied; the arcade design path remains the default and is byte-for-byte unchanged. The generated weapon-hex resolution is pinned by `src/scenes/gym/GymMiniBoss.test.ts` (AH-0MWLE79AF0014AHJ). **Personality mechanics (AH-0MWEW50B10089D4W, Q1 = b):** the same mapping applies a hex personality's shared combat mechanics from the bounded core (`src/scenes/core/hexPersonalityMechanics.ts`) — a `summoner` adds one reinforcement wave per phase through the shipped `MiniBossConfig.minions` seam, and a `nebula` slows the demonstrated volley by the shared drag factor — so the game and this gym summon and slow through one implementation. Pinned by `src/scenes/gym/GymMiniBoss.test.ts` (and, for the game side, `src/scenes/PlayScene.test.ts`). **Minion vulnerability parity (AH-0MXB3UT9W008012P):** the game previously returned only `spawned` from `PlayScene.getEnemyEntities()`, so the mini-boss's `MiniBoss.activeMinions` were absent from the shared bullet/AOE/hitscan passes and permanently invulnerable — the gym was the correct reference. The game now appends them through the allocation-free `MiniBoss.appendMinions()`, so both consumers reach the escorts through the same shared collision core while ownership/teardown stays with the `MiniBoss` entity (no double-destroy); **All-enemies matchup parity (AH-0MXB0M3JA008X1X2):** the gym's MATCHUP toggle (AUTO → ▲ → ● → ▼) forces the verdict for every weapon through `getMatchupLookup()` only, and the gym's live entity list reaches the shared `resolveHitCharge` exactly as the game's does — so one-hit chaff and a force-fielded enemy honour the same ×2 / ×0.5 rule in both paths (a resisted chaff needs two connected shots, a resisted barrier twice the hits to strip). `src/scenes/gym/gymMatchupParity.test.ts` fires the same three authored weapons at injected chaff and force-fielded hulls in `PlayScene` and in this gym and asserts the damage / cue / impact-spec observations are identical |
| `GymPerformance` | `GymFormationScene` (`src/scenes/gym/GymPerformance.ts:481`) | the late-game firing archetypes — `tank`, `swarm`, `phaser`, `diver`, `raider`, `march` — built through the shared `createEnemyFromConfig` (`:454`) and firing through the shared `fireForEnemy` dispatcher (`:467`), plus the shared player ship and shared collision loop | inherited `_spawnFormation` (`GymFormationScene.ts:1879`); the grid offsets are the scene's only spawn input (`buildOffsets` → `buildStressGridOffsets`, `:437`, `:386`) and the archetype is derived from the slot index (`buildSlotArchetypes`, `:348`), never a spawn counter | yes — inherited `CombatScene` loop plus the scene's simulation step, which only refreshes the stress overlay after `super.tick` (`:622`) | `intentional divergence` | Scenario configuration only, no divergent code: the default run is 100 enemies (the performance budget), formation drift 0, no wave timeout, no power-up layer and `minerals: false` (`:437`), so the measured load is exactly enemies + fire; the scene boots with `shootEnabled: true` through the optional config flag (`GymFormationScene.ts:431`, `:820`) instead of clicking SHOOT. **Sweep parameterisation is configuration, not a fork** (AH-0MW5IUDQD001WOXI): the launched `count` is written to the existing `config.count`/`buildOffsets` seam and laid out fully on screen by `layoutForCount` (`:273`, historical 10 × 10 / 66 × 34 at the default count), a launched `enemyMix` assigns one archetype per grid slot from the slot index (still `createEnemyFromConfig` + `fireForEnemy`), and the loadout still arrives only through the shared `applySceneSetup`. **Documented divergence**: player auto-fire defaults to off (`:590`) so the shipped 100-enemy load cannot decay during a measurement — a disabled feature, never a copied rule; a sweep step opts in with `autoFire: true` and then runs the shared `_autoFire` step. Enemy fire is the shared dispatch. Live counts come from the shared `getPerformanceCounts()` seam — the same accessor `PlayScene` and the perf probe use, so the gym and the game report identical fields ([`docs/PERFORMANCE.md`](./PERFORMANCE.md)). The enemies render through the shared body-texture cache, so the mobile-tier measurement of the remaining draw submission is the game's own rendering path (see [Shared enemy-body texture cache](#shared-enemy-body-texture-cache-ah-0mw2iryah0055wcn)) |
| `GymPlayer` | `CombatScene` (`src/scenes/gym/GymPlayer.ts:152`) | `Player`, `PlayerBullet`, shared auto-fire/input/collision lifecycle; `Obstacle` (shared entity, gym-only scenario) | n/a — no enemy spawn | yes — `_tickPlayer` `:574`, `_handleCollisions` `:584`; only the destruction hooks are overridden | `intentional divergence` | Obstacle course is the documented gym-only training scenario (`GymPlayer.ts:23`; §5.1 of `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md`). The obstacle entity and the collision/auto-fire code are shared |
| `GymPowerUpLeveling` | `CombatScene` (`src/scenes/gym/GymPowerUpLeveling.ts:212`) | `Player` + every power-up through the shared `EffectsRegistry`/`resolvePowerUpAtLevel`, shared drop layer, minerals, `MineralHold` and hold-full choice | no enemy spawn; round-robin drop source | yes — `_tickPlayer` `:362`, shared drop/mineral/hold-full passes | `parity` | Intentional: gym-only round-robin drop source (no kills to roll) and the level/stats readout panel (`src/scenes/gym/GymPowerUpLeveling.ts:212`, `gym-powerup-level-readout`); the level curve and effects are shared, not copied; the gym-only mineral supply mixes a fixed red/gold rotation (`RED_MINERAL_SHARE` ≥ 30 %, every third spawn a shared `createMineralDeposit` 10-value deposit, pickup credits `Mineral.value`) so the hold stays demonstrable at high capacities (AH-0MW6OGSJP007K9W6); the leveling gym asserts the absorbed-hit charge/lifetime grants through the shared store — `consumableCharges('shield')`, field-pickup levelling, no dedicated pickup window (AH-0MVVD8U6F0011UOG, `GymPowerUpLeveling.test.ts`). **Gym-only manual Assign control** (AH-0MW82M3LB007OQG6): each readout row carries a native **Assign** button (`data-powerup-assign`, `gym-powerup-assign`) that adds/levels any power-up through the **same** shared `grantPermanentPowerUp` seam a hold-full reward uses — permanent level for a non-consumable, one clamped charge for a consumable, never a level — and, when the six-slot loadout is full, first removes one random slot-counted power-up (seeded `sceneRng()`, exempt Extra Life / Mystery UFO never victims) through `PowerUpLevelStore.remove` / `Player.removePowerUp`. The button is disabled at the kind's cap (all discrete curve axes at `cap`, or a full consumable pool / held single-use activation). The shipped `PlayScene` gains no manual control and no second level counter is introduced. |
| `GymPowerUpsCombat` | `CombatScene` (`src/scenes/gym/GymPowerUpsCombat.ts:174`) | `Scout` threat formation + shared `fireForEnemy` (`:685`), Shield/Bomb/Phase Shift/Teleport/Thorn Field/Force Field through the shared `EffectsRegistry`, shared drop layer, shared teleport/auto-defence seams, and every `COMBAT_POWER_UP_IDS` kind including the **Mining Laser** (its asteroid-only target rule reaches the field through the shared `CombatCoreScene._updateMiningLaser` step) | `_spawnScoutFormation` → `createEnemyFromConfig` + `resolveSpawnTransitTarget({transit:false})` + `startSpawnAnimation`/`updateSpawnEmergence` (`src/scenes/gym/GymPowerUpsCombat.ts:467`), matching the shared factory + in-place spawn presentation | yes — `_tickPlayer` `:398`, `_handleCollisions` `:430` | `parity` | **D4 closed by AH-0MVRMHWNC002H4B5** — threats are built through the shared factory (the active `scout` `EnemyConfig` reaches them) and grow from 1 px behind the shared spawn protection, in place; pinned by `src/scenes/gym/GymPowerUpsCombat.test.ts` (D4 parity). Intentional: auto-fire disabled (`:382`) so the defensive power-ups, not player fire, are the demonstration; HUD is gym-only. The absorbed-hit pickup→charge→event cycle is pinned here and against `PlayScene` (`GymPowerUpsCombat.test.ts` + `src/scenes/core/consumableChargeParity.test.ts`, AH-0MVVD8U6F0011UOG). **Mining Laser silence (AH-0MW9QMSI7005UU9P):** the scouts-only field is where the asteroid-only rule is observed in play — the kind is owned and its cadence is due, yet no shot/cue is emitted and no scout loses a hit point, pinned by `GymPowerUpsCombat.test.ts` (Mining Laser) |
| `GymPowerUpsUtility` | `CombatCoreScene` (`src/scenes/gym/GymPowerUpsUtility.ts:116`) | `Player` + Speed Boost/Extra Life/Magnet/Mineral Scoop/Mystery UFO through the shared `EffectsRegistry`, shared drop layer, `MineralHold` and mineral scoop | no enemy spawn; round-robin drop source | partial — `CombatCoreScene` only (`_tickPlayer` `:247`, input/auto-fire/drop passes); no collision pass because the scene is threat-free | `parity` | Intentional: threat-free utility gallery (no enemy objects to collide with), auto-fire disabled (`src/scenes/gym/GymPowerUpsUtility.ts:232`), gym-only round-robin source and 40 seeded minerals (`:176`). Disabling a feature is a permitted difference; no enabled object runs divergent code |
| `GymRechargeTuning` | `CombatScene` (`src/scenes/gym/GymRechargeTuning.ts:128`) | `Raider` groups (two × 3, left/right of the ship) through the shared `createEnemyFromConfig`, shared `collectEnemyFire` dispatcher (`:435`), Phase Shift/Teleport through the shared `EffectsRegistry`, shared auto-defence/teleport seams, shared wave timeout, shared background layer | `_spawnRaiderGroups` → `createEnemyFromConfig` + `resolveSpawnTransitTarget({transit:false})` + `startSpawnAnimation`/`updateSpawnEmergence` (`src/scenes/gym/GymRechargeTuning.ts:322`), matching the shared factory + in-place spawn presentation | yes — `_tickPlayer` `:277`, `_handleCollisions` `:298`, `_advanceWaveTimeout` `:307` | `intentional divergence` | Auto-fire is disabled (`src/scenes/gym/GymRechargeTuning.ts:263`) and raiders are persistent demonstration threats (ramming does not destroy them, mirroring `GymPowerUpsCombat`) so the recharge cycle — not player fire — is the observation; the wave-timeout refresh respawns exactly two fresh groups so the tuned population stays constant. The gym-only recharge sliders (`src/utils/gymPowerUpControl.ts`) persist `phaseRechargeOverrideSeconds` / `teleportRechargeOverrideSeconds` through `src/core/rules.ts` and apply them through the store's `setRechargeTimeOverride` seam (`src/powerups/powerUpLevels.ts`); the level catalogue stays authoritative for `PlayScene` and every other gym. Pinned by `src/scenes/gym/GymRechargeTuning.test.ts` |
| `GymSineWaver` | `GymFormationScene` (`src/scenes/gym/GymSineWaver.ts:93`) | the net-new `SineWaver` archetype (`src/entities/SineWaver.ts`) through the shared `createEnemyFromConfig` factory and shared `fireForEnemy` dispatcher; its motion is the shared **free** `diagonal-wave` movement path (`SINEWAVER_MOVEMENT_PATH`, the entity's class default — diagonal travel at 120 px/s and π/7 with an 18 px perpendicular weave at 6 rad/s in a reflecting travel box), positioned by the inherited `GymFormationScene` loop | inherited `_spawnFormation` (`GymFormationScene.ts:1790`) | yes — inherited `CombatScene` loop | `parity` | Dedicated R-Type-style sine-waver gym: formation properties come from the `sine-waver` CSV config row, every spawn is a `SineWaver` built through the shared factory, and the `weave` path runs through the same `advanceMovementPath` seam as `PlayScene` (AH-0MXCE2GWZ005P5T5). Formation gyms have no campaign level, so the authored start force-field hits apply directly (`gymDirectForceFieldHits`, the same documented divergence as `GymFodderEnemies`). Pinned by `src/scenes/gym/GymSineWaver.test.ts` and the `PlayScene`/`GymLevel` SineWaver path-equivalence test in `src/scenes/core/CombatScene.equivalence.test.ts` |
| `GymSwooper` | `GymFormationScene` (`src/scenes/gym/GymSwooper.ts:93`) | the net-new `Swooper` archetype (`src/entities/Swooper.ts`) through the shared `createEnemyFromConfig` factory and shared `fireForEnemy` dispatcher; its motion is the unique **tethered** `swoop` movement path (`SWOOPER_MOVEMENT_PATH`, the entity's class default — a 1.1 s excursion returning exactly to its slot), positioned by the inherited `GymFormationScene` loop | inherited `_spawnFormation` (`GymFormationScene.ts:1790`) | yes — inherited `CombatScene` loop | `parity` | Dedicated Galaxian-style swooper gym: formation properties come from the `swooper` CSV config row, every spawn is a `Swooper` built through the shared factory, and the `swoop` path runs through the same `advanceMovementPath` seam as `PlayScene` (AH-0MXCE2GCY007CE69). Formation gyms have no campaign level, so the authored start force-field hits apply directly (`gymDirectForceFieldHits`, the same documented divergence as `GymFodderEnemies`). Pinned by `src/scenes/gym/GymSwooper.test.ts` and the `PlayScene`/`GymLevel` Swooper path-equivalence test in `src/scenes/core/CombatScene.equivalence.test.ts`; the gym's visible-excursion assertion samples the peak lift across the whole simulated window (AH-0MXT5VMM0001JJWY), so it is independent of the swoop's idle/arc phase and host load. |
| `GymRhythm` | `CombatCoreScene` (`src/scenes/gym/GymRhythm.ts:154`) | `Player` + the six canonical Euclidean voices (`heavy_slug`, `railgun`, `cannon`, `arc`, `rapid`, `shard_swarm`) through the **shared fire scheduler**: `_tickPlayer` → `_autoFire` → `Player.tryFire` → the shared `PlayerBullet`/AOE spawn path. No enemies, no enemy bullets | n/a — no enemy spawn (player fire only) | shared player/auto-fire step (`src/scenes/core/CombatCoreScene.ts:913` → `:988`); no collision pass because the scene is threat-free | `parity` | The gym runs the shipped cadence, not a copy: voices are granted through the shared `Player.equipWeapon` (so each is at its level-0 ladder rung), the onset grid is expanded from the scheduler's live `Player.getFirePattern` through the pure `euclidPattern` generator (`GymRhythm.ts:342`), and every recorded fire carries `Player.getLastShotTime` — the scheduler's own attributed onset tick, always an exact lattice tick. Pinned by `src/scenes/gym/GymRhythm.test.ts` (canonical 31-onset stack and per-step voice counts, slow/medium/fast coverage, exact-tick/on-pattern fires, bar-0 per-voice `k` counts, and an identical onset sequence to a bare `Player` driven with the same input). Intentional: a fixed gym-only audition cast with no enemies (the game's equivalent is `PlayScene`'s auto-fire); the overlay playhead and dot grid are presentation only; a capture setup may add extra voices, which sound alongside the fixed six |
| `GymWeaponLeveling` | `CombatScene` (`src/scenes/gym/GymWeaponLeveling.ts:145`) | `Player` + every weapon through the shared `EffectsRegistry`/level resolver, shared AOE dispatch/VFX, shared drop layer, minerals and hold-full choice | no enemy spawn; round-robin drop source | yes — `_tickPlayer` `:250`, shared effect/drop/mineral passes | `parity` | Intentional: gym-only round-robin drop source and level readout; weapon behaviour lives once in the shared arsenal (`src/utils/weapons.ts`, `src/powerups/effects.ts`) |
| `GymWeaponTuning` | `CombatScene` (`src/scenes/gym/GymWeaponTuning.ts:655`) | `Player` + the selected catalogue weapon through the shared auto-fire scheduler, shared AOE dispatch/VFX, shared impact feedback and the shared weapon-catalogue store (`src/core/weaponCatalogueStore.ts`) | no enemy spawn; one indestructible `TuningTarget` fixture (`:611`) | yes — `tick` calls `_tickPlayer` `:771` and `_handleCollisions` `:775` | `intentional divergence` | The dummy target is the documented gym-only tuning fixture (the game has no static targets); every enabled weapon, AOE and impact path is the shared shipped code. The panel is the designer retuning surface: Save upserts the row and re-reads `src/data/weapons.csv` (dev only), Save As is refused without a code icon/audio fallback (`src/core/weaponCatalogueStore.ts`), production stays read-only with a visible message. The rhythm section is read-only and rendered from `WEAPON_EUCLIDEAN_LADDERS` (`GymWeaponTuning.ts:368`); its stated cadence authority is `src/data/weapon-levels.json` (`WEAPON_RHYTHM_READ_ONLY_NOTE`, `:152`) — no fire-rate control exists. The capture setup is adopted for power-up levels/seed, then the preview selection takes over the player loadout (`:913`). **Movement is enabled (AH-0MXD0VZ6X0099T8P):** `create()` binds the same arrow-key + WASD key sets every player-bearing gym binds, so the shared `_tickPlayer` → `_readPlayerInput` → `physicsTick` path steers the preview ship and a designer can judge a retune in motion; `setDefaultHeading(-π/2)` keeps a never-moved ship aimed up the screen at the dummy target. `resetRunState`/`teardownRunState` clear the bindings, so a stop/restart leaks no stale input. The ship is player-flown and runs **no competent-bot code**, so the weapon-aware engagement standoff (AH-0MXLUFS5T001G8DJ) never runs here — absence of the bot is not a divergence (see [Shared weapon-aware engagement standoff](#shared-weapon-aware-engagement-standoff-ah-0mxlufs5t001g8dj)). Pinned by `src/scenes/gym/GymWeaponTuning.test.ts` |
| `GymWeapons` | `CombatScene` (`src/scenes/gym/GymWeapons.ts:200`) | `Player` + every catalogue weapon (incl. cannon/Spread/Dual/Rapid and the five-weapon AOE family Nova/Mortar/Arc/Quake/Depth Charge) through the shared combat core, shared AOE dispatch/VFX, shared drop layer, and **every shipped weapon-evolution pairing** (`ricochet` + `arc` → Chain Ricochet, `cluster` + `mortar` → Cluster Barrage, `spread` + `options` → Fan Escort) through the shared fire path (`Player.tryFire` → evolved-shot dispatch) | no enemy spawn; `TrainingTarget` fixtures only (`:171`, `:504`) | yes — `_tickPlayer` `:303`, `_handleCollisions` inherited | `intentional divergence` | AOE practice targets are the documented gym-only divergence (F6 AC5, `GymWeapons.ts:120`, `:165`; §5.1 of `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md`). The AOE resolution and VFX are shared, not copied. The `TrainingTarget`s carry **no** `archetype`, so the shared auto-targeting eligibility rule (`src/utils/targetEligibility.ts`, `isEligibleAutoTarget`) still admits them as **Arc** targets — the gym keeps visibly demonstrating the bolt while the rule excludes the `asteroid` world hazard (AH-0MVNSIG1O0049G69). **Weapon-evolution pairing parity (AH-0MWL7OWPF003E4TP):** `equipPairing` / `equipOwnedPairing` equip both halves through the shared `Player.equipWeapon` **and grant the pairing's purchase** through the shared `Player.grantPurchasedEvolutions` seam (AH-0MX4WTJVP009TPT5 — a fusion only fires once the hangar sold it, so the gym buys it the same way the game does rather than bypassing the gate), so the gym fires each pairing through the same `_autoFire` → `Player.tryFire` → evolved-shot dispatch the game runs — no gym-local resolution or firing rule; pinned by `src/scenes/gym/GymWeapons.test.ts` |

## Shared sequenced teleport seam (AH-0MWW50H0B002U6XU)

Teleport is a **single shared, sequenced hyperspace cinematic** consumed by `PlayScene` and every teleporting gym, so the game and the gyms cannot diverge on the effect, the slow-motion beat, the camera move or the "Teleporting" label. The producer's 2026-11-29 post-review note re-timed it (grow ≈ 1.8 s, transit ≈ 1.4 s, collapse ≈ 1 s), added the camera zoom and label, and removed the full-screen Phase Shift effect for teleport arrivals.

- **One seam in the shared core.** `CombatCoreScene` owns the tunnel handle and phase clock (`_startTeleportSequence` / `_tickTeleportSequence` / `_teardownTeleportSequence`), `teleportTimeScale()` (¼ during grow, 1× otherwise), `isTeleportSteeringLocked()` (grow + transit), `isTeleportSequenceActive()`, the deferred/interpolated ship motion, the grow/collapse SFX edges, the **camera cinematic** (`_applyTeleportCinematic` → `teleportTunnelView`: ease to `TELEPORT_TUNNEL_ZOOM` on the clamped tunnel midpoint and back to the exact full view) and the centred **"Teleporting"** label. `CombatScene.triggerTeleport()` resolves the destination and spends the warp exactly as before, then calls `_startTeleportSequence` instead of writing the position in the same frame. The tunnel VFX and the pure camera/label timeline are the one shared module `src/vfx/teleportTunnel.ts`. `CombatScene.isPlayerPhased()` folds `isTeleportSequenceActive()` in, so the ship is intangible for the whole cinematic (the longer slowed beat never widens the vulnerable window).
- **The teleport sequence always runs at real time.** `_tickTeleportSequence` is advanced from the shared `_tickPlayer` with the **real** frame delta, while the deliberate world consumers (enemies, enemy bullets, hazards, wave/transition timers, effect/recharge clocks, HUD countdowns and the player's own physics) are multiplied by `teleportTimeScale()`. The teleport factor composes **multiplicatively** with the existing `EffectsRegistry.enemyBulletTimeScale()` (Chrono Field), never replaces it, and clears to exactly `1×` on every exit path (completion, pause, transition, `resetRunState()` and scene shutdown).
- **Consumers.** `PlayScene.tick`, `GymFormationScene.tick` (and its `GymBoss` / `GymMiniBoss` / `GymMinerals` / `GymFodderEnemies` / `GymAsteroidStress` / `GymPerformance` subclasses), and the standalone teleporting gyms `GymPowerUpsCombat`, `GymRechargeTuning`, `GymPlayer`, `GymLevel` and `GymPowerUpLeveling` all consume the same core seam. No scene defines its own tunnel, phase clock or slow-motion rule; the repo-wide duplicate-body guard (`src/scenes/core/CombatScene.equivalence.test.ts`) keeps the shared methods defined exactly once in `src/scenes/core/`.
- **Every world consumer is scaled, boss included.** `PlayScene.tick` advances `_advanceBoss(wdt)` with the same composed world delta the gyms use (`GymFormationScene.tick`), so the boss body, its attack timers and its pulse waves slow with the ¼ grow beat in the game exactly as in `GymBoss`/`GymMiniBoss`. The previous raw-`dt` call in `PlayScene` was the one recorded audit divergence (audit comment, AH-0MWW50H0B002U6XU) and is pinned by `src/scenes/core/CombatScene.equivalence.test.ts` (both scenes call `_advanceBoss(dt × ¼)` during grow).
- **Phase Shift screen-treatment carve-out.** A teleport-arrival Phase Shift suppresses **every** screen-wide layer (`PhaseShiftJuice.update(active, dt, { suppressScreenTreatment })`, driven by `_teleportSequence !== null`): the dim, split, activation surge, flash, vignette and the camera-filter driver. Its gameplay intangibility and ship ghost still apply, and a genuine Phase Shift activation still gets every layer. All the suppressed layers' code and their `PHASE_SHIFT_ENABLE_*` toggles are retained. No divergence is introduced; this is the one shared path in the game and every gym.

## Shared per-bullet enemy-bullet time scale (AH-0MWWDS9DZ0030HX2)

Enemy-bullet time scaling has **one seam**: `advanceWrappingBullets` in
`src/scenes/core/bulletLifecycle.ts` — the single per-frame advance the game and
every gym already run. It takes an optional per-bullet resolver
(`resolveScale?: (bullet: T) => number`), consulted **once per bullet per
call** from the bullet's **pre-integration** position. The returned scale
governs that bullet's step (`dt × scale`) for integration, ageing, the fade
window and expiry, so one bullet can slow while its neighbour does not, inside
a single call — no scene can apply a scale twice.

- **Uniform-`dt` by default.** Omitting the resolver reproduces the previous
  behaviour exactly, so every existing caller and test is unchanged.
- **Composable with world slow-motion.** The caller's `dt` already carries any
  outer world scale (the shared `teleportTimeScale()` beat), and the per-bullet
  scale multiplies into the same step, so the two compose multiplicatively and
  AH-0MWWDJCPS0005UQB needs no rewrite of this seam.
- **Enemy bullets only.** `advancePlayerBullets` keeps its two-argument
  contract and has no resolver: neither Chrono Field nor world slow-motion ever
  slows player bullets.
- **Consumers.** `PlayScene._advanceBullets`,
  `GymFormationScene._advanceEnemyBullets` (inherited by every formation gym),
  `GymPowerUpsCombat._advanceEnemyBullets`, `GymLevel.tick` and
  `GymRechargeTuning._advanceEnemyBullets` all advance enemy bullets through
  this one helper.
- **Range-limited Chrono Field.** The Chrono slow is a **ship-centred field**,
  not a screen-wide scalar (AH-0MWWDSB0B000XH7R): the pure resolver in
  `src/scenes/core/chronoField.ts` returns the active slowed scale only for a
  bullet whose centre is within the **inclusive**, level-resolved radius of the
  player ship (`dx² + dy² <= radiusSq`, matching
  `dangerDetection.isWithinRadiusSq`), and exactly `1.0` outside. Every
  enemy-bullet scene builds it through the one `createChronoResolverFor` seam
  and passes it to `advanceWrappingBullets` — the game, the formation-gym base,
  `GymPowerUpsCombat`, `GymLevel` and `GymRechargeTuning` — so the game and
  every gym re-evaluate membership from current positions every frame with no
  duplicated rule and no per-scene copy. The active-field ring is drawn by the
  shared
  `drawChronoFieldRing` helper in
  `src/scenes/core/CombatEffectVisuals.ts` (AH-0MWWDSBSY0025AE6) from
  `PlayScene`, `GymFormationScene` and `GymPowerUpsCombat` alike; it reads the
  same `EffectsRegistry.chronoFieldRadius()`, so the ring and the effect cannot
  disagree. Because every consumer runs that one seam and reads that one
  radius, the range-limited field and its ring are **parity by construction**,
  not a per-scene re-derivation.
- **`GymPowerUpsCombat`'s "no Chrono scale" divergence is closed.** That scene
  previously applied **no** Chrono scale at all — its enemy bullets ignored the
  field entirely — which was a pre-existing parity gap rather than a documented
  divergence. Since AH-0MWWDSB0B000XH7R it advances enemy bullets through the
  same `createChronoResolverFor` → `advanceWrappingBullets` seam and draws the
  same `drawChronoFieldRing`, so the gap is gone and no row records it as a
  retained divergence.
- **Guarded.** The repo-wide duplicate-body guard
  (`src/scenes/core/CombatScene.equivalence.test.ts`) keeps
  `advanceWrappingBullets` defined once in the shared core, and the hot-loop
  budget guard in `src/scenes/core/bulletLifecycle.test.ts`
  (AH-0MWWDS8GU008CLI4) pins the resolver path's cost to the resolver's own two
  position reads — no per-bullet allocation, no second position read, no
  double-applied scale.

## Hangar War rows (AH-0MVUXCC5J0028OGQ)

The Hangar War is specified in GDD §8.1 (the hangar slice) and §8.2 (the first
hex ring). Neither gym scene runs a run of its own: `GymHangar` and `GymHexWar`
are read-only views of the shipped hangar screen and hex map (the between-sortie
report is rolled into the map as attack arrows plus the `HIGHLIGHT HEX` section's attack row),
and the ring's capture cycle, resolver and frontier tick are pure modules under
`src/core/hangarWar/` that the game's scenes consume directly. The
control-surface tick is the one documented divergence (a deterministic harness
double, so the harness can drive `take hex → leave bot → tick` without owning
resolver state); the integrated map view deliberately renders the **shipped**
resolver's record so the arrows and the panel's numbers cannot drift. The
ring-end hangar assault is exercised the same way: `GymHexWar` runs the
capture-cycle gate (`resolveRingAssault`) over its payload and renders the
resolver's record through the shared map model/renderer, so the `RING WON` /
`HANGAR FALLS` banner is the game's own assault section and the read-only gym
cannot stall on it (AH-0MWEZZDJC009FEU7). The `GymHangar` and `GymHexWar` rows
above were re-checked against that shipped code by this item.

**The post-battle results dialog (AH-0MWMFGXD6005WTMN) adds no divergence.**
A finished deployment lands on the game's `HexMapScene` with a **sortie result**
(launch data only) and the map presents one results dialog over the paused map:
the outcome and final score, every reward the capture actually paid, and — on a
defeat — only the target hex's generated strengths/weaknesses in sentence case
(the unclaimed grant and forfeited salvage rows were removed, so the dialog no
longer dwells on the loss). The dialog's title and rows come from the pure
builder `buildSortieResultView` (`src/core/hangarWar/sortieResult.ts`) and the
overlay that draws them is `src/scenes/HexCombatResultScene.ts`; both are
game-landing surfaces, not gameplay objects. `GymHexWar` is a read-only ring
harness that **runs no deployment and no combat**, so it has no finished sortie
to summarise: it stays unchanged, keeps rendering the same
`buildHexMapModel`/`renderHexMap` pair, and owns no copy of the builder, the
overlay or the fold rule (the fold of the thin run line and win-bonus line into
the dialog lives in `HexMapScene`). That is the documented divergence reason
per the gym↔game parity convention.

**Defending-bot skills (AH-0MVWZYJ740037EZ1) add no divergence.** `GymHexWar`'s
control surface accepts a bot's stored `skills` (`leaveBot(hexId, hullId,
rating, skills)`) — the same data the capture cycle's `leaveDefender` attaches
from the hull flown and the active loadout's modifiers — and then resolves and
renders them with the shipped code only: `runFrontierTick` derives the attacker
type from the attacking neighbour's generated boss and applies the matching flat
bonus, `resolveDefence` publishes the stored/effective ratings and applied
skills, `buildDefenceReport` renders the skill line in the rolled-in attack
panel, and `buildHexMapModel` publishes each defender's skills in the shared map
intel. The harness still owns no skill, resolver, report or map rule.

The post-MVP **special mission** (AH-0MVWZYIWX0008C55) is covered the same way
(AH-0MWF0CXR4004C9CN): `GymHexWar` renders the shipped map's special-mission
intel (the `★ SPECIAL` tile tag, the offered-now marker and the hull/extra-hit-
points reward block in the detail panel) and resolves the capture with the
shipped `resolveHexCapture`, so the `hull-3` grant and its owned-set landing are
the game's code; `GymHangar` then renders the captured hull as an owned unlock.
**Ring 1's own generated special (AH-0MWJ51KUS005WQK6)** is exercised
identically: the gym publishes the generated special-mission hex's `hull-4`
Vanguard Hull reward when the fixture seed draws it (4 lives, `+1 LIVES`,
`DEF 3`), secures it through the shipped capture cycle, and `GymHangar` renders
the granted hull as an owned unlock — while showing that the grant-only reward is absent
from the unlock tree (never for sale) until it is granted. The rotation is the
shared seeded resolver (`specialMissionOfferFor`) read from the payload's own
seed and sortie counter, so a gym run replays the game's sequence for the same
save — there is no gym-side rotation rule to diverge.

**Map UX refresh (AH-0MWDBI33V003QQ3U).** The `GymHexWar` row now also records the
revealed map: `buildHexMapModel` publishes per-hex `displayed` / `selectable` /
`actionable` (adjacency-only reveal anchored at the hangar), and `renderHexMap`
draws only displayed hexes with `(q,r)` + `AGG n` + an ownership discriminator in
the CVD-safe blue/orange pair, makes owned hexes selectable (never deployable) and
drives spatial arrows from `model.gridColumns` with the `◀ HANGAR` row folded in.
Both modules are shared with the game's `HexMapScene`, so the gym cannot drift
from the shipped map. The **~1px hex gap** (AH-0MWPO52IE008DDO2) is part of that
shared renderer: `drawHexagon` insets every hexagon (tile and hangar marker) by
the same constant, so the game and the gym leave the identical ~1px background
strip between neighbouring borders — no divergence to record, only the shared
inset (`drawnHexSize` / `HEX_GAP` in `src/scenes/hangarWar/hexMap.ts`, pinned by
both suites' render-level tests).

**Fitted tile labels (AH-0MY1JEXUE00392DT).** The tile label layout is another
shared-renderer rule: `renderHexTile` lays each label out through the pure
`fitHexTileLabel` helper — capping the rendered lines (head + coordinates + two
tag lines, an ellipsis marker on the last kept line when tags are dropped),
fitting each line's width from the shared monospace advance constant (shrunk to
an 8 px floor, then ellipsized) and vertically centring the block on the tile
centre with ≥ 1 px between line bands. The full label remains on the row record
and in the focused hex's `HIGHLIGHT HEX` detail panel. Because `GymHexWar` calls
the same `renderHexMap`, the gym's tiles fit identically (no divergence).

The **mini-boss ending** a deployment now resolves on (AH-0MWCOW71U002ZF2O) is
exercised by `GymMiniBoss`, whose HEX mode consumes the same pure
`hexMiniBossConfigForLevel` mapping `PlayScene.miniBossConfigFor()` runs for a
deployment; `GymHexWar` stays a read-only ring harness and deliberately runs no
deployment and no combat.

**Entry-surface gating does not change parity (AH-0MVZ0VGGQ0032KDP).** The
Hangar War entry surfaces sit behind the feature flag
`ai_hell_feature_flags.hangarWar`, which only gates the **menu entry and the
idle-attract Hangar War traversal**. The flag now ships ON — the flow is
verified end to end through the shipped scene array (AH-0MVZ4S9ZU004GXUM) — and
a stored `false` is the kill switch. The scenes stay registered, so `GymHangar`
and `GymHexWar` keep rendering the same shipped model/renderer pairs as the
game — the rows above are unchanged by the flag and no gym divergence is
introduced.

**Shared permanent-upgrade rule (AH-0MXNRPS0Y0062M4X) adds no gym divergence.**
The fit verdict, next-level price derivation, purchase application and rendered
upgrade row live once in the pure `src/core/hangarWar/upgradeShared.ts` module
and are consumed by both the hangar player path
(`src/core/hangarWar/hangarEconomy.ts`) and the bot upgrade path
(`src/core/hangarWar/botUpgrade.ts`); the only differences are named
parameters (price source, ownership rules, snapshot adapter and row
presentation vocabulary). `GymHexWar`'s leave-bot upgrade parity reads the
stored defender through the shipped capture cycle and the shared
`defenderUpgradeBreakdown` reducer, and the read-only gym offers no
`UPGRADE DEFENCES` action, so every gym that touches upgrade data runs the same
shared code as the game — there is no gym-local upgrade rule to diverge from.
The repo-wide duplicate-body guard
(`src/scenes/core/CombatScene.equivalence.test.ts`) pins `upgradePrice`,
`nextLevelPrice`, `evaluateUpgrade`, `applyUpgrade`, `upgradeRowKind` and
`buildUpgradeRow` to that one shared module.

## Scripted-scene setup adoption (AH-0MVRMHYJR000Y9H8)

Every gym scene consumes the shared scripted-scene `setup` seam, so any gym
can be launched with a loadout, power-up levels and a determinism seed and
recorded from `examples/scenes.json`. Adoption runs through **one** shared
policy — `CombatCoreScene._adoptCaptureSetup` calls the single
`applySceneSetup` applier (`src/scenes/core/sceneSetup.ts`) and re-seeds the
scene's content RNG from `resolveSetupSeed`. The setup→state mapping is never
copied into a gym, and an absent setup is a no-op (the applier is intentionally
total), so setup-less gym behaviour is unchanged. When the scene supplies an
effect-registry seam (`getEffectsRegistry`), permanent weapon grants
(`weapons` + `weaponLevels`) flow through the **one shared permanent-grant
seam** (`grantPermanentWeapon`), so the HUD upgrade list shows every permanent
weapon a capture starts with and can never disagree with the `Loadout n/6`
budget (AH-0MWCP6JHT008EKCY, precedent AH-0MWCFKHWD002RKX9). Timed weapons
stay player-only: they are countdown-based, not permanent effects.

- **Formation family** — `GymFormationScene` and its subclasses (`GymBoss`,
  `GymCentipede`, `GymFodderEnemies`, `GymMinerals`, `GymMiniBoss`) consume
  `player`, `powerUps` and `seed`; the fire-capable ones (`GymBoss`,
  `GymFodderEnemies`, `GymMiniBoss`) also consume the scenario parameter
  `shootEnabled` (the HUD SHOOT toggle's initial state, inherited by every
  spawned entity). `GymFodderEnemies` also consumes `enemy` and the boss gyms
  consume `bossHitsRemaining`. `GymCentipede` (segments never fire) and
  `GymMinerals` (asteroids never fire) intentionally do not accept
  `shootEnabled`: their entities ignore the flag, so accepting it would
  silently drop it. Limitation: the enemy roster stays config-driven for
  formation gyms (`GymFormationScene.init`,
  `src/scenes/gym/core/GymFormationScene.ts:693`) — a formation gym has no
  roster selector, so a setup cannot change it.
- **Level family** — `GymLevel` / `GymBotTuning` consume `player`, `powerUps`,
  `seed`, `level`, `startWave` and `mineralReward`. Limitation: the full-hold
  reward resolves without a modal pause (gym-only, documented in the matrix
  above).
- **`GymPlayer`** — consumes `player`, `powerUps`, `seed` and `obstacles`
  (`false` omits the fixed gym-only obstacle course, `OBSTACLE_LAYOUT`,
  `src/scenes/gym/GymPlayer.ts:104`). The shared collision/auto-fire code is
  unchanged either way.
- **`GymWeapons`** — consumes `player`, `powerUps`, `seed` (the seed also makes
  AOE `'onRandom'` placement reproducible) and `practiceTargets` (`false` omits
  the inert AOE practice-target tripod). Limitation: the round-robin drop order
  is a fixed gym-only scenario (`src/scenes/gym/GymWeapons.ts:98`) — it is the
  gym's documented divergence, and changing it would remove the demonstration
  the gym exists for.
- **`GymPowerUpsCombat`** — consumes `player`, `powerUps`, `seed`,
  `shootEnabled` and `threatCount` (the scout threat-wave size, schema-bounded
  to 1–12). Both are composition parameters for the gym-only threats; the
  threats themselves run the shared factory/projectile seams as before.
- **`GymPowerUpsUtility`** — consumes `player`, `powerUps`, `seed` (seeds the
  demonstration mineral field) and `minerals` (the seeded field size,
  schema-bounded to 0–200). Limitation: the round-robin drop cadence stays at
  the shared shipped interval (`POWER_UP_SPAWN_INTERVAL`) — it is a supply-cadence
  parity constant, not capture framing.
- **`GymRhythm`** — consumes `player`, `powerUps` and `seed` through the shared
  applier; the six canonical voices are the audition's fixed cast, so the setup
  may select and level them (the first grant is the base rung, so listing the
  six yields the documented level-0 superposition) and any additional setup
  weapon sounds as an extra voice. Limitation: the onset grid is the shipped
  cadence — there is no scenario knob for it, because the gym exists to audition
  exactly that scheduler.
- **`GymWeaponLeveling`** — consumes `player`, `powerUps`, `seed` (seeds the
  mineral field). Limitation: the round-robin drop and mineral-hold cadences
  are fixed gym-only scenarios (`src/scenes/gym/GymWeaponLeveling.ts:145`);
  they stay at the shipped cadence.
- **`GymPowerUpLeveling`** — consumes `player`, `powerUps`, `seed` (seeds the
  mineral field). Limitation: the round-robin drop and mineral-hold cadences
  are fixed gym-only scenarios (`src/scenes/gym/GymPowerUpLeveling.ts:212`);
  they stay at the shipped cadence. The mineral **supply mix** is also a fixed
  gym-only scenario: a deterministic red/gold rotation (`RED_MINERAL_SHARE`,
  every third spawn a red 10-value deposit) keeps the hold demonstrable at
  higher capacities while the placement draws keep consuming the seeded
  content RNG unchanged (AH-0MW6OGSJP007K9W6).
- **`GymCurveSequencer`** — consumes `player`, `powerUps`, `seed` by
  **forwarding** them to the launched `GymLevel` (`_launchData`,
  `src/scenes/gym/GymCurveSequencer.ts:702`), and is no longer
  setup-incapable in the capture registry (`SCENE_SETUP_INCAPABLE_TARGETS` is
  empty). Limitation: the editor has no player and no intrinsic content RNG
  (its waves are derived deterministically from the curve), so
  `applySceneSetup` is a documented no-op there; the edited curve and launched
  level/wave are interactive editor launch parameters, not setup fields, and
  the recorded editor segment is the editor UI by design.

- **`GymHangar`** — consumes `player`, `powerUps` and `seed`. The hangar
  payload view has no player and no intrinsic content RNG, so
  `applySceneSetup` is a documented no-op there; the seed is consumed by
  `init` to generate the deterministic sample payload it renders (a
  payload injected as launch data wins). Pinned by
  `src/scenes/gym/GymHangar.test.ts`.

- **`GymHexWar`** — consumes `player`, `powerUps` and `seed`. The ring harness
  view has no player and no intrinsic content RNG, so `applySceneSetup` is a
  documented no-op there; the seed is consumed by `init` to build the
  deterministic sample payload it renders (a payload injected as launch data
  wins, and the gym's `ringIndex` selects the sample ring index while any
  positive ring index is generated on demand). Pinned by
  `src/scenes/gym/GymHexWar.test.ts`.
Adoption is pinned by `src/scenes/gym/gymSceneSetupAdoption.test.ts`: per gym,
a supplied setup's loadout/levels are live in the first observed frame, a
supplied seed reproduces the content, and no setup keeps the historical
bare-cannon loadout and `Math.random` stream.

## Divergences closed by AH-0MVRMHWNC002H4B5

Every entry below was fixed by the fix item (AH-0MVRMHWNC002H4B5), and each
corresponding matrix row verdict is now `parity`. The entries are retained as
the record of the observed vs expected behaviour, the evidence and the fix that
closed them; the regression test named in each is the guard against a relapse.

### D1 — `GymBoss`: the boss hit pool ignores the player's permanent upgrades

**State: fixed by AH-0MVRMHWNC002H4B5.** `GymBoss` now builds the boss with the
scaled pool the game resolves (shared `playerPowerScore`/`scaledEncounterHp`),
keeping the `bossHitsRemaining` preview absolute. Regression test:
`src/scenes/gym/GymBoss.test.ts` — `GymBoss — D1 parity`.

- **Observed:** `GymBoss` constructs the Boss with only `initialHp`
  (`src/scenes/gym/GymBoss.ts:122`), so every phase stays at
  `BOSS_HIT_POINTS_PER_PHASE` (50) no matter how far the ship's weapons and
  power-ups have been levelled.
- **Expected:** `PlayScene.spawnBoss` passes
  `hitPointsPerPhase: scaledEncounterHp(BOSS_HIT_POINTS_PER_PHASE, getPlayerPowerScore())`
  (`src/scenes/PlayScene.ts:2778`; `playerPowerScore` at
  `src/core/difficultyScaling.ts:43`, `scaledEncounterHp` at `:65`).
- **Impact:** the gym enables the drop layer (`GymBoss.ts:116`), so a designer
  who collects power-ups faces an easier boss than the same run would in the
  game — the tuning signal is wrong for an upgraded ship.
- **Reproduce:** boot `GymBoss`, collect weapon/power-up levels, read the
  Boss's phase hit pool (`getBoss()`); it is unchanged. Do the same in
  `PlayScene` and it scales.
- **Expected fix:** pass
  `scaledEncounterHp(BOSS_HIT_POINTS_PER_PHASE, playerPowerScore(player.getWeaponLevels(), player.getPowerUpLevels()))`
  into the Boss construction, keeping the `bossHitsRemaining` setup override
  intact, and pin it with a parity test. No balance change: the formula and
  constants stay the game's.
- **Do not "fix":** `GymMiniBoss`'s fixed pool is a documented gym-only tuning
  choice (`MINI_BOSS_GYM_HP_PER_PHASE`, `src/scenes/gym/GymMiniBoss.ts:112`) for
  fast phase stepping; it stays.

### D2 — `GymLevel` / `GymBotTuning`: Diver re-anchor and glide are not applied

**State: fixed by AH-0MVRMHWNC002H4B5.** The rule is now the shared
`FormationReanchorController` (`src/scenes/core/formationReanchor.ts`) consumed by
`PlayScene`, `GymFormationScene` and `GymLevel`, registered in
`EPIC_SHARED_HELPERS`. Regression test: `src/scenes/gym/spawnParity.test.ts` —
Diver re-anchor parity (D2).

- **Observed:** `GymLevel._moveEnemies`
  (`src/scenes/gym/GymLevel.ts:1386`–`:1463`) positions every spawned enemy from
  `startX + driftX` (or the march state) and runs the shared wrap. It never
  calls `consumeFormationReanchor()`, never re-bases the formation, and never
  runs `FormationGlide`. A Diver in a launched level therefore returns to a
  stale formation base after its dive attack and the block does not glide.
- **Expected:** `PlayScene._moveEnemies` runs the Diver re-anchor
  (`src/scenes/PlayScene.ts:2422`, diver branch `:2508`,
  `_applyFormationReanchor` `:2454`/`:2550`) and the glide (`:2528`);
  `GymFormationScene` runs the same rule (`src/scenes/gym/core/GymFormationScene.ts:1644`,
  `:1662`, `:1898`).
- **Impact:** `diver` is in the sequencer's default candidate pool
  (`src/core/difficultySequencer.ts:263`), so generated levels launched from the
  curve editor and random levels flown by `GymBotTuning` exercise the divergent
  path — a bot in the gym learns a different Diver return than the game's.
- **Reproduce:** launch a level containing a `diver` group, let a Diver finish a
  dive, and compare the block base/diver landing frame-by-frame with
  `PlayScene` under the same `dt`.
- **Expected fix:** extract the positioning + re-anchor + glide pass into a
  shared seam under `src/scenes/core/` consumed by `PlayScene`,
  `GymFormationScene` and `GymLevel`; register it in `EPIC_SHARED_HELPERS` /
  `EPIC_SHARED_METHODS`; add a cross-scene test with an identical seeded
  `diver` wave.

### D3 — `GymLevel` / `GymBotTuning`: spawner-delivered archetypes and hazards are not reproduced

**State: fixed by AH-0MVRMHWNC002H4B5.** The plan/release rule is now the shared
`src/scenes/core/dynamicSpawnPlan.ts` (`planGhostWaveSpawns`,
`planCentipedeWaveSpawn`, `planHordeWaveSpawns`,
`planLaneTrafficWaveSpawns`, `planStrikeWaveSpawns`, `releaseDueSpawns`) consumed by
`PlayScene` and `GymLevel` and registered in `EPIC_SHARED_HELPERS`. Regression
tests: `src/scenes/gym/spawnParity.test.ts` — spawner-delivered content parity
(D3), and `src/scenes/core/dynamicSpawnPlan.test.ts`.

**Orbital strikes and the planner's wave index (AH-0MVTZ6U94000KHA2).** The
strike plan is driven by the campaign-cumulative wave index
(`WaveManager.globalWaveIndex` = waves of earlier levels + the level's wave
index), which also feeds the asteroid hazard. `GymLevel` used to count only its
own session waves from 0, so a launched level above level 1 — or one started
at a later `startWave` — planned a different hazard/strike schedule than the
same level in the game. The gym now seeds `globalWaveIndex` from the launched
level and start wave exactly as the game computes it. The D3 parity suite
covers all five archetypes, including a cross-scene **orbital-strike** case that
starts both scenes on campaign level 1's fourth wave (`startWave: 4`, index 3 —
the first strike wave) rather than playing through to it.

- **Observed:** `spawnWave` iterates only `wave.groups`
  (`src/scenes/gym/GymLevel.ts:359`) and `_planAsteroidSpawns` plans only the
  asteroid hazard (`:977`). The per-wave spawner flags `ghosts`, `centipede`,
  `horde` and `laneTraffic` (`src/waves/Formations.ts:96`–`:122`) and the
  defences' `orbital-strike` hazard are silently ignored, so a launched
  campaign `LevelDefinition` is missing those enemies/hazards.
- **Expected:** `PlayScene` plans and releases them through shared modules:
  ghosts `planGhostSpawns` (`src/scenes/PlayScene.ts:2060`), Centipede
  `_spawnScheduledCentipede` (`:2196`), horde `planHordeSpawns` (`:2239`), lane
  traffic `planLaneTrafficSpawns` (`:2333`)/`_releaseDueLaneTrafficSpawns`
  (`:2367`), orbital strikes `planStrikeSpawns` (`:1888`)/`_spawnScheduledStrike`
  (`:1942`).
- **Impact:** the parent user story "a designer launching a campaign level wants
  a faithful preview" is only partly satisfied: wave-group content matches, the
  spawner-delivered content does not.
- **Latency note:** the current curve-editor route launches sequencer-generated
  levels, which carry only `groups`, so the gap is latent for today's UI. It
  becomes live as soon as a full campaign `LevelDefinition` is passed to
  `GymLevel` (`GymLevelData.waves`).
- **Reproduce:** `scene.start('GymLevel', { waves: LEVELS[6].waves })` (level 7)
  — the `centipede` wave spawns no chain; level 8 — no lane traffic or horde;
  level 9 — no orbital strikes.
- **Expected fix:** extract the per-wave dynamic-spawn plan/release orchestration
  (`ghosts`, `centipede`, `horde`, `laneTraffic`, `orbital-strike`) into shared
  seams under `src/scenes/core/` consumed by both scenes, and pin it with a
  cross-scene test. If the producer decides those scenarios must stay
  game-only, reclassify this row as `intentional divergence` with the reason
  recorded and no behaviour change.

### D4 — `GymPowerUpsCombat`: the scout threat wave bypasses the enemy factory and spawn presentation

**State: fixed by AH-0MVRMHWNC002H4B5.** The scout formation is built through
`createEnemyFromConfig` and runs the shared in-place spawn presentation. Regression
test: `src/scenes/gym/GymPowerUpsCombat.test.ts` — D4 parity.

- **Observed:** `_spawnScoutFormation`
  (`src/scenes/gym/GymPowerUpsCombat.ts:390`) builds each threat with
  `new Scout(...)` (`:393`). Consequences:
  1. the active `scout` `EnemyConfig` (`src/data/enemy-configs.csv`,
  `loadEnemyConfig('scout')`) is ignored — size, colours, bullet geometry,
  `fireInterval`, `shotProbability`, `health`, `forceFieldHits`, `wrapAware`
  and the injected `rng` never reach the entity; and
  2. the shared spawn presentation is skipped — the scout is fully formed on
  spawn, is not `setSpawning`, and gets no spawn-protection window.
- **Expected:** the game spawns every archetype through
  `createEnemyFromConfig` + `startSpawnAnimation`
  (`src/scenes/PlayScene.ts:1696`, `:1712`; factory `src/entities/enemyFactory.ts:209`).
  The analogous in-place gym fixture `GymBoss._spawnBossMinions` already does
  this through the shared transit exemption (`src/scenes/gym/GymBoss.ts:270`–`:300`).
- **Impact:** the gym's threat behaves differently from the tuned archetype and
  from the game: a `health: 2` or `shotProbability` tuning edit applies in the
  game but not here, and threats become hittable/firing a frame before the
  game's would.
- **Reproduce:** boot `GymPowerUpsCombat` and read `getEnemyEntities()[0]` —
  full-size and not spawning on the first tick; set `scout.health = 2` in the
  config store and the gym scout still dies in one hit, while a `PlayScene`
  scout does not.
- **Expected fix:** build the formation through `createEnemyFromConfig`, then
  run `resolveSpawnTransitTarget({transit:false})` + `startSpawnAnimation` for
  each scout (or spawn through the shared formation seam), setting
  `shootEnabled` from the gym toggle as now; pin it with a cross-scene test.

## Spawn divergences closed by AH-0MVRMHSKH0066J9B

The three start-of-wave divergences reported with this sweep's parent are
**fixed-by-sibling** and are not open rows here. Each is pinned by
`src/scenes/gym/spawnParity.test.ts` (red-before recorded on
AH-0MVRMHJZS001Z6CX, flipped green by the fix):

| Divergence | State | Evidence |
|---|---|---|
| Orbital transit (Phasers spawn in a line then snap) | fixed-by-sibling | `GymLevel.spawnWave` passes the spawned entity to `resolveSpawnTransitTarget`, so the live `formationSlot()` is authoritative (`src/scenes/gym/GymLevel.ts:445`); test `src/scenes/gym/spawnParity.test.ts:354` |
| `shootEnabled` hand-off | fixed-by-sibling | the wave's rule is copied onto every spawned entity (`src/scenes/gym/GymLevel.ts:408`); test `src/scenes/gym/spawnParity.test.ts:496` |
| March block | fixed-by-sibling | shared `createMarchState`/`advanceMarch` drive the block (`src/scenes/gym/GymLevel.ts:920`, `:1405`, `:1447`); test `src/scenes/gym/spawnParity.test.ts:557`, `GymBotTuning` inheritance `:690` |

The destination rule itself is defined once in
[`src/scenes/core/spawnTransit.ts`](../src/scenes/core/spawnTransit.ts) and
registered in `EPIC_SHARED_HELPERS`
(`src/scenes/core/CombatScene.equivalence.test.ts:2615`), so a fourth copy fails
the duplicate-body guard.

## Intentional divergences (re-justified, not to be "fixed")

| # | Divergence | Scene(s) | Reason and where it is recorded |
|---|---|---|---|
| 1 | Obstacle course | `GymPlayer` | Gym-only thruster-navigation training; the game has no static hazards. Recorded in `src/scenes/gym/GymPlayer.ts:23` and `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §5.1 ("the Player gym's obstacle course") |
| 2 | AOE practice targets | `GymWeapons` | Inert static `TrainingTarget`s exist only so the shared Nova/Mortar/Arc resolution and VFX are visible in a threat-free gallery; the AOE code itself is shared. Recorded in `src/scenes/gym/GymWeapons.ts:120`, `:165` and §5.1. The targets carry **no** `archetype`, so the shared auto-targeting eligibility rule still admits them as valid Arc targets (AH-0MVNSIG1O0049G69) |
| 3 | Flat supply cadence in `GymFormationScene`-derived gyms | `GymFormationScene` + all subclasses | No campaign-level input, so the scene-specific flat `rules.powerUpSpawnInterval` source stays; `GymLevel`/`GymBotTuning` adopt the level curves. Recorded in `src/scenes/gym/core/GymFormationScene.ts:982`, `src/scenes/gym/GymLevel.ts:58`, §5.1 and [`docs/BALANCING.md`](./BALANCING.md) |
| 4 | Gym-only HUDs, controls, tuning panels and demonstration supply sources | all gyms | HUD lead lines, DAMAGE/EXPLODE/SHOOT/INDEX controls, DOM tuning panels, fixed mini-boss pool, seeded mineral fields and round-robin drop sources exist to make a scenario legible and deterministic; none of them replace a gameplay object's code. Recorded per scene (e.g. `GymBoss.ts:186`, `GymMiniBoss.ts:112`, `GymFodderEnemies.ts:204`, `GymPowerUpLeveling.ts:88`). The power-up levelling gym's per-row **Assign** button is one of these gym-only manual controls: it reuses the shared `grantPermanentPowerUp` / `PowerUpLevelStore` seams rather than a divergent copy (AH-0MW82M3LB007OQG6) |
| 5 | Absence of run telemetry | all gyms | Telemetry is a shipped-run concern only (`src/scenes/core/runTelemetry.ts`, used by `PlayScene.ts:838`); a gym has no run to report |
| 6 | Curve-editor scene is not a combat scene | `GymCurveSequencer` | The editor launches `GymLevel` instead of duplicating combat; recorded in `src/scenes/gym/GymCurveSequencer.ts:1` and `scripts/capture-scenes.mjs:407` |
| 7 | Auto-fire disabled in threat-free/demonstration gyms | `GymPowerUpsCombat`, `GymPowerUpsUtility` | Disabling a player capability is a permitted difference (a disabled feature, never a divergent copy); the defensive power-ups are the demonstration. Recorded at `GymPowerUpsCombat.ts:317` and `GymPowerUpsUtility.ts:232` |
| 8 | Force-field sliders set hits directly in `GymFodderEnemies` | `GymFodderEnemies` | A formation gym has no campaign level, so the level curve cannot be evaluated; the game and `GymLevel` always use the shared curve. These are **enemy** force-field hits (`forceFieldStartHits`, the enemy-field axis resolved by `enemyForceFieldHits` in `src/core/enemyForceField.ts`) — **not** the player's absorbed-hit Force Field, whose pickup conversion (`AH-0MVVD8SIT000CO9H`) lives entirely in the shared core. Recorded in `src/scenes/gym/GymFodderEnemies.ts:283`, `:431` |
| 9 | Hangar-war payload view is not a combat scene | `GymHangar` | The gym renders the shipped hangar screen (`src/scenes/hangarWar/hangarScreen.ts`) against an injected hangar-war payload, read-only; economy, banking, defence and frontier resolution are pure modules under `src/core/hangarWar/`, so there is no gameplay object to demonstrate and no divergent copy. Recorded in `src/scenes/gym/GymHangar.ts:1` and `scripts/capture-scenes.mjs` |
| 10 | Ring-war harness is not a combat scene | `GymHexWar` | The gym renders the shipped hex-map model/renderer (`src/core/hangarWar/hexIntel.ts`, `src/scenes/hangarWar/hexMap.ts`) against an injected ring payload, read-only (the shipped **revealed** map: adjacency reveal, `(q,r)` + `AGG n` + ownership-discriminator labels in the CVD-safe blue/orange pair, owned-hex selection, spatial grid arrows), and drives the deterministic frontier-tick harness; the defence resolver and frontier clock are pure modules (B3's `src/core/hangarWar/hexDefence.ts`) exercised through this scene via the documented harness double (`src/core/hangarWar/fakeFrontierClock.ts`), and its integrated map view builds the rolled-in report's two-tone attack arrows (red `PAST` for a resolved attack, green `INCOMING` for one queued against a held hex, each with its own hover tooltip and the `CONTROLS` legend key) and the `HIGHLIGHT HEX` attack row from the shipped resolver's own record (`buildHexMapModel` over the shipped `runFrontierTick` record, details from `buildDefenceReport`), so there is no gameplay object to demonstrate and no divergent copy. Recorded in `src/scenes/gym/GymHexWar.ts:1` and `scripts/capture-scenes.mjs` |
| 11 | Fixed level-1 backdrop and no level-change warp | all combat gyms (`GymFormationScene` + subclasses, `GymLevel`/`GymBotTuning`, `GymPlayer`, `GymWeapons`, `GymWeaponLeveling`, `GymPowerUpsCombat`, `GymPowerUpsUtility`, `GymPowerUpLeveling`) | The backdrop itself is the shipped object rendered by the shared layer (`CombatCoreScene._createSceneBackground` → `createBackgroundLayer`), so depth/dim/non-interactivity are the game's. A gym pins `backgroundForLevel(1)` so silhouettes are compared against a constant and tuning screenshots are reproducible, and never calls `_setBackgroundLevel`, so the level-change warp never runs — a gym has no campaign level-change flow. `GymLevel` previews a level's enemies but keeps the constant backdrop. Recorded in `src/scenes/gym/core/gymBackground.ts`, §5.1 of `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` and pinned by `src/scenes/gym/backgroundParity.test.ts` |

### The weapon panel is a tuning surface, not a gameplay gym (AH-0MW0Q01VM004EPY7)

The **`GymWeaponTuning`** panel is a **tuning surface**, not a gameplay gym. It
exists so a designer can retune the catalogue (`src/data/weapons.csv`), not so
it can demonstrate a second implementation of a weapon: the preview ship and
target run the shared auto-fire scheduler, the shared AOE dispatch/VFX and the
shared impact feedback, and its one gym-only fixture is the inert dummy target
(row `GymWeaponTuning` above). The rhythm it displays is read-only and rendered
from the shipped ladders; its stated cadence authority is
`src/data/weapon-levels.json`.

Because both the game and every gym read the same **data**, a data-driven value
`must not diverge` between `PlayScene` and the gyms — there is one parsed
catalogue (`src/utils/weapons.ts` → `parseWeaponCatalogue` in
`src/core/csv.ts`), one ladder resolver reading `src/data/weapon-levels.json`,
and one runtime invariant guard (`src/utils/weaponCatalogue.ts`) that replaces a
bad weapon with its code default in **every** environment, so a dev-only roster
cannot exist. A retune therefore reaches the game and every gym at once; a scene
that resolved its own copy of a bullet colour, an AOE radius or a cadence would
be a divergence to fix, not a tuning difference. The designer-facing schema,
workflow, invariants and "what each surface cannot do" are documented in
[`docs/BALANCING.md`](./BALANCING.md#weapon-tuning-csv-ah-0mw0q01vm004epy7).

## Consumable charge parity (AH-0MVUXH3X60078QR3, F6 of AH-0MVTQMREN009DSFW)

The consumable upgrade parent made a permanently-owned consumable (Shield,
Thorn Field, Phase Shift, Teleport, Force Field, Mystery UFO) a **pool of
one-event uses**: a hold-full reward adds one use (never a level), one use
buys one event (one absorbed hit, one free ram, one reflected bullet, one
warp, one phase, one drone spawn), and the pool regenerates on the
level-derived interval through the shared `EffectsRegistry.tick(dt)` clock.
No scene keeps a consumption counter or a regeneration timer of its own — the
spends and recharges below are the **shared seams** the game and every gym
run, so they cannot drift.

**The single-use carve-out — Teleport and Phase Shift (Teleport parent
AH-0MVY096RT006QMF4, Phase Shift parent AH-0MW6O1690007P2SL).** The pool model
holds for the four pool-backed kinds; Teleport and Phase Shift instead hold
**exactly one activation** each and their whole state is a readiness flag plus
one level-derived recharge timer (Teleport 60 s base → 20 s at the upgrade
cap, Phase Shift 30 s → 10 s), so a pickup or hold-full grant **readies** the
activation rather than adding a charge and there is no stored count or FIFO
queue. The shared seam is unchanged in shape —
`EffectsRegistry.consumeTeleport()` → `PowerUpLevelStore.consumeTeleport()`
starts the timer, `hasTeleport()` / `isTeleportReady()` report readiness and
`teleportRechargeRemaining()` is the countdown, and
`consumePhaseShift()` / `hasPhaseShift()` / `isPhaseShiftRecharging()` /
`phaseShiftRechargeRemaining()` mirror it for the phase — and it is consumed by
`CombatScene._updateAutoDefence` / `triggerTeleport` in the game and every
gym, so the single-use rule cannot be re-implemented per scene. The
automatic-defence pick is a **uniform 50/50** whenever both a ready Phase
Shift and a ready warp are available (the retired greater-count comparison
could starve the escape). No gym overrides the model, and the HUD row is
projected from the same readiness flag.

| Consumable spend | Shared seam (game + every gym) | Armed/empty look |
|---|---|---|
| Shield — one absorbed hit spends one charge | `EffectsRegistry.tryAbsorbShield()` → shared `CombatScene.tryAbsorbPlayerHit` | Shield bubble (`drawShieldBubble` in `src/scenes/core/CombatEffectVisuals.ts`): armed while the pool holds at least one charge — pickup and permanent alike — and pops on the last absorb; an empty permanent pool clears it and it returns on recharge |
| Thorn Field — one free ram spends one charge | `EffectsRegistry.tryConsumeThornsRam()` → shared `CombatScene._handleCollisions` ram branch | Thorn aura (`drawThornsAura`): armed while `hasThornsRam()` — the pool, pickup and permanent alike — holds a charge, and pops on the last free ram; empty clears it |
| Force Field — one reflected bullet spends one charge | `EffectsRegistry.tryConsumeForceFieldReflect()` → shared `CombatScene` reflect branch | Force bubble (`drawForceFieldBubble`): a **pickup** bubble pops on its last spend (an unowned field reads inactive at zero); an **owned** field stays up but **dimmed** while the pool is empty, bright again on recharge (Q1 = b) |
| Mystery UFO — one drone spawn spends one charge | `EffectsRegistry.consumeMysteryUfoCharge()` → shared `CombatCoreScene._updateDroneSpawning` (registered in `EPIC_SHARED_METHODS` in `CombatScene.equivalence.test.ts`); a **field pickup** keeps its queued one-shot (`consumeMysteryUfoSpawns`) and spends no charge | the drone itself (spawned through `spawnDrone` in `src/scenes/core/combatDrone.ts`) |
| Teleport — the single warp is spent by one escape (**single-use**) | `EffectsRegistry.consumeTeleport()` → `PowerUpLevelStore.consumeTeleport()` from the shared `CombatScene.triggerTeleport`; a pickup or grant readies it (the store's `applyCollect` single-use branch resets the readiness timer to 0) instead of adding a charge | the HUD Teleport row: the readiness state plus the `next in Ns` recharge countdown while the one warp recharges, greyed while it is spent |
| Phase Shift — the single activation is spent by one auto-defence phase (**single-use**) | `EffectsRegistry.consumePhaseShift()` → `PowerUpLevelStore.consumePhaseShift()` from the shared `CombatScene._updateAutoDefence`; a pickup or grant readies it (the store's `applyCollect` single-use branch resets the readiness timer to 0) instead of adding a charge | the HUD Phase Shift row: the readiness state plus the `next in Ns` recharge countdown while the one activation recharges, greyed while it is spent |

Gyms that exercise the consumables: `GymPowerUpsCombat` (Shield/Bomb/Phase
Shift/Teleport/Force Field through the shared `EffectsRegistry`), `GymPowerUpLeveling`
(every power-up through the shared registry) and `GymPowerUpsUtility` (Mystery
UFO field pickup → one shared drone spawn). All three already route through the
shared seams; the parity matrix rows above record their per-scene divergences
(round-robin drop sources, gym-only HUDs, silenced/auto-fire-off scenarios —
all **disabled features**, never divergent copies of the charge model).

The pickup conversion (AH-0MVVD8SIT000CO9H / AH-0MVVD8SXO004QLZW) retired the
three kinds' timed-budget windows, so there is no retained field-pickup
window divergence left here: a field pickup grants exactly **one pool charge**
(no effect window) and every consumption above is pool-backed and shared. The
bubble/aura arm signals read the shared pool — pickup and permanent alike —
and the Shield wind-down and Force Field countdown-driven pulse are retired
(AH-0MVVD8TCJ004RLXP). The one deliberate asymmetry (producer decision
Q-A1=b): a **pickup-only charge never regenerates** — the pool's regenerating
ceiling is 0 until a hold-full reward owns the kind, so a pickup and a
permanent grant differ only in whether the pool refills. The three rows above
(`GymPowerUpsCombat`,
`GymPowerUpLeveling`, `GymFodderEnemies`) were re-checked by the pickup-parity
pin (AH-0MVVD8U6F0011UOG): no retained divergence changed — the
`GymFodderEnemies` editors expose the **enemy** force-field axis
(`forceFieldStartHits`), which the pickup conversion never touches. The
single-use Teleport and Phase Shift carve-outs above are pinned by the parity/equivalence
suites (`src/scenes/core/powerUpLeveling.parity.test.ts` compares
`hasTeleport()` and `hasPhaseShift()` readiness across `PlayScene` and the gym,
and `src/scenes/core/CombatScene.equivalence.test.ts` asserts the shared
`triggerTeleport` spend warps and spends identically in both scenes), so a gym
cannot reintroduce a banked Teleport or Phase Shift charge.

Pinned by `src/scenes/core/consumableChargeParity.test.ts` (the same spend →
empty → regenerate → re-use cycle in `PlayScene` and `GymPowerUpsCombat`, plus
the **field-pickup cycle** — pickup → one charge → one event → inert, no
regeneration from a pickup-only charge, re-collect re-arms, temporary-window
expiry never claws the charge back — asserted identically in both scenes
through the shared drop-seam and registry accessors), `src/scenes/gym/GymPowerUpsCombat.test.ts`
(the gym-side absorbed-hit pickup cycle on its own drop seam),
`src/scenes/gym/GymPowerUpLeveling.test.ts` (the leveling gym's charge grants
alongside its level readout), `src/scenes/core/CombatEffectVisuals.test.ts`
(armed/empty rendering per kind) and `src/scenes/core/CombatCoreScene.test.ts`
(charge-budgeted drone spawning, no scene-local timer).

**Checkpoint persistence has no gym counterpart (AH-0MVY3IGRC00954UD).** No
gym implements checkpoint save or resume — `PlayScene._restoreCheckpoint`'s doc
comment records that the game is the only consumer — so the pool/timer
**persistence** seam needs no gym change. What the item adds is a
`PowerUpLevelStore.snapshotConsumablePools` / `restoreConsumablePools` accessor
pair on the **shared** store: the same pure class every gym already consumes,
so the persisted rows are produced and rehydrated by the identical code the
gyms run for live play. The parity matrix therefore lists no divergence here
— the resume path is a game-only surface, and the shared seam it reads is
already the one object of the parity rule.

## Shared enemy-body texture cache (AH-0MW2IRYAH0055WCN)

Every regular enemy's **static body silhouette** is baked once into a cached
Phaser canvas texture and rendered as one sprite, instead of being re-walked
and re-tessellated from its `Graphics` command buffer on every frame (the
largest remaining draw-submission hotspot at the mobile-tier throttle — see
[`docs/PERFORMANCE.md`](./PERFORMANCE.md#baked-enemy-body-textures-ah-0mw2iryah0055wcn)).

The seam lives **once**, in the shared base class every formation entity
derives from, so a gym cannot fork it:

| Layer | Shared seam (game + every gym) |
|---|---|
| Regular enemy body (`scout`, `diver`, `tank`, `swarm`, `raider`, `march`, `grunt`, `ghost`, `harvester`, `capturer`, `centipede`, `asteroid`, `lane-traffic`, `orbital-strike`) | `BaseEnemy.addSharedGraphics()` → `BaseEnemy._addStaticBodyLayer([bodyGraphics])` → `bakeEnemyBodyTexture()` in `src/utils/enemyBodyTextures.ts` |
| `Phaser` ring + core | `PhaserEntity` constructor → the same `_addStaticBodyLayer([ringGraphics, coreGraphics])`, so the two layers bake as one composite sprite |

The silhouette is drawn by the subclass's own `_drawBody()` exactly as before
— the bake renders the **same command buffer**, so the visual is identical by
construction and only *when* it is drawn changes (once, at bake time). The
cache is per game (`TextureManager`), keyed by a pure hash of the drawn
commands and the texture extent, so identical silhouettes share one texture and
different ones never collide. A scene that cannot create canvas textures
(unit-test/stub scenes) keeps the `Graphics` body — the pre-change path — and
the cache is bounded, so a stream of unique silhouettes cannot grow it without
limit. Asteroid bodies have not baked per-rock silhouettes since the batched
rendering change: they render from the shared palette atlas (see
[Shared asteroid silhouette atlas](#shared-asteroid-silhouette-atlas-ah-0mw5088la007xyqm)),
so the per-silhouette cache is left to the other enemy types.

Pinned by `src/entities/BaseEnemy.bodyTexture.test.ts` (one cached body sprite
per enemy, one shared texture across identical silhouettes, a distinct texture
for a distinct colour, the ring+core composite, and the `Graphics` fallback when
the scene cannot bake) and `src/utils/enemyBodyTextures.test.ts` (the cache key
is a pure function of the drawn commands, the texture sizing and the
cannot-bake/cache-bound guards).

## Shared asteroid silhouette atlas (AH-0MW5088LA007XYQM)

Every asteroid body renders from **one** shared texture atlas, so the shipped
game and every asteroid-bearing gym run the same batched silhouette path
instead of one unique baked texture (or a per-frame `Graphics` body) per rock.
The seam lives **once**, in `src/utils/asteroidTextures.ts`; no game or gym
scene owns a copy.

| Layer | Shared seam (game + every asteroid-bearing gym) |
|---|---|
| Palette geometry | `asteroidPaletteShapes()` — 10 fixed-seed jagged silhouettes per size tier (`large`, `medium`, `small`) |
| Variant choice | `asteroidVariantFromDraws()` — deterministic from the draws the rock takes from its **own** seeded RNG (the stream position is unchanged from the pre-palette generator) |
| Silhouette drawing | `drawAsteroidSilhouette()` — the one stroke implementation used by both the atlas bake and the entity's drawn record |
| Atlas layout + bake | `asteroidAtlasLayout()` + `acquireAsteroidPalette()` — baked once per game under `ASTEROID_ATLAS_KEY`, with one registered frame per silhouette |
| Entity body render | `Asteroid._drawBody()` records the palette silhouette; `Asteroid.bakedBodyFrame()` returns the shared atlas frame, rendered by the shared `BaseEnemy._addStaticBodyLayer()` as one plain `Image` |
| Entity scene depth | `ASTEROID_DEPTH` (`-1`, `src/core/constants.ts`), applied **once** in the `Asteroid` constructor (`src/entities/Asteroid.ts`): the lowest foreground layer — below every depth-`0` ship/enemy/bullet/mineral/power-up and above the background/dim/warp layers (`BACKGROUND_DEPTH` `-1000`, `BACKGROUND_DIM_DEPTH` `-950`, `BACKGROUND_WARP_DEPTH` `-900`). Because it lives on the shared entity, every spawn path (scheduled hazard, `PlayScene`, shared split children, every gym) resolves the identical depth (AH-0MVBJDP72004VXE5) |

The path is consumed by the game and every asteroid-bearing gym through the
shared `Asteroid` entity, never a per-scene copy:

- `PlayScene` — the scheduled hazard materialiser `createAsteroidFromEvent()`
  (`src/scenes/core/asteroidHazard.ts`; `PlayScene.ts:5801`) and the split seam
  `splitAsteroid()` (`src/scenes/core/asteroidSplit.ts`);
- `GymFormationScene` and every subclass that fields rocks —
  `GymMinerals.ts:69`, `GymAsteroidStress.ts` (200 shared rocks) and the
  `GymFodderEnemies` split/mineral layer — plus the level gyms' shared asteroid
  hazard layer.

The only render variant is a bespoke body colour, which has no atlas cell: it
falls back to the shared per-silhouette bake seam (still a batched sprite), so
the colour can never drift. A scene that cannot bake canvas textures keeps the
draw-recorded `Graphics` body — the documented headless fallback, not a
divergence.

**Stress-gym consistency (AH-0MW508UAQ002IC5N AC2).** The `GymAsteroidStress`
row fields the same shared `Asteroid` entity materialised by
`createAsteroidFromEvent`, so its documented divergences are scenario
configuration only (stationary field, player auto-fire disabled) — it claims
**no** divergent rendering path and points back at this section.

Pinned by `src/entities/Asteroid.test.ts` (one shared texture for a whole field,
bounded variants, the per-silhouette colour fallback, **and the entity
scene depth on a fresh asteroid and a split child with the intra-container
layer order unchanged**, AH-0MVBJDP72004VXE5),
`src/utils/asteroidTextures.test.ts` (pure palette geometry, layout and the
one-per-game bake), the equivalence suite
(`src/scenes/core/CombatScene.equivalence.test.ts`: the palette/atlas functions
are defined once and only `BaseEnemy`/`Asteroid` choose a baked body frame),
and `src/scenes/gym/GymAsteroidStress.test.ts` (the stress field is the shared
entity, and **every rock resolves `ASTEROID_DEPTH` — the same value the game
resolves — so the lowest foreground layer cannot drift between the gym and the
game**).

## Blocked-drop stick and discard is shared core (parent AH-0MW0UAQ23005AC9L)

A drop that the six-slot collection gate refuses is **not** a per-gym
behaviour and **not a divergence**: it sticks to the ship for
`BLOCKED_DROP_STICK_SECONDS` (1.5 s), is then thrown in a random direction at
`BLOCKED_DROP_THROW_SPEED` (400 px/s) and is destroyed when it reaches a
screen edge, while a slot freeing inside the window collects it normally and
cancels the throw (producer Q3a). The stick is explicit and never depends on
the Magnet power-up (producer Q2a), and the thrown drop is cosmetic — it
applies no effect and is no longer collectable once launched.

The rule lives **once**, in the pure stepper
`src/scenes/core/blockedDropDiscard.ts` (with both constants in
`src/core/constants.ts`), and is advanced from the shared
`CombatCoreScene._advanceDropLifecycles` template method. All eight drop
consumers (`PlayScene`, `GymFormationScene` and its subclasses,
`GymPowerUpsUtility`, `GymPowerUpsCombat`, `GymLevel`, `GymWeapons`,
`GymWeaponLeveling`, `GymPowerUpLeveling`) inherit it through that shared
step, so no row above records a divergence for it. See
[`docs/Game Design Document.md`](./Game%20Design%20Document.md) §4.4 and the
shared drop layer paragraph in [`README.md`](../README.md).

Pinned by `src/scenes/core/blockedDropDiscard.test.ts` (the pure stepper) and
`src/scenes/core/blockedDropDiscard.parity.test.ts` (every consumer boots the
real scene and observes the same stick → throw → edge retirement).

## Life-adaptive Extra Life weight and the guaranteed mini-boss drop

Two Extra Life rules (AH-0MW8178ZR0090CNY) are shared core, not divergences:

- **Life-adaptive weight.** The Extra Life **weight** in the per-kill pool is
  multiplied by `extraLifeAdaptiveBase ** max(0, runStartingLives − lives)`
  (`src/core/livesScaling.ts`), applied through the shared `drawNextDrop` seam
  in `src/scenes/core/dropLayer.ts`. `PlayScene` runs the real run lives;
  formation gyms have no run lives, so they consume the same curve at the
  deterministic `3`-life `1×` baseline. No row above records a divergence.
- **Guaranteed mini-boss drop.** Every mini-boss defeat spawns exactly one
  `extra_life` field pickup at/near the death position, in addition to the
  wheel reward, through `src/scenes/core/miniBossDrops.ts` — consumed by both
  `PlayScene` (`_damageMiniBoss`) and `GymMiniBoss` (EXPLODE / DAMAGE / a
  bullet kill). It is a field pickup, never a wheel wedge.

Pinned by `src/core/livesScaling.test.ts`, `src/scenes/core/dropLayer.test.ts`
(the seeded distribution curve), `src/scenes/PlayScene.test.ts` and
`src/scenes/gym/GymMiniBoss.test.ts`.

## Shared near-miss (graze) band (AH-0MX5BJWVE008B7W1; retained from AH-0MWL7ORK8007LXJI)

The **near-miss** rule — the graze band, once-per-hostile credit with
hysteresis — lives **once** in the pure `src/core/graze.ts` (`GrazeTracker`,
`resolveGrazeZone`, `grazeRadiusFor`, one `DEFAULT_GRAZE_TUNABLES` record).
The player-facing danger multiplier (tiers, decay, spark fan, pitch cue, HUD
tacho and the rounded-half-up score multiplier) has been **removed**; the rule
survives only as a promo-recording signal (fed to the recorded action-intensity
series `nearMisses` field) and never affects score, HUD or audio.

`src/scenes/core/CombatCoreScene.ts` owns exactly one `GrazeTracker` per run
(reset in `resetRunState`) and `src/scenes/core/CombatScene.ts` feeds it from
**one** pass, `_resolveGrazePass`, at the end of the shared `_handleCollisions`
pipeline — after the hit passes, so a hostile that hit the player never counts
as a near miss. That pass credits enemy bullets and enemy bodies alike
(asteroids and lane traffic included, because they kill on contact) and
dispatches **nothing** to the player. Every combat scene inherits it, so a gym
and the game run the same code and **no gym may define a second near-miss
rule** — the repo-wide duplicate-body guard
(`src/scenes/core/CombatScene.equivalence.test.ts`, `EPIC_SHARED_HELPERS` /
`EPIC_SHARED_METHODS`) fails if one does.

**Evidence:** `src/scenes/core/graze.parity.test.ts` drives `PlayScene` and
`GymFodderEnemies` with the same parked enemy bullets and asserts the identical
near-miss count (plus a deterministic two-run trace), so the formation gym's
detection demonstrably runs through the game's own code path. A near miss never
changes score, proven in the same file.

## Shared hazard motion model (AH-0MWLUIOH9001XBJ3)

The demo bot's predictive hazard handling is shared `src/ai/` code, not a
scene behaviour: `PlayScene`'s attract/demo run and the bot-tuning gym
(`GymBotTuning`) fly the same `createCompetentBotBrain` / governor pair, so the
class-shaped motion model, its per-class horizon scale and the
`hazardMotionModelEnabled` toggle resolve identically in both. The gym only
**edits** the knobs — one toggle plus one `hazardClassHorizonScale.<class>`
slider per movement class in `src/ai/tuningFields.ts`, applied live by
`GymBotTuning` and carried in `src/data/bot-tuning.json`; it owns no predictor
copy.

| Layer | Shared seam (game + bot-tuning gym + evaluation harness) |
|---|---|
| Bot-side class map | `resolveEnemyMovementClass` (`src/ai/framework/enemyMovementClass.ts`) — a frozen mirror of the CSV `movementClass` column, guarded in both directions by `enemyMovementClass.test.ts` |
| Trajectory definition | `advanceHazardMotion` (`src/ai/framework/hazardMotionModel.ts`) — the one per-class stepper |
| Prediction | `predictMinimumSeparation` — the one sampled threat test every consumer (`evaluateDirection`, `hazardThreatensPlayer`, the `engage` kiting gate) calls |
| Knobs + live tuning | `hazardMotionModelEnabled`, `hazardClassHorizonScale.*` in `COMPETENT_BOT_TUNABLES` / `src/ai/tuningFields.ts`, applied live by `GymBotTuning`, bundled in `src/data/bot-tuning.json` |
| Eval harness | The arena's opt-in `movingHostiles` mode advances live bodies through the **same** `advanceHazardMotion`, so a harness profile cannot describe a trajectory the predictor does not (an unknown class throws) |

No row above records a divergence for the model: it is shared AI code, and a
gym that flies the bot inherits it. The only permitted difference is a
**disabled** feature — a gym that does not run the bot never evaluates it.

**The disabled path is exact.** With `hazardMotionModelEnabled` off — and for
an unknown movement class or a zero-velocity hazard — the predictor reproduces
the pre-existing constant-velocity/positional behaviour bit-for-bit on the
configured horizon, and the per-class sliders are inert. The gym exercises that
control arm exactly as the game does, through the same tunables.

Pinned by `src/ai/framework/hazardMotionModel.test.ts` (the single
`advanceHazardMotion` seam, the unknown-class throw and the disabled-path
bit-for-bit equality), `src/ai/eval/arena.test.ts` (the arena's live bodies run
the shared stepper), `src/ai/tuningFields.test.ts` (the knobs are registered
with descriptions and bounds) and `src/scenes/gym/GymBotTuning.test.ts` (the
gym applies them live).

## Shared weapon-aware engagement standoff (AH-0MXLUFS5T001G8DJ)

The competent bot's engage standoff is derived from the ship's active weapon
loadout in shared `src/ai/` code, not a scene behaviour:
`weaponAwareStandoff` (`src/ai/framework/competent/behaviours.ts`) closes the
bot to a distance that covers as much of the loadout as possible (the
coverage-count rule, ties toward the longer reach), clamped to
`engagementRange` or the content profile's override, so short-range guns
contribute fire instead of only the longest weapon. The per-weapon reaches
arrive through the shared snapshot seam (`BotPlayer.weaponReaches`, from
`Player.getWeaponReaches()`); the rule is documented in
[section 9.22](./BOT_FRAMEWORK.md#922-weapon-aware-engagement-distance-ah-0mxlufs5t001g8dj)
of `docs/BOT_FRAMEWORK.md`.

`PlayScene`'s demo run and the bot-tuning gym (`GymBotTuning`) fly the same
`createCompetentBotBrain` / governor pair, so the standoff resolves
identically in both. The gym only **edits** the knob — the
`weaponAwareEngagementEnabled` toggle in `src/ai/tuningFields.ts`, applied
live by `GymBotTuning` and bundled in `src/data/bot-tuning.json`; it owns no
second standoff rule. The weapon gyms (`GymWeaponTuning`, `GymWeapons`,
`GymWeaponLeveling`) are player-flown and run no competent-bot code, so the
standoff rule never runs there — absence of the bot is not a divergence.

No row above records a divergence for the standoff: it is shared AI code, and
a gym that flies the bot inherits it. The only permitted difference is a
**disabled** feature — `weaponAwareEngagementEnabled` off, a single-weapon
loadout or a snapshot without `weaponReaches` reproduces the fixed max-reach
standoff exactly.

Pinned by `src/ai/framework/competent/behaviours.test.ts` (the coverage-count
rule, the clamp and the degenerate cases), `src/ai/botSnapshot.test.ts` (the
seam and its omission) and
`src/scenes/core/gymParityDocs.test.ts` (this section and the rows below).

## Elite (anomaly) parity (AH-0MWU6673N008FO1D)

An elite is **not** a new entity: the game elevates one planned spawn of an
ordinary archetype with its one bounded behaviour and bonus hit points
(`EliteSpawnModifiers`, resolved by `planEliteSpawn` and applied in
`PlayScene._spawnEnemy`). The formation gym mirrors that shape through the same
shared seam: the `elite` panel selector (or `init({ elite })` launch data)
elevates exactly **one** spawn — slot 0 — and every other spawn stays ordinary.
The elevated spawn keeps its ordinary slot, factory construction and
wormhole-transit destination (`resolveSpawnTransitTarget`), so only the elite
modifiers differ.

| Behaviour | Gym scenario | Shared seam (game + `GymFodderEnemies`) | Game reference |
|---|---|---|---|
| `splitter` | `GymFodderEnemies` → `elite` = `splitter`; kill the elevated spawn with player bullets | `applyEliteDeathBehaviour` decides the two-child spawn (at the wreck) and seeds the shared outward burst (`startEliteSplitBurst`/`stepEliteSplitBurst`, applied by the gym's positioning pass); the scene seam spawns each ordinary child through `createEnemyFromConfig` + `registerDynamicEntity` | `PlayScene.spawnEliteSplitChild` |
| `reinforced` | `GymFodderEnemies` → `elite` = `reinforced`; read the elevated spawn's field | `eliteForceFieldBonus` (via `eliteForceFieldHits` in the game, `gymEliteForceFieldHits` over this gym's direct-hits base here) composes the extra hit onto the shared `enemyForceFieldHits`/shipped bubble layer | `PlayScene._spawnEnemy` → `eliteForceFieldHits` |
| `volatile` | `GymFodderEnemies` → `elite` = `volatile`; kill the elevated spawn | `applyEliteDeathBehaviour` owns the radial fan; the scene seam creates each shot through the shared cached-texture bullet path (`createBullet`) in the live enemy-bullet list | `PlayScene.spawnEliteVolatileBullet` |

- **One spawn, not one archetype.** The game leaves an elite-capable
  archetype's ordinary spawns neutral; the gym does the same — the elevation is
  a scenario flag on one slot, never a property of the selected config.
- **Splitter children escape the wreck (AH-0MWZERK75006FD3B).** On the lethal
  blow, *before the hull is hidden* (the shared pre-destruction seam
  `CombatCoreScene.onEnemyBeforeDestroyed`, called from the entity's own
  `destroySelf()`), the two children appear within a few pixels of the wreck and
  leave on the deterministic mirrored outward burst the shared dispatcher seeded.
  The gym's per-frame positioning pass and the game's `PlayScene._moveEnemies`
  apply the **same** `stepEliteSplitBurst` offset to the slot they already
  derive, so the escape cannot diverge; the burst settles to rest and the
  children then move exactly like any ordinary spawn (no immunity window).
- **Eligibility is the shared rule.** An uncounted hazard
  (`asteroid`/`lane-traffic`/`centipede`/ghost/strike keys) is never elevated; the
  Centipede gym option (a shared chain, not a CSV config) is neutral too.
- **Bonus hit points** come from the archetype's authored `eliteBonusHp` cell,
  applied by the shared `eliteBonusHealth` inside the factory — the gym does
  not invent a bonus.
- **Rewards/announcement stay game-side.** The elite's guaranteed drop,
  mineral bump, distinct death cue and opening announcement are `PlayScene`
  reward/presentation behaviour (`src/core/eliteReward.ts`,
  `src/waves/eliteAnnounce.ts`); the gym is a combat scenario and owns no
  second copy.

Pinned by `src/scenes/gym/GymFodderEnemies.elite.test.ts` (each behaviour
through the shared seam, the slot-0-only elevation, the shared transit call and
the uncounted-hazard exclusion) and the repo-wide duplicate-body guard
(`src/scenes/core/CombatScene.equivalence.test.ts`).

## Shared boss pulse-wave seam (AH-0MX35D7AI006ZMUA)

The opt-in lethal pulse wave is a **single shared seam**: the geometry lives in
`Boss.shouldPulseWaveHitPlayer` (`src/entities/Boss.ts`) and the collision is
applied once in the shared `CombatScene._advanceBoss` boss tick
(`src/scenes/core/CombatScene.ts`), so `PlayScene` and every gym that runs the
shared tick — `GymBoss`, `GymMiniBoss` and the formation gyms — consume the
same code. No scene defines its own ring collision.

The **capability is opt-in per boss design** (`BossConfig.pulseWave`, default
`{ spawn: true, harmful: false }`). This is a recorded **config** difference,
not a code divergence:

- **Current Central AI boss (`PlayScene`)** — `pulseWave: { spawn: false }`:
  suppresses the visual-only ring; Phase-3 aimed shots unchanged.
- **Gym `pulse` designs (`GymBoss` / `GymMiniBoss`, current mini-bosses)** —
  default config: the harmless ring still renders (no collision damage).

A future boss enables the lethal capability with `pulseWave: { harmful: true }`
on the same shared seam, and the game and every gym gain the bounded,
one-hit-per-wave ring-front damage automatically. The ring render/lifecycle
(single live wave, constant-stroke, fade-out) is unchanged from
`AH-0MW80W5ER005E884`.

## Formation movement components (AH-0MXCF2UUN005QUAQ)

Enemy formation motion is a swappable `MovementComponent` registered with the
one `ENEMY_MOVEMENT_REGISTRY` (`src/scenes/core/enemyMovement.ts`). The seam
sits **below every scene**: a scene spawns through the shared
`createEnemyFromConfig` factory, the entity class registers with the shared
singleton, and `BaseEnemy.applyFormationPosition` is the only body that steps
it. No scene touches the registry and none constructs one, so the game and
every gym that spawns a component-wired archetype (Phaser `phaser-orbit`,
Swarm `swarm-cluster-drift`, Diver `diver-state-machine`) run the same motion
code — parity by construction. (The Scout's motion is the shared **free**
`diagonal-run` movement path and the Tank's is the shared **free**
`vertical-patrol` path; `scout-wiggle` and `tank-hold-move` stay registered
for an explicit `movementId`. The Phaser keeps `phaser-orbit` and layers the
shared **free** `circular-orbit` path on top; the Swarm keeps
`swarm-cluster-drift` and layers the shared **free** `spiral` path on top; the
net-new **Swooper** rides the shared movement path alone — its unique
**tethered** `swoop` excursion returning to its slot — and registers no
movement component; the net-new **SineWaver** likewise rides the shared
movement path alone — its unique **free** `diagonal-wave` shape — and
registers no movement component; the net-new **Looper** likewise rides the
shared movement path alone — its unique **tethered** figure-eight `loop` — and
registers no movement component; the classic `march` block keeps its shared
**tethered** grid-stepping descent in `marchFormation.ts`;
AH-0MYAIN24X003UT2E, AH-0MYAIN2NK006E2X0, AH-0MYAIN1MD008QCAT.)

| Scene | Registry consumption path | Verdict |
|-------|---------------------------|---------|
| PlayScene | shared `createEnemyFromConfig` factory → archetype entity → `ENEMY_MOVEMENT_REGISTRY` | `parity` |
| GymFormationScene (and every subclass that spawns a config-driven archetype: `GymFodderEnemies`, `GymPerformance`, `GymAsteroidStress`, `GymMinerals`) | inherited formation spawn / shared `createEnemyFromConfig` factory → the same singleton; a gym whose only enemies are documented exceptions (`GymMinerals` — `Asteroid`) then runs that exception's own seam | `parity` |
| GymBoss | shared `createEnemyFromConfig` factory for its phase-minion wave → the same singleton | `parity` |
| GymLevel / GymBotTuning | shared `createEnemyFromConfig` factory for every campaign wave → the same singleton (`GymBotTuning` inherits the spawn path) | `parity` |
| GymMiniBoss | `MiniBoss`'s shared minion planner/factory → the same singleton | `parity` |
| GymPowerUpsCombat | shared `createEnemyFromConfig` factory for its Scout threats → the same singleton | `parity` |
| GymRechargeTuning | shared `createEnemyFromConfig` factory; its enemies are `Raider`s, a documented exception that computes its patrol through `scenes/core/raiderPatrol.ts` — no registry entry, no divergent copy | `parity` |
| GymCentipede | `Centipede` chain segments, a documented exception (`scenes/core/centipedeChain.ts`) — no registry entry, no divergent copy | `parity` |
| GymSwooper | shared `createEnemyFromConfig` factory; its `Swooper` enemies ride the shared movement path alone — the tethered `swoop` excursion — and register no movement component | `parity` |
| GymSineWaver | shared `createEnemyFromConfig` factory; its `SineWaver` enemies ride the shared movement path alone — the free `diagonal-wave` shape — and register no movement component | `parity` |
| GymLooper | shared `createEnemyFromConfig` factory; its `Looper` enemies ride the shared movement path alone — the tethered figure-eight `loop` — and register no movement component | `parity` |

Enforced by `src/entities/movementComponentSurvey.test.ts`: the registry is
constructed exactly once, `ENEMY_MOVEMENT_REGISTRY` has one production
consumer (`BaseEnemy`), no production scene constructs a wired archetype
directly (the factory is the only spawn path), and the class survey matches
the intentional-exception table in
[`docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §2.8](./ENEMY_DESIGN_AND_IMPLEMENTATION.md#28-formation-movement-components-ah-0mxcf2q1f0054ncu-survey-ah-0mxcf2uun005quaq).
The swap-in/swap-out behaviour of every component is pinned on a live enemy in
`src/entities/enemyMovementWiring.test.ts`.

## Shared movement-path seam (AH-0MXCE29Y80029ADH)

The formation-layer **movement-path vocabulary** lives once, pure and seeded,
in [`src/scenes/core/movementPaths.ts`](../src/scenes/core/movementPaths.ts)
(AH-0MXCE29Y80029ADH, epics AH-0MXBYRJ1G005YWRW and AH-0MYA3O5SQ00179KN). It
holds six legacy **tethered** paths — `weave`, `swoop`, `loop`, `strafe`,
`bounce` and `slot-swap` — plus five **free** structural shapes —
`diagonal-run`, `vertical-patrol`, `spiral`, `circular-orbit` and
`diagonal-wave`. `MOVEMENT_PATH_ANCHOR_MODE` publishes each path's `free` or
`tethered` classification.

**Free vs tethered anchoring.** Every in-scope archetype owns one unique
shape. A **free** run (`isFreeMovementPathRun`) anchors at the entity's spawn
base: the scene drops the shared `driftX` slide for it and it never returns
to a formation slot. A **tethered** run (or no path) uses the live formation
base (`startX + driftX` or the live march state) and returns exactly to its
slot. The one shared `resolveMovementPathBase` helper resolves the base (into
the caller's scratch, allocation-free) and `advanceMovementPath` applies the
offset; `BaseEnemy` owns the per-entity run (`movementPathRun`), seeded once
from the entity's existing seeded `rng`, so the same seed replays identically.
The eighth archetype, the classic **march** block, layers no per-entity path:
its unique shape is the **tethered** grid-stepping descent of
`src/scenes/core/marchFormation.ts` (`MARCH_PATH_ID = 'march'`,
`MARCH_ANCHOR_MODE = 'tethered'`).

**Consumers — the same code in the game and every gym.** Each scene's
positioning loop resolves the anchor base and adds
`advanceMovementPath(entity.movementPathRun, dt)`:

- **Scout** — free `diagonal-run` (120 px/s at π/4 in a ±120 px × ±80 px
  travelling box);
- **Tank** — free `vertical-patrol` (48 px vertical amplitude at 2 rad/s);
- **Phaser** — free `circular-orbit` (40 px radius at 4 rad/s) layered on the
  retained `phaser-orbit` ring;
- **Swarm** — free `spiral` (8–32 px winding radius at 8 rad/s) layered on the
  retained `swarm-cluster-drift` cluster weave;
- **Sine Waver** — free `diagonal-wave` (120 px/s at π/7 plus an 18 px
  perpendicular weave at 6 rad/s);
- **Swooper** — tethered `swoop` (2.2 s idle gap, 1.1 s arc, 90 px lateral /
  36 px vertical peaks, seeded mirrored side) returning exactly to its slot;
- **Looper** — tethered `loop` (continuous 2.6 s figure-eight, 64 px lateral
  radius and `radiusY = 48` ±24 px vertical) returning exactly to its slot;
- **march** — tethered grid-stepping descent (`MARCH_PATH_ID`).

All of them trace the same paths in the game and every gym through the seam
below.

| Scene | Consumption path | Verdict |
|-------|------------------|---------|
| PlayScene | `_moveEnemies` → `resolveMovementPathBase` + `advanceMovementPath(entity.movementPathRun, dt)` | `parity` |
| GymFormationScene (and every subclass: `GymFodderEnemies`, `GymPerformance`, `GymAsteroidStress`, `GymLooper`, `GymSineWaver`, `GymSwooper`, …) | `tick` positioning loop → the same `resolveMovementPathBase` + `advanceMovementPath(entity.movementPathRun, wdt)` | `parity` |
| GymLevel / GymBotTuning | `_moveEnemies` → the same `resolveMovementPathBase` + `advanceMovementPath(entity.movementPathRun, dt)` (`GymBotTuning` inherits it) | `parity` |
| GymPerformance | `tick` → the same shared free/tethered positioning for its `tank`, `swarm`, `phaser` members; its `march` members keep the shared tethered grid-stepping descent | `parity` |

**Per-archetype record (upgraded + net-new + march).** Every in-scope
archetype's unique shape, mode and the gym scene(s) that exercise it through
the seam:

| Archetype | Unique shape (mode) | Gym scene(s) |
|-----------|---------------------|--------------|
| Scout (upgraded, free) | `diagonal-run` | `GymLevel` / `GymBotTuning`, `GymFodderEnemies`, `GymPowerUpsCombat` |
| Tank (upgraded, free) | `vertical-patrol` | `GymLevel` / `GymBotTuning`, `GymFodderEnemies`, `GymPerformance` |
| Phaser (upgraded, free) | `circular-orbit` on the retained orbital ring | `GymLevel` / `GymBotTuning`, `GymFodderEnemies`, `GymPerformance` |
| Swarm (upgraded, free) | `spiral` on the retained cluster drift | `GymLevel` / `GymBotTuning`, `GymFodderEnemies`, `GymPerformance` |
| Swooper (net-new, tethered) | `swoop` | `GymSwooper` (dedicated), `GymFodderEnemies` |
| Sine Waver (net-new, free) | `diagonal-wave` | `GymSineWaver` (dedicated), `GymFodderEnemies` |
| Looper (net-new, tethered) | `loop` | `GymLooper` (dedicated), `GymFodderEnemies` |
| march (classic, tethered) | grid-stepping descent (`MARCH_PATH_ID`) | `GymLevel` / `GymBotTuning`, `GymPerformance` |

No matrix row above records a divergence for movement paths: this is **shared
core, not a scene divergence**. An entity with no path has `movementPathRun ===
undefined`, for which `advanceMovementPath` returns the frozen `ZERO_PATH_OFFSET`
— the entity stays exactly on the drift base and the hot loop allocates
nothing per frame.

**Automated guards.** `src/scenes/core/movementPaths.test.ts` pins the
six-path legacy vocabulary, each path's pure geometry (`stepWeave`,
`stepSwoop`, `stepLoop`, `stepStrafe`, `stepBounce`, `stepSlotSwap`), seeded
determinism and the allocation-free run stepper.
`src/scenes/core/movementPaths.structural.test.ts` pins the five structural
shapes (`stepDiagonalRun`, `stepVerticalPatrol`, `stepSpiral`,
`stepCircularOrbit`, `stepDiagonalWave`), bounds and free/tethered metadata.
`src/entities/enemyMovementWiring.test.ts` pins the eight-archetype
eight-unique-path roster and the free/tethered classification.
`src/scenes/core/CombatScene.equivalence.test.ts` registers the path helpers
in `EPIC_SHARED_HELPERS` (the duplicate-body guard) and proves, with a real
`PlayScene` and `GymLevel`, that a seam-driven path differs from plain
`driftX` identically in the game and the gym. The §2.9 documentation guard
lives in `src/scenes/core/gymParityDocs.test.ts`; the roster docs guard lives
in `src/movementPathRosterDocs.test.ts`.

## Shared bullet movement components (AH-0MXC4421N000KJ76)

A projectile's path is a shared `MovementComponent`
([`src/scenes/core/bulletMovement.ts`](../src/scenes/core/bulletMovement.ts),
`BULLET_MOVEMENT_REGISTRY`), the same pure seeded contract enemy movement
uses (§ Formation movement components). The one shared lifecycle
`advanceWrappingBullets` in
[`src/scenes/core/bulletLifecycle.ts`](../src/scenes/core/bulletLifecycle.ts)
steps the bullet's component (`constant` by default, seeded from `vx`/`vy`;
`weave`/`sine` when configured) and applies the unchanged four-edge wrap,
final-20 % fade and lifetime expiry; player bullet advancement also runs
through the `constant` component in `PlayerBullet.advance`. Every scene
already consumes that one lifecycle, so a patterned bullet traces the same
path in the game and every gym by construction:

| Scene | Consumption path | Verdict |
|-------|------------------|---------|
| PlayScene | `_advanceBullets` → `advanceWrappingBullets(...)` (enemy bullets); `advancePlayerBullets(...)` (player bullets) | `parity` |
| GymFormationScene (and subclasses `GymFodderEnemies`, `GymMinerals`, `GymPerformance`, `GymSineWaver`, `GymSwooper`, …) | `tick` → the same `advanceWrappingBullets(...)` / `advancePlayerBullets(...)` | `parity` |
| GymWeapons | `_advancePlayerBullets` → the same `advancePlayerBullets(...)` | `parity` |
| GymPowerUpsCombat | `_advanceEnemyBullets` → the same `advanceWrappingBullets(...)` | `parity` |
| GymLevel / GymBotTuning | `_advanceEnemyBullets` / player advance → the same shared helpers (`GymBotTuning` inherits them) | `parity` |

Shipped patterns: SineWaver fires seeded `sine` shots and Swooper fires seeded
`weave` shots through the shared Scout fire seam; every other enemy bullet
identity keeps the default `constant` straight line (no rng draw added). The
config field `bulletMovement` on any enemy (`BaseEnemyConfig` and the
archetype config types) selects any registered pattern, and `BulletMovementHandle`
travels on the bullet's `movement` field.

**Automated guards.** `src/scenes/core/bulletMovement.test.ts` (registry,
`constant` bit-identity, seeded determinism, arena-crossing proof, wrap/fade/
expiry preservation, game↔gym path identity) and
`src/entities/bulletMovementWiring.test.ts` (SineWaver/Swooper defaults, config
override, straight shooters unchanged); `src/scenes/core/bulletLifecycle.test.ts`
keeps the shared wrap/fade/lifetime and hot-loop budget guards green.

## Shared per-frame projectile behaviour seam (AH-0MXCCKH9S0061NC7)

Homing (seeking missiles), armed proximity hazards (mines) and telegraphed
beams run through the one shared `advanceWrappingBullets` lifecycle, never a
scene loop. A bullet carries an optional `behaviour` handle from
[`src/scenes/core/bulletBehaviour.ts`](../src/scenes/core/bulletBehaviour.ts);
the lifecycle steps it before integration with the **target** it is passed, so
every enemy-bullet scene passes its live player position as the sixth argument:

| Scene | Target passed | Verdict |
|-------|---------------|---------|
| PlayScene | `_advanceBullets` → `this.player` | `parity` |
| GymFormationScene (and all formation gym subclasses) | `_advanceEnemyBullets` → `this.player` | `parity` |
| GymPowerUpsCombat | `_advanceEnemyBullets` → `this.player` | `parity` |
| GymLevel / GymBotTuning | `_advanceEnemyBullets` → `this.player` | `parity` |
| GymRechargeTuning | `_advanceEnemyBullets` → `this.player` | `parity` |

Straight bullets (no behaviour, or an explicit `straight`) keep the
byte-identical fast path (four-edge wrap, expiry, fade, Chrono resolver). The
caps `MAX_BEHAVIOUR_PROJECTILES = 64` and `MAX_BEHAVIOUR_STEPS_PER_FRAME = 64`
bound the work; the stationary telegraphed beam hazard is
`src/scenes/core/enemyBeamHazard.ts` (borrowing the same beam behaviour timing,
damage-once per activation, no wrap), consumed by the shipped `laser` weapon
(AH-0MXCCKJD8007AVNT).

**Minefield detonation (AH-0MXCCKHYY004C4PR).** The shipped `minefield`
weapon's armed, proximity-triggered mine is **detonated once** by the shared
`CombatScene._handleCollisions` enemy-bullet-vs-player pass: Force Field
defuses a triggered mine for one charge (with the shared reflect flash/cue),
otherwise the shared impact flash/cue and `_hitPlayer()` run (invulnerability
respected). Unarmed/untriggered mines stay harmless and live. Because the
branch lives in the inherited collision pass and the mines are fired through
the one `fireForEnemy` dispatcher (`diver` row `weaponId: minefield`),
`PlayScene` and every formation gym (including `GymFodderEnemies`'s Diver
route) run identical mine code with no scene-local copy — pinned by
`src/entities/__tests__/minefieldWeapon.test.ts`,
`src/scenes/core/CombatScene.test.ts`, `src/scenes/PlayScene.test.ts` and
`src/scenes/gym/GymFodderEnemies.test.ts`.

**Seeker homing (AH-0MXCCKIO3004O9HA).** The shipped `seeker` weapon's
bounded-turn homing missile is fired through the one `fireForEnemy` dispatcher
(`raider` row `weaponId: seeker`, gated to the Raider's committed attack run)
and stepped by the inherited `advanceWrappingBullets(..., this.player)` call in
`CombatScene`/`GymFormationScene` — the homing heading logic itself lives once
in `src/scenes/core/bulletBehaviour.ts` and is applied by
`src/scenes/core/bulletLifecycle.ts`. Because no scene owns homing logic,
`PlayScene` and every formation gym (including `GymFodderEnemies`'s Raider
route) steer and resolve the seeker identically — pinned by
`src/entities/__tests__/seekerWeapon.test.ts`, `src/entities/Raider.test.ts`,
`src/scenes/PlayScene.test.ts` and `src/scenes/gym/GymFodderEnemies.test.ts`.

**Laser beam hazard (AH-0MXCCKJD8007AVNT).** The shipped `laser` weapon
(`phaser` row `weaponId: laser`) spawns a station-keeping marker bullet carrying
the shared `enemyBeamHazard` handle through the one `fireForEnemy` dispatcher.
The hazard clock (2000 ms charge tell → 700 ms bounded live window → expiry) is
stepped by the inherited `advanceWrappingBullets(..., this.player)` lifecycle;
a beam never wraps; the shared `CombatScene._handleCollisions` pass skips
player-bullet interception of beams and consumes the hazard's **damage-once**
hit only after 0.4 s of continuous contact (`BEAM_CONTACT_DAMAGE_MS`; the beam
is not reflected by Force Field and invulnerability is respected); the shared
weapon layer caps charging/live beams at 3 per arena
(`MAX_CONCURRENT_LASER_BEAMS`, deterministic deferral) and draws the tell as a
high-contrast lane band for the 12 px beam (16 px hit-corridor half-width)
that flashes at an accelerating rate from every 0.5 s and grows from 4 px to
the lethal width;
the beam source tracks the firing enemy's live position while its destination
endpoint stays fixed at the aim point locked at activation, and
`src/vfx/enemyLaserBeam.ts` renders that lane band and the violet column
from the same hazard geometry through the bullet's shared `redraw` hook.
Because no scene owns beam logic, `PlayScene` and every formation gym
(including `GymFodderEnemies`'s Phaser route) run the identical laser — pinned
by `src/entities/__tests__/laserWeapon.test.ts`,
`src/vfx/enemyLaserBeam.test.ts`, `src/scenes/PlayScene.test.ts` and
`src/scenes/gym/GymFodderEnemies.test.ts`.

**Automated guards.** `bulletBehaviour.test.ts`, `enemyBeamHazard.test.ts`, the
behaviour-path budget/allocation guard in `bulletLifecycle.test.ts`, and the
target-wiring guard in `src/scenes/core/CombatScene.equivalence.test.ts`.

## Shared enemy-weapon layer (parent AH-0MXBYUK0W004CJVD)

Enemy firing behaviour is **one shared, registry-backed layer**, never an
archetype-owned firing body or scene-local loop. The registry
`ENEMY_WEAPON_REGISTRY` in
[`src/entities/enemyWeapons.ts`](../src/entities/enemyWeapons.ts) maps every
registered id (`none`, `aimed`, `spread`, `radial`, `radial-bullets`,
`coordinated`, plus the net-new `minefield`, `seeker` and `laser`) to exactly
one definition owning cadence, telegraph, projectile construction, visual
identity, SFX hooks and per-frame behaviour. An archetype selects its weapon
through the data-driven `weaponId` column in
[`src/data/enemy-configs.csv`](../src/data/enemy-configs.csv); the shared
dispatcher [`src/entities/enemyFire.ts`](../src/entities/enemyFire.ts) resolves
it for every consumer, and unknown/custom ids fall back safely to `aimed`.

| Shipped surface | Consumption path | Verdict |
|---|---|---|
| PlayScene | `_advanceBullets` → shared `advanceWrappingBullets(..., this.player)`; firing through the shared `fireForEnemy` dispatcher; shared `CombatScene._handleCollisions` detonation/beam pass | parity |
| GymFormationScene (and every formation subclass, including GymFodderEnemies, GymPerformance, GymLevel) | the same `fireForEnemy` dispatcher, the same `advanceWrappingBullets(..., this.player)` lifecycle and the inherited `CombatScene._handleCollisions` pass | parity |
| GymPowerUpsCombat / GymRechargeTuning | the same dispatcher and inherited enemy-bullet lifecycle | parity |

The three net-new weapons are shared behaviour, not scene copies:

- **minefield** (AH-0MXCCKHYY004C4PR): armed proximity mines deploy through the
  `minefield` definition and detonate in the inherited
  `CombatScene._handleCollisions` branch (Force Field defuses one charge;
  invulnerability is respected); unarmed/untriggered mines stay harmless. The
  Diver's CSV row selects it, and any archetype can.
- **seeker** (AH-0MXCCKIO3004O9HA): the bounded-turn homing missile is fired
  through the `seeker` definition and steered by the shared homing behaviour in
  `bulletBehaviour` / `bulletLifecycle`; the Raider's CSV row selects it and
  the homing step requires no scene code.
- **laser** (AH-0MXCCKJD8007AVNT): the Phaser's CSV row selects the telegraphed
  beam weapon; the shared `enemyBeamHazard` handle, `bulletLifecycle` clock and
  inherited `_handleCollisions` damage-once branch resolve it (2000 ms
  flashing, growing tell, 700 ms live window with a 0.4 s contact dwell, 12 px
  beam / 16 px corridor half-width, 3-beam per-arena cap in the shared weapon
  layer, tracking source with a fixed destination — AH-0MYA3MBTV005QEY3), and
  `src/vfx/enemyLaserBeam.ts` renders the
  high-contrast lane-band charge tell and violet column from the hazard
  geometry.

**Existing-weapon variety pass (AH-0MXCCKK16008EMUC)** stays on the same seam:
Scout's accelerating pellet (`accelerate` bullet movement component, 60 px/s²
up to 170 px/s), Tank's rotating radial ring (`RADIAL_RING_ROTATION_STEP_RAD =
π/8` per volley) and Swarm's staggered coordinated fan (`COORDINATED_STAGGER_MS`
= 2 × 16th-note lattice steps) are weapon-definition behaviour consumed by
`PlayScene` and every gym through `fireForEnemy`. Every enemy `fireInterval`
(on the CSV, the registered weapon definitions and the entity default
constants) sits on the shared 16th-note lattice (187.5 ms at 80 BPM), enforced
by `src/data/enemyCadenceLattice.test.ts`.

**Gym weapon-mix selector (AH-0MXCCKLDJ005BXJE).** `GymFodderEnemies` exposes the
in-panel `weapon` `<select>` (`ENEMY_WEAPON_SELECT_ID`) whose options come from
`ENEMY_WEAPON_REGISTRY`; the choice is a session-only `weaponIdOverride`
argument to the shared `fireForEnemy`/`collectEnemyFire` dispatcher (never
written to the CSV), so the gym demonstrates the same definitions the game
resolves from config. It adds no gym-local weapon table, construction or
cadence rule.

**Guards.** `src/entities/__tests__/enemyWeaponLayer.test.ts`,
`src/entities/__tests__/enemyWeaponDelegation.test.ts`,
`src/entities/__tests__/enemyFireRegression.test.ts`,
`src/entities/__tests__/minefieldWeapon.test.ts`,
`src/entities/__tests__/seekerWeapon.test.ts`,
`src/entities/__tests__/laserWeapon.test.ts`,
`src/entities/__tests__/enemyVarietyPass.test.ts`,
`src/scenes/gym/GymFodderEnemies.weaponMix.test.ts`,
`src/data/enemyCadenceLattice.test.ts` and the repo-wide duplicate-body guard
in `src/scenes/core/CombatScene.equivalence.test.ts` keep the layer shared and
the beat-grid invariant green. Documentation contract guards live in
`src/weaponVarietyDocs.test.ts` and `src/entities/enemyWeaponDocs.test.ts`.

## Weapon category model parity (F1–F6, parent AH-0MXEIDMD40018VSV)

The three drawn weapon categories (`rapid`, `long`, `area` — **5/5/5**) and the
`exempt` set (`cannon`, `rear_guard`, `broadside`) are **authored data** on the
one parsed catalogue (`src/data/weapons.csv` → `src/utils/weapons.ts`), so the
game and every gym read the same category for every weapon; no scene carries a
category table of its own. The two new **area** weapons (**Quake**, A4,
`onFire` ring through the shared `spawnAoeEffectVfx` seam; **Depth Charge**,
A5, `onRandom` pair through the shared `onAoeRandomFired` seam) run the same
shared AOE dispatch and VFX in `PlayScene`, `GymWeapons` and
`GymWeaponLeveling` (the generic weapon gyms that enable the whole catalogue).

The **75 % one-from-each-category** hold-full guarantee lives once in the
shared strategy `src/powerups/categoryDraw.ts`, consumed by
`src/powerups/choice.ts` and therefore by every hold-full launcher
(`PlayScene.openMineralChoice`, `GymFormationScene.openMineralChoice`,
`GymWeaponLeveling.openMineralChoice`, `GymPowerUpLeveling.openMineralChoice`).
The 25 % legacy draw, the 1.35× owned-upgrade weighting, the six-slot gate and
the field-drop path are unchanged in the same shared code, so no gym diverges.

Guards: `src/data/weaponCategoryBalance.test.ts` (5/5/5 counts + exempt set),
`src/audio/weaponCategoryRegister.test.ts` (rhythm ordering + SFX register
mapping), `src/powerups/__tests__/categoryDraw.test.ts` (75 % guarantee and
weighting), `src/scenes/core/choicePool.parity.test.ts` (shared policy import
boundary) and `src/scenes/core/CombatScene.equivalence.test.ts` (no per-scene
copy).

## Full-suite validation & parity sign-off (F8, AH-0MXF0LT4P0070QIJ)

The F8 validation gate for parent AH-0MXEIDMD40018VSV was signed off on
2026-12-18 against `dev` at `7d7a91e83` (F7 documentation update, the last
epic child). The full project suite was run fresh through the test skill
(`run_tests.py --scope full --no-cache`): **634 test files, 14,643 tests,
all passing, zero failures and zero skips** (720 s wall time). This includes
every parity and balance guard listed above — `CombatScene.equivalence.test.ts`
and `choicePool.parity.test.ts` (duplicate-body/parity guards on the shared
category and choice code), `weaponCategoryBalance.test.ts`,
`categoryDraw.test.ts` and `weaponCategoryRegister.test.ts` (category counts,
75 % guarantee and rhythm/SFX register), plus the existing balance guards
(output trim, amplitude tiers and the on-grid invariant). Gym↔game parity
holds across the epic's changes; no divergence was introduced or retained.

## Gym drop placement clears the pickup bubble (AH-0MWRUY23U0079IUG)

Placement and collection read the **same** radius. The shared collection gate
(`collectOverlappingDrops` → `dropCollectRadius(size, scale)` in
`src/scenes/core/dropLayer.ts`) collects a drop as soon as the ship hull
touches its visible aura bubble, so a gym that places a drop clear of only the
*bare icon* radius (`POWER_UP_DROP_SIZE` = 16 px) leaves the 16–22.4 px annulus
instantly collectible at full scale — the drop is picked up as its grow
animation matures, with no intentional approach.

Both gym placement surfaces therefore pass
`dropBubbleRadius(POWER_UP_DROP_SIZE)` (22.4 px) as the context `dropRadius`:
`GymFormationScene._powerUpPlacementContext()` and
`GymLevel._supplyPlacementContext()`. `PlayScene` needs no change — its drops
spawn at the kill site and never go through `RandomAvoidingPlacement`.

Pinned by `src/scenes/gym/dropPlacementClearance.test.ts` (the placement
clearance is ≥ `dropCollectRadius(POWER_UP_DROP_SIZE, 1)` on both surfaces).
No divergence row: this is a gym-only surface corrected to match the shared
radius.

## Shared death-blast radius clear (AH-0MYBO3S4K002Y7GG)

The **death-blast radius clear** — the unabsorbed life-loss explosion that
clears the area around the ship — lives **once** in the shared combat core:
`CombatScene._applyPlayerDeathBlast(x, y)` (`src/scenes/core/CombatScene.ts`).
It destroys every ordinary enemy whose centre lies within
`PLAYER_DEATH_CLEAR_RADIUS` through the standard kill seam
(`damageEnemyViaAoe` → `finaliseEnemyKill`, so wave/score accounting runs
exactly once), clears every enemy bullet in the same radius through the shared
`CombatCoreScene._clearEnemyBulletsInRange` helper, and damages a boss /
mini-boss through `onAoeHitsBoss` instead of instant-killing it. The radius is
the exported constant `PLAYER_DEATH_CLEAR_RADIUS = GAME_HEIGHT / 6` (**90 px**
at the 540 px design height, `src/core/constants.ts`), so the clear scales with
the playfield and no scene hard-codes a number. Player-facing description:
[GDD §7.2 player-death juice](./Game%20Design%20Document.md#72-visual-style).

**Consumers — one implementation, every surface that can lose a life near
enemies:**

- **The game** — `PlayScene._loseLife` calls the helper directly after the
  composed death juice (`src/scenes/PlayScene.ts`).
- **Every enemy-spawning gym**, through the shared
  `CombatScene.applyPlayerHit` hit lifecycle they inherit: the generic
  `GymFormationScene` base and its subclasses `GymAsteroidStress`, `GymBoss`,
  `GymCentipede`, `GymFodderEnemies`, `GymLooper`, `GymMinerals`,
  `GymMiniBoss`, `GymPerformance`, `GymSineWaver`, `GymSwooper`; `GymLevel`
  (and `GymBotTuning`, which inherits its spawn seam); `GymPowerUpsCombat`
  (scout threats); `GymRechargeTuning` (raider groups). Threat-free gyms
  (`GymWeapons`, `GymRhythm`, `GymPowerUpsUtility`, `GymPowerUpLeveling`,
  `GymWeaponLeveling`, `GymWeaponTuning`, `GymPlayer`'s obstacle course, the
  read-only screens) inherit the same helper but have no enemies to clear.

A shield-absorbed hit never fires the blast (absorption returns before the
life-loss path), and player bullets are never touched — pinned by
`src/scenes/core/CombatScene.test.ts` (radius derivation, in/out-of-radius
kills, bullet clear, boss hook, shield exemption).

**Evidence:** `src/scenes/core/CombatScene.equivalence.test.ts` boots the game
(`PlayScene`) and a formation gym side by side, places the same enemies and
enemy bullets around one death point, and asserts both surfaces destroy the
same in-radius enemies and clear the same in-radius bullets — so the gym's
clear demonstrably runs through the game's own code path. **No matrix row
changes:** the helper is shared core code consumed by inheritance, and no gym
owns a second death-blast rule (the repo-wide duplicate-body guard in
`src/scenes/core/CombatScene.equivalence.test.ts` fails if one appears).

## Combat-music variation parity (AH-0MY90LTJU0041AMM)

Driving variation is the **shared** combat-music path, never a scene-local one.
The seeded arrangement timeline — the density tiers, layer trims, phrase rests
and the legitimately recombined layer targets — is built once by the shared
`CombatMusicDriver` (`src/scenes/core/combatMusicDriver.ts`), from the §6.3
parameters and live action-intensity sample the shared core publishes. The
scheduler itself lives in the audio layer
(`src/audio/music/variationScheduler.ts`); the player applies each bar at its
bar boundary on the shared beat clock
(`src/audio/music/musicPlayer.ts`).

| | |
|---|---|
| Sweep item | AH-0MY90LTJU0041AMM (parent AH-0MY8V8FZ7008YN1G) |
| Seam | `CombatMusicDriver` (`src/scenes/core/combatMusicDriver.ts`) — variation scheduling, the seeded window and its adoption on the player |
| Shared hooks | `CombatCoreScene.notifyWaveStartForMusic` / `tickCombatMusic` / `publishCombatMusicParameters` (`src/scenes/core/CombatCoreScene.ts`) |
| Consumers | `PlayScene` (`src/scenes/PlayScene.ts`) and every gym — the `GymFormationScene` base (`src/scenes/gym/core/GymFormationScene.ts`) plus its subclasses and the standalone `GymLevel` |
| Default wave duration | `DEFAULT_WAVE_DURATION_SECONDS` = the shipped `WAVE_TIME_LIMIT_SECONDS` (30 s), `src/scenes/core/musicParameters.ts` |
| Guards | `src/scenes/combatMusicVariation.parity.test.ts` (structural + behavioural parity), `src/scenes/core/CombatScene.equivalence.test.ts` (the repo-wide duplicate-body guard entry), `src/scenes/core/gymParityDocs.test.ts` (this section) |

| Surface | Enabled object | Spawn seam | Shared start-of-wave/combat code | Verdict | Evidence |
|---|---|---|---|---|---|
| `CombatMusicDriver` (every scene) | the seeded variation timeline (built once) | n/a — no entity spawn | yes — inherited shared core tick | `parity` | One driver builds the window from the published §6.3 parameters; no scene under `src/scenes/` schedules or derives variation (`src/scenes/combatMusicVariation.parity.test.ts`, `CombatScene.equivalence.test.ts`). |

**What the gyms inherit.** Every gym runs the identical variation path by
inheritance: `GymFormationScene._spawnFormation` calls the shared
`notifyWaveStartForMusic` hook (the same call `PlayScene.spawnWave` makes) and
the inherited tick calls the shared `tickCombatMusic`. The gyms run **no wave
timer of their own**, so they use the documented shared default `waveProgress`
derivation — elapsed time since the shared wave-start stamp on the shared beat
clock ÷ the documented default wave duration
(`defaultWaveElapsedSeconds` / `DEFAULT_WAVE_DURATION_SECONDS` in
`src/scenes/core/musicParameters.ts`), pinned by
`src/scenes/core/musicParameters.test.ts`. `PlayScene` narrows the same hook
with its live wave timer and delegates back to the shared default outside it,
so there is one derivation path, not a second one — pinned by
`src/scenes/combatMusicVariation.parity.test.ts`.

**Behavioural parity.** `src/scenes/combatMusicVariation.parity.test.ts` boots
the game (`PlayScene`) and a formation gym (`GymSineWaver`) side by side, drives
both scenes' shared-core drivers with the same seed and the same synthetic
parameter sequence, and asserts identically recorded arrangement timelines,
identically adopted arrangement windows and identical applied bar records
(bar boundary times, held/rest flags and applied gain targets). Two runs of the
same seed and sequence yield an identical timeline
(`src/scenes/core/combatMusicVariation.test.ts`). **No matrix row changes:**
no gym owns a second variation rule, and the repo-wide duplicate-body guard
fails if one appears.

## Maintenance contract

- A row's **verdict** must be exactly one of `parity`,
  `intentional divergence` or `divergence to fix`; the guard enforces it.
- Every row's **reason / evidence** cell must name a file or document section;
  the guard enforces a reference.
- A new production `Gym*.ts` scene under `src/scenes/gym/` without a row fails
  `src/scenes/core/gymParityDocs.test.ts`, so this matrix cannot rot.
- A Git merge-conflict marker (`<<<<<<<`, `=======`, `>>>>>>>`) committed to
  this file fails `src/scenes/core/gymParityDocs.test.ts`, so a bad merge is
  caught by the suite instead of by a reader.
- Fixes never adapt `PlayScene` to a gym. A divergence is closed by making the
  gym consume shared code (and registering any new seam in the duplicate-body
  guard).
