import type { Entry } from '../types';
import { writtenEntries } from '../services/blankEntries';
import { useChronicleStore } from './useChronicleStore';

/** The same list, for code that runs outside a render. */
export function getWrittenEntries(): Entry[] {
  const s = useChronicleStore.getState();
  return writtenEntries(s.entries, s.audioNotes, s.mediaEntryIds);
}

/** The entries to count and to show. `state.entries` is every row, blank ones too. */
export function useWrittenEntries(): Entry[] {
  return useChronicleStore(s => writtenEntries(s.entries, s.audioNotes, s.mediaEntryIds));
}
