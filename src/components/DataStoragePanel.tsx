// ─────────────────────────────────────────────────────────────────────────────
// v0.8.9 — Settings → Security → "Where your data lives".
//
// The panel's job is honesty, not reassurance. Every line below was checked
// against the code rather than against what the app would like to be true:
//
//   - entry text is written to SQLite plaintext; encryptEntryFields exists in
//     diaryEncryption.ts and nothing calls it, so a password protects nothing
//     in the entry table;
//   - wallpapers and fonts are NEVER encrypted, by design (mediaStorage says
//     so: they are app chrome shared across diaries, with no key to use);
//   - todos and expenses are SQLite tables on desktop — localStorage is only
//     the browser-dev fallback;
//   - a voice note's audio is in IndexedDB, but its transcript is a plaintext
//     column in SQLite, password or not.
//
// The encryption state is derived per diary from hasEncryption(), never
// claimed. Which diary the reader is looking at is stated up front. Nothing
// here promises a future state: the panel describes today.
//
// STORAGE_KEYS is the panel's contract with itself. The staleness test
// (DataStoragePanel.keys.test.ts) scans src/services/ for localStorage keys
// and fails when one appears here without a row that names it — a panel that
// quietly goes out of date is worse than none.
// ─────────────────────────────────────────────────────────────────────────────

import { diaryService } from '../services/diaryService';
import { hasEncryption } from '../services/diaryEncryption';
import { settingsService } from '../services/settingsService';

/**
 * Every localStorage key or key prefix the app reads or writes, and what it
 * holds. Keyed by the literal as it appears in src/services/ (prefix forms
 * like 'anamnesis.data.' cover the dynamic <diaryId> suffixes).
 */
export const STORAGE_KEYS: Record<string, string> = {
  'anamnesis.diaries': 'diary list + wrapped password keys',
  'anamnesis.data.': 'entry & voice-note data, plain JSON (browser-dev path)',
  'anamnesis_migrated': 'one-time localStorage → SQLite migration flag',
  'anamnesis.settings': 'app settings, plain JSON (credential fields stripped)',
  'anamnesis.theme': 'active theme id',
  'anamnesis.settingsPlace': 'which Settings tab was open and how far each was scrolled',
  'anamnesis.customThemes': 'custom themes',
  'anamnesis.looks': 'saved Looks',
  'anamnesis.diaryLooks': 'per-diary Look overrides',
  'anamnesis.notifications': 'reminder history, reminder text included',
  'anamnesis.autoBackup': 'auto-backup config (folder, schedule, last run)',
  'anamnesis.videoCopies': 'video copies folder config',
  'anamnesis.unlockCooldown': 'unlock rate-limit state',
  'anamnesis.todos.v2.': 'todos, plain JSON (browser-dev fallback)',
  'anamnesis.todo.': 'legacy todos, imported once then deleted',
  'anamnesis.expenses.': 'expenses, plain JSON (browser-dev fallback)',
  'anamnesis.expense-budgets.': 'expense budgets (browser-dev fallback)',
  'anamnesis.expense-recurring.': 'recurring expenses (browser-dev fallback)',
  'anamnesis.names.': 'names for @mentions, plain JSON (browser-dev fallback)',
  'chronicle.v2': 'legacy entry data, read once for migration',
  'chronicle.settings': 'legacy settings, read once',
  'chronicle.dualEntry': 'legacy flag, read once',
  'chronicle.theme': 'legacy theme, read once',
};

type Row = {
  data: string;
  where: string;
  state: string;
  /** The uncomfortable lines. Rendered in the danger colour so they cannot be
   *  skimmed past; the panel's job is that a glance answers the question. */
  bad?: boolean;
  note?: string;
};

export function DataStoragePanel() {
  const diary = diaryService.getActive();
  const locked = hasEncryption(diary.id);

  const videoEncrypt = (() => {
    try { return settingsService.load().videoEncrypt !== false; }
    catch { return true; }
  })();

  const videoState = !locked
    ? 'Not encrypted — no password, so a clip is an ordinary .webm'
    : videoEncrypt
      ? 'Encrypted with this diary’s key, as a .webm.enc file'
      : 'Password set, but clips are kept plain (the “encrypt videos” setting is off)';

  const rows: Row[] = [
    {
      data: 'Entry text & tags',
      where: 'SQLite — anamnesis.db, the entry table (browser dev: anamnesis.data.<diaryId> in localStorage)',
      state: locked
        ? 'Encrypted with this diary’s key — one sealed payload per entry'
        : 'Not encrypted — this diary has no password',
      bad: !locked,
      note: locked
        ? 'title, content, content_text, content_md_backup, tags, mood and summary go into a single AES-256-GCM payload, and their plain columns are emptied. What stays readable without the key: the date, the created and updated times, the word count, the bookmark, and the entry’s emoji and cover. Entries written before this version stay plain until the encryption pass reaches them — the pass reports how many are left.'
        : 'title, content, content_text, content_md_backup, tags, mood and summary are written as the plain text you typed. Set a password and they are sealed.',
    },
    {
      data: 'Images in entries',
      where: 'IndexedDB — anamnesis-media, the media store',
      state: locked
        ? 'Encrypted with this diary’s key — while the key is in memory'
        : 'Not encrypted — this diary has no key',
      note: 'a write needs the key in memory (the diary unlocked). Without it the write is now refused rather than quietly stored plain, so a picture can never land in the clear in a diary you have given a password. The record around a blob — which entry, when, how big — is never encrypted.',
    },
    {
      data: 'Voice notes & transcripts',
      where: 'IndexedDB — anamnesis-media, the audio store (the sound) · SQLite — anamnesis.db, the audio_note table (the transcript)',
      state: locked
        ? 'Audio and transcript both encrypted with this diary’s key'
        : 'Not encrypted — no key',
      bad: !locked,
      note: locked
        ? 'the transcript, its timed segments and the note’s name are sealed into one payload on the row; what stays readable is which entry the note belongs to, how long it runs, and when it was made. Notes recorded before this version stay plain until the encryption pass reaches them.'
        : 'the transcript written by the speech-to-text step is stored as the plain text it recognised; the same applies to the audio itself.',
    },
    {
      // v0.9.0 - the people, places and topics that "@" mentions point at.
      data: 'Names (people & places)',
      where: 'SQLite — anamnesis.db, the diary_name table (browser dev: anamnesis.names.<diaryId> in localStorage)',
      state: locked
        ? 'Encrypted with this diary’s key'
        : 'Not encrypted, because this diary has no password',
      bad: !locked,
      note: locked
        ? 'what a name is called, its kind and what it was merged into are sealed into one payload on the row. What stays readable is how many names there are and when each was made and last changed. Which days mention which name is never stored at all.'
        : 'names are stored as the plain text you typed, like the entries that mention them.',
    },
    {
      data: 'Video recordings',
      where: 'Files on this computer — <app data dir>\\videos\\<diaryId>\\ · browser dev: IndexedDB',
      state: videoState,
      note: 'filenames, sizes and dates stay readable. An interrupted encryption pass leaves the remaining clips plain until it finishes.',
    },
    {
      data: 'Wallpapers & fonts',
      where: 'IndexedDB — anamnesis-media, the backgrounds and fonts stores',
      state: 'Never encrypted — by design, and despite any diary password',
      bad: true,
      note: 'they are app chrome, chosen once in Settings and shared across every diary, so there is no per-diary key to use.',
    },
    {
      data: 'Todos & reminders',
      where: 'SQLite — anamnesis.db, the todo table (browser dev: anamnesis.todos.v2.<diaryId> in localStorage)',
      state: 'Not encrypted',
      bad: true,
      // v0.9.0 - a reminder left for a day is a row in the same table.
      note: 'planner tasks, goals and the reminders you leave for a day are stored as the plain text you typed, whether or not the diary has a password.',
    },
    {
      data: 'Expenses',
      where: 'SQLite — anamnesis.db, the expense, expense_budget and expense_recurring tables (browser dev: anamnesis.expenses.* in localStorage)',
      state: 'Not encrypted',
      bad: true,
    },
    {
      data: 'Diary list & keys',
      where: 'localStorage — anamnesis.diaries, mirrored into SQLite — anamnesis.db, the diary table',
      state: 'The list is plain JSON: names, colours, dates, password verifiers, and the plaintext of your security questions (only their answers are hashed). The data key itself is wrapped (AES-256-GCM under a key derived from your password) and is unwrapped only in memory while unlocked.',
      note: 'removing a password throws the wrapped key away — media encrypted under it becomes unreadable.',
    },
    {
      data: 'Settings, Looks & themes',
      where: 'localStorage — anamnesis.settings, anamnesis.theme, anamnesis.customThemes, anamnesis.looks, anamnesis.diaryLooks',
      state: 'Not encrypted',
      note: 'credential-like fields are stripped before saving, and API keys never leave memory.',
    },
    {
      data: 'Reminder history & app state',
      where: 'localStorage — anamnesis.notifications (reminder text included), anamnesis.autoBackup, anamnesis.videoCopies, anamnesis.unlockCooldown, anamnesis.settingsPlace, anamnesis_migrated; legacy chronicle.* keys are read once for migration',
      state: 'Not encrypted',
      note: 'anamnesis.settingsPlace is the Settings tab you last had open and how far you had scrolled it — no diary content, but it does say which panel you were reading.',
    },
  ];

  return (
    <details className="settings-disclose">
      {/*
        v0.8.9 - collapsed by default.

        The list is fourteen rows of where-and-whether, which is the right
        amount of detail to HAVE and the wrong amount to meet head-on every
        time you open Security. The summary line carries the one sentence that
        answers the question most people are actually asking, and the rest is
        one click away.
      */}
      <summary className="settings-disclose__summary">
        <span className="settings-section-title">Where your data lives</span>
        <small>
          {locked
            ? `${diary.name} has a password. Its entries, transcripts and media are encrypted with the diary’s key.`
            : `${diary.name} has no password, so nothing at all is encrypted.`}
        </small>
      </summary>

      <p className="settings-note">
        Everything below is about the diary you are looking at &mdash; {diary.name}.
        {' '}
        {locked
          ? 'Rows written before this version stay in the clear until the encryption pass reaches them.'
          : 'Set a password and the entry, transcript and media rows below change.'}
      </p>

      <div className="storage-health__rows" style={{ marginTop: 10 }}>
        {rows.map(r => (
          <div className="storage-health__row" key={r.data}>
            <span className="storage-health__label">{r.data}</span>
            <span className="storage-health__value">
              <span style={{ display: 'block', overflowWrap: 'anywhere' }}>{r.where}</span>
              <span
                style={{
                  display: 'block',
                  fontWeight: 600,
                  color: r.bad ? 'var(--danger)' : 'var(--ink-muted)',
                }}
              >
                {r.state}
              </span>
              {r.note && (
                <span style={{ display: 'block', fontSize: 11, color: 'var(--ink-faint)' }}>
                  {r.note}
                </span>
              )}
            </span>
          </div>
        ))}
      </div>

      <p className="settings-note">
        Encryption hides the bytes, not the pattern: names, counts, sizes and
        dates stay readable wherever they are &mdash; including the .enc filenames
        sitting in the videos folder on disk.
      </p>
    </details>
  );
}
