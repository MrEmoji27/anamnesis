// @vitest-environment jsdom
// The browser build's localStorage path, which runs the same store logic as
// the app's SQLite path.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveName, activeNames } from './nameModel';
import { mergeNamesFromBackup, namesForBackup, storeLabels, useNamesStore } from './names';

const s = () => useNamesStore.getState();
const stored = (diaryId = 'd1') => JSON.parse(localStorage.getItem(`anamnesis.names.${diaryId}`) ?? '[]');

beforeEach(async () => {
  localStorage.clear();
  s().clear();
  await s().load('d1');
});

describe('useNamesStore', () => {
  it('creates a name and finds it again after a reload', async () => {
    const mom = s().create('  Mom ')!;
    expect(mom).toMatchObject({ label: 'Mom', kind: 'person', diaryId: 'd1', mergedInto: null });
    expect(mom.id).toMatch(/^n_[0-9a-f]{12}$/);
    await Promise.resolve();
    s().clear();
    await s().load('d1');
    expect(s().names.map(n => n.label)).toEqual(['Mom']);
  });

  it('gives back the existing name rather than making a second "mom"', () => {
    const mom = s().create('Mom')!;
    expect(s().create('mom')).toBe(mom);
    expect(s().names).toHaveLength(1);
  });

  it('refuses an empty name', () => {
    expect(s().create('   ')).toBeNull();
    expect(s().names).toEqual([]);
  });

  it('keeps names to their own diary', async () => {
    s().create('Mom');
    await s().load('d2');
    expect(s().names).toEqual([]);
    expect(stored('d2')).toEqual([]);
  });

  it('renames, and refuses a label another name already has', () => {
    const mom = s().create('Mom')!;
    s().create('Dad');
    expect(s().rename(mom.id, 'Mum')).toBe(true);
    expect(s().byId.get(mom.id)?.label).toBe('Mum');
    expect(s().rename(mom.id, 'dad')).toBe(false);
    expect(stored().find((n: { id: string }) => n.id === mom.id).label).toBe('Mum');
  });

  it('changes a kind', () => {
    const lisbon = s().create('Lisbon')!;
    s().setKind(lisbon.id, 'place');
    expect(s().byId.get(lisbon.id)?.kind).toBe('place');
  });

  it('merges, so mentions of the old name mean the new one', () => {
    const typo = s().create('Mmo')!;
    const mom = s().create('Mom')!;
    expect(s().merge(typo.id, mom.id)).toBe(true);
    expect(resolveName(s().byId, typo.id)?.id).toBe(mom.id);
    expect(activeNames(s().names).map(n => n.id)).toEqual([mom.id]);
  });

  it('will not merge a name into itself, directly or through a chain', () => {
    const a = s().create('A')!;
    const b = s().create('B')!;
    expect(s().merge(a.id, a.id)).toBe(false);
    s().merge(b.id, a.id);
    expect(s().merge(a.id, b.id)).toBe(false);
    expect(s().byId.get(a.id)?.mergedInto).toBeNull();
  });

  it('deleting a name deletes the names merged into it, whose mentions meant it', () => {
    const typo = s().create('Mmo')!;
    const mom = s().create('Mom')!;
    const dad = s().create('Dad')!;
    s().merge(typo.id, mom.id);
    s().remove(mom.id);
    expect(s().names.map(n => n.id)).toEqual([dad.id]);
    expect(storeLabels.labelOf(typo.id)).toBeNull();
    expect(stored().map((n: { id: string }) => n.id)).toEqual([dad.id]);
  });

  it('tells the editor when labels change, and what they are now', () => {
    const mom = s().create('Mom')!;
    const seen = vi.fn();
    const off = storeLabels.subscribe(seen);
    s().rename(mom.id, 'Mum');
    expect(seen).toHaveBeenCalled();
    expect(storeLabels.labelOf(mom.id)).toBe('Mum');
    off();
  });

  it('creates nothing when no diary is loaded', () => {
    s().clear();
    expect(s().create('Mom')).toBeNull();
  });
});

describe('names in backups', () => {
  it('carries the names out, and brings them into an empty diary', async () => {
    const mom = s().create('Mom')!;
    const typo = s().create('Mmo')!;
    s().merge(typo.id, mom.id);
    const carried = await namesForBackup('d1');
    expect(carried.map(n => n.label).sort()).toEqual(['Mmo', 'Mom']);

    expect(await mergeNamesFromBackup('d2', JSON.parse(JSON.stringify(carried)))).toBe(2);
    await s().load('d2');
    expect(s().names.every(n => n.diaryId === 'd2')).toBe(true);
    // The merge came along: a mention of the typo still means Mom.
    expect(storeLabels.labelOf(typo.id)).toBe('Mom');
  });

  it('lets the newer of two versions of a name win, either way round', async () => {
    const mom = s().create('Mom')!;
    const older = { ...mom, label: 'Mother', updatedAt: '2000-01-01T00:00:00.000Z' };
    expect(await mergeNamesFromBackup('d1', [older])).toBe(0);
    expect(storeLabels.labelOf(mom.id)).toBe('Mom');
    const newer = { ...mom, label: 'Mum', updatedAt: '2999-01-01T00:00:00.000Z' };
    expect(await mergeNamesFromBackup('d1', [newer])).toBe(1);
    // The open diary shows it without a reload.
    expect(storeLabels.labelOf(mom.id)).toBe('Mum');
  });

  it('ignores what is not a name, and a backup with no names at all', async () => {
    expect(await mergeNamesFromBackup('d1', undefined)).toBe(0);
    expect(await mergeNamesFromBackup('d1', ['nonsense', { label: 'No id' }, null])).toBe(0);
    expect(s().names).toEqual([]);
  });
});
