/**
 * The Cua Driver backend: run a plan in the browser the person already has open,
 * through the operating system's accessibility tree.
 *
 * Cua Driver (https://cua.ai/docs/cua-driver) already holds the macOS permission
 * to read and press interface elements, and its `run_script` tool runs a whole
 * program in one call. So cq sends the plan as one script: no browser debugging
 * switch, no dialog to allow, no model between steps.
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { buildMap } from "../mapgen.ts";
import { isSignInPage } from "../signin.ts";
import type { CuaOptions, CuaResult, PageElement, PageFacts, ReadPage, Step } from "../types/index.ts";

const SCRIPT = readFileSync(new URL("./script.js", import.meta.url), "utf8");
const BROWSERS = ["Brave Browser", "Google Chrome", "Chromium", "Microsoft Edge"];

export class CuaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CuaError";
  }
}

/** The driver to call: the Cua Driver app, or the one CQ_CUA_DRIVER names. */
export function findDriver(): { bin: string; args: string[] } | null {
  if (process.env.CQ_CUA_DRIVER) return { bin: process.env.CQ_CUA_DRIVER, args: [] };
  const standalone = "/Applications/CuaDriver.app/Contents/MacOS/cua-driver";
  if (existsSync(standalone)) return { bin: standalone, args: [] };
  return null;
}

/** One call to a Cua Driver tool. */
export function driverCall(tool: string, input: unknown): Promise<any> {
  const driver = findDriver();
  if (!driver) throw new CuaError("Cua Driver is not installed; see https://cua.ai/docs/cua-driver, or pass --fresh to use a separate browser");
  return new Promise((resolve, reject) => {
    const proc = spawn(driver.bin, ["call", tool, ...driver.args], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    proc.stdout.on("data", (d) => (out += d));
    proc.stderr.on("data", (d) => (err += d));
    proc.on("error", (e) => reject(new CuaError(`cannot start Cua Driver: ${e.message}`)));
    proc.on("close", () => {
      try {
        resolve(JSON.parse(out));
      } catch {
        const text = (out + err).trim();
        if (/permissions_pending/.test(text)) {
          return reject(new CuaError("Cua Driver does not have its macOS permissions yet. Run `cua-driver permissions grant` once, then try again."));
        }
        reject(new CuaError(/unknown tool/i.test(text) ? "this Cua Driver is too old (no run_script); run: cua-driver update --apply" : text || "Cua Driver gave no answer"));
      }
    });
    proc.stdin.end(JSON.stringify(input));
  });
}

export async function runOnce(steps: Step[], { timeoutMs = 5000, slowMoMs = 0, window = null, snapshot = false, openedTab = false, close = false, keepOnMiss = false, expectUrl }: CuaOptions): Promise<CuaResult> {
  const plan = { steps, timeoutMs, slowMoMs, window, snapshot, openedTab, close, keepOnMiss, expectUrl, browsers: BROWSERS };
  const answer = await driverCall("run_script", {
    script: `const PLAN = ${JSON.stringify(plan)};\n${SCRIPT}`,
    session: "cq",
    timeout_ms: 120_000,
    max_calls: 500,
  });
  if (answer?.ok && answer.value) return answer.value as CuaResult;
  const why = answer?.error?.message ?? answer?.refusal?.message ?? answer?.error ?? JSON.stringify(answer).slice(0, 400);
  const text = typeof why === "string" ? why : JSON.stringify(why);
  if (/permissions_pending/.test(text) || /permissions_pending/.test(JSON.stringify(answer))) {
    throw new CuaError("Cua Driver does not have its macOS permissions yet. Run `cua-driver permissions grant` once, then try again.");
  }
  throw new CuaError(`Cua Driver could not run the plan: ${text}`);
}

const withScheme = (url: string) => (/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`);

/** Poll the tab's address until it has left the sign-in pages and stayed away. */
export async function waitForSignIn(window: CuaResult["window"], { timeoutMs = 300_000, calmMs = 2000 } = {}): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  let awaySince = 0;
  while (Date.now() < deadline) {
    const url = await runOnce([], { window }).then((r) => r.url, () => "");
    if (!url || isSignInPage(withScheme(url))) awaySince = 0;
    else if (!awaySince) awaySince = Date.now();
    else if (Date.now() - awaySince >= calmMs) return true;
    await sleep(1000);
  }
  return false;
}

/**
 * Run a plan. If a step fails because the site is showing a sign-in page, ask
 * `onSignIn` (which waits for the person), then redo the steps from the last goto.
 */
export async function runPlan(steps: Step[], options: CuaOptions = {}): Promise<CuaResult> {
  const close = !options.keep;
  const wantedSignIn = steps.some((s) => s.verb === "goto" && isSignInPage(s.url));
  if (!options.onSignIn || wantedSignIn) return runOnce(steps, { ...options, close });

  // Keep the tab open on the first pass: if it lands on a sign-in page we carry on in it.
  const first = await runOnce(steps, { ...options, close: false });
  const carryOn = { ...options, window: first.window, openedTab: first.openedTab, close };
  const stuck = first.error ? isSignInPage(withScheme(first.error.url)) : options.snapshot && isSignInPage(withScheme(first.url));
  if (!stuck || !first.window || !(await options.onSignIn(withScheme(first.error?.url ?? first.url), first.window))) {
    // A plain miss leaves the tab for `cq fix`; a sign-in page nobody signed in to does not.
    const leave = options.keepOnMiss && first.error && !stuck;
    if (close && first.window && !leave) await runOnce([], { ...carryOn, keepOnMiss: false }).catch(() => {});
    return first;
  }
  let from = first.error ? first.steps.length - 1 : steps.length - 1;
  while (from > 0 && steps[from].verb !== "goto") from--;
  const rest = await runOnce(steps.slice(from), carryOn);
  return { ...rest, steps: [...first.steps.slice(0, from), ...rest.steps], ms: first.ms + rest.ms, vars: { ...first.vars, ...rest.vars } };
}

/** What a browser's accessibility role is called in cq, or null when a map should leave it out. */
function cqRole(e: PageElement): string | null {
  switch (e.role) {
    case "AXButton":
    case "AXPopUpButton":
    case "AXMenuButton":
      return "button";
    case "AXTextField":
      if (e.subrole === "AXSecureTextField") return null; // a password never belongs in a plan
      return e.subrole === "AXSearchField" ? "searchbox" : "textbox";
    case "AXTextArea":
      return "textbox";
    case "AXCheckBox":
      return "checkbox";
    case "AXRadioButton":
      return e.subrole === "AXTabButton" ? "tab" : "radio";
    case "AXComboBox":
      return "combobox";
    case "AXMenuItem":
      return "menuitem";
    default:
      return null;
  }
}

const facts = (url: string, result: CuaResult): PageFacts => {
  const page = result.page ?? [];
  return {
    url,
    landed: withScheme(result.url),
    links: page.filter((e) => e.role === "AXLink" && e.url).map((e): [string, string] => [e.name, e.url]),
    controls: page.flatMap((e) => {
      const role = cqRole(e);
      return role ? [{ role, name: e.name.trim() }] : [];
    }),
  };
};
const gotoStep = (url: string): Step => ({ verb: "goto", url, line: 1, src: `goto "${url}"` });

/** `cq map --page` through Cua Driver: open the page, wait for it to settle, describe what is on it. */
export async function mapPage(url: string, site: string, options: CuaOptions = {}): Promise<string> {
  const result = await runPlan([gotoStep(url)], { ...options, snapshot: true });
  if (result.error) throw new CuaError(`cannot open ${url}: ${result.error.reason}`);
  const f = facts(url, result);
  return buildMap(url, f.landed, site, f.links, f.controls);
}

/**
 * A page reader for `crawl` that works in one tab of the person's own browser: the first
 * page opens the tab (and waits for sign-in if needed), later pages reuse it. Call `close`
 * when done.
 */
export function cuaReader(options: CuaOptions = {}): { read: ReadPage; close: () => Promise<void> } {
  let tab: Pick<CuaOptions, "window" | "openedTab"> | null = null;
  return {
    async read(url) {
      const result = tab
        ? await runOnce([gotoStep(url)], { ...options, ...tab, snapshot: true, close: false })
        : await runPlan([gotoStep(url)], { ...options, snapshot: true, keep: true });
      if (!tab && result.window) tab = { window: result.window, openedTab: result.openedTab };
      if (result.error) throw new CuaError(`cannot open ${url}: ${result.error.reason}`);
      return facts(url, result);
    },
    async close() {
      if (tab) await runOnce([], { ...options, ...tab, close: true }).catch(() => {});
    },
  };
}
