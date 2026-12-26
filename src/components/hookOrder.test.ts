/**
 * Guards the one mistake that takes the whole app down rather than just looking
 * wrong: a hook declared *after* a component's early `return null`.
 *
 * A modal that renders `null` while closed calls N hooks; if a `useState` sits
 * below that return, opening it calls N+1 and React throws "Rendered more hooks
 * than during the previous render" — which the error boundary catches as a
 * crash screen. DiaryManager shipped like that and the Diaries modal simply
 * could not be opened.
 *
 * Node-env, source-as-text, so it costs nothing and runs anywhere.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const dir = fileURLToPath(new URL('.', import.meta.url));
const files = readdirSync(dir).filter(f => f.endsWith('.tsx'));

/** A top-level early return inside a component: two-space indent, no brace. */
const EARLY_RETURN = /^ {2}if \([^)]*\) return null;\s*$/;
const HOOK_CALL = /^ {2}(const|let)?\s*[[{]?[^=]*=?\s*use(State|Effect|Memo|Ref|Callback|LayoutEffect|Reducer|Context)\s*[(<]/;
/** Column-zero declaration — i.e. the component under test has ended. */
const TOP_LEVEL = /^(export )?(function|const|class) /;

describe('hooks are never declared after an early return', () => {
  it('has components to check', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  for (const file of files) {
    it(file, () => {
      const lines = readFileSync(`${dir}${file}`, 'utf8').split(/\r?\n/);
      const guard = lines.findIndex(l => EARLY_RETURN.test(l));
      if (guard < 0) return; // no early return; hook order cannot break this way

      // Stop at the next top-level declaration: a helper component further
      // down the file has its own hook order and is none of this test's
      // business (ExpensesModal declares ReportsView below its own return).
      const after = lines.slice(guard + 1);
      const nextTop = after.findIndex(l => TOP_LEVEL.test(l));
      const body = nextTop < 0 ? after : after.slice(0, nextTop);

      const offenders = body
        .map((line, i) => ({ line, no: guard + 2 + i }))
        .filter(({ line }) => HOOK_CALL.test(line))
        .map(({ line, no }) => `${no}: ${line.trim()}`);

      expect(offenders, `hook(s) below the early return on line ${guard + 1}`).toEqual([]);
    });
  }
});
