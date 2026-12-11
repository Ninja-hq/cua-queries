// Runs INSIDE Cua Driver's `run_script` sandbox, not in Node: the only API is `cua`.
// driver.ts prepends `const PLAN = {...};` and sends the whole file as one driver call,
// so a whole plan executes with no model and no round trip between steps.
//
// It reads and acts through the operating system's accessibility tree, the same
// channel a screen reader uses, so the browser needs no debugging switch.

const POLL_MS = 120;
const MAX_READ = 200;

/** cq roles (the web's ARIA names) to the accessibility roles a browser reports for them. */
const ROLES = {
  link: ["AXLink"],
  button: ["AXButton", "AXPopUpButton", "AXMenuButton"],
  textbox: ["AXTextField", "AXTextArea"],
  searchbox: ["AXTextField"],
  combobox: ["AXComboBox", "AXPopUpButton", "AXTextField"],
  checkbox: ["AXCheckBox"],
  radio: ["AXRadioButton"],
  tab: ["AXRadioButton", "AXTab"],
  menuitem: ["AXMenuItem"],
  heading: ["AXHeading"],
  img: ["AXImage"],
  text: ["AXStaticText"],
  listitem: [], // not an element of its own here; see listItems()
};
const TEXT_ROLES = ["AXStaticText", "AXListMarker", "AXWebArea", "AXGroup", "AXList"];

const norm = (s) => String(s ?? "").split(/\s+/).filter(Boolean).join(" ").toLowerCase();
const bare = (u) => String(u ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "");
const nameOf = (e) => e.label ?? e.title ?? e.description ?? (typeof e.value === "string" ? e.value : "") ?? "";
const fail = (reason, candidates = []) => Object.assign(new Error(reason), { cq: true, candidates });

let app = null;
let win = PLAN.window ?? null; // { pid, window_id } once we know which window holds our tab
let lastToken = null;
let moved = false; // an action ran since the page was last known to be still
let note = null;
let openedTab = PLAN.openedTab ?? false; // only a tab we opened is ours to close
const vars = {};

async function read(query) {
  const state = await app.getState({
    include_screenshot: false,
    tree_format: "elements",
    max_elements: 2000,
    ...(query ? { query } : {}),
  });
  return state.elements ?? [];
}
const inPage = (els) => els.filter((e) => e.in_web_content);
const addressBar = (els) => els.find((e) => e.role === "AXTextField" && !e.in_web_content && /address/i.test(nameOf(e)));
async function currentUrl() {
  if (!app) return "";
  const bar = addressBar(await read("address"));
  return bar ? String(bar.value ?? "") : "";
}

/** `<li>` rows: the pieces of text between one list marker and the next. */
function listItems(els) {
  const rows = [];
  let row = null;
  for (const e of els) {
    if (e.role === "AXListMarker") rows.push((row = { ...e, label: "" }));
    else if (row && e.role === "AXStaticText") row.label = `${row.label} ${nameOf(e)}`.trim();
    else if (e.role === "AXList") row = null;
  }
  return rows;
}

function matches(els, role, name) {
  let pool = inPage(els);
  if (role === "listitem") pool = listItems(pool);
  else if (role !== "any") {
    const ax = ROLES[role] ?? [`AX${role[0].toUpperCase()}${role.slice(1)}`];
    pool = pool.filter((e) => ax.includes(e.role));
  }
  if (name === null) return { pool, found: pool };
  const want = norm(name);
  const exact = pool.filter((e) => norm(nameOf(e)) === want);
  return { pool, found: exact.length ? exact : pool.filter((e) => norm(nameOf(e)).includes(want)) };
}

/** Poll until something matches. An exact name beats a substring match. */
async function find(role, name) {
  if (!app) throw fail("no page is open yet; start the plan with goto");
  const deadline = Date.now() + PLAN.timeoutMs;
  for (;;) {
    // Ask the driver only for rows that mention the name: far cheaper than the whole window.
    const els = await read(name ?? undefined).catch(() => []);
    const { pool, found } = matches(els, role, name);
    if (found.length) return found;
    if (Date.now() >= deadline) {
      const target = name !== null ? `${role} "${name}"` : role;
      let candidates = [...new Set(pool.map(nameOf).filter(Boolean))];
      if (!candidates.length && name !== null) {
        const all = inPage(await read().catch(() => []));
        const sameRole = matches(all, role, null).pool.map(nameOf).filter(Boolean);
        candidates = sameRole.length
          ? [...new Set(sameRole)]
          : [...new Set(all.filter((e) => !TEXT_ROLES.includes(e.role) && norm(nameOf(e)).includes(norm(name))).map((e) => `${e.role} "${nameOf(e)}"`))];
      }
      throw fail(`no ${target} within ${PLAN.timeoutMs}ms`, candidates.slice(0, 15));
    }
    await cua.sleep(POLL_MS);
  }
}

async function browserWindows() {
  const all = await cua.listWindows();
  return all.filter((w) => PLAN.browsers.includes(w.app_name) && w.bounds && w.bounds.height > 200 && w.bounds.width > 200);
}

async function goto(url) {
  if (app && win) {
    // Our tab already exists: type the address into its own address bar.
    const bar = addressBar(await read("address"));
    if (!bar) throw fail("cannot find the browser's address bar");
    await app.setValue(bar.element_token, url);
    await app.pressKey("return", bar.element_token);
  } else {
    // First navigation: open the address as a new tab, so no tab the person has open is replaced.
    const look = async (w) => {
      const a = await cua.getApp({ pid: w.pid, windowId: w.window_id });
      // Ask for the tabs and address bar only: on a long page a full read is cut off before it reaches them.
      const els = (await a.getState({ include_screenshot: false, tree_format: "elements", max_elements: 1000, query: "AXRadioButton|address" })).elements ?? [];
      // The tab strip as text: titles in order, with the selected one marked. A browser with many tabs
      // lists only some of them, so their number alone does not show that one was added.
      const tabs = els
        .filter((e) => e.subrole === "AXTabButton")
        .map((e) => (String(e.value) === "1" ? ">" : "") + nameOf(e).replace(/ - Memory usage.*$/, ""))
        .join("\n");
      return { a, address: String(addressBar(els)?.value ?? ""), tabs };
    };
    const before = new Map();
    const running = await browserWindows();
    for (const w of running) before.set(w.window_id, await look(w).catch(() => null));
    await cua.call("launch_app", { name: running[0]?.app_name ?? PLAN.browsers[0], urls: [url] });
    // Find the window that received it. Certain: its address now shows the site we asked for, and
    // that is new (the address or the tab strip changed). Likely, after a wait: the site redirected,
    // so some window's address changed to something else. A window we could not read before is
    // never taken on a change alone: that is how a wrong tab would get read.
    const host = (u) => bare(u).split(/[/?#]/)[0].replace(/^www\./, "");
    const want = host(url);
    const began = Date.now();
    while (!win && Date.now() - began < 10000) {
      let likely = null;
      for (const w of await browserWindows()) {
        const was = before.get(w.window_id);
        const now = await look(w).catch(() => null);
        if (!now || !now.address) continue;
        const changed = !was || now.address !== was.address || now.tabs !== was.tabs;
        if (host(now.address) === want && changed) {
          likely = { w, now, sure: true };
          break;
        }
        if (was && now.address !== was.address && !likely) likely = { w, now, sure: false };
      }
      if (likely && (likely.sure || Date.now() - began > 2500)) {
        win = { pid: likely.w.pid, window_id: likely.w.window_id };
        app = likely.now.a;
        openedTab = true;
      } else await cua.sleep(POLL_MS);
    }
    if (!win) throw fail(`opened ${url} but could not tell which browser window it went to`);
  }
  // Loaded enough to carry on once the page has content; each later step waits for its own target.
  const deadline = Date.now() + Math.max(PLAN.timeoutMs, 15000);
  while (Date.now() < deadline) {
    if (inPage(await read().catch(() => [])).length > 1) return;
    await cua.sleep(POLL_MS);
  }
  throw fail(`${url} did not load`);
}

/** Wait until the page stops changing, for mapping: apps draw themselves after load. */
async function settle(quietMs = 1000, maxMs = 15000) {
  const deadline = Date.now() + maxMs;
  let last = "";
  let quietSince = Date.now();
  let els = [];
  while (Date.now() < deadline) {
    els = await read().catch(() => []);
    const now = `${inPage(els).length}|${addressBar(els)?.value}`;
    if (now !== last) {
      last = now;
      quietSince = Date.now();
    } else if (Date.now() - quietSince >= quietMs) break;
    await cua.sleep(200);
  }
  return els;
}

async function exec(step) {
  switch (step.verb) {
    case "goto":
      moved = true;
      return goto(step.url);
    case "click": {
      const found = await find(step.role, step.name);
      const [el] = found;
      // Several different things share this name: say so, so a wrong pick can be traced.
      const others = [...new Set(found.slice(1).filter((e) => e.url !== el.url).map((e) => e.url ?? nameOf(e)))];
      if (others.length) note = `${others.length + 1} matches, used the first (${el.url ?? nameOf(el)}); others: ${others.slice(0, 3).join(", ")}`;
      await app.click(el.element_token);
      moved = true;
      return;
    }
    case "fill": {
      const [el] = await find(step.role, step.name);
      await app.setValue(el.element_token, step.text);
      lastToken = el.element_token;
      moved = true;
      return;
    }
    case "press": {
      const key = { Enter: "return", Escape: "escape", Backspace: "delete", ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" }[step.key] ?? step.key.toLowerCase();
      if (lastToken) await app.pressKey(key, lastToken).catch(() => app.pressKey(key));
      else await app.pressKey(key);
      moved = true;
      return;
    }
    case "read": {
      // After an action the page may still be loading: reading now returns the old or half-drawn list.
      if (moved) await settle(600, 8000);
      moved = false;
      const found = await find(step.role, step.name);
      vars[step.into] = found.slice(0, MAX_READ).map((e) => String(nameOf(e)).split(/\s+/).filter(Boolean).join(" "));
      return;
    }
    case "expect": {
      if (step.what === "element") return void (await find(step.role, step.name));
      const deadline = Date.now() + PLAN.timeoutMs;
      for (;;) {
        const els = await read().catch(() => []);
        const value = step.what === "url" ? String(addressBar(els)?.value ?? "") : String(els.find((e) => e.role === "AXWebArea")?.label ?? "");
        // The address bar hides "https://", so compare without it.
        if (step.what === "url" ? bare(value).includes(bare(step.contains)) || value.includes(step.contains) : value.includes(step.contains)) return;
        if (Date.now() >= deadline) throw fail(`${step.what} is "${value}", expected it to contain "${step.contains}"`);
        await cua.sleep(POLL_MS);
      }
    }
    default:
      throw fail(`cannot run "${step.verb}" here`);
  }
}

if (win) app = await cua.getApp({ pid: win.pid, windowId: win.window_id });

const result = { ok: true, ms: 0, steps: [], vars };
const began = Date.now();
// Carrying on in a tab left open earlier: only if it still shows the page it was left on.
// Otherwise the person has moved on in it, and it is no longer ours to act in or close.
let movedOn = false;
if (PLAN.expectUrl != null && app) {
  const now = await currentUrl().catch(() => "");
  if (bare(now) !== bare(PLAN.expectUrl)) {
    movedOn = true;
    result.ok = false;
    result.error = { line: 0, step: "", reason: `the tab is no longer on ${PLAN.expectUrl}; run the plan again from the start`, candidates: [], url: now };
  }
}
for (const step of movedOn ? [] : PLAN.steps) {
  const t0 = Date.now();
  try {
    note = null;
    await exec(step);
    result.steps.push({ line: step.line, text: step.src, ms: Date.now() - t0, ok: true, ...(note ? { note } : {}) });
    if (PLAN.slowMoMs) await cua.sleep(PLAN.slowMoMs);
  } catch (e) {
    result.steps.push({ line: step.line, text: step.src, ms: Date.now() - t0, ok: false });
    result.ok = false;
    result.error = { line: step.line, step: step.src, reason: String(e.message ?? e), candidates: e.candidates ?? [], url: await currentUrl().catch(() => ""), ...(step.from ? { from: step.from } : {}) };
    break;
  }
}
if (result.ok && PLAN.snapshot) {
  // For `cq map`: everything on the settled page that a query could address.
  const els = await settle();
  result.url = String(addressBar(els)?.value ?? "");
  result.title = String(els.find((e) => e.role === "AXWebArea")?.label ?? "");
  result.page = inPage(els).map((e) => ({ role: e.role, subrole: e.subrole ?? "", name: String(nameOf(e)), url: e.url ?? "" }));
}
result.ms = Date.now() - began;
result.window = win;
result.openedTab = openedTab;
if (!result.url) result.url = await currentUrl().catch(() => "");
if (PLAN.close && openedTab && app && !movedOn && !(PLAN.keepOnMiss && !result.ok)) {
  // Close our tab, but only if it is still the one in front: never somebody else's.
  const els = await read("AXRadioButton|close|address").catch(() => []);
  const tab = els.find((e) => e.subrole === "AXTabButton" && (e.selected || String(e.value) === "1"));
  const x = tab && els.find((e) => e.parent_index === tab.element_index && e.role === "AXButton" && /close/i.test(nameOf(e)));
  if (x && String(addressBar(els)?.value ?? "") === result.url) await app.click(x.element_token).catch(() => {});
}
return result;
