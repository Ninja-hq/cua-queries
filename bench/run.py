#!/usr/bin/env python3
"""Benchmark: the same browser task done by Claude Code two ways.

  driver  Cua Driver alone: Claude Code calls its tools, one step at a time
  cq      Cua Driver + cq: Claude Code writes one plan, cq runs it through Cua Driver

Usage: python3 bench/run.py [task ...]      (results are written to bench/results.json)
Each run is one headless `claude -p` session. Runs are sequential: they share your browser.
"""
import json, os, subprocess, sys, tempfile, time

TASKS = {
    "github-prs": "On github.com, open the repository trycua/cua, go to its pull requests, and tell me the titles of the 5 most recent open pull requests.",
    "youtube-search": "On youtube.com, search for 'karpathy makemore' and tell me the titles of the first 3 video results.",
    "github-two-pages": "On github.com, open the repository agno-agi/agno. Tell me the titles of the first 3 open issues, then go to its releases page and tell me the name of the latest release.",
}
COMMON = " Do it in my running Brave browser, in a new tab. Do not use gh, curl, web search or web fetch. Answer with just the result."
MODES = {
    "driver": {
        "prompt": " Use the cua-driver tools to operate the browser. Do not use cq.",
        "allow": ["mcp__cua-driver"],
        "deny": ["Bash", "WebFetch", "WebSearch", "Agent", "Write"],
    },
    "cq": {
        "prompt": " Use the cq skill.",
        "allow": ["Skill", "Bash(cq:*)", "Write", "Read"],
        "deny": ["mcp__cua-driver", "mcp__cua", "WebFetch", "WebSearch", "Agent"],
    },
}

def run(task, mode):
    m = MODES[mode]
    cmd = ["claude", "-p", TASKS[task] + COMMON + m["prompt"], "--output-format", "json",
           "--allowedTools", *m["allow"], "--disallowedTools", *m["deny"]]
    t = time.time()
    with tempfile.TemporaryDirectory() as cwd:
        try:
            p = subprocess.run(cmd, capture_output=True, text=True, timeout=420, cwd=cwd)
            out = json.loads(p.stdout)
        except subprocess.TimeoutExpired:
            return {"task": task, "mode": mode, "error": "timeout after 420 s"}
        except json.JSONDecodeError:
            return {"task": task, "mode": mode, "error": (p.stdout + p.stderr)[-400:]}
    u = out.get("usage", {})
    return {
        "task": task, "mode": mode,
        "seconds": round(time.time() - t, 1),
        "turns": out.get("num_turns"),
        "cost_usd": round(out.get("total_cost_usd") or 0, 4),
        "input_tokens": (u.get("input_tokens") or 0) + (u.get("cache_read_input_tokens") or 0) + (u.get("cache_creation_input_tokens") or 0),
        "output_tokens": u.get("output_tokens"),
        "is_error": out.get("is_error"),
        "answer": (out.get("result") or "")[:600],
    }

if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    results = []
    for task in sys.argv[1:] or TASKS:
        for mode in MODES:
            r = run(task, mode)
            results.append(r)
            print(json.dumps(r), flush=True)
            json.dump(results, open(os.path.join(here, "results.json"), "w"), indent=2)
