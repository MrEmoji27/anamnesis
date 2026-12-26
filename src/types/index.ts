import type { EntryDocument } from '../document/model';
import type { WrappedDataKey } from '../services/encryptionService';

export type Entry = {
  id: string;
  date: string;
  title: string;
  content: string;
  tags: string[];
  bookmarked: boolean;
  createdAt: string;
  updatedAt: string;
  wordCount?: number | null;
  mood?: string | null;
  summary?: string | null;
  embedding?: number[] | null;
  /** Block document (v0.7.0). Null/absent = legacy content-only entry. */
  document?: EntryDocument | null;
  /** v0.7.4 — format of `content`. 'md' = legacy markdown, 'html' = rich (TipTap).
   *  Absent is treated as 'md' for backward compatibility. */
  documentFormat?: 'md' | 'html' | null;
  /** v0.7.4 — cached plain text (tags stripped) for search / AI indexing. */
  contentText?: string | null;
  /** v0.7.4 — original markdown retained when an entry is migrated to HTML. */
  contentMdBackup?: string | null;
  /** v0.7.6 — page identity: an emoji icon and a cover image (a media id from
   *  this entry's media). Both nullable/additive. */
  icon?: string | null;
  coverMediaId?: string | null;
  /** Video entries experiment (Labs, migration v8): 'video' renders a player
   *  instead of the editor; the video is the entry's media item. Absent/null =
   *  'text' for back-compat. */
  kind?: 'text' | 'video' | null;
  /** v0.8.9 - this row is sealed and could not be opened with the key in hand.
   *  Its text fields are empty because the ciphertext stayed shut, NOT because
   *  the entry is empty. Never write a locked entry back: doing so replaces the
   *  ciphertext with the blank the UI was shown. Set only by `openEntryRow`. */
  locked?: boolean;
};

export type AudioNote = {
  id: string;
  entryId: string;
  name: string;
  audioUrl: string;
  duration: number;
  createdAt: string;
  transcript?: string | null;
  segments?: { start: number; end: number; text: string }[] | null;
  /** v0.8.9 - sealed and unopenable with the key in hand. See `Entry.locked`. */
  locked?: boolean;
};

export type MediaWrapMode = 'wrap' | 'push' | 'break' | 'overlay';
export type LayoutMode = 'freeform' | 'magazine' | 'classic';

export type MediaItem = {
  id: string;
  entryId: string;
  type: 'image' | 'video' | 'gif';
  /** Display URL. v0.7.7: a session `blob:` object URL for blob-backed records,
   *  or a legacy `data:` URL. Persisted records store `''` here when `blob` is set
   *  (object URLs are session-only); `mediaStorage` rehydrates it on read. */
  dataUrl: string;
  /** v0.7.7 — canonical bytes. New media is stored as a Blob (memory-cheap object
   *  URLs for display); legacy records have only `dataUrl`. Stripped from the
   *  portable shape returned by `getAll()` (exports/backups get `data:` URLs). */
  blob?: Blob;
  caption: string;
  width: number;
  height: number;
  createdAt: string;
  posX?: number;            // 0–100, % of container width
  posY?: number;            // px offset from content top
  layoutWidth?: number;     // display width as % of container (default: 45)
  wrapMode?: MediaWrapMode;
  zIndex?: number;
  anchorCharOffset?: number;   // char index in stripped text nearest to posY at placement time
  /** v0.7.10 — encryption at rest: IV used to encrypt the blob. Present when diary has encryption enabled. */
  iv?: string;
  /** v0.7.10 — encryption at rest: original MIME type before encryption. */
  originalType?: string;
  /** v0.8.7 — video lives on disk. The filename inside the diary's video
   *  folder. When present, `blob` is absent and the bytes are in a file. */
  videoFile?: string;
  /** v0.8.7 — which diary's folder `videoFile` is in. Media records key by
   *  entryId, which does not say which diary that entry belongs to, so the
   *  writer records it rather than making every reader guess. */
  videoDiaryId?: string;
  /** v0.8.7 — bytes on disk. A backup decides whether it can carry a clip from
   *  this rather than by reading the file to find out. */
  fileSize?: number;
  /** v0.8.7 — clip length in seconds, for the storage panel and for naming a
   *  clip a backup could not carry. */
  duration?: number;
};

export type Diary = {
  id: string;
  name: string;
  color: string;
  /** v0.8.0 - a picture for the diary badge, as a small data URL. Absent means
   *  the badge draws the name's initials instead. */
  icon?: string | null;
  passwordHash?: string | null;
  /** PBKDF2 verifier for the recovery key (0.7.1). Null = no recovery key set. */
  recoveryVerifier?: string | null;
  /** JSON-encoded security Q&A verifiers (0.7.1). Null = not configured. */
  securityQuestions?: string | null;
  /** Encrypted data key (envelope encryption). Present when diary has a password and encryption-at-rest is enabled. */
  wrappedDataKey?: WrappedDataKey | null;
  /** v0.8.6 - the same DEK as wrappedDataKey, wrapped under a KEK derived from
   *  the recovery key. Absent on diaries created before 0.8.6; those gain it at
   *  their next password unlock, which is the only moment the DEK is in hand. */
  recoveryWrappedDataKey?: WrappedDataKey | null;
  createdAt: string;
  updatedAt: string;
};

export type TodoPriority = 'low' | 'medium' | 'high';
/** 'reminder' (0.9.0): a note for a day, not a planner task. `dueAt` holds its day. */
export type TodoKind = 'task' | 'goal' | 'reminder';

/** Planner task or goal (0.7.1 — stored in SQLite, rides in backups). */
export type Todo = {
  id: string;
  diaryId: string;
  text: string;
  completed: boolean;
  priority: TodoPriority;
  kind: TodoKind;
  category: string | null;       // tasks: personal | work | …
  dueAt: string | null;          // goals: target date (ISO)
  progress: number | null;       // goals: 0–100
  reminderAt: string | null;
  reminderNotified: boolean;
  createdAt: string;
  completedAt: string | null;
};

// ── Expense tracker (0.7.9) — stored in SQLite, rides in backups ───────────

/** A single logged expense or income entry. `amount` is a positive number in
 *  currency units (display-rounded); direction is carried by the `kind` field. */
export type Expense = {
  id: string;
  diaryId: string;
  amount: number;
  category: string;
  note: string;
  date: string;               // YYYY-MM-DD
  kind: 'expense' | 'income'; // 'expense' = money out, 'income' = money in
  recurringId: string | null; // set when auto-created from a recurring expense
  createdAt: string;
};

/** Monthly spending limit for one category (one row per diary+category). */
export type ExpenseBudget = {
  diaryId: string;
  category: string;
  monthlyLimit: number;
};

/** Template that auto-logs an expense once a month on `dayOfMonth`. */
export type RecurringExpense = {
  id: string;
  diaryId: string;
  amount: number;
  category: string;
  note: string;
  dayOfMonth: number;         // 1–28 (kept ≤28 so every month has the day)
  active: boolean;
  lastApplied: string | null; // 'YYYY-MM' of the last month it was logged
  createdAt: string;
};

export type SearchResult = Entry & {
  matchType: 'title' | 'content' | 'tag';
  snippet?: string;
};

export type StorageSnapshot = {
  version: 4;
  entries: Entry[];
  audioNotes: AudioNote[];
};

export type DiaryListData = {
  version: 1;
  diaries: Diary[];
  activeDiaryId: string;
};

export type VizMode = 'bars' | 'bricks' | 'columns' | 'wave' | 'scatter' | 'flame' | 'pulse' | 'none';
export type VizColorScheme = 'theme' | 'green' | 'amber' | 'cyber' | 'cotton' | 'mono';


/** v0.9.0 - what a name in the diary stands for. */
export type NameKind = 'person' | 'place' | 'topic';

/** v0.9.0 - a person, place or topic that entries mention with "@". */
export type DiaryName = {
  id: string;
  diaryId: string;
  label: string;
  kind: NameKind;
  /** Set once this name is merged into another: its mentions mean that one. */
  mergedInto: string | null;
  createdAt: string;
  updatedAt: string;
  /** Sealed, and the key is not in memory. Shown as nothing, never written back. */
  locked?: boolean;
};
