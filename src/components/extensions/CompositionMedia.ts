import { Node, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { MediaItem } from '../../types';
import { mediaMode, mediaWidth } from '../../document/compositionMedia';

type Provider = {
  getMedia: (id: string) => MediaItem | undefined;
  onOpen?: (item: MediaItem) => void;
};
type Options = { provider: Provider | null };

const refreshKey = new PluginKey<DecorationSet>('compositionMediaRefresh');
let revision = 0;
export function refreshCompositionMedia(view: { state: import('@tiptap/pm/state').EditorState; dispatch: (tr: import('@tiptap/pm/state').Transaction) => void }) {
  view.dispatch(view.state.tr.setMeta(refreshKey, ++revision));
}

/** The legacy tag remains the storage format; new attributes add composition. */
export const CompositionMedia = Node.create<Options>({
  name: 'mediaEmbed',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addOptions: () => ({ provider: null }),
  addAttributes() {
    return {
      id: { default: null, parseHTML: el => el.getAttribute('data-id'), renderHTML: attrs => attrs.id ? { 'data-id': attrs.id } : {} },
      mode: { default: 'full-width', parseHTML: el => mediaMode(el.getAttribute('data-mode')), renderHTML: attrs => ({ 'data-mode': mediaMode(attrs.mode) }) },
      width: { default: 280, parseHTML: el => mediaWidth(el.getAttribute('data-width')), renderHTML: attrs => ({ 'data-width': mediaWidth(attrs.width) }) },
      caption: { default: null, parseHTML: el => el.getAttribute('data-caption'), renderHTML: attrs => attrs.caption !== null ? { 'data-caption': String(attrs.caption) } : {} },
    };
  },
  parseHTML: () => [{ tag: 'media-embed[data-id]' }],
  renderHTML: ({ HTMLAttributes }) => ['media-embed', mergeAttributes(HTMLAttributes)],
  addNodeView() {
    const provider = this.options.provider;
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'tt-media';
      dom.contentEditable = 'false';
      dom.tabIndex = 0;
      let current = node;

      const updateAttrs = (attrs: Record<string, unknown>) => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (pos === undefined || editor.isDestroyed) return;
        const at = editor.state.doc.nodeAt(pos);
        if (!at || at.type.name !== 'mediaEmbed') return;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, ...attrs }));
      };
      const remove = () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (pos === undefined || editor.isDestroyed) return;
        editor.view.dispatch(editor.state.tr.delete(pos, pos + current.nodeSize));
        editor.commands.focus();
      };
      const button = (label: string, title: string, action: () => void) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.textContent = label;
        el.title = title;
        el.dataset.control = title;
        el.setAttribute('aria-label', title);
        el.addEventListener('mousedown', e => e.preventDefault());
        el.addEventListener('click', e => { e.preventDefault(); action(); });
        return el;
      };
      const render = () => {
        const focused = document.activeElement instanceof HTMLElement && dom.contains(document.activeElement)
          ? document.activeElement : null;
        const focusedControl = focused?.dataset.control;
        const captionFocused = focused?.classList.contains('tt-media__caption-input');
        const attrs = current.attrs;
        const item = provider?.getMedia(attrs.id);
        const mode = mediaMode(attrs.mode);
        dom.dataset.mode = mode;
        dom.style.width = mode === 'full-width' ? '' : `${mediaWidth(attrs.width)}px`;
        dom.replaceChildren();
        if (!item) {
          const missing = document.createElement('span');
          missing.className = 'tt-media__missing';
          missing.textContent = 'Media unavailable';
          dom.append(missing);
          if (editor.isEditable) dom.append(button('×', 'Remove unavailable media from text', remove));
          return;
        }
        const visual = item.type === 'video' ? document.createElement('video') : document.createElement('img');
        visual.className = 'tt-media__visual';
        visual.src = item.dataUrl;
        if (visual instanceof HTMLImageElement) {
          visual.alt = attrs.caption || item.caption || 'Image';
          visual.decoding = 'async';
        } else {
          visual.controls = true;
          visual.preload = 'metadata';
        }
        dom.append(visual);
        const cap = attrs.caption ?? item.caption ?? '';
        if (cap && !editor.isEditable) {
          const caption = document.createElement('span');
          caption.className = 'tt-media__caption';
          caption.textContent = cap;
          dom.append(caption);
        }
        if (!editor.isEditable) return;
        const controls = document.createElement('div');
        controls.className = 'tt-media__controls';
        controls.setAttribute('aria-label', 'Image layout');
        for (const [value, label] of [['inline', 'Inline'], ['float-left', 'Left'], ['float-right', 'Right'], ['full-width', 'Full']] as const) {
          const control = button(label, `${label} placement`, () => updateAttrs({ mode: value }));
          control.setAttribute('aria-pressed', String(mode === value));
          controls.append(control);
        }
        for (const [label, width] of [['S', 180], ['M', 280], ['L', 420]] as const) {
          controls.append(button(label, `${label} image size`, () => updateAttrs({ width, mode: mode === 'full-width' ? 'inline' : mode })));
        }
        controls.append(button('↗', 'Open full size', () => provider?.onOpen?.(item)));
        controls.append(button('×', 'Remove image from text', remove));
        dom.append(controls);
        const input = document.createElement('input');
        input.className = 'tt-media__caption-input';
        input.value = cap;
        input.placeholder = 'Add caption';
        input.setAttribute('aria-label', 'Image caption');
        input.addEventListener('change', () => updateAttrs({ caption: input.value }));
        input.addEventListener('keydown', e => e.stopPropagation());
        dom.append(input);
        if (item.type !== 'video' && mode !== 'full-width') {
          const handle = document.createElement('button');
          handle.type = 'button';
          handle.className = 'tt-media__resize';
          handle.dataset.control = 'Resize image';
          handle.title = 'Drag, or use the arrow keys, to resize';
          // A slider, so the keyboard and screen readers can size it too.
          const maxWidth = () => {
            const column = dom.parentElement?.clientWidth ?? 0;
            return Math.round(column > 0 ? Math.min(column, 1200) : 1200);
          };
          const widthNow = mediaWidth(attrs.width);
          handle.setAttribute('role', 'slider');
          handle.setAttribute('aria-label', 'Image width');
          handle.setAttribute('aria-valuemin', '96');
          handle.setAttribute('aria-valuemax', String(maxWidth()));
          handle.setAttribute('aria-valuenow', String(widthNow));
          handle.setAttribute('aria-valuetext', `${widthNow} pixels wide`);
          handle.addEventListener('keydown', e => {
            const step = e.shiftKey ? 64 : 16;
            const widthAt = mediaWidth(current.attrs.width);
            const next =
              e.key === 'ArrowRight' || e.key === 'ArrowUp' ? widthAt + step
              : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? widthAt - step
              : e.key === 'Home' ? 96
              : e.key === 'End' ? maxWidth()
              : null;
            if (next === null) return;
            e.preventDefault();
            e.stopPropagation();
            updateAttrs({ width: Math.max(96, Math.min(maxWidth(), next)) });
          });
          handle.addEventListener('pointerdown', e => {
            e.preventDefault(); e.stopPropagation();
            const startX = e.clientX;
            const startWidth = dom.getBoundingClientRect().width;
            const direction = mode === 'float-right' ? -1 : 1;
            handle.setPointerCapture(e.pointerId);
            const move = (event: PointerEvent) => {
              const max = dom.parentElement?.clientWidth ?? 1200;
              dom.style.width = `${Math.max(96, Math.min(max, startWidth + direction * (event.clientX - startX)))}px`;
            };
            const finish = () => {
              handle.removeEventListener('pointermove', move);
              handle.removeEventListener('pointerup', finish);
              handle.removeEventListener('pointercancel', finish);
              updateAttrs({ width: Math.round(dom.getBoundingClientRect().width) });
            };
            handle.addEventListener('pointermove', move);
            handle.addEventListener('pointerup', finish);
            handle.addEventListener('pointercancel', finish);
          });
          dom.append(handle);
        }
        if (focusedControl) {
          Array.from(dom.querySelectorAll<HTMLButtonElement>('button')).find(el => el.dataset.control === focusedControl)?.focus();
        } else if (captionFocused) input.focus();
      };
      dom.addEventListener('keydown', e => {
        if (e.key === 'Escape' && e.target !== dom) { e.preventDefault(); e.stopPropagation(); dom.focus(); return; }
        if (e.target !== dom) return;
        if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); remove(); }
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); dom.querySelector<HTMLButtonElement>('.tt-media__controls button')?.focus(); }
      });
      render();
      return {
        dom,
        update(updated) {
          if (updated.type.name !== 'mediaEmbed') return false;
          current = updated;
          render();
          return true;
        },
        ignoreMutation: () => true,
        stopEvent: event => event.target instanceof HTMLElement && !!event.target.closest('button,input'),
      };
    };
  },
  addProseMirrorPlugins() {
    const decorate = (doc: import('@tiptap/pm/model').Node, rev: number) => {
      const decorations: Decoration[] = [];
      doc.descendants((node, pos) => {
        if (node.type.name === 'mediaEmbed') decorations.push(Decoration.node(pos, pos + node.nodeSize, { 'data-rev': String(rev) }));
        return true;
      });
      return DecorationSet.create(doc, decorations);
    };
    return [new Plugin<DecorationSet>({
      key: refreshKey,
      state: {
        init: (_config, state) => decorate(state.doc, 0),
        apply: (tr, old) => tr.docChanged || tr.getMeta(refreshKey) !== undefined
          ? decorate(tr.doc, tr.getMeta(refreshKey) ?? revision) : old,
      },
      props: { decorations: state => refreshKey.getState(state) },
    })];
  },
});
