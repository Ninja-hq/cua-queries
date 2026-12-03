# Parked work

## Self-repair loop (parked 2026-12-03, nothing implemented yet)

Goal: when a step misses, ask a model for a replacement, keep going in the same
browser session, and save the fix so the next run needs no model.

Design worked out so far:

- **Loop.** On a miss, send the model the failing step, the miss report (reason,
  candidates, URL) and a compact snapshot of the page's interactive
  accessibility nodes. It returns replacement cq lines. Swap them in for the
  failed step and resume from there; do not restart the browser.
- **Patch the template, not the instance.** A step inside a query fails with its
  parameters already filled in. Give the model the original line with
  `{param}` placeholders plus the bound values, so the returned lines can be
  saved straight back into the map.
- **Track definition sites.** `Step` needs the file and line where the primitive
  was written (today it only keeps the call-site line), so a fix can be written
  to the right map file.
- **Guard the patch in code.** Page text is untrusted and reaches the model, so
  a page could try to steer the fix. A patch may not add `goto`, may not change
  the text a `fill` types, and may not change the variable a `read` writes.
- **Only save validated fixes.** Write a patch back to disk only when the whole
  run then succeeds. The later `expect` steps are what prove the fix was right.
- **Limits.** One repair per original step, three per run.
- **Model call.** Official `@anthropic-ai/sdk`, loaded only when `--repair` is
  passed so the core stays dependency-free. Structured output for the
  replacement lines. Planned flags: `--repair`, `--save`, `--model`.
- **Testing.** A fake repairer for the unit tests; the local test site with a
  renamed button for an end-to-end case.
