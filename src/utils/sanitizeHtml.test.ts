// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { sanitizeHtml } from './sanitizeHtml';

describe('sanitizeHtml day links', () => {
  it('keeps day-link and its date', () => {
    expect(sanitizeHtml('<p><day-link data-date="2026-09-12">Sat 12 September 2026</day-link></p>'))
      .toContain('<day-link data-date="2026-09-12">');
  });
});

describe('sanitizeHtml name mentions', () => {
  it('keeps name-mention and its id', () => {
    expect(sanitizeHtml('<p><name-mention data-name-id="n_1">Mom</name-mention></p>'))
      .toContain('<name-mention data-name-id="n_1">Mom</name-mention>');
  });
});
