---
name: cq
description: Run a browser task as one batch instead of click by click. Use for any task in a website (open a page, click, fill a form, read text off a page) in the user's own signed-in browser, especially repeated or multi-step ones.
---

# cq

`cq` runs a whole list of browser steps in one call, in the browser the user
already has open, signed in as them. Write the steps once, run them, read the
result. Do not click through the site step by step when a plan can do it.

## Setup

`cq` is the npm package `@ninja-hq/cq` (macOS, Node 22.18+, needs Cua Driver).
Check it once per session with `cq doctor`, which prints what is ready and the
exact command for anything that is not.

- `cq: command not found`: ask the user to run `npm install -g @ninja-hq/cq`,
  then `cq doctor`. Do not install it yourself.
- `cq doctor` reports a problem: tell the user the fix it printed. Do not
  work around it.

## Loop

Two commands is the normal case. Do not look for cq's files or read its help.

1. `cq queries` lists the apps that have a saved map. `cq queries <app>` lists
   its pages, and `cq queries <app>.<page>` lists what is on one page. Query
   names read `app.go.<page>` (open a page), `app.<page>.click.<thing>` and
   `app.<page>.fill.<thing>`. Skip this when you already know the address.
2. Run the whole task in one command, one `-e` per step:

   ```
   cq run --json -e 'goto "https://github.com/trycua/cua/pulls"' -e 'read link -> links'
   ```

   A long plan can go in a file instead: `cq run plan.cq --json`.
3. If a step fails, the result says which step, why, and what was on the page
   instead (`candidates`). The tab stays open on that page. Give a replacement
   for that one step; cq runs it and then the rest of the plan in the same tab:

   ```
   cq fix --json -e 'click link "Pull requests"'
   ```

   Do not run the whole plan again: the steps that passed would repeat. When
   the step came from a saved query, a fix that completes is saved into the
   map, so keep it the same action under the name the page shows now. Do not
   edit map files yourself, and do not fall back to clicking by hand until a
   fix has failed too.

Make plans short:

- `goto` the exact address when you know or can guess it (a search URL, a
  repo's `/pulls` page). It beats clicking through menus.
- A step result may carry a `note` saying a name matched several things and
  the first was used. If that was the wrong one, `goto` its address instead.
- `read` returns everything of that kind on the page, navigation included.
  Pick what you need from the list.
- No map for an app you will use again, such as the user's own app on
  localhost? Map it once: `cq map <address> --name <app>`. That follows the
  app's links and saves every page under `~/.cq/maps/<app>/`, where
  `cq queries` finds it. It only navigates; it clicks nothing. Re-run it when
  the app's UI changed and a saved query misses.

## Stop, ask, then carry on in the same tab

When a task ends in a step that pays, sends, posts or deletes, do it in two
runs with the user's answer in between:

1. Run everything up to that step with `--keep`, so the tab stays open:

   ```
   cq run --keep --json -e 'goto "https://example.com/compose"' -e 'fill textbox "Message" with "hi"'
   ```

2. Ask the user. The result has `"window": {"pid": 1086, "window_id": 157}`.
3. On a yes, run the last step in that same tab by naming the window:

   ```
   cq run --window 1086:157 --json -e 'click button "Send"'
   ```

`--window` works in the tab that is in front of that window and leaves it
open. Use it only to carry on from a run you just kept, with the numbers that
run returned. Do not use `cq fix` here: it only follows a step that failed.
Do not start a new run with `goto` either, which would open a second tab and
repeat the work. If the user may have switched tabs in between, check the
`url` in the result before trusting it.

## Hand over to look, screenshot or upload

cq gets the browser to the right screen fast. It does not look at the page,
take screenshots or upload files. For those, keep the tab and carry on with
your normal computer-use tools in the same window:

1. Run the plan with `cq run plan.cq --keep --json`. `--keep` leaves the tab
   open; without it cq closes the tab when the run ends.
2. The result has `"window": {"pid": ..., "window_id": ...}`. That is the
   browser window, with cq's tab in front.
3. Use that window with your computer-use tools: take a screenshot, judge the
   UI, attach a file, click things a plan could not know about. With Cua
   Driver, a screenshot is
   `get_window_state({pid, window_id, include_accessibility_tree: false, screenshot_out_file: "<path>.png"})`.
4. Close the tab yourself when you are done.

Typical uses: screenshot a feature that was just built, check a teammate's
branch in the running app, open a pull request page and then attach images.
For GitHub actions that `gh` can do (create a PR, comment, review), use `gh`,
not the browser.

## Plan language

One step per line. Point at things by kind and visible name.

```
goto "https://example.com/"
click link "Pricing"
fill searchbox "Search" with "blue mug"
press Enter
expect url ~ "/results"
expect heading "Results"
read listitem -> items
use myapp.go.settings
use myapp.settings.fill.display_name text="Ada"
use myapp.settings.click.save
```

Kinds: `link button textbox searchbox checkbox tab heading listitem any`.
Names match exactly first, then as a substring, ignoring case. Every step waits
for its target (5 s; `--timeout <ms>` to change), so never add pauses.
`read` values come back under `vars` in the JSON.

## Rules

- If the site shows a sign-in page, cq waits for the user to sign in. Tell the
  user to sign in in that tab. Never put a password or other secret in a plan.
- Stop the plan before any step that pays, sends, posts or deletes, and ask
  the user first.
- `--keep` leaves the tab open; `--slowmo 1000` slows it down to watch.
