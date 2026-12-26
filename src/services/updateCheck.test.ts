import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkForUpdate, isNewer } from './updateCheck';

afterEach(() => vi.restoreAllMocks());

const answer = (body: unknown, ok = true) =>
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok, json: async () => body } as Response);

describe('isNewer', () => {
  it.each([
    ['0.9.3', '0.9.2', true],
    ['v0.9.3', '0.9.2', true],
    ['0.9.10', '0.9.9', true],
    ['0.10.0', '0.9.12', true],
    ['1.0.0', '0.99.99', true],
    ['0.9.2', '0.9.2', false],
    ['0.9.1', '0.9.2', false],
    ['0.9.3', '0.9.3-alpha', true],
    ['0.9.3-alpha', '0.9.3', false],
    ['0.9.3-alpha', '0.9.2', true],
    ['nightly', '0.9.2', false],
    ['', '0.9.2', false],
  ])('%s after %s: %s', (there, here, expected) => {
    expect(isNewer(there, here)).toBe(expected);
  });
});

describe('checkForUpdate', () => {
  it('says which version is out and opens our own page', async () => {
    answer({ tag_name: 'v0.9.4', html_url: 'https://example.com/not-ours' });
    expect(await checkForUpdate('0.9.3')).toEqual({
      status: 'newer', version: '0.9.4',
      url: 'https://github.com/MrEmoji27/anamnesis/releases/tag/v0.9.4',
    });
  });

  it('says so when this is the newest', async () => {
    answer({ tag_name: 'v0.9.3' });
    expect(await checkForUpdate('0.9.3')).toEqual({ status: 'current' });
  });

  it('never calls an error good news', async () => {
    answer({ tag_name: 'v0.9.3' }, false);
    expect(await checkForUpdate('0.9.3')).toEqual({ status: 'failed' });
    answer({ message: 'API rate limit exceeded' });
    expect(await checkForUpdate('0.9.3')).toEqual({ status: 'failed' });
    answer({ tag_name: 'v0.9.4/../../evil' });
    expect(await checkForUpdate('0.9.3')).toEqual({ status: 'failed' });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await checkForUpdate('0.9.3')).toEqual({ status: 'failed' });
  });

  it('asks a host the desktop policy lets it reach', async () => {
    const asked = answer({ tag_name: 'v0.9.3' });
    await checkForUpdate('0.9.3');
    const host = new URL(String(asked.mock.calls[0][0])).origin;
    const csp: string = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).app.security.csp;
    expect(csp.split(';').find(d => d.trim().startsWith('connect-src'))?.split(/\s+/)).toContain(host);
  });
});
