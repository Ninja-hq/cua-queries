#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Browser } from "./headless/cdp.ts";
import { doctor, skill } from "./doctor.ts";
import { expand, parse, ParseError } from "./lang.ts";
import { cuaReader, findDriver, mapPage, runPlan, waitForSignIn } from "./cua/driver.ts";
import { cdpReader, crawl, generateMap, siteName } from "./mapgen.ts";
import { Runtime } from "./headless/runtime.ts";
import { isSignInPage } from "./signin.ts";
import type { Query, Step } from "./types/index.ts";

const USAGE = `cq - run browser plans without a model in the loop

  cq run <plan.cq | ->    run a plan (use - to read it from stdin)
  cq run -e '<step>' ...  run steps given on the command line, one -e per step
  cq check <plan.cq | ->  parse and expand a plan, print the steps, run nothing
  cq map <url>            map a whole app: follow its links, one file per page, into maps/<site>/
  cq map <url> --page     map just that one page (prints it; -o <file> to save)
  cq queries [name]       list the saved sites, a site's pages, or a page's queries
  cq doctor               check this machine is ready, and say what to fix
  cq skill install        add the cq skill to Claude Code (cq skill show prints it)

By default cq works in the browser you already have open, in a new tab, with
everything you are signed in to. It goes through Cua Driver and macOS
accessibility, so there is nothing to switch on in the browser. If a site asks
you to sign in, cq waits while you do, then carries on. It never types a password.

Options
  --maps <dir>      where maps are kept                    (default: ~/.cq/maps, or $CQ_MAPS)
  --keep            leave the tab open when the run ends
  --fresh           use a separate, hidden, empty browser instead (signed in to nothing)
  --headed          show the window of a --fresh browser
  --timeout <ms>    how long each step waits for its target (default: 5000)
  --slowmo <ms>     pause after each step, to watch a --headed run
  --json            print the full result as JSON           (run)
  --name <site>     prefix for generated query names        (map)
  --max-pages <n>   how many pages of the app to map        (map, default: 25)
  -o, --out <path>  folder for an app map, or file with --page (map)
`;

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    maps: { type: "string" },
    step: { type: "string", short: "e", multiple: true },
    keep: { type: "boolean", default: false },
    fresh: { type: "boolean", default: false },
    headed: { type: "boolean", default: false },
    timeout: { type: "string", default: "5000" },
    slowmo: { type: "string", default: "0" },
    json: { type: "boolean", default: false },
    name: { type: "string" },
    page: { type: "boolean", default: false },
    "max-pages": { type: "string", default: "25" },
    out: { type: "string", short: "o" },
    help: { type: "boolean", short: "h", default: false },
  },
});

/** Where the person's own maps are kept and written. */
const userMaps = opt.maps ?? process.env.CQ_MAPS ?? join(homedir(), ".cq", "maps");
/** Maps to load: the person's, plus any that sit next to cq itself (a source checkout has some). */
const mapDirs = opt.maps ? [opt.maps] : [join(import.meta.dirname, "..", "maps"), userMaps];

function loadLibrary(dirs: string[] = mapDirs): Map<string, Query> {
  const library = new Map<string, Query>();
  for (const dir of dirs) loadInto(library, dir);
  return library;
}

function loadInto(library: Map<string, Query>, dir: string): Map<string, Query> {
  if (!existsSync(dir)) return library;
  // A map is a .cq file, or a folder of them for an app with several pages.
  const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".cq")).sort();
  for (const file of files) {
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
  return expand(parse(source), loadLibrary());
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
  if (command === "doctor" && !opt.help) return doctor(userMaps);
  if (command === "skill" && !opt.help) return skill(target);
  const inline = (command === "run" || command === "check") && !!opt.step?.length;
  if (opt.help || !command || (!target && !inline && command !== "queries")) {
    console.log(USAGE);
    return opt.help ? 0 : 2;
  }

  if (command === "queries") {
    // Names are dotted: site.page.kind.thing. List one level at a time so the output stays short.
    const names = [...loadLibrary().values()].map((q) => `${q.name}${q.params.length ? `(${q.params.join(", ")})` : ""}`);
    const prefix = target ? `${target.replace(/\.$/, "")}.` : "";
    const under = names.filter((n) => n.startsWith(prefix));
    if (!under.length) {
      console.log(target ? `nothing saved under "${target}". Try: cq queries` : "no maps yet. Make one: cq map <url>");
      return 0;
    }
    const groups = new Map<string, string[]>();
    for (const n of under) {
      const rest = n.slice(prefix.length);
      const head = rest.includes(".") ? rest.split(".")[0] : "";
      groups.set(head, [...(groups.get(head) ?? []), n]);
    }
    for (const n of groups.get("") ?? []) console.log(n);
    for (const [head, list] of groups) {
      if (!head) continue;
      if (under.length <= 40) for (const n of list) console.log(n);
      else console.log(`${prefix}${head}.*  (${list.length})`);
    }
    if (under.length > 40) console.log(`\ncq queries ${prefix}<name> shows what is inside`);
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

  if (command === "map" && !opt.page) {
    const site = opt.name ?? siteName(target!);
    const dir = opt.out ?? join(userMaps, site);
    const options = { maxPages: Number(opt["max-pages"]), onPage: (p: { name: string; url: string; controls: number }) => console.error(`  ${p.name.padEnd(28)} ${p.url}`) };
    console.error(`mapping ${site} (up to ${options.maxPages} pages):`);
    let files: Map<string, string>;
    if (viaCua) {
      const reader = cuaReader(cuaOptions());
      try {
        files = await crawl(reader.read, target!, site, options);
      } finally {
        await reader.close();
      }
    } else {
      files = await withPage((page) => crawl(cdpReader(page), target!, site, options));
    }
    // Replace the previous map of this app, but only files cq itself generated.
    mkdirSync(dir, { recursive: true });
    for (const old of readdirSync(dir).filter((f) => f.endsWith(".cq"))) {
      if (readFileSync(join(dir, old), "utf8").includes("by `cq map`")) rmSync(join(dir, old));
    }
    let queries = 0;
    for (const [name, text] of files) {
      writeFileSync(join(dir, name), text);
      queries += text.match(/^query /gm)?.length ?? 0;
    }
    console.log(`wrote ${queries} queries for ${files.size - 1} pages to ${dir}/`);
    console.log(`see them: cq queries ${site}`);
    return 0;
  }

  if (command === "map") {
    const map = viaCua
      ? await mapPage(target!, opt.name ?? siteName(target!), cuaOptions())
      : await withPage((page) => generateMap(page, target!, opt.name));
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
