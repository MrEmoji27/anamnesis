// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NamePage } from './NamePage';
import { useNamesStore } from '../services/names';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { onOpenDayRequest } from '../document/dayLinkEvents';
import type { Entry } from '../types';

afterEach(cleanup);

const mention = (id: string) => `<name-mention data-name-id="${id}">x</name-mention>`;
const entry = (date: string, content: string): Entry => ({
  id: `e-${date}`, date, title: '', content, tags: [], bookmarked: false, createdAt: '', updatedAt: '', documentFormat: 'html',
});

let mom = '';
beforeEach(async () => {
  localStorage.clear();
  useNamesStore.getState().clear();
  await useNamesStore.getState().load('d1');
  mom = useNamesStore.getState().create('Mom')!.id;
});

describe('NamePage', () => {
  it('lists every day that mentions the name, grouped by year and month, with context', () => {
    useChronicleStore.setState({ entries: [
      entry('2025-12-24', `<p>Carols with ${mention(mom)} at home.</p>`),
      entry('2026-09-01', `<p>Tea with ${mention(mom)}.</p>`),
      entry('2026-09-05', `<p>Called ${mention(mom)} twice.</p>`),
    ] });
    render(<NamePage nameId={mom} onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'Mom' })).toBeTruthy();
    expect(screen.getByText('Mentioned on 3 days · first Wed 24 December 2025 · last Sat 5 September 2026')).toBeTruthy();
    const headings = screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent);
    expect(headings).toEqual(['2026', '2025']);
    expect(screen.getByText('September')).toBeTruthy();
    expect(screen.getByText('December')).toBeTruthy();
    expect(screen.getAllByText('Mom', { selector: 'mark' })).toHaveLength(3);
  });

  it('goes to a day when a row is clicked', () => {
    useChronicleStore.setState({ entries: [entry('2026-09-01', `<p>Tea with ${mention(mom)}.</p>`)] });
    const seen = vi.fn();
    const off = onOpenDayRequest(seen);
    render(<NamePage nameId={mom} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Tue 1 September 2026/ }));
    expect(seen).toHaveBeenCalledWith('2026-09-01');
    off();
  });

  it('renames when the name is clicked', () => {
    useChronicleStore.setState({ entries: [] });
    render(<NamePage nameId={mom} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rename Mom' }));
    const input = screen.getByRole('textbox', { name: 'New name for Mom' });
    fireEvent.change(input, { target: { value: 'Mum' } });
    act(() => { fireEvent.keyDown(input, { key: 'Enter' }); });
    expect(useNamesStore.getState().byId.get(mom)?.label).toBe('Mum');
    expect(screen.getByRole('dialog', { name: 'Mum' })).toBeTruthy();
  });

  it('changes the kind', () => {
    useChronicleStore.setState({ entries: [] });
    render(<NamePage nameId={mom} onClose={() => {}} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Kind' }), { target: { value: 'place' } });
    expect(useNamesStore.getState().byId.get(mom)?.kind).toBe('place');
  });

  it('says so when nothing mentions it yet', () => {
    useChronicleStore.setState({ entries: [] });
    render(<NamePage nameId={mom} onClose={() => {}} />);
    expect(screen.getByText('Not mentioned in any entry yet')).toBeTruthy();
  });

  it('shows the name a merged name now means', () => {
    const typo = useNamesStore.getState().create('Mmo')!.id;
    useNamesStore.getState().merge(typo, mom);
    useChronicleStore.setState({ entries: [] });
    render(<NamePage nameId={typo} onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'Mom' })).toBeTruthy();
  });
});
