// ─────────────────────────────────────────────────────────────────────────────
// API key vault — the ONLY door for provider credentials.
//
// Contract (enforced by review + tests, keep it that way):
//   1. Keys live here, in memory only, until real OS-keychain storage lands.
//   2. Keys must NEVER be placed on the Settings object: settings are persisted
//      as plain JSON to localStorage and would leak them to anything that can
//      read profile storage.
//   3. Keys must NEVER appear in backups, exports, logs, or error messages.
//      settingsService additionally strips credential-like fields defensively.
//
// When cloud engines ship, persistence moves behind a Tauri command backed by
// the OS keychain (or DPAPI-protected file). This interface stays identical.
// ─────────────────────────────────────────────────────────────────────────────

export type ApiProvider = 'openai' | 'elevenlabs' | 'groq';

const keys = new Map<ApiProvider, string>();

/** Redact a secret for safe display/logging: keep a short prefix only. */
export function redactKey(key: string): string {
  if (!key) return '(empty)';
  const head = key.slice(0, 4);
  return `${head}…${'•'.repeat(8)} (${key.length} chars)`;
}

export function setApiKey(provider: ApiProvider, key: string): void {
  const trimmed = key.trim();
  if (!trimmed) {
    keys.delete(provider);
    return;
  }
  keys.set(provider, trimmed);
}

export function getApiKey(provider: ApiProvider): string | null {
  return keys.get(provider) ?? null;
}

export function hasApiKey(provider: ApiProvider): boolean {
  return keys.has(provider);
}

export function deleteApiKey(provider: ApiProvider): void {
  keys.delete(provider);
}

/** Wipe everything (used on lock/app-exit paths if needed later). */
export function clearAllApiKeys(): void {
  keys.clear();
}
