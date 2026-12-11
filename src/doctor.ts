/**
 * `cq doctor`: is this machine ready to run cq, and if not, what to do about it.
 * `cq skill`: put cq's instructions where a coding agent reads them.
 */

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { findBrowser } from "./headless/cdp.ts";
import { driverCall, findDriver } from "./cua/driver.ts";

const SKILL_SOURCE = join(import.meta.dirname, "..", "skill", "cq", "SKILL.md");
const SKILL_TARGET = join(homedir(), ".claude", "skills", "cq", "SKILL.md");

interface Check {
  ok: boolean;
  /** A failed optional check does not stop cq from working. */
  optional?: boolean;
  label: string;
  fix?: string;
}

export async function doctor(mapsDir: string): Promise<number> {
  const checks: Check[] = [];
  const mac = process.platform === "darwin";
  checks.push({ ok: mac, label: mac ? "macOS" : `${process.platform}: your own browser needs macOS`, fix: "On this system only `--fresh` (a separate, hidden browser) works." });

  const [major, minor] = process.versions.node.split(".").map(Number);
  const nodeOk = major > 22 || (major === 22 && minor >= 18);
  checks.push({ ok: nodeOk, label: `Node ${process.versions.node}`, fix: "cq needs Node 22.18 or newer." });

  let browser = "";
  try {
    browser = findBrowser();
  } catch {}
  checks.push({ ok: !!browser, label: browser ? `browser: ${browser.split("/").find((p) => p.endsWith(".app"))?.replace(".app", "") ?? browser}` : "no Chromium browser found", fix: "Install Brave, Chrome or Edge, or set CQ_BROWSER to the browser's executable." });

  const driver = findDriver();
  if (!driver) {
    checks.push({ ok: false, label: "Cua Driver is not installed", fix: "Install it from https://cua.ai/docs/cua-driver, then run: cua-driver permissions grant" });
  } else {
    const version = spawnSync(driver.bin, ["--version"], { encoding: "utf8" }).stdout?.trim() || "Cua Driver";
    let problem = "";
    try {
      const answer = await driverCall("run_script", { session: "cq", script: "return 1;", timeout_ms: 10_000, max_calls: 1 });
      if (!answer?.ok) problem = JSON.stringify(answer).slice(0, 200);
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    }
    const fix = /permission/i.test(problem) ? "Run: cua-driver permissions grant" : /too old/i.test(problem) ? "Run: cua-driver update --apply" : problem;
    checks.push({ ok: !problem, label: problem ? `${version} is installed but not answering` : `${version} is answering`, fix });
  }

  const skill = existsSync(SKILL_TARGET);
  checks.push({ ok: skill, optional: true, label: skill ? "Claude Code skill is installed" : "Claude Code skill is not installed", fix: "Optional. Run: cq skill install" });

  const apps = existsSync(mapsDir) ? readdirSync(mapsDir).filter((f) => !f.startsWith(".")).length : 0;
  checks.push({ ok: true, label: `${apps} saved map${apps === 1 ? "" : "s"} in ${mapsDir}` });

  for (const c of checks) {
    console.log(`${c.ok ? "✓" : c.optional ? "–" : "✗"} ${c.label}`);
    if (!c.ok && c.fix) console.log(`    ${c.fix}`);
  }
  const broken = checks.filter((c) => !c.ok && !c.optional);
  console.log(broken.length ? `\n${broken.length} thing${broken.length === 1 ? "" : "s"} to fix.` : "\nReady. Try: cq run -e 'goto \"https://example.com/\"' -e 'read heading -> h'");
  return broken.length ? 1 : 0;
}

export function skill(action: string | undefined): number {
  if (action === "show") {
    process.stdout.write(readFileSync(SKILL_SOURCE, "utf8"));
    return 0;
  }
  if (action === "path") {
    console.log(SKILL_SOURCE);
    return 0;
  }
  if (action !== "install") {
    console.log("cq skill install   add the cq skill to Claude Code (~/.claude/skills/cq)\ncq skill show      print it, to paste into another agent's rules file\ncq skill path      print where the skill file is");
    return 2;
  }
  if (existsSync(SKILL_TARGET) && realpathSync(SKILL_TARGET) === realpathSync(SKILL_SOURCE)) {
    console.log(`already installed: ${SKILL_TARGET} points at this copy of cq`);
    return 0;
  }
  const had = existsSync(SKILL_TARGET);
  mkdirSync(dirname(SKILL_TARGET), { recursive: true });
  copyFileSync(SKILL_SOURCE, SKILL_TARGET);
  console.log(`${had ? "updated" : "installed"} ${SKILL_TARGET}\nStart a new Claude Code session, then ask: "Use cq to ..."`);
  return 0;
}
