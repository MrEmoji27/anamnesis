/**
 * v0.8.9 — the privacy panel must not go stale silently.
 *
 * Every localStorage key the app reads or writes is named in the panel's
 * STORAGE_KEYS map. If a service introduces a new key and nobody adds a row,
 * the panel starts describing yesterday. This test scans src/services/ source
 * as text and fails on any localStorage literal it cannot find in the map —
 * the same source-as-text approach as hookOrder.test.ts, so it costs nothing
 * and runs anywhere.
 *
 * Exceptions are listed explicitly rather than guessed: keys whose contents
 * the panel deliberately does not name because they carry no user data worth a
 * row (one-time migration flags, rate-limit state configured under a
 * documented row). When a new key is real, add it to STORAGE_KEYS; when it is
 * not, add it here with a reason.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '../components/DataStoragePanel';

const dir = fileURLToPath(new URL('.', import.meta.url));

/** Every non-test .ts file in src/services/, recursively (workers included). */
function serviceFiles(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) out.push(p);
    }
  };
  walk(dir);
  return out;
}

/**
 * Keys this test deliberately does not require a panel row for.
 *
 * - anamnesis_migrated / chronicle.* — one-time migration flags, read a few
 *   times and then never again; a row would describe data no longer written.
 * - anamnesis.look — the format tag inside exported .look files, not a
 *   localStorage key (never reaches localStorage directly).
 * - anamnesis:todos-changed / anamnesis:expenses-changed — CustomEvent names,
 *   not storage keys.
 */
const ALLOWED = new Set([
  'anamnesis_migrated',
  'anamnesis.look',
  'anamnesis:todos-changed',
  'anamnesis:expenses-changed',
  'chronicle.settings',
  'chronicle.dualEntry',
  'chronicle.theme',
  'chronicle.v2',
]);

const KEY_RE = /localStorage\.(?:getItem|setItem|removeItem)\(\s*(["'`])([^"'`]+)\1/;
const CONST_RE = /\b(?:const|let|var)\s+[A-Z_]+\s*=\s*(["'`])([^"'`]+)\1/;

/** Normalise a literal: template parts become the static prefix, so
 *  `anamnesis.data.${id}` reads as `anamnesis.data.`. */
function normalise(k: string): string {
  return k.replace(/\$\{[^}]*\}/g, '');
}

/** All literal keys (and prefix constants) that reach localStorage. */
function foundKeys(): Map<string, string> {
  const keys = new Map<string, string>();
  const add = (file: string, line: number, raw: string) => {
    const key = normalise(raw);
    if (key.startsWith('anamnesis.') || key.startsWith('chronicle.')) {
      if (!keys.has(key)) keys.set(key, `${basename(file)} (${line + 1})`);
    }
  };
  for (const file of serviceFiles()) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    for (const [i, line] of lines.entries()) {
      const m = KEY_RE.exec(line);
      if (m) add(file, i, m[2]);
      const c = CONST_RE.exec(line);
      if (c) add(file, i, c[2]);
    }
  }
  return keys;
}

describe('DataStoragePanel covers every localStorage key', () => {
  it('finds the known keys', () => {
    const keys = foundKeys();
    expect(keys.size).toBeGreaterThan(15);
    expect(keys.has('anamnesis.diaries')).toBe(true);
    expect(keys.has('anamnesis.data.')).toBe(true);
  });

  it('every key is either a panel row or explicitly allowed', () => {
    const missing = [...foundKeys().entries()]
      .filter(([key]) => !(key in STORAGE_KEYS) && !ALLOWED.has(key))
      .map(([key, where]) => `${key} (${where})`);
    expect(missing, `new localStorage key(s) with no panel row:\n${missing.join('\n')}`).toEqual([]);
  });
});
