/**
 * v0.8.9 — which diary owns a piece of media.
 *
 * ## Why this exists
 *
 * The answer used to be a guess. `mediaStorage.getForEntry` walked the diary
 * list, took the key of the *first* unlocked encrypted diary it found, and
 * decrypted with that — whatever diary the media actually belonged to:
 *
 *     for (const diary of diaries) {
 *       if (hasEncryption(diary.id)) {
 *         const key = await getDataKey(diary.id);
 *         if (key) { dek = key; break; }   // first unlocked wins
 *       }
 *     }
 *
 * With two encrypted diaries unlocked, diary B's images were decrypted with
 * diary A's key. AES-GCM authentication failed, the error was caught and
 * logged, and the picture came back unreadable. The same guess is why removing
 * a password could leave media permanently undecryptable: nothing could say
 * which key had encrypted it.
 *
 * ## The mapping was never missing
 *
 * `entry` carries `diary_id`, and `id` is its primary key. One indexed lookup
 * answers the question exactly. The comment in diaryService that called this a
 * blocker — "records key by entryId, which does not say which diary an entry
 * is in" — was reading the IndexedDB record and forgetting that SQLite already
 * holds the other half of the join.
 *
 * ## Rules
 *
 * - A file-backed video names its own diary (0.8.7 put the diary in its path).
 *   That is authoritative and needs no lookup.
 * - Everything else resolves through its entry.
 * - No answer means **null**, never another diary's key. An orphan whose entry
 *   has been deleted is unreachable by the app anyway; reporting it as a gap is
 *   correct, and borrowing a key to make it decrypt is the bug being removed.
 */

/** Resolve an entry id to its diary. Injected so the decision is testable. */
export type OwnerLookup = (entryId: string) => Promise<string | null>;

/** The parts of a media record that say who owns it. */
export type OwnableMedia = {
  entryId: string;
  /** Set on file-backed videos: the diary directory the file lives in. */
  videoDiaryId?: string;
};

/**
 * The diary that owns this media, or null if it cannot be determined.
 *
 * Null is a real answer and callers must handle it. It means "do not decrypt
 * this" — not "try something".
 */
export async function diaryIdForMedia(
  item: OwnableMedia,
  lookup: OwnerLookup,
): Promise<string | null> {
  // The file path wins. Two sources of truth is one too many, so the order is
  // fixed and stated: the bytes are in that diary's directory, so that is the
  // diary, whatever any row says.
  if (item.videoDiaryId) return item.videoDiaryId;

  if (!item.entryId) return null;

  try {
    return await lookup(item.entryId);
  } catch {
    // A failed lookup is not a licence to guess. The old code's whole problem
    // was that "no answer" fell through to whichever key was to hand.
    return null;
  }
}
