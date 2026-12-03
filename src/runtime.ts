/**
 * Executes a flat list of steps against a page, with no model in the loop.
 *
 * Every step auto-waits: it polls until its target exists (or its expectation
 * holds) and fails with a compact report when the timeout runs out. That report
 * is what an agent needs to repair the plan, so it only pays for a model call
 * on a miss.
 */

import { setTimeout as sleep } from "node:timers/promises";
import { CDPError, type Page } from "./cdp.ts";
import type { Step } from "./lang.ts";

const POLL_MS = 50;
const MAX_READ = 200;

/** key name -> [windowsVirtualKeyCode, text it types, if any] */
const KEYS: Record<string, [number, string | null]> = {
  Enter: [13, "\r"],
  Tab: [9, null],
  Escape: [27, null],
  Backspace: [8, null],
  Delete: [46, null],
  Space: [32, " "],
  ArrowLeft: [37, null],
  ArrowUp: [38, null],
  ArrowRight: [39, null],
  ArrowDown: [40, null],
  PageUp: [33, null],
  PageDown: [34, null],
  Home: [36, null],
  End: [35, null],
};

export class StepFailed extends Error {
  candidates: string[];
  constructor(reason: string, candidates: string[] = []) {
    super(reason);
    this.name = "StepFailed";
    this.candidates = candidates;
  }
}

export interface StepReport {
  line: number;
  text: string;
  ms: number;
  ok: boolean;
}

export interface RunResult {
  ok: boolean;
  ms: number;
  steps: StepReport[];
  vars: Record<string, string[]>;
  /** Present when a step failed: enough for an agent to repair the plan. */
  error?: { line: number; step: string; reason: string; candidates: string[]; url: string };
}

/** Roles that only carry text; never useful as a suggested target. */
const TEXT_ROLES = new Set(["StaticText", "InlineTextBox", "LabelText", "generic", "none", "RootWebArea"]);

interface AXNode {
  ignored?: boolean;
  role?: { value?: string };
  name?: { value?: string };
  backendDOMNodeId?: number;
}

const norm = (s: string) => s.split(/\s+/).filter(Boolean).join(" ").toLowerCase();
const axName = (n: AXNode) => n.name?.value ?? "";
const round = (ms: number) => Math.round(ms * 10) / 10;

export class Runtime {
  page: Page;
  timeoutMs: number;
  vars: Record<string, string[]> = {};

  /** Pause after each step so a person can watch; not counted in the timings. */
  slowMoMs: number;

  constructor(page: Page, { timeoutMs = 5000, slowMoMs = 0 } = {}) {
    this.page = page;
    this.timeoutMs = timeoutMs;
    this.slowMoMs = slowMoMs;
  }

  async start(): Promise<void> {
    await this.page.send("Page.enable");
    await this.page.send("DOM.enable");
    await this.page.send("Accessibility.enable");
  }

  async run(steps: Step[]): Promise<RunResult> {
    const result: RunResult = { ok: true, ms: 0, steps: [], vars: this.vars };
    const began = performance.now();
    let paused = 0;
    for (const step of steps) {
      const t0 = performance.now();
      try {
        await this.#exec(step);
        result.steps.push({ line: step.line, text: step.src, ms: round(performance.now() - t0), ok: true });
        if (this.slowMoMs) {
          await sleep(this.slowMoMs);
          paused += this.slowMoMs;
        }
      } catch (e) {
        if (!(e instanceof StepFailed) && !(e instanceof CDPError)) throw e;
        result.steps.push({ line: step.line, text: step.src, ms: round(performance.now() - t0), ok: false });
        result.ok = false;
        result.error = {
          line: step.line,
          step: step.src,
          reason: e.message,
          candidates: e instanceof StepFailed ? e.candidates : [],
          url: await this.#eval("location.href"),
        };
        break;
      }
    }
    result.ms = round(performance.now() - began - paused);
    return result;
  }

  #exec(step: Step): Promise<void> {
    switch (step.verb) {
      case "goto":
        return this.#goto(step.url);
      case "click":
        return this.#click(step.role, step.name);
      case "fill":
        return this.#fill(step.role, step.name, step.text);
      case "press":
        return this.#press(step.key);
      case "read":
        return this.#read(step.role, step.name, step.into);
      case "expect":
        if (step.what === "element") return this.#find(step.role, step.name).then(() => {});
        return this.#expectText(step.what, step.contains);
      case "use":
        throw new StepFailed(`unexpanded query "${step.query}"; call expand() first`);
    }
  }

  // -- helpers -----------------------------------------------------------

  async #eval(expression: string): Promise<string> {
    try {
      const res = await this.page.send("Runtime.evaluate", { expression, returnByValue: true });
      return String(res.result?.value ?? "");
    } catch {
      return "";
    }
  }

  /** Live accessibility nodes with this role (`any` matches every role). */
  async #nodes(role: string): Promise<AXNode[]> {
    let nodes: AXNode[];
    if (role === "any") {
      nodes = (await this.page.send("Accessibility.getFullAXTree")).nodes;
    } else {
      const { root } = await this.page.send("DOM.getDocument", { depth: 0 });
      nodes = (await this.page.send("Accessibility.queryAXTree", { backendNodeId: root.backendNodeId, role })).nodes;
    }
    return nodes.filter((n) => !n.ignored && n.backendDOMNodeId !== undefined);
  }

  /** Poll until something matches. An exact name beats a substring match. */
  async #find(role: string, name: string | null): Promise<AXNode[]> {
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      // A CDP error here means we are mid-navigation and the document is being replaced.
      const nodes = await this.#nodes(role).catch(() => [] as AXNode[]);
      let found = nodes;
      if (name !== null) {
        const want = norm(name);
        const exact = nodes.filter((n) => norm(axName(n)) === want);
        found = exact.length ? exact : nodes.filter((n) => norm(axName(n)).includes(want));
      }
      if (found.length) return found;
      if (Date.now() >= deadline) {
        const target = name !== null ? `${role} "${name}"` : role;
        throw new StepFailed(`no ${target} within ${this.timeoutMs}ms`, await this.#candidates(nodes, name));
      }
      await sleep(POLL_MS);
    }
  }

  /**
   * What to suggest after a miss: other names with the wanted role, or, when the
   * name exists under a different role, those as ready-to-use `role "name"` selectors.
   */
  async #candidates(sameRole: AXNode[], name: string | null): Promise<string[]> {
    const names = [...new Set(sameRole.map(axName).filter(Boolean))].slice(0, 15);
    if (names.length || name === null) return names;
    const want = norm(name);
    const all: AXNode[] = await this.page.send("Accessibility.getFullAXTree").then((r) => r.nodes, () => []);
    const hits = all
      .filter((n) => !n.ignored && n.role?.value && !TEXT_ROLES.has(n.role.value) && norm(axName(n)).includes(want))
      .map((n) => `${n.role!.value} "${axName(n)}"`);
    return [...new Set(hits)].slice(0, 15);
  }

  async #call(node: AXNode, functionDeclaration: string): Promise<any> {
    const { object } = await this.page.send("DOM.resolveNode", { backendNodeId: node.backendDOMNodeId });
    const res = await this.page.send("Runtime.callFunctionOn", {
      objectId: object.objectId,
      functionDeclaration,
      returnByValue: true,
    });
    return res.result?.value;
  }

  // -- verbs -------------------------------------------------------------

  async #goto(url: string): Promise<void> {
    const loaded = this.page.once("Page.domContentEventFired");
    const res = await this.page.send("Page.navigate", { url });
    if (res.errorText) throw new StepFailed(`navigation failed: ${res.errorText}`);
    if (!res.loaderId) return; // same-document navigation fires no load event
    const timeout = Math.max(this.timeoutMs, 15_000);
    const timedOut = await Promise.race([loaded.then(() => false), sleep(timeout).then(() => true)]);
    if (timedOut) throw new StepFailed(`${url} did not load within ${timeout}ms`);
  }

  async #click(role: string, name: string): Promise<void> {
    const [node] = await this.#find(role, name);
    const backendNodeId = node.backendDOMNodeId;
    let quad: number[];
    try {
      await this.page.send("DOM.scrollIntoViewIfNeeded", { backendNodeId });
      quad = (await this.page.send("DOM.getContentQuads", { backendNodeId })).quads[0];
      if (!quad) throw new CDPError("no layout");
    } catch {
      await this.#call(node, "function() { this.click(); }"); // not laid out; fire the handler
      return;
    }
    const x = (quad[0] + quad[2] + quad[4] + quad[6]) / 4;
    const y = (quad[1] + quad[3] + quad[5] + quad[7]) / 4;
    // Injected straight into the page: trusted events, but the real pointer never moves.
    await this.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    for (const type of ["mousePressed", "mouseReleased"]) {
      await this.page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
  }

  async #fill(role: string, name: string, text: string): Promise<void> {
    const [node] = await this.#find(role, name);
    await this.page.send("DOM.focus", { backendNodeId: node.backendDOMNodeId });
    await this.#call(node, "function() { this.select ? this.select() : document.execCommand('selectAll'); }");
    if (text) await this.page.send("Input.insertText", { text });
    else await this.#press("Backspace");
  }

  async #press(key: string): Promise<void> {
    let event: Record<string, unknown>;
    let text: string | null;
    if (key in KEYS) {
      const [code, typed] = KEYS[key];
      text = typed;
      event = { key: key === "Space" ? " " : key, code: key, windowsVirtualKeyCode: code };
    } else if ([...key].length === 1) {
      text = key;
      event = { key };
    } else {
      throw new StepFailed(`unknown key "${key}"`, Object.keys(KEYS));
    }
    await this.page.send("Input.dispatchKeyEvent", text ? { type: "keyDown", ...event, text } : { type: "rawKeyDown", ...event });
    await this.page.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  }

  async #read(role: string, name: string | null, into: string): Promise<void> {
    const values: string[] = [];
    for (const node of (await this.#find(role, name)).slice(0, MAX_READ)) {
      let text = axName(node);
      if (!text) {
        text = await this.#call(node, "function() { return this.innerText || this.textContent || ''; }").catch(() => "");
      }
      values.push(String(text ?? "").split(/\s+/).filter(Boolean).join(" "));
    }
    this.vars[into] = values;
  }

  async #expectText(what: "url" | "title", contains: string): Promise<void> {
    const expression = what === "url" ? "location.href" : "document.title";
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      const value = await this.#eval(expression);
      if (value.includes(contains)) return;
      if (Date.now() >= deadline) throw new StepFailed(`${what} is "${value}", expected it to contain "${contains}"`);
      await sleep(POLL_MS);
    }
  }
}
