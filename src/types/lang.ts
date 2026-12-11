/** The cq language: what a parsed plan is made of. */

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
