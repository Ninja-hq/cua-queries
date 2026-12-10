<div align="center" id="top">
  <h1>cq</h1>
  <p><b>A cache layer for computer use</b></p>
  <p>
    <a href="#what-it-is">What it is</a> ·
    <a href="#use-cases">Use cases</a> ·
    <a href="#install">Install</a> ·
    <a href="#how-to-use-it">How to use it</a> ·
    <a href="GUIDE.md">Guide</a> ·
    <a href="https://www.npmjs.com/package/@ninja-hq/cq">npm</a>
  </p>
</div>

## What it is

A computer-use agent pays for a model call on every click. Most of that thinking is the same every time: where the search box is, what the button is called, which link goes where.

cq caches it.

- **Map** an app once. cq follows its links and saves every page: each link, button and field becomes a named query.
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

The same task done by Claude Code two ways, in a real signed-in browser. Both use Cua Driver to control the browser; the only difference is cq on top.

| Task | Cua Driver alone (one step at a time) | Cua Driver + cq (whole plan at once) |
| --- | --- | --- |
| **GitHub**: 5 latest open PRs | 32 s · 11 turns · $0.98 | **16 s · 4 turns · $0.38** |
| **YouTube**: search, first 3 results | 33 s · 11 turns · $0.74 | **17 s · 4 turns · $0.37** |
| **GitHub**: issues, then releases | 42 s · 12 turns · $0.87 | **32 s · 5 turns · $0.43** |

Same correct answers both ways. One trial each, against a strong baseline; see [bench/](bench/README.md) for the method and caveats.

## Install

You need a Mac, Node 22.18+, a Chromium browser (Brave, Chrome, Edge) and [Cua Driver](https://cua.ai/docs/cua-driver).

```bash
npm install -g @ninja-hq/cq
```

```bash
cq doctor
```

`cq doctor` checks your setup and tells you exactly what to run if something is missing. Then try it:

```bash
cq run -e 'goto "https://en.wikipedia.org/wiki/Hedgehog"' -e 'read heading -> headings'
```

No install needed to try it once: `npx @ninja-hq/cq doctor`.

To install the latest code straight from GitHub instead:

```bash
npm install -g github:Ninja-hq/cua-queries
```

## How to use it

### With Claude Code

Add the skill once:

```bash
cq skill install
```

Then, in a new session in any project:

```text
Use cq to open my app at localhost:3000, go to Settings, and screenshot it.
```

### With another agent (T3 Code, OpenCode, Codex, Cursor)

Run `cq skill show` and paste the output into the agent's rules file (`AGENTS.md` or its equivalent). It tells the agent when to use cq, the plan language, and how to hand over to its own computer-use tools.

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

Map a whole app, then see its pages and what is on one:

```bash
cq map http://localhost:3000 --name myapp
```

```bash
cq queries myapp
```

```bash
cq queries myapp.settings
```

Add `--fresh` to run in a separate, hidden browser that needs no Cua Driver.

## How a map is stored

Maps live in `~/.cq/maps`, one folder per app, one file per page:

```
~/.cq/maps/myapp/
  _site.cq       myapp.open, myapp.go.<page> for every page, and what every page shares (header, sidebar)
  home.cq        myapp.home.click.*, myapp.home.fill.*
  settings.cq    myapp.settings.click.*, myapp.settings.fill.*
```

A page's file holds only what that page has, so an agent reads one small file, and re-mapping after a UI change touches only what changed. Pages that differ only by an id (`/users/42`, `/users/97`) are mapped once.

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
| **Maps**: follow an app's links and save every page as named queries | Built (links only; screens behind a click are not found) |
| **Plans**: run with no model call per step | Built |
| **Miss report**: the failed line and what was on the page instead | Built |
| **Your own browser**: nothing to switch on | Built |
| **Sign-in**: waits for you, never types a password | Built |
| **Write-back**: save a task the agent solved the slow way | Not built |
| **Invalidation**: notice a site changed and refresh its map | Not built ([design](TODO.md)) |

## Staying safe

A plan acts as you on every site your browser is signed in to. Read a plan or map before running it, never put a password in one, and end a plan before any step that pays, sends or deletes.

## Learn more

- [User guide](GUIDE.md): every step, maps, sign-in, troubleshooting
- [Architecture](ARCHITECTURE.md): how the pieces fit

To work on cq itself, clone the repo and run `npm install && npm test`; `node src/cli.ts` runs it from source. The tests use a separate hidden browser, not yours.

<p align="right"><a href="#top">Back to top</a></p>
