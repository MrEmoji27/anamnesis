export type MediaMode = 'inline' | 'float-left' | 'float-right' | 'full-width';
export type CompositionAttrs = { mode: MediaMode; width: number; caption: string | null };

export const mediaModes: MediaMode[] = ['inline', 'float-left', 'float-right', 'full-width'];
export const mediaMode = (value: unknown): MediaMode => mediaModes.includes(value as MediaMode) ? value as MediaMode : 'full-width';
export const mediaWidth = (value: unknown): number => Math.max(96, Math.min(1200, Number(value) || 280));

/**
 * v0.9.0 - where a newly inserted image goes. Text only wraps a picture when
 * there is text to wrap: one image dropped into a line of writing sits to the
 * right of it; an image on an empty line, or several at once, stand on their
 * own, one under the other, instead of stacking sideways as floats.
 */
export function newMediaPlacement(count: number, inWrittenLine: boolean): { mode: MediaMode; width: number } {
  return count === 1 && inWrittenLine ? { mode: 'float-right', width: 280 } : { mode: 'inline', width: 420 };
}

export function compositionAttrs(html: string): CompositionAttrs {
  if (typeof DOMParser === 'undefined') return { mode: 'full-width', width: 280, caption: null };
  const element = new DOMParser().parseFromString(html, 'text/html').querySelector('media-embed');
  return {
    mode: mediaMode(element?.getAttribute('data-mode')),
    width: mediaWidth(element?.getAttribute('data-width')),
    caption: element?.getAttribute('data-caption') ?? null,
  };
}
