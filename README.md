# cq

A query language that lets an agent drive a browser in one shot.

A normal computer-use loop pays for a model call on every click: look at the
page, think, act once, look again. With cq the agent writes the whole plan up
front and a runtime executes it with no model in the loop. The model is only
needed again when a step misses.

```
goto "https://en.wikipedia.org/wiki/Main_Page"
fill searchbox "Search Wikipedia" with "Hedgehog"
press Enter
expect title ~ "Hedgehog - Wikipedia"
read heading -> headings
```

That plan runs in about 1.3 seconds against live Wikipedia.

## Run it

Needs Node 22.18 or newer and Brave, Chrome or Chromium. There is nothing to
build and no runtime dependency; Node runs the TypeScript directly.

```bash
node src/cli.ts run examples/wikipedia.cq
```

```bash
node src/cli.ts map https://news.ycombinator.com/ -o maps/ycombinator.cq
```

```bash
npm install && npm test
```

`npm install` is only for the type checker and editor types.

The browser starts headless with a throwaway profile, so your own Brave profile
is never touched. Use `--headed` to watch, or `--attach <port>` to drive a
browser you started yourself with `--remote-debugging-port`.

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
| `src/runtime.ts` | Executes steps over the DevTools Protocol |
| `src/cdp.ts` | DevTools client and browser launch |
| `src/mapgen.ts` | Generates a map from a page |
| `src/cli.ts` | `cq run`, `cq check`, `cq map` |
| `tests/` | Parser tests, and end-to-end tests against a local site |

## Not built yet

- **Benchmark against a plain computer-use loop.** The per-step timings are
  there; the baseline needs Cua Driver and a model wired up.
- **Maps beyond one page.** `cq map` reads a single page. Crawling a site and
  recording which page each query belongs to comes next.
- **Self-repair.** A miss is reported, not fixed. Nothing yet feeds the report
  back to a model and patches the map.
- **Native apps.** The runtime speaks the DevTools Protocol only. Cua Driver's
  accessibility tree uses the same role-and-name model, so it can become a
  second backend behind the same language.
