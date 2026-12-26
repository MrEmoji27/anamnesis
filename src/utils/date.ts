export const toDateKey = (date: Date): string => {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const formatLongDate = (dateKey: string): string =>
  new Intl.DateTimeFormat('en', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(`${dateKey}T12:00:00`));

export const formatShortDate = (dateKey: string): string =>
  new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
  }).format(new Date(`${dateKey}T12:00:00`));

export const formatMonthLabel = (date: Date): string =>
  new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(date);

export const formatMonthKey = (dateKey: string): string => {
  const [year, month] = dateKey.split('-');
  return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' })
    .format(new Date(parseInt(year), parseInt(month) - 1, 1));
};

export const formatRelativeTime = (iso: string): string => {
  const diff = Date.now() - new Date(iso).getTime();
  const secs = Math.floor(diff / 1000);
  if (secs < 10) return 'just now';
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins === 1) return '1m ago';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours === 1) return '1h ago';
  if (hours < 24) return `${hours}h ago`;
  return formatShortDate(new Date(iso).toISOString().slice(0, 10));
};

/** 0 = Sunday, 1 = Monday. Matches settings.firstDayOfWeek. */
export type WeekStart = 0 | 1;

/** Weekday initials in the order a grid with this start actually shows them. */
export const weekdayLabels = (weekStart: WeekStart = 0): string[] => {
  const sunFirst = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  return weekStart === 1 ? [...sunFirst.slice(1), sunFirst[0]] : sunFirst;
};

export const getMonthDays = (monthCursor: Date, weekStart: WeekStart = 0) => {
  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  const firstDay = new Date(year, month, 1);
  const start = new Date(firstDay);
  // How far back the grid reaches to reach the start of that week. Written as a
  // positive modulo so a Sunday read Monday-first goes back six days rather
  // than forward one, which would push the 1st into the last cell of row one.
  const lead = (firstDay.getDay() - weekStart + 7) % 7;
  start.setDate(firstDay.getDate() - lead);

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return {
      date,
      key: toDateKey(date),
      inMonth: date.getMonth() === month,
      isToday: toDateKey(date) === toDateKey(new Date()),
    };
  });
};

export const getTodayButtonLabel = (selectedDateKey: string, todayKey: string): string => {
  if (selectedDateKey === todayKey) return 'Today';
  
  const today = new Date(`${todayKey}T12:00:00`);
  const selected = new Date(`${selectedDateKey}T12:00:00`);
  
  const diffTime = selected.getTime() - today.getTime();
  const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
  
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Today (Tomorrow)';
  if (diffDays === -1) return 'Today (Yesterday)';
  if (diffDays > 1) {
    if (diffDays < 7) return `Today (in ${diffDays} days)`;
    if (diffDays < 30) {
      const weeks = Math.round(diffDays / 7);
      return `Today (in ${weeks} week${weeks > 1 ? 's' : ''})`;
    }
    const months = Math.round(diffDays / 30);
    return `Today (in ${months} month${months > 1 ? 's' : ''})`;
  } else {
    const absDays = Math.abs(diffDays);
    if (absDays < 7) return `Today (${absDays} days ago)`;
    if (absDays < 30) {
      const weeks = Math.round(absDays / 7);
      return `Today (${weeks} week${weeks > 1 ? 's' : ''} ago)`;
    }
    const months = Math.round(absDays / 30);
    return `Today (${months} month${months > 1 ? 's' : ''} ago)`;
  }
};
