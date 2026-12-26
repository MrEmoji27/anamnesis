import type { Diary, DiaryListData } from '../types';
import * as db from './db';
import {
  createPasswordVerifier,
  generateRecoveryKey,
  isKdfVerifier,
  normalizeSecurityAnswer,
  verifyPassword as verifyKdf,
} from './cryptoService';
import {
  generateDataKey,
  wrapDataKey,
} from './encryptionService';
import { getDataKey, setDataKey, clearDataKey, getDataKeyWithRecovery } from './diaryEncryption';
import { bumpFailure, checkRateLimit, clearRateLimit } from './unlockRateLimit';

export const DIARIES_KEY = 'anamnesis.diaries';
const DEFAULT_DIARY_ID = 'default';

function isTauri(): boolean {
  return typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ !== undefined;
}

/** Mirror diary metadata into SQLite so it survives WebView storage resets. */
function mirrorDiary(d: Diary): void {
  if (isTauri()) db.upsertDiary(d).catch(e => console.error('[anamnesis/db] diary mirror failed', e));
}

const readJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

function makeDefault(): Diary {
  return {
    id: DEFAULT_DIARY_ID,
    name: 'My Diary',
    color: '',
    passwordHash: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function loadList(): DiaryListData {
  const raw = readJson<DiaryListData | null>(DIARIES_KEY, null);
  if (raw?.version === 1) return raw;
  const list: DiaryListData = {
    version: 1,
    diaries: [makeDefault()],
    activeDiaryId: DEFAULT_DIARY_ID,
  };
  localStorage.setItem(DIARIES_KEY, JSON.stringify(list));
  return list;
}

function saveList(list: DiaryListData) {
  localStorage.setItem(DIARIES_KEY, JSON.stringify(list));
}

/**
 * Pre-0.7.0 hashing: a plain unsalted SHA-256 digest. Kept ONLY to verify
 * existing hashes; verifyPassword upgrades them to salted PBKDF2 verifiers
 * on the next successful unlock.
 */
async function legacyDigest(pw: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pw));
  return Array.from(new Uint8Array(buf))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Recovery keys minted by the upgrade below, waiting to be shown once.
 *
 * In memory only, and read exactly once: a recovery key that outlives its own
 * display is a recovery key sitting in storage.
 */
const reissued = new Map<string, string>();

/**
 * Give a diary created before 0.8.6 its recovery wrap.
 *
 * Called only from a successful password unlock, because that is the single
 * moment the data key is in hand. The old recovery key cannot be reused -- only
 * a verifier of it was ever stored -- so a new one is minted, and the caller
 * has to show it. A recovery key someone believes in and cannot use is worse
 * than having none.
 */
async function upgradeRecoveryWrap(id: string, dek: CryptoKey): Promise<void> {
  const list = loadList();
  const diary = list.diaries.find(d => d.id === id);
  if (!diary?.wrappedDataKey || diary.recoveryWrappedDataKey) return;
  try {
    const recoveryKey = generateRecoveryKey();
    const recoveryVerifier = await createPasswordVerifier(recoveryKey);
    const recoveryWrapped = await wrapDataKey(dek, recoveryKey);
    const diaries = list.diaries.map(d =>
      d.id === id
        ? { ...d, recoveryVerifier, recoveryWrappedDataKey: recoveryWrapped,
            updatedAt: new Date().toISOString() }
        : d,
    );
    saveList({ ...list, diaries });
    const updated = diaries.find(d => d.id === id);
    if (updated) mirrorDiary(updated);
    reissued.set(id, recoveryKey);
  } catch (err) {
    // An unlock that works must not be turned into a failure by an upgrade.
    // The next unlock tries again.
    console.error('[anamnesis] recovery wrap upgrade failed', err);
  }
}

export const diaryService = {
  loadList,

  getActive(): Diary {
    const list = loadList();
    return list.diaries.find(d => d.id === list.activeDiaryId) ?? list.diaries[0] ?? makeDefault();
  },

  getActiveDiaryId(): string {
    return loadList().activeDiaryId;
  },

  setActive(id: string) {
    const list = loadList();
    if (!list.diaries.find(d => d.id === id)) return;
    saveList({ ...list, activeDiaryId: id });
  },

  create(name: string, color: string): Diary {
    const list = loadList();
    const diary: Diary = {
      id: crypto.randomUUID(),
      name,
      color,
      passwordHash: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    saveList({ ...list, diaries: [...list.diaries, diary], activeDiaryId: diary.id });
    mirrorDiary(diary);
    return diary;
  },

  update(id: string, patch: Partial<Pick<Diary, 'name' | 'color' | 'icon'>>) {
    const list = loadList();
    const diaries = list.diaries.map(d =>
      d.id === id ? { ...d, ...patch, updatedAt: new Date().toISOString() } : d,
    );
    saveList({ ...list, diaries });
    const updated = diaries.find(d => d.id === id);
    if (updated) mirrorDiary(updated);
  },

  delete(id: string) {
    const list = loadList();
    if (list.diaries.length <= 1) return;
    const diaries = list.diaries.filter(d => d.id !== id);
    const activeDiaryId = list.activeDiaryId === id ? diaries[0].id : list.activeDiaryId;
    saveList({ ...list, diaries, activeDiaryId });
    localStorage.removeItem(`anamnesis.data.${id}`);
    // Also remove the diary's SQLite rows (previously left orphaned).
    if (isTauri()) db.deleteDiary(id).catch(e => console.error('[anamnesis/db] diary delete failed', e));
    // v0.8.7 - and its videos. Without this the folder grows for the life of
    // the install, and unlike an orphaned localStorage key an orphaned 400 MB
    // clip is worth noticing. The external copies folder is left alone: it is
    // the user's folder and they chose where it goes.
    //
    // Imported dynamically so this module keeps no static dependency on the
    // Tauri-only store, which the browser build and the unit suite both load.
    if (isTauri()) {
      void import('./videoStore')
        .then(m => m.deleteVideoDir(id))
        .catch(e => console.error('[anamnesis/video] diary video folder delete failed', e));
    }
  },

  /**
   * Set, change, or remove a diary password.
   *
   * Changing one rewraps the existing data key; it must never mint a new one,
   * because every piece of media already encrypted is unreadable without the
   * old key. When the key cannot be reached -- a locked diary and no current
   * password -- this throws rather than quietly starting again, which is what
   * it used to do.
   *
   * Returns the recovery key for one-time display, or null when removing.
   */
  async setPassword(id: string, password: string, currentPassword?: string): Promise<string | null> {
    const list = loadList();
    if (!password) {
      // Removing the password throws the data key away, and media encrypted
      // under it keeps its iv -- so nothing could ever read it again. Reaching
      // the key first is not enough to decrypt what is already stored, but it
      // does prove the user can open this diary, and it stops the silent case:
      // a locked diary losing its pictures to a click on "remove password".
      //
      // v0.8.7 narrowed this: **video** is decrypted in place below, because a
      // clip is a file and the pass knows which files belong to this diary.
      //
      // v0.8.9 closed the rest. Images and audio are decrypted below too. The
      // old note here said their records key by entryId, "which does not say
      // which diary an entry is in" -- but entry.diary_id is one indexed
      // lookup away and audio_note carries diary_id outright. The mapping was
      // never missing, only unmade, and mediaStorage no longer resolves a
      // diary by trying every encrypted one.
      const encrypted = list.diaries.find(d => d.id === id)?.wrappedDataKey;
      const dyingKey = encrypted ? await getDataKey(id, currentPassword) : null;
      if (encrypted && !dyingKey) throw new Error('LOCKED');

      // v0.8.7 - the clips on disk are encrypted under a key that is about to
      // become unreachable, so decrypt them while it is still in hand. This
      // must finish before the wrap is cleared and cannot be a background pass:
      // once the wrap is gone, nothing -- not even a journal resume -- can get
      // the key back, so an interrupted pass here has to leave the wrap intact.
      if (dyingKey) {
        /*
         * v0.8.9 - drain, then take the key out of circulation, THEN decrypt.
         *
         * Both steps close a race that only exists now that entry rows are
         * sealed on write.
         *
         * `flushWrites` first, while the key is still cached, so an edit that
         * was still sitting in the debounced write queue lands and is decrypted
         * by the pass below. Without it that edit writes AFTER the pass has
         * walked past its row, sealing it again with a key that is seconds from
         * being unreachable.
         *
         * `clearDataKey` second, so nothing that starts during the pass can
         * seal anything. Every pass below is handed `dyingKey` explicitly and
         * none of them reads the cache, while `hasEncryption` stays true until
         * the wrap is cleared -- so a write arriving mid-pass is refused by
         * `mustRefuseWrite` instead of quietly re-sealing or, worse, stripping
         * a payload it cannot replace.
         */
        if (isTauri()) {
          try {
            await db.flushWrites();
          } catch (err) {
            // A pending write that will not land is a reason to stop, not to
            // press on: the wrap is about to go and that edit would go with it.
            console.error('[anamnesis/diary] could not flush writes before removing the password', err);
            throw err;
          }
        }
        clearDataKey(id);

        const { runPass } = await import('./videoPasses');
        await runPass(id, 'decrypt', dyingKey);

        /*
         * v0.8.9 - and the images and voice notes, which used to be left
         * behind here.
         *
         * The comment above this block said they "remain unreadable after
         * this", because media keys by entryId and that supposedly did not say
         * which diary an entry was in. It does — `entry.diary_id` is one
         * indexed lookup away and `audio_note` carries `diary_id` outright, so
         * the mapping was never missing and neither was the fix.
         *
         * Awaited, and before the wrap is cleared, for the same reason the
         * video pass is: once the wrapped key is gone nothing can recover it,
         * so an interrupted decrypt has to leave the wrap intact and be
         * resumable by simply trying again.
         */
        /*
         * v0.8.9 - and the entry rows themselves, which this release started
         * sealing.
         *
         * This is the same trap the media pass was in, one layer down: an entry
         * sealed under a key whose wrap is about to be cleared cannot be opened
         * again by anything - not a later unlock, not the recovery key, not a
         * rebuild from the file. Removing a password would silently turn every
         * entry in the diary into ciphertext nobody can read.
         *
         * First, and awaited, for the same reason as the passes below it. A row
         * that will not decrypt keeps its payload and is reported: its words are
         * about to become unreachable, and clearing the payload to tidy the
         * count would replace "unreadable" with "definitely empty".
         */
        // Gated on `isTauri()` like the diary mirror above: browser dev has no
        // SQLite at all, so there are no sealed rows to rescue and a throw from
        // `Database.load` would abort password removal outright. Inside the app
        // a failure here is NOT swallowed -- it aborts the removal and leaves
        // the wrap intact, which is the only recoverable outcome.
        if (isTauri()) {
          const { runDecryptPass } = await import('./db');
          const entryPass = await runDecryptPass(id, dyingKey);
          if (entryPass.skipped > 0) {
            console.error(
              `[anamnesis/diary] ${entryPass.skipped} row(s) could not be decrypted before the key was cleared; their text is no longer reachable`,
              entryPass.skippedIds,
            );
          }
        }

        const { decryptDiaryMedia } = await import('./mediaDecryptPass');
        const pass = await decryptDiaryMedia(id, dyingKey);
        if (pass.failed > 0) {
          // Loud, and specific. These records still hold ciphertext and the
          // key is about to go, so the user needs to know which ones rather
          // than discovering broken pictures later.
          console.error(
            `[anamnesis/diary] ${pass.failed} media item(s) could not be decrypted before the key was cleared`,
            pass.failedIds,
          );
        }
      }

      // Removing password → also clear recovery data and wrapped data keys.
      const diaries = list.diaries.map(d =>
        d.id === id
          ? { ...d, passwordHash: null, recoveryVerifier: null, securityQuestions: null,
              wrappedDataKey: null, recoveryWrappedDataKey: null,
              updatedAt: new Date().toISOString() }
          : d,
      );
      saveList({ ...list, diaries });
      const updated = diaries.find(d => d.id === id);
      if (updated) mirrorDiary(updated);
      return null;
    }

    const existing = list.diaries.find(d => d.id === id);
    const hash = await createPasswordVerifier(password);
    const recoveryKey = generateRecoveryKey();
    const recoveryVerifier = await createPasswordVerifier(recoveryKey);

    let dek: CryptoKey | null;
    if (existing?.wrappedDataKey) {
      dek = await getDataKey(id, currentPassword);
      if (!dek) throw new Error('LOCKED');
    } else {
      dek = await generateDataKey();
    }

    const wrapped = await wrapDataKey(dek, password);
    const recoveryWrapped = await wrapDataKey(dek, recoveryKey);
    setDataKey(id, dek);

    const diaries = list.diaries.map(d =>
      d.id === id
        ? { ...d, passwordHash: hash, recoveryVerifier,
            wrappedDataKey: wrapped, recoveryWrappedDataKey: recoveryWrapped,
            updatedAt: new Date().toISOString() }
        : d,
    );
    saveList({ ...list, diaries });
    const updated = diaries.find(d => d.id === id);
    if (updated) mirrorDiary(updated);
    sessionStorage.setItem(`anamnesis.unlock.${id}`, 'true');

    // v0.8.7 - a diary that has just gained a password has plaintext clips on
    // disk that the lock does not cover. Encrypt them, in the background: the
    // pass journals its intent before it starts, so an app closed midway
    // resumes on next start rather than leaving a locked diary with plaintext
    // beside it. Changing an existing password rewraps the same key and
    // re-encrypts nothing, so there is no pass to run for it.
    if (!existing?.wrappedDataKey) {
      const key = dek;
      void import('./videoPasses')
        .then(m => m.runPass(id, 'encrypt', key))
        .catch(e => console.error('[anamnesis/video] encrypt pass failed, journal kept', e));
    }

    return recoveryKey;
  },

  /**
   * The recovery key minted by an upgrade, returned once and then forgotten.
   * Null when there was no upgrade, which is the ordinary case.
   */
  consumeReissuedRecoveryKey(id: string): string | null {
    const key = reissued.get(id) ?? null;
    reissued.delete(id);
    return key;
  },

  async verifyPassword(id: string, pw: string): Promise<boolean> {
    const list = loadList();
    const diary = list.diaries.find(d => d.id === id);
    if (!diary?.passwordHash) return true;

    if (isKdfVerifier(diary.passwordHash)) {
      const ok = await verifyKdf(pw, diary.passwordHash);
      if (ok && diary.wrappedDataKey) {
        // Unwrap and cache the DEK for encryption at rest
        try {
          const dek = await getDataKey(id, pw);
          if (dek) {
            setDataKey(id, dek);
            await upgradeRecoveryWrap(id, dek);
          }
        } catch (err) {
          console.error('[anamnesis] Failed to unwrap data key', err);
        }
      }
      return ok;
    }

    // Legacy unsalted digest — verify, then silently upgrade to the salted KDF.
    const ok = (await legacyDigest(pw)) === diary.passwordHash;
    if (ok) {
      try {
        const upgraded = await createPasswordVerifier(pw);
        const diaries = loadList().diaries.map(d =>
          d.id === id ? { ...d, passwordHash: upgraded, updatedAt: new Date().toISOString() } : d,
        );
        saveList({ ...loadList(), diaries });
        const updated = diaries.find(d => d.id === id);
        if (updated) mirrorDiary(updated);
      } catch (err) {
        console.error('[anamnesis] password hash upgrade failed (will retry next unlock)', err);
      }
      // Also unwrap DEK if encryption is enabled
      if (diary.wrappedDataKey) {
        try {
          const dek = await getDataKey(id, pw);
          if (dek) {
            setDataKey(id, dek);
            await upgradeRecoveryWrap(id, dek);
          }
        } catch (err) {
          console.error('[anamnesis] Failed to unwrap data key', err);
        }
      }
    }
    return ok;
  },

  isUnlocked(id: string): boolean {
    const list = loadList();
    const diary = list.diaries.find(d => d.id === id);
    if (!diary?.passwordHash) return true;
    return sessionStorage.getItem(`anamnesis.unlock.${id}`) === 'true';
  },

  unlock(id: string) {
    sessionStorage.setItem(`anamnesis.unlock.${id}`, 'true');
  },

  lock(id: string) {
    sessionStorage.removeItem(`anamnesis.unlock.${id}`);
    clearDataKey(id);
  },

  // ── Password recovery (0.7.1) ──────────────────────────────────────

  /**
   * Verify a recovery key. Rate-limited: 5 attempts per diary per session, then
   * a 30-second cooldown (prevents brute-force with a leaked device).
   */
  async verifyRecoveryKey(id: string, key: string): Promise<boolean> {
    if (!checkRateLimit(id, 'recovery')) return false;
    const list = loadList();
    const diary = list.diaries.find(d => d.id === id);
    if (!diary?.recoveryVerifier) return false;
    const normalized = key.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    // Re-segment for comparison (strip dashes from stored format).
    const ok = await verifyKdf(
      [normalized.slice(0, 4), normalized.slice(4, 8), normalized.slice(8, 12), normalized.slice(12, 16)].join('-'),
      diary.recoveryVerifier,
    );
    if (!ok) bumpFailure(id, 'recovery');
    else clearRateLimit(id, 'recovery');
    return ok;
  },

  /**
   * Store up to 3 security Q&A pairs. Answers are normalized then PBKDF2-hashed
   * and stored as a JSON array in the diary row — the plaintext answers never
   * persist. Pass an empty array to clear.
   *
   * The QUESTIONS are stored in the clear, and cannot be otherwise. The lock
   * screen has to display them before the diary is open, so encrypting them
   * under the diary key would be circular: you would need to unlock in order to
   * read the questions you answer in order to unlock. 0.8.9 audited this and
   * left it deliberately as it is — the storage disclosure panel states it
   * rather than glossing over it. A future change
   * encrypting this column would break password recovery outright.
   *
   * The practical consequence, which belongs in the UI and not here: a question
   * is free text, so a user can put something private into a field that is
   * necessarily readable. "My first pet" is fine; "my therapist's name" is not.
   */
  async setSecurityQuestions(
    id: string,
    pairs: { question: string; answer: string }[],
  ): Promise<void> {
    const list = loadList();
    const trimmed = pairs.slice(0, 3).filter(p => p.question.trim() && p.answer.trim());
    let securityQuestions: string | null = null;
    if (trimmed.length) {
      const records = await Promise.all(trimmed.map(async p => ({
        question: p.question.trim(),
        verifier: await createPasswordVerifier(normalizeSecurityAnswer(p.answer)),
      })));
      securityQuestions = JSON.stringify(records);
    }
    const diaries = list.diaries.map(d =>
      d.id === id ? { ...d, securityQuestions, updatedAt: new Date().toISOString() } : d,
    );
    saveList({ ...list, diaries });
    const updated = diaries.find(d => d.id === id);
    if (updated) mirrorDiary(updated);
  },

  /** Return the stored security questions (without verifiers) for the lock screen to display. */
  getSecurityQuestions(id: string): string[] {
    const list = loadList();
    const diary = list.diaries.find(d => d.id === id);
    if (!diary?.securityQuestions) return [];
    try {
      const records = JSON.parse(diary.securityQuestions) as { question: string; verifier: string }[];
      return records.map(r => r.question);
    } catch {
      return [];
    }
  },

  /**
   * Verify answers to ALL security questions. Rate-limited: 5 attempts per
   * diary per session. All answers must match (constant-time via Promise.all).
   */
  async verifySecurityAnswers(id: string, answers: string[]): Promise<boolean> {
    if (!checkRateLimit(id, 'secq')) return false;
    const list = loadList();
    const diary = list.diaries.find(d => d.id === id);
    if (!diary?.securityQuestions) return false;
    let records: { question: string; verifier: string }[];
    try {
      records = JSON.parse(diary.securityQuestions) as { question: string; verifier: string }[];
    } catch {
      return false;
    }
    if (answers.length !== records.length) { bumpFailure(id, 'secq'); return false; }
    const results = await Promise.all(
      records.map((r, i) => verifyKdf(normalizeSecurityAnswer(answers[i] ?? ''), r.verifier)),
    );
    const ok = results.every(Boolean);
    if (!ok) bumpFailure(id, 'secq');
    else clearRateLimit(id, 'secq');
    return ok;
  },

  /**
   * Reset the password after the recovery key or the security questions have
   * been verified. Returns a fresh recovery key.
   *
   * The recovery key is required because it is the only way to reach the data
   * key without the password. Resetting without it used to mint a new key,
   * which unlocked the diary and destroyed its media in the same step.
   */
  async resetPassword(id: string, newPassword: string, recoveryKey?: string): Promise<string> {
    const list = loadList();
    const diary = list.diaries.find(d => d.id === id);
    if (!diary) throw new Error('Diary not found');

    let dek: CryptoKey | null = null;
    if (diary.wrappedDataKey) {
      if (!diary.recoveryWrappedDataKey) throw new Error('NO_RECOVERY_WRAP');
      if (!recoveryKey) throw new Error('LOCKED');
      dek = await getDataKeyWithRecovery(id, recoveryKey);
      if (!dek) throw new Error('LOCKED');
    } else {
      dek = await generateDataKey();
    }

    const hash = await createPasswordVerifier(newPassword);
    const nextRecoveryKey = generateRecoveryKey();
    const recoveryVerifier = await createPasswordVerifier(nextRecoveryKey);
    const wrapped = await wrapDataKey(dek, newPassword);
    const recoveryWrapped = await wrapDataKey(dek, nextRecoveryKey);
    setDataKey(id, dek);

    const diaries = list.diaries.map(d =>
      d.id === id
        ? { ...d, passwordHash: hash, recoveryVerifier,
            wrappedDataKey: wrapped, recoveryWrappedDataKey: recoveryWrapped,
            updatedAt: new Date().toISOString() }
        : d,
    );
    saveList({ ...list, diaries });
    const updated = diaries.find(d => d.id === id);
    if (updated) mirrorDiary(updated);
    sessionStorage.setItem(`anamnesis.unlock.${id}`, 'true');
    clearRateLimit(id, 'recovery');
    clearRateLimit(id, 'secq');
    return nextRecoveryKey;
  },
};
