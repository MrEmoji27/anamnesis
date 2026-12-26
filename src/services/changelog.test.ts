/**
 * The changelog is hand-maintained, and the failure mode is not a typo -- it
 * is bumping the version and forgetting the entry, which leaves the About tab
 * quietly describing the release before this one.
 *
 * So this asserts the join between the two, not the prose.
 */
import { describe, it, expect } from 'vitest';
import { CHANGELOG, groupedChangelog, seriesOf } from './changelog';
import { APP_VERSION } from '../version';

describe('the changelog and the version agree', () => {
  it('has an entry for the version this build claims to be', () => {
    const versions = CHANGELOG.map(e => e.version);
    expect(versions).toContain(APP_VERSION.replace('-alpha', ''));
  });

  it('leads with that version, so About opens on what just changed', () => {
    // The About tab renders the first series open and its first entry open.
    expect(CHANGELOG[0].version).toBe(APP_VERSION.replace('-alpha', ''));
  });

  it('marks at most one entry as in development, and only the newest', () => {
    const dev = CHANGELOG.filter(e => e.inDevelopment).map(e => e.version);
    expect(dev.length).toBeLessThanOrEqual(1);
    if (dev.length) expect(dev[0]).toBe(CHANGELOG[0].version);
  });

  it('says something in every entry', () => {
    for (const e of CHANGELOG) {
      const items = [...(e.added ?? []), ...(e.changed ?? []), ...(e.fixed ?? []), ...(e.removed ?? [])];
      expect(items.length, `${e.version} has no items`).toBeGreaterThan(0);
      // One line each, user-facing: a file path in here is a leaked note.
      for (const item of items) {
        expect(item, `${e.version}: "${item}"`).not.toMatch(/\.tsx?\b|\bsrc\//);
      }
    }
  });

  it('groups newest-first without losing an entry', () => {
    const grouped = groupedChangelog().flatMap(g => g.entries.map(e => e.version));
    expect(grouped).toEqual(CHANGELOG.map(e => e.version));
    expect(groupedChangelog()[0].series).toBe(seriesOf(APP_VERSION));
  });
});
