<div align="center" id="top">
  <h1>cq</h1>
  <p><b>A cache layer for computer use</b></p>
  <p>
    <a href="#what-it-is">What it is</a> ·
    <a href="#use-cases">Use cases</a> ·
    <a href="#install">Install</a> ·
    <a href="#how-to-use-it">How to use it</a> ·
    <a href="GUIDE.md">Guide</a>
  </p>
</div>

## What it is

A computer-use agent pays for a model call on every click. Most of that thinking is the same every time: where the search box is, what the button is called, which link goes where.

cq caches it.

- **Map** a site once. Every link, button and field on a page becomes a named query.
- **Plan** a task in a few lines, written once instead of decided click by click.
- **Run** it in the browser you already have open, signed in as you, with no model in the loop.

If the page is not what the plan expected, cq stops and says what was there instead. The agent takes over the normal way.

```
goto "https://en.wikipedia.org/wiki/Main_Page"
fill searchbox "Search Wikipedia" with "Hedgehog"
press Enter
read heading -> headings
```

The plan runs in about **6 seconds** in your own browser, with one model call instead of one per step.

> Early prototype. macOS only, tested with Brave.

## Use cases

cq does the trip to the right screen. Your agent's normal computer-use tools do the looking.

| You want to | cq does | Your agent then |
| --- | --- | --- |
| **Screenshot a feature you just built** | Opens the app and goes to the screen, in one call | Takes the screenshot |
| **Check a teammate's branch** | Gets to the changed screen | Looks at it and judges if it works |
| **Attach screenshots to a pull request** | Opens the pull request page | Uploads the images |
| **Repeat a fixed flow** (post an update, fill the same form) | Runs the whole flow | Reads the result |
| **Pull text off a page** | Navigates and reads it | Uses the text |

Not a fit: tasks on a site you will visit once, and anything a command-line tool already does (use `gh` to create a pull request or comment, not a browser).

## Benchmark

The same task done by Claude Code two ways, in a real signed-in browser:

| Task | Step by step (Cua Driver tools) | With cq |
| --- | --- | --- |
| **GitHub**: 5 latest open PRs | 32 s · 11 turns · $0.98 | **16 s · 4 turns · $0.38** |
| **YouTube**: search, first 3 results | 33 s · 11 turns · $0.74 | **17 s · 4 turns · $0.37** |
| **GitHub**: issues, then releases | 42 s · 12 turns · $0.87 | **32 s · 5 turns · $0.43** |

Same correct answers both ways. One trial each, against a strong baseline; see [bench/](bench/README.md) for the method and caveats.

## Install

You need a Mac, Node 22.18+, a Chromium browser (Brave, Chrome, Edge) and [Cua Driver](https://cua.ai/docs/cua-driver).

```bash
cua-driver permissions grant
```

```bash
git clone https://github.com/Ninja-hq/cua-queries && cd cua-queries
```

```bash
ln -s "$PWD/src/cli.ts" ~/.local/bin/cq
```

Check it works:

```bash
cq run examples/wikipedia.cq
```

## How to use it

### With Claude Code

Link the skill once:

```bash
ln -s "$PWD/skill/cq" ~/.claude/skills/cq
```

Then, in a new session in any project:

```text
Use cq to open my app at localhost:3000, go to Settings, and screenshot it.
```

### With another agent (T3 Code, OpenCode, Codex, Cursor)

Paste the contents of [skill/cq/SKILL.md](skill/cq/SKILL.md) into the agent's rules file (`AGENTS.md` or its equivalent). It tells the agent when to use cq, the plan language, and how to hand over to its own computer-use tools.

### With Cua Driver directly

Run a plan and keep the tab open:

```bash
cq run plan.cq --keep --json
```

The result names the browser window:

```json
{ "ok": true, "window": { "pid": 1086, "window_id": 157 } }
```

Pass that to any Cua Driver tool, for example a screenshot:

```bash
cua-driver call get_window_state '{"pid":1086,"window_id":157,"include_accessibility_tree":false,"screenshot_out_file":"/tmp/shot.png"}'
```

### By hand

```bash
cq run -e 'goto "https://github.com/trycua/cua/pulls"' -e 'read link -> links'
```

```bash
cq map https://github.com/ --name github -o maps/github.cq
```

```bash
cq queries github
```

Add `--fresh` to run in a separate, hidden browser that needs no Cua Driver.

## The language

| Step | Meaning |
| --- | --- |
| `goto "<url>"` | Open a page |
| `click <role> "<name>"` | Click an element |
| `fill <role> "<name>" with "<text>"` | Replace a field's contents |
| `press <key>` | `Enter`, `Tab`, `Escape`, arrows |
| `read <role> ["<name>"] -> <var>` | Collect the text of every match |
| `expect url ~ "<text>"` | Wait until the address contains the text |
| `expect <role> "<name>"` | Wait until the element exists |
| `use <query> [param="value"]` | Run a saved query |

Roles: `link`, `button`, `textbox`, `searchbox`, `checkbox`, `tab`, `heading`, `listitem`, `any`. Every step waits for its target, so there are no sleeps. Full details in the [guide](GUIDE.md).

## What's built

| | State |
| --- | --- |
| **Maps**: read a page into named queries | Built, one page at a time |
| **Plans**: run with no model call per step | Built |
| **Miss report**: the failed line and what was on the page instead | Built |
| **Your own browser**: nothing to switch on | Built |
| **Sign-in**: waits for you, never types a password | Built |
| **Write-back**: save a task the agent solved the slow way | Not built |
| **Invalidation**: notice a site changed and refresh its map | Not built ([design](TODO.md)) |
| **Whole-site maps** | Not built |

## Staying safe

A plan acts as you on every site your browser is signed in to. Read a plan or map before running it, never put a password in one, and end a plan before any step that pays, sends or deletes.

## Learn more

- [User guide](GUIDE.md): every step, maps, sign-in, troubleshooting
- [Architecture](ARCHITECTURE.md): how the pieces fit
- [Notes](notes/computer-use.md): how computer-use agents work, and [what else exists](notes/memory-and-orchestration.md)

Develop with `npm install && npm test`. The tests run in a separate hidden browser, not yours.

<p align="right"><a href="#top">Back to top</a></p>
