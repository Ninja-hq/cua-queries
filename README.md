<div align="center" id="top">
  <h1>cq</h1>
  <p><b>A cache layer for computer use: fewer model calls, fewer tokens, faster runs.</b></p>
  <p>
    <a href="#install">Install</a> ·
    <a href="#use-it">Use it</a> ·
    <a href="#what-cq-does">What cq does</a> ·
    <a href="#benchmarks">Benchmarks</a> ·
    <a href="#how-it-works">How it works</a> ·
    <a href="#where-cq-stores-things">Storage</a> ·
    <a href="GUIDE.md">Guide</a> ·
    <a href="https://www.npmjs.com/package/@ninja-hq/cq">npm</a>
  </p>
</div>

> Early prototype. macOS only, tested with Brave.

## Install

**1. Install Cua Driver.** cq does not control the browser itself; [Cua Driver](https://cua.ai/docs/cua-driver) does. Follow its install guide first.

**2. Install cq.** You also need a Mac, Node 22.18+ and a Chromium browser (Brave, Chrome, Edge).

```bash
npm install -g @ninja-hq/cq
```

**3. Check the setup.** `cq doctor` says what is ready and prints the exact command for anything that is missing.

```bash
cq doctor
```

## Use it

### Through your coding agent

This is the normal way: the agent writes the plan, cq runs it.

**Claude Code.** Add the skill once:

```bash
cq skill install
```

Then, in a new session in any project:

```text
Use cq to open my app at localhost:3000, go to Settings, and screenshot it.
```

**Codex, T3 Code, OpenCode, Cursor.** Print the skill and paste it into the agent's rules file (`AGENTS.md` or its equivalent):

```bash
cq skill show
```

It tells the agent when to use cq, the plan language, and how to hand over to its own computer-use tools.

### Directly

Run a plan yourself, one `-e` per step:

```bash
cq run -e 'goto "https://en.wikipedia.org/wiki/Hedgehog"' -e 'read heading -> headings'
```

Map an app once, then list what was saved:

```bash
cq map http://localhost:3000 --name myapp
```

```bash
cq queries myapp
```

To try it once without installing: `npx @ninja-hq/cq doctor`. Every step, flag and the map format are in the [guide](GUIDE.md).

## What cq does

A computer-use agent pays for a model call on every click, and most of that thinking is the same every time. cq lets the agent write the whole task once as a short plan, then runs the steps back to back in the browser you already have open and signed in. The model is only called again if a step misses or the task needs your yes.

```
goto "https://en.wikipedia.org/wiki/Main_Page"
fill searchbox "Search Wikipedia" with "Hedgehog"
press Enter
read heading -> headings
```

An app you use often can be **mapped** once: cq follows its links and saves each page's links, buttons and fields as named queries, so later plans reuse them instead of working the page out again.

### When a step misses

Sites change, so a saved step can stop matching. cq does not guess:

1. **It stops and reports.** The result names the failed step, the map file and line it came from, and what was on the page instead. The tab stays open on that page.
2. **The agent fixes one step.** It sends a replacement for that step only. cq runs it, then the rest of the plan, in the same tab; the steps that already passed are not repeated.

   ```bash
   cq fix --json -e 'click link "Pull requests"'
   ```

3. **The map repairs itself.** If the failed step came from a saved query and the fix completes, cq writes the fix back into the map, so the next run does not miss.

A fix is only saved when it keeps the same kind of action as the line it replaces; it cannot add a `goto`, change the text being typed, or pull in another query. A run allows three fixes, within ten minutes of the miss.

## Benchmarks

The same task done by headless Claude Code, in a real signed-in Brave on macOS. Every pair gave the same correct answers. One trial per cell, so read the direction as solid and the exact figures as rough. Method and caveats are in [bench/](bench/README.md).

### Against Claude Code's own browser tool

Claude in Chrome (`claude --chrome`), deciding one step at a time, against cq running the whole plan at once through Cua Driver.

| Task | Claude in Chrome | Cua Driver + cq |
| --- | --- | --- |
| **GitHub**: 5 latest commits | 19.5 s · 6 turns · 321k tokens · $0.73 | **13.4 s · 4 turns · 183k tokens · $0.40** |
| **X**: search, first 3 authors | 22.6 s · 6 turns · 400k tokens · $0.77 | **15.2 s · 5 turns · 249k tokens · $0.40** |
| **LinkedIn**: post search, first 3 authors | 21.9 s · 6 turns · 401k tokens · $0.78 | **16.7 s · 5 turns · 247k tokens · $0.41** |

About **1.3x to 1.5x faster**, **40% fewer input tokens**, a little over **half the cost**.

### Against Cua Driver alone

Both control the browser through Cua Driver; the only difference is cq on top.

| Task | Cua Driver alone | Cua Driver + cq |
| --- | --- | --- |
| **GitHub**: 5 latest open PRs | 32.4 s · 11 turns · 911k tokens · $0.98 | **16.0 s · 4 turns · 182k tokens · $0.38** |
| **YouTube**: search, first 3 results | 32.8 s · 11 turns · 841k tokens · $0.74 | **16.9 s · 4 turns · 182k tokens · $0.37** |
| **GitHub**: issues, then releases | 41.8 s · 12 turns · 972k tokens · $0.87 | **32.2 s · 5 turns · 249k tokens · $0.43** |

About **1.3x to 2x faster**, **4x fewer input tokens**, about **half the cost**.

### After a miss

A saved query with a link name the site no longer uses, run twice in a row.

| | First run (hits the miss) | Second run |
| --- | --- | --- |
| Without `cq fix` | 44.2 s · 8 turns · 431k tokens | 42.4 s · 8 turns · 432k tokens (misses again) |
| With `cq fix` | 40.8 s · 8 turns · 433k tokens | **27.0 s · 7 turns · 358k tokens** (map repaired) |

Recovering from the miss costs the same either way. The gain is that it does not come back: the second run was about 15 s faster.

### In T3 Code, posting to X

A task that writes instead of reads: "go to twitter and tweet" a short test message, typed into T3 Code (running Claude Code) by hand. Unlike the tables above, this was an interactive session, not a headless one. Both runs posted the tweet.

| | Cua Driver alone | Cua Driver + cq |
| --- | --- | --- |
| Time | 38 s | **33 s** |
| Model turns | 13 | **7** |
| Tool calls | 12 | **6** |
| Input tokens | 1,432k | **614k** |
| Asked before posting | no | yes |

About **half the turns and tool calls** and **2.3x fewer input tokens**. The cq time includes about 3 s waiting for the user to approve the post, which the Cua Driver run skipped by not asking.

There was no saved map for X, so the agent wrote the steps by hand, guessed the name of the text box wrong, and spent about 8 s on the miss and the fix. One trial each.

## How it works

Four pieces, top to bottom:

1. **Your coding agent** (Claude Code, Codex, T3 Code) decides what to do and writes the steps as text: `goto`, `click`, `fill`, `read`.
2. **cq** reads that text. If a step says `use myapp.go.settings`, cq replaces it with the saved steps from your map. Then it packs all the steps into one script.
3. **Cua Driver** runs that script. It finds each button, link and field by its role and name through macOS accessibility, and clicks or types.
4. **Your browser** does the work in a new tab, already signed in as you. Nothing is installed in the browser.

The model is called once, to write the steps. It is not called again while they run. cq sends back one result: the text it read, or the step that failed and what was on the page instead.

Add `--fresh` to skip Cua Driver and your own browser: cq then starts a separate hidden browser that is signed in to nothing.

## Where cq stores things

Everything is a plain text file on your own computer. cq has no server and no account, and uploads nothing.

| What | Where | Written by |
| --- | --- | --- |
| **Maps** (saved steps for each app) | `~/.cq/maps/<app>/` | `cq map`, and `cq fix` when it repairs a step |
| **Last failed run** (so `cq fix` can carry on) | `~/.cq/miss.json` | `cq run`; deleted when the fix finishes |
| **Claude Code skill** | `~/.claude/skills/cq/` | `cq skill install` |

A map is one folder per app with one file per page:

```
~/.cq/maps/myapp/
  _site.cq       open the app, go to each page, and what every page shares (header, sidebar)
  home.cq        the links, buttons and fields only the home page has
  settings.cq    the links, buttons and fields only the settings page has
```

Open any of these files in a text editor; they are written in the same step language as a plan. To keep maps somewhere else, for example inside a project so a team shares them through git, set `CQ_MAPS` to that folder or pass `--maps <folder>`.

A map holds page addresses and the names of links and buttons, never passwords or cookies. A map of a private app still shows what that app's pages are called, so look before you share one.

## Staying safe

A plan acts as you on every site your browser is signed in to. Read a plan or map before running it, never put a password in one, and end a plan before any step that pays, sends or deletes.

## Learn more

- [User guide](GUIDE.md): every step, maps, sign-in, troubleshooting
- [Architecture](ARCHITECTURE.md): how the pieces fit
- [Changelog](CHANGELOG.md)

To work on cq itself, clone the repo and run `npm install && npm test`; `node src/cli.ts` runs it from source. The tests use a separate hidden browser, not yours.

<p align="right"><a href="#top">Back to top</a></p>
