---
name: cq
description: Run a browser task as one batch instead of click by click. Use for any task in a website (open a page, click, fill a form, read text off a page) in the user's own signed-in browser, especially repeated or multi-step ones.
---

# cq

`cq` runs a whole list of browser steps in one call, in the browser the user
already has open, signed in as them. Write the steps once, run them, read the
result. Do not click through the site step by step when a plan can do it.

## Loop

1. See which sites already have saved queries:
   `grep -h '^query ' "$(dirname "$(readlink -f "$(command -v cq)")")/../maps/"*.cq`
2. No map for the page you need? Make one (reads the page, writes queries):
   `cq map <address> -o <that maps folder>/<site>.cq`
3. Write the plan to a file, then run it: `cq run plan.cq --json`
   (`cq check plan.cq` shows the expanded steps without touching the browser.)
4. If a step fails, the result says which line, why, and what was on the page
   instead. Fix that line and run again. Do not fall back to clicking by hand
   until a corrected plan has failed too.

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
use site.go.docs
use wiki.search term="Hedgehog"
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
- A map covers one page. For another screen, map that screen's address.
- `--keep` leaves the tab open; `--slowmo 1000` slows it down to watch.
