import { describe, expect, it } from 'vitest';
import { addDays, formatDayLabel, isIsoDate, parseDateQuery } from './dateQuery';

const BASE = '2026-09-03'; // a Thursday

describe('parseDateQuery', () => {
  it.each([
    ['today', '2026-09-03'],
    ['yesterday', '2026-09-02'],
    ['tomorrow', '2026-09-04'],
    ['3 days ago', '2026-08-31'],
    ['1 day ago', '2026-09-02'],
    ['2 weeks ago', '2026-08-20'],
    ['last friday', '2026-08-28'],
    ['last thursday', '2026-08-27'],
    ['friday', '2026-08-28'],
    ['thursday', '2026-09-03'],
    ['12 sep', '2025-09-12'],
    ['12 september', '2025-09-12'],
    ['sep 12', '2025-09-12'],
    ['sept 12', '2025-09-12'],
    ['1 sep', '2026-09-01'],
    ['3 sep', '2026-09-03'],
    ['12 sep 2024', '2024-09-12'],
    ['12 sep, 2024', '2024-09-12'],
    ['sep 12 2024', '2024-09-12'],
    ['12/9', '2025-09-12'],
    ['2/9', '2026-09-02'],
    ['12/9/2024', '2024-09-12'],
    ['12/9/24', '2024-09-12'],
    ['12-9-2024', '2024-09-12'],
    ['2024-09-12', '2024-09-12'],
    ['29 feb 2024', '2024-02-29'],
    ['  YESTERDAY ', '2026-09-02'],
  ])('%s -> %s', (query, expected) => {
    expect(parseDateQuery(query, BASE)).toEqual([expected]);
  });

  it.each(['', 'mom', '31/2', '30 feb', '29 feb 2025', '32 jan', '13/13', 'sep', 'last', '12 foo', '0 days ago x'])(
    'finds nothing in %j',
    query => { expect(parseDateQuery(query, BASE)).toEqual([]); },
  );

  it('rolls a missing year back across new year', () => {
    expect(parseDateQuery('31 dec', '2026-01-05')).toEqual(['2025-12-31']);
  });
});

describe('formatDayLabel', () => {
  it('reads as an absolute date', () => {
    expect(formatDayLabel('2026-09-12')).toBe('Sat 12 September 2026');
    expect(formatDayLabel('2024-02-29')).toBe('Thu 29 February 2024');
  });
});

describe('date helpers', () => {
  it('recognises ISO days only', () => {
    expect(isIsoDate('2026-09-12')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('12/9/2026')).toBe(false);
  });
  it('adds days across month ends', () => {
    expect(addDays('2026-08-31', 1)).toBe('2026-09-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});
