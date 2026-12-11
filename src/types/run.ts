/** What running a plan reports, whichever backend ran it. */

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
  error?: { line: number; step: string; reason: string; candidates: string[]; url: string };
}
