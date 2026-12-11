# cq user guide

cq is a cache layer for computer use: what an AI agent learns about a site is
saved, so the next task on that site runs in seconds instead of click by click.

cq runs a list of browser steps in the browser you already have open, in one
go, with no AI model deciding each click. You (or an AI agent) write the steps
once; cq replays them in seconds, signed in as you.

Status: an early prototype. macOS only, tested with Brave. Expect rough edges.

## What you need

| Requirement | Why |
| --- | --- |
| A Mac | cq presses things through macOS accessibility |
| Brave, Chrome, Edge or Chromium, open | That is the browser cq works in |
| Node.js 22.18 or newer | Runs cq; nothing to build |
| [Cua Driver](https://cua.ai/docs/cua-driver) | Does the actual finding and pressing |

## Set up (once)

1. Install Cua Driver from https://cua.ai/docs/cua-driver.
2. Install cq:

   ```bash
   npm install -g @ninja-hq/cq
   ```

3. Check everything is ready. It tells you what to run if something is not:

   ```bash
   cq doctor
   ```

There is nothing to switch on in the browser, and nothing to install in it.

## Your first plan

A plan is a text file ending in `.cq`, one step per line. Save this as
`first.cq`:

```
goto "https://news.ycombinator.com/"
click link "new"
expect url ~ "/newest"
read link -> links
```

Run it:

```bash
cq run first.cq
```

You get each step's time, then the text of every link it read.

Add `--slowmo 1000` to pause a second after each step so you can watch, and
`--keep` to leave the tab open afterwards.

## The steps you can write

You point at things by **what they are** and **what they are called**, the way
you would describe them aloud: the button called "Save", the link called "new".

| Step | What it does |
| --- | --- |
| `goto "<address>"` | Open a page |
| `click <kind> "<name>"` | Click something |
| `fill <kind> "<name>" with "<text>"` | Type into a field, replacing what is there |
| `press Enter` | Press a key (`Enter`, `Tab`, `Escape`, arrows) |
| `read <kind> ["<name>"] -> <label>` | Collect the text of everything that matches |
| `expect url ~ "<text>"` | Wait until the address contains the text |
| `expect title ~ "<text>"` | Wait until the page title contains the text |
| `expect <kind> "<name>"` | Wait until that thing is on the page |
| `use <query> [name="value"]` | Run a saved query (see below) |

Kinds you will use most: `link`, `button`, `textbox`, `searchbox`, `checkbox`,
`tab`, `heading`, `listitem`. Use `any` if you are not sure.

A name matches exactly first, then as part of the name, ignoring capitals.
Every step waits up to 5 seconds for its target (`--timeout 10000` for longer),
so you never write a pause. Lines starting with `#` are comments.

## Saved queries and maps

A **query** is a named set of steps you can reuse:

```
query wiki.search(term):
  goto "https://en.wikipedia.org/wiki/Main_Page"
  fill searchbox "Search Wikipedia" with "{term}"
  press Enter
```

```
use wiki.search term="Hedgehog"
```

A **map** is a folder of queries for one app, a file per page. cq writes it
for you by following the app's links:

```bash
cq map https://news.ycombinator.com/ --name hn
```

It only navigates. It clicks nothing and submits nothing, and it skips links
that look like sign-out, delete or download. `--max-pages 40` maps more pages
than the default 25; `--page` maps just the one address.

See what it found, one level at a time:

```bash
cq queries hn
```

```bash
cq queries hn.newest
```

Names follow one pattern:

| Name | Does |
| --- | --- |
| `hn.go.<page>` | Opens that page |
| `hn.<page>.click.<thing>` | Clicks a button on that page |
| `hn.<page>.fill.<thing>` | Types into a field on that page |
| `hn.click.<thing>` | Clicks something every page has (header, sidebar) |

Any plan can use them, because cq loads everything in `~/.cq/maps`:

```
use hn.go.newest
expect url ~ "/newest"
```

Running a map file on its own does nothing; it is a library for plans. Screens
you can only reach by clicking a button (not a link) are not found; open one
and map it with `--page`.

## Sites you sign in to

cq works in your own browser, so if you are signed in, so is cq.

If the site shows a sign-in page, cq says so and waits. Sign in in that tab the
usual way (password, Google, a code on your phone). cq notices when you are in
and carries on by itself. It never asks for a password and never types one.
Passwords are also left out of generated maps.

## When a step fails

cq stops and tells you which line, why, and what was there instead:

```
line 2: no button "Checkout" within 5000ms
  at shop.example.com/cart
  on the page instead: Continue | Apply code | Remove
```

Usually the name is slightly different. The tab stays open on that page, so
give a replacement for that one step and cq carries on from there:

```
cq fix -e 'click button "Check out"'
```

cq runs the replacement and then the rest of the plan in the same tab. The
steps that already passed are not repeated. You can fix up to three steps in
one run, within ten minutes of the miss.

If the failed step came from a saved query, the report names the map file and
line, and a fix that lets the plan finish is written into that line, so the next
run does not miss. A saved fix must keep the same kind of action; it cannot add
a `goto`, call another query, or change the text that is typed. If a site
changed a lot, regenerate its map with `cq map`. `--json` gives the same report
as data.

## Using it with an AI agent

Tell the agent (Claude Code, Codex, Cursor) this, or put it in its
instructions file:

> For browser tasks, use the `cq` command. List the saved queries
> with `cq queries`. Run the steps in one command, one `-e` per
> step: `cq run --json -e '<step>' -e '<step>'`. If a step fails, read the report and
> send a replacement for that step with `cq fix --json -e '<step>'`. If no map exists for the site, make one with
> `cq map <address> --name <site>`.

The agent then spends one turn writing the plan instead of one turn per click.

## Staying safe

- A plan acts as you, on every site you are signed in to. Read a plan or map
  before running it, the way you would read a shell script.
- Never put a password, card number or other secret in a plan.
- For anything that spends money, sends a message or deletes something, end
  the plan before the final button and press it yourself.

## Troubleshooting

| You see | Do this |
| --- | --- |
| `Cua Driver is not installed` | Install it from https://cua.ai/docs/cua-driver |
| `Cua Driver does not have its macOS permissions yet` | Run `cua-driver permissions grant` |
| `this Cua Driver is too old` | Run `cua-driver update --apply` |
| `could not tell which browser window it went to` | Make sure a browser window is open and not minimised, then run again |
| A step cannot find something you can see | Try the kind `any`, or check the exact name in the miss report |
| It read the wrong page | You switched tabs during the run. cq works in the tab in front; leave it until the run ends |
| `done: 0/0 steps` | You ran a map file. Run a plan that `use`s its queries instead |

To run without touching your own browser (signed in to nothing, faster, and
needs no Cua Driver), add `--fresh`.

## What it cannot do yet

- Understand plain English. Something has to write the steps.
- Fix a plan by itself when a site changes.
- Find screens that are only reachable by clicking a button.
- Drive apps other than a browser.
- Work in your own browser on Windows or Linux. `--fresh` should work on Linux; neither is tested.
