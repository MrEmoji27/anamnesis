import { describe, it, expect } from 'vitest';
import { looksLikeMarkdown } from './paste';

describe('looksLikeMarkdown', () => {
  it('detects common markdown', () => {
    expect(looksLikeMarkdown('# Heading')).toBe(true);
    expect(looksLikeMarkdown('- one\n- two')).toBe(true);
    expect(looksLikeMarkdown('1. first\n2. second')).toBe(true);
    expect(looksLikeMarkdown('> a quote')).toBe(true);
    expect(looksLikeMarkdown('see [the site](https://x.com)')).toBe(true);
    expect(looksLikeMarkdown('this is **bold** text')).toBe(true);
    expect(looksLikeMarkdown('use `code` here')).toBe(true);
    expect(looksLikeMarkdown('```\ncode block\n```')).toBe(true);
    expect(looksLikeMarkdown('---')).toBe(true);
  });

  it('leaves ordinary prose alone', () => {
    expect(looksLikeMarkdown('Just a normal sentence about cats and dogs.')).toBe(false);
    expect(looksLikeMarkdown('Email me at a@b.com or call 5pm * sharp')).toBe(false);
    expect(looksLikeMarkdown('')).toBe(false);
    expect(looksLikeMarkdown('   ')).toBe(false);
    expect(looksLikeMarkdown('a multiplication: 3 * 4 = 12')).toBe(false);
  });
});
