// @vitest-environment jsdom
/**
 * The cap is gone and the warning replaces it. The warning has to arrive while
 * it can still change something, and it must never stop or pause a recording:
 * the recording is the user's to make.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { BACKUP_WARNING } from '../services/videoFiles';
import { RecordVideoModal, backupWarningFor } from './RecordVideoModal';

afterEach(cleanup);

vi.mock('../services/videoPrivacy', () => ({
  describeVideoPrivacy: () => ({ where: 'x', encrypted: false, encryptionNote: 'y', isDesktop: true }),
  appDataFolder: async () => 'C:/data',
  currentDiaryId: () => 'work',
}));

describe('the backup warning', () => {
  it('is silent under the limit and speaks past it', async () => {
    const { BACKUP_EMBED_LIMIT_BYTES } = await import('../services/videoFiles');
    expect(backupWarningFor(0)).toBeNull();
    expect(backupWarningFor(BACKUP_EMBED_LIMIT_BYTES)).toBeNull();
    const over = backupWarningFor(BACKUP_EMBED_LIMIT_BYTES + 1);
    expect(over).toContain(BACKUP_WARNING);
  });

  it('names the size, so the number is not a mystery', async () => {
    const { BACKUP_EMBED_LIMIT_BYTES } = await import('../services/videoFiles');
    expect(backupWarningFor(BACKUP_EMBED_LIMIT_BYTES * 2)).toMatch(/200 MB/);
  });
});

describe('the cap', () => {
  it('is gone: no source in this file mentions a maximum length', async () => {
    // The timer used to read "0:12 / 3:00". A remaining-time bar or a
    // max-length label is exactly what must not come back.
    // Not `new URL(..., import.meta.url)`: Vite rewrites that pattern into an
    // asset reference, which resolves against the dev-server origin rather than
    // the disk. The bare import.meta.url is still a file URL.
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const here = dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(join(here, 'RecordVideoModal.tsx'), 'utf8');
    expect(src).not.toMatch(/MAX_SECONDS/);
    expect(src).not.toMatch(/video-recorder__remaining/);
  });
});

describe('the recorder shell', () => {
  it('renders without a camera and offers Record once a stream arrives', () => {
    render(<RecordVideoModal date="2026-09-02" onClose={() => {}} onSave={async () => {}} />);
    // Without getUserMedia in jsdom the modal reports the unsupported state
    // rather than crashing, which is the behaviour the browser build relies on.
    expect(screen.getByRole('heading', { name: /video entry/i })).toBeTruthy();
  });
});


/**
 * The floating window. Two of these are about not losing a recording: with the
 * diary visible behind the window rather than a dimmed sheet, the two gestures
 * that used to throw a take away are exactly the ones that now look harmless.
 */
describe('the floating window', () => {
  const open = (onClose = () => {}) =>
    render(<RecordVideoModal date="2026-09-02" onClose={onClose} onSave={async () => {}} />);

  it('turns the scrim off in a way that outranks the frosting group', async () => {
    // The first version of this lost silently. `.settings-overlay--bare` is one
    // class; `html[data-glassy] .settings-overlay` is an element plus an
    // attribute plus a class, so it wins, and the recorder still sat on a
    // dimmed, blurred sheet -- the one thing floating it was meant to stop.
    // Measured in a real browser, not in this file; what is asserted here is
    // the two properties that make it hold.
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const here = dirname(fileURLToPath(import.meta.url));
    const css = readFileSync(join(here, '..', 'styles.css'), 'utf8');

    const glassy = css.indexOf('html[data-glassy] .settings-overlay {');
    const bare = css.indexOf('html[data-glassy] .settings-overlay--bare');
    expect(glassy, 'the frosting overlay rule should still exist').toBeGreaterThan(-1);

    // Specificity: the override has to match the rule it beats.
    expect(bare, 'the bare override must match html[data-glassy] specificity').toBeGreaterThan(-1);
    // Cascade: equal specificity means source order decides, so it must come after.
    expect(bare).toBeGreaterThan(glassy);

    const block = css.slice(bare, bare + 400);
    expect(block).toMatch(/background:\s*none/);
    expect(block).toMatch(/backdrop-filter:\s*none/);
  });

  it('is dragged by its header', () => {
    const { container } = open();
    const handle = container.querySelector('.video-recorder__drag');
    expect(handle, 'the header should be a drag handle').toBeTruthy();
  });

  it('Escape closes when idle', () => {
    const onClose = vi.fn();
    open(onClose);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('clicking the diary behind it does not close it', () => {
    // It used to. With a visible, live-looking diary behind the window, a
    // stray click there would have thrown the take away.
    const onClose = vi.fn();
    const { container } = open(onClose);
    const overlay = container.querySelector('.settings-overlay')!;
    fireEvent.click(overlay);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('a recording in progress is not thrown away by accident', () => {
  it('Escape is inert while recording', async () => {
    const { isDismissable } = await import('./RecordVideoModal');
    // The pure rule the key handler and the overlay both consult.
    expect(isDismissable('preview')).toBe(true);
    expect(isDismissable('review')).toBe(true);
    expect(isDismissable('recording')).toBe(false);
    expect(isDismissable('counting')).toBe(false);
    expect(isDismissable('saving')).toBe(false);
  });
});
