import { Lock, Eye, EyeOff } from 'lucide-react';
import { useState, useEffect } from 'react';

type Props = {
  diaryName: string;
  onSubmit: (password: string) => Promise<boolean>;
  onCancel: () => void;
};

export function PasswordModal({ diaryName, onSubmit, onCancel }: Props) {
  const [password, setPassword] = useState('');
  const [error,    setError]    = useState<string | null>(null);
  const [loading,  setLoading]  = useState(false);
  const [shake,    setShake]    = useState(false);
  const [showPw,   setShowPw]   = useState(false);

  const handleSubmit = async () => {
    if (!password) return;
    setLoading(true);
    setError(null);
    const ok = await onSubmit(password);
    setLoading(false);
    if (!ok) {
      setError('Wrong password. Try again.');
      setPassword('');
      setShake(true);
      setTimeout(() => setShake(false), 410);
    }
  };

  useEffect(() => {
    if (shake) {
      const timer = setTimeout(() => setShake(false), 410);
      return () => clearTimeout(timer);
    }
  }, [shake]);

  return (
    <div className="settings-overlay" role="dialog" aria-modal="true" aria-label="Unlock diary">
      <div className="settings-modal" style={{ maxWidth: 380 }}>
        <div className="settings-modal__header">
          <div>
            <p className="eyebrow">Protected</p>
            <h2>{diaryName}</h2>
          </div>
          <Lock
            size={24}
            className={shake ? 'lock-screen-shake' : ''}
            style={{ color: 'var(--accent-ink)', flexShrink: 0 }}
          />
        </div>

        <div className="settings-modal__body" style={{ padding: '20px 22px 24px' }}>
          <p style={{ fontSize: 13, color: 'var(--ink-muted)', margin: '0 0 18px', lineHeight: 1.6 }}>
            This diary is password-protected. Enter your password to unlock it.
          </p>

          <div style={{ position: 'relative' }}>
            <input
              type={showPw ? 'text' : 'password'}
              className={`password-input ${shake ? 'password-input-shake' : ''}`}
              placeholder="Password…"
              value={password}
              autoFocus
              onChange={e => setPassword(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); if (e.key === 'Escape') onCancel(); }}
              style={{ paddingRight: 44 }}
            />
            <button
              type="button"
              className="icon-button subtle"
              style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)' }}
              onClick={() => setShowPw(!showPw)}
              aria-label={showPw ? 'Hide password' : 'Show password'}
            >
              {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>

          {error && (
            <p className="error-shake" style={{ fontSize: 12, color: 'var(--danger)', margin: '8px 0 0' }}>{error}</p>
          )}

          <div className="diary-edit-actions" style={{ marginTop: 18 }}>
            <button
              type="button"
              className="export-btn"
              style={{ background: 'var(--accent)', color: 'var(--on-accent)', border: 'none', fontWeight: 700 }}
              onClick={handleSubmit}
              disabled={loading || !password}
            >
              {loading ? 'Verifying…' : 'Unlock'}
            </button>
            <button type="button" className="export-btn" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
