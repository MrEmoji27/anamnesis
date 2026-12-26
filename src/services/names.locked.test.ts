// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// A diary with a password whose key is not in memory.
vi.mock('./diaryEncryption', async importOriginal => ({
  ...(await importOriginal<typeof import('./diaryEncryption')>()),
  hasEncryption: () => true,
  getDataKey: async () => null,
}));

import { useNamesStore } from './names';

describe('a locked diary', () => {
  it('reads no names, creates none, and leaves what is stored alone', async () => {
    const before = JSON.stringify([{ id: 'n_1', label: 'Mom', kind: 'person', createdAt: 'c', updatedAt: 'u' }]);
    localStorage.setItem('anamnesis.names.d1', before);
    await useNamesStore.getState().load('d1');
    expect(useNamesStore.getState().locked).toBe(true);
    expect(useNamesStore.getState().names).toEqual([]);
    expect(useNamesStore.getState().create('Dad')).toBeNull();
    expect(useNamesStore.getState().rename('n_1', 'Mum')).toBe(false);
    expect(localStorage.getItem('anamnesis.names.d1')).toBe(before);
  });
});
