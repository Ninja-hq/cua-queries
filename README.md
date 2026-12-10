<div align="center" id="top">
  <h1>cq</h1>
  <p><b>A cache layer for computer use</b></p>
  <p>
    <a href="GUIDE.md">User guide</a> ·
    <a href="ARCHITECTURE.md">Architecture</a> ·
    <a href="skill/cq/SKILL.md">Claude Code skill</a> ·
    <a href="notes/computer-use.md">Notes</a>
  </p>
</div>

## Introduction

A computer-use agent pays for a model call on every click: look at the page, think, act once, look again. Most of that thinking is the same every time: where the search box is, what the button is called, which link goes where.

cq caches it.

- **Map** a site once. cq reads a page and saves every link, button and field as a named query.
- **Plan** a task in a few lines. The agent writes the whole thing up front instead of deciding one click at a time.
- **Run** it in the browser you already have open, signed in as you, with no model in the loop.

When the page is not what the plan expected, that is a cache miss. cq stops, says what was on the page instead, and the agent takes over the normal way.

```
goto "https://en.wikipedia.org/wiki/Main_Page"
fill searchbox "Search Wikipedia" with "Hedgehog"
press Enter
expect title ~ "Hedgehog - Wikipedia"
read heading -> headings
```

This plan runs in about **6 seconds** in your own browser against live Wikipedia. A step-by-step agent took **22**.

> Early prototype. macOS only, tested with Brave. Expect rough edges.

## Get started

You need a Mac, Node 22.18 or newer, a Chromium browser (Brave, Chrome, Edge), and [Cua Driver](https://cua.ai/docs/cua-driver) with its permissions granted (`cua-driver permissions grant`). There is nothing to build.

```bash
git clone https://github.com/Ninja-hq/cua-queries && cd cua-queries
```

```bash
node src/cli.ts run examples/wikipedia.cq
```

Map a page, then see the queries it found:

```bash
node src/cli.ts map https://news.ycombinator.com/ -o maps/hn.cq
```

No Cua Driver? Add `--fresh` to run in a separate, hidden, empty browser instead. The [user guide](GUIDE.md) covers everything else.

## Use it from a coding agent

cq is built to be driven by an agent. For Claude Code, link the command and the skill once:

```bash
ln -s "$PWD/src/cli.ts" ~/.local/bin/cq
```

```bash
ln -s "$PWD/skill/cq" ~/.claude/skills/cq
```

Then, in a new session, in any project:

```text
Use cq to get the top 5 story titles from Hacker News.
```

For other agents, paste the instructions from [skill/cq/SKILL.md](skill/cq/SKILL.md) into their rules file.

## How it compares

| | Normal computer use | cq |
| --- | --- | --- |
| **Model calls for a 5-step task** | About 5 to 10 | 1 to write the plan, 1 to read the result |
| **Time per step** | 2 to 4 s, mostly the model thinking | 0.2 to 0.7 s |
| **Fixed cost per run** | None | About 4 s to open the tab |
| **Repeat runs** | Same cost every time | Same plan, seconds, no thinking |
| **Unknown site** | Just works | Needs a map first |
| **Surprises on the page** | Adapts on the next step | Stops and reports |
| **Works on** | Anything on screen | Web pages in a Chromium browser on macOS |

They work together: cq for the known path, normal computer use when a plan misses. Only the cq timings and the Wikipedia comparison are measured; the other figures for normal computer use are typical values.

## What's included

| Cache idea | In cq | State |
| --- | --- | --- |
| **What is cached** | What is on a page and how to reach it, as a map of queries | Built |
| **Hit** | The plan runs with no model call per step | Built |
| **Miss** | The failed line, why, and what was on the page instead | Built |
| **Fill** | `cq map <address>` reads a page into queries | Built, one page at a time |
| **Your own browser** | Runs in the browser you have open, through Cua Driver and macOS accessibility. Nothing to switch on. | Built |
| **Sign-in** | Waits while you sign in, then carries on. Never types or maps a password. | Built |
| **Write-back** | Saving a task the agent solved the slow way as a query | Not built |
| **Invalidation** | Noticing a site changed and refreshing its map | Not built ([design](TODO.md)) |
| **Whole-site maps** | Crawling beyond the one page you point at | Not built |
| **Native apps** | Cua Driver can drive any Mac app the same way; cq only sends browser plans | Not built |

## The language

One step per line. You point at things by what they are and what they are called, the same role and name a screen reader sees, so a plan survives CSS and layout changes.

| Step | Meaning |
| --- | --- |
| `goto "<url>"` | Open a page. |
| `click <role> "<name>"` | Click an element. |
| `fill <role> "<name>" with "<text>"` | Replace a field's contents. |
| `press <key>` | `Enter`, `Tab`, `Escape`, arrows, or a single character. |
| `read <role> ["<name>"] -> <var>` | Collect the text of every match. |
| `expect url ~ "<text>"` / `expect title ~ "<text>"` | Wait until the address or title contains the text. |
| `expect <role> "<name>"` | Wait until the element exists. |
| `use <query> [param="value" ...]` | Run a saved query. |

Every step waits for its target (5 seconds by default), so there are no sleeps. A name matches exactly first, then as a substring, ignoring case.

A **query** is a named block of steps, and a **map** is a file of them for one site. Every `.cq` file in `maps/` is loaded automatically:

```
query wiki.search(term):
  goto "https://en.wikipedia.org/wiki/Main_Page"
  fill searchbox "Search Wikipedia" with "{term}"
  press Enter
```

```
use wiki.search term="Hedgehog"
```

## When a step misses

The run stops and reports what an agent needs to fix the plan. `--json` gives the same thing as data.

```
line 2: no button "Checkout" within 5000ms
  at shop.example.com/cart
  on the page instead: Continue | Apply code | Remove
```

## Staying safe

A plan acts as you, on every site your browser is signed in to. Read a plan or map before running it, never put a password in one, and end a plan before any step that pays, sends or deletes.

## Learn more

- [User guide](GUIDE.md): setup, every step, maps, troubleshooting
- [Architecture](ARCHITECTURE.md): how the pieces fit, written for a front-end engineer
- [How computer-use agents work](notes/computer-use.md)
- [Memory, orchestration and verification](notes/memory-and-orchestration.md): what else exists and where this idea stands

## Development

```bash
npm install && npm test
```

`npm install` is only for the type checker. The tests run in a separate hidden browser, not yours.

| File | Purpose |
| --- | --- |
| `src/lang.ts` | Parser, and `expand`, which inlines `use` into a flat step list |
| `src/cua.ts`, `src/cua-script.js` | Default backend: runs the plan in your browser through Cua Driver |
| `src/runtime.ts`, `src/cdp.ts` | `--fresh` backend: a hidden browser over the DevTools Protocol |
| `src/mapgen.ts` | Generates a map from a page |
| `src/cli.ts` | `cq run`, `cq check`, `cq map` |

<p align="right"><a href="#top">Back to top</a></p>
