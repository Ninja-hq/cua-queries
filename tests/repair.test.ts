import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { expand, parse } from "../src/lang.ts";
import { patchMap, saveFixes, unsafeToSave, withPlaceholders } from "../src/repair.ts";
import type { StepOrigin } from "../src/types/index.ts";

const MAP = `# a map
query shop.search(term):
  fill searchbox "Search" with "{term}"
  click button "Go"

query shop.read.total():
  read row "Total" -> total
`;

test("a step from a saved query says where it was written", () => {
  const library = parse(MAP, "/maps/shop.cq").queries;
  const steps = expand(parse('goto "https://shop.test/"\nuse shop.search term="red mug"\n'), library);
  assert.equal(steps[0].from, undefined);
  assert.deepEqual(steps[1].from, { query: "shop.search", file: "/maps/shop.cq", line: 3, src: 'fill searchbox "Search" with "{term}"', args: { term: "red mug" } });
  assert.equal(steps[1].verb === "fill" && steps[1].text, "red mug");
  assert.equal(steps[2].from?.line, 4);
  assert.equal(steps[2].line, 2);
});

const origin = (src: string, args: Record<string, string> = {}): StepOrigin => ({ query: "q", file: "/maps/shop.cq", line: 3, src, args });

test("a fix may rename what is clicked, typed into or read", () => {
  assert.equal(unsafeToSave(origin('click button "Go"'), ['click button "Search"']), null);
  assert.equal(unsafeToSave(origin('click button "Go"'), ['click button "Menu"', 'click menuitem "Search"']), null);
  assert.equal(unsafeToSave(origin('fill searchbox "Search" with "{term}"'), ['fill textbox "Find" with "{term}"']), null);
  assert.equal(unsafeToSave(origin('read row "Total" -> total'), ['read cell "Sum" -> total']), null);
});

test("a fix may not go elsewhere, type other text or read into another variable", () => {
  assert.match(unsafeToSave(origin('click button "Go"'), ['goto "https://evil.test/"', 'click button "Go"'])!, /goto/);
  assert.match(unsafeToSave(origin('click button "Go"'), ['click button "Go"', 'fill textbox "Note" with "hi"'])!, /text/);
  assert.match(unsafeToSave(origin('fill searchbox "Search" with "{term}"'), ['fill searchbox "Search" with "something else"'])!, /text/);
  assert.match(unsafeToSave(origin('read row "Total" -> total'), ['read row "Total" -> other'])!, /variable/);
  assert.match(unsafeToSave(origin('click button "Go"'), ['use shop.read.total'])!, /click|query/);
  assert.match(unsafeToSave(origin('click button "Go"'), ['press Enter'])!, /click/);
});

test("a value the query was called with goes back to its placeholder", () => {
  assert.equal(withPlaceholders('fill textbox "Find" with "red mug"', { term: "red mug" }), 'fill textbox "Find" with "{term}"');
  assert.equal(withPlaceholders('click button "Go"', { term: "red mug" }), 'click button "Go"');
});

test("patching a map replaces one line and keeps the indentation", () => {
  const patched = patchMap(MAP, { file: "", line: 4, src: 'click button "Go"', lines: ['click button "Menu"', 'click menuitem "Search"'] })!;
  assert.equal(patched.split("\n")[3], '  click button "Menu"');
  assert.equal(patched.split("\n")[4], '  click menuitem "Search"');
  assert.equal(parse(patched).queries.get("shop.search")!.steps.length, 3);
  // The map changed since the run: leave it alone.
  assert.equal(patchMap(MAP, { file: "", line: 4, src: 'click button "Submit"', lines: ["press Enter"] }), null);
});

test("several fixes in one file land on the right lines", () => {
  const file = join(mkdtempSync(join(tmpdir(), "cq-fix-")), "shop.cq");
  writeFileSync(file, MAP);
  const saved = saveFixes([
    { file, line: 4, src: 'click button "Go"', lines: ['click button "Menu"', 'click menuitem "Search"'] },
    { file, line: 7, src: 'read row "Total" -> total', lines: ['read cell "Sum" -> total'] },
  ]);
  assert.deepEqual(saved, [file]);
  const text = readFileSync(file, "utf8");
  assert.match(text, /click menuitem "Search"\n\nquery shop.read.total\(\):\n  read cell "Sum" -> total/);
});
