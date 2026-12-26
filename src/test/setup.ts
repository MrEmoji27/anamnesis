// Vitest's Node runtime exposes an experimental localStorage accessor that can
// shadow jsdom's implementation. Bind the browser storage objects explicitly so
// tests exercise the same fallback storage path as browser development.
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: key => data.get(key) ?? null,
    key: index => Array.from(data.keys())[index] ?? null,
    removeItem: key => { data.delete(key); },
    setItem: (key, value) => { data.set(String(key), String(value)); },
  };
}

function getStorage(name: 'localStorage' | 'sessionStorage'): Storage {
  try {
    const value = typeof window !== 'undefined' ? window[name] : undefined;
    if (value && typeof value.clear === 'function') return value;
  } catch {
    // Node's experimental storage accessor can throw without a storage file.
  }
  return memoryStorage();
}

const local = getStorage('localStorage');
const session = getStorage('sessionStorage');
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local });
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: session });
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'localStorage', { configurable: true, value: local });
  Object.defineProperty(window, 'sessionStorage', { configurable: true, value: session });
}
