/** What running a plan reports, whichever backend ran it. */

import type { StepOrigin } from "./lang.ts";

export interface StepReport {
  line: number;
  text: string;
  ms: number;
  ok: boolean;
}

export interface RunResult {
  ok: boolean;
  ms: number;
  steps: StepReport[];
  vars: Record<string, string[]>;
  /** Present when a step failed: enough for an agent to repair the plan. */
  error?: { line: number; step: string; reason: string; candidates: string[]; url: string; from?: StepOrigin };
  /** After a miss in your own browser: the tab was left open, and this says how to carry on in it. */
  next?: string;
  /** Map files that a proven fix was written into. */
  saved?: string[];
  /** Why a fix that worked was not written into its map. */
  unsaved?: string;
}
