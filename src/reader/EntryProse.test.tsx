// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EntryProse, proseHtml } from './EntryProse';
import type { MediaItem } from '../types';
import { onOpenDayRequest } from '../document/dayLinkEvents';

const item = (over: Partial<MediaItem> = {}): MediaItem => ({
  id: 'm1', entryId: 'e1', type: 'image', dataUrl: 'blob:x', caption: 'A caption',
  ...over,
} as MediaItem);

const media = [item()];

/**
 * The marker is the stored <media-embed data-id> node, which is what the editor
 * writes. Getting this wrong renders the marker as literal text in the reader.
 */
describe('proseHtml', () => {
  it('turns a media marker into a figure the mode can click', () => {
    const out = proseHtml('<p>before</p><media-embed data-id="m1"></media-embed><p>after</p>', media);
    expect(out).toContain('reader-media');
    expect(out).toContain('data-media-id="m1"');
  });

  it('drops a marker whose media is gone rather than rendering a broken image', () => {
    expect(proseHtml('<media-embed data-id="missing"></media-embed>', media)).not.toContain('reader-media');
  });

  it('cannot let a caption create an element', () => {
    // Captions are user text and land in a figcaption and an alt attribute.
    //
    // Asserting the string does not contain "onerror=" would be the wrong test:
    // sanitizeHtml parses and re-serializes, which decodes entities inside
    // attribute values, so the text reappears there in a form that is inert
    // because an attribute value is never parsed as markup. What matters is
    // that no new element exists.
    const out = proseHtml(
      '<media-embed data-id="m1"></media-embed>',
      [item({ caption: '<img src=x onerror=alert(1)>' })],
    );
    const host = document.createElement('div');
    host.innerHTML = out;
    // One img: the media itself. The caption did not become a second one.
    expect(host.querySelectorAll('img')).toHaveLength(1);
    expect(host.querySelector('img')!.getAttribute('onerror')).toBeNull();
    // And the caption reads as the literal text the user typed.
    expect(host.querySelector('figcaption')!.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('leaves ordinary prose alone', () => {
    expect(proseHtml('<p>just words</p>', [])).toContain('just words');
  });

  it('preserves composition layout and caption in the reader', () => {
    const out = proseHtml('<media-embed data-id="m1" data-mode="float-right" data-width="375" data-caption="A new caption"></media-embed>', media);
    const host = document.createElement('div');
    host.innerHTML = out;
    const figure = host.querySelector('figure')!;
    expect(figure.getAttribute('data-mode')).toBe('float-right');
    expect(figure.getAttribute('style')).toContain('375px');
    expect(figure.querySelector('figcaption')!.textContent).toBe('A new caption');
  });
});

describe('EntryProse', () => {
  it('renders the entry body', () => {
    render(<EntryProse html="<p>Hello from the past</p>" media={[]} onOpenMedia={() => {}} />);
    expect(screen.getByText('Hello from the past')).toBeTruthy();
  });

  it('opens media when a figure is clicked', () => {
    const onOpenMedia = vi.fn();
    const { container } = render(
      <EntryProse html='<media-embed data-id="m1"></media-embed>' media={media} onOpenMedia={onOpenMedia} />,
    );
    const fig = container.querySelector('.reader-media') as HTMLElement | null;
    expect(fig, 'figure should render').toBeTruthy();
    fig!.click();
    expect(onOpenMedia).toHaveBeenCalledWith(media[0]);
  });

  it('opens a focused image with Enter', () => {
    const onOpenMedia = vi.fn();
    const { container } = render(<EntryProse html='<media-embed data-id="m1"></media-embed>' media={media} onOpenMedia={onOpenMedia} />);
    fireEvent.keyDown(container.querySelector('figure.reader-media')!, { key: 'Enter' });
    expect(onOpenMedia).toHaveBeenCalledWith(media[0]);
  });

  it('opens a linked day when a day link is clicked, and lets Tab reach it', () => {
    const seen = vi.fn();
    const off = onOpenDayRequest(seen);
    const { container } = render(<EntryProse html={'<p><day-link data-date="2026-09-01">x</day-link></p>'} media={[]} onOpenMedia={() => {}} />);
    const link = container.querySelector('day-link')!;
    expect(link.getAttribute('tabindex')).toBe('0');
    fireEvent.click(link);
    expect(seen).toHaveBeenCalledWith('2026-09-01');
    off();
  });
});
