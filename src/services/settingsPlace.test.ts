/**
 * v0.8.9 — where you were in Settings.
 *
 * The parsing half matters more than it looks: this reads data an older build
 * wrote, on every open, and a settings dialog that refuses to open because one
 * value in localStorage is the wrong type would be a very bad trade for
 * remembering a scroll position.
 */
import { describe, expect, it } from 'vitest';
import {
  NO_PLACE,
  readPlace,
  scrollFor,
  tabToOpen,
  withScroll,
  withTab,
} from './settingsPlace';

describe('readPlace', () => {
  it('reads back what was written', () => {
    const raw = JSON.stringify({ tab: 'security', scroll: { security: 420 } });
    expect(readPlace(raw)).toEqual({ tab: 'security', scroll: { security: 420 } });
  });

  it('treats nothing stored as no place', () => {
    expect(readPlace(null)).toEqual(NO_PLACE);
    expect(readPlace('')).toEqual(NO_PLACE);
    expect(readPlace(undefined)).toEqual(NO_PLACE);
  });

  it('refuses malformed JSON rather than throwing into the open path', () => {
    expect(readPlace('{not json')).toEqual(NO_PLACE);
    expect(readPlace('"a string"')).toEqual(NO_PLACE);
    expect(readPlace('42')).toEqual(NO_PLACE);
  });

  it('drops values of the wrong type instead of trusting them', () => {
    const raw = JSON.stringify({ tab: 7, scroll: { a: 'x', b: null, c: 30 } });
    expect(readPlace(raw)).toEqual({ tab: '', scroll: { c: 30 } });
  });

  it('drops offsets that cannot be real', () => {
    const raw = JSON.stringify({
      tab: 'data',
      scroll: { neg: -20, huge: 9e9, nan: Number.NaN, ok: 12 },
    });
    expect(readPlace(raw).scroll).toEqual({ ok: 12 });
  });
});

describe('remembering', () => {
  it('keeps a scroll offset per tab, not one shared number', () => {
    // One shared offset lands you halfway down Security because you had been
    // at the bottom of Appearance, which reads as a bug.
    let place = withScroll(NO_PLACE, 'appearance', 800);
    place = withScroll(place, 'security', 120);
    expect(scrollFor(place, 'appearance')).toBe(800);
    expect(scrollFor(place, 'security')).toBe(120);
  });

  it('starts a tab at the top until it has actually been scrolled', () => {
    expect(scrollFor(NO_PLACE, 'security')).toBe(0);
  });

  it('forgets a tab scrolled back to the top rather than storing a zero', () => {
    let place = withScroll(NO_PLACE, 'data', 300);
    place = withScroll(place, 'data', 0);
    expect(place.scroll).toEqual({});
  });

  it('keeps the tab and the offsets independent', () => {
    const place = withTab(withScroll(NO_PLACE, 'data', 90), 'about');
    expect(place.tab).toBe('about');
    expect(scrollFor(place, 'data')).toBe(90);
  });

  it('rounds, because a fractional scrollTop is real and pointless to store', () => {
    expect(scrollFor(withScroll(NO_PLACE, 'data', 90.6), 'data')).toBe(91);
  });

  it('ignores a scroll with no tab to attach it to', () => {
    expect(withScroll(NO_PLACE, '', 100)).toEqual(NO_PLACE);
  });

  it('does not grow without bound', () => {
    let place = NO_PLACE;
    for (let i = 0; i < 60; i++) place = withScroll(place, `tab${i}`, i + 1);
    expect(Object.keys(place.scroll).length).toBeLessThanOrEqual(24);
    // The most recent survive.
    expect(scrollFor(place, 'tab59')).toBe(60);
  });
});

describe('tabToOpen', () => {
  const tabs = ['appearance', 'security', 'about'] as const;

  it('reopens the tab you left', () => {
    expect(tabToOpen(withTab(NO_PLACE, 'security'), tabs, 'appearance')).toBe('security');
  });

  it('falls back when nothing is remembered', () => {
    expect(tabToOpen(NO_PLACE, tabs, 'appearance')).toBe('appearance');
  });

  it('falls back for a tab this build does not have', () => {
    // Tabs get retired. Restoring one into a build without it
    // would open the dialog on a blank panel.
    expect(tabToOpen(withTab(NO_PLACE, 'retired'), tabs, 'appearance')).toBe('appearance');
  });
});
