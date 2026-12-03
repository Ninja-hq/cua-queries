/** Minimal Chrome DevTools Protocol client, plus launching Brave/Chrome for it. */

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

/** A browser process we own (launch) or one already running (attach). */
export class Browser {
  readonly port: number;
  #proc: ChildProcess | null;
  #profile: string | null;

  private constructor(port: number, proc: ChildProcess | null, profile: string | null) {
    this.port = port;
    this.#proc = proc;
    this.#profile = profile;
  }

  static async launch({ headless = true } = {}): Promise<Browser> {
    // A throwaway profile: never touches the user's real browser profile.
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
    const portFile = join(profile, "DevToolsActivePort");
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && proc.exitCode === null) {
      if (existsSync(portFile)) {
        const port = Number(readFileSync(portFile, "utf8").split("\n")[0]);
        if (port) return new Browser(port, proc, profile);
      }
      await sleep(50);
    }
    proc.kill();
    rmSync(profile, { recursive: true, force: true });
    throw new CDPError("browser did not open a DevTools port");
  }

  static attach(port: number): Browser {
    return new Browser(port, null, null);
  }

  async http(path: string, method = "GET"): Promise<any> {
    const res = await fetch(`http://127.0.0.1:${this.port}${path}`, { method });
    if (!res.ok) throw new CDPError(`DevTools ${path}: HTTP ${res.status}`);
    return res.json().catch(() => null);
  }

  async newPage(): Promise<Page> {
    const target = await this.http("/json/new?about:blank", "PUT");
    return Page.connect(this, target.id, target.webSocketDebuggerUrl);
  }

  async close(): Promise<void> {
    const proc = this.#proc;
    if (proc && proc.exitCode === null) {
      const exited = new Promise((resolve) => proc.once("exit", resolve));
      proc.kill();
      await Promise.race([exited, sleep(5000).then(() => proc.kill("SIGKILL"))]);
    }
    if (this.#profile) rmSync(this.#profile, { recursive: true, force: true });
  }
}

interface Pending {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
}

export class Page {
  #browser: Browser;
  #targetId: string;
  #ws: WebSocket;
  #nextId = 1;
  #pending = new Map<number, Pending>();
  #waiters: { event: string; resolve: (params: any) => void }[] = [];

  private constructor(browser: Browser, targetId: string, ws: WebSocket) {
    this.#browser = browser;
    this.#targetId = targetId;
    this.#ws = ws;
    ws.addEventListener("message", (e) => this.#onMessage(JSON.parse(String(e.data))));
    ws.addEventListener("close", () => {
      for (const p of this.#pending.values()) p.reject(new CDPError("connection closed"));
      this.#pending.clear();
    });
  }

  static async connect(browser: Browser, targetId: string, wsUrl: string): Promise<Page> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new CDPError(`cannot connect to ${wsUrl}`)), { once: true });
    });
    return new Page(browser, targetId, ws);
  }

  #onMessage(msg: any): void {
    if ("id" in msg) {
      const pending = this.#pending.get(msg.id);
      if (!pending) return;
      this.#pending.delete(msg.id);
      if (msg.error) pending.reject(new CDPError(msg.error.message ?? "CDP error"));
      else pending.resolve(msg.result ?? {});
      return;
    }
    const due = this.#waiters.filter((w) => w.event === msg.method);
    this.#waiters = this.#waiters.filter((w) => w.event !== msg.method);
    for (const w of due) w.resolve(msg.params ?? {});
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Resolves on the next occurrence of an event; call before triggering it. */
  once(event: string): Promise<any> {
    return new Promise((resolve) => this.#waiters.push({ event, resolve }));
  }

  async close(): Promise<void> {
    this.#ws.close();
    await this.#browser.http(`/json/close/${this.#targetId}`).catch(() => {});
  }
}
