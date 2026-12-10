#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Browser } from "./cdp.ts";
import { expand, parse, ParseError, type Query, type Step } from "./lang.ts";
import { findDriver, mapPage, runPlan, waitForSignIn } from "./cua.ts";
import { generateMap, siteName } from "./mapgen.ts";
import { Runtime } from "./runtime.ts";
import { isSignInPage } from "./signin.ts";

const USAGE = `cq - run browser plans without a model in the loop

  cq run <plan.cq | ->    run a plan (use - to read it from stdin)
  cq run -e '<step>' ...  run steps given on the command line, one -e per step
  cq check <plan.cq | ->  parse and expand a plan, print the steps, run nothing
  cq map <url>            read a page and emit a map of named queries
  cq queries [site]       list the saved sites, or one site's queries

By default cq works in the browser you already have open, in a new tab, with
everything you are signed in to. It goes through Cua Driver and macOS
accessibility, so there is nothing to switch on in the browser. If a site asks
you to sign in, cq waits while you do, then carries on. It never types a password.

Options
  --maps <dir>      directory of .cq maps to load          (default: maps/ next to cq)
  --keep            leave the tab open when the run ends
  --fresh           use a separate, hidden, empty browser instead (signed in to nothing)
  --headed          show the window of a --fresh browser
  --timeout <ms>    how long each step waits for its target (default: 5000)
  --slowmo <ms>     pause after each step, to watch a --headed run
  --json            print the full result as JSON           (run)
  --name <site>     prefix for generated query names        (map)
  -o, --out <file>  write the map to a file                 (map)
`;

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    maps: { type: "string", default: join(import.meta.dirname, "..", "maps") },
    step: { type: "string", short: "e", multiple: true },
    keep: { type: "boolean", default: false },
    fresh: { type: "boolean", default: false },
    headed: { type: "boolean", default: false },
    timeout: { type: "string", default: "5000" },
    slowmo: { type: "string", default: "0" },
    json: { type: "boolean", default: false },
    name: { type: "string" },
    out: { type: "string", short: "o" },
    help: { type: "boolean", short: "h", default: false },
  },
});

function loadLibrary(dir: string): Map<string, Query> {
  const library = new Map<string, Query>();
  if (!existsSync(dir)) return library;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".cq")).sort()) {
    try {
      for (const [name, query] of parse(readFileSync(join(dir, file), "utf8")).queries) library.set(name, query);
    } catch (e) {
      if (e instanceof ParseError) throw new ParseError(`${join(dir, file)}: ${e.message}`);
      throw e;
    }
  }
  return library;
}

function loadPlan(path: string | undefined): Step[] {
  const source = opt.step?.length ? opt.step.join("\n") + "\n" : readFileSync(path === "-" ? 0 : path!, "utf8");
  return expand(parse(source), loadLibrary(opt.maps));
}

/** Your own browser through Cua Driver, unless a separate one was asked for. */
const viaCua = !opt.fresh;

async function signIn(url: string, window: Parameters<typeof waitForSignIn>[0]): Promise<boolean> {
  console.error(`\nYou are not signed in: the site is showing ${new URL(url).host}.`);
  console.error("Sign in in that browser tab. I will carry on as soon as you are in (Ctrl+C to stop).");
  const ok = await waitForSignIn(window);
  console.error(ok ? "Signed in. Carrying on.\n" : "Gave up waiting after 5 minutes.\n");
  return ok;
}

function cuaOptions() {
  if (!findDriver()) throw new Error("Cua Driver is not installed (https://cua.ai/docs/cua-driver). Or pass --fresh to use a separate browser.");
  return { timeoutMs: Number(opt.timeout), slowMoMs: Number(opt.slowmo), keep: opt.keep, onSignIn: signIn };
}

async function withPage<T>(fn: (page: Awaited<ReturnType<Browser["newPage"]>>) => Promise<T>): Promise<T> {
  const browser = await Browser.launch({ headless: !opt.headed });
  try {
    const page = await browser.newPage();
    try {
      return await fn(page);
    } finally {
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

async function main(): Promise<number> {
  const [command, target] = positionals;
  const inline = (command === "run" || command === "check") && !!opt.step?.length;
  if (opt.help || !command || (!target && !inline && command !== "queries")) {
    console.log(USAGE);
    return opt.help ? 0 : 2;
  }

  if (command === "queries") {
    const library = loadLibrary(opt.maps);
    const sites = new Map<string, Query[]>();
    for (const q of library.values()) {
      const site = q.name.split(".")[0];
      sites.set(site, [...(sites.get(site) ?? []), q]);
    }
    if (!target) {
      for (const [site, queries] of sites) console.log(`${site}  (${queries.length} queries)`);
      if (!sites.size) console.log("no maps yet: cq map <url> -o <file in the maps folder>");
      else console.log("\ncq queries <site> lists one site's queries");
      return 0;
    }
    for (const q of sites.get(target) ?? []) console.log(`${q.name}${q.params.length ? `(${q.params.join(", ")})` : ""}`);
    if (!sites.has(target)) console.log(`no map for "${target}". Sites: ${[...sites.keys()].join(", ") || "none"}`);
    return 0;
  }

  if (command === "check") {
    for (const step of loadPlan(target)) {
      const { line, src, ...action } = step;
      console.log(`${String(line).padStart(3)}  ${JSON.stringify(action)}`);
    }
    return 0;
  }

  if (command === "run") {
    const steps = loadPlan(target);
    const result = viaCua
      ? await runPlan(steps, cuaOptions())
      : await withPage(async (page) => {
      const runtime = new Runtime(page, { timeoutMs: Number(opt.timeout), slowMoMs: Number(opt.slowmo) });
      await runtime.start();
      return runtime.run(steps);
    });
    if (opt.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      for (const s of result.steps) {
        console.log(`${s.ok ? "ok  " : "FAIL"} ${String(s.ms).padStart(8)}ms  ${s.text}`);
        if ("note" in s && s.note) console.log(`${" ".repeat(16)}note: ${s.note}`);
      }
      console.log(`\n${result.ok ? "done" : "failed"}: ${result.steps.length}/${steps.length} steps in ${result.ms}ms`);
      for (const [name, items] of Object.entries(result.vars)) console.log(`\n${name} = ${JSON.stringify(items, null, 2)}`);
      if (result.error) {
        console.log(`\nline ${result.error.line}: ${result.error.reason}\n  at ${result.error.url}`);
        if (result.error.candidates.length) console.log(`  on the page instead: ${result.error.candidates.join(" | ")}`);
      }
    }
    return result.ok ? 0 : 1;
  }

  if (command === "map") {
    const map = viaCua
      ? await mapPage(target, opt.name ?? siteName(target), cuaOptions())
      : await withPage((page) => generateMap(page, target, opt.name));
    const landed = map.match(/^# The site redirected to (\S+);/m)?.[1];
    if (landed && isSignInPage(landed)) {
      console.error(`note: this is a map of the sign-in page (${landed}), not of ${target}.` + (viaCua ? "" : " Drop --fresh to use your own signed-in browser."));
    }
    if (opt.out) {
      writeFileSync(opt.out, map);
      console.log(`wrote ${map.match(/^query /gm)?.length ?? 0} queries to ${opt.out}`);
    } else {
      console.log(map);
    }
    return 0;
  }

  console.log(USAGE);
  return 2;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e instanceof Error ? `${e.name}: ${e.message}` : e);
    process.exit(2);
  },
);
