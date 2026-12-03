import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Browser } from "./cdp.ts";
import { expand, parse, ParseError, type Query, type Step } from "./lang.ts";
import { generateMap } from "./mapgen.ts";
import { Runtime } from "./runtime.ts";

const USAGE = `cq - run browser plans without a model in the loop

  cq run <plan.cq | ->    run a plan (use - to read it from stdin)
  cq check <plan.cq | ->  parse and expand a plan, print the steps, run nothing
  cq map <url>            crawl a page and emit a map of named queries

Options
  --maps <dir>      directory of .cq maps to load          (default: ./maps)
  --attach <port>   use a browser already running with --remote-debugging-port
  --headed          show the browser window                (default: headless)
  --timeout <ms>    how long each step waits for its target (default: 5000)
  --slowmo <ms>     pause after each step, to watch a --headed run
  --json            print the full result as JSON           (run)
  --name <site>     prefix for generated query names        (map)
  -o, --out <file>  write the map to a file                 (map)
`;

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    maps: { type: "string", default: "maps" },
    attach: { type: "string" },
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

function loadPlan(path: string): Step[] {
  const source = readFileSync(path === "-" ? 0 : path, "utf8");
  return expand(parse(source), loadLibrary(opt.maps));
}

async function withPage<T>(fn: (page: Awaited<ReturnType<Browser["newPage"]>>) => Promise<T>): Promise<T> {
  const browser = opt.attach ? Browser.attach(Number(opt.attach)) : await Browser.launch({ headless: !opt.headed });
  try {
    const page = await browser.newPage();
    try {
      return await fn(page);
    } finally {
      await page.close();
    }
  } finally {
    await browser.close(); // a no-op for an attached browser: we never close what we did not start
  }
}

async function main(): Promise<number> {
  const [command, target] = positionals;
  if (opt.help || !command || !target) {
    console.log(USAGE);
    return opt.help ? 0 : 2;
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
    const result = await withPage(async (page) => {
      const runtime = new Runtime(page, { timeoutMs: Number(opt.timeout), slowMoMs: Number(opt.slowmo) });
      await runtime.start();
      return runtime.run(steps);
    });
    if (opt.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      for (const s of result.steps) console.log(`${s.ok ? "ok  " : "FAIL"} ${String(s.ms).padStart(8)}ms  ${s.text}`);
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
    const map = await withPage((page) => generateMap(page, target, opt.name));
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
