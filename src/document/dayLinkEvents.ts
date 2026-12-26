// v0.9.0 - one way to ask the app to go to a day, from the editor, the
// reader or the "Mentioned on" list, without threading callbacks through
// every component in between. App listens and navigates.
import { isIsoDate } from './dateQuery';

const EVENT = 'anamnesis:open-day';

export function requestOpenDay(date: string): void {
  window.dispatchEvent(new CustomEvent<string>(EVENT, { detail: date }));
}

export function onOpenDayRequest(fn: (date: string) => void): () => void {
  // Only real dates get through: a malformed link in imported HTML must not
  // set the calendar to an invalid date.
  const handler = (e: Event) => {
    const date = (e as CustomEvent<string>).detail;
    if (typeof date === 'string' && isIsoDate(date)) fn(date);
  };
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}

/** Opens the day of a day link under `target`, if there is one. For readers. */
export function openDayLinkAt(target: EventTarget | null): boolean {
  const el = (target as HTMLElement | null)?.closest?.('day-link[data-date]');
  if (!el) return false;
  requestOpenDay(el.getAttribute('data-date')!);
  return true;
}

/** Display HTML for readers: day links become reachable with Tab. */
export function focusableDayLinks(html: string): string {
  return html.replace(/<day-link /g, '<day-link tabindex="0" role="link" ');
}

// v0.9.0 - names: one way to ask for a name's page, the same way as days.
const NAME_EVENT = 'anamnesis:open-name';

export function requestOpenName(id: string): void {
  window.dispatchEvent(new CustomEvent<string>(NAME_EVENT, { detail: id }));
}

export function onOpenNameRequest(fn: (id: string) => void): () => void {
  const handler = (e: Event) => {
    const id = (e as CustomEvent<string>).detail;
    if (typeof id === 'string' && id) fn(id);
  };
  window.addEventListener(NAME_EVENT, handler);
  return () => window.removeEventListener(NAME_EVENT, handler);
}

/** Opens the name under `target`, unless it is a name that has been deleted. For readers. */
export function openNameMentionAt(target: EventTarget | null): boolean {
  const el = (target as HTMLElement | null)?.closest?.('name-mention[data-name-id]');
  if (!el || el.classList.contains('is-orphan')) return false;
  requestOpenName(el.getAttribute('data-name-id')!);
  return true;
}

const NAME_MENTION_RE = /<name-mention\b([^>]*?)\bdata-name-id="([^"]*)"([^>]*)>([\s\S]*?)<\/name-mention>/g;
const escapeText = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Display HTML for readers: links reachable with Tab, and every name showing
 * what it is called now. A deleted name stays as the words it was saved with.
 */
export function displayLinks(html: string, labelOf: (id: string) => string | null): string {
  return focusableDayLinks(html).replace(NAME_MENTION_RE, (_m, before: string, id: string, after: string, stored: string) => {
    const label = labelOf(id);
    if (label === null) return `<name-mention${before}data-name-id="${id}"${after} class="is-orphan">${stored}</name-mention>`;
    return `<name-mention tabindex="0" role="link"${before}data-name-id="${id}"${after}>${escapeText(label)}</name-mention>`;
  });
}

/**
 * v0.9.0 - the same HTML with every name saying what it is called now, and
 * nothing else changed. For exports: an entry not opened since a rename still
 * carries the old words, and a file that leaves the app should not.
 */
export function withCurrentNames(html: string, labelOf: (id: string) => string | null): string {
  return html.replace(NAME_MENTION_RE, (m, before: string, id: string, after: string) => {
    const label = labelOf(id);
    return label === null ? m : `<name-mention${before}data-name-id="${id}"${after}>${escapeText(label)}</name-mention>`;
  });
}
