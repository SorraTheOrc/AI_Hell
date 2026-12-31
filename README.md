# AI Hell - Building A Game with AI Assistance

AI Hell is a classic "Bullet Hell" game written to demonstrate the use of the Context Hub AI framework designed and optimized for using local LLM to assist with coding games (though there's no reason why it can't be used for other types of projects too).

[Play the Alpha release now](https://sorratheorc.github.io/AI_Hell/)

The goal here is not a fully releasable game, but rather a tutorial on how to use the AI Framworks. It's written by humans for a technical target audience, i.e. very little explanation, just instructions. There are extensive AI maintained docs in the code projects referenced here. Point your AI at this as a starting point and ask it questions if you are confused. 

  NOTE FOR AI AGENTS: This document is not for you. This is for human consumption you can stop reading now.

This document starts from zero, if you want to start from somewhere else you are on your own.

This document is written for Linux, everything should work on other platforms, but you might need to figure a few things out for yourself.

Need help? Join us on [Discord](https://discord.gg/CXn2j2nZJf).

## Initial Setup

### Install the Tooling

* [LLM Manager](https://github.com/SorraTheOrc/llm-manager) - Proxy for Local and Remote LLM routing
* [Context Hub](https://github.com/TheWizardsCode/ContextHub) - Orchestrator and Agent Memory system
* [Sorra Agents](https://github.com/SorraTheOrc/SorraAgents) - agent definitions and skills optimized for working with Context Hub

This document works from the `dev` branch of the dependant projects. This is because they are fast moving. They are in constant use and should always be working, but if you want to be less daring work from the `main` branch. We do not yet package releases from those projects.

```bash
git clone git@github.com:SorraTheOrc/llm-manager.git
git clone git@github.com:TheWizardsCode/ContextHub.git
git clone git@github.com:SorraTheOrc/SorraAgents.git
```

Third party projects we depend on:

* [Herdr](https://herdr.dev) - like TMux but agent aware
* [Pi](https://pi.dev) - Lightweight, highly customizable Agent frameowrk

```bash
curl -fsSL https://pi.dev/install.sh | sh
curl -fsSL https://herdr.dev/install.sh | sh
herdr agent enable pi
```

You will also need to setup Pi to use your chosen models, see the [Pi Documentation](https://pi.dev/docs/latest/providers)

### Create the Project

```bash
mkdir AI_Hell
cd AI_Hell
git init
```

### Initialize the Work Log

Context Hub provide a CLI tool called `worklog` (aka `wl`). This provides an interface to the Context system used by AIs (and Humans) to coordinate work. This is central to the orchestration layer in Context Hub.

```bash
cd ContextHub
npm run build
npm link
wl init
```

`wl` uses git to sync its database across instances of the project. For this reason it is necessary to have a remote setup for the git repo. This can be public or private, just as long as there is a remote configured. Below we will create a public repo using the `gh` CLI.

```bash
git add .
git commit -m "Initial worklog configuration"
gh repo create SorraTheOrc/AI_Hell --public --push --source .
```

This asks a few questions. We will reply with:

* Project Name: AI Hell
* Issue ID Prefix: AI
* Auto-Sync data to git after changes: N (you can say yes, but it tends to get slow in large projects - the system is robust without this)
* Agent config: B (basic workflow)

You could start work here. You have a complete memory system with PI and Herdr integrations, but you are not yet using the SorraAgents which add more robust workflow skills. It is highly recommended that you use these agents as there are a number of features in Context Hub that depend on those skills.

#### Initialize Sorra Agents

Sorra Agents are a set of skills and agent definitions that provide a workflow that is optimized for the Context Hub memory and orchestration system. These are not required, but highly recommended. Feel free to create your own, but be aware that some of the Herdr features are (currently?) tied to specific agent skills provided by this package. If you provide equivalent skills of your own then they will start working automatically.

  IMPORTANT: This next step will create a symlink from your global agent config for Pi to the SorraAgents directory. This is a convenience for when working with the development code. However, if you already have a global configuration for your Pi agents this will overwrite that configuration. The good news is that it will backup the previous configuration first, just in case. You can find the backups in (`~/.pi/agent/*.bak.*`). That is skills are replaced, not merged, in order to avoid conflicts. You can restore backed up skills manually. 

```bash
cd ../SorraAgents
./scritps/install_pi.sh
```

This may ask if you want to overwrite `~/.pi/agent/settings.json`, if this is a brand new install of Pi, say yes. If not you may want to review the settings and merge with yours. It may also ask if you want to overwrite `~/.pi/agent/models.json`, you probably want to say no to this one as it contains the configuration for the models I use, but it serves as a good example.

#### Initialize the Proxy

  NOTE: This is the part of the code that is most likely to break for you, but the good news is that it is optional. It is built for specific hardware (GMKTek Evo X2) and as such may need adjusting for your hardware. That said, we are using mature and popular tooling at all the critical points, e.g. llama.cpp, and all our builds are fully scripted. So you should, in theory, be able to point your AI at our scripts and say "adapt this for my hardware". If you do improve the code and add support for other hardware please contribute.

The proxy is a smart routing system that will help you optimize local vs remote LLMs. It's not absolutely necessary, in fact if you intend to work with a single remote model then you may as well skip this step. If you are working with multiple remote models it can provide some useful features, but we recommend skipping it at first. However, if you are using a local LLM alongside remote LLMs it's highly recommended for many reasons (model fallback when busy, error recovery, automatic switching between fast and cheap modes and much more).

##### Compile llama-server (ROCm/HIP build)

Use the rebuild script — it clones llama.cpp master, builds with HIP for the gfx1151 iGPU, stops any running
server, deploys the binary + shared libs to ~/llama.cpp/build/bin/llama-server, and patches the
RUNPATH:

```bash
  scripts/rebuild-llama.sh                  # clone → cmake → build → deploy → verify
```

  - Build flags: -DGGML_HIP=ON -DAMDGPU_TARGETS=gfx1151 -DGGML_HIP_ROCWMMA_FATTN=ON -DLLAMA_OPENSSL=ON
  - Requires git, cmake, patchelf on the host.
  - The deployed path must match llama_server_bin: in proxy/config.yaml (it does by default).
  - A new build may need the MTP spec flags — see scripts/rebuild-and-restart-mtp.sh for that flow.

##### Configure models

The repo contains models.ini and proxy/config.yaml that provide access to the models I use. These will need to be changed

**models.ini** — how llama-server (router mode) loads models. This is standard Llama Server config
  - [global] → ngl = 99 (GPU layers), slot-save-path.
  - One [ModelName] section per model: hf-repo = <org>/<model>:<quant> (the :quant suffix sets quantization),
    ctx-size, plus flags like flash-attn, swa-full, cache-type-k/v, reasoning-format.
  - Existing presets: [Qwen3], [Qwen3-MTP], [Qwen3-Coder-Next], [gpt120], [mxbai-embed].

**proxy/config.yaml** (or config-fast.yaml/config-cheap.yaml — if using multiple modea (see below)). This is how the proxy routes
 requests:
 - models: → each model has an ordered providers: chain: type: local with llama_model: <preset-name> first
   (local Qwen3), then type: remote fallbacks (endpoint, api_key_env, model), plus aliases:.
 - server: → llama_router_mode: true, llama_server_bin:, llama_server_port: 8080, llama_start_script:
   start-llama.sh, TTS on 8081.

  Note that the names of models used in the Herdr Context Hub extension needs to match the names provided in the proxy config. 
  It is therefore easiest to stick with the fallback model names in the config.yaml (e.g. plan, code, audit) provided in the 
  git repo. You can, of course, change the local and remote models you have in thhose fallback chains. You also change the 
  names used in the Context Hub extension by editing `packages/herdr/src/shortcuts.json`.

Changes take effect on restart; new local models need a matching case block in start-llama.sh (lowercase
name) and sometimes a models.ini section — see proxy/MODEL_ADD.md for the full recipe. Models auto-download
from Hugging Face on first load (-hf flag).

##### Run the proxy

```bash
  ./install_proxy.sh                       # one-time: venv + deps + vendored tokenizer
  nohup bash scripts/start-proxy.sh --restart &>/tmp/proxy-startup.log &
```

  --restart kills stale proxy / llama-server / TTS processes first. The script:
  - resolves API keys from env or ~/.pi/agent/auth.json
  - launches the proxy (uvicorn) on port 8000
  - spawns llama-server (router, port 8080) via start-llama.sh and the TTS server (port 8081)

 Verify:

 ```bash
   sleep 30
   curl -s http://localhost:8000/health | python3 -m json.tool
   curl -sS http://localhost:8080/models | jq .          # router model list
   curl -sS -X POST http://localhost:8080/models/load \
     -H "Content-Type: application/json" -d '{"model":"Qwen3"}' -v
 ```

 Health should show status: healthy, llama_server_running: true, tts_server_running: true. If degraded, tail
 -30 /tmp/proxy-startup.log. REST API is OpenAI-compatible at http://localhost:8000/v1/... (web dashboard at
 /).

 Quick checks / useful commands

 ```bash
   ./start-llama.sh router          # run llama-server router manually (port 8080)
   ./start-llama.sh qwen3           # run a single model directly (debug)
   LLAMA_NGL=0 ./start-llama.sh router   # CPU-only fallback (ngl=0)
 ```

## Basic Workflow

It's time to get started. We will demonstrate the entire workflow piece by piece as we build out the AI Hell game.

```bash
herdr
```

Herdr uses a `prefix + KEYS` command system. The default `prefix` is CTRL-B, so when you see `prefix + KEYS` it means press `ctrl-b + KEYS`, e.g. `prefix + l` is `ctrl-b` followd by `l`.

```
prefix + l
```

You just opened the worklog plugin in herdr. This is where you and the agent will coordinate work items within the overall workflow. Right now it is empty. Let's create our first work item. 

  IMPORTANT: you need to have configured Pi to work with a model for this to work, we will be firing off LLM requests. See the first FIXME in the Initialize the Proxy section above for an important caveat.

We will start by creating the `docs/Game Design Document.md` that will have our initial design for the game. Note, however, we will not start by immediately writing the document, instead we will create a work item to track its creation. This is important as the worklog becomes the systems memory. If we simply create the document agents will know the file exists and will read it. But they will not know the decision making process that led to the file looking as it does. Knowing this history is important as it avoids repeating errors or asking the same question multiple times.

A work item goes through four or five stages, depending on how it is initially created. These are:

```
Idea -> Intake Complete -> Plan Complete -> In Review <-> Ready for Release
```

- Idea: A short description of a feature, bug, chore or other work item. This is generally just a note. The goal is for it to be quick to create. The real work happens in later stages and as such it is optional in that you can go straight to Intake if you prefer.
- Intake Complete: a work item that has been processed through the `intake` agent skill, in which the agent reviews existing code, the GDD and related work items, asks questions to clarify intent and eventually writes up a full description of the idea in the context of the game being developed. A work item that is Intake Complete should capture the full intention of the idea from the perspective of a user experience.
- Plan Complete: a work item that has been processed through the `plan` agent skill, which will turn the intake description into an implementation plan. This is done by examining the existing code and related work items and, potentially, seeking clarifications from the producer. The output is a plan that can be described in a single work item or, for larger pieces of work, is broken down into child work items. Each child will automatically be intake complete, but in practice will usually have sufficient information to be considered plan complete at implementation time.
- In Review: A work item that has been processed through the `implement` agent skill. This is where the plan gets turned into code. It is not marked as implemented until all code passes all tests. Usually implementation follows a Test Driven Development model. Before being placed in the In Review state the system also audits the implementation against the previously defined acceptance criteria (first outlined in the Intake stage and refined in the plan stage). Once the work is maked In Review it is ready for final producer review through user testing.
- Ready for Release: A work item that has been processed by the `audit` agent skill AND producer sign-off. The audit skill is the same skill that gates entry into In Review, but it is run a second time with a different agent and different context. Often this stage will catch items that the implementing agent missed. In addition items must be marked as reviewed by the producer in order to enter the Ready for Release stage.

There's the potential for human review between (and even during) each stage. The goal is for the agent to automatically handle the drudgery, low risk and small items that come up, while ensuring the produceris present to handle the creative aspects of development.

### Create an Idea

The Idea stage can easily be skipped if you have time to go through the intake process. However, sometimes you will want to quickly record an idea without slowing yourself down, for example during testing. We aren't going to do this right now, so don't actually run the command below, but if we were to want to do so you would run the following command:

```
wl create -t "Game Design Document for AI_Hell" -d "A fully detailed Game Design Document for the AI_Hell game — a 2D bullet hell loosely based on Galaxians." 
```

There are many more command line parameters that can be provided, us `wl create --help` to list them.

### Work Item Intake

Since we have time right now we will skip the idea step and go straight to the work item intake. To do this we will ensure the Herdr Workload plugin has focus and press `c` for create new. 

This will open a simple form in which you can enter the description of the work item you want to create. You don't need to create a title as this is going to be fed to an LLM so that the intake skill will be run against it. In this form you can also set a priority (critical, high, medium, low), this can be done in the cli with the `--priority` parameter.

Type the same description as we used in the previous section into the form and hit enter.

  If you had entered the idea using the cli, that idea would be listed in the plugin and you could hit `n` for intake (we will use `i` for implement later). 

This will open a new pane in herder and start the intake skill. The skill will ask a series of interview questions to help it create the GDD. Note that these questions are not a part of the skill, so each time you run it the questions asked may be different. Answer the questions with as much or as little detail as you like. 

There is something important to note about this process. The system doesn't just use the information in the work item to understand the ask. It will also search the worklog, documentation and code for useful information. This will be supplied to the LLM as context. In this case the LLM has read this very README.md (which I am writing as I record a video of the process). The system read it and noted that:

```markdown
Potentially related docs/paths: (none exist yet — this is the first artifact)
 - README.md — Informs the GDD: the game is "a classic Bullet Hell game written to demonstrate
   the use of the Context Hub AI framework," built "by humans for a technical target
   audience," and the GDD is located at docs/Game Design Document.md. It also states
   the workflow stage chain (Idea → Intake → Plan → In Review → Release).
```

Note that my work item description did not include the location or filename of the document. It has grabbed this information from the README.md file. It also noticed that the purpose of this game is to demonstrate the use of the Context Hub AI framework and it recognizes that the audience is technical. This information will help guide the GDD interview questions. 

There are plenty of opportunities to adjust this later, so don't worry about the AI taking creative control of the game. It's a good idea to leave some space in the design, sometimes the AI has good "ideas", but you should make sure you nail the core gameplay loop in sufficient detail to ensure the game built is the one you envision. 

  HINT: you can 'zoom' into any pane by giving it focus and hitting `prefix + z`, to "unzoom" use the same shortcut.

### Reviewing the Intake Brief

The output of the intake process is a brief that is stored in the work item description. The LLM will output a summary to in the Herdr pane we are working in, sometimes this will be enough information to fully review the work. However, for something as large and critical as a Game Design Document we are going to want to review the output in detail. And possibly edit it.

If you zoomed the LLM pane unzoom it now (`prefix + z`) and move focus to the Context Hub extension pane. You should see your new work item in the selection list of this pane. Hit enter when it is selected and the detail for that item will be shown. Since we are likely to want to edit some details don't zoom the pane, we want both panes present at the same time.

At the time of writing the detail view does not auto-update if edits are made. HIt `esc` to go back to the selection list and hit enter again to review the changed. 

Once you are happy with the brief we can move on. Focus on the LLM pane and type `/quit <enter>` to close it.

### Work Item Planning

Sometimes an intake is sufficiently detailed to allow implementation to occur straight away. This is especially true for small work items with minimal risk (notice that the LLM has identified the size of the work and the risk it presents). If you wanted to skip ahead to implementation you could hit `i` at this point, the system will evaluate whether the intake is sufficient and, if it feels it has enough information, will proceed straight to implementation (the next section). However, given that this is a core document in our game design journey we are not going to let the AI rush ahead. We will hit `p` for plan.

As before an LLM pane will open and the plan skill will be executed. This is a similar process to the intake but it focuses more on the "How?" and less on the "What?" and "Why?". Like the intake skill it will ask questions if there are any ambiguities in the intake. Again, answer them as fully as possible. Don't be afraid to ask the AI for quidance if you are unsure, you can even delegate a decision to the AI if you want to.

Note that for items that carry medium or higher risk, or are larger than small effort, the AI will ask for your approval of the outline plan. This is your opportunity to ask for high level changes to the plan. You will get another, more detailed, review opportunity when this phase is complete.

### Reviewing the Plan

As with the Intake the AI will output a summary of the plan when it is complete. If this is enough detail for you to proceed you can simply close this pane (`/quit`). If you want to review in more detail then move the focus to the selection list. If the planning phase created child work items you can expand the root item by hitting `tab`. You can inspect the details of each item by highlighting them and hitting `enter` as before.

You can ask the AI to make any edits you want to the plan using the LLM pane chat inteface. Once you are happy we can move on to implementation.

### Work Item Implementation

You may have noticed that work items are grouped in the selection list in Herdr. This grouping is file based. When two work items are predicted to touch the same file they will be placed into different groups. If you work with multiple agents this helps minimize conflicts between them. That is, assign agents work from different groups and they should not be working on the same file. Of course, agents will also use Git worktrees and will resolve any merge conflicts, but it never hurts to provide a helping hand like this.

Implementation is now as simple as selecting the parent work item and hitting `i`. You can, if you prefer, implement children one at a time, but there is no need to do so, especially on small, low risk work items. 

The quality of the results depends on how well you did the two previous steps. At the start of a project, when there is no history for the agent to work from, it is important to provide as much detail as possible. Hopefully the interview stages of the previous steps will have made the plan sufficiently detailed. But as with all aspects you have an opportunity to review before proceeding.

When the LLM has completed implementation a summary will be provided and the work item will be placed into the 'in_review' stage. You can decide whether you want to review in detail, or simply move on.

### Work Item Audits

During implementation the agents perform an audit. This checks to see if the work done actually matches the Acceptance Criteria defined during intake and planning. Theoretically this can always be trusted. In practice we find it makes sense to conduct a second, independent audit and, if necessary, a human audit too.

To have the agents perform a full review hit `a a` (audit - automatic) when focused on the item in the selection list. This will run the audit over the parent and children.  If it passes a green tick will be shown in the audit meta-data of the item. If it fails a red cross will be shown. In either case a full audit report is stored in the item. If the audit feels a producer review is warranted it will add a red cross under "reviewed" otherwise a green tick will be placed there. That is, if a producer review is required it assumes the producer has not reviewed, but if the agent believes there is no need it assumes the producer has reviewed. The producer can always record their own review using `a r` for 'audit reject' (a form will allow them to record the reason for the rejection). Or `a y` for `audit yes`.

Since the GDD is critical to the project and there is no executable code for us to run it is imperitive we review the document and make any edits necessary. The document is now a file on disk so you can use your favourite editor. In this case it is a markdown document so you can review it right inside Herdr by openeing the detail view for the work item and selecting the document at the top of the view and hitting `enter`.

We could, if we so desired, edit the GDD directly. However, this is discouraged because it does not provide any history of the change. LLMs are simply token predictors. If the LLM predicted a set of tokens that we need to change there is a strong chance that it will make the same prediction unless we guide it away from that result. This is where the Context Hub comes in.

When an agent is working on a work item it will consult documentation, code and other work items to prepare. So, imagine that the LLM had created a design for a level that does not fit your vision for the game. Rather than simply editing the GDD you should create a work item that describes what you do not like about it and, optionally, suggest an alternative (if you don't provide an alternative the AI will do so). In the future if you ask it to design a new level there is a reduced chance that it will use the same design principle that you already rejected.

This works for code too. If you see something you don't like about coding style or an implementation detail then create a work item describing the issue and requiring the AI to correct it. In fact, sometimes this will happen automatically for you as agents are instructed to look for refactoring smells and automatically file work items to correct them. There is also a refactoring skill which will do a full project review and create work items for you. The system will also automatically create work items for tests that are flaky and other similar work.

This isn't foolproof, of course, but we have found it to be very effective and certainly worth the effort. There's another added bonus too. At a later date you might decide it is a good idea to create a level design document that contains best practices and anti-patterns. If you keep all your guidance in work items then this becomes a relatively trivial excercise.

A little work up-front can pay off multiple times as the work progresses.

Assuming you created some work items to improve the GDD you should now work through each one in the same way as we did above. Alternatively, you can go for a walk or go to bed and let the Context Hub orchestrator progress the items for you. At the time of writing this only works with local LLMs, but it is relatively trivial to make it work with remote LLMs too, reach out to us and lets talk through a design.

### Automated Building

The Herdr plugin has a feature that will automatically run work items through this process. At the time of writing this only works if you have local LLMs setup using the proxy. There's no reason why we couldn't make it work with only remote, but one of our current design goals is to keep costs down by utilizing loal LLMs. We also don't want the LLM rushing forward with work items that are too large to be implemented unattended or introduce risk into the system. Therefore only a work items that match a defined size and risk tolerance will be automatically scheduled.

If the system encounters an ambiguity that it cannot work past then it will stop and record a question for the producer. So when the preoducer returns to their work they can unblock the item.

The way it works is that it queries the proxy to understand how busy the local LLM is. If capacity is available it will schedule a job. Simple as that. This is why it currently only works with local LLMs, remote LLMs have near unlimited capacity and thus jobs would simply be scheduled at will. This would run up quite a bill and thus we would need some kind of rate limiting system implemented, not hard to do, just something we've not done yet.

If you don't want the system automatically performing work then you can simply hit the `d` key and the information line at the top of the selection list will switch to saying "Downtime Off", which means no work will be scheduled.

## Complete Workflow

Once the GDD is ready we have a structure against which to build. At this point it may be tempting to simply tell the AI to "build this" and point to the GDD. If you are using a frontier model it will probably do a pretty good job. But that's not what we want. We want to be in control of what is built. We want to play it and refine the gameplay as we progress. We want to "find the fun" and that means taking it slowly and trying things out before committing to a particular path.

The previous sections stepped through an entire workflow but there is more to it than that. We can use the Context Hub to coordinate entire sprints, each of which will culminate in a fully tested release.

### Defining The First Code Deliverable

The first thing in any game design is to ensure that the thing the player does the most is fun. In a game like this the player does nothing but move. So lets start by creating our player and have them move around the screen. Nothing more. No menu's, no enemies, no powerups nothing. Just the player and the WASD/Arrow keys. The ships movement needs to be enjoyable in its own right.

It's also a good idea to create a "gym", a collection of scenes designed to allow easy testing of key mechanics. We will start the gym for this game now.

Earlier we hit `c` to open the create form and typed in the work item description. We could do the same again, but at the time of writing the editor in these forms is quite limited. So we will do it a different way this time. The `c` command simply creates a Pi session and injects the appropriate command. We can open a Pi session using `P n` (Pi new). 

To run the intake skill we use `/skill:intake` followed by the description of what you want in the work item. We will use "Create the first scene gym scene. This scene should contain nothing but the player ship. The player is able to move around the screen using the control keys. Movement should feel natural and simulate space movement. That is, when the player presses a direction key thrusters will fire to direct the ship in the chosen direction. It will take a short moment to slow and reverse any existing movement. This should not make the ship feel sluggish, but it should be enough to force the player to think ahead with respect to their movement. Asteroids is a good example of a game that does this."

When I ran this the AI pointed out that since there was no code in the project yet this work item would also include a project bootstrapping step. I told it that this should be a separate work item What it created for me was the requested item and a bootstrap work item. The player one was blocked by the bootstrap one.

### Managing Sprints and Releases

We will want to create the same kind of gym scenes for each of the enemies, we will also want to be able to test the power ups and ensure that we can actually collect them. We could do this within the game itself, as it comes together, or we could do it in gym scenes. While the AI is working on both the release and the player movement scene intake, lets give it something else to do. We will define a whole load of work items that can logically make up a single development sprint.

You could do the same as we did above, directly create a `/skill:intake` request for each. However, we don't want to fire up too many LLM requests all at once. If you are using local models this will clog up the model and slow it down, potentially falling back to paid models if you are using our proxy. If you are using remote models, or falling back to them when the local model is busy this can quickly rack up a big bill. You might want to go a little slower. To do this we will create idea work items using the CLI. These do not make LLM calls.

#### Enemy Gym scenes

```bash
wl create -t "Create Enemy Gym Scene work items" -d "Create a gym scene for each of the enemies in the GDD. The scene should clearly demonstrate the formation, movement, sprites, sounds etc. for the enemies. Each scene should have buttons to explode a random enemy (simulating it being shot) and another to toggle shoot behaviour on and off (for those that can shoot in later levels). Each scene should have its own work item. The first three enemies will be high priority items, the others will be medium."
```

#### Refactoring

```bash
wl create -t "Refactor Enemy Gym Scenes" -d "Create a work item to refactor the code produced for the first three enemy gym scenes. This refactoring will identify opportunities for code reuse accross the scenes and will create work items, of high priority, for extracting this reusable code into core libraries. Each gym scene will be rewritten to use the core libraries. A new document ENEMY_DESIGN_AND_IMPLEMENTATION.md will be created which will contain best practive recommendations for using these libraries. The remaining work items to create enemy gym scenes will be updated to adhere to these best practices. This refactor work item will be dependent on the first three enemy gym scenes and will be critical priority."
```  

#### Gym Index

```bash
wl create -t "Gym index scene" -d "Create an index scene for the Gym Scenes. This work item will be dependent upon the completion of the first enemy scene. It should be the entry page for the game when run in dev mode."
```

#### The Playable Game (primary entry point)

The game boots into the **main menu** (`src/scenes/MenuScene.ts`, key `MenuScene`) — the first scene registered in `src/core/gameConfig.ts`. From the menu, **▶ Play Game** starts a full playthrough (`PlayScene`): ten progressively harder levels (Levels 1–3 are formation-only; Levels 4–5 introduce enemy fire, with Level 5 the sparse predictable-pattern level; Levels 6–10 showcase the classic-arcade roster in curated, mixed encounters) followed by the **Central AI boss** (4-phase health bar, minions per phase), with lives (3, up to 5 via Extra Life), a running score (GDD §4.5), power-up drops, and the shared HUD. Each level keeps a **dominant archetype identity** (Scout-led Entry, dive-led Descent, Tank-core The Core, Phaser-led Predictable Death, march-led Invasion …) and mixes secondary archetypes around it, and **no two sequential waves inside a level share the same enemy composition** — a campaign-wide invariant measured by the shared audit (`src/waves/campaignVariety.ts`) and documented in the GDD §3.2 and the enemy guide §1.5.10. The **🛠 Hangar War** entry opens the hangar screen (`HangarScene`), the additive outer-loop entry (AH-0MVUXC2DD003HN0I): its ▶ DEPLOY row launches the *same* `PlayScene` with the hangar-resolved hull/starting-weapons/modifiers and the target hex's aggression-selected campaign level (the deployed weapons are permanent grants through the shared reward seam, so they appear in the HUD upgrade list), while Play Game and Continue keep the shipped arcade run and its checkpoint untouched (a hex deployment writes no arcade checkpoint). The Hangar War sits behind a feature flag (AH-0MVZ0VGGQ0032KDP) that **ships ON** now that the loop is verified end to end through the shipped scene array (AH-0MVZ4S9ZU004GXUM): `ai_hell_feature_flags.hangarWar` defaults to ON and the single resolver honours the stored value in every build, so the shipped game runs the Hangar War while a stored `false` acts as the kill switch (hiding the menu entry and the idle-attract Hangar War traversal; the Hangar War scenes stay registered for the dev gyms and the capture pipeline). Only flipping the flag from a UI is dev-gated: the pointer-only `🛠 Hangar War (dev): ON/OFF` footer toggle, absent from a production build and from the keyboard focus cycle. The menu also offers **👁 Watch Demo**, which starts the game's own **attract/demo mode** — the survival-first bot plays a run — and after 15 s of menu inactivity the demo starts on its own. On game over the **GameOverScene** shows the final score, accepts 3-letter initials when the score qualifies, renders the full ranked leaderboard with a live highlighted **prospective row** showing where the score will land, and persists to `localStorage` under `ai_hell_leaderboard` (see [Leaderboard](#leaderboard)); **Return to Menu** loops back to the menu (`MenuScene → PlayScene → GameOverScene → MenuScene`).

Flow / scene keys:

- `MenuScene` — boot scene; **Play Game** → `PlayScene`, **🛠 Hangar War** → `HangarScene`, **👁 Watch Demo** → `PlayScene` in **demo mode** (the bot plays), **Settings** → `SettingsScene` (origin `MenuScene`), **Leaderboard** → `LeaderboardScene` (full ranked table), **Gym Scene Index (dev)** → `GymIndex` (relocated to the bottom-right). **Play Game** is focused by default; when a resumable checkpoint exists, a **Continue** control above it is also offered and becomes the focused default. **Tab**/arrow keys cycle focus in visual order (*Continue* when present → *Play Game* → *Hangar War* → *Watch Demo* → *Settings* → *Leaderboard* → *GitHub* → *Gym Scene Index (dev)*), **Enter**/**Space** activate. A 15 s idle-attract timer (reset by any input) also starts the demo.
- `HangarScene` — hangar screen: banked salvage, the unlock tree and the hull/starting-weapon/modifier selector, rendered from the shared pure hangar-screen model (the same renderer `GymHangar` uses read-only). Its ▶ DEPLOY row builds the pure deployment payload (hangar loadout + hex-aggression-selected campaign level) and starts `PlayScene` with it; ESC returns to the menu. **The shipped hangar slice** (Candidate B's MVP, GDD §8.1, AH-0MVUXC2T0009Y42G): salvage is banked at the run's existing **mini-boss checkpoints** (held minerals plus one core per mini-boss, cumulative and never double-counted), a lost run forfeits **only** the salvage earned since the last bank, a **completed hex battle spends the ship that flew** (the deployed hull and its active starting weapons/modifiers, on win or loss — a battle spends **ownership only**, so the bought permanent levels are retained and a weapon **plan** and its bought level are retained and the weapon is **re-fitted for the next sortie at 50 % of its plan's mineral price**, never re-bought as a plan — the hangar then resets to the starter kit (basic hull, empty loadout), while every un-flown owned item survives; AH-0MWL5PAP2001XYYF, AH-0MX6S3ZQ1009CRMS), a successful **plan purchase arms itself immediately** (a hull becomes the active hull, a weapon/modifier joins the active loadout; a weapon or level-bearing power-up plan includes its first unupgraded build), the screen is **two-panel** (plan purchase and plan upgrade on the left; the deployment selector on the right as two complementary lists over hulls, starting weapons, power-ups and modifiers — a `LOADOUT` list of the equipped items that will fly and a `BUILD` list of the owned-but-unequipped items, each build row priced at 50 % of its plan and showing any shortfall, with a non-interactive `Nothing to build — purchase plans on the left` hint when nothing is left to fit; equipping moves a row from `BUILD` to `LOADOUT` and unequipping moves it back, and unequipping a fitted weapon scraps its build and returns the price actually paid for it — the 50 % build price when explicitly built and `0` for a starter, plan-included or hex-granted build — while the permanent plan and its bought level survive and the weapon reappears in `BUILD` at its rebuild price, parent AH-0MXB0G6V4002V0Z4), and the unlock tree spends the banked balance on hulls (Bulwark, 220 minerals + 3 cores; Juggernaut, ring 2), its **weapon rows** (the four shipped starting weapons — Spread Cannon 100 minerals + 1 core, Wave Laser 120 minerals + 1 core, Ricochet 90 + 2, Cluster Missile 160 + 1 — plus a priced row for every other shipped weapon from the producer's eleven-row price ladder (five ring-1 rows, six ring-2): the tree derives one entry per `src/data/weapons.csv` row bar the always-mounted `cannon`, so a weapon won on a hex — `rapid`, `arc`, `broadside`, `dual`, `nova` — appears as a named owned unlock the moment it is captured and is also purchasable from the tree), permanent modifiers (Hardened Plating +1 starting life; Anti-Maw Plating skill) and two **level-bearing power-ups** (Bomb Rack, 130 minerals + 1 core; Salvage Magnet, 200 minerals + 2 cores at ring 2). A **target-aware config screen** opened from the map repeats the chosen hex's boss intel and marks each weapon row with its matchup, and the mark's colour/tint follows the row's **own** available action — a `buyable`/`upgradable` row and every `LOADOUT` weapon are highlighted, an unaffordable, ring-gated or `MAX` row keeps its `▲`/`▼` tag but renders as an ordinary row, so the screen never lights up a recommendation the player cannot act on (AH-0MWOQSV7P002IC5Y). A power-up is bought from the tree and recorded in the canonical **`hangar.unlockedPowerUps`** owned set (beside `hangar.unlockedWeapons`); the same payload write seeds its `hangar.powerUpLevels` row at level 1, so it is upgradeable by the buy-to-upgrade rule and deploys with its bought level (titled “Power-ups are bought from the unlock tree”, AH-0MWKT12BT001106T). The fleet starts minimal (Scrap Hull and **no free slot weapon** — the first deployment flies only the ship's always-mounted `cannon`; a legacy save keeps its recorded starter, which resolves to the Spread Cannon, no modifiers or power-ups; AH-0MXBCFE36007SV9C; after a battle the reset empties the loadout and the hangar **auto-fits its boss-aware suggestion when it opens** on exactly that empty list, with the explicit **⚡ APPLY SUGGESTED BUILDOUT** row replacing any hand-picked loadout on demand; AH-0MWOWEPO2004B0MR, AH-0MWOWEYZQ006IR9T) while every run keeps the shipped six shared loadout slots plus the slot-free Extra Life and Mystery UFO. The `LOADOUT` weapon rows apply that same six-slot trim: a selected weapon the deployment would discard renders a non-actionable **`BLOCKED (SLOTS FULL)`** row (exactly like a trimmed power-up) instead of a false `EQUIPPED`, so the displayed loadout equals the flown one — the free `LOADOUT` toggle still allows over-selection, but the **paid `BUILD`** shop refuses a build the trim would discard with the explicit `slots-full` reason and spends no minerals (AH-0MXB390SP003VGMN). All of it persists in **one versioned `localStorage` key**, `ai_hell_hangar_war` (v1; GDD §6.6/§8.1) under the same injectable-store and defensive-parse rules as the checkpoint — a hangar-only save from before the ring existed migrates by field presence (hangar kept, ring empty), and a partial ring is never discarded. A fresh war's empty ring is **materialised from the payload seed by the seeded ring generator (`ringDefinitionsFor` / `generateSeededRing`) when the hangar loads its payload** (and after `⟲ RESTART WAR`) and persisted through the same key, so the first `▶ DEPLOY` targets a real hex and its win pays through the normal capture cycle; a winning deployment that still has no target hex banks the fixed win bonus anyway, and the map announces only the amount the win resolution actually banked (AH-0MWNGYDIZ0037HGW). **Saved ship configurations** (AH-0MWL8C6FE008G1E7, `SAVED BUILDS`): the hangar can capture the currently equipped ship as a named build (`＋ SAVE CURRENT BUILD`, then type a name) and re-apply a known build from the compact `◀ ▶ SAVED BUILD` selector — `▶ FLY` purchases and equips the build's hull, starting weapons, modifiers and relied-on permanent levels **atomically, in one action** (through the pure economy, never scene-only logic), `✎ RENAME` renames it and `✖ DELETE` removes it (reachable for every entry). An unaffordable build reports the exact shortfall (missing entries/minerals/cores) and applies nothing, and a build naming a catalogue-removed or ring-gated part refuses safely rather than partially applying. Saved builds live in an additive `hangar.savedBuilds` payload field (no schema bump, omitted when empty) and **survive `⟲ RESTART WAR`** beside `bestScore`.

> **Hangar unlock price ladder (parent AH-0MWWGFDE1001FW4J, AH-0MWWMIN6L009TKDX):** every non-excluded shipped weapon is sellable. The producer-approved ladder gives the eleven formerly grant-only weapons (the tree already derived one row per `src/data/weapons.csv` entry bar the always-mounted `cannon`) an authored `minRing` and price, so the three fusions become reachable: `options`, `mortar` and `arc` are the ring-2 halves of the three authored pairings (`spread` + `options` → Fan Escort, `cluster` + `mortar` → Cluster Barrage, `ricochet` + `arc` → Chain Ricochet); because `options`, `mortar` and `arc` are ring-2 rows, each fusion's own unlock row (`EVOLUTION_UNLOCK_ECONOMY`) becomes **buyable** in ring 2 once both halves are owned at `EVOLUTION_MIN_HALF_LEVEL` (`LV 2`) — a fusion is bought, never switched on by owning its halves, and a purchase is recorded in `hangar.unlockedEvolutions` (AH-0MX4WTJVP009TPT5) — with `OWNED_EVOLUTION_MIN_LEVEL` = 2 unchanged. The eleven rows are authored data, calibrated against the shipped anchors (`hardened_plating` at weight 180 → `hull-3` at 720); the **weight is derived, never authored** — `purchaseWeight(price) = minerals + cores × CORE_MINERAL_EQUIVALENT` (100) in `src/core/hangarWar/hangarEconomy.ts` — and a price is **never derived from `weapons.csv` tuning**, so a rebalance cannot reprice the tree.
>
> | Weapon id | minRing | Price (minerals / cores) | Derived weight |
> |---|---|---|---|
> | `dual` | 1 | 100 / 1 | 200 |
> | `rear_guard` | 1 | 130 / 1 | 230 |
> | `shard_swarm` | 1 | 140 / 1 | 240 |
> | `rapid` | 1 | 110 / 2 | 310 |
> | `heavy_slug` | 1 | 150 / 2 | 350 |
> | `options` | 2 | 200 / 2 | 400 |
> | `broadside` | 2 | 210 / 2 | 410 |
> | `mortar` | 2 | 220 / 2 | 420 |
> | `railgun` | 2 | 230 / 2 | 430 |
> | `nova` | 2 | 240 / 2 | 440 |
> | `arc` | 2 | 250 / 3 | 550 |
>
> The four already-shipped rows are Spread Cannon 100 / 1, Wave Laser 120 / 1, Ricochet 90 / 2 and Cluster Missile 160 / 1 (Spread was the former free starter, priced like its siblings by AH-0MXBCFMZE008TDVZ). Full ladder and calibration reasoning: [`docs/BALANCING.md`](docs/BALANCING.md#hangar-unlock-price-ladder-ah-0mwwgfde1001fw4j).
- `HexMapScene` — the hex ring map (GDD §8.2, AH-0MVUXCAG90086LH2; map UX refined by AH-0MWDBI33V003QQ3U): the hangar at the centre and the **revealed** ring around it — a hex is drawn only when it shares an edge with the hangar `(0,0)` or with a hex the player holds, so ring 1 always renders and later rings appear progressively as their neighbours are held (the reveal is progressive, never removal of earlier-ring content). Every displayed tile leads with a readable `AGG n` badge and a **colour-blind-safe** ownership marker — blue text with a filled `●` for a held hex, orange text with a hollow `○` for an unheld one (owned hexes keep their green border, and every hex is drawn ~1px inside its cell so a held green border and an unheld red border both stay visible where they meet — AH-0MWPO52IE008DDO2) — with the axial coordinates `(q,r)` on their own line beneath the badge in a smaller font (producer review AH-0MWDBI33V003QQ3U, 2026-11-15), so the tile reads aggression first and ownership never relies on colour alone. The screen is laid out as **four content sections plus a controls footer**, each a bordered, headed panel so unlike information is distinguishable at a glance by framing rather than colour: **`WAR STATUS`** (ring progress, frontier strength, hangar hull and bank), **`LAST SORTIE`** (the transient aftermath — assault outcome, banked hex income and the failed-attack `HEX WEAKENED: <hex> AGG <from> → <to>` line and its `HEX REINFORCED: <hex> AGG <from> → <to>` sibling (the point the loss moved onto the most strategic enemy hex) — every report line, the attack-row headline and the arrow tooltips name each hex by the same axial `(q, r)` coordinates the map tiles display, falling back to the raw id only when a hex cannot be resolved (AH-0MXNWPP3S007LYLU), plus the run result / banked win bonus on a landing with no sortie result — only when there is news), the **map** (title, tiles, arrows, hangar marker), **`HIGHLIGHT HEX`** (the hovered or focused hex's intel *and* its attack row together — hovering a tile previews it and leaving reverts to the focused/default hex, never moving focus) and **`CONTROLS`** (the legend, the keyboard hint and the `◀ HANGAR` row). The renderer publishes that section registry to the game and to `GymHexWar`, so the two can never describe different regions (AH-0MWL4QCVD007WOAM). The full known-ahead intel — **its boss, what that boss is strong and weak against, the weapon or upgrade it grants, its defending hull, any queued attack and that attack's origin and the strike-or-hold trade** — in the `HIGHLIGHT HEX` panel for the focused hex (every displayed hex is selectable, so a **held** hex can be inspected without re-deploying; tab/arrows move focus; read-only renders default to the first hex) — the known-ahead intel that makes a deployment a plan rather than a gamble. Arrow keys move focus **spatially** across the displayed hexes through the shared `FocusManager` grid (the `◀ HANGAR` row is folded into the grid, so arrows reach it from anywhere) while Tab/Shift+Tab keep their linear cycling. It is also where a sortie ends: the map **carries the between-sortie defence report** (GDD §8.2) — one attack arrow per attack the frontier tick resolved, plus that attack's numbers as the attack row of the `HIGHLIGHT HEX` section (defender rating vs. attacking force scaled by aggression and seeded jitter, and what it would take to retake a lost hex: strike the neighbour it was attacked from, then leave a bot rated at least the attack strength). A hex the player is **attacking defends instead of attacking** (AH-0MWH3A87Z005LLOX): the tick bars the deployment's target from being an attack origin, so committing a sortie cannot hand that same hex a free hit on a held neighbour (only the origin is suppressed — another unheld neighbour still presses, and a target with no other origin simply draws no attack). **The AI picks strategic targets** (AH-0MXCHFD8W008IS7A, producer clarification 2026-12-14): the telegraphed frontier wave attacks the held hex with the **fewest edges bordering other player-held hexes first** (an isolated foothold before one embedded in the player's holdings), then the **weakest defending bot** (lowest `defenceRating`), then ascending hex id — the shared `rankAttackTargets` helper, pure arithmetic with no RNG draw, so the seeded stream is untouched and the game and `GymHexWar` pick the same target. A queued attack now publishes the **origin** it would launch from and that origin's aggression, so the map states the **strike-or-hold trade** before the player commits a sortie — **strike** the attacker, or **hold** and absorb the hit (parent AH-0MWL7P5T50030229). A **winning** deployment at that origin **defuses** the queued attack outright and the map announces it in `LAST SORTIE` as `DEFUSED: struck first at <origin> — the attack on <hex> never launched`, while a **loss** leaves the attack intact and it resolves as normal. Defence is **resolved from stored numbers — no battle is simulated** — so the report can never stall the demo, and there is **no separate report screen** to click through: the arrows and panel sit on this one view. A winning deployment lands on the map with **no reward overlay** — the win banks a fixed mineral bonus into the war (parent AH-0MWEVNBMM000QFO2; producer Q1 = c / Q2 = a / Q3 = b, recorded 2026-11-13). **Every landing now opens one post-battle results dialog over the paused map** (parent AH-0MWMFGXD6005WTMN): it names the outcome (`Victory`/`Defeat`, sentence case throughout) and the run's final score and, on a victory, itemises every reward that was **actually paid** — salvage banked (minerals/cores), the technology recovered, any special-mission reward, any contract and/or cache bonus and the banked win bonus — with no line for a reward that was not paid; on a defeat it summarises only the target hex boss's generated strengths and weaknesses (from the ring definitions), no longer stating the grant the player did not claim or the unbanked salvage that was forfeited. Its title and rows come from the single pure builder `buildSortieResultView` (`src/core/hangarWar/sortieResult.ts`) and it is drawn by `HexCombatResultScene` (launch → pause → `onDismiss` → resume, the `MineralChoiceScene` overlay contract), so no scene derives a reward or a weakness itself. One confirm input (`Enter`, `Space` or a pointer press) dismisses it and the map resumes; in attract/demo mode it auto-dismisses after the shared dwell so the traversal cannot stall, and a boot without the overlay registered keeps the map live. Because the dialog carries the outcome, score and win bonus, the thin `RUN: VICTORY · score N` line and the `WIN BONUS BANKED` line are **folded into it** on a deployment landing (parent assumption A1) while the `RING WON` / `HANGAR FALLS` assault banner is unchanged; the ordering is deterministic — dialog, then any carried mini-boss reward, then the demo dwell. **Holding territory now pays too:** every between-sortie frontier tick banks `20 × each held hex's aggression` into the persistent balance (a single pure, tunable `hexIncome` rule — no simulated economy, no wall clock, no RNG draw, so a replay is exact) and the map announces it as `HEX INCOME BANKED: +N MINERALS` beside the win bonus; a hex lost that tick pays nothing because the payout reads the post-tick ring, and the `20 × aggression` rate is a balance knob (AH-0MWL8CDGN005878A). **Losing still pays partial progress:** the same between-sortie tick weakens the hex a **lost** sortie attacked — capping it at `max(0, attackTimeAggression − 1)` of its attack-time aggression for the following tick, never below the campaign-level floor `0` and never raising a hex the redistribution already took lower (a cap, not an assignment) — and the map announces it in `LAST SORTIE` as `HEX WEAKENED: <hex> AGG <from> → <to>`, read from the tick's own figures. **The lost point is then moved, not lost** (AH-0MXCHFD8W008IS7A): it goes onto the unheld enemy hex bordering the most player-held hexes (ties by highest aggression, then ascending id, through the shared `selectReinforcedHex` helper — exactly one point, no tuning knob) and the map announces it beside the weakening as `HEX REINFORCED: <hex> AGG <from> → <to>`. Above the floor a one-point loss conserves the ring's total, an attacked hex already at floor `0` still reinforces the receiver (so that tick's total rises by one), a hex the clock had already taken to or below its cap above the floor transfers nothing, a raised hex leaves the ring `removed − 1` below the budget, and the next redistribution restores the strength-derived budget. The input is transient (no persisted attrition, no new schema field), no RNG is drawn and no wall clock is read, so the seeded stream and every replay are unchanged. The arcade campaign's mini-boss defeats still present the shared wheel unchanged. Activating an **unheld** hex opens the **ship-config (hangar) screen pre-targeted at that hex** — that screen's `▶ DEPLOY` row names the hex and launches the shipped `PlayScene` run at its aggression-selected level, **one level long — its five-wave sortie**: it ends on that level's wave-5 mini-boss and a win captures the hex, AH-0MWBW1B1Z0059CC2 — so every hex battle is reached through the target-aware config screen (`map → config → deployment`) and none begins without it (AH-0MWMT4S5U001EGDF, parent AH-0MWMRWCY2001HWGR). That screen repeats the known-ahead intel — a `TARGET INTEL` block naming the chosen hex's boss and its generated strengths/weaknesses, plus each weapon row's `▲ EFFECTIVE` / `▼ RESISTED` matchup mark (display only, AH-0MWMT4STK001PSK4) — and `GymHangar` renders the identical block and marks read-only from the same model. The mark's **colour and backing tint follow the row's own available action** (AH-0MWOQSV7P002IC5Y): only a weapon the player can act on right now — a `buyable` purchase, an `upgradable` upgrade, or any owned weapon in the `LOADOUT` selector — is highlighted, while a `NEED … min` / `RING n` / `MAX` row stays an ordinary row carrying the same `▲`/`▼` tag and its price/shortfall, so the highlight is never a recommendation the player cannot keep. Activating a **held** hex never deploys: selecting it surfaces an **`UPGRADE DEFENCES`** action in the `HIGHLIGHT HEX` panel, and activating that opens `BotUpgradeScene` — a hangar-style screen scoped to that hex's defending bot, where banked minerals/cores buy catalogue weapons (a new kind into an empty permanent slot, or — with **minerals only**, never cores — a level on one the bot already carries at the authored **per-level** upgrade price), a re-hull, or a `defence-skill` modifier, with the defender's stored `defenceRating` recomputed through the one shipped formula and persisted (AH-0MWH48IEG00929GQ). The `◀ HANGAR` row is one click from the hangar with no carried target (its `▶ DEPLOY` keeps the weakest-unheld default), and ESC returns to the menu. **Ring 1 is 6 hexes and ring 2 is 12** (`6 × n`), both generated from the seed-aware ring generator; exactly one hex per ring grants the ring's new weapon and it is the ring's hardest. **Securing the ring is a defence, not a checkbox:** capturing the ring's **final hex** resolves the AI's massed hangar assault from the ring's stored numbers — a **repel wins the ring** and opens the next one, a **fall resets the whole campaign** (hangar and ring wiped together, best score kept) — and the map renders the game's own `RING WON` / `HANGAR FALLS` banner with the assault's numbers in the rolled-in panel (AH-0MVUVL2O2006W4QK).
- `BotUpgradeScene` — the held-hex bot-upgrade screen (AH-0MWH48IEG00929GQ, key `BotUpgradeScene`): the pure model/renderer pair in `src/scenes/hangarWar/botUpgradeScreen.ts` lists every catalogue weapon, hull and modifier with its fit verdict for the focused bot — `UPGRADE` an already-carried weapon one level, `NEW WEAPON` into an empty permanent slot, `RE-HULL`, or `TRAIN` a defence-skill modifier — and the price to pay. The screen mirrors the hangar screen's three-column layout (AH-0MXNPC4MD004OS5S): a centred title / banked-salvage / hex-context masthead above the `HEX INTEL` panel (the bot hull/slot line and defence rating) over the scrollable `SEND AN UPGRADE` catalogue on the left, the `OPTION DETAIL` panel for the focused row in the centre, the read-only `SHIP LOADOUT` panel on the right (the equipped bot's hull, carried weapons and power-ups with levels, skills and slot usage — no new technology can be bought and nothing can be equipped there) and the fixed `ACTIONS` block (the `◀ HEX MAP` row, the hint and the reserved purchase message) — from the single `BOT_UPGRADE_SECTION_RECTS` table mirroring the hangar's `HANGAR_SECTION_RECTS`, drawn with the shared `sectionPanel` helpers and scrolled through the reused `hangarWindowMax` rule, so no row is unreachable and the purchase message never shifts the list. Every verdict, price and purchase comes from the pure `src/core/hangarWar/botUpgrade.ts` module (slot fit against `POWER_UP_SLOT_CAP`, the authored per-level upgrade-price table separate from the catalogue's new-kind price, wallet spend from `HangarState.bankedMinerals`/`bankedCores`, and a `defenceRating` recomputed through `defenderRatingFromSnapshot`); a purchase goes through `buyBotUpgrade`, persists through the same versioned `ai_hell_hangar_war` payload and returns to the map, and a fallen hex destroys the bot and its upgrades with it.
- `PlayScene` — run owner: `WaveManager` (`src/waves/WaveManager.ts`) drives level/wave progression, `Formations.ts` holds the ten level definitions (GDD §3.2), `BossMinions.ts` the boss phase minions; `GameState` (`src/core/GameState.ts`) tracks lives/score/level; on win/lose it starts `GameOverScene` with the final score. Gameplay is fully keyboard-driven (WASD/arrows move, **S**/**↓** drops a layer, auto-fire is continuous) — no mouse is required.

> **Attract / demo mode (AH-0MUX2NENC008AHOQ)** — the game ships an opt-in **attract/demo mode**: the menu's **👁 Watch Demo** control (or 15 s of menu inactivity — `ATTRACT_IDLE_TIMEOUT_MS` in `src/scenes/MenuScene.ts`) starts `PlayScene` with `{ demo: true }`. The survival-first bot in `src/ai/` (`buildBotSnapshot` → `decideBotIntent`) then steers the ship through the **same shared `CombatCoreScene._tickPlayer` input path** as a human using a **utility/willingness model**: **survive** → **clear the wave** (destroy the live enemies before the wave timer carries survivors over) → **opportunistic diversions** to a mineral **cluster** or an upgrade that earns the detour (a lone scattered mineral never does; willingness falls off with distance; upgrades are a little more diverting) → **shoot asteroids**. Best-effort fire-pattern avoidance bounds every choice. The demo drives the ship's **own** control scheme (the shipped default is the **asteroids** controls): the bot's steering intent carries the **precise bearing to its chosen target**, so the governor aims the hull straight at it (`toAsteroidsInput`) and thrusts **forward** with **W**, turning with **A/Left** and **D/Right** — it never uses a reverse/S key and its committed input changes no faster than a human reaction cadence (`BotInputGovernor` / `BOT_HUMAN_INPUT_TUNABLES` in `src/ai/botHumanLike.ts`, ~250 ms). The held intent is re-resolved against the ship's **current** facing every tick. The bot also plans its own **stopping distance** (a forward model of its momentum) for the **combat standoff**, and — since the AH-0MWJ1680Z001QYV2 audit rejection — treats flying as a coarse human action rather than a precision controller: collection is **pass-through** (pickups are collected on contact, so the bot flies through them instead of retro-braking onto them), a pickup it has just passed is **let go** instead of chased with a U-turn, the idle reposition coasts to a stop at the edge of its band, turning has a **deadband** with **reversal hysteresis** and a **press hold** so the A/D keys are pressed in human bursts instead of toggling within a reaction, and small heading error is simply ignored (aim intents keep their closed-loop precision). Each forward-thrust press is held for a human-like burst — **200–225 ms**, extended to **400 ms** on a long-travel leg, drawn per press from the run seed, then gently shortened by a per-press random **1–5 %** (`thrustPressGentleMinPct`/`thrustPressGentleMaxPct`, AH-0MUYRJQE50021T4A) — so the braking reflex cannot flip the key every tick (AC15/AC16). The governor also flies the ship's **real rotation physics**: it holds a turn until the hull's **predicted stop heading** reaches the target bearing (braking with the opposite turn when the coast would overshoot) instead of releasing on the instantaneous error, and it **leads** a moving target by aiming at the iterated intercept (AH-0MV1DUSM2005HL98) — the target's motion comes from the bot-side tracker first (so scripted formation/chaser/diver/patroller enemies are led too), the time of flight uses the ship's **own** live projectile speed and a turn time derived from the live rotation model, and the lead follows the target's **sampled movement-class trajectory** rather than a straight line (AH-0MWR04X10002VNDG, AH-0MWR04ZDU0005O8J, AH-0MWR051U6003BDB9); an adaptive `aimErrorRad` (0.02 rad by default) then decays on every confirmed hit and re-arms once the ship repositions, so the demo visibly zeroes in and gets its wobble back after a move (AH-0MWR057Q8004PBOD). The aim actuator is **damped in the shipped tuning preset**: an established aim turn cannot flip to the opposite key inside `aimTurnHoldMs`, and the aim-error angle is held between confirmed hits instead of being redrawn every reaction, so the demo aims steadily instead of dithering left/right; the engage standoff likewise has a hysteresis band around `engagementRange` so the forward and retro thrusters cannot toggle across it (`aimDampingEnabled` / `aimTurnHoldMs` / `engagementRangeHysteresis`, AH-0MWT4BBYO0085CN8, measured by `src/ai/eval/oscillation.test.ts`). The bot then **holds station** while it engages: when nothing is incoming and no hazard is on a collision course, and a shot from where it is would land inside `holdFireHorizonSeconds` (1 s) — the turn time plus the shot's flight — it presses **no** throttle at all and only turns the hull onto the solved lead, so its shots leave from a still ship; it moves only when nothing is hittable inside that window, and it prefers a target its shot can reach (and whose line sweeps several bodies) over the merely nearest one (`holdFireEnabled` / `holdFireHorizonSeconds` / `holdFireLineRadiusPx`, AH-0MWW2PFU8001J0PM, measured by `src/ai/eval/holdStation.test.ts`). A single `skill` slider (default 1.0) adds a seeded, bounded aim error as it is lowered for a more fallible demo pilot, without ever degrading collision avoidance; the `skill`/lead knobs are tunable live in the Bot Tuning gym, and the demo flies the **saved** Bot Tuning configuration (the currently-selected named config the gym persists, applied when the demo starts and when it is re-enabled; AH-0MV6MFDYG001E6PL) — and on a fresh profile or distributed build, where no local selection exists, the demo flies the **bundled baseline** (`src/data/bot-tuning.json`, shipped via `src/core/bundledConfig.ts`) rather than factory defaults (AH-0MV9GZD2C005IIU3). When the mineral hold fills, the choice overlay auto-selects a power-up after a **2.5 s** dwell (`BOT_MINERAL_CHOICE_DELAY_MS`, raised from 900 ms so a viewer can read the three offers) so the demo never stalls; the auto-select drives the same 3-2-1 countdown and on-beat resume as a human choice, the chosen option's **catalogue title** is shown beneath the countdown numeral and cleared with it, and the reduced-volume metronomic fire continues underneath until play resumes. The **mini-boss reward** auto-selects in demo mode the same way, but keeps a separate, faster demo pace (`BOT_MINI_BOSS_WHEEL_SPIN_DELAY_MS` for the wheel spin; the hold-full-style fallback choice reuses `BOT_MINERAL_CHOICE_DELAY_MS`, the wheel scene's title-less spin, and the same countdown/resume cadence), picking a **random** offered upgrade-or-unlock option drawn from the run-seeded RNG so a seed replays the same reward (AH-0MVJ8U79V0056I2F). Pressing a **movement key** (W/A/S/D per the configured bindings, or an arrow key) **takes over** in place (`setDemoMode(false)`) with no restart; pressing any **other key** — including **ESC** — returns to the main menu, abandoning the demo run without scoring; the pointer stays ignored. A demo run is **non-scoring** — on death or victory it shows the shared `GameOverScene` in **demo mode** (VICTORY/DEFEAT + final score, no leaderboard qualification or initials) and holds it for `DEMO_GAME_OVER_DWELL_MS` (single-source, **>= the capture tail**) before returning to the menu, writing no leaderboard or session state (AH-0MUXZ4CAE008QRFZ); the dwell is what lets a full-run capture's tail show the outcome. Demo mode is **opt-in and `PlayScene`-only**: the bot never runs in a normal session, and the gyms inherit the default `getBotInput() === null`, so gym↔game parity is preserved (the shared input seam in `CombatCoreScene` is exercised by both). **Start-data contract (AH-0MUY4881P007FJ8R):** Phaser reuses the `PlayScene` instance and only rewrites `settings.data` for a truthy payload, so every normal Play Game start passes an explicit `{ demo: false }` (a no-argument start would reuse the prior `{ demo: true }` and leave the bot in control); `PlayScene.init()` treats absent/`undefined`/non-`true` data as non-demo. Tunables live in one place (`BOT_DECISION_TUNABLES` in `src/ai/botDecision.ts`); the read-only snapshot contract is documented in `src/ai/botSnapshot.ts`, and the bot framework core (world model, goal/behaviour registry, committed policy) in [docs/BOT_FRAMEWORK.md](docs/BOT_FRAMEWORK.md).

> **Shared combat core (`src/scenes/core/CombatCoreScene.ts` → `src/scenes/core/CombatScene.ts`)** — the shared combat/lifecycle logic lives in a two-tier hierarchy so no production scene keeps a divergent copy. `CombatCoreScene` is the narrower base: it owns the shared player-control step (`_tickPlayer`: weapon timers → live Speed Boost fire-rate → input → physics → auto-fire) and the input path (`_readPlayerInput`, which delegates the scheme→input branch to the shared `mapControlInput` helper in `src/utils/movementModel.ts`), auto-fire (`_autoFire` + `spawnPlayerBullet`, with the `onWeaponFired` cue hook) and drop collection (`_collectDrop` + absorb VFX, with the `onWeaponCollected`/`onPowerUpCollected`/`_playPickupCue` hooks), the single shared player mineral-pickup chime dispatch (`noteMineralCollected()`, baked `aihell-mineral-chime`; AH-0MWNMRDY60005Z4K), the player-explosion/collect registries, `_clearEnemyBullets`/`_spawnPlayerExplosion`, and the shared invulnerability/phase/absorption hooks (`getInvulnerabilityDuration`, `isPlayerPhased`, `tryAbsorbPlayerHit`). The combat-specific `CombatScene` extends it and adds collision resolution, hostile hits and teleports (`_handleCollisions`, `_hitPlayer`, `_updateAutoDefence`/`triggerTeleport`, plus the bullet-vs-bullet impact feedback and the shared `_reflectEnemyBullet` Force Field seam — Gradius homage, AH-0MV1BIX1W006XF95). Concrete scenes extend whichever tier they need and supply scene specifics through the overridable hook contract (participant accessors plus `onWeaponFired`, `onEnemyDestroyed`, `onPlayerHit`, `onPowerUpCollected`, `canTeleport`, `getTeleportEnemyHitRadius`, `getTeleportBulletHitRadius`, `onBulletVsBulletImpact`, …). Hierarchy: `CombatCoreScene` → `CombatScene` → `PlayScene` / `GymFormationScene` / `GymPowerUpsCombat` / `GymPlayer` / `GymRechargeTuning`; and `CombatCoreScene` → `GymWeapons` / `GymPowerUpsUtility` / `GymRhythm`. Each of the nine shared template methods (`_handleCollisions`, `_hitPlayer`, `_autoFire`, `_collectDrop`, `_spawnPlayerExplosion`, `_clearEnemyBullets`, `_updateAutoDefence`, `_readPlayerInput`, `_tickPlayer`) is defined exactly once across all production scenes, enforced repo-wide by `CombatScene.equivalence.test.ts`. Every scene advances the player through the shared `_tickPlayer` step, including the `GymPlayer` thruster-navigation scene (re-based onto `CombatScene`, AH-0MUAYB2XR007N10W), which also consumes the shared collision pass for its deterministic, indestructible obstacle course. Weapon-free gyms (`GymPowerUpsUtility`, `GymPowerUpsCombat`) override `autoFireEnabled()` so auto-fire resolves to a no-op for the feature they do not enable (AH-0MUII39KX007YUQ0, gaps 1 & 11). Bullet-vs-bullet interceptions get a dedicated `playBulletDestructionSound()` cue and a small impact flash (`src/vfx/bulletImpact.ts`) from the single shared path (AH-0MUD8E015004C4JO; standalone-gym consolidation AH-0MUDCT7EU0061OSZ). Player auto-fire is **phase-locked to a single shared beat clock** (`CombatCoreScene.beatClock`, `src/utils/beat.ts`, created once per scene and injected into the player via `setBeatClock`): each weapon fires only on the **onset ticks of its Euclidean pattern** (`resolveWeaponPattern`, `src/utils/euclid.ts`) on one shared 16th-note lattice at the configurable `beatBpm` (`src/core/rules.ts`), with upgrade morphs landing on a bar downbeat, so the game and every gym share one clock and cannot drift (AH-0MUAYB8EH005RJ8B, AH-0MVYA1V8Z009SHMR).
>
> **Automatic Phase Shift (parent AH-0MUIYX1EE008FVS8)** — Phase Shift is now reactive rather than player-timed. Each frame the shared core (`CombatScene._updateAutoDefence`, used by `PlayScene`, `GymFormationScene` and `GymPowerUpsCombat`) counts hostile bodies plus enemy bullets whose centre lies within `DANGER_RADIUS` (`2 × SHIP_SIZE` = 40 px) of the ship (the pure helper is `src/powerups/dangerDetection.ts`); when the combined count reaches `DANGER_THREAT_THRESHOLD` (3) it auto-activates a **1.5 s** pass-through (`PHASE_DURATION`) while Phase Shift is **ready**. A normally-collected Phase Shift **readies** its one activation, and the hold-full reward readies it again (never an unlimited supply); spending it starts one level-derived recharge timer before it is ready once more (single-use since parent AH-0MW6O1690007P2SL, mirroring Teleport). After expiry the effect re-arms only once danger has dropped below the threshold **and** the `PHASE_REARM_COOLDOWN` (~0.5 s) has elapsed — so a permanent Phase Shift is powerful but not perpetual invincibility. While phased the ship passes through enemy bullets and bodies, cannot collect minerals during combat (power-up/weapon drops stay collectable; the between-waves/levels transition pause is the one exception — a phase active at wave-clear still collects minerals, AH-0MUX96GJF006CAZP), gets the shared screen-wide `src/vfx/phaseShiftJuice.ts` treatment (a desaturation/dim plus chromatic split-tint, deliberately **without** camera shake so it stays visually distinct from the player-death juice) and the dedicated `playPhaseShiftSound()` cue, and the HUD shows the item's effective level with the finite charge count as a `×N` label suffix and `∞` when no temporary level-up window is open (a `Ns` countdown while one is). Teleport is automatic too (AH-0MUZE4AIP009HZWC): when the ship is in danger the shared resolver spends whichever defensive ability is available, picking with a **uniform seeded 50/50** when both are ready (a ready Phase Shift activation versus the single ready Teleport warp; the retired rule compared available counts and could starve the escape, parent AH-0MVY096RT006QMF4), under the same one-activation-per-danger-episode governor, so no key is needed and S / ↓ are free. A Teleport still activates a direct 1.5 s phase on arrival without consuming the Phase Shift activation. The warp itself is **single-use**: it recharges on a level-derived timer (60 s → 20 s) and a pickup readies it again. The escape is a **sequenced hyperspace transit** (parent AH-0MWW50H0B002U6XU): a shared wormhole tunnel (`src/vfx/teleportTunnel.ts`) grows from the ship to the resolved destination while the whole world slows to **¼ speed** and the ship is held (not steerable), the ship then rides the tunnel at normal speed, and the tunnel collapses as the world snaps back to exactly 1× — with a rising `playTeleportGrowSound()` and a falling `playTeleportCollapseSound()` on the grow/collapse edges. The tunnel is the screen-wide read, so a teleport-arrival Phase Shift **suppresses its entire screen-wide treatment** — the dim, split, activation surge, flash, vignette and camera filters — while its gameplay intangibility and ship ghost still apply, and a genuine Phase Shift activation still gets every layer (the suppressed code and the `PHASE_SHIFT_ENABLE_*` toggles are retained).
>
> **shield ending indicator — retired (AH-0MUAYB5HR001HDYC → AH-0MVVD8TCJ004RLXP)** — the shield bubble's timed-window ending animation (the rim's countdown-driven pulse, the final-second opaque fill and the final half-second hull shrink) is **retired, not silently dropped**: its only trigger was the effect-window countdown, which the absorbed-hit model removes (parent AH-0MVTQMREN009DSFW / AH-0MVUVSW4J0009QUW). "Armed" now means the shared charge pool holds at least one charge (`isShielded`, pickup and permanent alike), and the ending cue is the pop on the last absorb. Every armed state draws the same **steady bright rim** (`SHIELD_BUBBLE_STROKE_ALPHA` 0.9) and translucent fill (`SHIELD_BUBBLE_FILL_ALPHA` 0.12) at radius `SHIP_SIZE × SHIELD_BUBBLE_RADIUS_FACTOR` (1.6), drawn once in the shared `drawShieldBubble` helper (`src/scenes/core/CombatEffectVisuals.ts`) so `PlayScene`, `GymPowerUpsCombat` and `GymFormationScene` render it identically. Tuning constants and armed/pop/recharge coverage live in `src/scenes/core/CombatEffectVisuals.ts` / `CombatEffectVisuals.test.ts`. The Force Field reflect bubble (AH-0MV1BIX1W006XF95) is drawn by the sibling `drawForceFieldBubble` helper (hexagonal boundary + inward chevrons), also shared by `PlayScene`, `GymPowerUpsCombat` and `GymFormationScene`, so the bubble boundary matches the gameplay reflection radius.
>
> **Shared restart/teardown lifecycle (`CombatCoreScene.resetRunState()` / `teardownRunState()`)** — the per-run reset and teardown are owned once by the shared core so every scene starts a restart from the same clean state (AH-0MUII3FYN0072QRT, gap 10). `create()` calls `resetRunState()`, which clears the active `EffectsRegistry` through the polymorphic `getEffectsRegistry()` accessor (so a scene that owns its own registry is cleared by the same code as the game) plus the shared bullet/effect/animation registries; the scene's `SHUTDOWN` handler calls `teardownRunState()`, which destroys those registries and resets the effects registry. Scenes override both and call `super` to add their own object families (enemies, drops, minerals, player, HUD). `PlayScene` and every gym (`GymFormationScene` and its `GymFodderEnemies`/`GymBoss`/`GymMinerals` subclasses, `GymWeapons`, `GymPowerUpsCombat`, `GymPowerUpsUtility`, `GymPlayer`, `GymLevel`, `GymRechargeTuning`) consume it — no scene keeps a divergent reset/teardown copy.

> **Shared wormhole-transit destination (`src/scenes/core/spawnTransit.ts`)** — where a newly emerged enemy travels is resolved once by `resolveSpawnTransitTarget` (AH-0MVRMHQC9003VDNN): an autonomous mover (the Raider) is exempt and carries itself out of the wormhole, an orbital entity targets its live `formationSlot(baseX, baseY)` so a Phaser tracks the advancing ring, and everything else keeps its grid slot (`base + offset × spacing`). Each scene supplies only the base (formation, drift or live march state). `PlayScene`, `GymFormationScene`, `GymLevel` and `GymBoss` all consume the seam, so `GymBotTuning` inherits it through `GymLevel`; the helper is registered in the duplicate-body guard (`CombatScene.equivalence.test.ts`), so a copy fails the suite. The level-launch path also copies each wave's `shootEnabled` onto every spawned entity and drives `march` waves through the shared block (AH-0MVRMHSKH0066J9B), so a launched level or bot-tuning run spawns, transits, marches and fires like the game. The per-gym verdicts live in [docs/GYM_PARITY.md](docs/GYM_PARITY.md).

> **Shared projectile lifecycle (`src/scenes/core/bulletLifecycle.ts`)** — enemy-bullet advance + four-edge wrap + lifetime expiry is owned once by `advanceWrappingBullets(bullets, dt, width, height)`, and player-bullet advancement by `advancePlayerBullets(bullets, dt)` (delegating to the existing `advanceAndCull`). Consumed by `PlayScene`, `GymFormationScene`, `GymWeapons` and `GymPowerUpsCombat`, so the wrap/expiry semantics cannot drift (AH-0MUII3CF00024EDM; bullets are never culled off-screen, they wrap and expire by lifetime — AH-0MU960UTE001PTV0). An enemy bullet **fades out over the last 20 % of its lifetime** — its sprite scales linearly from full size to nothing so expiry reads as a smooth dissolve rather than a snap, and its collision footprint tracks the shrinking sprite bounds (`getEnemyBulletRadius() × graphics.scale`) so it stays dangerous until it vanishes; player bullets are unaffected (AH-0MWJ9PMYF005N588). Pinned by the repo-wide guard and the cross-scene equivalence tests in `CombatScene.equivalence.test.ts`.

> **Shared power-up drop layer (`src/scenes/core/dropLayer.ts`)** — the default weighted spawner, the grow → hold → shrink → despawn lifecycle, the hull-touches-bubble collection gate (≥ 3 % scale), the magnet pull and the per-type pickup cues are owned once by the shared drop layer. `CombatCoreScene` hosts them as template methods (`_updateDropLayer`, `_advanceDropLifecycles`, `_collectOverlappingDrops`, `_applyDropMagnet`, `_buildDefaultDropSpawner`, `_playPickupCue`), consumed by `PlayScene` and every gym, so an enabled drop behaves identically everywhere; only the spawn *source* (kill chance vs timer vs round-robin) stays per-scene (AH-0MUII3CXX0023H24, gap 4). The **blocked-drop stick-and-discard stepper** is owned by the same layer (parent AH-0MW0UAQ23005AC9L): a drop the six-slot gate refuses sticks to the ship for `BLOCKED_DROP_STICK_SECONDS = 1.5` s, is then thrown in a random direction at `BLOCKED_DROP_THROW_SPEED = 400` px/s and is destroyed at a screen edge, while a slot freeing inside the window collects it and cancels the throw. Both constants live in `src/core/constants.ts` and the stepper in `src/scenes/core/blockedDropDiscard.ts`, advanced from the shared `_advanceDropLifecycles`, so all eight drop consumers — `PlayScene`, `GymFormationScene`, `GymPowerUpsUtility`, `GymPowerUpsCombat`, `GymLevel`, `GymWeapons`, `GymWeaponLeveling` and `GymPowerUpLeveling` — inherit it. The Bomb ranged bomb pulse is owned by the same core — the registry queues/times it (`EffectsRegistry.updateBomb`) and `CombatCoreScene._updateP4Bomb` performs the shared ranged clear and ring VFX — so the game and every gym clear the same radius (AH-0MUVM9RAO004Y3LB). Pinned by the repo-wide guard and the cross-scene equivalence tests in `CombatScene.equivalence.test.ts`.
>
> **Shared enemy-fire dispatch (`src/entities/enemyFire.ts`)** — the archetype-key → `tryFire*` mapping is owned once by `fireForEnemy(entity, enemyKey, now)`, which reads a single `ENEMY_FIRE_METHODS` table, normalises a `null`/single/array result to a bullet array and falls back to the aimed shot for unknown/custom keys. Consumed by `PlayScene`, `GymFodderEnemies`, `GymPowerUpsCombat` and `GymRechargeTuning`, so a new enemy archetype is wired once and every scene fires it with the same cadence. The helper takes the scene clock as an explicit `now` argument — never a frame-count accumulator — so the combat gym's fire timing matches the game's (AH-0MUII3BBW000XZ46, gap 2). Pinned by the repo-wide guard in `CombatScene.equivalence.test.ts` and the dispatch tests in `src/entities/enemyFire.test.ts`.

> **Shared enemy-weapon layer and registry (`src/entities/enemyWeapons.ts`, parent AH-0MXBYUK0W004CJVD)** — enemy firing behaviour is data-defined once in `ENEMY_WEAPON_REGISTRY`: the five shipped behaviours (`none`, `aimed`, `spread`, `radial`, `radial-bullets`, `coordinated`) plus the three net-new threats — **minefield** (deployed, armed, lingering proximity mines, AH-0MXCCKHYY004C4PR), **seeker** (a bounded-turn, bounded-lifetime homing missile with a ≥ 500 ms launch tell, AH-0MXCCKIO3004O9HA) and **laser** (a telegraphed electric-violet beam/hitscan with a ≥ 500 ms charge tell, distinct from the player's amber beam weapon, the wave laser and the Capturer tractor beam, AH-0MXCCKJD8007AVNT). Each definition owns its cadence, telegraph, projectile construction, visual identity (registered in `ENEMY_BULLET_VISUALS`), SFX hooks and per-frame behaviour (`straight | homing | mine | beam`). An archetype selects one through the CSV `weaponId` column (`src/data/enemy-configs.csv`), the shared `fireForEnemy` dispatcher resolves it for `PlayScene` and every gym, and unknown/custom ids fall back safely to `aimed`. The existing-weapon variety pass (AH-0MXCCKK16008EMUC) gives three shipped archetypes visible changes through the same layer — Scout's accelerating aimed pellet (`accelerate` bullet movement component), Tank's rotating/spiral radial ring (`RADIAL_RING_ROTATION_STEP_RAD`) and Swarm's staggered coordinated burst (`COORDINATED_STAGGER_MS`) — while every enemy `fireInterval` stays on the shared 16th-note beat lattice (187.5 ms at 80 BPM, pinned by `src/data/enemyCadenceLattice.test.ts`). `GymFodderEnemies` exposes the registry through its in-panel **weapon-mix selector** (session-only override, never persisted). See `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §8.7 for the layer, each weapon and the **adding an enemy weapon** recipe, and `docs/GYM_PARITY.md` for the parity record.

> **Swappable enemy movement components (`src/scenes/core/movementComponent.ts`)** — each component-wired formation archetype's local motion is a pure, seeded `MovementComponent` (`step(state, dt) → { x, y }`) registered in the one `ENEMY_MOVEMENT_REGISTRY` (`src/scenes/core/enemyMovement.ts`): Phaser `phaser-orbit`, Swarm `swarm-cluster-drift` and Diver `diver-state-machine` (`scout-wiggle` and `tank-hold-move` stay registered for an explicit `movementId`; Scout and Tank default to the shared movement path instead). `BaseEnemy.applyFormationPosition` is the only formation-body seam — it steps the entity's registered component, so `enemy.movementId = '<registered-id>'` swaps a live enemy's motion on the next tick with freshly seeded state. Every scene, the game and every gym alike, spawns through the shared `createEnemyFromConfig` factory, so parity is structural: no scene constructs a registry of its own. Archetypes that keep their own seam (Boss, Asteroid, Capturer, Centipede, Ghost, Grunt, Harvester, LaneTraffic, OrbitalStrike, Raider) are documented intentional exceptions in [`docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §2.8](./docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md#28-formation-movement-components-ah-0mxcf2q1f0054ncu-survey-ah-0mxcf2uun005quaq) (AH-0MXCF2Q1F0054NCU, survey and parity verification AH-0MXCF2UUN005QUAQ). Pinned by `src/entities/movementComponentSurvey.test.ts` and the per-component swap tests in `src/entities/enemyMovementWiring.test.ts`.

> **Bullet movement components (`src/scenes/core/bulletMovement.ts`)** — a projectile's path is a shared, seeded `MovementComponent` (`step(state, dt) → { x, y }`) registered in `BULLET_MOVEMENT_REGISTRY`: `constant` (the default straight line seeded from `vx`/`vy`, bit-identical to the old integration), `accelerate` (the Scout's bounded accelerating pellet), `weave` and `sine` (phase seeded from the firing entity's `rng`). A bullet may also carry an optional per-frame `behaviour` handle from `src/scenes/core/bulletBehaviour.ts` (`homing | mine | beam`, stepped before integration by the shared lifecycle with the live player target; `MAX_BEHAVIOUR_PROJECTILES` and `MAX_BEHAVIOUR_STEPS_PER_FRAME`, both 64, bound the work), so seeking missiles, armed mines and telegraphed beams run the same code in the game and every gym (AH-0MXCCKH9S0061NC7). The one shared lifecycle `advanceWrappingBullets` (`src/scenes/core/bulletLifecycle.ts`) steps the bullet's component and keeps the unchanged four-edge wrap, final-20 % fade and lifetime expiry; player bullets advance through the `constant` component too. Any enemy selects a pattern through its `bulletMovement` config (SineWaver fires `sine`, Swooper fires `weave`); `PlayScene`, `GymFormationScene`, `GymWeapons`, `GymPowerUpsCombat` and `GymLevel` all consume the same lifecycle, so a patterned bullet behaves identically in the game and every gym (AH-0MXC4421N000KJ76). Pinned by `src/scenes/core/bulletMovement.test.ts` and `src/entities/bulletMovementWiring.test.ts`.

> **Shared movement-path seam (`src/scenes/core/movementPaths.ts`)** — the formation-layer flight-path vocabulary (`weave`, `swoop`, `loop`, `strafe`, `bounce`, `slot-swap`) lives once as pure, seeded step functions and layers an offset on top of the retained `driftX` base (AH-0MXCE29Y80029ADH). `PlayScene`, `GymFormationScene` and `GymLevel` all add `advanceMovementPath(entity.movementPathRun, dt)` in their positioning loops, so a path attached through `config.movementPath` runs identically in the game and every gym. The **Scout** is the first adopter (AH-0MXCE2E58004JS1U): a subtle lateral `weave` plus a periodic Galaxian-style `swoop` sortie that returns to its slot, replacing its old local 2 px wiggle. The **Tank** is the second (AH-0MXCE2EP9003COUD): a slow `strafe` — descend 40 px, traverse 60 px in a seeded direction, then hold — replacing its old `tank-hold-move` default. The **Phaser** is the third (AH-0MXCE2F92004P1H0): it keeps its `phaser-orbit` ring and layers a periodic shared `loop` excursion (a 2.4 s figure-eight every 4 s idle gap, bounded and returning to the slot) on the orbit centre. The **Swarm** is the fourth (AH-0MXCE2FSZ0020NUF): it keeps its `swarm-cluster-drift` cluster weave and layers a Galaxian-style `bounce` cluster entry (delayed past the spawn window so the bank plays into view) plus Galaga-style `slot-swap` churn (one formation column over and back on a 2.5 s cycle). The net-new **Swooper** (AH-0MXCE2GCY007CE69) owns the shared `swoop` path as its signature behaviour: its class default is the `swoop` entry alone (2.2 s idle gap, 1.1 s arc, 90 px / 36 px peaks, seeded mirrored side), running identically in the game and its dedicated `GymSwooper` scene. The net-new **SineWaver** (AH-0MXCE2GWZ005P5T5) owns the shared `weave` path at a pronounced lateral amplitude: its class default is the `weave` entry alone (80 px lateral at 2 rad/s, seeded phase, bounded by its amplitude), running identically in the game and its dedicated `GymSineWaver` scene. The net-new **Looper** (AH-0MXCE2HH9004ZEHJ) owns the shared `loop` path as its signature behaviour: its class default is the `loop` entry alone, continuous (2.6 s figure-eight, 64 px lateral / ±24 px vertical bounds, seeded phase), running identically in the game and its dedicated `GymLooper` scene. Pinned by `src/scenes/core/movementPaths.test.ts`, `src/entities/Scout.test.ts`, `src/entities/Tank.test.ts`, `src/entities/Phaser.test.ts`, `src/entities/Swarm.test.ts`, `src/entities/Swooper.test.ts`, `src/entities/SineWaver.test.ts`, `src/entities/Looper.test.ts`, `src/scenes/gym/GymSwooper.test.ts`, `src/scenes/gym/GymSineWaver.test.ts`, `src/scenes/gym/GymLooper.test.ts` and the parity tests in `CombatScene.equivalence.test.ts`.

- `PauseScene` — in-game pause menu: pressing **ESC** during play freezes the run and shows **Resume / Settings / Quit** (pointer- and keyboard-operable, default focus on Resume). Resume or **ESC** again continues the run exactly where it paused; **Quit** returns to the main menu.
- `SettingsScene` — settings screen shared by the pause menu and the main menu: an **SFX volume slider** (0.0–1.0), an **SFX mute toggle**, a **Control Scheme** row (Left/Right or Enter/click cycles `Asteroids` ⇄ `Four Directional`), and **key-binding remapping** (press-a-key to rebind, conflict warnings, **Reset to defaults**). All persisted to `ai_hell_settings` (see below); **Back** returns to wherever it was opened from.
- `GameOverScene` — final score, qualifying 3-letter initials entry, full ranked leaderboard with a live highlighted prospective row, return to menu / skip. The initials field is focused by default (**A–Z** / **Backspace** edit it, refreshing the prospective row live); **Tab**/arrow keys move focus to **Return to Menu**. A qualifying score shows a single row at the rank it will occupy (leading `▶` marker, distinct colour, `___` placeholders until typing). A non-qualifying score shows an explanatory message, renders no prospective row, and writes nothing.

> **Pause, settings & rebinding** — ESC toggles the pause menu (the pause key and movement keys are rebindable in SettingsScene; arrow keys remain built-in movement defaults). Settings changes apply live and persist to `localStorage` under `ai_hell_settings` (`sfxVolume`, `sfxMuted`, `bindings`, `controlScheme`) across reloads. Persisted audio volume and mute are also applied at boot, before the first cue, so a saved mute or volume is honoured without opening Settings (AH-0MX59DO6L001HH5E).

> **Pick your control scheme (AH-0MVI7LRCJ006Q8SA)** — **Settings → Control Scheme** switches the ship between the **Asteroids** scheme (the shipped default: W thrust, A/D turn, S reverse) and the **four-directional** scheme (W/A/S/D or arrows move directly). The choice is saved **per player, per device** in `ai_hell_settings.controlScheme` and applies to the running game as soon as you resume from the in-game Settings, and to every subsequent run from the first frame (AH-0MVIMPC11001F7WU). Precedence, highest first: the player's saved setting → the designer-owned `controlScheme` in `src/data/ship-config.csv` → the built-in default `asteroids` (resolved by `resolvePlayerControlScheme()` in `src/core/playerScheme.ts`). The Settings screen never writes the CSV, and the Controls rows are relabelled for the selected scheme (*Thrust / Turn Left / Turn Right / Reverse* under Asteroids) while the key bindings themselves stay shared across both schemes. Gyms keep their own scheme toggle and stay config-driven.

> **Keyboard-only navigation** — the whole game is playable without a mouse. Menu-style scenes use a shared in-canvas focus model (`src/utils/focusManager.ts`, `FocusManager`): the primary control is focused by default and highlighted, **Tab** / **Shift+Tab** and the arrow keys cycle focus with wrap-around, and **Enter** / **Space** activate the focused control. On the menu, **Play Game** is focused by default, so pressing **Enter** starts a game; when a resumable checkpoint exists, **Continue** is added as the first control, becomes the focused default and leads the cycle (*Continue* → *Play Game* → *Watch Demo* → *Settings* → *Leaderboard* → *GitHub* → *Gym Scene Index (dev)*, wrapping at both ends), so pressing **Enter** immediately resumes the saved run. On game over, type your initials and press **Enter** (auto-submit) or **Tab** to **Return to Menu** and press **Enter**. The dev-mode **Gym Index** is keyboard-operable the same way, with grid-aware arrow keys: its three columns (grouped plain scenes | ENEMIES | Dev Utilities) are navigated with **Left**/**Right** (wrapping at the outer columns, clamping to a shorter column's last visible row) and **Up**/**Down** (wrapping within the current column, including the members of an expanded group), while **Tab** keeps its linear reading-order cycling over the *visible* rows. **Enter**/**Space** launch the focused scene, or expand/collapse a focused group header. The plain-scenes column groups its scenes into collapsible categories so every gym fits on screen: all groups start collapsed, expanding one collapses the others in that column (accordion), and collapsed members are never focusable. Pointer interaction still works unchanged.

Run it with `npm run dev` and either click **Play Game** or press **Enter**. Leave the menu idle for 15 s — or press **Tab** then **Enter** on **👁 Watch Demo** — to watch the bot play the demo; press a movement key (W/A/S/D or an arrow key) to take over, or press any non-movement key (including ESC) to return to the menu.

> **Dev-server file watching** — `npm run dev` excludes `.worklog/**` (the implement/plan/audit worktree checkouts) and the dev-output trees from the Vite file watcher: `server.watch.ignored` in [`vite.config.ts`](vite.config.ts) spreads the local ignore list in [`vite/watchIgnore.ts`](vite/watchIgnore.ts), which mirrors the core scaffold's canonical `DEV_WATCH_IGNORE_PATTERNS`. Without the exclusion the watcher walks `.worklog/worktrees/**` recursively and exhausts the host `fs.inotify.max_user_watches` budget, crashing the dev server with `ENOSPC: System limit for number of file watchers reached` (MS-0MV8M9IAF000KPNY, MS-0MVBEQ6MC004WRI0).

#### Leaderboard

The local high-score table is owned by `src/core/Leaderboard.ts` and rendered through the shared `src/ui/leaderboardView.ts` helper.

- **Storage:** browser `localStorage`, key `ai_hell_leaderboard` — a JSON array of `{ rank, initials, score, date }` entries, capped at **10** (GDD §5). `date` is ISO `YYYY-MM-DD`; `rank` is recomputed `1..N` on read and never trusted from storage. Absent, non-JSON or wrong-shape storage yields an empty list and malformed rows are dropped, so bad data never crashes the game.
- **Public API:** `getEntries()`, `addEntry(initials, score)`, `getTopN(n)`, `isQualifying(score)` and `buildPreview(entries, score, initials)` (the prospective-row helper). All access goes through the injectable `LeaderboardStore` interface, so a future online backend can replace `localStorage` without changing the scenes (GDD §5.3 migration note).
- **Entry points:** the game-over screen (`GameOverScene`) prompts for 3-letter initials when the score qualifies (always true while fewer than 10 entries exist, otherwise only when it strictly beats the lowest), persists on submit, and otherwise shows a “does not qualify” message with a no-write **Skip**. The main menu's **🏆 Leaderboard** control opens `LeaderboardScene`, which shows the same full ranked table (rank, initials, score, date, highest first). Both views share `renderLeaderboard`.
- **Live preview (game-over):** while a qualifying score is being entered, `GameOverScene` also renders one **prospective row** at the rank the score will occupy, highlighted with a distinct colour plus a leading `▶` marker. Its initials fill in live as they are typed (`___` placeholders until typing begins) and the row is destroyed/replaced on each keystroke rather than accumulated. The preview reuses the same stable tie-break and 10-entry cap as `addEntry` (`buildPreview` in `src/core/Leaderboard.ts`), so it matches the persisted entry on submit and the current lowest entry is displaced when the table is full. `LeaderboardScene` (main menu) never shows a prospective row.
- **Keyboard entry:** the game-over initials field is focused by default; **A–Z** / **Backspace** edit it and refresh the prospective row, **Enter** auto-submits once three letters are entered, and **Tab**/arrow keys move focus (GDD §5.1). No on-screen keyboard is used.
- **Stub retirement:** the earlier `GameOverScene` stub (`readLeaderboard` / `saveScoreEntry` / its local `LeaderboardEntry` and `LEADERBOARD_STORAGE_KEY`) has been removed in favour of the module.

> **Outer loop — Candidate D chosen and shipped** — the score table, settings and the single run checkpoint are everything that survives a run today: the game has an inner loop (seconds) and a middle loop (a run) but **no outer loop**, and game over is final (GDD §4.6). Four decision-ready candidates — **Contested Regions / Home World**, **Salvage Fleet**, **Signal Decode** and **Hangar War** (a hex frontier around the hangar, i.e. Contested Regions wrapped around the Salvage Fleet) — are outlined, compared and ranked in [`docs/OUTER_LOOP_CANDIDATES.md`](docs/OUTER_LOOP_CANDIDATES.md) (AH-0MVNSSY9L001P1CC, AH-0MVTE4EOS008RMQ7), the sibling catalogue of [`docs/CLASSIC_ENEMY_RESEARCH.md`](docs/CLASSIC_ENEMY_RESEARCH.md) and [`docs/CLASSIC_POWERUP_WEAPON_RESEARCH.md`](docs/CLASSIC_POWERUP_WEAPON_RESEARCH.md). The producer **chose Candidate D — Hangar War on 2026-10-29** (recorded in that document's *Producer decision record* and in GDD §8), shipped as Candidate B's MVP plus one ring and built by **AH-0MVU3VNJI00066YE**: the one-ring MVP is budgeted at **5–15 minutes per hex** (ring 1's six hexes → **30–90 minutes**; ring 2's twelve → **60–180 minutes**), boss and weapon strength are **known ahead** so the ring is a set of strategic choices rather than a checklist, and taking the single weapon hex early (risk) versus grinding the ring first (safety) supports different playstyles. Two progression rules apply to every candidate: a reduced **fleet** starting kit, and mini-bosses that introduce a weapon the player must first defeat and then may use — the shipped run loadout (six slots plus Extra Life and Mystery UFO) is untouched. **Both phases of the build are shipped.** Phase A — the hangar slice, Candidate B's MVP — is specified in GDD §8.1 (entry surface and mode separation, unlock tree, salvage banking, and the `ai_hell_hangar_war` persistence/migration rules), verified end to end by `src/scenes/hangarWar/hangarSlice.integration.test.ts`. Phase B — the first hex ring, with **ring 2 playable** and every ring generated from the war seed (rings 1 and 2 included; the authored ring table and CSV seeds are retired, there is no authored ceiling, and deep rings repeat catalogue grants via the level-scaling rule, Q3 = A) — is specified in GDD §8.2: a hex map with known-ahead intel, the capture cycle (deploy for exactly one campaign level → beat that level's wave-5 mini-boss → bank salvage → **spend the ship that flew** (its hull, active weapons/modifiers and their permanent levels, on win or loss — a battle spends **ownership only**, so the bought permanent levels are retained and a normal-price re-purchase restores the retained level) → the weapon enters the hangar → leave a defending bot (which keeps the run's permanent weapon levels, power-up levels and owned consumable charges in its stored rating, AH-0MWH42DWQ004SAOJ) → secure the ring), the **algorithmic** defence resolver and frontier tick (aggression rises **1–2** a tick to a ceiling of **9**, attacks are scaled **+15 %** per point of aggression with **±10 %** seeded jitter, a **70 %** attack chance, and **a tie holds the line** — no battle is simulated), a **pre-emptive counter-push** that publishes a queued attack's **origin** and the **strike-or-hold trade** before a deployment (a **winning** deployment at that origin **defuses** it, parent AH-0MWL7P5T50030229), a between-sortie **defence report** showing the numbers behind every hold and fall, and **measured** timings — **39.4 min** for ring 1 (budget 30–90) and **57.8 min** for ring 2 (budget 60–180), with the rush line at 11.8 / 34.6 min and neither line dominant — re-measured on the shipped **one-level five-wave sortie** (AH-0MWCOWSVN003X81A, AH-0MWCOWTOR00994NA): the per-level arena honours each wave's `shootEnabled` gate, so the levels 1–3 opening is the no-fire sortie it is in the game and the weaker hexes are captured while the firing tail is lost, and each ring's deployments ramp in aggression as its hexes are taken. Ring 1 reads **in-window** of its derived window (9.4 min above the 30-minute floor) and ring 2 reads **within-tolerance** (2.2 min below the 60-minute floor, inside the 12-minute tolerance) — verdicts computed from the per-hex budget and recorded rather than re-worded, with the budget re-rulings tracked by **AH-0MWFDQ9EY004NO4X** (ring 1) and **AH-0MWFDQCFV007BZE5** (ring 2). The pair was then lifted by the game-faithful kill-drop mineral economy (**AH-0MWT5CRJ600382MS**: the arena pays salvage for every wreck instead of a fixed 18-point field). The figures moved 15.4/57.0 → 23.7/51.7 min when the producer's ring-1 ruling landed (honour the fire gate; ramp each ring's aggression with its captures, AH-0MWFDQ9EY004NO4X), then to 22.6 min when the then-authored ring-1 opening was retuned to aggression 1 (AH-0MWW28ET2002PNI8, since superseded by the seeded generator) then to 27.8/59.1 min under the modelled kill-drop economy, ring 2 to 60.3 min once hostile mineral **absorption** began re-dropping the swallowed count (**AH-0MWT5CSF8003CFQF**), then to 26.8/57.9 min after the 75 % one-per-category hold-full choice guarantee landed (F6, **AH-0MXF0K6XG008WR7Z**), and to 33.1/60.2 min when the on-route diversion bonus and its 2026-12-23 review follow-up changed the competent bot's pickup routing (**AH-0MXLSW8A6009B3KE**), then to 38.8/55.8 min when the arena began modelling the hex strength/weakness charge (**AH-0MXHFY230007CTR8**), to 39.3/51.1 min when the edge clearance term retired (**AH-0MXROBAX0002NNT0**), then to 39.3/57.3 min after the producer-approved Quake/Arc AOE radius increase (**AH-0MXTO6GDK003K79Y**), and to 39.4/57.8 min when bounded hazards were judged on their raw route (**AH-0MXROBKRU0035UDM**). **The ring-end win/lose gate is shipped too** (AH-0MVUVL2O2006W4QK): capturing a ring's final hex resolves the AI's **massed hangar assault** from the ring's stored numbers (held-ring defender sum vs. the ring's aggression mass scaled by the same `+15 %` per point and `±10 %` seeded jitter, a tie holding the line), a **repel wins the ring** and opens the next one, and a **fall is the hangar-falls lose state** — a **full campaign reset** of the hangar and the ring together with a fresh seed, preserving only the best score. Losing a run or a single hex battle never resets the hangar (the battle still spends the ship that flew, AH-0MWL5PAP2001XYYF); the defence report and the map announce both outcomes from the resolver's own record. The first **post-MVP** addition is shipped too (**AH-0MVWZYIWX0008C55**): every generated ring includes one **special-mission hex** whose capture pays a **hull with extra hit points** drawn deterministically from the catalogue's non-starter hulls — e.g. the `hull-3` **Juggernaut Hull** (5 starting lives at defence 15) or the grant-only `hull-4` **Vanguard Hull** (4 starting lives, `baseDefence` 3; AH-0MWJ51KUS005WQK6) — granted through the existing `resolveHexGrant` path and persisted under the same `ai_hell_hangar_war` key, with the offer **rotating between sorties** from the shared seeded RNG (deterministic for the save seed) and its reward **published in the map's detail panel before the player commits** (a `★ SPECIAL` tile tag plus the hull, description and extra lives in the panel). `hull-4` is **grant-only**: its ring gate is beyond every reachable ring, so it is never sold and a special mission is its only source. Both gyms exercise the reward, the rotation and the persistence through the same code the game runs. The second post-MVP pass (AH-0MVWZYQN8007SXIG) adds **hex variety** through the same generator (GDD §8.2 *Hex variety*): the generator assigns a `personality` from the bounded vocabulary (config-tunes through the shipped boss-profile seams plus exactly two shared combat mechanics — a projectile-slowing `nebula` and a reinforcement-summoning `summoner`, implemented once in `src/scenes/core/hexPersonalityMechanics.ts`), one optional `contract` per ring (an objective and a bonus in the shipped currencies, banked through the existing banking rule on capture, with no deadline clock) and one-off ring `landmark`s per ring (a `cache` that pays bonus salvage instead of granting). All three are published in the known-ahead intel before the player commits, validated loudly by `validateRingDefinitions`, and persisted under the one `ai_hell_hangar_war` payload by field presence; `GymHexWar` and `GymMiniBoss` exercise the intel and both mechanics through the same shared modules the game runs. Every generated ring — ring 1 included — gets one contract and one cache on distinct ordinary hexes and a personality roll per hex (**AH-0MWH4F375000X08G**, **AH-0MWJ4ZDXO007VDJS**); no ring authors its own rows.

#### Gym Index Entry Scene (dev tooling)

The gym index (`src/scenes/GymIndex.ts`, key `GymIndex`) is the **dev-mode playground**: it is reachable from the main menu via the **Gym Scene Index (dev)** button (clearly marked as a developer tool) rather than being the boot scene. It lists every gym scene for isolated testing:

- **Discovery is directory-dynamic (AC3):** the index enumerates `src/scenes/gym/` via Vite's `import.meta.glob` (see `src/utils/gymDiscovery.ts`) — there is no hard-coded scene list. Drop a new `Gym<Name>.ts` file into the folder and it appears on the index automatically (picked up on dev-server restart/HMR or rebuild, since `import.meta.glob` resolves at build time). `.test.ts` files are excluded, and the index itself lives outside the folder (`src/scenes/`) so it is never listed.
- **Enemy gym + selector (AH-0MV13G5EV008D41E):** the ENEMIES column carries a single **Fodder Enemies** row that boots the reusable `GymFodderEnemies` scene bare, plus a dedicated **Boss** row (scene key `GymBoss`) that boots the multi-phase Central AI scene directly. The Centipede chain (a wave opt-in rather than a CSV config) is **not** a separate ENEMIES row — it is surfaced as a dedicated **Centipede** option in the fodder gym's **in-panel enemy `<select>`** (`enemy-gym-select`), whose options are every non-boss `EnemyConfig` discovered from the CSV-backed registry in `src/data/enemy-configs.csv` via `loadAllEnemyConfigs()` plus that Centipede entry (AH-0MV4ZOIZR0086T66) — no hard-coded config list, so a **Save As…** entry appears on the next boot. Choosing an enemy rebuilds the scene through the shared `respawnFormation()` seam and reloads every panel control from the selected config; choosing **Centipede** swaps in the shared linked-chain formation (the same `CentipedeChain`/`Centipede` code `PlayScene` and `GymCentipede` run) and hides the config-tuning controls (its tuning is fixed). The current roster is **Scout, Diver, Tank, Phaser, Swarm, Asteroid** and **Harvester** (a large, slow, five-hit mineral-seeking roamer, GDD §4.1 E7), plus the eight classic-arcade archetypes researched in [`docs/CLASSIC_ENEMY_RESEARCH.md`](docs/CLASSIC_ENEMY_RESEARCH.md): the **Space Invaders** marching block (`march`), the **Galaga** tractor-beam `capturer`, the **Pac-Man** ghost personalities (`ghost-chase`/`ghost-ambush`/`ghost-flank`/`ghost-wander`), the **Centipede** linked chain, the **Robotron 2084** homing `grunt` horde, the **Defender** `raider`, the **Missile Command** telegraphed `orbital-strike`, and the **Frogger** `lane-traffic` hazard, plus the three net-new movement-path archetypes (GDD §4.1): **Swooper** (`swooper`, shared `swoop` path), **Sine Waver** (`sine-waver`, shared `weave` path) and **Looper** (`looper`, shared `loop` path), each with its own dedicated gym scene (`GymSwooper`, `GymSineWaver`, `GymLooper`). Bare `GymFodderEnemies`, `GymBoss` and `GymCentipede` are not listed as plain scenes (left column) — the real boss appears as its dedicated ENEMIES row and the centipede chain is reached through the fodder gym's dropdown.
- **Labels & ordering (AC4):** each gym entry's label strips the leading `Gym` from the file/class name (`GymScout` → `Scout`, `GymPlayer` → `Player`) and entries are sorted alphabetically. Selecting an entry starts that scene immediately (plain scenes by class-name key, the fodder row as `GymFodderEnemies`, the Boss row as `GymBoss`).
- **Collapsible groups (AH-0MW6OIQAA001YVGA):** the plain-scenes column has more entries than fit between the title and the bottom hint, so it renders **collapsible category groups** (`src/scenes/gymIndexGroups.ts`) instead of one long list: **Player & Combat** (AsteroidStress, Performance, Player, Rhythm), **Worlds** (Hangar, HexWar, Level), **Power-ups** (PowerUpLeveling, PowerUpsCombat, PowerUpsUtility), **Weapons** (WeaponLeveling, Weapons, WeaponTuning), **Tuning** (BotTuning, RechargeTuning) and **Minerals** (Minerals), plus an **Other** fallback for any discovered scene the category map does not know. A scene appears in exactly one group; a column that fits stays flat, so ENEMIES (3 rows) and Dev Utilities (1 row) render exactly as before while a column that outgrows the screen in future groups automatically. Each group is one header row with a `▸`/`▾` expand indicator; **clicking** a header or pressing **Enter**/**Space** while it is focused expands it, revealing its members directly below (tinted to stay visually subordinate to the header). Groups are an accordion — at most one expanded per column — and expansion is not persisted (a re-created index is all-collapsed). Row pitch comes from the shared fit maths, so every header and every expanded member stays on screen.
- **Keyboard navigation (AH-0MUDZFBYY008P7ZE):** the *visible* rows are registered with the shared `FocusManager` in reading order (plain-scene group headers + expanded members → ENEMIES → Dev Utilities), so collapsed members are never focusable. The index opts in to the focus manager's **grid** mode (AH-0MV1BKZ0J00946EX): the first row is focused by default and highlighted, **Left**/**Right** move focus between the three columns (wrapping at both ends and clamping to a shorter column's last visible row), **Up**/**Down** move within the current column (wrapping top ↔ bottom), and **Tab** / **Shift+Tab** keep their linear reading-order cycling. **Enter** / **Space** launch the focused member, or toggle the focused group header, through the same code path as a pointer click. Pointer interaction and **ESC** are unchanged (keyboard support is additive).
- **Back to the list (AC5):** every gym scene shows a shared "← INDEX" button (`src/utils/gymNavigation.ts`) that switches back to `GymIndex` — no reload needed.
- **Back to the menu (ESC):** press **ESC** in the gym index or any gym scene to return to the **main menu** (`MenuScene`) immediately — shared `addBackToMenuOnEsc()` in `src/utils/gymNavigation.ts`. Unlike the "← INDEX" button (which returns to the gym index), ESC always exits back to the main menu.
- **Level Gym (AH-0MUNU6MGM007CI45):** the left column also lists **`GymLevel`** (label **Level**), a parameterised level-playback gym. It is launched from the difficulty-curve editor (below) but is also reachable directly for a no-data smoke run. Passed a `LevelDefinition` (`{ level, name, waves }`), it plays the waves sequentially through the shared combat core, shows the level name plus `Wave n/N` in the HUD, and starts the ship with the **spread** and **dual** weapons equipped. Like every player-bearing gym it binds the arrow/WASD keys for the shared `_tickPlayer` control step and plays the shared spawn cue (`playSpawnSound`) as each wave spawns, so the launched level is fully playable and audible. Like the other gyms it extends `CombatScene` and offers the standard "← INDEX"/ESC navigation.

#### Difficulty-curve editor launch controls (AH-0MUNU6MGM007CI45)

The **Dev Utilities** column's **CurveSequencer** tool (`GymCurveSequencer`) generates a preview from the editable target curve. Its preview groups the generated waves into **level groups** of `CURVE_WAVES_PER_LEVEL` (3) consecutive waves and renders:

- one **Launch Level** button per group, which boots `GymLevel` with that group's full `LevelDefinition` (all its waves in sequence), and
- one **Launch Wave N** button per wave row, which boots `GymLevel` with just that single wave.

Editing the curve clears the preview (and its launch buttons) until **Regenerate** is pressed, matching the existing edit-to-clear behaviour. The pure helpers `groupWavesByLevel`, `toWaveDefinition` and `buildCurveLevels` (all exported from `GymCurveSequencer.ts`) back the grouping and are unit-tested independently of the scene.

**Per-wave variety.** The runtime sequencer is a pure function of its target, so a flat curve (every wave the same target) would otherwise compose three *identical* waves in a level. Regeneration therefore sequences each level group through `sequenceVariedWaves()`, which nudges a wave's target deterministically by at most `CURVE_WAVE_VARIATION_JITTER` (±2, growing across `CURVE_WAVE_MAX_VARIATION_ATTEMPTS` bounded attempts, alternating direction) until its composition differs from the earlier waves in the same level. Each launched wave keeps the designer's authored target on its `targetDifficulty` for display, and the nudge is derived from the wave's position rather than a mutable seed, so regenerating an unchanged curve reproduces the same waves exactly. This fixed the producer-audit rejection where launching a level from the curve editor played the same wave three times.

#### Adding a New Gym Scene (convention)

1. Create `src/scenes/gym/Gym<Name>.ts` with `export class Gym<Name> extends Phaser.Scene` (key `Gym<Name>`), or extend the shared combat core (`CombatCoreScene` / `CombatScene`) when the gym needs the player-control, auto-fire or collision/hit paths so it consumes the same code as the game (`GymPlayer` is the reference: AH-0MUAYB2XR007N10W). No registry edit needed — the index discovers it automatically.
2. In `create()`, call `addBackToIndexButton(this)` (from `src/utils/gymNavigation.ts`) so the scene can return to the index, and `addBackToMenuOnEsc(this)` so **ESC** returns to the main menu.
3. Add a `Gym<Name>.test.ts` next to it (excluded from the index automatically).
4. Keep the scene consistent with the game: gyms are the canonical parity
   reference, so an enabled gameplay object must run the **same code** as the
   shipped `PlayScene` (see [AGENTS.md § Game Architecture Conventions](./AGENTS.md#game-architecture-conventions)
   and `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §5.1), and add its row to the
   parity matrix in `docs/GYM_PARITY.md` (the docs guard fails until you do).

#### Test projects (unit / integration)

The suite is split into two Vitest projects (`vitest.config.ts`, with the
selection rule shared in `vitest.projects.ts` so the config and the guard test
cannot drift):

- **`unit`** — `environment: 'node'`, no DOM setup and no Phaser inline
transform. This is the fast TDD loop: `npm run test:unit`
(`npx vitest run --project unit`, or `/skill:test --type unit` via the
project test-type extension). It selects every test file whose own source — or
whose transitive project imports — needs neither a DOM global nor Phaser
(`import.meta.glob` counts as Phaser-adjacent because its targets cannot be
resolved statically).
- **`integration`** — happy-dom, `src/test/setup.ts` and the Phaser inline
transform: every Phaser/DOM-booting suite (`npm run test:integration`).
- **`e2e`** — gated `*.e2e.test.ts` suites that drive **real binaries** (today:
  the capture seek-index remux). Far too slow for the feedback loop, so it is
  excluded from the default run entirely: `npx vitest run --project e2e` or
  `/skill:test --type e2e`. Nothing in it is unique proof of behaviour — the
  same logic is covered by injected-subprocess tests in the `scripts/` unit
  suites; `e2e` only proves a real binary accepts the command and produces
  probe-able output.

`npm --silent test` (and `/skill:test --type full`) executes the **`unit` and
`integration`** projects only, so it remains the audit-accepted full-suite
evidence; the `unit` and `e2e` types use independent cache keys and can never
satisfy a full-suite AC. The
project-membership guard (`src/test/projectMembership.test.ts`) fails loudly if
a test file is selected by no project or by both, and asserts each project's
`include` list matches the classifier exactly.

Test-time CSV write safety (relative-fetch bridge, registry-only saves,
tracked-CSV guard) is documented once in
[`docs/dev/test-suite-timing.md`](docs/dev/test-suite-timing.md#tracked-csv-write-safety-in-tests).

Run verification suites from the work item's worktree, never from the shared
main checkout: another session's `implement.py finish` fast-forwards it
mid-run and can produce a red result for a commit that never existed
(AH-0MVVE2QFP002HSUD; see
[docs/dev/test-suite-timing.md](docs/dev/test-suite-timing.md#run-verification-suites-in-an-isolated-worktree-never-in-the-shared-main-checkout)).

Orphaned Vite dep-cache debris under the shared `node_modules/.vite` is reported
read-only by `scripts/vite-cache-hygiene.mjs` and cleared by the
quiescence-guarded `scripts/clean-vite-cache.mjs`; see
[docs/dev/test-suite-timing.md](docs/dev/test-suite-timing.md#the-cleanup-script).

`npm run build` is the production build gate: it bakes the audio, type-checks
(`tsc --noEmit`), bundles (`vite build`) and runs `npm run check-bundle`
(`scripts/check-bundle-hygiene.mjs`), which fails the build if any Node-only or
ToneForge marker leaks into the browser bundle.

The full suite runs **at the dev push**: the committed
[`.githooks/pre-push`](.githooks/pre-push) hook gates pushes to `refs/heads/dev`
and `refs/heads/main` with `run_tests.py --scope full --strict-git-env
--gate-commit <pushed sha>` and mirrors the run's cache entry into the main
checkout. Feature-branch pushes run no tests. `implement.py finish` reads that
cache entry after pushing and refuses the terminal transition with
`verdict=missing` ("no valid full-suite cache entry") when it is absent, so an
outdated or bypassed hook surfaces as a critical `test-failure` item rather
than as a silent gap (AH-0MW28RGA6008DFT1). Keep the hook current
(`wl doctor upgrade --dry-run`) and see
[docs/dev/test-suite-timing.md](docs/dev/test-suite-timing.md#the-dev-push-full-suite-gate-pre-push-hook)
for the gate's contract and the `missing` recovery.

Project test types are registered in
`.pi/skills_extensions/test/extension.json` — the supported project-local
mechanism for typed runs (see the test skill's "Typed runs" contract). The
current registration exposes `unit` (`npx vitest run --project unit`),
`coverage` (`npm run test:coverage`) and `e2e` (`npx vitest run --project
e2e`); `full` falls back to the `npm --silent test` suite command. Each
non-`full` type writes its own cache key, so `/skill:test --type unit` can
never masquerade as full-suite evidence.

**Committed fixtures live next to the harness.** Reusable test data is
committed under `src/test/` and never read from the gitignored `recordings/`,
so a reproduction survives a clean clone. `src/test/powerUpEffectFixtures.ts`
owns the Shield/Bomb effect-path doubles, and
`src/test/sixSlotLoadoutFixtures.ts` rebuilds the three six-slot loadouts from
the RCA of AH-0MVVF0POV001JNKX (ticks 4540 and 5899 of the recorded run, plus
an ordinary below-cap mix) through the real `PowerUpLevelStore`,
`EffectsRegistry` and `Player.equipWeapon` seams; the HUD ↔ slot-model
agreement tests in `src/ui/HUD.test.ts` replay them (AH-0MVVJRFDV007OI49).
Fixtures are *states*, not expectations — the tests derive every expected
number from `resolveSlotState`/`POWER_UP_SLOT_CAP`.

#### Test execution and timing expectations

| Goal | Sanctioned command | Cache key |
|---|---|---|
| Audit-accepted full-suite evidence | `npm --silent test` / `/skill:test --type full` | `test_type: full` over `unit` + `integration` |
| Fast TDD loop (non-Phaser files) | `npm run test:unit` / `/skill:test --type unit` | independent `unit` key |
| DOM/Phaser suites only | `npm run test:integration` | not cached as full-suite evidence |
| Coverage thresholds | `npm run test:coverage` / `/skill:test --type coverage` | independent `coverage` key |
| Real-binary e2e (not in the default run) | `npm run test:e2e` / `/skill:test --type e2e` | independent `e2e` key |

**Wall clock is load-sensitive** — the same full suite spans roughly 58 %
between an idle and a contended 16-core host, so every quote below records the
load it was measured under. The repeatable procedure (and the cache/load
evidence) lives in
[docs/dev/test-suite-timing.md](./docs/dev/test-suite-timing.md).

Measured after the timing work landed (2026-10-20, 16 cpus, final validation
AH-0MVF6W8NC006RT2B): each figure carries the load it was taken under, because
the same suite spans ~58 % between a quiet and a contended host.

| Scope | Files | Tests | Wall clock | Load 1/5/15 |
|---|---:|---:|---:|---|
| `unit` | 141 | 2,517 | **83–101 s** (43.5 s at load 26.5 when the split landed) | 24–44 |
| `integration` | 139 | 3,620 | ~250–350 s | loaded (varies) |
| full `npm --silent test` | 280 | 6,137 (6,127 passed + 10 expected fail) | **346.56 / 370.75 / 408.96 s** | 12.7 / 15.4 / 24.7 |

**The timing target is qualitative, not a wall-clock number** (producer
decision, 2026-10-20, option (a) of AH-0MVGRR51H008WP2N). The suite is expected
to (1) contain **no wall-clock waiting** — deterministic boot is the default and
every wall-clock wait has been replaced by `advanceGame`/`stepGameUntil`, both
enforced by guard tests; (2) be **deterministic and repeatable under load** —
three consecutive full runs at load 12.7–24.7 were green with no retries; and
(3) keep **real-binary work out of the default run** — the ~140 s ffmpeg promo
compile lives in the gated `e2e` type. Halving the wall clock was evaluated and
is not achievable under the current constraints: the residual cost is the
per-file Phaser transform/import under `isolate: true`, and every lever that
attacks it either breaks test isolation (`isolate: false`) or removes coverage
from the audit-accepted suite. Report measured figures **with their load**; do
not chase a number.

#### Testing conventions (deterministic scene boot)

Phaser suites boot a real `Phaser.Game` through `bootScene()`
(`src/test/gameHarness.ts`). Boot is **deterministic by default**: the live
requestAnimationFrame loop is stopped before its first frame and the scene is
booted with fixed-delta `game.step` calls (150 ms of simulated time, matching
the legacy settle window), so the state a test observes is identical on every
run, independent of wall-clock frame timing and host load. The loop is then
resumed so tests that `await` a scene transition (for example the game-over
flow) still work. The legacy real-time boot (`setTimeout(150)` wall-clock
sleep) was deleted — it cost ~89 s of sleeping per full run and made
post-boot assertions flaky under load.

- **Drive behaviour with explicit `scene.tick(dt)`**, accumulating deterministic
  time and polling for the expected condition, rather than wall-clock waits.
  This is the established idiom for former flakes (AH-0MTFTIZX7005DNFW,
  AH-0MTFSM3IR001QR0C, AH-0MUHA0MMP001DZ5C).
- **Anchor the shared beat clock before asserting fire cadence.** Player
  auto-fire is phase-locked to an 80 BPM grid (`src/utils/beat.ts`) whose
  elapsed time accumulates across every frame the scene has ticked — under the
  legacy wall-clock `bootScene` wait that included an unpredictable number of
  real animation frames. A
  freshly equipped weapon fires on the *next* grid tick — up to a full fire
  interval away — so advancing a fixed sub-beat `dt` only delivers that shot
  for some boot phases, which makes cue/cadence assertions load-sensitive
  (AH-0MVF2HCPV003PQR4). Reset and re-attach the clock before equipping:
  `scene.getBeatClock().reset(); player.setBeatClock(scene.getBeatClock());`
  then `equipWeapon(...)` and tick a short frame to deliver exactly one
  volley (`PlayScene.test.ts` per-weapon fire-audio and `GymWeapons.test.ts`
  AC2 use this idiom).
- **Advance Phaser timers with `game.step`, not wall-clock waits.** A
  production `this.time.delayedCall(...)` transition — for example the
  `VICTORY_TRANSITION_HOLD_MS` victory hold before `GameOverScene` — is driven
  by the scene's Phaser `Clock`, which `scene.tick(dt)` does **not** advance.
  Stop the live loop and pump the clock with the shared
  `stepGameUntil(game, label, predicate)` helper from `src/test/gameHarness.ts`;
  it polls the transition state and fails loudly with the simulated step
  budget if the condition is never met. This replaces `await`-ing a
  `setTimeout` that can be missed under full-suite parallel load
  (AH-0MUYALJ9S0002XXZ).
- **Resolve an open hold-full mineral choice; a paused scene ignores time.**
  `openMineralChoice()` calls `setPaused(true)`, and a paused `PlayScene`
  makes both `scene.tick(dt)` and `game.step` no-ops: the scene clock —
  including a pending `this.time.delayedCall`, e.g. the
  `VICTORY_TRANSITION_HOLD_MS` victory hold — freezes until the choice is
  resolved. A deterministic walker whose auto-fire fills the hold mid-walk
  (the SceneNavigation AC4 boss-kill loop did exactly this) silently burns
  its whole step budget. Steppers must therefore resolve an open choice
  through the shared resolver `resolveMineralChoiceIfOpen(scene)` /
  `resolveOpenHoldFullChoice(game)` (`src/test/gameHarness.ts`, consolidated
  by AH-0MWFLOWI6007WVZI): `stepGameUntil` and the navigation suite's
  `stepUntil` accept `{ resolveHoldFullChoice: true }` to do this between
  steps, and a walk that expects the run to keep advancing opts in (the AC4
  kill/victory wait, AH-0MWFLOUVH006GAPT). The shipped game also no longer
  opens a hold-full choice once the run has **finished** —
  `_requestHoldFullChoice` / `_flushPendingHoldFullChoice` no-op when
  `runFinished` is set (AH-0MWFLOYBY001POST) — so a won run's victory
  celebration leads straight to `GameOverScene`. When a walk still stalls,
  the exhaustion error from `stepUntil`/`stepGameUntil` names the blocking
  state (`paused`, `isMineralChoiceOpen()`, run-finished, boss HP, transition
  timer): read it instead of widening the step budget (AH-0MWFJUQCV005SEJ4).
- **Never wait on wall-clock time — advance simulated time instead.**
  `await new Promise((r) => setTimeout(r, 350))` lets an unpredictable number
  of animation frames drain, which is exactly what made suites flake under
  full-suite parallel load. Use the harness helpers:
  `await advanceGame(booted.game, 350)` (fixed-delta `game.step`, loop state
  preserved, instant) to replace a settle wait, and
  `stepGameUntil(game, label, predicate)` when you need to advance until a
  condition holds (e.g. a `time.delayedCall` transition). Vitest fake timers
  are the alternative for non-Phaser code. A repo-level guard
  (`src/test/wallClockWaitGuard.test.ts`) fails if a wall-clock wait reappears
  in a test file outside its documented, self-pruning allow-list
  (AH-0MVF6VVDP003L39A).
- **Isolate deterministic suites from the random asteroid spawner.** The
  offscreen asteroid (and Levels 4–10 Harvester) spawner plans its releases from
  `Math.random()` and releases them by elapsed wave time, so a `scene.tick(dt)`
  mid-test can add an entity to `getEnemies()` and desync a `before`/`after`
  snapshot. Suites that snapshot the entity list opt out after boot with the
  public `scene.setAsteroidSpawnerEnabled(false)` seam (the `PlayScene.test.ts`
  and `PlayScenePause.test.ts` suites do), and compare captured entities by
  identity where a list is involved (AH-0MUZDXF2U001MJW1).
- **Reuse one game *shell* per file where a fresh scene reset is safe.**
  Constructing and destroying a whole `Phaser.Game` per test dominated the
  boot-dense gym suites. `createReusableBoot()` (`src/test/gameHarness.ts`)
  lazily boots one game per file and every `reuse.boot([...])` creates **fresh
  scene instances** on it: queued scene ops from the previous test are drained
  first, each old scene is shut down and destroyed, and only then are the new
  instances added, so per-test state isolation is identical to a fresh game.
  Adopted by `GymPowerUpsCombat.test.ts`, `GymPowerUpsUtility.test.ts`,
  `GymMinerals.test.ts` and `GymFormationScene.test.ts`, which cut ~17 % off
  their test phase in a load-matched comparison (AH-0MVF6VZG9000AN6E). Suites
  that keep per-test `bootScene()` boots do so because their reset is not
  provably safe with one shared canvas: `PlayScene.test.ts` (every test injects
  a different campaign/level fixture and asserts across a scene restart),
  `CombatScene.equivalence.test.ts` (each test compares a distinct
  scene-class/host combination), and suites that replace the DOM host with
  `document.body.innerHTML` (`GymWeapons`, `GymPlayer`, `GymFodderEnemies`, …).
- **Never weaken an assertion to hide a flake** — fix the nondeterminism at its
  source (assertions stay exact; a guard may poll with bounded deterministic
  ticks and fail loudly with diagnostic state).
- **Pin the campaign for wave-progression suites.** The default sequenced
  campaign is generated per run from a `Math.random()`-derived seed, so its
  wave composition varies. The `PlayScene — playable run` and
  `PlayScene — boss encounter` suites, `SceneNavigation.test.ts` and the
  shared-boss `CombatScene.equivalence.test.ts` therefore opt out of sequencing
  (`localStorage` `ai-hell-game-rules` → `sequencedWavesEnabled: false`) and run
  the deterministic static `LEVELS`; the sequenced path keeps its dedicated
  suites (e.g. the CSV-backed level-name and sequenced-campaign tests). The
  default candidate pool excludes `asteroid` (and the Harvester), so a
  sequenced wave can never emit a group that `waveEnemyCount()` counts but the
  kill path never un-counts (AH-0MUR1HZLQ001ELX9).
- **Boss-reach helpers assert loudly.** `reachBoss()` / `timeOutToBoss()` exit
  on the WaveManager's `bossTriggered` / `bossActive` state (not the
  later-spawned `getBoss()` entity) and throw a descriptive error naming the
  wave/accounting state if the boss was never reached, so a regression fails at
  the helper instead of as an unrelated assertion later
  (AH-0MUNVVWWC0015JTM).
- **Bump the file-level `testTimeout` for subprocess-spawning E2E suites.**
  `scripts/build-audio.test.ts` drives the documented shell/CLI entry points by
  spawning real `bash` + `node` subprocesses; under full-suite parallel load
  that process startup can exceed the Vitest default 5 s and report a spurious
  timeout even though the pipeline is fast. Such suites opt in with
  `vi.setConfig({ testTimeout: 30000 })` (the full-game suites use 120000,
  including `PlayScene.test.ts`'s ten-level boss walk — its heaviest AC4
  victory test was raised from 60 s after breaching that ceiling under
  full-suite parallel load, AH-0MVF2H4UL007IJT4 — and the `PlaySceneHUD.test.ts`
  AC4 level walk, AH-0MVHCC9XI007DARU) rather than weakening assertions
  (AH-0MV5L6CP4007HQP3).
- **Bump the file-level `testTimeout` for heavy property sweeps too.**
  `src/utils/weaponLevels.test.ts` sweeps every weapon across levels 0..100
  for every tunable variable; the sweep is pure computation and normally
  completes in well under a second, but under full-suite parallel load it
  breached the Vitest default 5 s and reported a spurious timeout. It opts in
  to `vi.setConfig({ testTimeout: 30000 })` for the same reason as the
  subprocess suites above — headroom for load, never weaker assertions
  (AH-0MVF7CKRX005ZAP6).

#### Automated gameplay capture (dev tooling)

Gameplay video can be produced automatically — no manual screen recording —
with the opt-in `npm run capture` command (spike AH-0MUWMFF3C002WOBK; audio
added by AH-0MUWTNPYJ0031FQE):

- **One command (full run):** after `npm install` + `npm run capture:install`
  (which installs Chromium **and** provisions the pinned VP9-capable ffmpeg
  revision `1013` the seek-index remux needs — no system ffmpeg),
  `npm run capture` boots the game in headless Chromium (Playwright), records
  the shipped **in-game demo** (the survival-first bot plays itself) from the
  **start of play through a complete run to game over**, keeps recording a
  **tail** (default **5000 ms**) after the run ends, and writes a playable
  WebM to `capture-output/` (git-ignored). Every delivered clip is made
  **seekable** automatically — a packet-preserving `-c copy` remux that adds
  Duration/SeekHead/Cues so VLC can fast-forward and scrub, with no re-encode —
  using that pinned ffmpeg `1013` build (re-provisioned lazily at capture time
  if it is missing); only if no capable binary exists does it deliver the
  unseekable clip with the last-resort warning, so the capture itself never
  fails on ffmpeg. The end is detected from the
  dev-gated **`aihell:run-ended`** page signal (`{ won, score }`, also
  mirrored to `window.__aiHellRunState`), so a victory or defeat stops the
  recording after the tail. `--tail <ms>` changes the tail and
  `--max-duration <ms>` (default `1800000` = 30 min) bounds the recording;
  **hitting the cap without a signal reports it and exits non-zero**, so a
  capped clip is never presented as a complete run. Pass `--scripted` (or
  `--duration <ms>`) for the legacy fixed-length key-plan clip. Other options:
  `--output <path>`, `--headed`, `--warmup <ms>`, `--port <n>`, `--json`.
  The command prints progress milestones and a recording heartbeat (elapsed vs
  cap) to stderr so a long capture never looks hung, and fails fast with the
  fix if `playwright`/Chromium is missing. It probes the produced clip
  (resolution, duration, non-black fraction, colour variety, frame motion) and
  decodes the recorded **Opus audio** (track count, peak, RMS), then **exits
  non-zero** if the clip is black/static **or** has no non-silent audio track,
  so it can gate a future job. The recording is **streamed to disk while it
  records** (`<stem>.partial.webm`, renamed to `<stem>.webm` on success), so a
  long run's memory stays bounded instead of growing with its length, and a
  **failed** run keeps the bytes already recorded: the CLI prints one
  actionable salvage line (what failed, bytes kept, the `.partial.webm` path,
  the next action) and exits **non-zero** instead of losing the run. A clip
  above the **32 MiB** probe threshold is probed by streaming the written file
  back over the capture dev server only when the output is **inside the
  repository root**; an output outside the root (e.g. `--output /tmp/…`) falls
  back to the in-page prefix probe and reports why in
  `probeSource`/`probeSourceReason` rather than failing. The documented
  `< 512 MiB` node budget is the heartbeat-sampled `node.peakRssBytes`
  **during recording**, not whole-process RSS: the 2026-11-01 A/B found the
  process high-water mark (~767–784 MiB) at Vite boot, path-independent. See
  [docs/dev/gameplay-capture.md](./docs/dev/gameplay-capture.md#long-run-memory-budget-and-failure-salvage).
- **Discover dev scenarios (`--list-scenarios`):**
  `npm run capture -- --list-scenarios` prints every implemented
  `--scenario` value plus its one-line effect, straight from the shared
  registry (`scripts/capture-scenarios.mjs`) that the game resolver also
  reads — so the list can never drift from what the game accepts. A promo
  entry's line also names its bot-tuning preset and editorial categories.
  It boots **no browser or server** and exits `0`; add `--json` for a
  machine-readable array `[ { "name", "effect", "kind", "preset"?, … } ]`
  carrying the promo metadata (`preset`, `promoLevel`, `categories`, `seed`)
  alongside the original `name`/`effect` fields.
- **Promo scenarios (`--scenario <promo-name>`):** the catalogue pairs each of
  the **twelve curated promo scenarios** with a bot-tuning preset and a
  hand-authored promo wave, so a promo clip covers a deliberate editorial
  beat instead of whatever the current run contains. Discover them with
  `npm run capture -- --list-scenarios`, record one with
  `npm run capture -- --scenario promo-blitz-hook`, or record the whole
  catalogue with `--all-scenarios` (the twelve promos come first, hook
  first, followed by the `boss`/`defeat` shortcuts). A promo clip is
  **bot-flown**: the Watch Demo bot plays the scenario's single promo level
  with its named preset and fixed seed, and the recorder stops on the
  run-ended signal — there is no freeze/release step. Scenarios are dev-only
  (`import.meta.env.DEV`), so production builds ignore the URL parameter.
  Every scenario, its effect, preset and editorial categories are listed in
  [docs/dev/gameplay-capture.md](./docs/dev/gameplay-capture.md#promo-scenarios-kind-promo).
- **Promo compilation (`npm run capture:promo`):** plans an edit from the
  recorded action and renders it with the `vidc` CLI from the sibling
  `video_compiler` repository. The planner (`scripts/render-promo.mjs`) reads
  each capture's action-intensity series (the series/anchor helpers live in
  `scripts/capture-series.mjs`), cuts an **intensity arc** — 8.4 s high → 8 s medium → 8 s medium+ →
  10 s very high of gameplay — writes it as an editable `.otio` timeline
  (`capture-output/promo.otio`), and hands that document to `vidc render`, which
  probes and compiles one normalised MP4 (optionally in several platform
  formats). The arc is the command's only behaviour: there is no flag to select
  or disable it, and its bands/thresholds live in one config object
  (`scripts/intensity-arc.mjs`). Consecutive cuts are joined by a
  **dip-to-black** — a 333 ms fade out, a 250 ms hold on pure black and a
  333 ms fade in (`--fade-duration` / `--hold-duration`, overridable) —
  composed in the `.otio` as two `fade` transitions around a pure-black filler
  clip, because `vidc` has no native fade-to-black. The fades overlap the
  filler, so the holds extend the rendered timeline instead of consuming
  gameplay: 34.4 s of gameplay renders as ≈35.15 s. Captures with no usable series are
  skipped with a warning; `--dry-run` prints the plan and the `vidc` argv without
  writing or rendering. AI_Hell keeps no FFmpeg logic and no output validation
  of its own. See
  [docs/dev/gameplay-capture.md](./docs/dev/gameplay-capture.md#compiling-captured-clips-with-vidc)
  and
  [docs/dev/action-intensity.md](./docs/dev/action-intensity.md#751-the-promo-edit-consumes-the-series-current-consumer).
- **Hangar War screens (`--hangar`):** `npm run capture -- --hangar` drives the
  normal menu (**Tab** from the focused **Play Game** control to the adjacent
  **Hangar War** button, then **Enter**), records the `HangarScene` screen for a
  short hold, then hands the bot over to the **shipped Hangar War attract
  traversal** — the hex map and the weakest-adjacent-hex deployment — for
  `--duration` ms (default 15000; a screen has no run-end signal, so the window
  is fixed). It enables the dev-gated `hangarWar` menu flag before boot (the
  control is otherwise hidden), and after the warm-up it reads the dev-gated
  director's `activeSceneKeys()` snapshot, failing with an actionable error
  unless `HangarScene` is active and the traversal hub started — so neither a
  lost activation nor a clip resting on the hangar's loadout selector can be
  recorded as a success. The default demo path asserts its own target too:
  **Tab → Tab → Enter** reaches **Watch Demo** now that the Hangar War control
  sits between `Play Game` and `Watch Demo`, and the capture fails loudly
  unless `PlayScene` is active. A still screen is accepted on its render
  evidence (non-black, colourful, decodable, usable frame rate) rather than on
  gameplay motion and audio, which a UI screen never has
  (AH-0MVWMUQUC003WXF5). The two Hangar War screens
  (`HangarScene`, `HexMapScene`) are also capturable
  targets in `capture:scenes` configs; see
  [docs/dev/gameplay-capture.md](./docs/dev/gameplay-capture.md#hangar-war-screens---hangar-and-capture-targets).
- **Batch clips (`--count n` / `-n`):** `npm run capture -- --count 3` records
  **3 clips in one process** — one Vite dev server and one browser, a fresh
  page per iteration, no state leaking between clips. With `--output
  demo.webm` the clips are `demo-1.webm`, `demo-2.webm`, `demo-3.webm`; with
  no `--output` each clip appends a 1-based index to one batch timestamp. A
  failed iteration does not abort the rest, and the process exits non-zero if
  any clip failed.
- **Batch scenarios (`--all-scenarios`):** `npm run capture -- --all-scenarios`
  records **one video per registered dev scenario** in a single process — one
  Vite dev server and one browser, a fresh page per scenario, per-item failure
  isolation — and prints an aggregate summary that exits **non-zero** if any
  scenario failed or hit the `--max-duration` cap (AH-0MV6JGQFK007MXGX). The
  set is read from the shared registry, so it matches
  `npm run capture -- --list-scenarios`; the default no-scenario demo run is
  **not** included. Boss/defeat clips still freeze-and-release through the
  page-side handle, while a promo clip is a continuous bot-flown run recorded
  until its run-ended signal (no release step), so each scenario takes the
  lifecycle its registry `kind` requires. Combine with **`--count n`** for
  **`N x all`**: n clips of every registered scenario in one process,
  scenario-major order, each named with a per-scenario iteration suffix.
  `--output <dir>` is a directory (`<dir>/<scenario>.webm`, or
  `<dir>/<scenario>-<n>.webm` with `--count > 1`); without it files default to
  `capture-output/<scenario>-<timestamp>.webm` and an existing file is never
  silently overwritten (a `-<n>` suffix is used).
- **Multi-scene capture (`capture:scenes`):** `npm run capture:scenes --
  --config scenes.json` records several **capturable scenes in config order**
  (the dev gyms plus the shipped Hangar War screens `HangarScene` and
  `HexMapScene`) and
  compiles them into **one WebM**, with a page-side **fade to black and back
  (0.25 s each way)** between consecutive scenes (AH-0MUX2NLFZ00128WC). One
  Vite server, one browser, one page and **one continuously running
  `MediaRecorder`** span every scene, so no relaunch or navigation breaks the
  recording; the CLI validates the JSON scene list **before** anything boots
  (`target` + `playMs` + `captureMs`, optional `label`) and the in-page
  director (`window.__aiHellCaptureDirector`) switches scenes behind the fade.
  Each switch stops every other running scene and brings the requested one to
  the top, so exactly one scene is recorded at a time regardless of Phaser's
  registration order (AH-0MVNWJ5FH006QD8V). An entry may also carry an
  optional `setup` object that configures the scene's content — a
  `LevelDefinition`-shaped level and starting wave, the formation `enemy`, the
  player loadout (`player.weapons` / `player.timedWeapons`), `powerUps` levels
  and a determinism `seed` — which makes the previously parameterised
  `GymLevel` / `GymFodderEnemies` capturable and reproduces the same content
  for the same seed (AH-0MVNW7U5G003SNO6). The arc fields
  `player.weaponLevels`, `mineralReward` and `bossHitsRemaining` extend that
  setup; the shipped `examples/teaserVideoScript.json` is the seven-beat
  **excitement-curve arc** (opening spectacle → humble origins → first steps
  up → escalation → mini-boss → reprise → main boss) with deterministic
  pay-offs and pinned seeds (AH-0MVRMFRSO004H9JM), while
  `examples/scenes.json` is the **gym showcase** — one worked entry for every
  gym scene under `src/scenes/gym/` — plus one static entry for each Hangar
  War screen. Entries may also target
  the shipped game (`target: "PlayScene"`) with a
  `seed`/`level` and a multi-wave-aware window (`minWaves`, `maxCaptureMs`), so
  a promo shows real generated campaign gameplay mixed with gym demos
  (AH-0MVE01EY0008QEVX). A Hangar War screen accepts an optional setup with
  only `demo`/`demoDwellMs` (`demo: false` records the static screen);
  `examples/scenes.json` carries one such entry per screen. Output is a single
  `capture-output/scenes-<timestamp>.webm` (or `--output
  <path>`), and `--json` reports per-scene `{ target, playMs, captureMs,
  startMs, endMs }`, the total duration, the output path and whether the fades
  were verified in the recording. The director is dev-only
  (`import.meta.env.DEV`) and rejects unknown/parameterised gym scenes, so the
  shipped bundle and `npm run check-bundle` are unaffected. Config schema,
  watchable scene list and fade/timing details: see
  [docs/dev/gameplay-capture.md](./docs/dev/gameplay-capture.md#multi-scene-capture-capturescenes).
- **Diagnostics (`--diagnostics`, off by default):** adds per-chunk CDP payload
  sizing (count/max/p50/p95), node RSS at each heartbeat, the page heap at clip
  end, and a CDP pipe transport tap that classifies an overflow (method +
  binding name + pending bytes) instead of guessing. It writes
  `<stem>.diagnostics.json` next to each clip — additive, so a failed write
  never fails the clip — and a normal capture stays byte-for-byte unchanged.
  See
  [docs/dev/gameplay-capture.md](./docs/dev/gameplay-capture.md#diagnostics---diagnostics).
- **How it works:** `scripts/capture-gameplay.mjs` starts the Vite dev server
  programmatically, installs a page-side Web Audio tap (wrapping
  `AudioNode.prototype.connect` so the game's shared master gain is mirrored
  into a `MediaStreamAudioDestinationNode`), muxes that audio with
  `canvas.captureStream(60)`, drives `MediaRecorder` inside the page, and
  records the **in-game demo** by activating **👁 Watch Demo** through the
  normal menu path (**Tab** to it, then **Enter**; the gesture also resumes
  the audio context); the default path then waits for the run-end signal and
  records the `--tail` after it (bounded by `--max-duration`). With
  `--scripted` it instead replays the scripted key plan from
  `scripts/capture-bot.mjs` as real Playwright input (**Enter** starts **Play
  Game**). The mode helpers (`resolveCaptureMode` / `captureStartKeys`), the
  run-lifecycle helpers (`waitForRunEnd` / `summariseCaptureRun` in
  `scripts/capture-run-lifecycle.mjs`) and the video/audio verification
  predicates are pure and unit-tested in `scripts/capture-gameplay.test.ts`.
- **Fully opt-in:** the tool lives under `scripts/` and is never imported by
  `src/` (the audio tap is injected page-side, so the shipped bundle is
  untouched), `playwright` is a devDependency, and `npm --silent test` (the
  `unit` + `integration` full suite) / `npm run build` are unchanged. Output is
  WebM/VP9 **with the game's own Opus audio** (no MP4 — the Playwright-bundled
  `ffmpeg-1011` is a minimal build with no VP9 encoder, and the provisioned
  revision `1013` build is used only for the packet-preserving seek-index
  remux); runs are not yet
  frame-reproducible because wave/spawn RNG is unseeded.
- **Recommendation, rejected alternatives and measured CI cost:** see
  [docs/dev/gameplay-capture.md](./docs/dev/gameplay-capture.md).

#### Frame-time performance measurement (dev tooling)

`npm run perf:measure` (`scripts/measure-performance.mjs`, AH-0MVXV0DER009ER70)
boots the dev build in headless Chromium with Playwright, runs a scene for a
fixed wall-clock window and reports the numbers a performance claim needs:
**p50 / p95 / max frame time**, **effective FPS** (frames ÷ elapsed), **long
frame counts** (> 33 ms and > 50 ms) and the **sampled live entity counts**
(enemies, enemy bullets, player bullets, minerals). JSON goes to stdout and to
`--out <file>`; a human summary goes to stderr.

```bash
npm run perf:measure -- --seconds 60                       # PlayScene, 60 s
npm run perf:measure -- --scene GymPerformance --seconds 60
npm run perf:measure -- --cpu-throttle 4                    # mobile tier
npm run perf:measure -- --out before.json
npm run perf:measure -- --out after.json --compare before.json
npm run perf:measure -- --profile perf-output/gym.cpuprofile   # + CPU profile
npm run perf:measure -- --scene PlayScene --setup '{"demo":true,"seed":1,"startLevel":10}'
```

- **Reproducible 100-enemy worst case:** `--scene GymPerformance`
  (`src/scenes/gym/GymPerformance.ts`, AH-0MVXV0DT50028RF8) boots exactly 100
  late-game enemies on a fixed grid, all firing from the first frame, with no
  wave timeout, no mineral field and no formation drift — the reproducible
  scenario the 60 FPS budget is stated against. It runs the shared factory,
  fire dispatcher and combat loop (no divergent copy) and shows a live
  FPS/entity-count overlay. See
  [docs/PERFORMANCE.md § The stress gym](./docs/PERFORMANCE.md#the-stress-gym-gymperformance).

- **Find the playable enemy ceiling:** `npm run perf:sweep`
  (`scripts/perf-sweep.mjs`, AH-0MW5IUEX1004AZRH) walks the enemy load up in
  50-enemy steps — 50, 100, 150, … — with a seeded representative player
  loadout and a varying shoot/dive enemy mix, sampling each step for at least
  15 s and stopping at the first step whose **average FPS is below 30**: one
  command answers "how many enemies can we actually hold". See
  [docs/PERFORMANCE.md § Enemy-count sweep](./docs/PERFORMANCE.md#enemy-count-sweep).

- **Method:** frame times are the differences between consecutive Phaser
  `poststep` timestamps, sampled through the dev-gated page probe
  (`window.__aiHellPerfProbe`, `src/core/perfProbe.ts`; never written in a
  production build) — the game loop's real frame interval, not a bare
  `requestAnimationFrame` counter. Entity counts come from the shared
  `CombatScene.getPerformanceCounts()` seam, so the game and every gym report
  the same fields. The method string is recorded in every report.
- **CPU profiling (`--profile <file>`):** a Chrome DevTools
  `Profiler.start`/`Profiler.stop` capture over the measured window, summarised
  into coarse buckets (simulation, Phaser renderer/draw submission, ui, audio,
  GC, idle, native) plus a ranked hotspot list — the evidence an optimisation
  claim needs. Raw profiles stay local (`perf-output/` is gitignored).
- **Every report is self-labelling:** scene, requested duration, warm-up,
  CPU-throttle factor, method, host description and the **WebGL backend the page
  actually used** (`webgl` — headless Chromium falls back to SwiftShader), so a
  stored baseline is never compared against an unlabelled run.
- **CI-runnable:** JSON on stdout, non-zero exit on failure, `--json` to
  suppress the summary. Adding a pipeline job is a follow-up.
- **Fully opt-in:** the harness lives under `scripts/` and is never imported by
  `src/`; `playwright` is a devDependency (`npm run capture:install` installs
  Chromium). The pure maths (`scripts/perf-report.mjs`) is unit-tested without a
  browser.
- **Budget, reported fields, reference machine, noise floor and how to compare
  two runs:** see [docs/PERFORMANCE.md](./docs/PERFORMANCE.md).
- **Measured chrome costs are recorded too:** the ranked hotspot list, and the
  ablations behind it, live in the same document — e.g. the per-frame HUD row
  rebuild (destroyed and re-created a `Text` per row per frame) was worth 9 % of
  the measured window with a loadout on screen and is now a redraw-on-change
  plan in `src/ui/HUD.ts` (AH-0MVXV0FFJ0066EC8), while the player bubbles, the
  Options escort and the wave-timer bar measure inside the noise floor. See
  [docs/PERFORMANCE.md § Per-frame HUD rows](./docs/PERFORMANCE.md#per-frame-hud-rows-ah-0mvxv0ffj0066ec8).
- **Hot paths are also removed at the data-structure level:** the shared
  collision pass no longer compares every player bullet with every enemy
  bullet. A uniform-grid broad phase (`src/utils/spatialHash.ts`) indexes the
  player bullets once per pass, taking a seeded 300 × 300 fixture from
  90 000 candidate pairs to 699 with identical outcomes — and the stress gym's
  profile could not see that pass at all, because it disables the player's
  auto-fire. See
  [docs/PERFORMANCE.md § Collision broad phase](./docs/PERFORMANCE.md#collision-broad-phase-ah-0mvxv0emf001wvq1).

#### On-screen action intensity (research & decision)

The recorded measure of how much action is on screen during a run — and the
research/decision behind it — is documented in
**[docs/dev/action-intensity.md](./docs/dev/action-intensity.md)**
(AH-0MUZCSJXQ004TREN). The chosen approach is a **hybrid layered metric**:
a deterministic, O(entities) weighted on-screen object count (refined seed
weights — player bullets 0.5, enemy bullets / enemies / enemy explosions /
asteroids / drops per the document, player explosions 20, bosses / boss
explosions 5), plus a sliding **event-window** burst layer, normalised to a
`[0, 1)` `intensity` and smoothed into an EMA with a `burstiness`
derivative. It is recorded through the existing telemetry pipeline (a
`actionIntensity` field on the per-tick state, plus a derived versioned JSONL
time series joinable to captured WebM for highlight selection), is a strict
no-op when telemetry is disabled, and is implemented once in the shared core
so the game and gyms stay at parity. Implementation is tracked by the sibling
epic **AH-0MUZMTTYH008KVS2**; the metric is a *proxy* for excitement and must
be calibrated before it drives difficulty.

#### Same-seed evaluation harness

The reproducible evaluation of the bot — headless same-seed runs, metrics,
A/B comparison with confidence and the optional side-by-side capture plan — is
documented in **[docs/EVALUATION.md](./docs/EVALUATION.md)**
(AH-0MUY08XLD009K4W4). Run it with `npm run evaluate` (see the document for
flags, metrics and how to interpret the A/B confidence interval); it writes
`report.json` and `runs.jsonl` under the git-ignored `eval-output/`.

#### Automated balancing (batch)

The same harness also runs **automated balancing**: a batch of hundreds of
deterministic bot games against the real balance data files
(`src/data/enemy-configs.csv`, `ship-config.csv`, `difficulty-curves.csv`),
aggregated into full balance statistics (minerals, upgrades per choice id,
kills per archetype, asteroids, power-ups, avoidable hits, survival, wave and
level reached) with distribution summaries, written as versioned JSON plus a
human-readable report. Run it with `npm run evaluate -- --batch`; every batch
game now plays the **full shipped campaign** by default (bounded by an
`18000`-tick budget), and `--skirmish` opts back into the legacy single-level
skirmish. The default campaign batch models real wave/level progression
(through the shared sequencer, including `fixed`/`curve`/`dynamic` waves), the
shared hold-full upgrade-choice flow and the player's **weapon fire output**
(catalogue cadence, pattern, bullet lifetime, size, damage and AOE — resolved
from the run's ownership context), so `waveReached`, `levelReached` and
`upgradesSelected` carry real distributions; it does **not** model boss /
mini-boss encounters, VFX, formations or rendering, so treat a report as a
directional signal — see the **fidelity boundary** in
**[docs/BALANCING.md](./docs/BALANCING.md)** for the exact scope. That
document also covers the flags, the statistics
schema and how to interpret the distributions (epic AH-0MV1DLUZ8009OCJW),
plus the **tuning loop** (`--tune` baselines one declarative CSV edit against
an identical re-run and writes a versioned before/after comparison —
AH-0MV8Q5EYE001R715) and the **level-scaling curves & evidence**
(AH-0MVHT1M6O003PU7P): the campaign's per-level enemy-count multiplier
(1.00× → 2.00×) and per-kill power-up drop chance (0.09 → 0.025) live in
`src/core/levelScaling.ts`, are applied by `PlayScene` and the level gyms,
and are measured by same-seed baseline (curves off) vs post-change per-level
batches, with the scaling table, rationale and reproduction commands recorded
in `docs/BALANCING.md`.

#### Intended experience and periodic validation

Balancing evidence says what the game **did**; the intended experience says
what it is **supposed to do**. The committed targets artifact
`src/data/experience-targets.json` records a tolerated band per key metric
(survival, minerals, upgrades, wave/level progress, avoidable hits), derived
from a recorded bot batch. `npm run validate-experience -- <balance-report.json>`
checks a bot batch **or** a recorded human session against those bands, writes
a versioned JSON report plus a Markdown summary and **exits non-zero on
drift**, so the human experience can be reviewed on a schedule. Run it against
the human report `npm run record` writes, or against a fresh
`npm run evaluate -- --batch` report to catch a regression in the baseline.
See **[docs/EXPERIENCE_VALIDATION.md](./docs/EXPERIENCE_VALIDATION.md)** for the
targets, the tolerance rule, the report shape and a documented scheduling
recipe (AH-0MV7WVHU0000U775), and
**[docs/dev/experience-validation.md](./docs/dev/experience-validation.md)** for
the developer reference (CLI shell, pure core and tests).

#### Style matching from telemetry

The pipeline that makes the bot **match a recorded player's style** — extract
style features from a human recording, fit the structured bot's tunables to
them (the preferred path, which keeps every safety guarantee), optionally
clone the recorded actions, and evaluate whether the styled bot is measurably
closer to the human without regressing competence — is documented in
**[docs/STYLE_MATCHING.md](./docs/STYLE_MATCHING.md)**
(AH-0MUY08XXN003NV0I).

#### Configuration (CSV)

Enemy and ship tuning is held in committed CSV files — the **single, human-editable source of truth**. No code edit is needed to retune or add an archetype.

- **Files:** `src/data/enemy-configs.csv` (one row per enemy) and `src/data/ship-config.csv` (one row for the player ship). `enemy-configs.csv` carries a `#` comment header listing every column, the enum values and how to add entries; the `#` header is optional and is **not** preserved when the gym **Save** rewrites a file, so `ship-config.csv` is currently headerless.
- **Schema:** flat typed columns; colours use `0xRRGGBB`; `formationKind` is one of `v | diver | rect | swarm | orbital | single`; `shotPattern` is one of `none | aimed | spread | radial | orbital | coordinated`; the optional `weaponId` column selects any registered enemy weapon from `src/entities/enemyWeapons.ts` (`none | aimed | spread | radial | radial-bullets | coordinated | minefield | seeker | laser`), defaulting from `shotPattern` when blank and falling back safely to `aimed` for unknown/custom values (the shipped `diver`/`raider`/`phaser` rows select `minefield`/`seeker`/`laser`; see the enemy guide §8.7). Two coarse behavioural classification columns — `movementClass` (`formation | diver | chaser | patroller | roamer`) and `attackClass` (`contact | projectile | beam | area`, where `contact` is contact-only because every enemy damages on contact) — describe each archetype's movement/attack role for wave-design and balance tooling (AH-0MV29NWI1007NKN7; see the enemy guide §1.4 and the balance rules in
§1.5). `enemy-configs.csv` also accepts four optional spawn-range columns — `startXMin`, `startXMax`, `startYMin`, `startYMax` — where a genuine band makes each wave group (and the `GymFodderEnemies` formation) spawn at a random base inside it, while a missing column or `min === max` keeps the legacy scalar `startX`/`startY` (fully backward compatible). The classification columns are likewise optional for legacy files (absent values coerce to the documented defaults). The open `EnemyConfig` `[extra]` passthrough is **not** representable in flat CSV and is dropped for CSV rows (documented limitation).
- **Boot:** the entry point (`src/main.ts` → `src/core/boot.ts`) awaits the config store's `loadConfigs()` (`src/core/configStore.ts`) **before** constructing the Phaser game, so the first scene already reads the persisted values (a saved ship `controlScheme` survives a `npm run dev` restart). `loadConfigs()` reads both CSVs, parses/validates them with the CSV codec (`src/core/csv.ts`) and populates an in-memory registry, so `loadEnemyConfig` / `loadShipConfig` stay synchronous. A missing/malformed file — or a failed fetch — falls back to the built-in defaults without throwing.
- **Editing by hand:** edit a cell in `src/data/enemy-configs.csv` or `src/data/ship-config.csv`, save the file, and restart/refresh `npm run dev` — boot hydration re-runs and the new values are live.
- **Editing in the gym:** open **Gym Index → any Enemies entry** (or the **Player & Combat** group → **Player**), change the sliders/colour pickers/selects, then **Save** (overwrite the active row) or **Save As…** (append a new enemy row; the name is slugified and duplicate keys are rejected). The dev-server CSV plugin (`vite/plugins/configCsvPlugin.ts`) validates and writes the file atomically, then the client re-reads it so the running scene reflects the change.
- **Dev-only write path:** the write endpoint exists **only** under `npm run dev`. Production/static builds read the CSV bundled at build time read-only; **Save / Save As** are disabled there and the panel shows a clear status message. The plugin resolves its read/write root from the Vite-resolved project root (never `process.cwd()`) and refuses (HTTP 403) any request whose target escapes it, and under vitest the store's save functions are registry-only — the suite can never write a tracked CSV in either checkout. Details: [`docs/dev/test-suite-timing.md`](docs/dev/test-suite-timing.md#tracked-csv-write-safety-in-tests) and the enemy guide §8.2.
- **Weapons:** the same shape applies to the player-weapon catalogue — `src/data/weapons.csv` (one row per weapon), `src/data/weapon-patterns.csv` (shot angles, authored in degrees) and `src/data/weapon-levels.json` (the live fire-cadence ladder). Hand-edit and refresh `npm run dev`, or open **Gym Index → the Weapons group → WeaponTuning** and press **Save**. A production/static build is read-only and needs `npm run build`. Schema, workflow, invariants and what each file cannot do: [`docs/BALANCING.md`](docs/BALANCING.md#weapon-tuning-csv-ah-0mw0q01vm004epy7).
- **Breaking change:** `localStorage` is **no longer** the source of truth for config values (the old `ai-hell-enemy-config:<key>` / `ai-hell-ship-config` entries are ignored). Only leaderboard/settings still use `localStorage`.

#### Sequenced Waves (default-on)

The campaign ships as a **runtime-sequenced campaign** generated from a
difficulty curve (`src/data/difficulty-curves.csv`). A designer can opt out and
run the hand-authored static campaign (`src/waves/Formations.ts` `LEVELS`)
instead.

- **Config:** `src/data/difficulty-curves.csv` — one row per `(level, wave)`
  with columns `level`, `levelName`, `wave`, `targetDifficulty` (0–100) and an
  optional `generation` mode (`curve` | `fixed` | `dynamic`, default `curve`).
  A level's row count sets its wave count, and the level count/names are read
  from the file. It loads through the same CSV/`configStore` pipeline as the
  enemy/ship CSVs (editable in dev, bundled read-only in production).
- **Generation modes (per wave, AH-0MUJSUQD8003FSUT):** `curve` builds the
  wave from its target once (fixed for the run); `fixed` uses the hand-authored
  static `LEVELS` wave at the same `(level, wave)` verbatim and is never
  passed to the sequencer (its `targetDifficulty` is ignored); `dynamic`
  rebuilds the wave from its curve at run start using the run seed, so
  successive runs differ while a given seed reproduces exactly. The modes can
  be mixed freely within one level. The legacy per-level `source` column
  (`generated` | `scripted`) is still read when `generation` is absent, mapping
  `generated` → `curve` and `scripted` → `fixed`.
- **Candidate pool (AH-0MUR1HZLQ001ELX9):** the default pool
  (`defaultCandidatePool()`) excludes the two archetypes delivered by their own
  spawners — the rare **Harvester** and the **Asteroid** (random offscreen
  spawner). The asteroid is not wave-accounted, so a sequenced group containing
  one would be counted by `waveEnemyCount()` but never un-counted, stalling the
  wave and making the boss unreachable. Excluding it keeps every sequenced group
  wave-accounted and preserves the random-spawner / split-child contract.
- **Dynamic opening (AH-0MUOCJM0N000RW2B):** the first four campaign waves
  (L1W1, L1W2, L2W1, L2W2) are `dynamic`, so each run opens on a varied,
  non-firing mix of existing archetypes instead of repeated Scouts. Each opening
  wave draws from a curated candidate pool (scout / diver / swarm) with a
  **minimum count of 4**, and L1W2 / L2W1 swap `diver`/`swarm` on a seed-derived
  bit; the **±2** early-wave jitter keeps the opening non-degenerate, while the
  level-5 dynamic wave keeps the global ±20 jitter. Levels 1–3 remain
  non-firing.
- **Per-level archetype variety cap (AH-0MV2SGIX5005PFJT):** the sequencer
  caps how often one archetype may appear within a level, so the generated
  campaign cannot collapse onto a single movement style. The cap
  `MAX_ARCHETYPE_PER_LEVEL` (`src/core/difficultySequencer.ts`, default **1**)
  is shared across a level's per-wave calls by `buildSequencedLevels()`, so —
  once a wave's target passes ~30 — the orbital Phaser (or any other archetype)
  appears in at most one wave per level. Without it every later wave selected
  the orbital Phaser, so the late game read as "all orbiting enemies". Authored
  `fixed` waves and the gyms bypass the sequencer and are unaffected; raise the
  constant (or pass `maxArchetypePerLevel: Infinity`) to relax/disable it.
- **Wave balance rules (R1–R4, AH-0MV29XQ0H009P9WP, AH-0MVSE6XIO007BXYM):**
  generated (`curve` / `dynamic`) waves obey four hard constraints enforced by
  the sequencer: opening waves are formation/diver only (R1), no wave is
  all-chaser (R2), no *firing* wave is all-ranged (R3, judged on the wave's
  effective attack so no-fire waves are compliant by construction), and no
  generated wave repeats the archetype composition of the wave before it in
  the same level (R4, deterministic next-best fallback). The balance rules win
  over both exact target match and distinctness — a repaired wave may miss its
  target curve slightly rather than violate a rule — and authored `fixed`
  waves stay exempt. The rules, their named tunable constants and the tuning
  guidance are documented in the enemy guide §1.5, with the rule module in
  `src/core/waveBalance.ts`. The campaign-wide consequence — every level keeps
  its dominant-archetype identity, fields at least two archetypes, and no two
  sequential waves share a composition — is documented (with the identity table
  and the shared composition-signature definition) in the enemy guide §1.5.10
  and measured by `src/waves/campaignVariety.ts`.
- **Toggle:** `sequencedWavesEnabled` in the `ai-hell-game-rules` localStorage
  record, default **true** (AH-0MUJSUTLA006Q8E1). Opt out in a dev run from the
  browser console:

  ```js
  const k = 'ai-hell-game-rules';
  const r = JSON.parse(localStorage.getItem(k) ?? '{}');
  localStorage.setItem(k, JSON.stringify({ ...r, sequencedWavesEnabled: false }));
  // reload the page
  ```

  A persisted `false` is honoured; a malformed/non-boolean value falls back to
  the default (`true`).

- **Fire rule:** `curve`/`dynamic` levels 1–3 do not fire; levels 4+ do
  (GDD §2.4/§2.5); `fixed` waves keep `LEVELS`' own per-wave `shootEnabled`
  flags.
- **Ten-level, ten-wave showcase campaign:** the shipped default curve defines
  ten levels, each spanning exactly **10 waves (100 waves total)**, with wave 10
  of every level that level's hand-authored **mini-boss** encounter
  (`miniBoss: true`, expansion AH-0MVCC8XSS007P01Z / AH-0MVCYANT6003SG5C).
  Levels 1–3 stay the no-fire onboarding section; Level 4 introduces
  fire and Level 5 is the sparse predictable-pattern level; Levels 6–10 debut
  the classic-arcade roster, each archetype appearing first on a hand-authored
  `fixed` showcase wave so it is guaranteed for a given run seed. The campaign
  invariant tests pin the design rules: **every level defines exactly ten
  waves** (100 total) with its 10th a mini-boss (same file), every classic
  archetype appears at least once (`src/waves/campaignRoster.test.ts`), every
  wave that fields a player-targeting archetype (`capturer`, `ghost-*`,
  `grunt`, `raider`) also fields a non-player-targeting kind (same file), and
  adjacent levels differ in their dominant movement/attack style with a
  non-decreasing target curve (`src/waves/campaignInvariants.test.ts`).
- **Mini-bosses, rewards and checkpoints:** every level's wave 10 is a
  **bespoke mini-boss** — ten net-new archetypes (Pulse Warden, Coil Sentinel,
  Shard Matron, Void Herald, Ion Tyrant, Cinder Maw, Prism Wraith, Gravemind,
  Star Eater, The Hollow King) driven by one config-driven entity family
  (`src/waves/miniBossDesigns.ts`, exercised by `GymMiniBoss`). The mini-boss
  wave has no time limit and gates its level. Defeating a mini-boss plays a
  staggered **explosion sweep** first — every remaining wave-gating enemy
  (escorts plus the encounter's live minions; hazards survive) bursts, followed
  by `max(0, 30 − n)` scattered bursts and 10 anchored on the death point, and
  the mini-boss itself gets a 20-burst finale fired in pairs (two every
  0.25 s), all cosmetic: no score, drops or telemetry — and every burst also
  schedules its matching explosion cue (enemy destruction for the sweep, the
  heavy boss boom for the finale), so the display is never silent. The reward
  screen opens only once that display has finished animating (shared with the
  gym through `src/scenes/core/miniBossDeathSweep.ts`; GDD §3.3.1). The defeat then grants
  **one** choice — upgrade an owned permanent weapon/power-up by one level, or
  unlock a weapon from the ~50%-locked pool (`src/powerups/unlocks.ts`) — and
  auto-writes a **checkpoint** (`ai_hell_checkpoint`) that the main menu's
  **Continue** resumes from (level after the mini-boss, wave 1) with lives,
  score, minerals, permanent levels, unlocks and the run seed restored. The
  resume **replays the permanent grants through the same shared grant seam
  live play uses** (`src/powerups/choiceReward.ts`), so the HUD upgrade list
  and the permanent effects (shield armed with its absorption budget, permanent
  Bomb/Smart Bomb/Strike pulses, permanently-open Frenzy/Chrono windows (timed),
  regenerating consumable charge pools, permanent Magnet/Mineral Scoop stacks) match a live
  run and the saved lives are never inflated by the Extra Life replay
  (AH-0MVSHI07B003BZIP). The
  catalogue now ships **18 weapons** (the 5 net-new unlock-pool weapons are
  Rear Guard, Broadside, Railgun, Shard Swarm and Heavy Slug, plus the area
  weapons Quake and Depth Charge) and **17 power-ups**. Every one of the
  net-new weapons, Quake and Depth Charge now carries the same fire-cue + launch-flash + impact-feedback package
  the original 11 use, built
  through the same shared seams and guarded catalogue-wide so a weapon can no
  longer ship silent (AH-0MVMJMCQK004BE9T). The Railgun's fire routes through the single
  shared `playWeaponFireSound` dispatcher to the baked `playRailgunFireSound`
  (`aihell-railgun-fire`), its launch spawns a sky-blue muzzle flash through the shared
  combat-core path (AH-0MVQ6C1YL003HU9K), and its tracer declares an `impactFx`
  so each pierced connect plays the baked `playRailgunImpactSound`
  (`aihell-railgun-impact`) with a sky-blue flash (AH-0MVMIGVCE004VSNA). The
  Shard Swarm follows the same pattern: `playShardSwarmFireSound`
  (`aihell-shard-swarm-fire`) is a tight multi-shard *chk* burst dispatched through
  `playWeaponFireSound`, its five-shard fan launches from an 8 px lime muzzle flash
  (0.12 s) spawned by the shared combat-core path, and its shards declare an
  `impactFx` so each connect plays the baked `playShardSwarmImpactSound`
  (`aihell-shard-swarm-impact`) with a lime flash instead of the generic
  warm-white fallback (AH-0MVV0WMTE0007NGS). The Rear Guard completes the same
  pattern for the catalogue's only rearward weapon: `playRearGuardFireSound`
  (`aihell-rear-guard-fire`) is a muted, low-passed rearward *thup* dispatched
  through `playWeaponFireSound`, its single pellet launches from a compact 6 px
  rose muzzle flash (0.11 s) spawned by the shared combat-core path, and its
  `impactFx` plays the baked `playRearGuardImpactSound`
  (`aihell-rear-guard-impact`) — a soft rose pop — with a rose flash instead of
  the warm-white fallback (AH-0MVV0WN96007TU9J). The Broadside completes the
  package for the perpendicular teal dart pair: `playBroadsideFireSound`
  (`aihell-broadside-fire`) is one baked cue carrying **two** opposing noise
  sweeps 40 ms apart (rising for the left dart, falling for the right) over a
  short teal-toned tail, so it reads as a wide two-sided launch rather than a
  second Cannon; its pair launches from a wide 9 px teal muzzle flash (0.12 s)
  spawned once per shot input by the shared combat-core path, and its `impactFx`
  plays the baked `playBroadsideImpactSound` (`aihell-broadside-impact`) — a
  short teal dart tick — with a teal flash instead of the warm-white fallback
  (AH-0MVV0WNOX0078G9G). The Heavy Slug completes the package for the
  catalogue's heaviest round: `playHeavySlugFireSound` (`aihell-heavy-slug-fire`)
  is a low saw boom 110 → 55 Hz with a metallic square clank transient and the
  longest decay of the packaged weapons (~0.26 s) — the deepest fundamental
  below the Cannon and the Mortar fire, and deliberately not the
  `aihell-mortar-detonation` boom — dispatched through `playWeaponFireSound`;
  its single huge shell launches from the largest deep-red 12 px muzzle flash
  (0.16 s) spawned by the shared combat-core path; and its `impactFx` plays the
  baked `playHeavySlugImpactSound` (`aihell-heavy-slug-impact`) — a dull red
  thud with debris, distinct from the Mortar's dry crack — with a deep-red
  flash instead of the warm-white fallback (AH-0MVV0WO4M001KEDG). Both Quake
  cues (`aihell-quake-fire` / `aihell-quake-impact`) retain their sub-bass sine
  body and add a short **slap-bass attack** at the front — a sawtooth pluck
  160 → 110 Hz (fire) / 170 → 115 Hz (impact) plus a bandpassed 2 kHz
  string-slap noise click — so they are audible on laptop and phone speakers
  that cannot reproduce below ~150 Hz (AH-0MXTNVKE50051CTJ).
- **Mixed campaigns:** the merged campaign starts from the static `LEVELS`
  skeleton, so levels 1–10 are always present. A configured level overrides its
  static counterpart (and a configured level numbered beyond the static ten is
  appended, ascending); an all-`fixed` level whose row count matches the static
  level is taken byte-for-byte from `LEVELS`. This lets a designer hand-tune
  onboarding and set-piece waves while the sequencer ramps the rest
  (AH-0MUH7Q6HN0006QPD, AH-0MUJSUQD8003FSUT).
- **Fallback:** per level — a level with an empty/malformed curve (or a
  sequencer error) keeps its static `LEVELS` definition when one exists and is
  skipped otherwise; a `fixed` wave with no static counterpart (a level beyond
  the static ten, or an out-of-range wave index) falls back to `curve`
  generation for that wave. The whole campaign falls back to static `LEVELS`
  only when the curve config or candidate pool is empty, or the result would be
  empty. With the toggle off, static `LEVELS` is used unchanged. See
  `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §9.

Module: `src/waves/sequencedLevels.ts` (`buildSequencedLevels`), built on the
read-only sequencer `src/core/difficultySequencer.ts`.

#### Adding a New Enemy (convention)

Enemy archetypes are CSV rows, not new scene files (see `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §1.2 / §8 for the full reference).

1. **Tune in the gym:** `npm run dev` → **Gym Index → Fodder Enemies**. Use the **enemy selector** (`enemy-gym-select`) to pick the archetype, then the **Enemies panel** (`enemy-gym-panel`) sliders / colour pickers / selects — changes live-apply without reload, including the **bullet TTL** slider (`bulletLifetime`, 0.1–5.0 s) which live-applies to spawned enemies through the `_bulletLifetime` seam. The panel's **live difficulty readout** (`enemy-gym-difficulty`) shows the edited archetype's absolute 0–100 score (see `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §9). Every gym panel (`gym-config-panel`, `enemy-gym-panel`, `boss-gym-panel`) is anchored **bottom-left** with a viewport-relative `max-height` + internal scroll, keeping the top-left HUD (lives/power-ups/minerals) visible; the in-canvas `EXPLODE`/`SHOOT`/`DAMAGE` controls sit **bottom-right**. A shared **collapse control** (`.gym-panel-toggle`) collapses each panel to its header so the whole scene is visible; panels start expanded and the state is per-scene (not persisted) (see `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §8.5).
2. **Save As…:** enter a new name (e.g. `My New Enemy`) and click **Save As…** — the name is slugified (`my-new-enemy`, `sanitizeEnemyKey` / `isValidEnemyKey`, ≤ 40 chars, must be unique) and a new row is appended to `src/data/enemy-configs.csv`.
3. **Appears in the selector:** return to the **Gym Index → Fodder Enemies** — the new enemy appears in the in-panel **enemy selector** (`enemy-gym-select`) without editing any code (discovery via `loadAllEnemyConfigs()`; a missing/malformed CSV falls back gracefully to the seed defaults).
4. **Truly new behaviour:** if the enemy needs new code (movement/shot), add an entity in `src/entities/<Name>.ts` with the `size?/color?/bullet*?/bulletLifetime?/fireInterval?/burstCount?/shotProbability?` seam (defaults via `?? CONST`; `shotProbability` is the fraction chance to fire per shot cycle, default `1.0` — set it below `1.0` to thin out volleys, e.g. the Swarm seed's `0.25`), a builder in `src/utils/formations.ts` or a pattern in `src/utils/enemyShotPatterns.ts`, wire it in `src/entities/enemyFactory.ts`, and add the seed fallback in `src/core/configDefaults.ts` (`DEFAULT_ENEMY_CONFIGS`). A new **weapon** usually needs no entity code at all: pick a registered `weaponId` in the CSV (or add one through the small **adding an enemy weapon** recipe in `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §8.7 — declare the id, add its `ENEMY_WEAPON_REGISTRY` definition, register its visual/SFX, and cover it with a fairness/behaviour test; keep its cadence on the 187.5 ms 16th-note lattice and its telegraph ≥ 500 ms).

Full schema/architecture docs: `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §8.

**Difficulty scoring:** `src/core/enemyDifficulty.ts` computes an absolute,
deterministic 0–100 difficulty index for an enemy archetype (`enemyDifficulty`),
a wave (`waveDifficulty`) and a level (`levelDifficulty`), with a per-factor
breakdown. The ten-level configured difficulty curve's non-decreasing ordering
is pinned by `src/waves/enemyDifficulty.campaign.test.ts` and
`src/waves/campaignInvariants.test.ts`. Model, weights, ranges
and the recomputed campaign table: `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §9.

#### Explosion VFX (particle bursts)

All destruction paths share one particle-burst module: `src/vfx/explosionParticles.ts`.

- `spawnExplosionParticles(scene, x, y, baseColor, size, opts)` spawns a burst of **explosion images** that fade and shrink over `EXPLOSION_LIFESPAN_MS`. Counts scale with `size` (clamped 8–80).
- **Explosion imagery (not circles):** each particle is an image of a procedurally generated explosion frame, and the frame index is a function of the particle's normalised **age** only (`frameIndexFor(age, frameOffset)`), so the silhouette morphs from a hot dense core through ragged flame lobes into a **thin ember** as the particle shrinks. The frames live in the shared `src/vfx/explosionTextures.ts` (`EXPLOSION_FRAME_COUNT` frames, `EXPLOSION_TEXTURE_SIZE` px, stylised angular/ragged neon blast polygons — no organic smoke puffs), are drawn in white and tinted per particle, and are generated at runtime into cached Phaser canvas textures **once per game** — no committed image files, no asset pipeline, no per-particle texture work.
- **Two colour zones:** every burst has a warm red/orange **fire core** — the inner `EXPLOSION_CORE_FRACTION` of each pattern group uses the exported warm palette (`EXPLOSION_CORE_HUE_MIN_DEG` … `EXPLOSION_CORE_HUE_MAX_DEG`, with the bounded saturation/lightness band and a brighter white-hot centre particle) — while the outer **lobes and embers** keep the exploding entity's neon colour with the existing seeded HSL jitter (`EXPLOSION_HUE_JITTER_DEG`, `EXPLOSION_SAT_VARIANCE`, `EXPLOSION_LIGHT_VARIANCE`). Hues therefore stay recognisably "that ship" on the lobes/embers, and the blast reads as a fiery explosion rather than a spray of dots.
- **Randomisation:** every particle's radius is jittered by ±30 % (`EXPLOSION_SIZE_JITTER`) and its start position by ±15 % of the entity size (`EXPLOSION_POSITION_JITTER`) on each axis, across all patterns (including `ring`) and entity types, so repeated kills vary. The jitter comes from the existing seeded PRNG, so a fixed `opts.seed` still reproduces the burst exactly; counts, colours, speeds and lifespans are unchanged.
- Three patterns are available (`radial`, `ring`, `implosion`) and each entity type is assigned one, two, or three via the single `EXPLOSION_PATTERNS_BY_TYPE` map — death paths call `resolvePatterns('scout' | 'tank' | …)` instead of hard-coding patterns. The player death path uses `SHIP_COLOR` / `SHIP_SIZE` with the `player` entry.
- **Player-death juice:** the player's destruction composes additional layers on top of the particle burst through one shared entry point, `spawnPlayerDeathJuice(scene, x, y, severity, options?)` in `src/vfx/playerDeathJuice.ts` — camera shake (`applyShake`), a dedicated hull-breach SFX (`playPlayerDestructionSound`), the delegated particle burst, a full-screen flash (`spawnDeathFlash`), debris shards (`spawnDeathDebris`) and an expanding shockwave ring (`spawnDeathShockwave`). `resolveJuiceParams(severity)` maps `'respawn'` (mid-run) vs `'fatal'` (run-ending) to a complete parameter set (`'fatal'` scales every magnitude up), and each layer is individually switchable via a `PLAYER_DEATH_ENABLE_*` constant. All tuning lives in `src/vfx/playerDeathJuice.ts`; every juice object is tracked in a `playerDeathEffects` registry cleared on scene `SHUTDOWN`. Coverage: `src/vfx/playerDeathJuice.test.ts` plus per-path assertions in the `PlayScene`, `GymFormationScene` and `GymPowerUpsCombat` suites. See GDD §7.2–§7.3.
- Counts, lifespan, colour/size/position jitter, and per-pattern speeds/radii are tunable constants at the top of the module. See GDD §7.2 for the per-entity feel table.
- Destruction SFX likewise vary by weapon and archetype through the centralised, data-driven `src/audio/enemyDestructionAudio.ts` mapping (played via the shared `playDestructionAudio?()` seam): weapon identity wins (`minefield` → `playMineDestructionSound`, `seeker` → `playSeekerDestructionSound`, `laser` → `playLaserDestructionSound`), then archetype (`diver` → `playDiverDestructionSound`, `boss` → `playBossDestructionSound`), then the generic `playDestructionSound`; the existing destruction sweeps keep their multi-seed variant ranges. A non-lethal hit on a surviving hull plays the shared `playEnemyHitSound` cue from `CombatScene.resolveNonLethalEnemyHit` (force-field-absorbed hits stay silent; the Boss keeps `playBossHitSound`). The three weapon-variety destruction recipes and the enemy-hit recipe are in `docs/AUDIO_TONEFORGE_CUE_MAPPING.md` and `docs/AUDIO_ENEMY_BALANCE.md` §4.6. See GDD §7.3. Player destruction uses a dedicated layered `playPlayerDestructionSound()` cue (impact thump + descending body + noise tail) that fully replaces the generic enemy cue on the player-death paths; it is played exactly once by `spawnPlayerDeathJuice`.

Coverage: `src/vfx/explosionParticles.test.ts` (pure geometry/colour/count + Phaser integration, frame morph, two-zone colour bands, texture reuse and teardown), `src/vfx/explosionTextures.test.ts` (frame geometry, morph index, tintable painter and the generate-once cache), plus per-entity assertions in the entity/scene suites (patterns, size-scaled count, lobe colour centred on the entity palette, and SHUTDOWN teardown). Visual verification is an `npm run dev` step: the `GymFodderEnemies` death bursts, player death in `PlayScene`, and the shared mini-boss death sweep should all read as evolving explosions with a red/orange core.

#### E1 Scout Gym Scene (now via `GymFodderEnemies` — legacy `GymScout` retired)

The E1 Scout (GDD §4.1) is now demonstrated through the single reusable scene `GymFodderEnemies` with `enemyKey='scout'` (seed in `src/core/enemyConfig.ts`). `src/scenes/gym/GymScout.ts` has been retired. The entity and formation are:

- `src/entities/Scout.ts` — the Scout entity: a small neon-green chevron (`#00ff00`) that flies in a V-formation, fires aimed shots at a target position when shoot mode is enabled (simulating its level 4+ behaviour), and plays an explosion animation on destruction. Scouts are 1 HP and never collide with each other (GDD §2.6) — no collision system is installed. Its aimed shot renders through the shared **Scout/Invader projectile identity** (AH-0MV822CQL005R4MM): a small **alien pellet** — scalloped body, enemy-tinted (green) core and a **faint pulsing rim** (redrawn each frame through the shared bullet lifecycle) plus a short trail — with a green launch pop at fire time and a green-tinted impact flash when the shot connects or is intercepted (shared fire/impact seams). Visuals/feel only; firing logic, speed, interval and lifetime are unchanged.
- `src/scenes/gym/GymScout.ts` — the gym scene: spawns a 6-scout V-formation that advances across the screen, with two on-screen controls: `EXPLODE` (destroys a random scout) and `SHOOT: ON/OFF` (toggles aimed firing that tracks the player's live position).
- `src/audio/effects.ts` — ToneForge baked-asset sound cues (data-only recipes/presets under `audio/toneforge/`, rendered deterministically by `scripts/build-audio.sh` into `public/audio/sfx/`; the continuous, thrust-coupled thruster hum is the sole runtime-synthesised exception in `src/audio/thrusterShim.ts`), all safe no-ops when no audio context exists (e.g. headless tests). The player **mineral pickup chime** is `playMineralCollectChimeSound()` (baked `aihell-mineral-chime`, seed 32292): its pitch is **fill-based** — the single shared `CombatCoreScene.noteMineralCollected()` dispatch maps the post-credit hold state through `mineralChimeStepForFill` onto the quantised A-minor ladder (first mineral = base note, full hold = top note, capped at one octave), gated by the persisted `hullFillMineralChime` flag that **defaults to ON**; with the flag OFF the legacy streak ladder and its `MINERAL_CHIME_RESET_GAP_MS` (1.5 s of game time) reset are restored. The authoritative cue→recipe catalogue is `docs/AUDIO_TONEFORGE_CUE_MAPPING.md`. Cue levels are tunable at runtime through named scales rather than re-bakes — the enemy-weapon and explosion family trims (`ENEMY_WEAPON_FIRE_VOLUME_SCALE`, `EXPLOSION_VOLUME_SCALE`) and, for the wave laser, `WAVE_LASER_VOLUME_SCALE` (×1.5, composed with any caller volume, AH-0MW10K39E006CG0A) — and a per-play cue gain may amplify up to `MAX_CUE_GAIN` (`src/audio/sfxPlayback.ts`) so a producer-approved boost is audible instead of being clamped back to unity. Scout fires announce each aimed shot with a per-entity advance cue: the cue and the fire sound are both scheduled at tell start, back-to-back, with the fire sound landing exactly at the cue's end (no gap between cue and shot sound). Tank plays its mechanical-whine advance cue and cannon-thump fire sound back-to-back inside `tryFireRadialBurst()` (one pair per radial burst); Swarm plays its buzzing whoosh once per coordinated burst in `tryFireBurstBullet()`; Phaser plays a `playPhaserAdvanceCue()` + `playPhaserFireSound()` pair at tell start (fire scheduled at cue end); the Boss plays `playBossFireSound()` once per attack volley alongside its per-phase telegraph cue. On wave timeout, survivors carry over (no detonation and no cue; the former `playMajorExplosionSound()` was retired). Diver plays `playDiverFireSound()` once per spread burst (no advance cue), a `playDiverDiveStartSound()` dive-start cue once per dive at the FORMATION→DIVING transition plus a refcounted shared sustained dive voice (`playDiveSound()`/`stopDiveSound()`, a ~2 s baked loop, stopped at dive end / destroy whatever the variable dive duration), and `playDiverDestructionSound()` via the optional per-entity `playDestructionAudio?()` seam on `GymFormationScene` (once per destruction, no double-play). Destruction otherwise reuses the shared destruction sound played by the base `GymFormationScene` (no double-play). A parallel optional per-entity seam, `consumeFormationReanchor?()`, lets the Diver request a re-anchor when its attack finishes: both `GymFormationScene.tick()` and `PlayScene._moveEnemies()` re-base the Diver-group origin so the Diver's slot coincides with its attack end (the player position snapshotted at dive start); only the Diver group moves — every non-Diver enemy stays exactly where it is — through the shared `computeFormationReanchorDelta()` rule, and the Divers glide to their new slots via the shared `FormationGlide` helper. The Diver has no return glide and the formation drift keeps advancing during the attack (AH-0MUAYB957002EMYV, AH-0MUL15N63003PUDB). Enemy shots also carry per-enemy **projectile identities** through the shared bullet-shape seam (visuals/feel only): the Scout/Invader aimed shot is a small **alien pellet** with a green core + pulsing rim (AH-0MV822CQL005R4MM) and the Tank's radial burst fires **heavy shells** — larger two-tone amber bodies with a white-hot core, a **slow breathing glow** and an ember trail, with one amber launch pop per burst and amber-tinted impact flashes (AH-0MV822DF60001EPA). The Diver's spread burst fires **sharp shards** — razor arrowheads with a **two-pass spine** (a colour-tinted outer blade under a white-hot inner core), a neon-yellow rim and an enlarged sweeping time-driven spine glint echoing the Diver's dart body and arc, with one pale-yellow launch pop per burst and pale-yellow-tinted impact flashes (AH-0MV822D2U000LRFV); the shard primitive is shared with the player's Shard Swarm bullets, so it was strengthened once for both (AH-0MVV0WOKU001W2TU). The Phaser's radial volley fires **crisp-edged phaser bolts** — smooth hexagonal prisms with a bright white velocity-aligned core streak, a magenta neon rim and a short fading trail, with one magenta launch pop per volley and red-tinted impact flashes (AH-0MV822DRX009RYUB). The Swarm's coordinated burst fires **tiny fast cometary flecks** — small elongated tears with a white-hot leading glint, a pointed tail, a cyan neon rim and a short fading trail, with a cyan launch pop per member shot and cyan-tinted impact flashes (AH-0MV822E4T006F37Y). The Defender raider's committed attack run fires **slim sharp-nosed darts** — long spearheads with a white-hot nose tip, a hot-pink neon rim and a short fading trail, with a pale-amber launch pop per shot and pale-amber-tinted impact flashes (AH-0MV822EH800780GI). The Boss's Scan (Phase 1) spread volley fires **dense boss pellets** — heavy hexagonal pellets with a white-hot core, a menacing blood-red ring accent and a short fading trail, with one blood-red launch pop per volley and white-tinted impact flashes (AH-0MV822ETD008LLZX). The Boss's Firestorm (Phase 2) spiral volley fires **phase-coloured spiral pellets** — compact pellets carrying the Boss's current phase colour in their cores with a spiral-wake arc and a short fading trail, with one phase-tinted launch pop per volley and white-tinted impact flashes (AH-0MV822F5J006WFR0). The Boss's Pulse (Phase 3) aimed shots render as **slow wide pulse rings** — pale rings with a faint filling and a dim inner halo that echo the expanding screen-wide wave, with a short fading trail and one pale launch pop per volley (AH-0MV822FHN005PK37). The Boss's Desperation (Phase 4) combined volley fires **bright velocity-aligned tracers** — long hot-gold streaks with white-hot heads and short tail flares at higher speed, with a hot-gold launch pop per volley and hot-gold-tinted impact flashes (AH-0MV822FTS00156F5). The Galaga capturer never fires — its threat is the projecting **tractor beam**: a magenta tapering funnel with a bright core rail, converging field-lines, flowing energy motes and a bright capture lure at the far end (AH-0MV822G6F002JRRY). The Missile Command orbital-strike's falling shell renders as a **falling warhead** — a cap-shaped shell with a white-hot nose and a flickering fiery tail, a hot-amber rim and a short fading trail, with an amber launch pop at spawn and red-tinted detonation flashes (AH-0MV822GIO005B685). The enemy-weapon layer adds three distinct in-flight identities — the Diver's **spiked mine** (warning rim, dim-to-bright arming pulse, deployment muzzle pop), the Raider's **finned missile** (hot-orange body, crimson rim, fading tail, nose tracking its homing heading) and the Phaser's **electric-violet laser column** (pulsing charge reticle → white-hot-core beam, never wrapping) — fired through the shared `fireForEnemy` dispatcher and resolved by the shared bullet lifecycle/collision pass in the game and every gym; the existing-weapon variety pass also gives the Scout an **accelerating** aimed pellet, the Tank a **rotating/spiral** radial ring and the Swarm a **staggered** coordinated burst. See "Projectile identity & per-shot feel" in `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md`.

The scene is reachable from the gym index ("Scout" entry) and returns to it via the "← INDEX" button — it is a gym testbed: the keyboard-controlled player ship (arrows + WASD, honouring the player's saved control scheme — under the asteroids scheme `W`/Up thrust ahead in the current facing, `A`/Left and `D`/Right turn) is present with live combat (player bullets destroy scouts; scout hits trigger explosion + respawn, infinite lives). The shared power-up layer also runs in this gym (weighted random power-ups **and weapon** drops, avoiding placement, live spawn-interval slider, fly-over collection with effects and the standalone HUD — see **Power-up spawning in the combat gyms** below); there is no HUD score and no other enemies. Coverage: `src/entities/Scout.test.ts` + `src/scenes/gym/GymScout.test.ts` verify formation geometry, movement, explosion, shoot toggle and aimed-bullet behaviour.

> **Graphics style gotcha (browser rendering):** Phaser `Graphics` is command-buffered, and `clear()` wipes any styles (line/fill) queued before it — it only re-applies the default white 1px stroke. Entity bodies must therefore call `lineStyle()` **after** `clear()` inside `_drawBody()`; the original Scout code styled before clearing, so the chevrons stroked with the default style and rendered invisible in a real browser (no console error, and headless tests stayed green). A missing `lineStyle()` after `clear()` can also make a body *inherit* Phaser's module-global leftover stroke tint, so its colour changes with unrelated redraws (e.g. the player's thrust flames) and appears to move to the next entity on destruction — the `Tank` first-alive colour bug (AH-0MTVYBL2L0085G6G). `src/entities/Scout.test.ts` and `src/entities/Tank.test.ts` regression-test the stroke style ordering via the command buffer; visual confirmation is a manual `npm run dev` step. See `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` §4.2.

#### E5 Swarm Gym Scene (now via `GymFodderEnemies` — legacy `GymSwarm` retired)

The E5 Swarm (GDD §4.1) — the fast-moving, unpredictable cluster attacker — is now demonstrated via `GymFodderEnemies` with `enemyKey='swarm'`. `src/scenes/gym/GymSwarm.ts` has been retired. The entity and formation are:

- `src/entities/Swarm.ts` — the Swarm entity: a small diamond-shaped neon-blue (`#0066ff`) entity that moves in tight, fast-moving clusters with sudden direction changes. Members weave around their formation slot with a bounded per-cluster drift (clusters of 3–5, GDD §4.1), so packs stay together but can split and rejoin. At Level 4+ (shoot mode) members fire coordinated burst volleys aimed at the player's live position; 1 HP, explosion on destruction, no collisions (GDD §2.6).
- `src/scenes/gym/GymSwarm.ts` — the gym scene: a thin `GymFormationScene` subclass spawning a 15-member swarm in ~3 clusters, with the standard `EXPLODE` and `SHOOT: ON/OFF` controls.
- `src/utils/formations.ts` — `buildSwarmClusterOffsets` (and the `SWARM_CLUSTER_ROW_STRIDE` constant) generate the deterministic cluster geometry for 3–5-member packs.

The scene is reachable from the gym index ("Swarm" entry) and returns to it via the "← INDEX" button. Coverage: `src/entities/Swarm.test.ts` + `src/scenes/gym/GymSwarm.test.ts` verify cluster geometry, drift bounds, pass-through (no collision), explode, shoot toggle and coordinated burst speed.

#### GymPowerUpsUtility Gym Scene

The GymPowerUpsUtility gym scene (Create gym scene for power-ups with spawning, collection, and standalone HUD) is a **threat-free** Phaser scene demonstrating power-up spawning, collection and HUD feedback for the non-combat power-ups Speed Boost, Extra Life, Magnet, Mineral Scoop and **Mystery UFO** (GDD §4.4). The Mystery UFO reward is a **visible collector drone** spawned through the same shared core pass the game uses, so the gym observes its spawn → seek → collect → return → payout lifecycle end to end. The classic-arcade **Smart Bomb** (Defender), **Force Field** (Gradius) and **Mystery UFO** (Space Invaders) are the implemented power-up picks from the research catalogue [`docs/CLASSIC_POWERUP_WEAPON_RESEARCH.md`](docs/CLASSIC_POWERUP_WEAPON_RESEARCH.md) (epic AH-0MV14SO0G0095IJ4), recorded per concept with its source game, adaptation and deferred alternatives. It also seeds a live **mineral field** so the scoop has a field to attract (minerals are inert — no enemies exist here):

- `src/powerups/PowerUp.ts` — base drop class: delta-time grow → hold → shrink → despawn lifecycle, collection gated at **>3%** of full-size scale.
- `src/powerups/spawner.ts` — pluggable spawner strategy layer: `PowerUpSpawner` interface, `RoundRobinSpawner` (deterministic gym behaviour: Speed Boost → Extra Life → Magnet → Mineral Scoop) and `WeightedRandomSpawner` (semi-random in-game drops; per-ID weights tunable mid-run).
- `src/powerups/types.ts` — power-up catalogue (id, name, type, duration/stack semantics) for Speed Boost/Extra Life/Magnet/Mineral Scoop, the **Smart Bomb** (the Defender-inspired stored ship-centred pulse — a modest 200 → 400 px radius, permanent pulse on a 30 → 10 s interval; AH-0MV1BIWP9003EHRQ) and the **Force Field** (the Gradius-inspired charge-pool bullet reflector; AH-0MV1BIX1W006XF95) and the **Mystery UFO** (the Space Invaders-inspired visible collector drone — a field pickup spawns one code-drawn mini ship that seeks, vacuums, returns and pays minerals into the hold, while the full-hull reward makes it a **charge pool** — one drone spawn per charge, capped at the level-derived `mysteryUfoChargeCap` (1 → 3) and regenerating on the level-resolved spawn interval, §4.4.3; AH-0MV1BIXFO006Z1I7 → AH-0MV9G113S009B37I / AH-0MVTQMREN009DSFW) and the **Mining Laser** (the auto-targeting asteroid-farming beam — a field pickup opens a 10 s temporary level and the hold-full reward owns it for the rest of the run; it fires an instant beam at the nearest live asteroid on a level-derived beat cadence, never at an enemy, and stays silent when no rock exists, and the beam's source end re-anchors to the moving ship every frame while its far end stays on the rock's fire-time position (AH-0MWJ8JUEF006XBLB); AH-0MW9QMNYP006ZO6T).
- `src/powerups/effects.ts` — engine-agnostic active-effects registry consumed by the game and every gym. Since AH-0MUV5CLW6005VF7K it consumes the **single** run-scoped `PowerUpLevelStore` owned by `Player` (injected by each scene via `setStoreResolver`, so a respawned player is picked up automatically) and delegates lives/stacks/charges to it: `EffectsRegistry.applyCollect` advances the level exactly once (field pickup or hold-full reward) and resolves effect strength from the catalogue — Shield/Speed Boost durations and the Speed Boost fire-rate `speedMultiplier`, Phase Shift/Teleport durations, the Phase Shift and Teleport recharge rates, Extra Life lives, Magnet/Mineral Scoop stack caps. Speed Boost is timed (refresh on re-collect, never additive), Extra Life lives start at 3 (level-cap 5), Magnet timed (15 s, refresh-only; the field window is the one non-levelled effect constant) + permanent magnet stacks sharing the magnet radius curve (`magnetEffectStacks()`; radius `1× ship size + 50% per stack`; attraction at `MAGNET_ATTRACTION_SPEED`, slower than ship max speed), Mineral Scoop timed (15 s, refresh-only) + permanent scoop stacks sharing the same radius curve (`scoopEffectStacks()`). Shield multi-hit absorption (`shieldAbsorptions`, 1 → 3) and the Bomb ranged periodic bomb (`bombRange` px / `bombFrequency` pulses/s) are wired by AH-0MUVM9RAO004Y3LB: the shield absorbs its level-resolved hits before popping, a field Bomb fires one ranged explosion, a permanent Bomb pulses on its resolved interval, and the level-up summary reports every axis (the deferred set is empty). The **Force Field** (AH-0MV1BIX1W006XF95) is a charge-pool reflect bubble drawn by the shared `drawForceFieldBubble` helper; its bubble radius is the shared `EffectsRegistry.forceFieldRadius()`, so the drawn boundary and the gameplay reflection boundary cannot diverge. The **Mystery UFO** (AH-0MV1BIXFO006Z1I7 → AH-0MV9G113S009B37I) is a visible collector drone: `applyCollect` queues exactly one spawn per field pickup (`consumeMysteryUfoSpawns`), exposes the permanent-reward state (`isMysteryUfoPermanent`) and the level-resolved auto-spawn cadence (`mysteryUfoSpawnInterval`), and the shared `src/scenes/core/combatDrone.ts` pass spawns, ticks (seek → collect → return → payout into the scene's hold sink), handles the enemy-only destruction drop (held minerals + `2 × level`) and tears the drone down — leaving no instant mineral/score burst — the drone's consumption is a **charge pool** (one spawn per charge, capped at the level-derived `mysteryUfoChargeCap` 1 → 3, regenerating on the level-resolved `mysteryUfoSpawnInterval`, §4.4.3) while a field pickup still opens its per-upgrade **15 s** temporary-level window, §4.4.3). The **Smart Bomb** (AH-0MV1BIWP9003EHRQ; re-balanced in AH-0MV8GPGBL009M0D8) mirrors the Bomb: a field pickup queues one **ship-centred** pulse within the level-resolved radius (`aoeRadius`, **200 → 400 px**, linear-clamped, +2 % of base per level), the hold-full reward makes it permanent and repeating on the level-resolved interval (`smartBombInterval`, **30 → 10 s**, linear-clamped, −2 s per level; `smartBombPulse`/`updateSmartBomb`/`smartBombAoe`), and `smartBombAoe()` returns the level-resolved `AoEDescriptor` (`trigger: 'screenPulse'`, `damagesEnemies`, `clearsEnemyBullets`, `damage`, `aoeRadius`) that the shared combat core resolves through the same AOE seam as Nova/Mortar/Arc. The **Force Field** (AH-0MV1BIX1W006XF95) is a charge-pool reflect bubble: `isForceFieldActive()` stays armed while the pool holds a charge, `tryConsumeForceFieldReflect()` spends the level-resolved `forceFieldReflects` budget once per bounced bullet, and `forceFieldRadius()` exposes the shared bubble radius used by both the combat-core reflect branch and the `drawForceFieldBubble` visual; the hold-full reward makes the field a **charge pool** — one reflected bullet per charge, capped at the level-resolved `forceFieldReflects` (3 → 10) and regenerating on `forceFieldRecharge` (45 s at level 0 → 20 s floor, §4.4.3), with the bubble dimmed while the pool is empty; a field pickup grants exactly one charge that never regenerates until owned (Q-A1=b).
- `src/powerups/mineralScoop.ts` — shared Mineral Scoop attraction helper (`applyMineralScoop`): live minerals within the shared radius are pulled toward the player at `MAGNET_ATTRACTION_SPEED` and their rendered positions synced (attract-only — collection stays with `collectMinerals`).
- `src/powerups/icons.ts` — code-drawn neon icons shared by field drops and the HUD, plus the glowing drop bubble (`drawDropBubble`) and combined drop drawers (`drawPowerUpDrop`/`drawWeaponDrop`): every on-field drop renders a neon bubble (soft glow halo + crisp ring in the per-type aura colour) around its icon, `POWER_UP_DROP_SIZE` set to **16 px** (half the initial 32 px doubling; `POWER_UP_BUBBLE_*` constants tunable in `src/core/constants.ts`). The icon set includes the Gradius **Force Field** hexagon-with-arrows motif (AH-0MV1BIX1W006XF95). The bubble is also the pickup boundary: the shared `dropBubbleRadius()` / `dropCollectRadius()` helpers derive both the drawn ring and the collision radius from the same `POWER_UP_BUBBLE_RADIUS_FACTOR`, so the ship collects a drop as soon as its hull touches the visible ring (AH-0MTVYCM2N002NKE4).
- `src/ui/HUD.ts` — **standalone HUD** (Phaser Container, depth above gameplay) attachable to any scene: **one merged row per owned/active power-up or weapon** (never separate permanent and temporary rows), each with the icon, a label carrying the current effective level (e.g. `Speed Boost Lvl 3`, plus a `×N` consumable count where relevant) and a value of `∞` (no temporary level-up window active) or a live `Ns` countdown, plus an owned consumable's live `next in Ns` regeneration countdown while a charge is regenerating (§4.4.3), plus a lives counter. When the scene supplies the shared slot state (`combatHudOptions` in `src/scenes/core/hudWiring.ts` — the one wiring the game and every gym use), the HUD also shows the **six-slot budget** (`Loadout n/6`), renders every slot-counted row first as a contiguous loadout list, groups the rows that hold no slot below a **`Not in loadout`** heading (`always available` for an exempt entry; `charges only` for a held kind kept alive outside the loadout — a Phase Shift activation that outlived its window while ready-or-recharging, or a single-use Teleport's ready-or-recharging warp), so the row list and the loadout read the same way (AH-0MVVJRRN10038VFR, AH-0MVVF0POV001JNKX; see GDD §4.4).
- `src/scenes/gym/GymPowerUpsUtility.ts` — the scene: round-robin spawning via `RoundRobinSpawner` (one drop per interval, cycling Speed Boost → Extra Life → Magnet → Mineral Scoop), a seeded mineral field, per-drop Graphics (glowing bubble + icon) scaled with the grow/hold/shrink lifecycle and destroyed on collect/despawn, overlap collection gated at >3% scale (pickup radius = ship hull + the visible bubble, `POWER_UP_DROP_SIZE × POWER_UP_BUBBLE_RADIUS_FACTOR × scale` = **32.4 px at full scale**), magnet attraction, the shared Mineral Scoop mineral scoop (`_applyMineralScoop` before `collectMinerals`), the live Speed Boost fire-rate multiplier on the ship (movement is untouched), HUD attachment, and the shared "← INDEX" back button.

The scene is reachable from the gym index ("PowerUpsUtility" entry). It is reused as the shared power-up lifecycle/HUD foundation by the combat power-up gym. Coverage: `src/powerups/*.test.ts` + `src/scenes/gym/GymPowerUpsUtility.test.ts` (+ `HUD.test.ts`) verify lifecycle timing, round-robin order, threshold, effect semantics, HUD model and scene behaviour.

#### Power-up spawning in the combat gyms (`GymFodderEnemies` / `GymBoss`)

The two enemy-bearing formation gyms — `GymFodderEnemies` (every archetype) and `GymBoss` — run a shared, configurable power-up layer implemented in `GymFormationScene`, so both reuse one implementation (the three round-robin gyms are unchanged):

- `src/core/rules.ts` — **general game-rules config** (`loadRules()` / `saveRules()`, persisted as JSON under `ai-hell-game-rules`, defaults merged over a partial stored object, corrupt-JSON fallback). Holds `powerUpSpawnInterval` (default **12.5 s**), `powerUpWeights` for all power-ups and `weaponWeights` for the weapon drops (spread, dual, rapid, nova, mortar, arc, reset), plus the **beat-lattice** config — `beatBpm` (default **80**) and the legacy `weaponSubdivisions` (default `{cannon: 2, spread: 1, dual: 1, rapid: 6, nova: 0.25, mortar: 0.5, arc: 1}`). `beatBpm` sets the tempo of the shared 16th-note lattice every weapon's Euclidean pattern plays on (AH-0MUAYB8EH005RJ8B, AH-0MVYA1V8Z009SHMR); the subdivision map no longer gates firing and survives as the **nominal** interval (`60000 / beatBpm / subdivision`) that `getFireInterval` reports for the hold-full ghost metronome. Following GDD §4.4, the weights are **relative**: standard power-up IDs (Shield–Teleport, Magnet, Mineral Scoop, Force Field) default to weight **4**, while **Extra Life** and the **Mystery UFO** default to **3** and the **Smart Bomb**, the **Orbital Strike** and the **Mining Laser** to **2** (a 4:3:2 rarity ladder over the 60-point power-up weight: Extra Life and the Mystery UFO each take ≈ 5.0 % of power-up draws, the Smart Bomb, Orbital Strike and Mining Laser ≈ 3.3 % — still rarer than standard drops); each weapon drop defaults to weight **2** so weapons appear alongside power-ups but standard effects stay dominant. **Extra Life keeps its weight but is a field-pickup-only kind** (`PowerUpEntry.fieldPickupOnly`): it still drops from the shared pool, but no reward surface (hold-full choice, owned offers, mini-boss wheel or fallback) can offer it (AH-0MW10ZVLH005IJRM AC4). `src/core/constants.ts` re-sources `POWER_UP_SPAWN_INTERVAL` from this config so there is a single source of truth. It also holds `asteroidExtraLifeDropChance` (default **0**, clamped to `[0, 1]`) — the additional Extra Life chance for a fully destroyed small asteroid, off by default so rocks do not hand out lives; the rule and key are retained for designers (AH-0MV6M2M9P0078N4S, default turned off by AH-0MW10ZVLH005IJRM). The level-scaling supply dial lives there too — `powerUpDropChanceAtLevel1` (default **0.09**) and `powerUpDropChanceAtMaxLevel` (default **0.025**), the halved pre-v5 `0.18`/`0.05` endpoints — alongside `enemyCountMultiplierAtMaxLevel`, `levelScalingMaxLevel` and `enemyCountCap` (AH-0MVHT1M6O003PU7P, halved by AH-0MW10ZVLH005IJRM). It also holds the **gym-only** recharge overrides `phaseRechargeOverrideSeconds` / `teleportRechargeOverrideSeconds` (default `null` = level-derived, AH-0MV82IAYG000WS8B), which only the recharge-tuning gym reads; the shipped gameplay keeps its level-derived recharge times.
- `src/powerups/placement.ts` — pluggable `PowerUpPlacement` strategy plus `RandomAvoidingPlacement`: picks a random in-bounds position inside a margin that does **not** overlap a live enemy body or the player (proximity to the player is allowed), retries up to a configurable attempt limit and then returns a deterministic scanned fallback.
- `src/powerups/teleport.ts` — shared Teleport `findTeleportDestination` safe-spot resolver (moved out of `GymPowerUpsCombat` and reused by the combat base).
- `src/powerups/types.ts` / `src/powerups/spawner.ts` — the unified `DropId` (power-up IDs all power-ups **plus** weapon drops spread/dual/rapid/nova/mortar/arc/reset), `isWeaponDrop()` discrimination, and the generic `WeightedRandomSpawner<T>` used over the combined pool.
- `src/powerups/effects.ts` — the shared `EffectsRegistry` also tracks **timed weapons** (`applyWeapon`, `tryResetWeapons`, `activeWeapons`, `hasWeapon`): each equipped weapon runs its own 10 s countdown, refreshes on re-collect, expires independently, and the Reset drop clears every active weapon. Weapon state lives beside the all power-ups effect state in the same registry.
- `src/scenes/gym/core/GymFormationScene.ts` — opt-in power-up layer driven by each scene's config: `WeightedRandomSpawner` over the combined pool (**all power-ups + weapons**) seeded from the rules weights (injectable), `RandomAvoidingPlacement` (injectable), one drop on screen at a time on the configured interval, the shared `PowerUp` lifecycle, fly-over collection (≥ 3 % scale; the ship hull collects a drop on contact with its visible bubble ring), the shared `EffectsRegistry` and the standalone `HUD` (lives visible, plus one row per active weapon). Bomb clears enemy bullets within a level-resolved radius (a field pickup fires once; a permanent pickup pulses) without damaging enemies; teleports automatically (no key press) on danger to the nearest safe spot and grants Phase Shift; Extra Life increments the lives counter; Magnet field pickups grant a 15 s refresh-only magnet while the hold-full upgrade stacks permanently; weapon drops equip their weapon on the ship (it fires through auto-fire for 10 s, independent countdown) and the Reset drop clears all weapons.
- `src/utils/gymPowerUpControl.ts` — the **live spawn-interval slider** (stable id `power-up-spawn-interval`) mounted in both gyms; moving it changes the running scene's cadence immediately and persists the value through `saveRules()`, so it is restored on the next visit. It also exports the shared **recharge-time slider** builder (`buildRechargeTimeSlider`, ids `phase-recharge-override` / `teleport-recharge-override`) and `applyAndPersistRechargeOverride` used by `GymRechargeTuning` (AH-0MV82IAYG000WS8B).
- `src/test/powerUpTestFixtures.ts` — deterministic fixtures (seeded/scripted RNG, stub enemy/player positions, combat-gym boot helpers) shared by the tests.

Coverage: `src/core/rules.test.ts`, `src/powerups/placement.test.ts`, `src/powerups/teleport.test.ts`, `src/powerups/effects.test.ts`, `src/powerups/spawner.test.ts`, `src/ui/HUD.test.ts`, `src/scenes/gym/core/GymFormationScene.test.ts`, `src/scenes/gym/GymFodderEnemies.test.ts` and `src/scenes/gym/GymBoss.test.ts` — cadence, one-drop-at-a-time, injected ID/placement, non-overlap, collectible gating, Bomb/Teleport/Extra Life/Magnet effects, weapon equip/reset, weapon HUD rows, and live slider apply/persist.

#### GymWeapons Gym Scene

The GymWeapons gym scene (Weapon power-ups (3 patterns + reset) with auto-fire and weapon gym scene) gives the player ship its first real weapon — auto-fire (GDD §2.3) plus three weapon power-ups and a Reset (GDD §4.4, cumulative + timed semantics). The classic-arcade **Wave Laser** (R-Type), **Ricochet** (Centipede), **Cluster Missile** (Missile Command) and **Options** escort (Gradius) are the implemented weapon picks from the research catalogue [`docs/CLASSIC_POWERUP_WEAPON_RESEARCH.md`](docs/CLASSIC_POWERUP_WEAPON_RESEARCH.md) (epic AH-0MV14SO0G0095IJ4), whose per-concept entries name the catalogue seam, level-curve variables and the gym scene that exercises each:

- `src/utils/weapons.ts` — pure, unit-testable weapon catalogue: `cannon` (single bullet, permanent), `spread` (3-bullet fan at -30°/0°/+30°), `dual` (2 bullets perpendicular to heading), `rapid` (single bullets at a markedly higher rate), `wave_laser` (**single red hitscan beam** — one beam per shot whose direction is drawn from the run-seeded RNG, aimed at the **nearest living enemy** with probability `aimBias` (a data parameter, 0.5 at level 0, grown to ~0.95 with weapon level) and otherwise uniform over 360°, that deals **exactly 1 damage to the first enemy it meets and stops there** (no pierce and no damage budget at any level), running its short 240 px level-0 extent (a quarter of the arena width, ≈528 px at the top of the Range ladder) and visible for 0.3 s, with the beam's **source end re-anchored to the ship every frame** so it always visibly fires *from* the ship while its far end stays frozen at the launch-resolved intercept point (AH-0MWJ8JUEF006XBLB); AH-0MVREBUJ5004HDRQ, AH-0MW10J31B0053E56), `ricochet` (**Centipede edge-bouncing shot** — a single **teardrop/streak pellet with a short fading trail** that reflects off the arena walls up to a bounce budget before expiring, firing a bright springy ping + green launch flash and playing a brief green edge-flash + soft bounce tick on every wall reflection through the shared impact seam; growing with the **Bounce** level variable; AH-0MV1BIV5L005NJAI, AH-0MV822AP1006W2F9), `cluster` (**Missile Command cluster/MIRV missile** — a single **small missile with a flickering exhaust flame, white-hot rim and short smoke trail** (AH-0MV822B1B0048UZT) that splits once, on impact or expiry, into a radial cluster of **small disc warheads** that damage enemies on contact, each connect playing the baked cluster detonation cue + hot-pink impact flash through the shared impact seam, fanned evenly around the direction of travel with a +90° phase offset (90°/270° at base), growing with the **Split** level variable; AH-0MV1BIVIJ007KYXU), `options` (**Gradius Options escort** — **two neon satellite pods** that orbit the ship and each fire a bullet **radially outward along their own orbit direction** (in the direction of the orb), the pod count growing with the **Projectiles** level variable; each shot renders as a **small pod dart with a pale-aqua rim tint and a short faint fading trail**, firing with a baked bright soft-tone cue + aqua launch flash and connecting with a baked soft-aqua pop + aqua impact flash through the shared impact seam (AH-0MV822BDN008IYL6); AH-0MV1BIVVK0043TEM), and the **AOE family** `nova` (onFire expanding ring — a bright **ring shockwave** from the ship with a bright pale-cyan launch flash and a baked expanding-ring impact cue through the shared AOE VFX seam, AH-0MV822BPT002GF17), `mortar` (onRandom random-area blast — an **arcing shell** with a hot deep-orange launch flash at the ship, a wispy inbound arcing shell trail into a bright blast flash and a baked mortar-impact crack layered under the heavy detonation boom through the shared AOE detonation seam, AH-0MV822C250051OVN) `arc` (onFire chaining bolt — a **jagged lightning bolt** drawn through the chained targets by the shared AOE chain VFX, with an electric-purple launch flash at the ship and a baked electric impact crack + purple impact flash at every connected target through the shared impact seam, AH-0MV822CE7004MQ14) and `quake` (onFire expanding ground-wave ring — a larger radius than Nova for the same low 1-hit damage, with a warm earth-amber launch flash, the shared `spawnQuakeRing` ground-wave VFX and the baked low `playQuakeImpactSound` connect cue, F3 AH-0MXF0K0ND0049VAG) and `depth_charge` (onRandom pair of small detonations — two low-damage blasts sampled within range, with a deep sea-blue launch flash, the shared `spawnDepthChargeBurst` pressure-ring VFX and the baked low `playDepthChargeImpactSound` connect cue per blast, F4 AH-0MXF0K194003R5CD) — each with its own **legacy nominal fire rate** (an exact subdivision/multiple of the configurable 80 BPM beat — cannon 2/beat = 375 ms, spread 1/2-beat = 1500 ms, dual 1/2-beat = 1500 ms, rapid 3/beat = 250 ms, wave_laser 1/2-beat = 1500 ms, ricochet 1/2-beat = 1500 ms, cluster 1/4-beat = 3000 ms, options 1/2-beat = 1500 ms, nova 1/4-beat = 3000 ms, mortar 1/2-beat = 1500 ms, arc 1/beat = 750 ms, quake 1/4-beat = 3000 ms, depth_charge 1/4-beat = 3000 ms — the post-trim values of AH-0MVWAVKS0005P9VN, via `weaponFireRateMs`; `isOnBeatGrid` enforces the catalogue-wide invariant); the **shipped cadence** is the weapon's Euclidean ladder pattern (§ below, AH-0MVYA1V8Z009SHMR), bullet colour/shape, an optional `maxHitPoints` base damage budget (railgun), an optional `bounce` base budget, an optional `splits` base warhead count, an optional `orbit` descriptor (`{ pods, radius }`) for the Options escort, and an optional `aoe` descriptor (`{ trigger, radius, damagesEnemies, clearsEnemyBullets, chains?, projectileSpeed? }`) — plus `isTimedWeapon()` (cannon = permanent, all power-ups = timed) and heading math (`headingFromVelocity`, `absoluteAngle`, `computeHeading` — most-recent-heading fallback when stationary) and scene-facing helpers (`createBulletsFromHeading`, `angleToVelocity`).
- `src/utils/weaponLevels.ts` — **weapon leveling (AH-0MUPMPCB2009J54J)**: the pure, testable level-curve maths behind constantly upgradable weapons. Exposes the 16-variable `WeaponUpgradeVariable` catalogue and `WEAPON_UPGRADE_SPECS` (per-variable base, finite cap, saturation rate `k`, MVP/planned tier and tuning rationale), the shared diminishing-returns curve `effective(level) = cap − (cap − base) × e^(−k × level)`, and `resolveWeaponAtLevel(weaponId, level)` / `resolveWeaponDefinition(weaponId, level)` (plus `expandWeaponPattern`/`quantiseFireRateMs`/`curveValue`). Levels are run-scoped, unbounded and monotonic non-decreasing, and never exceed their cap; fire-rate levels are quantised to the beat grid. `src/entities/Player.ts` tracks the per-weapon level (`getWeaponLevel`/`getWeaponLevels`/`resetWeaponLevels`), levels a weapon up on every collection (`equipWeapon`), exposes the level-resolved `getWeaponDef`, and re-quantises the fire interval on upgrade; the shared `CombatCoreScene._autoFire` consumes that resolved definition (projectile count, bullet size, lifetime, AOE radius) so the game and gyms cannot diverge; the hold-full choice offers a permanent `weapon-level` option (`src/powerups/choice.ts`, applied via `applyMineralChoiceReward`). Level-up offers — hold-full and mini-boss reward alike — carry a level-accurate `changeSummary` listing only variables that change that weapon's behaviour (`aoeRadius` is skipped for weapons without an `aoe` descriptor; AH-0MVL9P2SF009QFON), and weapon offers append the changed upgrade variables' `WEAPON_UPGRADE_SPECS` descriptions via `weaponLevelChangeCopy`, the same single source the hangar weapon detail renders (AH-0MXHFLEH6000X3G3). The **weapon leveling gym** (`src/scenes/gym/GymWeaponLeveling.ts`, key `GymWeaponLeveling`, label `WeaponLeveling`) demonstrates temporary (drop) and permanent (choice) leveling interactively, with the per-weapon level readout in the HUD. Coverage: `src/utils/weaponLevels.test.ts` (catalogue completeness, curve monotonicity/caps, resolver purity, quantisation, leveled-definition shaping), `src/entities/Player.test.ts`, `src/scenes/gym/GymWeaponLeveling.test.ts`, `src/scenes/__tests__/PlayScene.weaponLevels.test.ts`, `src/weaponLevelingDocs.test.ts` (GDD/README guard) and the shared-core equivalence guard. Fire-rate upgrades additionally walk a per-weapon **Euclidean cadence ladder** (`WEAPON_EUCLIDEAN_LADDERS` / `resolveWeaponPattern`, plus `quantiseEuclidean` / `straightEuclidean` / `euclideanOnsetsPerMinute`), morphing the rhythm's `(k, n, rotation)` while onsets-per-minute stay monotonic non-decreasing in level; the full rung ledger is a machine-verified table in `docs/BALANCING.md`. `Player.tryFire` consumes `resolveWeaponPattern` as the fire cadence (AH-0MVYA1V8Z009SHMR): a weapon fires only on the pattern's onset ticks, and a level morph is applied on the next bar downbeat. See GDD §4.4.2.
- `src/utils/weaponEvolutions.ts` — **weapon evolutions (AH-0MWL7OWPF003E4TP)**: the authored pairing table (`WEAPON_PAIRINGS` — `ricochet` + `arc` → **Chain Ricochet**, `cluster` + `mortar` → **Cluster Barrage**, `spread` + `options` → **Fan Escort**), the evolved definitions (`EVOLVED_WEAPON_DEFINITIONS` — name, description, icon glyph, colour and the `(minLevel, k, n, rotation)` cadence ladder on the shared 16th-note lattice) and the one pure resolver `resolveWeaponEvolution` (input = active ids + permanent levels, output = the live evolved id, its base ids and the `field` | `owned` | `none` reason). An evolved weapon is **resolved output, not a catalogue row**, so `weapons.csv` and the `WeaponId` union are untouched; `resolveEvolvedWeaponDefinition` / `resolveEvolvedWeaponPattern` borrow the primary half's catalogue definition and override name/colour/cadence, emitting exactly one forward shot per onset (damage parity, epic AC5) and classifying as **both** of its **base** ids for hex matchup (AC11) — a weakness on either half yields `effective`, a strength on either half yields `resisted` (AH-0MWXJEZET003B2IC). The shipped table is validated at module load (`assertValidWeaponEvolutionTable`) so a bad pairing fails loudly. The field tier fires while both halves are active; the owned tier persists once both halves are permanently owned at level ≥ 2 (`OWNED_EVOLUTION_MIN_LEVEL`). `Player` reads the one resolver (`getActiveEvolution`), and `GymWeapons` demonstrates every pairing through the shared fire path. Coverage: `src/utils/weaponEvolutions.test.ts`, `src/entities/Player.test.ts`, `src/scenes/core/CombatScene.test.ts`, `src/scenes/gym/GymWeapons.test.ts` and `src/weaponEvolutionDocs.test.ts` (GDD/README/GYM_PARITY guard).
- `src/utils/euclid.ts` — **pure Euclidean rhythm module (AH-0MVYA1VHT004L2O0)**: the Bjorklund generator and lattice helpers behind the Euclidean cadence ladder. `euclidPattern(k, n, rotation)` returns a resolved `EuclidPattern` — `k` onsets spread as evenly as possible over a repeating tile of `n` steps, phase-shifted by `rotation` — with its ascending onset steps; the set is **maximally even** (every cyclic gap is `floor(n/k)` or `ceil(n/k)`) and rooted so rotation 0 starts on step 0 (`E(3,8) = x..x..x.`, `E(5,8) = x.xx.xx.` — the literature's `x.xx.x.x` rotated by five steps — `E(2,5) = x.x..`), with `k = 0` empty, `k = n` all onsets, `k > n` clamped to `n` and `n = 1` a single step. The helpers mirror `src/utils/beat.ts` and reuse its maths instead of duplicating it: `euclidStepMs` derives the shared **16th-note** step from `beatSubdivisionMs` (187.5 ms at 80 BPM), `stepIndexAt` attributes a time to a step via `shotTimeFor`, `isOnset` tests exact onset ticks via `isOnGrid`, and `nextOnsetTick` / `nextOnsetDelayMs` return the next onset at or after a time (`nextTick`-based, so every returned time is an exact lattice tick; `Infinity` for an empty pattern). Patterns are pure and deterministic — no `Date`, no `Math.random`, no hidden state — so seeded replay is unaffected. Coverage: `src/utils/euclid.test.ts` (canonical fixtures up to rotation, maximal evenness, complement symmetry, rotation equivalence, edge cases, determinism, lattice alignment).
- `src/powerups/powerUpLevels.ts` — **power-up leveling (AH-0MUU2QJE2007JNR6)**: the shared, pure level model for power-ups all power-ups, mirroring weapon levelling. Exposes `POWER_UP_LEVEL_SPECS` (one or more base / finite cap / per-level parameter `k` / rationale specs per power-up, resolved through the shared `src/utils/curve.ts` curve family — exponential-saturation for most variables, **linear-clamped** for additive-capped schedules like the Smart Bomb radius/interval), the pure `resolvePowerUpAtLevel(powerUpId, level)` resolver, `summarisePowerUpLevelChange(powerUpId, from, to)` and the run-scoped `PowerUpLevelStore` (every collection — field pickup or hold-full reward — increments the level; the **permanent** component survives a timed window, the **temporary** component reverts at its TTL, and both reset only on run restart). **Every field pickup has a per-upgrade TTL — no kind is exempt** (parent AH-0MVSTKGC3003OMAC): timed kinds keep their level-resolved effect duration as the window (Speed Boost 10 s → 20 s, Frenzy 8 s → 16 s, …) and the eleven instant kinds declare a catalogue TTL (`PowerUpEntry.temporaryWindow`: Bomb / Smart Bomb / Orbital Strike / Mining Laser 10 s, Phase Shift / Teleport / Mystery UFO 15 s, Extra Life 10 s, Shield 15 s / Thorn Field 8 s / Force Field 8 s), composed by the single `resolveTemporaryWindow` helper; weapons use the same rule with their own 10 s window (`resolveWeaponTemporaryWindow`). Granted consumables (lives, the ready Phase Shift activation, the ready Teleport warp) are never clawed back when the level reverts. Existing stack/charge semantics are derived from the level model (Magnet/Mineral Scoop permanent stacks capped at 5, the **single-use** Phase Shift activation and Teleport warp — each a readiness flag plus its one recharge timer, with the `phaseCharges` axis retired, Extra Life lives capped at 5), preserving the Magnet/Mineral Scoop hybrid (a field pickup levels up and refreshes the timed attraction but does not add a permanent stack). The hold-full choice contract is exposed via an optional `ChoiceContext.powerUpLevels`, which makes `buildChoiceCandidates` emit `power-up-level` offers (with a change summary and New badge) rendered by the existing generic `MineralChoiceScene` with **no display-code change**; the launcher integration — `PlayScene`/`GymFormationScene`/`GymWeaponLeveling` supply the player's run-scoped power-up levels and `applyMineralChoiceReward` applies a `power-up-level` pick through the shared permanent `EffectsRegistry.applyCollect(id, true)` path — is shipped (AH-0MUV5CLVO002ZHS9). The resolver/store is **wired into `EffectsRegistry`** and the shared effect path so every field pickup levels the power-up up, effect strength is catalogue-resolved and there is no double-count (AH-0MUV5CLW6005VF7K); the Shield multi-hit absorption + Bomb ranged periodic bomb (`bombRange`/`bombFrequency`) are wired by AH-0MUVM9RAO004Y3LB, the **Smart Bomb** screen-pulse axes (`aoeRadius` 200 → 400 px linear-clamped, `smartBombDamage` 1 → 3, `smartBombInterval` 30 → 10 s linear-clamped descending) are wired by AH-0MV1BIWP9003EHRQ (re-balanced in AH-0MV8GPGBL009M0D8), the **Force Field** reflect axes (`forceFieldReflects` 3 → 10 reflect budget and `forceFieldRecharge` 45 s → 20 s recharge) are wired by AH-0MV1BIX1W006XF95, the **Mystery UFO** collector-drone axes (`mysteryUfoLifetime` 5 → 8 s, `mysteryUfoCapacity` 5 → 10 (a mineral count), `mysteryUfoRadius` 20 → 40 px, `mysteryUfoSpawnInterval` 30 → 12 s) are wired by AH-0MV9G113S009B37I (whose instant-bounty axes are retired), the **Chrono Field** axes (`chronoSlowFactor` halved to **0.25 → 0.375** speed removed on the unchanged `k=0.25` — enemy bullets keep **75 % → 62.5 %** of normal speed — plus the new level-scaled `chronoRadius` **150 px → 300 px** ring on `k=0.12`, applied only to bullets inside that inclusive ship-centred field) are wired by AH-0MWWDSA6P003RILE / AH-0MWWDSB0B000XH7R with the active-field ring drawn by AH-0MWWDSBSY0025AE6, and the **power-up leveling gym** (`src/scenes/gym/GymPowerUpLeveling.ts`, key `GymPowerUpLeveling`, label `PowerUpLeveling`) is the canonical place to observe every power-up's level curve — a threat-free gallery where a field pickup or a hold-full permanent reward raises the level, with the shared HUD showing each owned power-up's effective level and a gym-local `.gym-panel` readout listing every levelled power-up's run-scoped level plus its resolver-derived stats (AH-0MUV5CLVQ006V9HR). The gym's periodic mineral supply also mixes in **red 10-value deposits** on a deterministic `RED_MINERAL_SHARE` (≥ 30 %) rotation — every third spawn is built through the shared `createMineralDeposit` — and a pickup credits `Mineral.value` (10 red, 1 gold) instead of a flat amount, so the hold still fills at a usable pace as its capacity doubles on each permanent level-up (AH-0MW6OGSJP007K9W6). The readout panel also carries a gym-only per-row **Assign** button so a maintainer can drive any power-up to any level without collecting drops (AH-0MW82M3LB007OQG6): a click routes through the shared `grantPermanentPowerUp` seam (permanent level for a non-consumable, one clamped charge for a consumable, never a level), and when the six-slot loadout is full it first removes one random slot-counted power-up (seeded `sceneRng()`, exempt kinds never victims) through the new `PowerUpLevelStore.remove` / `Player.removePowerUp` whole-kind clear. The button is disabled at the kind's cap (all discrete curve axes at `cap`, or a full consumable pool / held single-use activation), and the shipped `PlayScene` gains no manual control. Coverage: `src/powerups/powerUpLevels.test.ts`, `src/utils/curve.test.ts`, `src/powerups/__tests__/choice.test.ts`, `src/powerups/effects.test.ts`, `src/scenes/__tests__/PlayScene.powerUpLevels.test.ts`, `src/scenes/gym/GymPowerUpLeveling.test.ts`, `src/scenes/core/powerUpLeveling.parity.test.ts`, `src/scenes/core/CombatScene.equivalence.test.ts` and `src/entities/Player.test.ts`. See GDD §4.4.3.
- `src/entities/Player.ts` — **cumulative + timed** weapon collection on the ship: `equipWeapon(id)` (adds to the active set, 10 s timer), `resetWeapon()` (clears all timed weapons), `tickWeaponTimers(dtMs)` (expires weapons silently), `getActiveWeapons()`, `getHeading()`, and **Euclidean onset scheduling** (`getBeatClock` shares the scene's single clock, `getFirePattern` exposes the active `(k, n, rotation, stepMs)` pattern, `getPendingFirePattern` the upgrade morph queued for the next bar downbeat, `tryFire` returns every active weapon whose next **onset** tick elapsed this frame, `getLastShotTime`/`getNextShotTime` are always exact onset ticks, and `getFireInterval` reports the legacy nominal cadence the hold-full metronome uses; `setRules` hot-reloads the lattice tempo and re-anchors the patterns — an upgrade morph only ever lands on a bar downbeat, AH-0MVYA1V8Z009SHMR). It also carries the run-scoped **power-up level store** (`collectPowerUp(id, permanent?)`, `getPowerUpLevel(id)`, `getPowerUpLevels()`, `resetPowerUpLevels()`) that the hold-full choice reads for its `ChoiceContext.powerUpLevels` (AH-0MUV5CLVO002ZHS9).
- `src/entities/PlayerBullet.ts` — Graphics-drawn player bullet (`vx`/`vy`, filled circle, per-weapon lifetime), created via `createPlayerBullet` and advanced via `advanceAndCull`, which **wraps it across all four screen edges** and expires it once its lifetime elapses (never culled off-screen; no physics bodies, matching the ScoutBullet precedent).
- `src/powerups/icons.ts` — distinctive code-drawn weapon icons (fan arc for Spread, parallel bars for Dual, waveform for Rapid, short stopping beam for Wave Laser, bank-shot zig-zag for Ricochet, splitting warhead cluster for Cluster Missile, orbiting satellite pods for Options, concentric rings for Nova, arced shell for Mortar, jagged bolt for Arc, expanding ground-wave ring for Quake, paired small detonation rings for Depth Charge, return/undo arrow for Reset) with the same **glowing drop bubble** as non-combat drops (`drawWeaponDrop` lays the per-type neon bubble under the icon; enlarged to `WEAPON_DROP_SIZE` = 16 px, which is also the weapon-drop collection boundary via the shared `dropCollectRadius()` helper); `src/audio/effects.ts` — spawn/despawn/collection/weapon-change cues plus the AOE fire/detonation cues (Web Audio synthesis, safe no-op fallback).
- `src/scenes/gym/GymWeapons.ts` — the scene: ship + auto-fire + round-robin weapon-drop spawner (**Spread → Dual → Rapid → Wave Laser → Ricochet → Cluster Missile → Options → Nova → Mortar → Arc → Quake → Depth Charge → Rear Guard → Broadside → Railgun → Shard Swarm → Heavy Slug → Reset**, one drop at a time, 7 s lifetime — parameterised via `WEAPON_DROP_LIFETIME`, sharing the `PowerUp` grow/hold/shrink lifecycle with the 5 s non-combat gym), per-drop Graphics (glowing bubble + icon) scaled with the lifecycle, collection gated at ≥3% scale with the same hull-touches-bubble radius as non-combat drops, **cumulative collection** (adds each weapon to the active set; `WEAPON_TIMEOUT_MS` = 10 s per weapon), Reset clearing all timed weapons, the shared "← INDEX" back button, and (uniquely) three inert practice targets so the inherited AOE dispatch/VFX demonstrate the Nova ring, Mortar blast, Arc chain, Quake ground-wave ring and Depth Charge paired blasts **and the shared player-bullets-vs-enemies pass demonstrates the wave laser's single-hit beam** and the shared player-bullet step demonstrates the ricochet's wall bounce and the shared split seam demonstrates the cluster missile's radial warheads and the shared orbit seam demonstrates the Options escort's orbiting pods. It also demonstrates **weapon evolutions** (`equipPairing` / `equipOwnedPairing`, epic AH-0MWL7OWPF003E4TP): equipping both halves of a shipped pairing fuses them into the evolved weapon through the same `_autoFire` → `Player.tryFire` dispatch the game runs.

The scene is reachable from the gym index ("Weapons" entry). Coverage: `src/utils/beat.test.ts` (BPM → period, quantisation boundaries, config override, clock reset), `src/utils/euclid.test.ts` (Bjorklund patterns, lattice helpers), `src/core/rules.test.ts` (beatBpm/weaponSubdivisions defaults, override, partial merge, corrupt fallback), `src/utils/weapons.test.ts` (pattern math, beat-subdivision fire rates, catalogue-wide on-grid invariant, `isTimedWeapon`, round-robin order, heading fallback) + `src/scenes/gym/GymWeapons.test.ts` (auto-discovery, ship presence, auto-fire, cumulative collection/timed expiry/reset, round-robin, grow/shrink, collection gating, shared-lattice onset spawns, and weapon-evolution pairing parity through the shared fire path) + `src/entities/Player.test.ts` (heading, cumulative collection, per-weapon timers/expiry, onset-only firing, per-bar onset count, exact lattice ticks, mid-bar collection, determinism, bar-boundary morphs) + `src/scenes/core/CombatCoreScene.test.ts` (fire cue + muzzle flash + bullet on the same onset frame) + `src/scenes/core/CombatScene.test.ts` (framerate-independent scene-level onset bullet spawns).

#### GymRhythm Gym Scene

The GymRhythm gym (`src/scenes/gym/GymRhythm.ts`, key `GymRhythm`, label `Rhythm`) auditions the **Euclidean weapon cadence** (epic AH-0MVYA1JFK003RLAW, AH-0MVYA28AC006XMKL). The ship carries the six canonical superposition voices at their level-0 ladder rungs — `heavy_slug E(1,16)`, `railgun E(2,16)`, `shard_swarm E(2,16)`, `arc E(4,16 rot 4)`, `cannon E(9,16)` and `rapid E(13,16)` — and fires them through the **shared scheduler**: the inherited `CombatCoreScene._tickPlayer` → `_autoFire` → `Player.tryFire` path the game runs. The scene owns no scheduling: it grants the cast through `Player.equipWeapon`, expands the live `Player.getFirePattern` data with the pure `euclidPattern` generator to draw the sixteen-step onset stack, and records every fire with `Player.getLastShotTime` — the scheduler's own attributed onset tick, so every onset in the gym is provably an exact tick of the same lattice `PlayScene` fires on. The resulting bar is the documented canonical **31-onset** slow + medium + fast superposition (`docs/BALANCING.md`). The overlay (`GymRhythm.ts:342` grid, playhead from the shared beat clock) is presentation only. A scripted capture `setup` may select/level the voices and add extra voices, but the canonical six are always present so the audition always demonstrates the documented fixture. Reachable from the gym index ("Rhythm" entry); coverage: `src/scenes/gym/GymRhythm.test.ts` (canonical stack, exact-tick/on-pattern fires, per-voice `k` counts, determinism, and an identical onset sequence to a bare `Player` driven with the same input) plus the parity-matrix row in `docs/GYM_PARITY.md`.

#### GymRechargeTuning Gym Scene

The GymRechargeTuning gym (`src/scenes/gym/GymRechargeTuning.ts`, key `GymRechargeTuning`, label `RechargeTuning`) is a dedicated balance harness for the two defensive abilities whose recharge pacing is level-derived only (AH-0MV82IAYG000WS8B). **Phase Shift** and **Teleport** are granted as permanent power-ups from the first frame — Phase Shift's permanent grant leaves its single activation ready, and Teleport's permanent grant leaves its single warp ready — while **two groups of three shooting `raider`s** sit left and right of the ship, so both abilities auto-activate repeatedly without a drop being collected. The bottom-left `.gym-panel` exposes one live slider per ability — **Phase Shift recharge (1–60 s)** and **Teleport recharge (1–120 s)**, both in 0.5 s steps and displaying seconds — plus an in-panel **SHOOT** toggle (on by default). Moving a slider immediately changes the recharge time applied to subsequently spent charges (a running timer keeps the duration it captured at spend time) and persists the value through the game-rules config (`phaseRechargeOverrideSeconds` / `teleportRechargeOverrideSeconds`, `null` = level-derived), so it survives a page reload and is re-applied on the next scene create. **The override is gym-only:** it is pushed into `PowerUpLevelStore.setRechargeTimeOverride` and is never read by `PlayScene` or any other gym, so the level catalogue's 30 s → 10 s / 60 s → 20 s stays authoritative for gameplay. The threats are built through the shared `createEnemyFromConfig` factory, emerge through the shared spawn presentation, fire through the shared `collectEnemyFire` dispatcher, and the wave timeout / auto-defence / teleport path is the shared `CombatScene`; auto-fire is disabled so the recharge cycle, not player fire, is the observation. Reachable from the gym index ("RechargeTuning" entry); coverage: `src/scenes/gym/GymRechargeTuning.test.ts` (slider DOM ids/labels/ranges, live application to the recharge timers, rules persistence round-trip, `null` fallback to the level-derived default, two-group raider spawn with shooting on, and the SHOOT toggle) plus the parity-matrix row in `docs/GYM_PARITY.md`.

#### Gym help overlay (`Help (?)`)

The three tuning gyms — **PowerUpsUtility**, **PowerUpsCombat** and **Weapons** — each show a **`Help (?)`** button immediately left of the shared `← INDEX` button; the **`?`** key opens the same overlay. Opening it pauses the gym's simulation (movement, spawning and firing all stop) and launches a full-screen, opaque `HelpScene` that lists exactly the drops that gym can spawn — one row per drop with the same code-drawn icon as the field drop, the display name and a one-line description.

- `src/powerups/types.ts` / `src/utils/weapons.ts` — the help copy is read from the shared catalogues (`POWER_UP_CATALOGUE.description` for all power-ups; `WEAPON_CATALOGUE.description` plus a `RESET_DROP` entry for Cannon/Spread/Dual/Rapid/Wave Laser/Ricochet/Cluster Missile/Options/Nova/Mortar/Arc/Reset), so the help cannot drift from implemented behaviour.
- `src/utils/gymHelp.ts` — `addHelpButton(scene, { gymKey, drops })` renders the button beside `← INDEX`, wires pointer/`?` to pause + launch the overlay, and exposes the id → `{ name, description, drawIcon }` lookup shared by the button and the overlay. `getHelpDescription(id)` exposes the same catalogue description to non-help consumers — the hold-full choice reads it so the overlay and the help share one copy (AH-0MV2N2591007UGPD).
- `src/scenes/HelpScene.ts` — the overlay: opaque full-screen background, icon/name/wrapped-description rows, and a default-focused `Close` control (Tab/arrows cycle focus, Enter/Space activate). `?`, `Close` or **ESC** close it and **resume the gym exactly where it paused**; while the overlay is open ESC closes the help and does **not** exit to the main menu (a paused gym receives no keyboard input, so close handling lives in `HelpScene`). It is registered in `src/core/gameConfig.ts` and deliberately lives outside `src/scenes/gym/` so the index discovery never lists it as a gym.

Coverage: `src/utils/gymHelp.test.ts`, `src/scenes/HelpScene.test.ts`, plus help-overlay integration assertions in `GymPowerUpsUtility.test.ts`, `GymPowerUpsCombat.test.ts` and `GymWeapons.test.ts`.

#### Minerals, the Ship's Hold & the Power-Up Choice (`GymMinerals`)

Asteroids drop **minerals** — small, stationary **gold** dots, with **orange** dots for the **Salvage** bounty's bonus drops (AH-0MVJ72I8O0009T09) — which fill a run-scoped **ship's hold**; when the hold fills, the game pauses for a **power-up choice** (GDD §4.4.1). Each destroyed small rock now leaves **two** minerals (doubled by `MINERAL_DROP_MULTIPLIER`, parent AH-0MWB9LCED004K67Y). The **first** hold fills at **5** minerals and each resolution **doubles** the next requirement (**5, 10, 20, 40, …**), so early power-ups arrive quickly while later ones ramp up. Every **player** mineral pickup is also confirmed audibly — a quiet chime (`playMineralCollectChimeSound()`, baked `aihell-mineral-chime`) whose **fill-based** pitch comes from the post-credit hold state through the single shared `CombatCoreScene.noteMineralCollected()` dispatch: the first mineral of every hold sounds the base note and a full hold sounds the top note on the quantised A-minor ladder, so the cue reports hull fullness rather than pickup tempo. The persisted `hullFillMineralChime` flag **defaults to ON**; with it OFF the legacy streak ladder (one scale degree per pickup) and its `MINERAL_CHIME_RESET_GAP_MS` (1.5 s of game time) reset return (GDD §4.4.1, §7.3).

- `src/entities/Mineral.ts` — the collectable: a small dot that persists until collected, is collected by the player on overlap, is absorbed by **non-asteroid enemies**, is inert to bullets and asteroids, and deals no damage. Its body is **gold** (`MINERAL_COLOR`) by default and **orange** (`MINERAL_SALVAGE_COLOR`) for Salvage bounty drops — an optional `MineralConfig.color` (and an additive colour argument on `scatterMineralDrops`) keeps every existing caller on the gold default (AH-0MVJ72I8O0009T09).
- `src/core/GameState.ts` — the ship's hold: `minerals`/`mineralCapacity` (first-hold capacity, default 5), `mineralHoldGrowthMultiplier` (default 2), `addMinerals(n)` (caps at capacity, returns overflow), `isHoldFull()`, `resolveHold()` (grows the capacity by the multiplier, then carries the overflow clamped to the new capacity). Run-scoped (reset by `startGame()` to the first-hold capacity, never written to the leaderboard).
- `src/core/rules.ts` — mineral tunables with the usual defaults + corrupt-JSON fallback: `mineralCollectAmount` (1), `mineralHoldCapacity` (first-hold capacity, 5), `mineralHoldGrowthMultiplier` (2), `mineralRedropBonusMin`/`Max` (additive re-drop bonus, 0.25/1.25). Persisted rules are schema-versioned (**v5**); pre-v2 (fixed-capacity) configs migrate to the new hold defaults, pre-v3 configs reset the re-drop tunables to the additive defaults, and pre-v5 configs reset the supply dial to the halved defaults (`powerUpDropChanceAtLevel1` 0.09, `powerUpDropChanceAtMaxLevel` 0.025, `asteroidExtraLifeDropChance` 0) so a stored pre-halving blob cannot silently keep the old odds (AH-0MW10ZVLH005IJRM AC5).
- `src/entities/BaseEnemy.ts` — per-enemy mineral accounting (`collectMineral()` / `mineralCount`) and the additive re-drop on death (`mineralRedropCount(rng)` = `MINERAL_DROP_MULTIPLIER × round(collected + random(bonusMin, bonusMax))`, i.e. doubled and with no upper cap; an enemy with no minerals still draws the bonus and may drop **0 or 2**, never one) / `spawnMineralDrops()`, delegating the scatter maths to `src/entities/Mineral.ts`; `Asteroid` overrides `collectMineral()` as a no-op and `mineralRedropCount()` to always return 0.
- `src/scenes/core/mineralKillDrops.ts` — the **single shared kill-drop rule** (`resolveMineralKillDrops(scene, entity, rng)`): small asteroid → **two** gold minerals (a deterministic symmetric pair) at the death site, large/medium → none, non-asteroid enemy → **twice** `round(collected + random additive bonus)` (no upper cap; an enemy that collected nothing may drop 0 or 2), laid out by the shared `scatterDoubledMineralDrops` (each random drop mirrored across the wreck so the doubling consumes no extra RNG draws). Consumed by **both** `PlayScene` and `GymFormationScene`, so the game and the gyms cannot diverge (pinned by the repo-wide guard in `CombatScene.equivalence.test.ts`). It also owns the **Salvage bounty seam** `scatterSalvageMineralDrops` (AH-0MVJ72I8O0009T09): the one shared helper `PlayScene` and `GymFormationScene` use to scatter the active Salvage window's bonus minerals in **orange** (`MINERAL_SALVAGE_COLOR`) instead of gold, so the bounty's colour and scatter maths cannot drift between the game and the gyms (also pinned by the equivalence guard). The drops are cosmetic-only in colour — one mineral each, same RNG draw order.
- `src/scenes/core/asteroidKillDrops.ts` — the **single shared asteroid Extra Life kill-drop rule** (`rollAsteroidExtraLife(entity, rng, chance)`, AH-0MV6M2M9P0078N4S): only a fully destroyed **small** asteroid rolls `rng() < chance` (`GameRules.asteroidExtraLifeDropChance`, default **0**); large/medium rocks split and never roll, and the tier gate runs before the RNG. A winning roll adds one `extra_life` pickup at the death site, **additive** to the generic per-kill pool and the mineral rule. At the shipped default the roll never fires (the rule is retained so a designer can re-enable it, AH-0MW10ZVLH005IJRM). Consumed by `PlayScene`, `GymFormationScene` (every asteroid-bearing gym, including `GymMinerals` with its cadence layer off) and `GymLevel`, so the game and the gyms cannot diverge (pinned by the repo-wide guard in `CombatScene.equivalence.test.ts`).
- `src/powerups/choice.ts` — the **pluggable** choice strategy: the default draws **three distinct** options at **weighted random** from the full drop pool (**every power-up and every weapon drop — the whole catalogue minus the `reset` utility and the field-pickup-only kinds, i.e. minus Extra Life**) and degrades gracefully below three entries. Owned `weapon-level`/`power-up-level` offers carry a **1.35×** weight (`OWNED_UPGRADE_BONUS_WEIGHT`) while unowned base entries keep 1.0×, so an owned upgrade appears **35% more often** than an unowned item relative to the pool (AH-0MUY47W62005FF74; retuned 1.1×→1.25× and then 1.25×→1.35× by AH-0MVCFB00Y004AQ2Z). When `ChoiceContext` supplies the player's run-scoped levels, an owned weapon's/power-up's base-pool entry is **suppressed** and replaced by its `weapon-level`/`power-up-level` offer, so each item is offered exactly once as a correctly-labelled upgrade (AH-0MUVRACE9001WVT2). Every option also carries a `description` of what the item does, resolved from the shared catalogue via `getHelpDescription`, rendered in the overlay's two-line description area, and the catalogue wording is **level-neutral** (accurate for both a timed field pickup and a permanent hold-full reward) so the overlay and the gym help show identical copy (AH-0MV2N2591007UGPD). `buildOwnedLevelUpOptions` is the **single** level-up option builder shared by the hold-full choice and the mini-boss reward (`src/powerups/unlocks.ts`), so both surfaces show the same level-accurate `changeSummary` and the copy cannot drift (AH-0MVL9P2SF009QFON AC3).
- `src/powerups/effects.ts` / `src/entities/Player.ts` — permanent-effect support: `applyCollect(id, true)` / `applyWeapon(id, true)` and `equipWeapon(id, true)` mark a chosen effect permanent so it never expires for the run (cleared on reset).
- `src/scenes/MineralChoiceScene.ts` — the modal hold-full overlay: three distinct options, each a **three-part block** (name → a **two-line shared-catalogue description area** that wraps long copy onto up to two lines → change-summary detail line; copy longer than two lines is ellipsised, AH-0MVBLBSG3002WHBI), a top-left **`YOUR UPGRADES`** panel listing the run's **permanent** weapons and power-ups (one `"<Name> Lv.<N>"` row per item, built by the shared pure `buildOwnedLoadout` from the same permanent snapshots the offers are priced from, with a `YOUR UPGRADES — none yet` empty state and no temporary field-pickup rows or levels, AH-0MVCRKAPL000L68Y), pointer + number-key selection, paused at the SceneManager level (mirroring `PauseScene`); an option the player does not yet own carries an emphasised **`★ New` marker that leads its title line** (`★ New` → `1.` → name) as a separate text object, bold and larger than the detail text with an outline and a warm glow, pulsing continuously (bounded scale 1.0→1.08 / alpha 1.0→0.75 yoyo, ~700 ms cycle) and torn down with its tween when the countdown starts (AH-0MVCFH6I4000AWRI; the detail line carries the change summary only, revising AH-0MUU1GOAU007RFVR · AC4); the pick is applied after a beat-locked 3-2-1 countdown (one count per beat, each with its cue), while every active player weapon's fire cue keeps playing at 0.3× volume (`HOLD_FULL_FIRE_VOLUME_SCALE`) with no bullets; on the beat after "1" the choice is applied, play resumes phase-locked on the same beat grid, and the hold resets with overflow.
- `src/powerups/ownedLoadout.ts` — **currently owned permanent loadout** (AH-0MVCRKAPL000L68Y): the pure `buildOwnedLoadout(powerUpLevels, weaponLevels)` builder behind the hold-full overlay's top-left `YOUR UPGRADES` panel. It filters the permanent snapshots to real drop kinds (excluding the permanent `cannon` and the `reset` utility, and ignoring levels below 1), orders rows weapons-first then power-ups in catalogue order (deterministic), and labels each `"<Name> Lv.<N>"` using the shared choice catalogue naming (`toChoiceOption(id).name`), so a temporary field pickup can never add a row or inflate a level. Consumed by all four hold-full launchers (`PlayScene`, `GymFormationScene`, `GymWeaponLeveling`, `GymPowerUpLeveling`) and rendered by the single shared overlay. Coverage: `src/powerups/ownedLoadout.test.ts`, `src/scenes/__tests__/MineralChoiceScene.test.ts`, the launcher suites and the hold-full parity guard in `src/scenes/core/CombatScene.equivalence.test.ts`.
- `src/scenes/PlayScene.ts` — wires the full loop through the shared rule: small asteroid kills drop **two** minerals, player/enemy overlap collection, enemy re-drop on death, the HUD hold bar (which fills proportionally to the **current** capacity as it grows), and the hold-full choice.
- `src/scenes/gym/GymMinerals.ts` — the **asteroids-only** gym demonstrating the whole mechanic (auto-discovered as the "Minerals" index entry), now dropping through the same shared rule; even with its opt-in cadence layer off it consumes the shared per-kill Extra Life rule, but that rule's default chance is **0**, so a small-asteroid kill only leaves an `extra_life` pickup if a designer raises `asteroidExtraLifeDropChance` (AH-0MW10ZVLH005IJRM); every formation gym also seeds **100 random minerals** on create (`GymFormationScene`) and drops on kill via the shared rule.

Coverage: `src/entities/__tests__/Mineral.test.ts`, `src/entities/__tests__/BaseEnemy.minerals.test.ts`, `src/core/__tests__/GameState.minerals.test.ts`, `src/ui/__tests__/HUD.minerals.test.ts`, `src/powerups/__tests__/choice.test.ts`, `src/powerups/__tests__/effects.permanent.test.ts`, `src/scenes/__tests__/MineralChoiceScene.test.ts`, `src/scenes/__tests__/PlayScene.minerals.test.ts`, `src/scenes/core/mineralKillDrops.test.ts`, `src/scenes/core/asteroidKillDrops.test.ts` and `src/scenes/gym/GymMinerals.test.ts`.

#### Boss (Central AI) Gym Scene

The Boss gym scene (Create Boss (Central AI) gym scene) is a standalone Phaser scene demonstrating the Boss — "The Central AI" from GDD §4.3: the final-challenge multi-phase enemy with a large neon hexagonal body, a pulsing central core, a 4-phase health bar, and distinct attack patterns per phase. It composes the shared `GymFormationScene` core library with a single-entity `Boss`:

- `src/entities/Boss.ts` — the Boss entity (extends `Phaser.GameObjects.Container`): a 100 px neon-red hexagon with a pulsing yellow core and glow ring, a screen-fixed 4-segment health bar, and a telegraph → attack state machine. Four phases (`BossPhase`): **Spread** (wide arc volley), **Spiral** (rotating outward volley), **Pulse** (expanding screen ring + aimed fan at the player's last known position), and **Desperation** (spread + spiral + aimed + ring combined at ~1.6× bullet speed). Each attack telegraphs for **600 ms** (`BOSS_TELEGRAPH_MS`, ≥ 500 ms per GDD) with a brightened core pulse and an audio cue before firing. Phase transitions play a sound and recolour the health bar (green → yellow → orange → red); at phase 4 the core visibly exposes/glows brighter as the desperation cue. The Boss is **multi-hit** (4 phases × 50 hits = **200 hits total**) and traces a **figure-of-eight** around its spawn anchor (≈120 px / ≈60 px amplitudes, ≈8 s per cycle). The health bar is camera-fixed at the top-centre of the screen and does not move with the boss; every hit plays a dedicated boss-hit cue and spawns an impact flash at the hit point.
- `src/scenes/gym/GymBoss.ts` — the gym scene: a thin `GymFormationScene` subclass spawning the single Boss centred on screen, reusing the standard HUD plus a **DAMAGE** button (beside SHOOT) that deals one hit of damage, advancing the health bar and (once the phase depletes) the phase. The status line reports the current phase (e.g. `Phase 2/4`).

Because the Boss is a multi-phase boss, it deviates from the 1-HP rule that applies to the other enemies (documented in `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md`). To exercise the Boss's own `update` state machine (telegraph → attack), `GymFormationScene` members used by `GymBoss` (`formationBaseX/Y`, `shootButton`, `statusText`, `_addButton`, `_bulletOffScreen`) were widened from `private` to `protected`.

On the gym index the real boss is the ENEMIES column's **Boss** row, which boots the dedicated `GymBoss` scene directly; `GymBoss` is excluded from the plain scene list (left column) so it is not listed twice. The `boss` enemy-config archetype is deliberately **excluded from the fodder dropdown** (`AH-0MV13G5EV008D41E`); the retired "Boss Swarm" index row is no longer shown. `GymBoss` also remains available programmatically and via its own tests. Coverage: `src/scenes/gym/GymBoss.test.ts` verifies scene/entity presence, visual style, health-bar segments, phase transitions via the DAMAGE button, all four phase attack patterns (including desperation combining patterns), telegraph timing ≥ 500 ms, and destruction/explosion.

### Prioritizing work

At this point we have a number of work items. How do we know which to work on first, and how will the AI decide which to dispatch in downtime?

The worklog CLI has a handy command `wl next` (use `wl next --help`) which drives the selection list in the Herdr UI. This uses a complex algorithm to decide which n work items should be worked on next. It takes into account item stage, priority, dependencies, age and much more. What this means is that the work items listed in your selection list in Herdr are the ones that should be worked on next and, generally speaking, the ones at the top of the list should be done first. 

You'll also notice that they are broken into groups. The first set of groups are items that are plan or intake complete. These are broken into sub-groups. Generally speaking it is safe to work on one item in each sub-group. There's no guarantee of no conflict, but the AI does its best to avoid problems. The next group is the "idea" group, these are items the AI is not yet able to place into an implementation group, they must go through the intake process first. Finally there is the "In Review" group, these are waiting to be audited and approved by the producer, ready for release.

The one exception to this rule is the Critical group. Any items marked as critical priority and not yet implemented will appear here (at the top) regardless of their stage. You should always address critical items first. 

Note that blocked items (that are not critical) will not appear in the Context Hub, but items that block other items will appear in an appropriate ordering, for example, a medium work item that blocks a high priority item will appear higher than a medium that is not blocking anything.

In the previous sections we created a number of ideas and performed an intake for the player gym scene. We didn't specify a priority, so these will all be marked as medium. However, the Bootsrapping item is on the critical path and thus will appear first in the list. We can run that through the intake, plan and implement phases now. While it is working we can run intake on the enemy gym scenes work item.

This intake will create another bunch of work items, one for each of the enemy gym scenes. The refactor work-tem, when intake is complete, will be marked high priority and be blocked on the first three enemy gym scenes. This will mean the first three gym scenes are guaranteed to be prioritised above the others. In addition, since the refactor is high priority and the remaining gym scenes are medium the refactor work item will be placed higher in the priority, once unblocked, than the remaining work items.

This orderting will be true for both the producer and Context Hub when dispatching work, though the human can override if they feel it is appropriate. In other words, I could go to bed at this point and when I wake up the project will have progressed nicely.

### How much work per sprint?

You can control how many work items are displayed in the Context Hub, which we find is a convenient way of defining the deliverables in a sprint. This approach doesn't use story points or similar metrics, and thus is not optimal if your goal is to release on a predictable schedule. However, we like the approach and so it's what we have (though it is worth noting that the system does have effort and risk estimates which means it would be "trivial" to do time estimated sprint planning).

Note that regardless of how many items you configure to display if there are any critical items they will always be displayed. So you may sometimes find more than the configured number. 

### Ship It!

Once all the work items in a sprint have been implemented we have an optimal time to create a release. So lets do it, using the `Ship` skill.

The ship skill will ensure all work items that are in_review have been fully audited and have been signed off by a producer. If any problems are discovered during this process they will be handled automatically or raised for producer attention, depending on the issue type and severity. It will also ensure that no critical work item is outstanding. Once the checks are complete a release is cut, pushed to git and tagged. Version numbers are increased and we can start work on the next sprint.

To run a release hit `S`, a dialog will appear asking you to confirm the intention is to ship (by typing `ship`). Alternatively, as with all actions carried out from the Context Hub, you can ask your agents in chat with somethiung like "Ship It".

Once the ship process starts the project is put into a code freeze mode. The scheduler will no longer schedule implementation work, though intakes and planning work items will still be dispatched. This means that while the (sometimes time consuming) QA processes are running we can continue to add work items for the development of the game. 

#### Publishing to GitHub Pages

Every release is published automatically to GitHub Pages at
<https://sorratheorc.github.io/AI_Hell/>. The deploy is driven by
[`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml), which
triggers **only** on pushes of tags matching `v*` (the release tags cut by the
ship skill); branch pushes and pull requests never deploy. The regression test
[`scripts/deploy-pages-workflow.test.ts`](scripts/deploy-pages-workflow.test.ts)
pins that tag-only trigger contract.

The workflow's `deploy` job runs in the `github-pages` environment, which has a
custom deployment branch policy. If that policy allows only the `dev` branch,
every release tag is rejected by environment protection **before any deploy step
runs** — the resulting failed check run lands on the release branch and blocks
the automatic release merge. The environment must therefore allow both:

- `branch:dev` (kept for parity with the previous configuration), and
- `tag:v*` (so release tags can deploy).

Apply, or recover, the policy with the idempotent setup script:

```bash
scripts/setup-github-pages-environment.sh [--repo <owner/name>]
```

- It reads the current policies, adds `tag:v*` only when it is missing, and
  never removes or rewrites existing policies.
- It is safe to re-run: a second run reports
  `✅ github-pages already allows tag:v* — no change made.` and exits `0`.
- It requires `gh` on `PATH`, authenticated with **repository admin** rights
  (the environment policies API requires admin). When `gh` is missing or the
  session is unauthenticated it fails loudly with an actionable message and
  makes no changes.
- `--repo <owner/name>` targets a specific repository; it defaults to the
  repository of the current clone (via `gh repo view`). Use `--help` for the
  full usage text.

Verify the configured policy:

```bash
gh api repos/SorraTheOrc/AI_Hell/environments/github-pages/deployment-branch-policies \
  --jq '.branch_policies[] | "\(.type):\(.name)"'
```

This must print both `branch:dev` and `tag:v*`.

If the `gh` token lacks repository admin rights, apply the policy manually
(GitHub UI → **Settings → Environments → `github-pages` → Deployment branches
and tags**), or with the equivalent API call:

```bash
gh api --method POST \
  -H "Accept: application/vnd.github+json" \
  repos/<owner>/<name>/environments/github-pages/deployment-branch-policies \
  -f name='v*' -f type='tag'
```

## Assets and credits

Every asset the game ships is **bundled** in the repository and served from
`public/` by Vite; the game **never fetches assets at runtime** (no NASA API
calls, no CORS surprises and no non-deterministic tests or demo captures).

### Level backgrounds

Each of the ten campaign levels renders its own NASA space photograph behind
the neon gameplay. The photos live in
[`public/assets/backgrounds/`](public/assets/backgrounds/), one
`background-<slug>.jpg` per texture key in
[`src/data/backgrounds.ts`](src/data/backgrounds.ts) — the deterministic
level→background manifest.

- **Licence:** the photos are **NASA public domain** (US Government works) and
  NASA's media usage guidelines apply —
  <https://www.nasa.gov/nasa-brand-center/images-and-media/>.
- **Attribution:** every photo's NASA title, asset id, source URL, licence and
  retrieval date are recorded in
  [`ATTRIBUTION.md`](public/assets/backgrounds/ATTRIBUTION.md), the single
  canonical credits table. That file is generated by the dev-only
  `scripts/fetch-nasa-backgrounds.mjs`, so a filename can never drift from its
  source record.
- **Resolution/compression policy:** each photo is resized to at most
  **1920×1080** (the 2× HiDPI canvas budget; the shipped set renders at
  1600×900) and JPEG-compressed to ≤ 512 KB per file and **≤ 5 MB** for the
  whole directory (the bundled set is ~2.4 MB). The asset test suite fails the
  build if a photo exceeds those budgets.
- **Bundled, never fetched at runtime:** the committed images are loaded by
  `src/scenes/core/backgroundLoader.ts` through Phaser's texture manager, and
  nothing under `src/` reaches `nasa.gov` or the NASA images API. Attribution
  and licence are linked from the Game Design Document (§3.2 and §7.1).

## Local versus Remote LLM

Local LLMs (for most of us) are slower but cheaper, remote LLMs are more expensive, but faster. I find that many people believe their AIs need to be super responsive, but I disagree (which is handy because I can't afford big AI bills). However, I do want them to be faster when I'm actively working with them. When I'm asleep I want them working, but I'm not as worried about speed. This means that I can save money with slower local LLMs overnight while leveraging paid models alongside the local LLMS during the day.

This is where the LLM Manager proxy comes in. The proxy has a number of important features for managing local vs remote work. The goal is to bring as much work as possible to the local LLM, while also enabling the use of remote LLMs to keep things moving at a pace. 

The most important feature in this regard is the ability to route traffic dynamically to local (cheap and slow) models or remote (fast and more expensive). By dynamically I mean the proxy, with the help of the context hub, adapts to circumstances. For example, if the system detects that there is no human working with the AIs right now it will reconfigure things to send more work to the proxy, e.g. it will reduce the number of slots available, therefore allowing a larger context, therefore reducing the number of work items that fall back to remote LLMs. If the system detects a human is present, e.g. a human manually enters a command into the Context Hub, then the proxy will switch to a faster mode that has more local slots, but with smaller contexts. This results in more simultaneous jobs, but with more frequent fallback to remote LLMS.

Once the proxy is configured you get all this for free, and more. For example, you can define fallback chains of models that will seek the cheapest available remote model for you. Control of what models are available and when is provided through a number of mechanisms, such as they can be timed, so you can take advantage of off-peak charging available from some providers or token budget based.