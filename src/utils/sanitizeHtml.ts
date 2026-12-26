const ALLOWED_TAGS = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'code', 'col', 'colgroup', 'day-link', 'del', 'details',
  'div', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr',
  'img', 'li', 'mark', 'media-annotation', 'media-embed', 'name-mention', 'ol', 'p', 'pre', 's',
  'small', 'source', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody',
  'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'video',
]);

const DROP_CONTENT_TAGS = new Set(['base', 'embed', 'form', 'iframe', 'link', 'meta', 'object', 'script', 'style']);
const URL_ATTRIBUTES = new Set(['href', 'poster', 'src', 'xlink:href']);

function safeUrl(value: string, tagName: string, attribute: string): boolean {
  const valueLower = value.trim().toLowerCase();
  if (!valueLower) return true;
  if (valueLower.startsWith('javascript:') || valueLower.startsWith('vbscript:')) return false;
  if (valueLower.startsWith('data:')) {
    return tagName === 'img' && /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);/i.test(value.trim());
  }
  if (valueLower.startsWith('blob:')) return tagName !== 'a' && attribute !== 'href';
  if (valueLower.startsWith('#') || valueLower.startsWith('/') || valueLower.startsWith('./')) return true;
  return /^(https?:|mailto:)/i.test(value.trim());
}

/** Sanitize HTML before it reaches a DOM sink or is persisted for later rendering. */
export function sanitizeHtml(raw: string): string {
  if (!raw || typeof DOMParser === 'undefined') {
    return raw.replace(/<\/?(?:script|style|iframe|object|embed|form|base|link|meta)[^>]*>/gi, '');
  }

  const doc = new DOMParser().parseFromString(raw, 'text/html');
  const elements = Array.from(doc.body.querySelectorAll('*'));

  for (const element of elements) {
    const tagName = element.tagName.toLowerCase();
    if (DROP_CONTENT_TAGS.has(tagName)) {
      element.remove();
      continue;
    }

    if (!ALLOWED_TAGS.has(tagName)) {
      element.replaceWith(...Array.from(element.childNodes));
      continue;
    }

    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      const allowed = name === 'class'
        || name === 'id'
        || name === 'style'
        || name === 'title'
        || name === 'role'
        || name === 'target'
        || name === 'rel'
        || name === 'alt'
        || name === 'width'
        || name === 'height'
        || name === 'colspan'
        || name === 'rowspan'
        || name === 'controls'
        || name === 'loop'
        || name === 'muted'
        || name === 'autoplay'
        || name === 'playsinline'
        || name === 'tabindex'
        || name.startsWith('aria-')
        || name.startsWith('data-');

      if (name.startsWith('on') || name === 'srcdoc' || !allowed && !URL_ATTRIBUTES.has(name)) {
        element.removeAttribute(attribute.name);
        continue;
      }
      if (URL_ATTRIBUTES.has(name) && !safeUrl(attribute.value, tagName, name)) {
        element.removeAttribute(attribute.name);
        continue;
      }
      if (name === 'style' && /url\s*\(|expression\s*\(|@import|javascript:/i.test(attribute.value)) {
        element.removeAttribute(attribute.name);
      }
    }
  }

  return doc.body.innerHTML;
}
