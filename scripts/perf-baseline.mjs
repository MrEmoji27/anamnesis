#!/usr/bin/env node
// v0.7.0 — perf baseline for a 1,000-entry diary.
// Measures the headless hot paths: SQLite snapshot load + row mapping, and the
// current per-keystroke full-scan search. Render-per-keystroke and cold-start
// numbers require the running app (React Profiler / stopwatch).
//
// Usage: node scripts/perf-baseline.mjs [entryCount]

import { DatabaseSync } from 'node:sqlite';

const N = Number(process.argv[2] ?? 1000);
const WORDS = ('today walk rain coffee work dream friend music book idea travel home night morning ' +
  'happy tired excited quiet storm garden letter photo memory street river autumn spring').split(' ');

const rand = (() => { let s = 42; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32; })();
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const sentence = (n) => Array.from({ length: n }, () => pick(WORDS)).join(' ');

// ── seed ─────────────────────────────────────────────────────────────────────
const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE entry (
  id TEXT PRIMARY KEY, diary_id TEXT NOT NULL, date TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]', bookmarked INTEGER NOT NULL DEFAULT 0,
  word_count INTEGER, mood TEXT, summary TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(diary_id, date));
  CREATE INDEX idx_entry_diary_date ON entry(diary_id, date);`);

const insert = db.prepare('INSERT INTO entry VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
const day0 = Date.UTC(2023, 0, 1);
for (let i = 0; i < N; i++) {
  const date = new Date(day0 + i * 86_400_000).toISOString().slice(0, 10);
  const words = 150 + Math.floor(rand() * 350); // 150–500 words/entry
  insert.run(`e${i}`, 'default', date, sentence(4), sentence(words),
    JSON.stringify([pick(WORDS), pick(WORDS)]), i % 7 === 0 ? 1 : 0,
    words, null, null, new Date().toISOString(), new Date().toISOString());
}

const bench = (label, fn, iters = 20) => {
  fn(); // warmup
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) fn();
  const ms = (performance.now() - t0) / iters;
  console.log(`${label.padEnd(46)} ${ms.toFixed(2).padStart(8)} ms`);
  return ms;
};

console.log(`\nPerf baseline — ${N} entries (avg of 20 runs)\n${'─'.repeat(60)}`);

// 1. Snapshot load (SELECT * ORDER BY date DESC) + JS row mapping, as in db.ts
bench('loadSnapshot: SELECT + rowToEntry mapping', () => {
  const rows = db.prepare("SELECT * FROM entry WHERE diary_id = 'default' ORDER BY date DESC").all();
  rows.map((r) => ({ ...r, tags: JSON.parse(r.tags), bookmarked: r.bookmarked === 1 }));
});

// 2. Current search: full scan of title/tags/content per keystroke (SearchPanel)
const entries = db.prepare("SELECT * FROM entry").all()
  .map((r) => ({ ...r, tags: JSON.parse(r.tags) }));
for (const q of ['rain', 'coffee morning', 'zzz-no-match']) {
  bench(`search full-scan: "${q}"`, () => {
    const needle = q.toLowerCase();
    entries.filter((e) =>
      e.title.toLowerCase().includes(needle) ||
      e.tags.some((t) => t.toLowerCase().includes(needle)) ||
      e.content.toLowerCase().includes(needle));
  });
}

// 3. JSON serialize of the full diary (backup hot path)
bench('backup: JSON.stringify full diary', () => JSON.stringify(entries));

const bytes = db.prepare("SELECT SUM(LENGTH(content)) AS b FROM entry").get().b;
console.log(`${'─'.repeat(60)}\ncontent volume: ${(bytes / 1e6).toFixed(1)} MB across ${N} entries`);
