#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Browser } from "./headless/cdp.ts";
import { doctor, skill } from "./doctor.ts";
import { expand, interpolate, parse, ParseError } from "./lang.ts";
import { cuaReader, findDriver, mapPage, runOnce, runPlan, waitForSignIn } from "./cua/driver.ts";
import { cdpReader, crawl, generateMap, siteName } from "./mapgen.ts";
import { Runtime } from "./headless/runtime.ts";
import { clearMiss, loadMiss, MAX_AGE_MS, MAX_FIXES, saveFixes, saveMiss, unsafeToSave, withPlaceholders, type Miss } from "./repair.ts";
import { isSignInPage } from "./signin.ts";
import type { CuaResult, Query, RunResult, Step } from "./types/index.ts";

const USAGE = `cq - run browser plans without a model in the loop

  cq run <plan.cq | ->    run a plan (use - to read it from stdin)
  cq run -e '<step>' ...  run steps given on the command line, one -e per step
  cq fix -e '<step>' ...   after a miss: replace the step that missed, carry on in the same tab
  cq check <plan.cq | ->  parse and expand a plan, print the steps, run nothing
  cq map <url>            map a whole app: follow its links, one file per page, into ~/.cq/maps/<site>/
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
  --window <p:w>    work in the front tab of this browser window, <pid>:<window_id>, not a new tab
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
    window: { type: "string" },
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
      for (const [name, query] of parse(readFileSync(join(dir, file), "utf8"), join(dir, file)).queries) library.set(name, query);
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
  // A given window: work in the tab in front there, and leave it open; it is not ours to close.
  const pinned = /^(\d+):(\d+)$/.exec(opt.window ?? process.env.CQ_WINDOW ?? "");
  if ((opt.window ?? process.env.CQ_WINDOW) && !pinned) throw new Error("--window takes <pid>:<window_id>, as a run's JSON result gives them");
  const window = pinned ? { window: { pid: Number(pinned[1]), window_id: Number(pinned[2]) }, openedTab: false } : {};
  return { timeoutMs: Number(opt.timeout), slowMoMs: Number(opt.slowmo), keep: opt.keep, onSignIn: signIn, ...window };
}

const withScheme = (url: string) => (/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`);

/** Close the tab an earlier miss left open, if it is still on the page it was left on. */
async function dropLeftover(miss: Miss | null = loadMiss()): Promise<void> {
  if (!miss) return;
  clearMiss();
  if (miss.keep || !miss.window) return;
  await runOnce([], { window: miss.window, openedTab: miss.openedTab, close: true, expectUrl: miss.url }).catch(() => {});
}

/** A step missed in the person's own browser: remember where, so `cq fix` can carry on in the tab. */
function rememberMiss(result: CuaResult, steps: Step[], before: Pick<Miss, "done" | "vars" | "ms" | "fixes" | "pending"> & { saveable?: boolean; failed?: Step; rest?: Step[] }): void {
  const at = result.steps.length - 1;
  const failed = before.failed ?? steps[at];
  const miss: Miss = {
    at: Date.now(),
    url: result.error!.url,
    window: result.window,
    openedTab: result.openedTab ?? false,
    keep: opt.keep,
    timeoutMs: Number(opt.timeout),
    slowMoMs: Number(opt.slowmo),
    failed,
    rest: before.rest ?? steps.slice(at + 1),
    done: [...before.done, ...result.steps.slice(0, at)],
    vars: { ...before.vars, ...result.vars },
    ms: before.ms + result.ms,
    fixes: before.fixes,
    saveable: before.saveable ?? true,
    pending: before.pending,
  };
  saveMiss(miss);
  const into = miss.saveable && failed.from?.file ? ` If the plan then completes, the fix is saved to ${failed.from.file}.` : "";
  result.next =
    miss.fixes >= MAX_FIXES
      ? "The tab is still open, but this run has used its fixes. Run the plan again from the start."
      : `The tab is still open on this page. Replace the step that missed and carry on from it: cq fix --json -e '<step>' (one -e per step).${into}`;
}

function print(result: RunResult, total: number): void {
  if (opt.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  for (const s of result.steps) {
    console.log(`${s.ok ? "ok  " : "FAIL"} ${String(s.ms).padStart(8)}ms  ${s.text}`);
    if ("note" in s && s.note) console.log(`${" ".repeat(16)}note: ${s.note}`);
  }
  console.log(`\n${result.ok ? "done" : "failed"}: ${result.steps.length}/${total} steps in ${result.ms}ms`);
  for (const [name, items] of Object.entries(result.vars)) console.log(`\n${name} = ${JSON.stringify(items, null, 2)}`);
  if (result.error) {
    console.log(`\nline ${result.error.line}: ${result.error.reason}\n  at ${result.error.url}`);
    const from = result.error.from;
    if (from) console.log(`  written in ${from.file ?? `query ${from.query}`}, line ${from.line}: ${from.src}`);
    if (result.error.candidates.length) console.log(`  on the page instead: ${result.error.candidates.join(" | ")}`);
  }
  if (result.next) console.log(`\n${result.next}`);
  for (const file of result.saved ?? []) console.log(`\nsaved the fix to ${file}`);
  if (result.unsaved) console.log(`\nfix not saved to the map: ${result.unsaved}`);
}

/** `cq fix`: run a replacement for the step that missed, then the rest of the plan, in the tab left open. */
async function fix(): Promise<number> {
  const miss = loadMiss();
  if (!miss || !miss.window) {
    console.error("nothing to fix: no run is waiting on a miss. Run the plan with cq run.");
    return 2;
  }
  if (!opt.step?.length) {
    console.error(`give the replacement for the step that missed: cq fix -e '<step>'\n  it was: ${miss.failed.src}`);
    return 2;
  }
  if (Date.now() - miss.at > MAX_AGE_MS || miss.fixes >= MAX_FIXES) {
    await dropLeftover(miss);
    console.error(miss.fixes >= MAX_FIXES ? `this run already had ${MAX_FIXES} fixes. Run the plan again from the start.` : "that miss is too old to carry on from. Run the plan again from the start.");
    return 2;
  }
  // Written against the map line, so `{param}` means what it meant there.
  const args = miss.failed.from?.args ?? {};
  const replacement = expand({ steps: parse(opt.step.join("\n") + "\n").steps.map((s) => interpolate(s, args)), queries: new Map() }, loadLibrary()).map((s) => ({ ...s, line: miss.failed.line }));
  const steps = [...replacement, ...miss.rest];
  const result = await runOnce(steps, { timeoutMs: miss.timeoutMs, slowMoMs: miss.slowMoMs, window: miss.window, openedTab: miss.openedTab, close: !miss.keep, keepOnMiss: true, expectUrl: miss.url });
  const whole: CuaResult = { ...result, steps: [...miss.done, ...result.steps], vars: { ...miss.vars, ...result.vars }, ms: miss.ms + result.ms };
  const total = miss.done.length + steps.length;

  if (result.error && result.error.line === 0) {
    // The tab moved on: nothing ran, and it is no longer ours.
    clearMiss();
    print(whole, total);
    return 1;
  }

  // Can this replacement go into the map, once the rest of the plan has proved it?
  const origin = miss.failed.from;
  const lines = opt.step.map((l) => withPlaceholders(l, args));
  const pending = [...miss.pending];
  const failedAt = result.error ? result.steps.length - 1 : -1;
  const worked = failedAt === -1 || failedAt >= replacement.length;
  if (worked && origin?.file) {
    const why = !miss.saveable ? "an earlier fix for this step ran partway, so the page is not where the map line expects" : unsafeToSave(origin, lines);
    if (why) whole.unsaved = why;
    else pending.push({ file: origin.file, line: origin.line, src: origin.src, lines });
  }

  const sofar = { done: miss.done, vars: miss.vars, ms: miss.ms, fixes: miss.fixes + 1, pending };
  if (!result.error) {
    clearMiss();
    const saved = saveFixes(pending);
    if (saved.length) whole.saved = saved;
  } else if (!result.window) {
    clearMiss();
  } else if (worked) {
    rememberMiss(result, steps, sofar);
    whole.next = result.next;
  } else {
    // The replacement itself missed: the same plan step is still the one to fix.
    rememberMiss(result, steps, { ...sofar, failed: miss.failed, rest: miss.rest, saveable: failedAt === 0 && miss.saveable });
    whole.next = result.next;
  }
  print(whole, total);
  return whole.ok ? 0 : 1;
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
  if (command === "fix" && !opt.help) return fix();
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
    let result: RunResult;
    if (viaCua) {
      const options = cuaOptions();
      await dropLeftover();
      const ran = await runPlan(steps, { ...options, keepOnMiss: true });
      // A sign-in page nobody signed in to is not a step to fix; neither is a run with no tab.
      if (ran.error && ran.window && !isSignInPage(withScheme(ran.error.url))) rememberMiss(ran, steps, { done: [], vars: {}, ms: 0, fixes: 0, pending: [] });
      result = ran;
    } else {
      result = await withPage(async (page) => {
        const runtime = new Runtime(page, { timeoutMs: Number(opt.timeout), slowMoMs: Number(opt.slowmo) });
        await runtime.start();
        return runtime.run(steps);
      });
    }
    print(result, steps.length);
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
