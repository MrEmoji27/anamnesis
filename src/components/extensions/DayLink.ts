// v0.9.0 - a link to another day of the same diary. Stored as
// <day-link data-date="YYYY-MM-DD">label</day-link>; the label is always
// rendered fresh from the date, so it is absolute and never goes stale. The
// text inside the element is what older app versions and exports fall back to.
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import { formatDayLabel, isIsoDate } from '../../document/dateQuery';
import { requestOpenDay } from '../../document/dayLinkEvents';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    dayLink: { insertDayLink: (date: string) => ReturnType };
  }
}

export const DayLink = Node.create({
  name: 'dayLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      date: {
        default: null,
        parseHTML: el => el.getAttribute('data-date'),
        renderHTML: attrs => ({ 'data-date': attrs.date }),
      },
    };
  },
  parseHTML: () => [{
    tag: 'day-link[data-date]',
    getAttrs: el => (isIsoDate((el as HTMLElement).getAttribute('data-date') ?? '') ? null : false),
  }],
  // The label is rendered inside the element as text, so it is what exports
  // and older app versions fall back to. No title attribute: the hover
  // preview does that job, and storage stays minimal.
  renderHTML: ({ node, HTMLAttributes }) => ['day-link', mergeAttributes(HTMLAttributes), formatDayLabel(node.attrs.date)],
  renderText: ({ node }) => formatDayLabel(node.attrs.date),
  addCommands() {
    return {
      insertDayLink: (date: string) => ({ commands }) =>
        isIsoDate(date) && commands.insertContent({ type: this.name, attrs: { date } }),
    };
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey('dayLinkOpen'),
      props: {
        // While writing, a plain click only selects the link, like any word
        // you click on; Ctrl/Cmd+click or Enter opens it. A read-only entry
        // has nothing to place a caret in, so there a click opens it.
        handleClickOn: (view, _pos, node, _nodePos, event) => {
          if (node.type.name !== this.name) return false;
          if (view.editable && !(event.ctrlKey || event.metaKey)) return false;
          requestOpenDay(node.attrs.date);
          return true;
        },
        handleKeyDown: (view, event) => {
          const sel = view.state.selection;
          if (event.key !== 'Enter' || !(sel instanceof NodeSelection) || sel.node.type.name !== this.name) return false;
          requestOpenDay(sel.node.attrs.date);
          return true;
        },
      },
    })];
  },
});
