# Computer use: how it works

Learning notes, written 2026-12-03. Sections 2 and 5 on Cua and on current
products were checked against their docs that day. Section 4 (the model level)
is general knowledge of how vision-language models work; vendors do not publish
all their internals, so treat exact numbers there as typical, not official.

## 1. The loop

Every computer-use agent (CUA) is this loop:

```
goal
  └─> OBSERVE the screen ──> model DECIDES one action ──> ACT on the screen ─┐
          ^                                                                  │
          └──────────────────────── repeat until done ───────────────────────┘
```

Four parts, always:

| Part | Job | Examples |
| --- | --- | --- |
| Model | Reads the observation, picks the next action | Claude, GPT, Gemini, UI-TARS |
| Harness | Runs the loop: calls the model, executes its tool calls, feeds results back | Claude Code, Codex, your own script |
| Driver | Turns "observe" and "act" into real OS or browser calls | Cua Driver, Playwright, DevTools Protocol |
| Environment | The machine being driven | Your desktop, a VM, a container, a cloud browser |

The model never touches the computer. It only emits text saying what it wants;
the harness and driver do it.

## 2. Observing and acting

### Three ways to observe

| Way | What the model gets | Good | Bad |
| --- | --- | --- | --- |
| Pixels | A screenshot | Works on anything visible | Costly in tokens, small text is lost, needs coordinates |
| Structure | Accessibility tree or DOM as text: role, name, state per element | Cheap, exact, elements have stable handles | Missing or wrong for canvas apps, games, custom-drawn UI |
| Marked pixels | Screenshot with numbered boxes drawn on detected elements ("set-of-marks") | Model picks a number instead of guessing coordinates | Needs a detector model first (e.g. OmniParser), adds seconds |

The accessibility tree is the same data a screen reader uses. macOS exposes it
through the Accessibility API, Windows through UI Automation, Linux through
AT-SPI. In a browser, Chrome builds one from the DOM.

### Three ways to act

| Way | How | Trade-off |
| --- | --- | --- |
| Synthetic input at coordinates | Inject mouse and keyboard events at (x, y) | Works everywhere; fragile if the layout shifts |
| Semantic action on an element | Ask the OS or browser to "press this element" (`AXPerformAction`, UI Automation Invoke, DOM events over DevTools) | Exact and verifiable; only where the element is exposed |
| Skip the interface | Call an API, run a script, open a URL | Fastest and most reliable; only where one exists |

### How Cua does it

```
model -> agent harness -> Cua Driver (MCP, CLI or SDK) -> OS accessibility + input -> apps
```

- **Observe:** `get_window_state` returns the accessibility tree and a
  screenshot in one call. Each element in the tree has an `element_token`.
- **Act, in order of preference** (Cua calls this the action ladder):
  1. By element token, in the background. The only rung it can verify itself.
  2. By pixel coordinates from the same screenshot, in the background.
  3. For browser tabs, on the DOM over the DevTools Protocol.
  4. In the foreground: raise the window, send real input, restore the old app.
- **Verify:** every action returns an `effect` (`confirmed`, `unverifiable`,
  `suspected_noop`, ...) and says whether to try the next rung.
- **Background** means it does not move your pointer, raise the window or take
  focus. The agent gets its own cursor overlay.
- **No structure at all** (canvas, games, remote desktops): an optional
  extension runs OmniParser plus OCR locally to label regions. About 2 to 9
  seconds per screenshot on CPU.
- **Around the driver:** Spaces, Lume and the sandbox SDK supply environments;
  Cua Bench supplies tasks and exports trajectories for training; CUA-S1 is a
  family of small models for fast, bounded decisions.

Cua supplies the driver and the environment. It deliberately has no agent of
its own; you bring the model and harness.

## 3. Why the loop is slow and unreliable

- **One model call per action.** A 10-click task is 10 round trips. Measured in
  this project: about 3 seconds per step, 22 seconds for a 7-action task.
- **Each call re-reads everything.** The model has no memory between calls, so
  the harness resends the whole history every step. Caching makes that cheaper,
  not free.
- **Errors compound.** If each step succeeds 95% of the time, a 20-step task
  succeeds 0.95^20 = 36% of the time.
- **Nothing is reused.** The agent re-discovers the same app from scratch on
  every run.

## 4. What happens inside the model

### How a screenshot becomes input

1. The image is resized to a maximum resolution. Small interface text can blur
   here, which is why drivers offer a `zoom` action.
2. A vision encoder cuts the image into a grid of fixed-size patches (commonly
   14 or 16 pixels square). Each patch becomes one vector.
3. A position embedding is added to each patch vector so the model knows where
   in the grid it came from.
4. The patch vectors are projected into the same vector space as text tokens
   and placed in the input sequence alongside them.

So a screenshot is roughly a thousand or more "image tokens". Cost and latency
grow with image area.

### How it decides

The input is one long sequence: system prompt, tool definitions, the goal, past
actions and results, and the latest observation. A transformer processes all of
it. Through attention, each token being generated can draw on any earlier
token, including individual image patches.

The model then produces output one token at a time. There is no separate
"action module".

### How it calls a tool

1. Tools are described to the model as text: a name, a description, and a JSON
   schema for the arguments.
2. To act, the model generates text in a tool-call format, e.g. a `click` call
   with `x` and `y`.
3. The API parses that text into structured data and stops generation.
4. The harness executes it and appends the result as new input.
5. The model is called again with the longer sequence.

A tool call is generated text, nothing more. That is why a model can call a
tool wrongly, and why strict schemas (which constrain what tokens are allowed)
help.

### Grounding: how it produces coordinates

Grounding means mapping "the Submit button" to a location. The model emits the
numbers as ordinary digit tokens. It learned to do this from training examples
of (screenshot, instruction, correct click point), linking patch positions to
coordinate numbers.

Why it fails:
- The model saw a resized image, so its coordinates must be scaled back to real
  screen pixels. Any mismatch misses the target.
- Small or dense targets span few patches.
- Nothing in the output is checked against the screen until the click lands.

Fixes in use today:
- **Set-of-marks:** draw numbered boxes, let the model answer with a number.
- **Structure first:** give element handles, so no coordinates are needed.
- **Specialised grounding models:** small models trained only to locate things.
- **Planner plus grounder:** a large model decides what to do, a small fast one
  decides where. This is the "System 2 / System 1" split behind CUA-S1.

### How these models are trained

- **Imitation:** recorded human or scripted trajectories of observation and
  action pairs.
- **Grounding data:** large sets of screenshots with labelled elements, often
  generated automatically from web pages where the DOM gives the answer.
- **Reinforcement learning:** the agent attempts tasks in sandboxes and a
  script checks whether the end state is correct. Benchmarks with executable
  checkers double as training environments.

### Where the time goes in one step

```
step time ≈ time to first token (grows with input size)
          + output tokens ÷ generation speed
          + thinking tokens, if the model reasons first
          + driver time to act and re-observe
```

The model terms dominate. The driver is usually tens of milliseconds.

## 5. What exists today

| Kind | Examples | Observes | Acts |
| --- | --- | --- | --- |
| Model-level tool, you host the machine | Anthropic computer use; OpenAI computer use (Responses API) | Screenshot | Mouse and keyboard at coordinates |
| Model-level, vendor hosts a browser | OpenAI Agents API; Gemini computer use (browser and Android) | Screenshot | Coordinates |
| Browser agents | Browser Use; Stagehand; Amazon Nova Act; Playwright MCP | DOM or accessibility snapshot, sometimes plus screenshot | DOM actions through Playwright or DevTools |
| Desktop drivers and frameworks | Cua Driver; Agent S (Simular); UFO (Microsoft, Windows) | Accessibility tree plus screenshot | Element actions, falling back to coordinates |
| Open-weight GUI models | UI-TARS (ByteDance) | Screenshot only | Coordinates, end to end |
| Screen parsers | OmniParser (Microsoft) | Screenshot in, labelled regions out | None; feeds another model |
| No model at all | Playwright, Selenium, AppleScript, RPA tools | Selectors written by a person | Scripted; fast but breaks when the interface changes |
| Skip the interface | Vendor APIs, MCP servers | Structured data | API calls |

Benchmarks to know: **OSWorld** (369 real desktop tasks with scripted
checkers), **WebArena** and **Mind2Web** (web tasks), **AndroidWorld**
(mobile), **ScreenSpot** (grounding only).

The field's direction, which Cua calls "Computer-Use 2.0": one agent moving
between code, APIs and the graphical interface within a task, using the
cheapest route that works.

## 6. Where cq fits

cq attacks section 3 directly: write the whole plan once, execute it with no
model in the loop, and involve the model again only on a miss. Measured here at
roughly 10x faster when a plan is reused.

Nearest existing ideas to study:
- **Action caching** in browser agent frameworks: replay a past action without
  asking the model again.
- **Workflow memory and skill libraries:** agents that save reusable routines
  from past successes (see Agent Workflow Memory, Voyager).
- **Classic test automation:** Playwright selectors and auto-waiting, which cq's
  runtime borrows.

Open questions worth researching:
1. Can a model write a correct plan for an unfamiliar site without seeing it
   first, or does it always need one exploration pass?
2. How often do maps go stale, and can repair be cheap enough to make that
   irrelevant?
3. What is the right boundary between plan steps and model steps for pages
   whose content cannot be predicted (feeds, search results)?
4. Does the role-and-name selector model carry over to native apps as cleanly
   as it does to the web?

## 7. Reading list

Check the details before citing; titles are from memory.

| Topic | Read |
| --- | --- |
| The agent loop | ReAct (Yao et al.) |
| Web agents and benchmarks | Mind2Web; WebArena; SeeAct |
| Desktop agents and benchmarks | OSWorld; Agent S and Agent S2 |
| Grounding | Set-of-Mark prompting; CogAgent; ScreenSpot; OmniParser |
| End-to-end GUI models | UI-TARS |
| Reuse and memory | Agent Workflow Memory; Voyager |
| Vision in language models | ViT (the patch idea); LLaVA (projecting image features into a language model) |
| Vendor docs | Anthropic computer use tool; OpenAI computer use guide; Gemini computer use; Cua "How Cua Driver works" |
