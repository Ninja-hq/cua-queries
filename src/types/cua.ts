/** The Cua Driver backend: its options and what it returns. */

import type { RunResult } from "./run.ts";

export interface PageElement {
  role: string;
  subrole: string;
  name: string;
  url: string;
}

export interface CuaResult extends RunResult {
  /** The address bar's text; the browser shows it without "https://". */
  url: string;
  title?: string;
  /** The window holding our tab, so a later call can carry on in it. */
  window: { pid: number; window_id: number } | null;
  /** True when the tab is one this run opened (and so may close). */
  openedTab?: boolean;
  /** With `snapshot`: every element of the settled page. */
  page?: PageElement[];
}

export interface CuaOptions {
  timeoutMs?: number;
  slowMoMs?: number;
  window?: CuaResult["window"];
  snapshot?: boolean;
  /** Leave the tab open when the plan ends. */
  keep?: boolean;
  /** Internal: carrying on in a tab an earlier call opened; `close` false keeps it for the next call. */
  openedTab?: boolean;
  close?: boolean;
  /** Leave the tab open when a step misses, so `cq fix` can carry on in it. */
  keepOnMiss?: boolean;
  /** Internal: act only if the tab still shows this address; otherwise report that it moved on. */
  expectUrl?: string;
  /** Called when a sign-in page is in the way; resolves true once the person is signed in. */
  onSignIn?: (url: string, window: CuaResult["window"]) => Promise<boolean>;
}
