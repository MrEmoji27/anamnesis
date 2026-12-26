// src/services/fontFamilies.test.ts
/**
 * Three built-ins was thin for a release whose whole point is ricing.
 */
import { describe, expect, it } from 'vitest';
import { APP_FONT_STACK, FONT_FAMILIES, resolveInterfaceFont } from './settingsService';

describe('FONT_FAMILIES', () => {
  it('keeps the original three unchanged', () => {
    // Stored settings name these ids. Changing a stack changes what an
    // existing user's diary looks like without them touching anything.
    expect(FONT_FAMILIES.serif).toBe('"Georgia", "Cambria", serif');
    expect(FONT_FAMILIES.sans).toBe('"Aptos", "Segoe UI", system-ui, sans-serif');
    expect(FONT_FAMILIES.mono).toBe('"Cascadia Code", "Consolas", "Courier New", monospace');
  });

  it('offers at least twelve', () => {
    expect(Object.keys(FONT_FAMILIES).length).toBeGreaterThanOrEqual(12);
  });

  it('ends every stack in a generic family', () => {
    // Without a generic tail, a missing font falls back to the browser default
    // rather than to something of the same shape.
    for (const [id, stack] of Object.entries(FONT_FAMILIES)) {
      expect(stack, id).toMatch(/(serif|sans-serif|monospace|cursive)$/);
    }
  });
});
describe('resolveInterfaceFont', () => {
  it('is the app stack when nothing has been chosen', () => {
    expect(resolveInterfaceFont('default')).toBe(APP_FONT_STACK);
    expect(resolveInterfaceFont('')).toBe(APP_FONT_STACK);
  });

  it('uses a built-in family by its id', () => {
    expect(resolveInterfaceFont('mono')).toBe(FONT_FAMILIES.mono);
  });

  it('quotes an installed family and keeps the app stack behind it', () => {
    const stack = resolveInterfaceFont('system:Cascadia Code');
    expect(stack.startsWith('"Cascadia Code"')).toBe(true);
    expect(stack.endsWith(APP_FONT_STACK)).toBe(true);
  });

  it('falls back to the app stack, not to the editor serif', () => {
    // A missing interface font should look like the app, not like the page you
    // write on. resolveFontStack falls back to Georgia; this one must not.
    const stack = resolveInterfaceFont('font-that-was-deleted');
    expect(stack).toContain('Aptos');
    expect(stack).not.toContain('Georgia');
  });

  it('escapes a family name rather than interpolating it', () => {
    // The name reaches a CSS declaration and an installed font is named by
    // whoever made it. The payload text appearing is harmless; the payload
    // *escaping the quoted string* is not. So walk the result and assert no
    // semicolon ever sits outside a quoted family name, which is the only way
    // the declaration could be ended early.
    const stack = resolveInterfaceFont('system:Evil\", x: y; font-family: \"Comic');
    let inQuotes = false;
    let escaped = false;
    let breaksOut = false;
    for (const ch of stack) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') { inQuotes = !inQuotes; continue; }
      if (ch === ';' && !inQuotes) breaksOut = true;
    }
    expect(breaksOut).toBe(false);
  });
});
