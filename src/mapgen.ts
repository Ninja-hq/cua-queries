/**
 * Reads pages and emits maps: named queries for their links and controls.
 * `crawl` maps a whole app into one folder, a file per page; `buildMap` maps one page.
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

/** What reading one page found. */
export interface PageFacts {
  url: string;
  /** Where the browser ended up, which differs from `url` after a redirect. */
  landed: string;
  links: [text: string, href: string][];
  controls: { role: string; name: string }[];
}
export type ReadPage = (url: string) => Promise<PageFacts>;

/** Read pages in a browser cq started itself (the --fresh backend). */
export function cdpReader(page: Page): ReadPage {
  let ready = false;
  return async (url) => {
    if (!ready) {
      await page.send("Page.enable");
      await page.send("Accessibility.enable");
      ready = true;
    }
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
    return { url, landed, links, controls };
  };
}

export async function generateMap(page: Page, url: string, site = siteName(url)): Promise<string> {
  const facts = await cdpReader(page)(url);
  return buildMap(url, facts.landed, site, facts.links, facts.controls);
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


// ---------------------------------------------------------------------------
// Whole-app maps

/** Links a crawl must not follow: they change something or leave the session. */
const UNSAFE = /(log|sign)[-_]?out|delete|remove|destroy|revoke|unsubscribe|download|export|\.(pdf|zip|png|jpe?g|gif|svg|csv|xlsx?|dmg)(\?|$)/i;
const RESERVED = new Set(["open", "go", "click", "fill"]);

/** A path segment that names one record (an id), not a kind of page. */
const isId = (seg: string) =>
  /^\d+$/.test(seg) || /^[0-9a-f]{8}-[0-9a-f-]{20,}$/i.test(seg) || /^[0-9a-f]{12,}$/i.test(seg) || (seg.length >= 16 && /\d/.test(seg) && /[a-z]/i.test(seg));

/** `/users/42/edit` and `/users/97/edit` are the same page: `/users/:id/edit`. */
export function pageTemplate(url: string): string {
  const path = new URL(url).pathname.split("/").filter(Boolean).map((seg) => (isId(seg) ? ":id" : seg.toLowerCase()));
  return "/" + path.join("/");
}

const withoutWww = (host: string) => host.replace(/^www\./, "");
const sameSite = (a: string, b: string) => withoutWww(new URL(a).host) === withoutWww(new URL(b).host);
const controlKey = (c: { role: string; name: string }) => `${c.role}\n${c.name}`;
const usable = (c: { role: string; name: string }) =>
  !!CONTROL_ROLES[c.role] && !!c.name && !(CONTROL_ROLES[c.role] === "fill" && /pass(word|code|phrase)|\b(pin|otp|cvv|cvc)\b/i.test(c.name));

export interface CrawlOptions {
  maxPages?: number;
  /** Called after each page is read, for progress. */
  onPage?: (page: { name: string; url: string; controls: number }) => void;
}

/**
 * Map a whole app: start at `start`, follow its own links breadth-first, read each
 * distinct page once. Returns the files of the app's map folder:
 *
 *   _site.cq     `site.open`, one `site.go.<page>` per page, and the controls every page shares
 *   <page>.cq    `site.<page>.click.*` / `.fill.*` / `.go.*` for what only that page has
 *
 * Only plain navigation is used: nothing is clicked or submitted.
 */
export async function crawl(read: ReadPage, start: string, site: string, { maxPages = 25, onPage }: CrawlOptions = {}): Promise<Map<string, string>> {
  interface Mapped extends PageFacts {
    name: string;
    template: string;
  }
  const pages: Mapped[] = [];
  const names = new Set<string>();
  const queued = new Set<string>();
  const queue: string[] = [start];
  let home = "";
  const scope = new URL(start).pathname.replace(/\/$/, "") || "/";
  let insideCount = 0; // how many entries at the front of the queue are inside the starting section

  while (queue.length && pages.length < maxPages) {
    const url = queue.shift()!;
    insideCount = Math.max(0, insideCount - 1);
    let facts: PageFacts;
    try {
      facts = await read(url);
    } catch (e) {
      if (!pages.length) throw e; // the start page must open; a later page may fail
      continue;
    }
    if (!home) home = facts.landed;
    else if (!sameSite(facts.landed, home)) continue; // sent somewhere else, such as a sign-in page
    const template = pageTemplate(facts.landed);
    if (pages.some((p) => p.template === template)) continue;

    let name = slug(template === "/" ? "home" : template.replace(/:id/g, "id").replace(/\.(html?|php|aspx?)$/, "")) || "home";
    if (RESERVED.has(name)) name = `page_${name}`;
    for (let n = 2, base = name; names.has(name); n++) name = `${base}_${n}`;
    names.add(name);
    pages.push({ ...facts, name, template });
    onPage?.({ name, url: facts.landed, controls: facts.controls.filter(usable).length });

    for (const [, href] of facts.links) {
      if (!/^https?:/.test(href) || !sameSite(href, home) || UNSAFE.test(href)) continue;
      const next = pageTemplate(href);
      if (queued.has(next) || next === template) continue;
      queued.add(next);
      // Started inside a section (a repo, a workspace)? Its own pages come before the rest of the site.
      const inside = scope !== "/" && new URL(href).pathname.startsWith(scope);
      if (inside) queue.splice(insideCount++, 0, href.split("#")[0]);
      else queue.push(href.split("#")[0]);
    }
  }

  // A control or link on most pages is the app's frame (header, sidebar): keep it once, not per page.
  const shared = <T>(items: (p: Mapped) => T[], key: (t: T) => string) => {
    const count = new Map<string, number>();
    for (const p of pages) for (const k of new Set(items(p).map(key))) count.set(k, (count.get(k) ?? 0) + 1);
    return new Set(pages.length >= 3 ? [...count].filter(([, n]) => n >= Math.ceil(pages.length * 0.6)).map(([k]) => k) : []);
  };
  const commonControls = shared((p) => p.controls.filter(usable), controlKey);
  const commonLinks = shared((p) => p.links, ([, href]) => href);

  const stamp = `# Generated ${new Date().toISOString()} by \`cq map\`. Regenerate when the app changes.`;
  const emit = (prefix: string, controls: { role: string; name: string }[], links: [string, string][], out: string[]) => {
    const used = new Set<string>();
    const unique = (base: string) => {
      let name = base;
      for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
      used.add(name);
      return name;
    };
    const seenHref = new Set<string>();
    for (const [text, href] of links) {
      if (!text.trim() || !/^https?:/.test(href) || seenHref.has(href) || seenHref.size >= MAX_LINKS) continue;
      seenHref.add(href);
      out.push(`query ${unique(`${prefix}.go.${slug(text)}`)}():`, `  goto ${quote(href)}`, "");
    }
    const seen = new Set<string>();
    for (const c of controls) {
      if (!usable(c) || seen.has(controlKey(c)) || seen.size >= MAX_CONTROLS) continue;
      seen.add(controlKey(c));
      if (CONTROL_ROLES[c.role] === "fill") out.push(`query ${unique(`${prefix}.fill.${slug(c.name)}`)}(text):`, `  fill ${c.role} ${quote(c.name)} with "{text}"`, "");
      else out.push(`query ${unique(`${prefix}.click.${slug(c.name)}`)}():`, `  click ${c.role} ${quote(c.name)}`, "");
    }
  };

  const files = new Map<string, string>();
  const mappedTemplates = new Set(pages.map((p) => p.template));

  const top = [`# Map of ${site}: ${pages.length} page${pages.length === 1 ? "" : "s"}, starting at ${start}`, stamp, "", "# Pages. Each has its own file with what is on it.", ""];
  top.push(`query ${site}.open():`, `  goto ${quote(start)}`, "");
  for (const p of pages) top.push(`query ${site}.go.${p.name}():`, `  goto ${quote(p.landed)}`, "");
  const everywhere = pages.flatMap((p) => p.controls).filter((c) => commonControls.has(controlKey(c)));
  if (everywhere.length) {
    top.push("# On every page (header, sidebar).", "");
    emit(site, everywhere, [], top);
  }
  files.set("_site.cq", top.join("\n"));

  for (const p of pages) {
    const out = [`# ${site} / ${p.name}: ${p.landed}`, stamp, ""];
    // Links worth keeping here: not the app frame, and not just another mapped page.
    const links = p.links.filter(([, href]) => !commonLinks.has(href) && !(/^https?:/.test(href) && sameSite(href, home) && mappedTemplates.has(pageTemplate(href))));
    emit(`${site}.${p.name}`, p.controls.filter((c) => !commonControls.has(controlKey(c))), links, out);
    files.set(`${p.name}.cq`, out.join("\n"));
  }
  return files;
}
