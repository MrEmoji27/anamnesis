// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DayLinkHover } from './DayLinkHover';
import { EntryReader } from './EntryReader';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { onOpenDayRequest, onOpenNameRequest, requestOpenDay } from '../document/dayLinkEvents';
import { useNamesStore } from '../services/names';
import { indexNames } from '../services/nameModel';

afterEach(cleanup);

describe('DayLinkHover', () => {
  it('previews the linked day on hover and on focus', () => {
    useChronicleStore.setState({ entries: [{ id: 'a', date: '2026-09-01', title: 'Walk', content: '<p>By the water.</p>', tags: [], bookmarked: false, createdAt: '', updatedAt: '', documentFormat: 'html' }] });
    const host = document.createElement('div');
    host.innerHTML = '<p><day-link data-date="2026-09-01" tabindex="0">x</day-link> <day-link data-date="2026-09-09">y</day-link></p>';
    document.body.append(host);
    render(<DayLinkHover container={host} />);
    const [a, b] = host.querySelectorAll('day-link');
    act(() => { a.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    expect(screen.getByText('Walk')).toBeTruthy();
    expect(screen.getByText('By the water.')).toBeTruthy();
    act(() => { b.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    expect(screen.getByText('Nothing written yet')).toBeTruthy();
    host.remove();
  });
});

describe('the in-pane read view', () => {
  it('opens a linked day when a day link is clicked, and lets Tab reach it', () => {
    const seen = vi.fn();
    const off = onOpenDayRequest(seen);
    const { container } = render(
      <EntryReader date="2026-09-03" html={'<p>see <day-link data-date="2026-09-01">x</day-link></p>'}
        media={[]} words={2} showReadingTime={false} onOpenMedia={() => {}} />,
    );
    const link = container.querySelector('day-link')!;
    expect(link.getAttribute('tabindex')).toBe('0');
    fireEvent.click(link);
    expect(seen).toHaveBeenCalledWith('2026-09-01');
    off();
  });
});

describe('DayLinkHover after following a link', () => {
  const setup = (editable = false) => {
    useChronicleStore.setState({ entries: [] });
    const host = document.createElement('div');
    if (editable) host.setAttribute('contenteditable', 'true');
    host.innerHTML = '<p><day-link data-date="2026-09-01">x</day-link></p>';
    document.body.append(host);
    render(<DayLinkHover container={host} />);
    act(() => { host.querySelector('day-link')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    return host;
  };

  it('goes away when the link is clicked', () => {
    const host = setup();
    expect(screen.queryByRole('tooltip')).not.toBeNull();
    act(() => { host.querySelector('day-link')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
    expect(screen.queryByRole('tooltip')).toBeNull();
    host.remove();
  });

  it('goes away when any day is opened', () => {
    const host = setup();
    act(() => { requestOpenDay('2026-09-01'); });
    expect(screen.queryByRole('tooltip')).toBeNull();
    host.remove();
  });

  it('tells the writer how to open a link from the editor', () => {
    const host = setup(true);
    expect(screen.getByText('Ctrl+click or Enter to open')).toBeTruthy();
    host.remove();
  });
});

const mumName = { id: 'n_mom', diaryId: 'd1', label: 'Mum', kind: 'person' as const, mergedInto: null, createdAt: '', updatedAt: '' };

describe('name previews', () => {
  it('previews a name with how often and when it was last mentioned', () => {
    useNamesStore.setState({ names: [mumName], byId: indexNames([mumName]) });
    useChronicleStore.setState({ entries: [
      { id: 'a', date: '2026-09-01', title: '', content: '<p><name-mention data-name-id="n_mom">Mom</name-mention></p>', tags: [], bookmarked: false, createdAt: '', updatedAt: '', documentFormat: 'html' },
      { id: 'b', date: '2026-09-05', title: '', content: '<p><name-mention data-name-id="n_mom">Mom</name-mention></p>', tags: [], bookmarked: false, createdAt: '', updatedAt: '', documentFormat: 'html' },
    ] });
    const host = document.createElement('div');
    host.innerHTML = '<p><name-mention data-name-id="n_mom" tabindex="0">Mom</name-mention></p>';
    document.body.append(host);
    render(<DayLinkHover container={host} />);
    act(() => { host.querySelector('name-mention')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    expect(screen.getByText('Mum')).toBeTruthy();
    expect(screen.getByText('Mentioned on 2 days · last on Sat 5 September 2026')).toBeTruthy();
    host.remove();
  });
});

describe('names in the read view', () => {
  it('shows the current label and opens the name on click', () => {
    useNamesStore.setState({ names: [mumName], byId: indexNames([mumName]) });
    const seen = vi.fn();
    const off = onOpenNameRequest(seen);
    const { container } = render(
      <EntryReader date="2026-09-01" html='<p>Tea with <name-mention data-name-id="n_mom">Mom</name-mention></p>' media={[]} words={3} onOpenMedia={() => {}} />,
    );
    const el = container.querySelector('name-mention')!;
    expect(el.textContent).toBe('Mum');
    expect(el.getAttribute('tabindex')).toBe('0');
    fireEvent.click(el);
    expect(seen).toHaveBeenCalledWith('n_mom');
    off();
  });
});
