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
