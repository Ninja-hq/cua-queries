/**
 * Crawls one page and emits a map: named queries for its links and controls.
 * A map is plain cq source, so it can be read, edited and versioned by hand.
 */

import type { Page } from "./cdp.ts";
import { quote } from "./lang.ts";

const CONTROL_ROLES: Record<string, "click" | "fill"> = {
  button: "click",
  tab: "click",
  menuitem: "click",
  checkbox: "click",
  radio: "click",
  textbox: "fill",
  searchbox: "fill",
  combobox: "fill",
};
const MAX_LINKS = 60;
const MAX_CONTROLS = 60;

const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "unnamed";

export function siteName(url: string): string {
  const labels = new URL(url).hostname.replace(/^www\./, "").split(".");
  return slug(labels.length > 1 ? labels[labels.length - 2] : labels[0]);
}

export async function generateMap(page: Page, url: string, site = siteName(url)): Promise<string> {
  await page.send("Page.enable");
  await page.send("Accessibility.enable");
  const loaded = page.once("Page.loadEventFired");
  const nav = await page.send("Page.navigate", { url });
  if (nav.errorText) throw new Error(`cannot open ${url}: ${nav.errorText}`);
  await loaded;

  const used = new Set<string>();
  const unique = (base: string) => {
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
    used.add(name);
    return name;
  };

  const out = [`# Map of ${url}`, `# Generated ${new Date().toISOString()} by \`cq map\`. Regenerate when the page changes.`, ""];
  out.push(`query ${unique(`${site}.open`)}():`, `  goto ${quote(url)}`, "");

  // Links become navigation queries: a direct goto, no click needed.
  const links: [string, string][] = (
    await page.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `[...document.querySelectorAll("a[href]")].map(a =>
        [(a.innerText || a.getAttribute("aria-label") || "").trim(), a.href])`,
    })
  ).result.value;
  const seenHrefs = new Set<string>();
  for (const [text, href] of links) {
    if (!text || !/^https?:/.test(href) || seenHrefs.has(href) || seenHrefs.size >= MAX_LINKS) continue;
    seenHrefs.add(href);
    out.push(`query ${unique(`${site}.go.${slug(text)}`)}():`, `  goto ${quote(href)}`, "");
  }

  // Controls become action queries, addressed by accessibility role and name.
  const { nodes } = await page.send("Accessibility.getFullAXTree");
  const seenControls = new Set<string>();
  for (const node of nodes) {
    const role: string = node.role?.value ?? "";
    const name: string = (node.name?.value ?? "").trim();
    const kind = CONTROL_ROLES[role];
    const key = `${role}\n${name}`;
    if (node.ignored || !kind || !name || seenControls.has(key) || seenControls.size >= MAX_CONTROLS) continue;
    seenControls.add(key);
    if (kind === "fill") {
      out.push(`query ${unique(`${site}.fill.${slug(name)}`)}(text):`, `  fill ${role} ${quote(name)} with "{text}"`, "");
    } else {
      out.push(`query ${unique(`${site}.click.${slug(name)}`)}():`, `  click ${role} ${quote(name)}`, "");
    }
  }
  return out.join("\n");
}
