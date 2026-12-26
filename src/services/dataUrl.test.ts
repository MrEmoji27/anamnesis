import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataUrlToBlob } from './dataUrl';

describe('dataUrlToBlob', () => {
  it('gives back the same bytes, every value of them', async () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const url = `data:audio/webm;base64,${btoa(String.fromCharCode(...bytes))}`;
    const blob = dataUrlToBlob(url);
    expect(blob.type).toBe('audio/webm');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
  });

  it('keeps the codec in the type', () => {
    expect(dataUrlToBlob('data:audio/webm;codecs=opus;base64,AAAA').type).toBe('audio/webm;codecs=opus');
  });

  it('reads one that is not base64', async () => {
    expect(await dataUrlToBlob('data:image/svg+xml,%3Csvg%2F%3E').text()).toBe('<svg/>');
  });

  it('takes an empty recording', () => {
    expect(dataUrlToBlob('data:audio/webm;base64,').size).toBe(0);
  });

  it('refuses anything else', () => {
    expect(() => dataUrlToBlob('blob:http://localhost/1')).toThrow();
    expect(() => dataUrlToBlob('data:audio/webm;base64')).toThrow();
  });
});

describe('fetch', () => {
  // The desktop policy refuses fetch on data: and blob: URLs. No unit test runs
  // under that policy, so the source is checked instead.
  const ALLOWED = [
    'services/apiProviders/responseHandling.ts', // the one door to the cloud providers
    'services/updateCheck.ts', // asks GitHub for the newest version
  ];
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(f =>
    f.isDirectory() ? files(join(dir, f.name)) : [join(dir, f.name)]);

  it('is never used to turn a data: or blob: URL into bytes', () => {
    const callers = files('src')
      .filter(f => /\.tsx?$/.test(f) && !/\.test\.tsx?$|\.worker\.ts$/.test(f))
      .filter(f => readFileSync(f, 'utf8').split('\n')
        .some(line => /\bfetch\(/.test(line) && !/^\s*(\*|\/\/|\/\*)/.test(line)))
      .map(f => f.replace(/\\/g, '/').replace(/^src\//, ''))
      .filter(f => !ALLOWED.includes(f));
    expect(callers).toEqual([]);
  });
});
