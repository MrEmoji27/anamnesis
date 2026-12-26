/**
 * The journal is the promise that a diary reporting itself as locked has no
 * plaintext clips beside it. The only way to keep that across a crash is to
 * write down the intent first, so these tests are about resumption and about
 * surviving a file somebody else wrote.
 */
import { describe, it, expect } from 'vitest';
import { newJournal, pending, markDone, isFinished, normalizeJournal } from './videoJournal';

const files = ['a.webm', 'b.webm', 'c.webm'];
const j0 = () => newJournal('encrypt', 'work', files, 'D:/copies', new Date('2026-09-02T14:32:07Z'));

describe('the journal as a record of intent', () => {
  it('starts with everything pending and nothing done', () => {
    const j = j0();
    expect(pending(j)).toEqual(files);
    expect(isFinished(j)).toBe(false);
    expect(j.startedAt).toBe('2026-09-02T14:32:07.000Z');
  });

  it('resumes from exactly where it stopped', () => {
    let j = j0();
    j = markDone(j, 'a.webm');
    j = markDone(j, 'b.webm');
    expect(pending(j)).toEqual(['c.webm']);
    expect(isFinished(j)).toBe(false);
    j = markDone(j, 'c.webm');
    expect(pending(j)).toEqual([]);
    expect(isFinished(j)).toBe(true);
  });

  it('is idempotent, so a resumed pass that redoes a file is harmless', () => {
    let j = markDone(j0(), 'a.webm');
    j = markDone(j, 'a.webm');
    expect(j.done).toEqual(['a.webm']);
  });

  it('ignores a name that was never in the plan', () => {
    const j = markDone(j0(), 'not-in-the-plan.webm');
    expect(j.done).toEqual([]);
    expect(pending(j)).toEqual(files);
  });
});

describe('normalizeJournal', () => {
  it('accepts what writeJournal produces', () => {
    const j = markDone(j0(), 'a.webm');
    expect(normalizeJournal(JSON.parse(JSON.stringify(j)))).toEqual(j);
  });

  it('refuses anything it cannot act on rather than half-trusting it', () => {
    expect(normalizeJournal(null)).toBeNull();
    expect(normalizeJournal('{}')).toBeNull();
    expect(normalizeJournal({ version: 2, op: 'encrypt', diaryId: 'w', files: [] })).toBeNull();
    expect(normalizeJournal({ version: 1, op: 'shred', diaryId: 'w', files: [] })).toBeNull();
    expect(normalizeJournal({ version: 1, op: 'encrypt', diaryId: '', files: [] })).toBeNull();
  });

  it('drops junk out of the lists instead of failing the whole file', () => {
    const out = normalizeJournal({
      version: 1, op: 'encrypt', diaryId: 'work', startedAt: 'x',
      files: ['a.webm', 42, null, 'b.webm'], done: ['a.webm', {}], copiesDir: 7,
    });
    expect(out?.files).toEqual(['a.webm', 'b.webm']);
    expect(out?.done).toEqual(['a.webm']);
    expect(out?.copiesDir).toBe('');
  });

  it('survives __proto__ in a file list', () => {
    const out = normalizeJournal(JSON.parse(
      '{"version":1,"op":"encrypt","diaryId":"w","files":["__proto__"],"done":[]}',
    ));
    expect(out?.files).toEqual(['__proto__']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
