/**
 * v0.8.2 - the reading mode registry.
 *
 * A mode owns layout and nothing else. Which entry is open, prev and next,
 * Escape, focus restore and the keyboard map all live in ReaderShell, so
 * adding a fourth mode is one file and one entry here.
 */
import type { ComponentType } from 'react';
import type { Entry } from '../types';
import { PageMode } from './modes/PageMode';
import { ScrollMode } from './modes/ScrollMode';
import { SpreadMode } from './modes/SpreadMode';

export type ReaderModeId = 'page' | 'scroll' | 'spread';

/**
 * What prev and next mean, which is not the same in every mode.
 *
 * 'entry'      - arrows move between entries
 * 'page'       - arrows move between pages, which may sit inside one entry
 * 'continuous' - there is nothing to step; the reader scrolls
 */
export type ReaderNavigation = 'entry' | 'page' | 'continuous';

export type ReaderModeProps = {
  /** Already filtered and ordered by the shell. */
  entries: Entry[];
  index: number;
  onIndexChange: (index: number) => void;
  /**
   * A mode with steps of its own registers a handler here and returns true to
   * consume an arrow press.
   *
   * The book mode has pages inside an entry, so its arrows have to turn pages
   * and only move to the next entry once there are none left. Without this the
   * shell stepped the entry every time and the arrows skipped whole entries,
   * which is not what 'page' navigation is supposed to mean.
   */
  registerStep?: (fn: ((delta: number) => boolean) | null) => void;
};

export type ReaderMode = {
  id: ReaderModeId;
  label: string;
  hint: string;
  navigation: ReaderNavigation;
  render: ComponentType<ReaderModeProps>;
};

/** Grows as each mode lands. Order is the order the chooser shows them in. */
export const READER_MODES: ReaderMode[] = [
  {
    id: 'page',
    label: 'One page',
    hint: 'One entry at a time, like a page you turn.',
    navigation: 'entry',
    render: PageMode,
  },
  {
    id: 'scroll',
    label: 'Continuous',
    hint: 'Every entry in one flow, newest first, with a date between them.',
    navigation: 'continuous',
    render: ScrollMode,
  },
  {
    id: 'spread',
    label: 'Book',
    hint: 'Two pages side by side, turned one spread at a time.',
    navigation: 'page',
    render: SpreadMode,
  },
];

export function readerMode(id: string): ReaderMode {
  return READER_MODES.find(m => m.id === id) ?? READER_MODES[0];
}
