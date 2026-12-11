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

/** Where a step inlined from a saved query was written, so a miss can name the line to repair. */
export interface StepOrigin {
  query: string;
  /** The map file that defines the query; absent for a query written in the plan itself. */
  file?: string;
  line: number;
  /** The line as written, with its `{param}` placeholders. */
  src: string;
  /** The values the query was called with. */
  args: Record<string, string>;
}

export type Step = Action & { line: number; src: string; from?: StepOrigin };

export interface Query {
  name: string;
  params: string[];
  steps: Step[];
  /** The map file it was loaded from. */
  file?: string;
}

export interface Program {
  steps: Step[];
  queries: Map<string, Query>;
}
