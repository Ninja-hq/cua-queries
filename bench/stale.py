#!/usr/bin/env python3
"""Benchmark: what a stale map costs, with and without `cq fix`.

A saved query points at a link under a name the site no longer uses, so the plan
misses. The same task is then run twice in a row, by two versions of cq:

  before  an older checkout: the agent reads the miss report and runs a new plan
  after   this checkout: the agent carries on with `cq fix`, which repairs the map

Run 1 shows the cost of recovering from the miss. Run 2 shows whether the miss
comes back.

Usage: python3 bench/stale.py <path to the older checkout>   (writes bench/stale-results.json)
Each variant gets its own maps folder, so your own maps are not touched.
"""
import json, os, stat, sys, tempfile
from run import run

HERE = os.path.dirname(os.path.abspath(__file__))
TASK = ("On github.com, use the saved `gh` queries to open the repository trycua/cua and go to its Actions page, "
        "then tell me the titles of the 3 most recent workflow runs listed there.")
# `Workflows` is the stale name: the tab is called `Actions`.
STALE_MAP = '''# GitHub repository pages. Written by hand for bench/stale.py.
query gh.repo.open(owner, repo):
  goto "https://github.com/{owner}/{repo}"
  expect url ~ "github.com/{owner}/{repo}"

query gh.repo.go.actions():
  click link "Workflows"
  expect url ~ "/actions"
'''

def variant(name, checkout):
    """A cq on PATH that runs `checkout`, with its own maps and its own skill file."""
    home = tempfile.mkdtemp(prefix=f"cq-bench-{name}-")
    os.makedirs(os.path.join(home, "maps", "gh"))
    os.makedirs(os.path.join(home, "bin"))
    map_file = os.path.join(home, "maps", "gh", "_site.cq")
    open(map_file, "w").write(STALE_MAP)
    shim = os.path.join(home, "bin", "cq")
    open(shim, "w").write(f'#!/bin/sh\nexec node "{checkout}/src/cli.ts" "$@"\n')
    os.chmod(shim, os.stat(shim).st_mode | stat.S_IEXEC)
    env = {**os.environ, "PATH": os.path.join(home, "bin") + os.pathsep + os.environ["PATH"],
           "CQ_MAPS": os.path.join(home, "maps"), "CQ_STATE": os.path.join(home, "miss.json")}
    return env, os.path.join(checkout, "skill", "cq", "SKILL.md"), map_file

if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    results = []
    for name, checkout in (("before", os.path.abspath(sys.argv[1])), ("after", os.path.dirname(HERE))):
        env, skill, map_file = variant(name, checkout)
        for attempt in (1, 2):
            r = {"variant": name, "run": attempt, **run("stale-map", "cq", prompt=TASK, env=env, skill=skill)}
            r["map_repaired"] = 'click link "Workflows"' not in open(map_file).read()
            results.append(r)
            print(json.dumps(r), flush=True)
            json.dump(results, open(os.path.join(HERE, "stale-results.json"), "w"), indent=2)
