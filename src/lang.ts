/**
 * The cq language: a line-based plan an agent writes once and a runtime executes.
 *
 *     goto "https://example.com"
 *     click link "Issues"
 *     fill searchbox "Search" with "is:open"
 *     press Enter
 *     expect url ~ "/issues"
 *     read row -> issues
 *     use github.repo.open owner="trycua" repo="cua"
 *
 *     query github.repo.open(owner, repo):
 *       goto "https://github.com/{owner}/{repo}"
 *       expect url ~ "github.com/{owner}/{repo}"
 *
 * Selectors are an accessibility role plus an accessible name. `use` calls a
 * named query, which is how generated app maps plug in.
 */

export type Action =
  | { verb: "goto"; url: string }
  | { verb: "click"; role: string; name: string }
  | { verb: "fill"; role: string; name: string; text: string }
  | { verb: "press"; key: string }
  | { verb: "read"; role: string; name: string | null; into: string }
  | { verb: "expect"; what: "url" | "title"; contains: string }
  | { verb: "expect"; what: "element"; role: string; name: string }
  | { verb: "use"; query: string; args: Record<string, string> };

export type Step = Action & { line: number; src: string };

export interface Query {
  name: string;
  params: string[];
  steps: Step[];
}

export interface Program {
  steps: Step[];
  queries: Map<string, Query>;
}

export class ParseError extends Error {
  line: number;
  constructor(message: string, line = 0) {
    super(line ? `line ${line}: ${message}` : message);
    this.name = "ParseError";
    this.line = line;
  }
}

const VERBS = ["goto", "click", "fill", "press", "read", "expect", "use"];
const QUERY_RE = /^query\s+([A-Za-z_][\w.]*)\s*\(([^)]*)\)\s*:\s*(#.*)?$/;
const NAME_RE = /^[A-Za-z_]\w*$/;
const MAX_DEPTH = 20;

/** Quote a string so the parser reads it back as one token. */
export function quote(s: string): string {
  const flat = s.split(/\s+/).filter(Boolean).join(" ");
  return `"${flat.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Shell-style tokens: whitespace separated, quotes group, `#` starts a comment. */
function tokenize(line: string, lineno: number): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] === " " || line[i] === "\t") {
      i++;
      continue;
    }
    if (line[i] === "#") break;
    let tok = "";
    while (i < line.length && line[i] !== " " && line[i] !== "\t") {
      const q = line[i];
      if (q !== '"' && q !== "'") {
        tok += line[i++];
        continue;
      }
      i++;
      let closed = false;
      while (i < line.length) {
        const next = line[i + 1];
        if (q === '"' && line[i] === "\\" && (next === '"' || next === "\\")) {
          tok += next;
          i += 2;
        } else if (line[i] === q) {
          closed = true;
          i++;
          break;
        } else {
          tok += line[i++];
        }
      }
      if (!closed) throw new ParseError("unclosed quote", lineno);
    }
    out.push(tok);
  }
  return out;
}

function parseAction(tokens: string[], line: number): Action {
  const [verb, ...rest] = tokens;
  const bad = (usage: string) => new ParseError(`expected: ${usage}`, line);

  switch (verb) {
    case "goto":
      if (rest.length !== 1) throw bad('goto "<url>"');
      return { verb, url: rest[0] };
    case "click":
      if (rest.length !== 2) throw bad('click <role> "<name>"');
      return { verb, role: rest[0], name: rest[1] };
    case "fill":
      if (rest.length !== 4 || rest[2] !== "with") throw bad('fill <role> "<name>" with "<text>"');
      return { verb, role: rest[0], name: rest[1], text: rest[3] };
    case "press":
      if (rest.length !== 1) throw bad("press <key>");
      return { verb, key: rest[0] };
    case "read": {
      const into = rest.at(-1) ?? "";
      if ((rest.length !== 3 && rest.length !== 4) || rest.at(-2) !== "->" || !NAME_RE.test(into)) {
        throw bad('read <role> ["<name>"] -> <variable>');
      }
      return { verb, role: rest[0], name: rest.length === 4 ? rest[1] : null, into };
    }
    case "expect":
      if (rest.length === 3 && rest[1] === "~") {
        if (rest[0] !== "url" && rest[0] !== "title") throw bad('expect url|title ~ "<substring>"');
        return { verb, what: rest[0], contains: rest[2] };
      }
      if (rest.length === 2) return { verb, what: "element", role: rest[0], name: rest[1] };
      throw bad('expect url|title ~ "<substring>"  or  expect <role> "<name>"');
    case "use": {
      const usage = 'use <query.name> [param="value" ...]';
      if (rest.length === 0) throw bad(usage);
      const args: Record<string, string> = {};
      for (const tok of rest.slice(1)) {
        const eq = tok.indexOf("=");
        if (eq < 1 || !NAME_RE.test(tok.slice(0, eq))) throw bad(usage);
        args[tok.slice(0, eq)] = tok.slice(eq + 1);
      }
      return { verb, query: rest[0], args };
    }
    default:
      throw new ParseError(`unknown verb "${verb}" (known: ${VERBS.join(", ")})`, line);
  }
}

export function parse(source: string): Program {
  const program: Program = { steps: [], queries: new Map() };
  let current: Query | null = null;

  source.split(/\r?\n/).forEach((raw, index) => {
    const lineno = index + 1;
    const tokens = tokenize(raw, lineno);
    if (tokens.length === 0) return;

    const indented = raw[0] === " " || raw[0] === "\t";
    if (!indented) {
      current = null;
      if (tokens[0] === "query") {
        const m = QUERY_RE.exec(raw);
        if (!m) throw new ParseError("expected: query <name>(<params>):", lineno);
        const params = m[2].split(",").map((p) => p.trim()).filter(Boolean);
        for (const p of params) {
          if (!NAME_RE.test(p)) throw new ParseError(`bad parameter name "${p}"`, lineno);
        }
        if (program.queries.has(m[1])) throw new ParseError(`query "${m[1]}" defined twice`, lineno);
        current = { name: m[1], params, steps: [] };
        program.queries.set(m[1], current);
        return;
      }
    } else if (current === null) {
      throw new ParseError("indented line outside a query block", lineno);
    }

    const step: Step = { ...parseAction(tokens, lineno), line: lineno, src: raw.trim() };
    (current ? current.steps : program.steps).push(step);
  });
  return program;
}

function interpolate<T>(value: T, env: Record<string, string>): T {
  if (typeof value === "string") {
    return value.replace(/\{(\w+)\}/g, (whole, key) => (key in env ? env[key] : whole)) as T;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, interpolate(v, env)])) as T;
  }
  return value;
}

/** Inline every `use` so the runtime gets a flat list of primitive steps. */
export function expand(program: Program, library: Map<string, Query> = new Map()): Step[] {
  const queries = new Map([...library, ...program.queries]);

  const run = (steps: Step[], env: Record<string, string>, depth: number, origin: Step | null, via = ""): Step[] => {
    const out: Step[] = [];
    for (const raw of steps) {
      // Inlined steps keep the line the agent wrote, and say which query they came from.
      const at = origin ?? raw;
      const filled = interpolate(raw, env);
      const step = { ...filled, line: at.line, src: via ? `${via}: ${filled.src}` : filled.src };
      if (step.verb !== "use") {
        out.push(step);
        continue;
      }
      const q = queries.get(step.query);
      if (!q) throw new ParseError(`unknown query "${step.query}"`, at.line);
      if (depth >= MAX_DEPTH) throw new ParseError(`query "${q.name}" recurses too deeply`, at.line);
      const missing = q.params.filter((p) => !(p in step.args));
      const extra = Object.keys(step.args).filter((k) => !q.params.includes(k));
      if (missing.length || extra.length) {
        const problem = missing.length ? `missing ${missing.join(", ")}` : `unknown ${extra.join(", ")}`;
        throw new ParseError(`query "${q.name}": ${problem} (takes: ${q.params.join(", ") || "nothing"})`, at.line);
      }
      out.push(...run(q.steps, step.args, depth + 1, at, q.name));
    }
    return out;
  };

  return run(program.steps, {}, 0, null);
}
