/**
 * Is there a newer version? One question to GitHub, when someone presses the
 * button and at no other time. It installs nothing: it says what is out and
 * where to get it.
 */
import { APP_VERSION } from '../version';
import { REPO_URL } from './projectLinks';

const LATEST = 'https://api.github.com/repos/MrEmoji27/anamnesis/releases/latest';
const TIMEOUT_MS = 10_000;

export type UpdateAnswer =
  | { status: 'current' }
  | { status: 'newer'; version: string; url: string }
  | { status: 'failed' };

/** '0.9.3' and 'v0.9.3-alpha' to numbers. Null for anything else. */
function parse(version: string): { parts: number[]; early: boolean } | null {
  const m = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(-[0-9A-Za-z.-]+)?$/.exec(version.trim());
  return m ? { parts: [Number(m[1]), Number(m[2]), Number(m[3])], early: !!m[4] } : null;
}

/** True when `there` came out after `here`. An alpha comes before its release. */
export function isNewer(there: string, here: string): boolean {
  const a = parse(there);
  const b = parse(here);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a.parts[i] !== b.parts[i]) return a.parts[i] > b.parts[i];
  }
  return b.early && !a.early;
}

export async function checkForUpdate(here: string = APP_VERSION): Promise<UpdateAnswer> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(LATEST, {
      signal: stop.signal,
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) return { status: 'failed' };
    const tag: unknown = (await res.json())?.tag_name;
    const found = typeof tag === 'string' ? parse(tag) : null;
    if (!found || typeof tag !== 'string') return { status: 'failed' };
    if (!isNewer(tag, here)) return { status: 'current' };
    const version = tag.trim().replace(/^v/, '');
    // Built here, not taken from the answer: the button opens our page or none.
    return { status: 'newer', version, url: `${REPO_URL}/releases/tag/${encodeURIComponent(tag.trim())}` };
  } catch {
    return { status: 'failed' };
  } finally {
    clearTimeout(timer);
  }
}
