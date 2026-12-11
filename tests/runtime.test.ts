/** End-to-end: a real headless browser against the static site in tests/site. */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Browser, findBrowser, type Page } from "../src/headless/cdp.ts";
import { expand, parse } from "../src/lang.ts";
import { cdpReader, crawl, generateMap, pageTemplate } from "../src/mapgen.ts";
import { Runtime } from "../src/headless/runtime.ts";
import { isSignInPage } from "../src/signin.ts";

let hasBrowser = true;
try {
  findBrowser();
} catch {
  hasBrowser = false;
}
const opts = { skip: hasBrowser ? false : "no Chromium-based browser installed" };

let server: Server;
let browser: Browser;
let base: string;

before(async () => {
  if (!hasBrowser) return;
  server = createServer(async (req, res) => {
    const file = new URL(`./site${req.url === "/" ? "/index.html" : req.url}`, import.meta.url);
    const body = await readFile(file).catch(() => null);
    if (body) res.writeHead(200, { "content-type": "text/html" }).end(body);
    else res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await Browser.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function run(source: string, timeoutMs = 5000, library = parse("").queries) {
  const page = await browser.newPage();
  try {
    const runtime = new Runtime(page, { timeoutMs });
    await runtime.start();
    return await runtime.run(expand(parse(source.replaceAll("BASE", base)), library));
  } finally {
    await page.close();
  }
}

test("runs a whole plan: fill, key press, late results, navigation", opts, async () => {
  const result = await run(`
goto "BASE/"
fill searchbox "Search products" with "mug"
press Enter
read listitem -> items
click link "About us"
expect url ~ "/about.html"
expect title ~ "About"
expect heading "About us"
`);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.vars.items, ["Red mug", "Blue mug"]);
  assert.equal(result.steps.length, 8);
});

test("click reaches the page's own handler; fill replaces existing text", opts, async () => {
  const result = await run(`
goto "BASE/"
fill searchbox "Search products" with "mug"
fill searchbox "Search products" with "plate"
click button "Search"
read listitem -> items
`);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.vars.items, ["Green plate"]);
});

test("a miss stops the plan and reports what is on the page instead", opts, async () => {
  const result = await run('goto "BASE/"\nclick button "Checkout"\npress Enter', 300);
  assert.equal(result.ok, false);
  assert.equal(result.steps.length, 2, "steps after the failure do not run");
  assert.equal(result.error?.line, 2);
  assert.match(result.error?.reason ?? "", /no button "Checkout" within 300ms/);
  assert.deepEqual(result.error?.candidates, ["Search"]);
  assert.match(result.error?.url ?? "", /127\.0\.0\.1/);
});

test("a generated map is valid cq and its queries run", opts, async () => {
  let page: Page | undefined;
  let map: string;
  try {
    page = await browser.newPage();
    map = await generateMap(page, `${base}/`, "shop");
  } finally {
    await page?.close();
  }
  const library = parse(map).queries;
  assert.deepEqual([...library.keys()], ["shop.open", "shop.go.about_us", "shop.fill.search_products", "shop.click.search"]);

  const result = await run(
    'use shop.open\nuse shop.fill.search_products text="blue"\nuse shop.click.search\nread listitem -> items\nuse shop.go.about_us\nexpect title ~ "About"',
    5000,
    library,
  );
  assert.equal(result.error, undefined);
  assert.deepEqual(result.vars.items, ["Blue mug"]);
});

test("a map waits for an interface that is drawn after load", opts, async () => {
  const page = await browser.newPage();
  try {
    const library = parse(await generateMap(page, `${base}/late.html`, "late")).queries;
    assert.deepEqual([...library.keys()], ["late.open", "late.fill.email", "late.click.log_in"]);
  } finally {
    await page.close();
  }
});

test("recognises sign-in pages from the address, not the query string", () => {
  for (const url of ["https://app.deel.com/login", "https://accounts.google.com/v3/signin/identifier", "https://os.agno.com/signin", "https://x.okta.com/oauth2/v1/authorize"]) {
    assert.equal(isSignInPage(url), true, url);
  }
  for (const url of ["https://app.deel.com/people", "https://news.ycombinator.com/newest", "https://example.com/blog/login-tips-for-authors?auth=1"]) {
    assert.equal(isSignInPage(url), false, url);
  }
});

test("a plan that lands on a sign-in page reports the miss there", opts, async () => {
  const result = await run('goto "BASE/private.html"\nclick button "New contract"', 500);
  assert.match(result.error!.url, /login\.html/);
  assert.deepEqual(result.error!.candidates, ["Sign in"]);
});

test("pages that differ only by an id are one page", () => {
  assert.equal(pageTemplate("https://app.test/users/42/edit"), "/users/:id/edit");
  assert.equal(pageTemplate("https://app.test/users/97/edit"), "/users/:id/edit");
  assert.equal(pageTemplate("https://app.test/runs/3f2a9c1e-7b1d-4e55-9a10-0c2d4e6f8a11"), "/runs/:id");
  assert.equal(pageTemplate("https://app.test/settings/keys"), "/settings/keys");
  assert.equal(pageTemplate("https://app.test/"), "/");
});

test("a whole-app map has a file per page and its queries run", opts, async () => {
  let page: Page | undefined;
  try {
    page = await browser.newPage();
    const files = await crawl(cdpReader(page), `${base}/index.html`, "shop");
    assert.deepEqual([...files.keys()].sort(), ["_site.cq", "about.cq", "index.cq"]);
    assert.match(files.get("_site.cq")!, /query shop\.go\.about\(\):/);
    assert.match(files.get("index.cq")!, /query shop\.index\.fill\.search_products\(text\):/);
    assert.doesNotMatch(files.get("about.cq")!, /search_products/, "a page file holds only what that page has");

    const library = new Map([...files.values()].flatMap((text) => [...parse(text).queries]));
    const steps = expand(parse('use shop.go.index\nuse shop.index.fill.search_products text="blue"\nuse shop.index.click.search\nread listitem -> items\n'), library);
    const runtime = new Runtime(page, { timeoutMs: 2000 });
    await runtime.start();
    const result = await runtime.run(steps);
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.deepEqual(result.vars.items, ["Blue mug"]);
  } finally {
    await page?.close();
  }
});
