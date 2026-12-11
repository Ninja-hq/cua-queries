# Benchmark: Claude Code with and without cq

The same browser task, done by headless Claude Code (`claude -p`) two ways, in
a real signed-in Brave on macOS:

- **Cua Driver alone**: Claude Code calls Cua Driver's tools itself, deciding one step at a time.
- **Cua Driver + cq**: Claude Code writes the whole task as one cq plan, and cq runs it through the same Cua Driver.

Both control the browser the same way. The only difference is the cq layer on top.

## Results

Run on 2026-12-11, one trial per cell.

| Task | | Time | Model turns | Input tokens | Cost |
| --- | --- | --- | --- | --- | --- |
| **GitHub**: 5 latest open PRs in a repo | Cua Driver alone | 32.4 s | 11 | 911k | $0.98 |
| | Cua Driver + cq | **16.0 s** | **4** | **182k** | **$0.38** |
| **YouTube**: search, first 3 results | Cua Driver alone | 32.8 s | 11 | 841k | $0.74 |
| | Cua Driver + cq | **16.9 s** | **4** | **182k** | **$0.37** |
| **GitHub, two pages**: 3 issues, then latest release | Cua Driver alone | 41.8 s | 12 | 972k | $0.87 |
| | Cua Driver + cq | **32.2 s** | **5** | **249k** | **$0.43** |

Both ways gave the same, correct answers on every task.

Across the three tasks cq was about **1.3x to 2x faster**, used about **4x fewer
input tokens**, and cost about **half**.

## Read this before quoting the numbers

- **One trial per cell.** Timings vary by several seconds between runs. Treat
  the direction as solid and the exact figures as rough.
- **The baseline is strong.** Cua Driver alone already batches actions and reads
  pages as text, not screenshots. Against a screenshot-per-step agent the gap
  would be larger; we did not measure that.
- **The skill wording matters as much as the engine.** An earlier version of
  the skill made the agent hunt for files first. With it, cq was *slower* on
  two of three tasks (49 s and 58 s against 35 s and 36 s), though still
  cheaper. The plan itself ran in 5 s both times; the difference was wasted
  model turns.
- **Read-only tasks on two sites.** No forms, uploads or sign-in flows, and
  nothing that needed a saved map: the agent wrote each plan from what it
  already knew about the sites' addresses.
- **Fixed overhead.** Each run includes about 10 s of Claude Code startup and
  the final answer, which both sides pay.

## Run it yourself

Needs the `claude` CLI, Cua Driver connected to it, and the cq skill installed.
It opens tabs in your browser and costs a few dollars in model usage.

```bash
python3 bench/run.py
```

One task only:

```bash
python3 bench/run.py github-prs
```

Results are written to `bench/results.json`.

## Against Claude Code's own browser tool

The fairest baseline is not Cua Driver but the browser tool Claude Code ships
with, Claude in Chrome (`claude --chrome`). Same three tasks each way, run one
after another in the same signed-in Brave.

Run on 2026-12-11, one trial per cell. Raw data: `chrome-results.json`.

| Task | | Time | Model turns | Input tokens | Cost |
| --- | --- | --- | --- | --- | --- |
| **GitHub**: 5 latest commits in a repo | Claude in Chrome | 19.5 s | 6 | 321k | $0.73 |
| | cq | **13.4 s** | **4** | **183k** | **$0.40** |
| **X**: search, Latest tab, first 3 authors | Claude in Chrome | 22.6 s | 6 | 400k | $0.77 |
| | cq | **15.2 s** | **5** | **249k** | **$0.40** |
| **LinkedIn**: post search, first 3 authors | Claude in Chrome | 21.9 s | 6 | 401k | $0.78 |
| | cq | **16.7 s** | **5** | **247k** | **$0.41** |

Both ways gave the same answers on every task.

Against Claude in Chrome cq was about **1.3x to 1.5x faster**, used about **40%
fewer input tokens**, and cost a little over **half**.

- Claude in Chrome is a much stronger baseline than Cua Driver alone: 6 turns
  and about 20 s, where Cua Driver alone took 9 to 11 turns and 37 to 48 s on
  the same tasks.
- These tasks are two or three actions long, and about 10 s of every run is
  Claude Code starting up and answering. Longer tasks were not measured.
- The task prompts said "in my running browser, in a new tab" and "only read".
  The tasks are in `run.py` as `github-commits`, `x-search` and
  `linkedin-search`; the `chrome` mode needs the Claude in Chrome extension
  connected.

## Stale map: what a miss costs, and whether it comes back

`bench/stale.py` gives the agent a saved query that clicks a link under a name
the site no longer uses (`Workflows`; GitHub calls the tab `Actions`), then runs
the same task twice in a row. "Before" is cq without `cq fix`; "after" is cq
with it.

Run on 2026-12-11, one trial per cell.

| | Run | Time | Model turns | Input tokens | Cost | Map repaired |
| --- | --- | --- | --- | --- | --- | --- |
| Before | 1 | 44.2 s | 8 | 431k | $0.45 | no |
| | 2 | 42.4 s | 8 | 432k | $0.45 | no |
| After (`cq fix`) | 1 | 40.8 s | 8 | 433k | $0.46 | yes |
| | 2 | **27.0 s** | **7** | **358k** | **$0.43** | yes |

- Recovering from the miss costs the same either way: the agent needs the same
  turns to read the report and write a replacement.
- The gain is on later runs. Without `cq fix` the same miss comes back every
  time. With it the map is repaired, and the second run was about 15 s faster
  and used about 17% fewer input tokens.
- One trial per cell, one site, one stale step. Treat the direction as solid
  and the figures as rough.

```bash
python3 bench/stale.py <path to a checkout from before cq fix>
```
