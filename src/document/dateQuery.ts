// v0.9.0 - what someone types after "@" turned into a day. Pure, and every
// relative word is relative to `base`, the date of the entry being written,
// never to today: a link written on 3 September keeps meaning 2 September.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTH_NAMES = MONTHS.map(m => m[0].toUpperCase() + m.slice(1));
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m, d];
}

function valid(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function isIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return !!m && valid(+m[1], +m[2], +m[3]);
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = parts(date);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

const weekday = (date: string) => {
  const [y, m, d] = parts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

/** Always absolute: "Sat 12 September 2026". */
export function formatDayLabel(date: string): string {
  const [y, m, d] = parts(date);
  return `${DAY_NAMES[weekday(date)]} ${d} ${MONTH_NAMES[m - 1]} ${y}`;
}

function month(word: string): number | null {
  if (word.length < 3) return null;
  const i = MONTHS.findIndex(m => m.startsWith(word) || (word === 'sept' && m === 'september'));
  return i < 0 ? null : i + 1;
}

function fullYear(y: string): number {
  return y.length === 2 ? 2000 + Number(y) : Number(y);
}

/** Day and month with no year: the most recent such date on or before `base`. */
function recent(m: number, d: number, base: string): string | null {
  const [by] = parts(base);
  for (const y of [by, by - 1]) {
    if (valid(y, m, d) && iso(y, m, d) <= base) return iso(y, m, d);
  }
  // 29 February: walk back to the last leap year.
  for (let y = by - 2; y >= by - 8; y--) if (valid(y, m, d)) return iso(y, m, d);
  return null;
}

function dayMonthYear(d: number, m: number | null, y: string | undefined, base: string): string | null {
  if (!m) return null;
  if (y !== undefined) {
    const Y = fullYear(y);
    return valid(Y, m, d) ? iso(Y, m, d) : null;
  }
  return valid(2000, m, d) ? recent(m, d, base) : null; // 2000 was a leap year
}

export function parseDateQuery(query: string, base: string): string[] {
  const q = query.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
  if (!q || !isIsoDate(base)) return [];
  const one = (v: string | null) => (v && isIsoDate(v) ? [v] : []);

  if (q === 'today') return [base];
  if (q === 'yesterday') return [addDays(base, -1)];
  if (q === 'tomorrow') return [addDays(base, 1)];

  let m = /^(\d{1,3}) (day|days|week|weeks) ago$/.exec(q);
  if (m) return +m[1] > 0 ? [addDays(base, -Number(m[1]) * (m[2].startsWith('week') ? 7 : 1))] : [];

  m = /^(last )?([a-z]+)$/.exec(q);
  if (m && WEEKDAYS.includes(m[2])) {
    const target = WEEKDAYS.indexOf(m[2]);
    let back = (weekday(base) - target + 7) % 7;
    if (m[1] && back === 0) back = 7;
    return [addDays(base, -back)];
  }

  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(q);
  if (m) return one(valid(+m[1], +m[2], +m[3]) ? iso(+m[1], +m[2], +m[3]) : null);

  m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/.exec(q);
  if (m) return one(dayMonthYear(+m[1], +m[2] >= 1 && +m[2] <= 12 ? +m[2] : null, m[3], base));

  m = /^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/.exec(q);
  if (m) return one(dayMonthYear(+m[1], month(m[2]), m[3], base));

  m = /^([a-z]+) (\d{1,2})(?: (\d{4}))?$/.exec(q);
  if (m) return one(dayMonthYear(+m[2], month(m[1]), m[3], base));

  return [];
}
