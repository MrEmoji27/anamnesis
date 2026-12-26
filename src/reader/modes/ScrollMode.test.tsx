// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScrollMode, windowOf } from './ScrollMode';
import type { Entry } from '../../types';

vi.mock('../../services/mediaStorage', () => ({
  mediaStorage: { getForEntry: vi.fn(async () => []) },
}));

afterEach(cleanup);

const many = Array.from({ length: 500 }, (_, i) => ({
  id: `e${i}`, date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
  title: '', content: `<p>entry ${i}</p>`, tags: [],
  bookmarked: false, createdAt: '', updatedAt: '', documentFormat: 'html',
})) as Entry[];

describe('windowOf', () => {
  it('renders a slice, not the whole diary', () => {
    const { from, to } = windowOf(0, 500, 20);
    expect(to - from).toBeLessThanOrEqual(21);
  });

  it('never runs past either end', () => {
    expect(windowOf(0, 500, 20).from).toBe(0);
    expect(windowOf(499, 500, 20).to).toBe(500);
    expect(windowOf(0, 0, 20)).toEqual({ from: 0, to: 0 });
  });

  it('keeps the current entry inside the window', () => {
    for (const i of [0, 1, 250, 498, 499]) {
      const { from, to } = windowOf(i, 500, 20);
      expect(i, `index ${i}`).toBeGreaterThanOrEqual(from);
      expect(i, `index ${i}`).toBeLessThan(to);
    }
  });

  it('clamps an index that is already out of range', () => {
    expect(windowOf(9999, 500, 20).to).toBe(500);
    expect(windowOf(-40, 500, 20).from).toBe(0);
  });
});

describe('ScrollMode', () => {
  it('renders a window rather than every entry', async () => {
    const { container } = render(<ScrollMode entries={many} index={0} onIndexChange={() => {}} />);
    await waitFor(() => expect(container.querySelectorAll('.reader-scroll__entry').length)
      .toBeGreaterThan(0));
    expect(container.querySelectorAll('.reader-scroll__entry').length).toBeLessThan(60);
  });

  it('puts a date rule above each entry', async () => {
    render(<ScrollMode entries={many.slice(0, 3)} index={0} onIndexChange={() => {}} />);
    await waitFor(() => expect(screen.getAllByRole('separator').length).toBe(3));
  });
});
