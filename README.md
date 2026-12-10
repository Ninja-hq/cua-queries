# cq

A cache layer for computer use.

A normal computer-use agent pays for a model call on every click: look at the
page, think, act once, look again. Most of that thinking is the same every
time: where the search box is, what the button is called, which link goes
where.

cq caches it. What the agent learns about a site is saved as a **map** of named
queries. A task becomes a short **plan** that the agent writes once and cq runs
in the browser with no model in the loop. When the page is not what the plan
expected, that is a cache miss: cq stops, reports what was there instead, and
the agent takes over the normal way.

```
goto "https://en.wikipedia.org/wiki/Main_Page"
fill searchbox "Search Wikipedia" with "Hedgehog"
press Enter
expect title ~ "Hedgehog - Wikipedia"
read heading -> headings
```

That plan runs in about 6 seconds in your own browser, or 1.3 with `--fresh`,
against live Wikipedia. A step-by-step agent took 22.

| Cache idea | In cq | State |
| --- | --- | --- |
| What is cached | What is on a page and how to reach it (maps) | Built |
| Hit | The plan runs with no model call per step | Built |
| Miss | The failed step, why, and what was on the page instead | Built |
| Fill | `cq map <address>` reads a page into queries | Built, one page at a time |
| Write-back | Saving a task the agent solved the slow way as a query | Not built |
| Invalidation | Noticing a site changed and refreshing its map | Not built (design in `TODO.md`) |

## Run it

Needs Node 22.18 or newer and Brave, Chrome or Chromium. There is nothing to
build and no runtime dependency; Node runs the TypeScript directly.

```bash
node src/cli.ts run examples/wikipedia.cq --fresh
```

```bash
node src/cli.ts map https://news.ycombinator.com/ -o maps/ycombinator.cq
```

```bash
npm install && npm test
```

`npm install` is only for the type checker and editor types.

## Which browser it drives

By default cq works in **the browser you already have open**, in a new tab,
with everything you are signed in to. It goes through
[Cua Driver](https://cua.ai/docs/cua-driver) and macOS accessibility, so there
is nothing to switch on in the browser and no dialog to allow. Cua Driver must
be running (open Cua Spaces).

```bash
node src/cli.ts map https://app.example.com -o maps/example.cq
```

- If a site shows a sign-in page, cq waits while you sign in in that tab, then
  redoes the steps from the last `goto`. It never asks for or types a password.
- cq closes the tab it opened when the run ends; `--keep` leaves it open.
- `--fresh` uses a separate, hidden, empty browser instead (signed in to
  nothing, about 3x faster). The tests use it.

Plans run with whatever your browser is signed in to. Only run plans and maps
you have read, and never put a password in one.

New here? Start with the [user guide](GUIDE.md). [ARCHITECTURE.md](ARCHITECTURE.md) explains how the pieces fit together.

## The language

One step per line. A selector is an accessibility role plus an accessible name,
the same thing a screen reader sees, so it survives CSS and layout changes.

| Step | Meaning |
| --- | --- |
| `goto "<url>"` | Navigate. |
| `click <role> "<name>"` | Click an element. The real pointer does not move. |
| `fill <role> "<name>" with "<text>"` | Replace a field's contents. |
| `press <key>` | `Enter`, `Tab`, `Escape`, arrows, or a single character. |
| `read <role> ["<name>"] -> <var>` | Collect the text of every match into a variable. |
| `expect url ~ "<text>"` / `expect title ~ "<text>"` | Wait until the URL or title contains the text. |
| `expect <role> "<name>"` | Wait until the element exists. |
| `use <query> [param="value" ...]` | Run a named query. |

Every step waits for its target (5 seconds by default, `--timeout` to change),
so there are no sleeps. A name matches exactly first, then as a substring,
ignoring case. The role `any` matches every role. `#` starts a comment.

## Queries and maps

A query is a named, parameterised block of steps:

```
query wiki.search(term):
  goto "https://en.wikipedia.org/wiki/Main_Page"
  fill searchbox "Search Wikipedia" with "{term}"
  press Enter
```

A map is a file of queries for one site. `cq map <url>` generates one by reading
the page: each link becomes a `site.go.*` query that navigates directly, and
each button or field becomes a `site.click.*` or `site.fill.*` query. Every
`.cq` file in `maps/` is loaded automatically, so a plan can be as short as:

```
use ycombinator.go.new
expect url ~ "/newest"
```

Maps are ordinary cq source. Read them, edit them, commit them.

## When a step misses

The run stops and reports what the agent needs to repair the plan: the line,
the reason, the current URL, and what is on the page instead. `--json` gives the
same thing as data, and the exit code is 1.

```
line 2: no button "Checkout" within 300ms
  at http://127.0.0.1:49316/
  on the page instead: Search
```

## Layout

| File | Purpose |
| --- | --- |
| `src/lang.ts` | Parser, and `expand`, which inlines `use` into a flat step list |
| `src/cua.ts`, `src/cua-script.js` | Default backend: runs the plan in your browser through Cua Driver |
| `src/runtime.ts`, `src/cdp.ts` | `--fresh` backend: a hidden browser over the DevTools Protocol |
| `src/mapgen.ts` | Generates a map from a page |
| `src/signin.ts` | Recognises sign-in pages |
| `src/cli.ts` | `cq run`, `cq check`, `cq map` |
| `tests/` | Parser tests, and end-to-end tests against a local site |

## Not built yet

- **Benchmark against a plain computer-use loop.** The per-step timings are
  there; the baseline needs Cua Driver and a model wired up.
- **Maps beyond one page.** `cq map` reads a single page. Crawling a site and
  recording which page each query belongs to comes next.
- **Self-repair.** A miss is reported, not fixed. Nothing yet feeds the report
  back to a model and patches the map.
- **Native apps.** Cua Driver can drive any Mac app the same way, by role and
  name. cq only sends browser plans through it so far.
