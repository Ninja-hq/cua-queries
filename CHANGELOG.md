# Changelog

## 0.0.4

- **Skill**: says how to stop before a step that pays, sends, posts or deletes, ask the user, and then carry on in the same tab with `cq run --window <pid>:<window_id>`, instead of opening a second tab or calling `cq fix`.

After upgrading, run `cq skill install` again: the skill is copied, not linked, so an installed copy stays on the old text until you do. If you pasted `cq skill show` into an `AGENTS.md`, paste the new text.

## 0.0.3

- **`cq fix`**: when a step misses, the tab stays open and `cq fix -e '<step>'` runs a replacement for that step and then the rest of the plan in the same tab, so steps that passed are not repeated.
- **Maps repair themselves**: a miss in a saved query names the map file and line. A fix that lets the whole plan complete is written into that line, so the next run does not miss. A saved fix cannot add a `goto`, change typed text, or change the variable a `read` writes.
- **`--window <pid>:<window_id>`** (or `CQ_WINDOW`): run in the front tab of a browser window you name instead of a new tab.
- **README**: reordered to install, use, what cq does, benchmarks; adds how it works and where files are stored. Benchmarks now include Claude in Chrome and a stale-map run.
- **Source layout**: the Cua Driver engine is in `src/cua/`, the `--fresh` engine in `src/headless/`.
- cq no longer uses the copy of Cua Driver inside Cua Spaces; it needs the Cua Driver app.

## 0.0.2

- **Skill**: now says how to get cq (`npm install -g @ninja-hq/cq`) and to check the setup with `cq doctor`, so the skill file works when shared by itself. Examples use the `app.page.kind.thing` names that `cq map` generates.

## 0.0.1

First release.

- **Plans**: a small language (`goto`, `click`, `fill`, `press`, `read`, `expect`, `use`) that runs a whole browser task in one call, with no model in the loop.
- **Your own browser**: runs in the browser you already have open, signed in as you, through Cua Driver and macOS accessibility. Nothing to switch on in the browser.
- **Maps**: `cq map <url>` follows an app's links and saves every page as named queries, one file per page, in `~/.cq/maps`.
- **Miss reports**: a failed step says which line, why, and what was on the page instead.
- **Sign-in**: waits while you sign in, then carries on. Never types or maps a password.
- **`cq doctor`**: checks the setup and says what to fix.
- **`cq skill install`**: adds the cq skill to Claude Code; `cq skill show` prints it for other agents.
- **`--fresh`**: a separate, hidden browser that needs no Cua Driver.

Known limits: macOS only for your own browser, tested with Brave; maps follow links only, so screens behind a button are not found; nothing saves or repairs queries automatically yet.
