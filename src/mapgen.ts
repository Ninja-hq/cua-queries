/**
 * Crawls one page and emits a map: named queries for its links and controls.
 * A map is plain cq source, so it can be read, edited and versioned by hand.
 */

import { setTimeout as sleep } from "node:timers/promises";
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

/**
 * Wait until the page stops changing. Most web apps draw their interface with
 * script after the load event, so reading at load sees an empty shell. Settled
 * means: element count, resource count and URL all unchanged for `quietMs`.
 */
export async function settle(page: Page, { quietMs = 1000, maxMs = 15_000 } = {}): Promise<void> {
  const snapshot = () =>
    page
      .send("Runtime.evaluate", {
        returnByValue: true,
        expression: `[document.readyState, location.href, document.getElementsByTagName("*").length,
          performance.getEntriesByType("resource").length].join("|")`,
      })
      .then((r) => String(r.result?.value ?? ""), () => ""); // mid-redirect: no document to ask
  const deadline = Date.now() + maxMs;
  let last = "";
  let quietSince = Date.now();
  while (Date.now() < deadline) {
    const now = await snapshot();
    if (now !== last || !now.startsWith("complete|")) {
      last = now;
      quietSince = Date.now();
    } else if (Date.now() - quietSince >= quietMs) {
      return;
    }
    await sleep(100);
  }
}

export async function generateMap(page: Page, url: string, site = siteName(url)): Promise<string> {
  await page.send("Page.enable");
  await page.send("Accessibility.enable");
  const loaded = page.once("Page.loadEventFired");
  const nav = await page.send("Page.navigate", { url });
  if (nav.errorText) throw new Error(`cannot open ${url}: ${nav.errorText}`);
  await loaded;
  await settle(page);
  const landed: string = (await page.send("Runtime.evaluate", { expression: "location.href", returnByValue: true })).result.value;

  const links: [string, string][] = (
    await page.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `[...document.querySelectorAll("a[href]")].map(a =>
        [(a.innerText || a.getAttribute("aria-label") || "").trim(), a.href])`,
    })
  ).result.value;
  const { nodes } = await page.send("Accessibility.getFullAXTree");
  const controls = (nodes as any[])
    .filter((n) => !n.ignored)
    .map((n) => ({ role: String(n.role?.value ?? ""), name: String(n.name?.value ?? "").trim() }));
  return buildMap(url, landed, site, links, controls);
}

/** Turn what was found on a page into cq source. Shared by every way of reading a page. */
export function buildMap(
  url: string,
  landed: string,
  site: string,
  links: [text: string, href: string][],
  controls: { role: string; name: string }[],
): string {
  const used = new Set<string>();
  const unique = (base: string) => {
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
    used.add(name);
    return name;
  };
  const bare = (u: string) => u.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");

  const out = [`# Map of ${url}`, `# Generated ${new Date().toISOString()} by \`cq map\`. Regenerate when the page changes.`, ""];
  if (bare(landed) !== bare(url)) out.splice(2, 0, `# The site redirected to ${landed}; this maps that page.`);
  out.push(`query ${unique(`${site}.open`)}():`, `  goto ${quote(url)}`, "");

  // Links become navigation queries: a direct goto, no click needed.
  const seenHrefs = new Set<string>();
  for (const [text, href] of links) {
    if (!text.trim() || !/^https?:/.test(href) || seenHrefs.has(href) || seenHrefs.size >= MAX_LINKS) continue;
    seenHrefs.add(href);
    out.push(`query ${unique(`${site}.go.${slug(text)}`)}():`, `  goto ${quote(href)}`, "");
  }

  // Controls become action queries, addressed by accessibility role and name.
  const seenControls = new Set<string>();
  for (const { role, name } of controls) {
    const kind = CONTROL_ROLES[role];
    // Never map a field for a secret: plans must not carry passwords.
    if (kind === "fill" && /pass(word|code|phrase)|\b(pin|otp|cvv|cvc)\b/i.test(name)) continue;
    const key = `${role}\n${name}`;
    if (!kind || !name || seenControls.has(key) || seenControls.size >= MAX_CONTROLS) continue;
    seenControls.add(key);
    if (kind === "fill") {
      out.push(`query ${unique(`${site}.fill.${slug(name)}`)}(text):`, `  fill ${role} ${quote(name)} with "{text}"`, "");
    } else {
      out.push(`query ${unique(`${site}.click.${slug(name)}`)}():`, `  click ${role} ${quote(name)}`, "");
    }
  }
  return out.join("\n");
}
