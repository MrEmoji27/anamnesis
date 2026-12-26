/** Where the project lives, and the one way to open a page outside the app. */

export const REPO_URL = 'https://github.com/MrEmoji27/anamnesis';

/** Where people can chip in. While it is empty there is no button. */
export const SUPPORT_URL: string = 'https://buymeacoffee.com/zemo_127';

export async function openOutside(url: string): Promise<void> {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
    return;
  }
  window.open(url, '_blank', 'noopener');
}
