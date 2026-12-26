// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Entry } from '../types';
import { MentionedOn } from './MentionedOn';
import * as linkIndex from '../document/linkIndex';

vi.mock('../document/linkIndex', async importOriginal => {
  const real = await importOriginal<typeof import('../document/linkIndex')>();
  return { ...real, contextOf: vi.fn(real.contextOf) };
});
import { onOpenDayRequest } from '../document/dayLinkEvents';

const entry = (date: string, content: string, title = ''): Entry => ({
  id: `e-${date}`, date, title, content, tags: [], bookmarked: false, createdAt: '', updatedAt: '', documentFormat: 'html',
});
const link = (d: string) => `<day-link data-date="${d}">x</day-link>`;

describe('MentionedOn', () => {
  afterEach(cleanup);

  it('is absent when nothing links here', () => {
    const { container } = render(<MentionedOn date="2026-09-01" entries={[entry('2026-09-01', '<p>hi</p>')]} />);
    expect(container.firstChild).toBeNull();
  });

  it('lists linking days, and opens one when clicked', () => {
    const entries = [entry('2026-09-02', `<p>back to ${link('2026-09-01')} again</p>`, 'Lake')];
    render(<MentionedOn date="2026-09-01" entries={entries} />);
    expect(screen.getByText('Mentioned on · 1 day')).toBeTruthy();
    const seen = vi.fn();
    const off = onOpenDayRequest(seen);
    fireEvent.click(screen.getByRole('button', { name: /Wed 2 September 2026/ }));
    expect(seen).toHaveBeenCalledWith('2026-09-02');
    off();
  });

  it('shows five, then all on request', () => {
    const entries = Array.from({ length: 7 }, (_, i) => entry(`2026-09-${String(i + 2).padStart(2, '0')}`, `<p>${link('2026-09-01')}</p>`));
    render(<MentionedOn date="2026-09-01" entries={entries} />);
    expect(screen.getAllByRole('button', { name: /September 2026/ })).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 7' }));
    expect(screen.getAllByRole('button', { name: /September 2026/ })).toHaveLength(7);
  });

  it('works out context only for the rows it shows, once per entry', () => {
    const spy = vi.mocked(linkIndex.contextOf);
    spy.mockClear();
    const entries = Array.from({ length: 7 }, (_, i) => entry(`2026-09-${String(i + 2).padStart(2, '0')}`, `<p>${link('2026-09-01')}</p>`));
    const { rerender } = render(<MentionedOn date="2026-09-01" entries={entries} />);
    expect(spy).toHaveBeenCalledTimes(5);
    rerender(<MentionedOn date="2026-09-01" entries={[...entries]} />);
    const results = spy.mock.results.map(r => r.value);
    expect(results[5]).toBe(results[0]); // same entry, same date: cached
  });
});
