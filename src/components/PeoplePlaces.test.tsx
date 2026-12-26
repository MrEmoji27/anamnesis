// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PeoplePlaces } from './PeoplePlaces';
import { useNamesStore } from '../services/names';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { onOpenNameRequest } from '../document/dayLinkEvents';
import type { Entry } from '../types';

afterEach(cleanup);

const s = () => useNamesStore.getState();
const entry = (date: string, content: string): Entry => ({
  id: `e-${date}`, date, title: '', content, tags: [], bookmarked: false, createdAt: '', updatedAt: '', documentFormat: 'html',
});

let mom = '';
beforeEach(async () => {
  localStorage.clear();
  s().clear();
  await s().load('d1');
  mom = s().create('Mom')!.id;
  s().create('Lisbon', 'place');
  s().create('Dad');
  useChronicleStore.setState({ entries: [
    entry('2026-09-01', `<p><name-mention data-name-id="${mom}">Mom</name-mention></p>`),
    entry('2026-09-02', `<p><name-mention data-name-id="${mom}">Mom</name-mention></p>`),
  ] });
});

describe('PeoplePlaces', () => {
  it('groups names by kind with their day counts', () => {
    render(<PeoplePlaces open onClose={() => {}} />);
    // By role: every label also appears as an option in the other rows' merge lists.
    const people = screen.getByRole('region', { name: 'People' });
    expect(within(people).getByRole('button', { name: 'Mom' })).toBeTruthy();
    expect(within(people).getByText('2 days')).toBeTruthy();
    expect(within(people).getByRole('button', { name: 'Dad' })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Places' })).getByRole('button', { name: 'Lisbon' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Topics' })).toBeNull();
  });

  it('filters by label', () => {
    render(<PeoplePlaces open onClose={() => {}} />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter names' }), { target: { value: 'lis' } });
    expect(screen.queryByRole('button', { name: 'Mom' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Lisbon' })).toBeTruthy();
  });

  it('opens a name', () => {
    const seen = vi.fn();
    const off = onOpenNameRequest(seen);
    render(<PeoplePlaces open onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mom' }));
    expect(seen).toHaveBeenCalledWith(mom);
    off();
  });

  it('renames, and says why when the label is taken', () => {
    render(<PeoplePlaces open onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rename Mom' }));
    const input = screen.getByRole('textbox', { name: 'New name for Mom' });
    fireEvent.change(input, { target: { value: 'dad' } });
    act(() => { fireEvent.keyDown(input, { key: 'Enter' }); });
    expect(screen.getByRole('alert').textContent).toMatch(/already called that/);
    fireEvent.change(input, { target: { value: 'Mum' } });
    act(() => { fireEvent.keyDown(input, { key: 'Enter' }); });
    expect(s().byId.get(mom)?.label).toBe('Mum');
  });

  it('changes a kind, moving the name to its group', () => {
    render(<PeoplePlaces open onClose={() => {}} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Kind of Dad' }), { target: { value: 'topic' } });
    expect(within(screen.getByRole('region', { name: 'Topics' })).getByRole('button', { name: 'Dad' })).toBeTruthy();
  });

  it('merges one name into another', () => {
    render(<PeoplePlaces open onClose={() => {}} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Merge Dad into' }), { target: { value: mom } });
    expect(s().byId.get(s().names.find(n => n.label === 'Dad')!.id)?.mergedInto).toBe(mom);
    expect(screen.queryByRole('button', { name: 'Dad' })).toBeNull();
  });

  it('deletes after asking, and leaves entries alone', () => {
    const before = useChronicleStore.getState().entries;
    render(<PeoplePlaces open onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete Mom' }));
    expect(s().byId.has(mom)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete Mom' }));
    expect(s().byId.has(mom)).toBe(false);
    expect(useChronicleStore.getState().entries).toBe(before);
  });

  it('explains how to add a name when there are none', async () => {
    localStorage.clear();
    s().clear();
    await s().load('d2');
    render(<PeoplePlaces open onClose={() => {}} />);
    expect(screen.getByText('No names yet. Type @ and a name while writing to add one.')).toBeTruthy();
  });
});
