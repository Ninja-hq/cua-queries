/**
 * Minimal Chrome DevTools Protocol client, plus launching a throwaway browser for it.
 *
 * This is the `--fresh` backend: a separate, empty, hidden browser that cq starts
 * and deletes. It is what the tests use, and what works without Cua Driver.
 * Driving the browser you already have open is cua.ts.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const BROWSER_PATHS = [
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/brave-browser",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];

export class CDPError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CDPError";
  }
}

export function findBrowser(): string {
  const override = process.env.CQ_BROWSER;
  const found = (override ? [override] : BROWSER_PATHS).find((p) => existsSync(p));
  if (!found) throw new CDPError("no Chromium-based browser found; set CQ_BROWSER to its executable");
  return found;
}

/** The debugging endpoint a running browser wrote into its profile directory, if any. */
function readEndpoint(dir: string): { port: number; path: string } | null {
  let text: string;
  try {
    text = readFileSync(join(dir, "DevToolsActivePort"), "utf8");
  } catch {
    return null;
  }
  const [port, path] = text.split("\n").map((s) => s.trim());
  return Number(port) ? { port: Number(port), path: path || "/devtools/browser" } : null;
}

function openSocket(url: string, timeoutMs: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.close();
      reject(new CDPError(`no answer from ${url} within ${timeoutMs}ms`));
    }, timeoutMs);
    ws.addEventListener("open", () => (clearTimeout(timer), resolve(ws)), { once: true });
    ws.addEventListener("error", () => (clearTimeout(timer), reject(new CDPError(`cannot connect to ${url}`))), { once: true });
  });
}

interface Pending {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
}

/** A hidden browser with an empty profile that cq starts, and deletes on close. */
export class Browser {
  #ws: WebSocket;
  #proc: ChildProcess;
  #profile: string;
  #nextId = 1;
  #pending = new Map<number, Pending>();
  #pages = new Map<string, Page>();

  private constructor(ws: WebSocket, proc: ChildProcess, profile: string) {
    this.#ws = ws;
    this.#proc = proc;
    this.#profile = profile;
    ws.addEventListener("message", (e) => this.#onMessage(JSON.parse(String(e.data))));
    ws.addEventListener("close", () => {
      for (const p of this.#pending.values()) p.reject(new CDPError("connection closed"));
      this.#pending.clear();
    });
  }

  static async launch({ headless = true } = {}): Promise<Browser> {
    const profile = mkdtempSync(join(tmpdir(), "cq-profile-"));
    const args = [
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1280,900", // headless defaults to a small window, which makes sites serve their mobile layout
      ...(headless ? ["--headless=new"] : []),
      "about:blank",
    ];
    const proc = spawn(findBrowser(), args, { stdio: "ignore" });
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && proc.exitCode === null) {
      const endpoint = readEndpoint(profile);
      const ws = endpoint && (await openSocket(`ws://127.0.0.1:${endpoint.port}${endpoint.path}`, 3000).catch(() => null));
      if (ws) return new Browser(ws, proc, profile);
      await sleep(50);
    }
    proc.kill();
    rmSync(profile, { recursive: true, force: true });
    throw new CDPError("browser did not open a DevTools port");
  }

  #onMessage(msg: any): void {
    if ("id" in msg) {
      const pending = this.#pending.get(msg.id);
      if (!pending) return;
      this.#pending.delete(msg.id);
      if (msg.error) pending.reject(new CDPError(msg.error.message ?? "CDP error"));
      else pending.resolve(msg.result ?? {});
    } else if (msg.sessionId) {
      this.#pages.get(msg.sessionId)?.dispatch(msg.method, msg.params ?? {});
    }
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> {
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  async newPage(): Promise<Page> {
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(this, targetId, sessionId);
    this.#pages.set(sessionId, page);
    return page;
  }

  async close(): Promise<void> {
    const proc = this.#proc;
    if (proc.exitCode === null) {
      const exited = new Promise((resolve) => proc.once("exit", resolve));
      proc.kill();
      await Promise.race([exited, sleep(5000).then(() => proc.kill("SIGKILL"))]);
    }
    this.#ws.close();
    rmSync(this.#profile, { recursive: true, force: true });
  }
}

/** One tab, addressed through the browser's connection. */
export class Page {
  #browser: Browser;
  #targetId: string;
  #sessionId: string;
  #waiters: { event: string; resolve: (params: any) => void }[] = [];

  constructor(browser: Browser, targetId: string, sessionId: string) {
    this.#browser = browser;
    this.#targetId = targetId;
    this.#sessionId = sessionId;
  }

  /** Called by the browser connection for each event that belongs to this tab. */
  dispatch(event: string, params: any): void {
    const due = this.#waiters.filter((w) => w.event === event);
    this.#waiters = this.#waiters.filter((w) => w.event !== event);
    for (const w of due) w.resolve(params);
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    return this.#browser.send(method, params, this.#sessionId);
  }

  /** Resolves on the next occurrence of an event; call before triggering it. */
  once(event: string): Promise<any> {
    return new Promise((resolve) => this.#waiters.push({ event, resolve }));
  }

  async close(): Promise<void> {
    await this.#browser.send("Target.closeTarget", { targetId: this.#targetId }).catch(() => {});
  }
}
