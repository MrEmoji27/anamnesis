import { describe, it, expect } from 'vitest';
import { matchIndices, countMatches } from './findReplace';

describe('matchIndices', () => {
  it('finds all non-overlapping, case-insensitive matches by default', () => {
    expect(matchIndices('the Cat sat on the cat', 'cat')).toEqual([4, 19]);
  });
  it('respects case sensitivity', () => {
    expect(matchIndices('Cat cat', 'cat', true)).toEqual([4]);
  });
  it('does not overlap', () => {
    expect(matchIndices('aaaa', 'aa')).toEqual([0, 2]);
  });
  it('returns [] for an empty needle', () => {
    expect(matchIndices('abc', '')).toEqual([]);
  });
});

describe('countMatches', () => {
  it('sums matches across multiple text runs', () => {
    expect(countMatches(['cat dog', 'cat cat'], 'cat')).toBe(3);
  });
});
