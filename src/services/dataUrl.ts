/**
 * A data: URL back into bytes, without `fetch`.
 *
 * `fetch(dataUrl)` is the short way and it does not work in the desktop app.
 * The policy Tauri sends lists where the app may connect, and `data:` is not on
 * that list, so the call throws. The browser and the dev window get no policy,
 * so there it works. Voice notes were lost to this, up to and including 0.9.2.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || comma < 0) throw new Error('Not a data URL');

  const meta = dataUrl.slice('data:'.length, comma);
  const body = dataUrl.slice(comma + 1);
  const base64 = /;\s*base64\s*$/i.test(meta);
  const type = meta.replace(/;\s*base64\s*$/i, '') || 'text/plain;charset=US-ASCII';
  if (!base64) return new Blob([decodeURIComponent(body)], { type });

  const text = atob(body);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return new Blob([bytes], { type });
}
