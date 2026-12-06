# Memory and orchestration for computer-use agents

Learning notes, written 2026-12-04. Builds on `computer-use.md`; nothing from
that note is repeated here.

How to read the claims:

- **[R]** read on the linked source this session (by me or by a research
  sub-agent that opened the page).
- **[S]** seen only in a search-result excerpt of the linked page.
- **[U]** not verified: secondary source, inference, or general knowledge.

Model names and scores are as of this date and will age fast.

## 1. Memory: what agents keep between runs

Five designs exist. They differ in what is stored and how much a model is
still needed at run time.

| Design | Stored unit | Model at run time | Examples |
| --- | --- | --- | --- |
| Action cache | One resolved selector per instruction | Only on a miss | Stagehand, Momentic |
| Compiled run | A whole script or state machine per task | Only on a miss | Skyvern, Workflow Use, Browser Use scripts, PreAct |
| Skill library | Parameterised functions per site, called by the agent | Yes, but fewer steps | SkillWeaver, ASI, Voyager |
| Text experience | Workflows, tips or summaries put in the prompt | Yes, every step | AWM, Agent S, WebCoach |
| Declared by the site | Tools the site itself publishes | Yes, to pick the tool | WebMCP |

### 1.1 Action caching and replay (products)

| System | Stored | Retrieved by | When stale | Reported result |
| --- | --- | --- | --- | --- |
| **Stagehand** server cache ([docs](https://docs.stagehand.dev/v4/best-practices/caching), [blog](https://www.browserbase.com/blog/stagehand-caching)) | Selector, prompt and action config for each `act`/`observe`/`extract`. No secrets. | Hash of instruction + URL + options + a fingerprint of the page snapshot. Variable *names* are in the key, values are not. Model choice is not in the key. | Page changed means the key does not match: model is called and a new entry written. If a cached selector no longer resolves, full inference. Entries last 48 hours, scoped to one project. A `threshold` sets how many identical results are needed before the cache serves. | "As high as ~80%" speedup on the second of two runs, vendor-measured [R] |
| **Stagehand** local cache, v3 ([docs](https://docs.stagehand.dev/v3/best-practices/caching), [agent scripts](https://docs.stagehand.dev/v3/best-practices/deterministic-agent)) | Files in a `cacheDir`, one per action or agent step. Meant to be committed to git. | Instruction + start URL + agent options and config | Docs say: delete the directory when the DOM changes | "10-100x faster", vendor claim, no method given [R] |
| **Skyvern** ([docs](https://www.skyvern.com/docs/developers/browser-automation), [blog](https://www.skyvern.com/blog/asking-ai-to-build-scrapers-should-be-easy-right/)) | Playwright code generated from a successful run, plus the *intent* of each action | Per workflow, `run_with="code"` | `ai_fallback` (default on): try another selector for the same intent, then ask the model once, then fall back to the original prompt and regenerate the code | Across customers: 278.95 s to 119.92 s (2.3x), $0.11 to $0.04 per run (2.7x) [R]. Self-hosted only; Skyvern Cloud does not replay the code [R] |
| **Workflow Use** (Browser Use, [repo](https://github.com/browser-use/workflow-use), 4.3k stars) | JSON workflow with variables, made from one recorded or agent run | Workflow id | A failed step falls back to a Browser Use agent | README says not for production [R]. Scored 0 on warm replay in PreAct's WebArena test [R, from PreAct] |
| **Browser Use Cloud** rerunnable scripts ([docs](https://docs.browser-use.com/cloud/agent/scripts.md)) | A script the agent wrote and tested, kept in a workspace | Pass the same `workspace_id` | The agent is asked to check the live result and repair the script | None. Docs: every later run "still starts a model and uses tokens" and tell you to measure before claiming savings [R] |
| **Momentic** ([docs](https://momentic.ai/docs/reliability/step-cache)) | Per step, several ways to find the target: screen position, appearance, text, accessibility attributes | Step identity; the runner picks which signals matter from the step's wording | Signals no longer match: re-resolve with the model and update the entry in place | Homepage shows about 96M test runs [S] |

Two facts worth noting:

- Browser Use **retired its Skills product** (recorded, parameterised site
  skills with a marketplace). Creating one now returns `410 Gone`; the docs
  point to rerunnable scripts instead
  ([docs](https://docs.browser-use.com/cloud/legacy/skills.md)) [R]. The
  reason is not stated.
- Skyvern lists as unsolved: each replay heals in isolation, with no learning
  across failures, and data extraction is still read by the model every time
  [R, same blog].

### 1.2 Memory learned from trajectories (papers)

| System | Stored | How built | Retrieved by | Against wrong or stale entries | Result |
| --- | --- | --- | --- | --- | --- |
| **AWM** ([2409.07429](https://arxiv.org/html/2409.07429v1)) | Text workflows with variables such as `{product-name}` | LLM, from labelled examples or from its own runs that an LLM judge passed | None: all workflows for the site go in the prompt | Judge at creation only. Paper admits wrong workflows get in. | WebArena, GPT-4: 23.5 to 35.5; steps 7.9 to 5.9. Mind2Web step success 36.2 to 45.1 [R] |
| **SkillWeaver** ([2504.07079](https://arxiv.org/html/2504.07079v1)) | Python functions wrapping Playwright code | Explores each site unprompted for 160 rounds, proposes skills, practises them | An LLM picks relevant functions and drops those whose preconditions fail | Each function is run as a test and debugged. Appendix admits "verified" meant "did not throw". | WebArena, GPT-4o: 22.6 to 29.8. Live sites: 40.2 to 56.2. GPT-4o-mini with skills written by GPT-4o: 9.2 to 14.1 [R] |
| **ASI** ([2504.06821](https://arxiv.org/html/2504.06821v2)) | Python functions added to the agent's action list | From its own successful runs | They are simply available as actions | Strongest check of the three: re-run the task using the new skill; it must pass, call the skill, and change the page. Only 15.6% of attempts are kept. | WebArena, Claude 3.5 Sonnet: 32.7 plain, 36.3 AWM, 40.4 ASI; steps 5.6 to 5.0. Ablation: unverified text 32.6, verified program 40.1 [R] |
| **Agent S** ([2410.08164](https://arxiv.org/html/2410.08164v1)) | Two text stores: whole-task summaries, and successful subtask plans | Self-play on made-up tasks, then updated as it works | Embedding similarity | Self-judged only | OSWorld, GPT-4o: 20.58% vs 11.21% baseline. On 65 tasks: 26.15 full, 21.41 without task summaries, 18.46 without subtask plans [R] |
| **PreAct** ([2606.17929](https://arxiv.org/html/2606.17929v1)) | A state machine per task: states are accessibility-tree checks, transitions are actions | An LLM compiles the first successful run | An LLM reads program descriptions; an embedding retriever did better (100% vs 75.6%) | Checks each state during replay and falls back to the agent on a miss. Before storing: reset, replay, and require the task checker to pass. | 8.5 to 13x faster warm on WebArena. See below. [R] |
| **Voyager** ([2305.16291](https://arxiv.org/abs/2305.16291)) | Code skills (Minecraft) | From its own play, with self-checks | Not in abstract [U] | Self-verification | 3.3x more items found than prior work [R, abstract] |

Also confirmed to exist, abstract only [R]: Mobile-Agent-E, text tips plus
executable shortcuts ([2501.11733](https://arxiv.org/abs/2501.11733));
GUI-explorer, explores an app first and mines what each action leads to
([2505.16827](https://arxiv.org/abs/2505.16827)); AutoDroid, app knowledge
from exploration ([2308.15272](https://arxiv.org/abs/2308.15272)); Agentic
Plan Caching, cost down 50%, latency down 27%
([2506.14852](https://arxiv.org/abs/2506.14852)).

Agent S2 kept the Agent S memory. Agent S3 never mentions it; that it was
dropped is my inference [U].

**PreAct is the paper closest to cq, and its findings are sobering** [R]:

- Without the store-time check, every one of 48 warm replays on WebArena
  scored 0. The check rejects about 83% of compiled programs there.
- Compiling and checking adds 162% (Android) to 217% (OSWorld) wall time to
  the first run.
- Tasks solved, first run vs replay, with the check on: +1.2 on AndroidWorld,
  +0.2 on OSWorld, -4.0 on WebArena. Replay made things faster, not more
  correct.
- On 30 unseen OSWorld tasks, reusing programs hurt: 55.6% vs about 67%.
- State machine vs flat script: no significant difference (p = 0.125).
- The check must re-execute the task, so it needs an environment that can be
  reset. On a live site with side effects it cannot run.

### 1.3 Agent Skills as packaging

A skill is a folder with a `SKILL.md` (YAML `name` and `description`, then
instructions) and optional `scripts/`, `references/`, `assets/`
([spec](https://agentskills.io/specification)) [R].

| Question | Answer |
| --- | --- |
| Stored | Instructions plus runnable scripts. Written by a person or a model; nothing is learned automatically. |
| Retrieved | Only name and description are loaded at start, about 100 tokens per skill. The model reads the body when a task matches, then files as needed ([Anthropic docs](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview)) [S] |
| Stale | No mechanism. A skill is a file; someone must update it. |
| Results | None published for computer use [U] |

It is an open format read by several agents, per agentskills.io's client list
(not opened) [U]. Browser Use, Skyvern, Momentic and Cua all ship skills that
teach a coding agent to use their tool [R, their doc indexes]. These are
"how to use the driver" skills, not per-site knowledge.

### 1.4 Per-site knowledge and site maps

| Approach | Who writes it | Status |
| --- | --- | --- |
| **WebMCP**: the page registers named tools with schemas; the agent calls them instead of clicking | The site owner | W3C community draft, Chrome origin trial ([Chrome docs](https://developer.chrome.com/docs/ai/webmcp), [repo](https://github.com/webmachinelearning/webmcp), 5.1k stars) [S]. Stagehand v4 already reads them with `page.tools()` ([docs](https://docs.stagehand.dev/v4/reference/page)) [R] |
| Explored skill library per site | The agent | SkillWeaver, above |
| Transition knowledge per app | The agent | GUI-explorer, AutoDroid, above |
| Object repository: a versioned file of named elements per page | A tool, at build time | Old idea in RPA and testing. `maponce` is a 1-star project that does exactly this in YAML with a healing ladder ([repo](https://github.com/shivampatel0714/maponce)) [R] |

I found no widely used, shared, per-site knowledge file for agents. `llms.txt`
is for docs, not actions [U].

### 1.5 What Cua offers

All [R], from [cua.ai/docs](https://cua.ai/docs/llms.txt):

| Feature | What it is | Is it learned memory? |
| --- | --- | --- |
| Skill pack (`cua-driver skills install`) | Fixed instructions for using the driver | No |
| `cua skills record` | A human demonstration with video that an agent can read | No: recorded by a person, not replayed |
| Trajectory recording | A folder per action with the call, state and screenshot | Raw material only |
| `replay_trajectory` | Re-ran a recording | **Deprecated**, removal after 26 Nov 2026. Docs: it "replay[s] clicks blindly from old coordinates"; element tokens do not survive a session |
| Computer History | Encrypted, metadata-only event log | Early preview |
| Agent homes in the Cua Volume | The harness's own memory files (Claude Code, Codex, Hermes) persisted across Spaces | Storage for someone else's memory |
| Checkpoints and batched forks | Start many sandboxes from one saved state | Not memory, but what a PreAct-style check needs |

So Cua stores and moves memory but does not build any. That matches its
stance of having no agent of its own.

### 1.6 How fast does this knowledge go stale?

- 176 tasks over 20 apps with old and new versions: only 44% of tasks keep
  the same action sequence after an update. Changes: steps added or removed,
  moved entry points, renamed controls
  ([2609.39547](https://arxiv.org/html/2609.39547v1)) [R, partial read].
- An LLM repaired 55 to 68% of 133 broken selectors; Healenium repaired 23%
  [S, SSRN paper, link not kept].
- I found **no study of how long a selector or a map survives on live
  websites over calendar time**.

## 2. Orchestration: more than one model or agent

### 2.1 The patterns

| Pattern | Roles | Typical models | Evidence |
| --- | --- | --- | --- |
| Planner + grounder | Large model says what; small model says where | GPT-5 or o3 + a 7B to 72B grounder | GTA1: 7B grounder + GPT-5 61.0, 32B + GPT-5 63.4 on OSWorld ([2507.05791](https://arxiv.org/html/2507.05791v5)) [R] |
| Manager + worker | Manager splits the task into subgoals; worker acts | Same large model in both | Agent S2: 34.5% vs 26.0% for Claude 3.7 alone ([2504.00906](https://arxiv.org/html/2504.00906v1)) [R]. Then removed in S3. |
| Step-level judge | Sample K next actions, a judge picks one | Planner model as judge | GTA1, above |
| Run-level judge (best of N) | Run N whole attempts in separate VMs, a judge picks one | GPT-5 runs, GPT-5 judge | Agent S3: 62.6% single run, 69.9% with N=10, 72.6% mixing GPT-5 and Opus 4.5; human 72.36% ([2510.02250](https://arxiv.org/html/2510.02250v2)) [R] |
| Orchestrator + specialists | Lead agent with a ledger; web, file, code and terminal agents | All GPT-4o | Magentic-One: GAIA 32.33%, WebArena 32.8%. Removing the ledgers costs 31% ([2411.04468](https://arxiv.org/html/2411.04468v1)) [R] |
| Parallel sub-agents | Lead hands independent pieces to copies of itself | Large lead, smaller workers | Anthropic research system: +90.2% on an internal eval for about 15x the tokens of chat ([post](https://www.anthropic.com/engineering/multi-agent-research-system)) [R]. Not a computer-use result. |
| End to end | One model does everything | UI-TARS-2 | OSWorld 47.5 ([2509.02544](https://arxiv.org/abs/2509.02544)) [R] |

### 2.2 The trend is toward fewer roles

Agent S3's own ablation, all GPT-5 on OSWorld [R]:

| Version | Success | Model calls | Time |
| --- | --- | --- | --- |
| S2 (manager + worker) | 48.8% | 73.6 | 2367 s |
| S2 without the hierarchy | 57.9% | 41.4 | 1133 s |
| S3 (flat, can write code) | 62.6% | 35.1 | 891 s |

The paper calls a separate planner "unnecessary and sometimes
counterproductive": subgoals go stale as the screen changes.

Leaderboards agree. On OSWorld-Verified
([site](https://os-world.github.io/)), the top rows that loaded are single
general models: claude-fable-5 86.0%, claude-opus-5 83.4%, Muse Spark 1.1
80.7%; one specialised model, Holo3-35B, 80.4% [R]. Framework rows did not
load, so this view is incomplete. On WebArena a third-party tracker
([steel.dev](https://leaderboard.steel.dev/leaderboards/webarena/)) lists
WebTactix 74.3% (tree search, one model in several roles), OpAgent 71.6%
(Gemini 3 Pro planner + Qwen2.5-VL-72B grounder), IBM CUGA 61.7%, OpenAI
Operator 58.1% [R on the tracker, not the official board].

One counter-claim: Simular's Sai, which routes between frontier and specialist
models, self-reports 41.7% on OSWorld 2.0 at $14.34 per task
([post](https://www.simular.ai/articles/sai-tops-osworld-2-0)) [R,
self-reported].

What survives: **the grounder split** when the planner is weak at
coordinates, **parallel attempts**, and **a judge**.

### 2.3 Judges are the weak link

| Source | Finding |
| --- | --- |
| Agent S3 | Its judge picks the right run 78.4% of the time against OSWorld's checkers. With N=4, at least one run succeeds in 74 to 80% of tasks but the judge-picked run succeeds in 65 to 72% [R] |
| WebJudge ([2504.01382](https://arxiv.org/html/2504.01382v4)) | About 85% agreement with humans [R] |
| AgentRewardBench ([2504.08942](https://arxiv.org/html/2504.08942v2)) | 12 LLM judges on 1302 runs: none above 70% precision [R] |
| Browser Use judge ([docs](https://docs.browser-use.com/cloud/agent/judge.md)) | Reads the run summary and up to 20 screenshots; pass or fail. Docs say it "can be wrong" [R] |

Best-of-N also needs N independent copies of the same starting state. S3
notes it breaks on shared state such as a real inbox or cart [R].

### 2.4 What vendors ship

| Vendor | Offering | Source |
| --- | --- | --- |
| OpenAI | Agents API with `max_concurrent_subagents: 3`, each with its own context. Computer use runs code in a sandbox. | [post](https://openai.com/index/introducing-the-agents-api/) [R] |
| Anthropic | Orchestrator-and-workers guidance: add agents "only when it demonstrably improves outcomes" | [post](https://www.anthropic.com/engineering/building-effective-agents) [R] |
| Google | Gemini computer use; Mariner running about 10 tasks in parallel | [U] for the parallel figure |
| Browser Use | 10 to 1000 concurrent browsers by spend tier; optional judge; no planner role in current docs. Own agent that writes code scored 76% vs 67% step-by-step on their 106-task set, at $1.64 vs $0.87 median. | [docs](https://docs.browser-use.com/llms.txt) [R] |
| Cua | Cloud and Fleets ended 18 Oct 2026; the `cua-agent` loop that composed planner + grounder is deprecated. Now: local or own-cloud sandboxes, checkpoints, batched forks, child Spaces. | [notice](https://cua.ai/docs/cua-sdk/guides/cua-cloud-ended.md) [R] |
| Cua CUA-S1 | "Early research stage". `nano`: about 855K parameters, scores every (element, action) pair in one pass. Two LoRA adapters on Qwen3.5-4B. Only number: forms 97.5% in-distribution, 29.3% held-out. No speed or benchmark figure. | [repo](https://github.com/trycua/cua/tree/main/libs/cua-s1) [R] |

## 3. Is computer use really used for QA?

Yes, in two different shapes.

**Shape 1: the model writes or repairs a script; the script runs without it.**
This is what regression suites use.

| Product | How | Source |
| --- | --- | --- |
| Playwright Test Agents | Planner writes a plan, generator writes test files, healer patches failures | [docs](https://playwright.dev/docs/test-agents) [S] |
| QA Wolf | Agent walks the flow once, then writes plain Playwright. Argues against run-time agents: the same test can take a different path each run. | [changelog](https://www.qawolf.com/changelog/automation-ai) [R] |
| Momentic | Cached steps, model only on a miss. Names Notion, Quora, Webflow as customers. | [docs](https://momentic.ai/docs/reliability/step-cache) [R], homepage [S] |

**Shape 2: the model drives every step.** Used by coding agents to check their
own change once, not as a stored suite.

- Cursor: cloud agents test their change in a VM and attach video. Over 30%
  of Cursor's merged PRs come from these agents
  ([blog](https://cursor.com/blog/agent-computer-use)) [S].
- Cognition: Devin plans a test from the diff, runs it by computer use, and
  sends a recording ([blog](https://cognition.com/blog/introducing-devin-2-2))
  [S].
- Anthropic: an evaluator agent clicked through a built app with Playwright
  MCP and filed bugs
  ([post](https://www.anthropic.com/engineering/harness-design-long-running-apps))
  [R].

**Where it falls short of scripted tests:**

| Problem | Evidence |
| --- | --- |
| False passes | Anthropic: "Out of the box, Claude is a poor QA agent"; it found bugs then approved anyway [R, same post] |
| Low defect detection | WebTestBench: every model under 30% F1 ([2603.25226](https://arxiv.org/abs/2603.25226)) [S for the figure] |
| Flaky verdicts | One step got seven different answers across trials. Symbolic assertions fixed it: 96% precision and recall on 100 injected bugs ([2602.11724](https://arxiv.org/html/2602.11724v2)) [S] |
| Cost and speed | One Playwright MCP task: 12 to 22 model calls, 48 to 116 s, 241K to 841K tokens ([testdino](https://testdino.com/blog/playwright-mcp-token-cost)) [S, third party] |

**Where it does better:** exploratory testing (WebProber found 29 usability
issues on 120 sites, [2509.05197](https://arxiv.org/abs/2509.05197)) [R,
abstract], and checking a change that has no test yet. Self-healing accuracy
has only vendor numbers [U].

## 4. Verification: how an agent knows it worked

Added 2026-12-06. Sections 2.3 (judges) and 3 (QA) hold related findings;
they are not repeated here.

### 4.1 The term

"Verification engineering" is a 2026 term from coding-agent practice, not
from GUI-agent research. It means building the checks that catch an agent's
mistakes before they ship. One practitioner list of principles: write the
success criteria before the work, separate the author from the judge, run
deterministic checks before asking a model, verify in a running environment,
save the evidence, and get human approval for consequential steps
([explainer](https://lightsprint.ai/blog/what-is-verification-engineering))
[R]. The older, wider term is "harness engineering": OpenAI's Codex team
describes agents driving the app through Chrome DevTools and comparing state
before and after a UI path
([post](https://openai.com/index/harness-engineering/)) [R]. No GUI-agent
paper found uses "verification engineering" as a term of art.

### 4.2 Where a check can sit

| When | What is checked | Cheapest checker | Example |
| --- | --- | --- | --- |
| Before the action | Is this the right action? Is it risky? | Small model or rules | GUI-Critic-R1, V-Droid, Gemini's safety decision |
| Right after the action | Did the state change as intended? | Read the element back | Cua Driver `effect`, OpenAdapt read-back |
| At a named point in the plan | Is a stated condition true? | Selector or code assertion | Playwright `expect`, cq `expect`, Skyvern `validate` |
| End of task | Was the goal met? | LLM judge | Browser Use judge, Universal Verifier |
| Across attempts | Which of N runs is best? | LLM judge | Agent S3 (section 2.2) |
| Before storing memory | Does the saved plan replay correctly? | Replay plus the task's checker | PreAct, ASI (section 1.2) |

### 4.3 What the products actually check

| Product | Per action | Per task | Missing |
| --- | --- | --- | --- |
| **Stagehand** ([act](https://docs.stagehand.dev/v4/basics/act), [agent](https://docs.stagehand.dev/v3/references/agent)) | `act()` returns `success` and a message saying the action was performed on a selector. `selfHeal` re-infers once if a recorded selector no longer resolves. Docs suggest calling `observe()` first and checking the proposed action against an allowed list. | `agent()` returns `success` and `completed`, the agent's own report. On an `act` failure, the documented pattern is to fall back to `agent()`. | No check that the page changed as intended. No assertion API. No judge. "Success" means the click was dispatched. Its evals are for comparing models, not checking your run. [R] |
| **Browser Use** open source ([output](https://docs.browser-use.com/open-source/output.md)) | None documented | `success` is the agent's own claim; docs say to verify important actions independently. A judge runs by default after every run: one more call to the same model at low effort, reading the transcript (up to 120k characters) and up to 4 screenshots. It also flags prompt injection and CAPTCHAs, and writes up to 5 "gotchas" for the next run. | The judge is the same model as the agent. No code assertions. [R] |
| **Browser Use** cloud ([judge](https://docs.browser-use.com/cloud/agent/judge.md)) | None documented | Optional judge, a separate model, up to 20 screenshots, pass or fail with no partial credit. Takes your own criteria or expected answer. | Docs: not deterministic, can be wrong, not a security boundary. [R] |
| **Skyvern** ([actions](https://www.skyvern.com/docs/reference/actions.md)) | `page.validate("the user is logged in")` returns true or false | Run `status`; anything but `completed` means the goal was not met | `validate` is an LLM reading the page, so it is a small judge, not a deterministic check. [R] |
| **Cua Driver** ([how it works](https://cua.ai/docs/cua-driver/concepts/how-cua-driver-works.md)) | Every action returns `effect`: `confirmed`, `unverifiable`, `suspected_noop`, `partial` or `refused`. `verified` is true only when the value was read back through accessibility. | None; it has no agent | Only the element-token rung can be confirmed. Pixel clicks are always `unverifiable`. [R] |
| **OpenAdapt** ([repo](https://github.com/OpenAdaptAI/OpenAdapt)) | Check before the click, read back after a write, write-ahead log so a crashed run does not repeat a save, signed receipt per write | Compiled replay | Small project (1.9k stars); its numbers come from its own author (below). [R] |
| **Magnitude** ([repo](https://github.com/magnitudedev/browser-agent)) | Visual assertions in its test runner | | Not read past the README. [R] |
| **Playwright**, for contrast | Auto-waiting, then `expect` assertions that retry until true or time out | Test passes only if every assertion holds | Someone must write the assertions. [U, general knowledge] |

The pattern: browser agent frameworks verify **dispatch** (the action was
sent) and **self-report** (the agent says it is done). Only Cua Driver and
OpenAdapt check the **effect**, and only test tools check a **stated
postcondition** in code.

### 4.4 What research says works

| Finding | Numbers | Source |
| --- | --- | --- |
| Agents misreport being done, and a judge that reads the agent's own claim is fooled by it | Hiding the self-report from the judge raised detection of false "done" claims by 13.3 to 43.4 points | [2610.29609](https://arxiv.org/abs/2610.29609) [R, abstract] |
| Judge quality comes from rubric design more than from a bigger model | Microsoft's Universal Verifier: agreement with humans (Cohen's kappa) 0.64, vs 0.44 for the best WebJudge setup; false positive rate 0.01. Swapping GPT-4o for GPT-5.2 in an older judge cut false passes 0.45 to 0.10 but raised false fails 0.24 to 0.44. | [post](https://www.microsoft.com/en-us/research/articles/the-art-of-building-verifiers-for-computer-use-agents/) [R] |
| Three narrow judges beat one | Fara-7B filters training runs with an intent judge, a rubric judge and a screenshot judge: 83.3% agreement with humans, about $0.01 to $0.03 per run each | [2511.19663](https://arxiv.org/html/2511.19663v1) [S for the numbers] |
| Checking only at state-changing steps beats a critic on every step | Silent errors 95.5% to 27.3% (44 tasks), 61.5% to 1.9% (52 tasks). A per-step VLM critic backfired because its false alarms compound. Small samples, one author (OpenAdapt's). | [2611.39728](https://arxiv.org/abs/2611.39728) [R, abstract] |
| A small critic before the action helps a little | GUI-Critic-R1: AndroidWorld 22.4% to 27.6% | [2506.04614](https://arxiv.org/html/2506.04614v1) [S for the number] |
| Showing the model the before/after difference helps | +5.94 points on OSWorld-Verified for about 15% more time and tokens per task | [2608.24015](https://arxiv.org/html/2608.24015v1) [S] |
| Deterministic checks cost nothing at run time | 0 extra tokens for rule checks; 357 ms for a local 4B model; 2,945 ms for a per-step VLM critic | same CommitJIT paper [S] |

### 4.5 Even benchmark checkers are wrong

| Audit | Finding |
| --- | --- |
| 150 runs scored FAIL across five benchmarks ([2607.28367](https://arxiv.org/abs/2607.28367)) | 15.3% of FAIL verdicts were wrong: 10.7% checker error, 4.7% broken task [R, abstract] |
| WebArena-Verified, all 812 tasks re-audited ([paper](https://openreview.net/pdf?id=CSIo4D7xBG)) | False-fail rate down 11.3 points [S] |
| OSWorld-Verified ([blog](https://xlang.ai/blog/osworld-verified)) | Over 300 issues fixed in 369 tasks, about two months of work by about ten people [S] |

So a hand-written scripted checker is wrong roughly one time in ten, and an
LLM judge roughly one time in five to seven (section 2.3). Neither is ground
truth.

### 4.6 What follows

- Order of trust: read-back of the changed element, then a code assertion on
  page state, then a rubric judge that cannot see the agent's claim, then the
  agent's own "done".
- Spend checks where state changes (submit, save, pay), not on every step.
- A judge needs written criteria per task. A generic "did it work?" judge is
  the weakest form.
- Every stored plan or skill needs its own postcondition, or section 1.2's
  result repeats: it replays fast and wrong.

## 5. What this means for cq

### Which design `maps/` resembles

Two things are in the repo and they are different designs:

- `cq map` as it works today crawls a page and emits one named query per link
  or control. That is an **object repository** (section 1.4): built without a
  task, per site, in a diffable file. Its nearest research relative is
  SkillWeaver, minus the practice and testing.
- The cq runtime plus the parked self-repair loop is a **compiled run with
  fallback** (section 1.1): the same design as Skyvern's code cache, Workflow
  Use and PreAct.

### What it competes with

| cq piece | Already exists |
| --- | --- |
| Run a plan with no model per step | Stagehand cache, Skyvern `run_with="code"`, Momentic, Playwright itself |
| Repair on a miss and save the fix | Skyvern `ai_fallback`, Momentic auto-heal, Playwright healer, PreAct. The `TODO.md` design (patch the template, save only after the run passes) is close to PreAct's store-time check. |
| A per-site file of named, parameterised actions | SkillWeaver and ASI in research; `maponce` as a near copy; WebMCP if sites publish tools themselves |
| A packaging format | Agent Skills |

Honest view: **the core idea is well covered.** Record once, replay without a
model, heal on a miss is a shipped feature in at least four funded products
and the subject of a 2026 paper. A new entrant with the same feature has no
edge. Two market signals also cut against "shared maps" as a product: Browser
Use retired its skills marketplace, and Stagehand keeps cache entries for
only 48 hours inside one project.

### Directions that still look open

1. **Checking a stored plan on a live site, where you cannot reset.**
   Reason: PreAct shows unchecked replays score 0, and its check needs a
   resettable environment. SkillWeaver's check was "did not throw". Products
   only detect "selector missing", not "wrong outcome". cq's `expect` steps
   are postconditions written into the plan, which is the missing piece. A
   concrete scope: generate and verify read-only queries, where re-running is
   safe, and require an `expect` before any saved fix. This also fits the QA
   finding that symbolic assertions beat model verdicts. Section 4.3 sharpens
   it: Stagehand and Browser Use verify dispatch and self-report only, so
   "a model writes the postcondition once, code checks it on every run" is a
   gap in the tools people actually use. The hard part is the same as for
   test suites: a wrong `expect` passes or fails silently (section 4.5), so
   generated postconditions need their own check, for example that they fail
   on a page where the action was not done.

2. **Measuring map decay on real sites over time.** Reason: I found no such
   study. The one paired-version dataset says 56% of tasks change after an app
   update, but nobody reports how many days a role-and-name selector lasts or
   what a repair costs. cq can already generate maps for many sites cheaply.
   Re-running them daily for a month would answer open question 2 in
   `computer-use.md` with data, and tell you whether maps are worth keeping
   at all.

3. **Maps for native apps on Cua Driver.** Reason: Cua deprecated trajectory
   replay because element tokens die with the session and coordinates are
   blind. Nothing replaced it. Every product in section 1.1 is browser-only. A
   role-and-name selector resolved against the accessibility tree is exactly
   what would survive a session. Risk: accessibility trees are worse on
   desktop than on the web, so this may fail for the reason in
   `computer-use.md` section 2. It is also open question 4 there.

What I would not pursue: the cq language as a product, a map marketplace, or a
planner-and-worker agent built on cq. Section 2.2 says extra roles are being
removed, not added.

## 6. Gaps in this note

- Section 4: several numbers are from search excerpts or abstracts, marked
  [S]. Stagehand's lack of an assertion API is from the pages read (act,
  agent, caching, evals), not a full read of its docs. Anthropic, Cursor and
  Cognition were not found using the term "verification engineering".

- OSWorld-Verified framework rows and the official WebArena board were not
  read.
- Vendor speedup numbers (Stagehand, Skyvern) are self-measured.
- Mabl, testRigor, Octomind and other QA vendors were not checked. Google's
  and OpenAI's coding agents were not checked for QA use.
- Muscle-Mem, AgentRR and SCAFFOLD are named in sources but were not read.
