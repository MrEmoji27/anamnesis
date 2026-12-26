// ─────────────────────────────────────────────────────────────────────────────
// v0.7.0 — locked diary screen.
// v0.7.1 — forgot-password recovery flow (recovery key / security Q&A).
//
// Rendered INSTEAD of the app content while a password-protected diary is
// locked: the blur is decorative (a skeleton of fake lines), and the real
// entry data never reaches the DOM.
// ─────────────────────────────────────────────────────────────────────────────

import { Check, Copy, Key, Lock, RotateCcw } from 'lucide-react';
import { LottieCue, LOTTIE_ENABLED } from './LottieCue';
import { useState } from 'react';
import { diaryService } from '../services/diaryService';

type Props = {
  diaryId: string;
  diaryName: string;
  onUnlock: (password: string) => Promise<boolean>;
};

const SKELETON_WIDTHS = [78, 92, 64, 85, 70, 88, 58, 81, 75, 90, 62, 84, 69, 87, 73];

type RecoveryStep =
  | 'none'                // normal unlock screen
  | 'choose'              // pick recovery method
  | 'recovery-key'        // enter recovery key
  | 'security-questions'  // answer security questions
  | 'reset-password'      // set new password after verification
  | 'show-new-key';       // display new recovery key before unlocking

export function LockScreen({ diaryId, diaryName, onUnlock }: Props) {
  const [password, setPassword] = useState('');
  const [error,    setError]    = useState<string | null>(null);
  const [loading,  setLoading]  = useState(false);
  const [success,  setSuccess]  = useState(false); // plays the unlock cue before the screen closes
  const [shake,    setShake]    = useState(false);

  // Recovery flow state
  const [step,             setStep]             = useState<RecoveryStep>('none');
  const [keyInput,         setKeyInput]         = useState('');
  const [secAnswers,       setSecAnswers]       = useState<string[]>(['', '', '']);
  const [newPw,            setNewPw]            = useState('');
  const [confirmPw,        setConfirmPw]        = useState('');
  const [recMsg,           setRecMsg]           = useState<string | null>(null);
  const [verified,         setVerified]         = useState<'key' | 'secq' | null>(null);
  const [cooldown,         setCooldown]         = useState(false);
  const [newKeyAfterReset, setNewKeyAfterReset] = useState<string | null>(null);
  const [newKeyCopied,     setNewKeyCopied]     = useState(false);
  const [resetPwForUnlock, setResetPwForUnlock] = useState('');
  const [unlockAnim,       setUnlockAnim]       = useState(false);
  const [keyShake,       setKeyShake]       = useState(false);
  const [secQShake,      setSecQShake]      = useState(false);

  const secQuestions = diaryService.getSecurityQuestions(diaryId);
  const hasSecQ      = secQuestions.length > 0;
  const hasRecovery  = !!diaryService.loadList().diaries.find(d => d.id === diaryId)?.recoveryVerifier;

  // ── Normal unlock ─────────────────────────────────────────────────────────

const handleSubmit = async () => {
    if (!password || loading) return;
    setLoading(true);
    setError(null);
    const ok = await onUnlock(password);
    setLoading(false);
    if (!ok) {
      setError('Wrong password. Try again.');
      setPassword('');
      setShake(true);
      setTimeout(() => setShake(false), 410);
    } else {
      setUnlockAnim(true);
      setSuccess(true);
      setTimeout(() => setUnlockAnim(false), 610);
    }
  };

  // ── Recovery: verify key ──────────────────────────────────────────────────

  const handleVerifyKey = async () => {
    if (!keyInput.trim()) return;
    setLoading(true);
    setRecMsg(null);
    const ok = await diaryService.verifyRecoveryKey(diaryId, keyInput);
    setLoading(false);
    if (ok) {
      setVerified('key');
      setStep('reset-password');
    } else {
      setCooldown(true);
      setRecMsg('Incorrect key. Check for typos and try again.');
      setKeyShake(true);
      setTimeout(() => setKeyShake(false), 400);
      setTimeout(() => setCooldown(false), 2000);
    }
  };

  // ── Recovery: verify security answers ────────────────────────────────────

  const handleVerifySecQ = async () => {
    setLoading(true);
    setRecMsg(null);
    const ok = await diaryService.verifySecurityAnswers(diaryId, secAnswers.slice(0, secQuestions.length));
    setLoading(false);
    if (ok) {
      setVerified('secq');
      setStep('reset-password');
    } else {
      setCooldown(true);
      setRecMsg('One or more answers are incorrect.');
      setSecQShake(true);
      setTimeout(() => setSecQShake(false), 400);
      setTimeout(() => setCooldown(false), 2000);
    }
  };

  // ── Recovery: reset password ──────────────────────────────────────────────

  const handleResetPassword = async () => {
    if (newPw !== confirmPw) { setRecMsg('Passwords do not match.'); return; }
    if (!newPw) { setRecMsg('Please enter a new password.'); return; }
    // Security questions verify a person; they cannot reach the data key. Only
    // the recovery key can, because only the recovery key has the data key
    // wrapped under it. Refusing here is the whole point of the 0.8.6 fix: the
    // alternative is a reset that works and takes every picture with it.
    if (verified === 'secq') {
      setRecMsg('Answering the questions proves who you are, but it cannot unlock this diary’s pictures. Use your recovery key to reset the password.');
      return;
    }
    setLoading(true);
    setRecMsg(null);
    try {
      // The recovery key travels into the reset because it is the only thing
      // that can reach the data key without the password. Resetting without it
      // used to mint a new one, which unlocked the diary and destroyed every
      // picture in it in the same step.
      // resetPassword returns the new recovery key — we must show it before unlocking.
      const newRecoveryKey = await diaryService.resetPassword(diaryId, newPw, keyInput);
      setNewKeyAfterReset(newRecoveryKey);
      setResetPwForUnlock(newPw);
      setNewKeyCopied(false);
      setStep('show-new-key');
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      setRecMsg(code === 'NO_RECOVERY_WRAP'
        ? 'This diary was made before recovery keys could unlock it. Open it once with its password and it will issue a new key that works.'
        : 'That recovery key did not open this diary. Nothing has been changed.');
    } finally {
      setLoading(false);
    }
  };

  const handleContinueAfterNewKey = async () => {
    setLoading(true);
    const ok = await onUnlock(resetPwForUnlock);
    setLoading(false);
    if (!ok) {
      // Shouldn't happen — resetPassword sets sessionStorage unlock flag
      setRecMsg('Something went wrong. Try unlocking manually.');
      setStep('none');
    }
  };

  const cancelRecovery = () => {
    setStep('none');
    setKeyInput('');
    setSecAnswers(['', '', '']);
    setNewPw('');
    setConfirmPw('');
    setRecMsg(null);
    setVerified(null);
    setCooldown(false);
    setNewKeyAfterReset(null);
    setResetPwForUnlock('');
    setNewKeyCopied(false);
  };

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div
      style={{ position: 'fixed', inset: 0, background: 'var(--paper)', zIndex: 1000 }}
      role="dialog"
      aria-modal="true"
      aria-label={`Unlock ${diaryName}`}
    >
      {/* Decorative blurred skeleton, fake lines, never real content */}
      <div aria-hidden="true" style={{ position: 'absolute', inset: 0, padding: '8vh 18vw', filter: 'blur(7px)', opacity: 0.35, pointerEvents: 'none', overflow: 'hidden' }}>
        {SKELETON_WIDTHS.map((w, i) => (
          <div
            key={i}
            style={{
              height: 13,
              width: `${w}%`,
              marginBottom: i % 4 === 3 ? 26 : 12,
              borderRadius: 6,
              background: 'var(--ink-muted)',
            }}
          />
        ))}
      </div>

      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div className="settings-modal" style={{ maxWidth: 400, width: '90%' }}>

          {/* ── Normal unlock ── */}
          {step === 'none' && (
            <>
              <div className="settings-modal__header">
                <div>
                  <p className="eyebrow">Locked</p>
                  <h2>{diaryName}</h2>
                </div>
                {LOTTIE_ENABLED ? (
                  <LottieCue
                    name="lock"
                    size={30}
                    segment={[30, 66]}
                    trigger={success ? 1 : 0}
                    staticFrame={0}
                    ariaLabel={success ? 'Unlocking' : 'Locked'}
                  />
                ) : (
                  <Lock
                    size={20}
                    className={unlockAnim ? 'lock-screen-unlock' : ''}
                    style={{ color: 'var(--ink-muted)', flexShrink: 0 }}
                  />
                )}
              </div>
              <div className="settings-modal__body" style={{ padding: '20px 22px 24px' }}>
                <p style={{ fontSize: 13, color: 'var(--ink-muted)', margin: '0 0 18px', lineHeight: 1.6 }}>
                  This diary is locked. Enter your password to continue writing.
                </p>
                <input
                  type="password"
                  className={`password-input ${shake ? 'password-input-shake' : ''}`}
                  placeholder="Password..."
                  value={password}
                  autoFocus
                  onChange={e => setPassword(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
                  aria-label="Diary password"
                />
                {error && <p className="error-shake" style={{ fontSize: 12, color: 'var(--danger)', margin: '8px 0 0' }}>{error}</p>}
                <div className="diary-edit-actions" style={{ marginTop: 18 }}>
                  <button
                    type="button"
                    className="export-btn"
                    style={{ background: 'var(--accent)', color: 'var(--paper-bright)', border: 'none', fontWeight: 700 }}
                    onClick={handleSubmit}
                    disabled={loading || !password}
                  >
                    {loading ? 'Verifying...' : 'Unlock'}
                  </button>
                </div>
                {(hasRecovery || hasSecQ) && (
                  <button
                    type="button"
                    onClick={() => setStep(hasRecovery && hasSecQ ? 'choose' : hasRecovery ? 'recovery-key' : 'security-questions')}
                    style={{
                      marginTop: 16, background: 'none', border: 'none', padding: 0,
                      fontSize: 12, color: 'var(--ink-faint)', cursor: 'pointer', textDecoration: 'underline',
                    }}
                  >
                    Forgot password?
                  </button>
                )}
              </div>
            </>
          )}

          {/* ── Choose recovery method ── */}
          {step === 'choose' && (
            <>
              <div className="settings-modal__header">
                <div>
                  <p className="eyebrow">Recovery</p>
                  <h2>Reset Password</h2>
                </div>
                <RotateCcw size={18} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
              </div>
              <div className="settings-modal__body" style={{ padding: '20px 22px 24px' }}>
                <p style={{ fontSize: 13, color: 'var(--ink-muted)', margin: '0 0 18px', lineHeight: 1.6 }}>
                  Choose a verification method to reset your password.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <button type="button" className="export-btn" style={{ justifyContent: 'flex-start', gap: 8 }} onClick={() => setStep('recovery-key')}>
                    <Key size={13} /> Use recovery key
                  </button>
                  {hasSecQ && (
                    <button type="button" className="export-btn" style={{ justifyContent: 'flex-start', gap: 8 }} onClick={() => setStep('security-questions')}>
                      <Lock size={13} /> Answer security questions
                    </button>
                  )}
                </div>
                <button type="button" onClick={cancelRecovery} style={{ marginTop: 16, background: 'none', border: 'none', padding: 0, fontSize: 12, color: 'var(--ink-faint)', cursor: 'pointer', textDecoration: 'underline' }}>
                  Back to unlock
                </button>
              </div>
            </>
          )}

          {/* ── Recovery key entry ── */}
          {step === 'recovery-key' && (
            <>
              <div className="settings-modal__header">
                <div>
                  <p className="eyebrow">Recovery</p>
                  <h2>Enter Recovery Key</h2>
                </div>
                <Key size={18} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
              </div>
              <div className="settings-modal__body" style={{ padding: '20px 22px 24px' }}>
                <p style={{ fontSize: 13, color: 'var(--ink-muted)', margin: '0 0 14px', lineHeight: 1.6 }}>
                  Enter the recovery key shown when you set your password (format: XXXX-XXXX-XXXX-XXXX).
                </p>
                <input
                  className={`password-input ${keyShake ? 'password-input-shake' : ''}`}
                  placeholder="XXXX-XXXX-XXXX-XXXX"
                  value={keyInput}
                  autoFocus
                  onChange={e => setKeyInput(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleVerifyKey()}
                  style={{ fontFamily: 'monospace', letterSpacing: '0.1em' }}
                />
                {recMsg && <p className="error-shake" style={{ fontSize: 12, color: 'var(--danger)', margin: '8px 0 0' }}>{recMsg}</p>}
                <div className="diary-edit-actions" style={{ marginTop: 16 }}>
                  <button
                    type="button"
                    className="export-btn"
                    style={{ background: 'var(--accent)', color: 'var(--paper-bright)', border: 'none', fontWeight: 700 }}
                    onClick={handleVerifyKey}
                    disabled={loading || cooldown || !keyInput.trim()}
                  >
                    {loading ? 'Verifying...' : 'Verify Key'}
                  </button>
                  <button type="button" className="export-btn" onClick={cancelRecovery}>Cancel</button>
                </div>
              </div>
            </>
          )}

          {/* ── Security questions ── */}
          {step === 'security-questions' && (
            <>
              <div className="settings-modal__header">
                <div>
                  <p className="eyebrow">Recovery</p>
                  <h2>Security Questions</h2>
                </div>
                <Lock size={18} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
              </div>
              <div className="settings-modal__body" style={{ padding: '20px 22px 24px' }}>
                <p style={{ fontSize: 13, color: 'var(--ink-muted)', margin: '0 0 14px', lineHeight: 1.6 }}>
                  Answer all security questions to reset your password.
                </p>
                {secQuestions.map((q, i) => (
                  <div key={i} style={{ marginBottom: 10 }}>
                    <p style={{ fontSize: 12, color: 'var(--ink-muted)', margin: '0 0 4px' }}>{q}</p>
                    <input
                      className={`password-input ${secQShake ? 'password-input-shake' : ''}`}
                      placeholder="Your answer..."
                      value={secAnswers[i] ?? ''}
                      autoFocus={i === 0}
                      onChange={e => setSecAnswers(prev => { const n = [...prev]; n[i] = e.target.value; return n; })}
                      onKeyDown={e => { if (e.key === 'Enter' && i === secQuestions.length - 1) handleVerifySecQ(); }}
                    />
                  </div>
                ))}
                {recMsg && <p className="error-shake" style={{ fontSize: 12, color: 'var(--danger)', margin: '8px 0 0' }}>{recMsg}</p>}
                <div className="diary-edit-actions" style={{ marginTop: 16 }}>
                  <button
                    type="button"
                    className="export-btn"
                    style={{ background: 'var(--accent)', color: 'var(--paper-bright)', border: 'none', fontWeight: 700 }}
                    onClick={handleVerifySecQ}
                    disabled={loading || cooldown}
                  >
                    {loading ? 'Verifying...' : 'Verify Answers'}
                  </button>
                  <button type="button" className="export-btn" onClick={cancelRecovery}>Cancel</button>
                </div>
              </div>
            </>
          )}

          {/* ── Set new password ── */}
          {step === 'reset-password' && (
            <>
              <div className="settings-modal__header">
                <div>
                  <p className="eyebrow">Recovery</p>
                  <h2>Set New Password</h2>
                </div>
                <RotateCcw size={18} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
              </div>
              <div className="settings-modal__body" style={{ padding: '20px 22px 24px' }}>
                <p style={{ fontSize: 13, color: 'var(--ink-muted)', margin: '0 0 14px', lineHeight: 1.6 }}>
                  {verified === 'key' ? 'Recovery key verified.' : 'Answers verified.'} Choose a new password.
                </p>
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
                  onKeyDown={e => e.key === 'Enter' && handleResetPassword()}
                />
                {recMsg && <p style={{ fontSize: 12, color: 'var(--danger)', margin: '8px 0 0' }}>{recMsg}</p>}
                <div className="diary-edit-actions" style={{ marginTop: 16 }}>
                  <button
                    type="button"
                    className="export-btn"
                    style={{ background: 'var(--accent)', color: 'var(--paper-bright)', border: 'none', fontWeight: 700 }}
                    onClick={handleResetPassword}
                    disabled={loading || !newPw}
                  >
                    {loading ? 'Saving...' : 'Reset Password'}
                  </button>
                  <button type="button" className="export-btn" onClick={cancelRecovery}>Cancel</button>
                </div>
              </div>
            </>
          )}

          {/* ── Show new recovery key before unlocking ── */}
          {step === 'show-new-key' && newKeyAfterReset && (
            <>
              <div className="settings-modal__header">
                <div>
                  <p className="eyebrow">Recovery</p>
                  <h2>Save Your New Recovery Key</h2>
                </div>
                <Key size={18} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
              </div>
              <div className="settings-modal__body" style={{ padding: '20px 22px 24px' }}>
                <p style={{ fontSize: 13, color: 'var(--ink-muted)', margin: '0 0 14px', lineHeight: 1.6 }}>
                  Password reset successfully. Your previous recovery key is no longer valid, save this new one before continuing.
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
                    {newKeyAfterReset}
                  </span>
                  <button
                    type="button"
                    className="icon-button subtle"
                    onClick={() => {
                      navigator.clipboard.writeText(newKeyAfterReset).catch(() => {});
                      setNewKeyCopied(true);
                      setTimeout(() => setNewKeyCopied(false), 2000);
                    }}
                    aria-label="Copy recovery key"
                  >
                    {newKeyCopied
                      ? <Check size={13} style={{ color: 'var(--accent)' }} />
                      : <Copy size={13} />}
                  </button>
                </div>
                <div className="diary-edit-actions" style={{ marginTop: 16 }}>
                  <button
                    type="button"
                    className="export-btn"
                    style={{ background: 'var(--accent)', color: 'var(--paper-bright)', border: 'none', fontWeight: 700 }}
                    onClick={handleContinueAfterNewKey}
                    disabled={loading}
                  >
                    {loading ? 'Unlocking...' : "I've saved it, Continue"}
                  </button>
                </div>
              </div>
            </>
          )}

        </div>
      </div>
    </div>
  );
}
