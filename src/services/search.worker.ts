// Search worker: keeps diary-wide scanning (including HTML→text conversion for
// legacy entries) off the main thread. Holds a persistent incremental corpus so
// repeated queries only reprocess changed entries.
import { createSearchEngine, type SearchFilters } from './searchQuery';
import type { Entry } from '../types';

const engine = createSearchEngine();

self.addEventListener('message', (event: MessageEvent) => {
  const { id, entries, filters, limit } = event.data as {
    id: number;
    entries: Entry[];
    filters: SearchFilters;
    limit?: number;
  };
  const { hits, total } = engine.search(entries ?? [], filters ?? {}, limit ?? 8);
  (self as unknown as Worker).postMessage({ id, hits, total });
});
