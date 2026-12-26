import { Check, Copy, ImagePlus, Key, Lock, LockOpen, Plus, Trash2, Undo2, X, AlertCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { diaryService } from '../services/diaryService';
import { pruneOrphans } from '../services/diaryLooks';
import { diaryInitials, prepareDiaryIcon } from '../services/diaryIcon';
import type { Diary, DiaryListData } from '../types';

const DIARY_COLORS = [
  '#3e7d6a', '#7aa2f7', '#e8865a', '#c4a7e7', '#a7c080',
  '#ffb454', '#eb6f92', '#88c0d0', '#b8bb26', '#bf8740',
  '#d05c43', '#78e4b0', '#cba6f7', '#bd93f9', '#fabd2f',
  '#ff79c6', '#88c0d0', '#e87d7d', '#6bcf8f', '#f0a040',
];

type Props = {
  open: boolean;
  onClose: () => void;
  onSwitch: (diaryId: string) => void;
  activeDiaryId: string;
};

export function DiaryManager({ open, onClose, onSwitch, activeDiaryId }: Props) {
  const [listData,        setListData]        = useState<DiaryListData>(() => diaryService.loadList());
  const [creating,        setCreating]        = useState(false);
  const [newName,         setNewName]         = useState('');
  const [newColor,        setNewColor]        = useState(DIARY_COLORS[0]);
  const [editingId,       setEditingId]       = useState<string | null>(null);
  const [editName,        setEditName]        = useState('');
  const [editColor,       setEditColor]       = useState('');
  const iconInputRef = useRef<HTMLInputElement>(null);
  const [iconDiaryId,     setIconDiaryId]     = useState<string | null>(null);
  const [iconError,       setIconError]       = useState<string | null>(null);
  const [pwDiaryId,       setPwDiaryId]       = useState<string | null>(null);
  // Must stay above the `if (!open) return null` below: declared after it, this
  // hook only ran while the modal was open, so opening it rendered one more
  // hook than the previous render and React tore the app down.
  const [pwStep,          setPwStep]          = useState<'input' | 'recovery' | 'security'>('input');
  const [newPw,           setNewPw]           = useState('');
  const [confirmPw,       setConfirmPw]       = useState('');
  const [currentPw,       setCurrentPw]       = useState('');
  const [pwMsg,           setPwMsg]           = useState<string | null>(null);
  // Recovery key reveal after password is set
  const [recoveryKey,     setRecoveryKey]     = useState<string | null>(null);
  const [keyCopied,       setKeyCopied]       = useState(false);
  // Security questions UI (shown after the recovery key is confirmed)
  const [showSecQPanel,   setShowSecQPanel]   = useState(false);
  const [secQDiaryId,     setSecQDiaryId]     = useState<string | null>(null);
  const [secPairs, setSecPairs] = useState<{ question: string; answer: string }[]>([
    { question: '', answer: '' }, { question: '', answer: '' }, { question: '', answer: '' },
  ]);

  // Escape closes, like every other modal (Settings, Planner, Expenses). This
  // one shipped without it, so a keyboard user had no way out.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const refresh = () => setListData(diaryService.loadList());

  const createDiary = () => {
    if (!newName.trim()) return;
    diaryService.create(newName.trim(), newColor);
    const updated = diaryService.loadList();
    onSwitch(updated.activeDiaryId);
    refresh();
    setCreating(false);
    setNewName('');
    setNewColor(DIARY_COLORS[0]);
  };

  const startEdit = (diary: Diary) => {
    setEditingId(diary.id);
    setEditName(diary.name);
    setEditColor(diary.color || DIARY_COLORS[0]);
  };

  const saveEdit = () => {
    if (!editingId) return;
    diaryService.update(editingId, { name: editName.trim() || 'Diary', color: editColor });
    refresh();
    setEditingId(null);
  };

  const deleteDiary = (id: string) => {
    if (!window.confirm('Delete this diary and all its entries? This cannot be undone.')) return;
    const wasActive = id === activeDiaryId;
    diaryService.delete(id);
    // Nothing else removes these, so without this the map grows for the life
    // of the install.
    pruneOrphans(diaryService.loadList().diaries.map(d => d.id));
    refresh();
    if (wasActive) {
      const updated = diaryService.loadList();
      onSwitch(updated.activeDiaryId);
    }
  };


  /** Swap a diary's badge for a picture. Downscaled to 128px and stored on the
   *  diary record itself, so it travels with backups like the name and colour. */
  const pickIcon = async (file: File | undefined, diaryId: string) => {
    if (!file) return;
    setIconError(null);
    try {
      const dataUrl = await prepareDiaryIcon(file);
      diaryService.update(diaryId, { icon: dataUrl });
      setListData(diaryService.loadList());
      onSwitch(diaryService.getActiveDiaryId());
    } catch (err) {
      setIconError(err instanceof Error ? err.message : 'Could not use that image.');
    } finally {
      setIconDiaryId(null);
      if (iconInputRef.current) iconInputRef.current.value = '';
    }
  };

  const clearIcon = (diaryId: string) => {
    diaryService.update(diaryId, { icon: null });
    setListData(diaryService.loadList());
    onSwitch(diaryService.getActiveDiaryId());
  };

  const openPassword = (diary: Diary) => {
    setPwDiaryId(diary.id);
    setNewPw('');
    setConfirmPw('');
    setCurrentPw('');
    setPwMsg(null);
    setRecoveryKey(null);
    setKeyCopied(false);
    setShowSecQPanel(false);
    setPwStep('input');
  };

  const savePassword = async () => {
    if (!pwDiaryId) return;
    if (newPw !== confirmPw) { setPwMsg('Passwords do not match.'); return; }
    try {
      const key = await diaryService.setPassword(pwDiaryId, newPw, currentPw || undefined);
      refresh();
      if (key) {
        setRecoveryKey(key);
        setNewPw('');
        setConfirmPw('');
        setCurrentPw('');
        setPwMsg(null);
        setPwStep('recovery');
      } else {
        setPwMsg('Password removed.');
        setTimeout(() => { setPwDiaryId(null); setPwMsg(null); setPwStep('input'); }, 1800);
      }
    } catch (err) {
      // A refusal is the safe outcome, not a failure to hide: the old password
      // still opens the diary and its pictures are still readable. Saying so
      // matters, because the alternative this replaced was silently starting
      // again with a new key and orphaning every one of them.
      setPwMsg(err instanceof Error && err.message === 'LOCKED'
        ? 'That current password is not right, so the password was not changed. Your pictures still open with the old one.'
        : 'The password could not be changed.');
    }
  };

  const copyRecoveryKey = () => {
    if (!recoveryKey) return;
    navigator.clipboard.writeText(recoveryKey).catch(() => {});
    setKeyCopied(true);
    setTimeout(() => setKeyCopied(false), 2000);
  };

  const confirmKeySaved = () => {
    // Offer to set up security questions as a second recovery option.
    setRecoveryKey(null);
    setShowSecQPanel(true);
    setSecQDiaryId(pwDiaryId);
    setSecPairs([{ question: '', answer: '' }, { question: '', answer: '' }, { question: '', answer: '' }]);
    setPwStep('security');
  };

  const saveSecurityQuestions = async () => {
    if (!secQDiaryId) return;
    await diaryService.setSecurityQuestions(secQDiaryId, secPairs);
    setShowSecQPanel(false);
    setSecQDiaryId(null);
    setPwDiaryId(null);
    setPwStep('input');
  };

  const { diaries } = listData;

  return (
    <div
      className="settings-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Diary Manager"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="settings-modal">
        <div className="settings-modal__header">
          <div>
            <p className="eyebrow">Anamnesis</p>
            <h2>Diaries</h2>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="settings-modal__body">

          {/* ── Diary list ── */}
          <section className="settings-section">
            <p className="settings-section-title">Your Diaries</p>
            <input
              ref={iconInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={e => { if (iconDiaryId) void pickIcon(e.target.files?.[0], iconDiaryId); }}
              aria-label="Choose a picture for this diary"
            />
            {iconError && (
              <p className="settings-section-hint" style={{ color: 'var(--danger-text)' }} role="alert">
                {iconError}
              </p>
            )}
            <div className="diary-list">
              {diaries.map(diary => (
                <div key={diary.id} className="diary-row" data-active={diary.id === activeDiaryId}>
                  {editingId === diary.id ? (
                    <div className="diary-edit-form">
                      <input
                        className="diary-name-input"
                        value={editName}
                        onChange={e => setEditName(e.target.value)}
                        placeholder="Diary name"
                        autoFocus
                        onKeyDown={e => e.key === 'Enter' && saveEdit()}
                      />
                      <div className="color-swatches-sm">
                        {DIARY_COLORS.map(c => (
                          <button
                            key={c}
                            type="button"
                            className="color-swatch-sm"
                            style={{ background: c }}
                            data-active={editColor === c}
                            onClick={() => setEditColor(c)}
                            aria-label={`Color ${c}`}
                          />
                        ))}
                      </div>
                      <div className="diary-edit-actions">
                        <button type="button" className="export-btn" onClick={saveEdit}>
                          <Check size={12} /> Save
                        </button>
                        <button type="button" className="export-btn" onClick={() => setEditingId(null)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="diary-row__main"
                        onClick={() => { onSwitch(diary.id); onClose(); }}
                      >
                        <span className="diary-row__badge" style={{ borderColor: diary.color || 'var(--accent)' }}>
                          {diary.icon
                            ? <img src={diary.icon} alt="" />
                            : <span style={{ color: diary.color || 'var(--accent)' }}>{diaryInitials(diary.name)}</span>}
                        </span>
                        <span className="diary-row__name">{diary.name}</span>
                        {diary.passwordHash && <Lock size={11} style={{ opacity: 0.45, flexShrink: 0 }} />}
                        {diary.id === activeDiaryId && <span className="diary-active-badge">Active</span>}
                      </button>
                      <div className="diary-row__actions">
                        <button
                          type="button"
                          className="icon-button subtle"
                          onClick={() => { setIconDiaryId(diary.id); iconInputRef.current?.click(); }}
                          title={diary.icon ? 'Change the diary picture' : 'Add a picture for this diary'}
                          aria-label={diary.icon ? 'Change diary picture' : 'Add diary picture'}
                        >
                          <ImagePlus size={12} />
                        </button>
                        {diary.icon && (
                          <button
                            type="button"
                            className="icon-button subtle"
                            onClick={() => clearIcon(diary.id)}
                            title="Use the initials again"
                            aria-label="Remove diary picture"
                          >
                            <Undo2 size={12} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-button subtle"
                          onClick={() => startEdit(diary)}
                          title="Edit diary"
                          aria-label="Edit"
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                          </svg>
                        </button>
                        <button
                          type="button"
                          className="icon-button subtle"
                          onClick={() => openPassword(diary)}
                          title={diary.passwordHash ? 'Change password' : 'Set password'}
                          aria-label="Password"
                        >
                          {diary.passwordHash ? <Lock size={12} /> : <LockOpen size={12} />}
                        </button>
                        {diaries.length > 1 && (
                          <button
                            type="button"
                            className="icon-button subtle"
                            onClick={() => deleteDiary(diary.id)}
                            title="Delete diary"
                            aria-label="Delete"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* ── Create new ── */}
          <section className="settings-section">
            {creating ? (
              <div className="diary-create-form">
                <p className="settings-section-title">New Diary</p>
                <input
                  className="diary-name-input"
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  placeholder="e.g. 2026 Journal, Travel Notes…"
                  autoFocus
                  onKeyDown={e => e.key === 'Enter' && createDiary()}
                />
                <div className="color-swatches-sm" style={{ marginTop: 10 }}>
                  {DIARY_COLORS.map(c => (
                    <button
                      key={c}
                      type="button"
                      className="color-swatch-sm"
                      style={{ background: c }}
                      data-active={newColor === c}
                      onClick={() => setNewColor(c)}
                      aria-label={`Color ${c}`}
                    />
                  ))}
                </div>
                <div className="diary-edit-actions" style={{ marginTop: 12 }}>
                  <button type="button" className="export-btn" onClick={createDiary}>
                    <Plus size={12} /> Create Diary
                  </button>
                  <button type="button" className="export-btn" onClick={() => { setCreating(false); setNewName(''); }}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="export-btn"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => setCreating(true)}
              >
                <Plus size={13} /> New Diary
              </button>
            )}
          </section>

          {/* ── Password section ── */}
          {pwDiaryId && (
            <section className={`settings-section ${pwStep !== 'input' ? 'pw-slide-in' : ''}`}>
              <p className="settings-section-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {pwStep === 'input'
                  ? (diaries.find(d => d.id === pwDiaryId)?.passwordHash ? <Lock size={14} /> : <LockOpen size={14} />)
                  : pwStep === 'recovery'
                  ? <Key size={14} />
                  : <AlertCircle size={14} />}
                {pwStep === 'input'
                  ? (diaries.find(d => d.id === pwDiaryId)?.passwordHash ? 'Change / Remove Password' : 'Set Password')
                  : pwStep === 'recovery'
                  ? 'Save Your Recovery Key'
                  : 'Security Questions'}
              </p>

              {pwStep === 'input' && (
                <>
                  <p style={{ fontSize: 12, color: 'var(--ink-muted)', margin: '0 0 12px' }}>
                    Leave blank and save to remove password protection.
                  </p>
                  {diaries.find(d => d.id === pwDiaryId)?.passwordHash
                    && !diaryService.isUnlocked(pwDiaryId ?? '') && (
                    <input
                      type="password"
                      className="password-input"
                      placeholder="Current password"
                      value={currentPw}
                      autoFocus
                      onChange={e => setCurrentPw(e.target.value)}
                      style={{ marginBottom: 6 }}
                    />
                  )}
                  <input
                    type="password"
                    className="password-input"
                    placeholder="New password"
                    value={newPw}
                    autoFocus
                    onChange={e => setNewPw(e.target.value)}
                  />
                  <input
                    type="password"
                    className="password-input"
                    placeholder="Confirm password"
                    value={confirmPw}
                    onChange={e => setConfirmPw(e.target.value)}
                    style={{ marginTop: 6 }}
                    onKeyDown={e => e.key === 'Enter' && savePassword()}
                  />
                  {pwMsg && <p className="settings-msg">{pwMsg}</p>}
                  <div className="diary-edit-actions" style={{ marginTop: 12 }}>
                    <button type="button" className="export-btn" onClick={savePassword}>
                      {diaries.find(d => d.id === pwDiaryId)?.passwordHash ? 'Update Password' : 'Set Password'}
                    </button>
                    <button type="button" className="export-btn" onClick={() => { setPwDiaryId(null); setPwStep('input'); }}>
                      Cancel
                    </button>
                  </div>
                </>
              )}

              {pwStep === 'recovery' && recoveryKey && (
                <>
                  <p style={{ fontSize: 12, color: 'var(--ink-muted)', margin: '0 0 12px', lineHeight: 1.6 }}>
                    If you forget your password, this key is the only way to regain access. Store it somewhere safe, it won't be shown again.
                  </p>
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    background: 'var(--paper-lift)', border: '1px solid var(--border-strong)',
                    borderRadius: 8, padding: '10px 14px',
                  }}>
                    <span style={{
                      fontFamily: 'monospace', fontSize: 15, fontWeight: 700,
                      letterSpacing: '0.12em', color: 'var(--ink)', flex: 1,
                    }}>
                      {recoveryKey}
                    </span>
                    <button
                      type="button"
                      className="icon-button subtle"
                      onClick={copyRecoveryKey}
                      aria-label="Copy recovery key"
                      style={{ flexShrink: 0 }}
                    >
                      {keyCopied ? <> <Check size={13} style={{ color: 'var(--accent)' }} /> <Copy size={13} /> </> : <Copy size={13} />}
                    </button>
                  </div>
                  <div className="diary-edit-actions" style={{ marginTop: 12 }}>
                    <button type="button" className="export-btn" onClick={confirmKeySaved}>
                      I've Saved It, Continue
                    </button>
                  </div>
                </>
              )}

              {showSecQPanel && (
                <>
                  <p style={{ fontSize: 12, color: 'var(--ink-muted)', margin: '0 0 12px', lineHeight: 1.6 }}>
                    Add up to 3 security questions as a backup recovery method. Your answers are
                    hashed and never stored in plain text.
                  </p>
                  {/* v0.8.9 - the sentence above is true and was, on its own,
                      misleading: a reader takes "never stored in plain text" to
                      cover the whole feature. The questions cannot be encrypted,
                      because the lock screen has to show them before the diary
                      opens, so the only honest option is to say so where the
                      questions are being typed rather than only in Settings. */}
                  <p style={{ fontSize: 12, color: 'var(--ink-faint)', margin: '0 0 12px', lineHeight: 1.6 }}>
                    The questions themselves are stored readable — the lock screen has to show them
                    before this diary is open. Pick ones that give nothing away on their own.
                  </p>
                  {secPairs.map((pair, i) => (
                    <div key={i} style={{ marginBottom: 10 }}>
                      <input
                        className="password-input"
                        placeholder={`Question ${i + 1}`}
                        value={pair.question}
                        onChange={e => setSecPairs(prev => prev.map((p, j) => j === i ? { ...p, question: e.target.value } : p))}
                      />
                      <input
                        type="password"
                        className="password-input"
                        placeholder={`Answer ${i + 1}`}
                        value={pair.answer}
                        onChange={e => setSecPairs(prev => prev.map((p, j) => j === i ? { ...p, answer: e.target.value } : p))}
                        style={{ marginTop: 4 }}
                      />
                    </div>
                  ))}
                  <div className="diary-edit-actions" style={{ marginTop: 12 }}>
                    <button type="button" className="export-btn" onClick={saveSecurityQuestions}>
                      Save Questions
                    </button>
                    <button type="button" className="export-btn" onClick={() => { setShowSecQPanel(false); setPwStep('input'); }}>
                      Skip
                    </button>
                  </div>
                </>
              )}
            </section>
          )}

          {/* ── Hint ── */}
          <section className="settings-section" style={{ borderBottom: 'none' }}>
            <p style={{ fontSize: 11, color: 'var(--ink-faint)', margin: 0, lineHeight: 1.6 }}>
              Each diary is a separate collection of entries. Use diaries to separate years, topics,
              or life chapters, e.g. "2025 Journal", "Travel Notes", "Work Log".
            </p>
          </section>

        </div>
      </div>
    </div>
  );
}
