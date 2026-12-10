# Changelog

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
