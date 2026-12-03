import assert from "node:assert/strict";
import { test } from "node:test";
import { expand, parse, ParseError, quote } from "../src/lang.ts";

const actions = (source: string) => expand(parse(source)).map(({ line, src, ...action }) => action);

test("parses every verb", () => {
  assert.deepEqual(
    actions(`
      # a comment
      goto "https://example.com/#top"   # trailing comment
      click link "Sign in"
      fill searchbox "Search" with "red mug"
      press Enter
      read listitem -> items
      read row "Total" -> total
      expect url ~ "/done"
      expect heading "Thanks"
    `.replace(/^ +/gm, "")),
    [
      { verb: "goto", url: "https://example.com/#top" },
      { verb: "click", role: "link", name: "Sign in" },
      { verb: "fill", role: "searchbox", name: "Search", text: "red mug" },
      { verb: "press", key: "Enter" },
      { verb: "read", role: "listitem", name: null, into: "items" },
      { verb: "read", role: "row", name: "Total", into: "total" },
      { verb: "expect", what: "url", contains: "/done" },
      { verb: "expect", what: "element", role: "heading", name: "Thanks" },
    ],
  );
});

test("use inlines a query and substitutes its parameters", () => {
  const source = [
    'use shop.search term="blue mug"',
    "query shop.search(term):",
    '  fill searchbox "Search" with "{term}"',
    "  press Enter",
  ].join("\n");
  const steps = expand(parse(source));
  assert.deepEqual(steps.map((s) => s.verb), ["fill", "press"]);
  assert.equal(steps[0].verb === "fill" && steps[0].text, "blue mug");
  // Inlined steps point back at the line the agent wrote, for error reports.
  assert.deepEqual(steps.map((s) => s.line), [1, 1]);
});

test("queries can come from a library and call each other", () => {
  const library = parse('query a.open(id):\n  goto "https://a.test/{id}"\nquery a.first():\n  use a.open id="1"').queries;
  assert.deepEqual(expand(parse("use a.first"), library).map((s) => s.verb === "goto" && s.url), ["https://a.test/1"]);
});

test("quote round-trips awkward names", () => {
  for (const name of ['Say "hi"', "back\\slash", "it's # not a comment"]) {
    const [step] = expand(parse(`click button ${quote(name)}`));
    assert.equal(step.verb === "click" && step.name, name);
  }
});

test("reports errors with the line number", () => {
  const cases: [string, RegExp][] = [
    ["goto", /line 1: expected: goto/],
    ["\nhover link x", /line 2: unknown verb "hover"/],
    ['click link "open', /line 1: unclosed quote/],
    ["use nope.query", /line 1: unknown query "nope.query"/],
    ["use q\nquery q(a):\n  press Tab", /line 1: query "q": missing a/],
    ['use q b="1"\nquery q():\n  press Tab', /line 1: query "q": unknown b/],
    ["  press Tab", /line 1: indented line outside a query block/],
    ["use q\nquery q():\n  use q", /recurses too deeply/],
  ];
  for (const [source, pattern] of cases) {
    assert.throws(() => expand(parse(source)), (e) => e instanceof ParseError && pattern.test(e.message), source);
  }
});
