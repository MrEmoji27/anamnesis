// v0.9.0 - the "@" menu: names, then days, then making a new name.
// Like the slash menu, RichEditor owns detection and keys; this is the list.
import { useEffect, useRef } from 'react';
import { CalendarDays, Hash, MapPin, Plus, User } from 'lucide-react';
import { formatDayLabel, parseDateQuery } from '../document/dateQuery';
import type { NameUsage } from '../document/linkIndex';
import { activeNames, cleanLabel } from '../services/nameModel';
import type { DiaryName, NameKind } from '../types';

export type DayItem = { kind: 'day'; date: string; label: string; hasEntry: boolean };
export type NameItem = { kind: 'name'; id: string; label: string; nameKind: NameKind; days: number };
export type CreateItem = { kind: 'create'; label: string };
export type MentionItem = NameItem | DayItem | CreateItem;

/** What the menu needs to know about names. `usage` is only asked for while the menu is open. */
export type MentionNames = {
  names: DiaryName[];
  canCreate: boolean;
  usage: () => ReadonlyMap<string, NameUsage>;
  create: (label: string) => DiaryName | null;
};

const NAME_LIMIT = 6;

/** The query after an "@" that starts a word, up to three words; else null. */
export function detectMentionQuery(textBefore: string): string | null {
  const m = /(?:^|\s)@([^\s@]*(?: [^\s@]+){0,2})$/.exec(textBefore);
  return m ? m[1] : null;
}

export function dayMenuItems(query: string, base: string, hasEntryOn: (date: string) => boolean): DayItem[] {
  return parseDateQuery(query, base).map(date => ({ kind: 'day', date, label: formatDayLabel(date), hasEntry: hasEntryOn(date) }));
}

/** Names whose current label contains the query, most recently used first, then A to Z. */
export function nameMenuItems(query: string, names: DiaryName[], usage: ReadonlyMap<string, NameUsage>, limit = NAME_LIMIT): NameItem[] {
  const q = query.trim().toLowerCase();
  const last = (id: string) => usage.get(id)?.last ?? '';
  return activeNames(names)
    .filter(n => !q || n.label.toLowerCase().includes(q))
    .sort((a, b) => (last(a.id) < last(b.id) ? 1 : last(a.id) > last(b.id) ? -1 : a.label.localeCompare(b.label)))
    .slice(0, limit)
    .map(n => ({ kind: 'name', id: n.id, label: n.label, nameKind: n.kind, days: usage.get(n.id)?.count ?? 0 }));
}

export function mentionMenuItems(query: string, base: string, hasEntryOn: (date: string) => boolean, names?: MentionNames): MentionItem[] {
  const days = dayMenuItems(query, base, hasEntryOn);
  if (!names) return days;
  const found = nameMenuItems(query, names.names, names.names.length ? names.usage() : new Map());
  const label = cleanLabel(query);
  const exists = activeNames(names.names).some(n => n.label.toLowerCase() === label.toLowerCase());
  const create: CreateItem[] = names.canCreate && label && !exists ? [{ kind: 'create', label }] : [];
  return [...found, ...days, ...create];
}

/**
 * Which item Enter picks before any arrow key. None when all that is on offer
 * is making a name out of several words: "@Mom went home" and Enter is far
 * more likely the end of a sentence than a new name. Arrow keys still reach it.
 */
export function defaultMentionIndex(items: MentionItem[], query: string): number {
  if (items.length === 0) return -1;
  return items[0].kind === 'create' && /\s/.test(query.trim()) ? -1 : 0;
}

const KIND_ICON = { person: User, place: MapPin, topic: Hash } as const;
const KIND_WORD = { person: 'Person', place: 'Place', topic: 'Topic' } as const;

const keyOf = (item: MentionItem) => (item.kind === 'day' ? `d:${item.date}` : item.kind === 'name' ? `n:${item.id}` : 'create');

type Props = {
  items: MentionItem[];
  index: number;
  left: number;
  top: number;
  onPick: (item: MentionItem) => void;
  onHoverIndex: (i: number) => void;
};

export function MentionMenu({ items, index, left, top, onPick, onHoverIndex }: Props) {
  const activeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { activeRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [index, items]);
  return (
    <div className="slash-menu mention-menu" style={{ position: 'fixed', left, top }} role="listbox" aria-label="Link a name or a day">
      {items.length === 0 && (
        <p className="mention-menu__hint">Type a name or a day: Mom, 12 sep, yesterday</p>
      )}
      {items.map((item, i) => {
        const Icon = item.kind === 'day' ? CalendarDays : item.kind === 'name' ? KIND_ICON[item.nameKind] : Plus;
        const label = item.kind === 'create' ? `Create “${item.label}”` : item.label;
        const hint = item.kind === 'day'
          ? (item.hasEntry ? 'Has an entry' : 'Nothing written yet')
          : item.kind === 'name'
            ? `${KIND_WORD[item.nameKind]} · ${item.days} ${item.days === 1 ? 'day' : 'days'}`
            : 'New person, you can change this later';
        return (
          <button
            key={keyOf(item)}
            ref={i === index ? activeRef : undefined}
            type="button"
            role="option"
            aria-selected={i === index}
            className={`slash-menu__item${i === index ? ' is-active' : ''}`}
            // Move, not enter: the menu opens under a pointer that is resting
            // in the editor, and that must not change what Enter picks.
            onMouseMove={() => { if (i !== index) onHoverIndex(i); }}
            onMouseDown={e => { e.preventDefault(); onPick(item); }}
          >
            <span className="slash-menu__icon"><Icon size={15} /></span>
            <span className="slash-menu__text">
              <span className="slash-menu__label">{label}</span>
              <span className="slash-menu__hint">{hint}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
