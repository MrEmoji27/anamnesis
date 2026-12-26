// v0.9.0 - a mention of a person, place or topic from the diary's names list.
// Stored as <name-mention data-name-id="n_…">label</name-mention>. It shows the
// name's current label, so a rename reaches every mention without rewriting a
// single entry; the stored words are only a fallback, for exports, older app
// versions, and a name that has since been deleted.
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import { requestOpenName } from '../../document/dayLinkEvents';
import { storeLabels } from '../../services/names';

export type NameLabelSource = {
  labelOf: (id: string) => string | null;
  subscribe: (fn: () => void) => () => void;
};

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    nameMention: { insertNameMention: (nameId: string, label: string) => ReturnType };
  }
}

export const NameMention = Node.create<{ labels: NameLabelSource }>({
  name: 'nameMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions() {
    return { labels: storeLabels };
  },
  addAttributes() {
    return {
      nameId: {
        default: null,
        parseHTML: el => el.getAttribute('data-name-id'),
        renderHTML: attrs => ({ 'data-name-id': attrs.nameId }),
      },
      // The words last shown. Not an HTML attribute: it is the element's text.
      label: {
        default: '',
        parseHTML: el => el.textContent ?? '',
        renderHTML: () => ({}),
      },
    };
  },
  parseHTML: () => [{
    tag: 'name-mention[data-name-id]',
    getAttrs: el => ((el as HTMLElement).getAttribute('data-name-id') ? null : false),
  }],
  renderHTML({ node, HTMLAttributes }) {
    return ['name-mention', mergeAttributes(HTMLAttributes), this.options.labels.labelOf(node.attrs.nameId) ?? node.attrs.label];
  },
  renderText({ node }) {
    return this.options.labels.labelOf(node.attrs.nameId) ?? node.attrs.label;
  },
  addNodeView() {
    const labels = this.options.labels;
    return ({ node }) => {
      let current = node;
      const dom = document.createElement('name-mention');
      // Repainted from the names list, so a rename shows at once. Text only:
      // a label is never markup.
      const paint = () => {
        const label = labels.labelOf(current.attrs.nameId);
        dom.setAttribute('data-name-id', current.attrs.nameId);
        dom.textContent = label ?? current.attrs.label;
        dom.classList.toggle('is-orphan', label === null);
      };
      paint();
      const off = labels.subscribe(paint);
      return {
        dom,
        update: next => {
          if (next.type !== current.type) return false;
          current = next;
          paint();
          return true;
        },
        ignoreMutation: () => true,
        destroy: off,
      };
    };
  },
  addCommands() {
    return {
      insertNameMention: (nameId: string, label: string) => ({ commands }) =>
        !!nameId && commands.insertContent({ type: this.name, attrs: { nameId, label } }),
    };
  },
  addProseMirrorPlugins() {
    const labels = this.options.labels;
    const known = (id: string) => labels.labelOf(id) !== null;
    return [new Plugin({
      key: new PluginKey('nameMentionOpen'),
      props: {
        // As with day links: while writing, a plain click selects; Ctrl/Cmd+
        // click or Enter opens. A deleted name has no page to open.
        handleClickOn: (view, _pos, node, _nodePos, event) => {
          if (node.type.name !== this.name) return false;
          if (view.editable && !(event.ctrlKey || event.metaKey)) return false;
          if (!known(node.attrs.nameId)) return false;
          requestOpenName(node.attrs.nameId);
          return true;
        },
        handleKeyDown: (view, event) => {
          const sel = view.state.selection;
          if (event.key !== 'Enter' || !(sel instanceof NodeSelection) || sel.node.type.name !== this.name) return false;
          if (!known(sel.node.attrs.nameId)) return false;
          requestOpenName(sel.node.attrs.nameId);
          return true;
        },
      },
    })];
  },
});
