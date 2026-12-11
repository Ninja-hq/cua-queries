/**
 * Carrying on after a miss.
 *
 * When a step misses in the person's own browser, cq leaves the tab open and
 * remembers where the plan stopped. `cq fix` then runs a replacement for that
 * one step and the rest of the plan in the same tab, so steps that already ran
 * are not repeated. If the step came from a saved map and the whole plan then
 * completes, the replacement is written into the map: the later steps passing
 * is what proves the fix was right.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parse, quote } from "./lang.ts";
import type { CuaResult, Step, StepOrigin, StepReport } from "./types/index.ts";

/** A fix is only tried in a tab left open this recently; after that the person may be using it. */
export const MAX_AGE_MS = 10 * 60_000;
export const MAX_FIXES = 3;

/** A replacement that worked, waiting for the rest of the plan to prove it. */
export interface Fix {
  file: string;
  line: number;
  /** The line being replaced, as written in the map. */
  src: string;
  lines: string[];
}

/** Where a plan stopped. */
export interface Miss {
  at: number;
  /** The address the tab showed when the step missed. */
  url: string;
  window: CuaResult["window"];
  openedTab: boolean;
  keep: boolean;
  timeoutMs: number;
  slowMoMs: number;
  failed: Step;
  rest: Step[];
  /** Reports of the steps that ran before the miss. */
  done: StepReport[];
  vars: Record<string, string[]>;
  ms: number;
  /** How many fixes have been tried for this run. */
  fixes: number;
  /** False once a replacement for `failed` ran partway: what is on the page no longer matches the map line. */
  saveable: boolean;
  pending: Fix[];
}

const statePath = () => process.env.CQ_STATE ?? join(homedir(), ".cq", "miss.json");

export function loadMiss(): Miss | null {
  try {
    return JSON.parse(readFileSync(statePath(), "utf8")) as Miss;
  } catch {
    return null;
  }
}

export function saveMiss(miss: Miss): void {
  mkdirSync(dirname(statePath()), { recursive: true });
  writeFileSync(statePath(), JSON.stringify(miss));
}

export function clearMiss(): void {
  rmSync(statePath(), { force: true });
}

/**
 * Put a query's `{param}` placeholders back where a replacement line spells out the value
 * the query was called with, so the saved line works for every call, not just this one.
 */
export function withPlaceholders(line: string, args: Record<string, string>): string {
  let out = line;
  for (const [key, value] of Object.entries(args)) {
    if (value) out = out.split(quote(value)).join(`"{${key}}"`);
  }
  return out;
}

/**
 * Why a replacement may not be saved over a map line, or null when it may.
 *
 * What is on a page is not trusted, and it is what a fix is written from. So a saved fix
 * may find the same thing under a new name, and nothing more: it cannot go to another
 * address, type different text, or read into a different variable.
 */
export function unsafeToSave(origin: StepOrigin, lines: string[]): string | null {
  let was: Step;
  let now: Step[];
  try {
    [was] = parse(origin.src).steps;
    now = parse(lines.join("\n")).steps;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  if (!was || !now.length) return "nothing to save";
  if (!now.some((s) => s.verb === was.verb)) return `the map line is a ${was.verb}; the fix has none`;
  for (const s of now) {
    if (s.verb === "goto") return "a saved fix may not add a goto";
    if (s.verb === "use") return "a saved fix may not call another query";
    if (s.verb === "fill" && !(was.verb === "fill" && s.text === was.text)) return "a saved fix may not change the text that is typed";
    if (s.verb === "read" && !(was.verb === "read" && s.into === was.into)) return "a saved fix may not change the variable that is read into";
  }
  return null;
}

/** Replace one line of a map with the fix, keeping its indentation. Null when the line is no longer what was run. */
export function patchMap(text: string, fix: Fix): string | null {
  const lines = text.split("\n");
  const old = lines[fix.line - 1];
  if (old === undefined || old.trim() !== fix.src) return null;
  const indent = old.slice(0, old.length - old.trimStart().length);
  lines.splice(fix.line - 1, 1, ...fix.lines.map((l) => indent + l.trim()));
  return lines.join("\n");
}

/** Write the proven fixes into their maps. Returns the files changed. */
export function saveFixes(fixes: Fix[]): string[] {
  const changed = new Set<string>();
  // Bottom line first, so an earlier fix does not shift the lines of a later one in the same file.
  for (const fix of [...fixes].sort((a, b) => b.line - a.line)) {
    if (!existsSync(fix.file)) continue;
    const patched = patchMap(readFileSync(fix.file, "utf8"), fix);
    if (patched === null) continue;
    writeFileSync(fix.file, patched);
    changed.add(fix.file);
  }
  return [...changed];
}
