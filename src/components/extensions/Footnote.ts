/**
 * v0.8.5 - footnotes.
 *
 * The one structural thing a diary wants that no existing node covers: an
 * aside that does not interrupt the line you are reading.
 *
 * The note text lives on the marker, in a data attribute, rather than in a
 * separate list node. That is the decision the whole design rests on:
 *
 *   - The document is stored as HTML, so a footnote has to survive being
 *     serialized and parsed again. A `sup` with a `data-` attribute does;
 *     both are already on the sanitiser's allow list.
 *   - There is no second node to keep in step. Deleting a marker deletes its
 *     note, and no reference can dangle, because there is nothing to point at.
 *   - Numbering is a CSS counter, so it is always the position in the document.
 *     Delete the first of three and the other two renumber with no code
 *     involved. That was the whole difficulty here, and this is
 *     the design that makes it disappear rather than the code that handles it.
 */
import { Node, mergeAttributes } from '@tiptap/core';

export type FootnoteAttrs = { note: string };

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    footnote: {
      insertFootnote: (note: string) => ReturnType;
      updateFootnote: (note: string) => ReturnType;
    };
  }
}

export const MAX_FOOTNOTE = 2000;

export const Footnote = Node.create({
  name: 'footnote',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      note: {
        default: '',
        parseHTML: element => element.getAttribute('data-footnote') ?? '',
        renderHTML: attributes => ({ 'data-footnote': String(attributes.note ?? '').slice(0, MAX_FOOTNOTE) }),
      },
    };
  },

  parseHTML() {
    // Priority matters here. @tiptap/extension-superscript also claims `sup`,
    // and as a mark it otherwise wins: a footnote marker read back from
    // storage became an empty superscript, which renders as nothing at all.
    // The footnote was in the saved HTML and gone from the screen after a
    // reload -- content loss, and silent.
    return [{ tag: 'sup[data-footnote]', priority: 100 }];
  },

  renderHTML({ HTMLAttributes }) {
    // Deliberately empty: the number is drawn by a CSS counter, so it is the
    // marker's position rather than a value written into the document that
    // would go stale the moment one is deleted.
    return ['sup', mergeAttributes(HTMLAttributes, { class: 'footnote-ref' })];
  },

  addCommands() {
    return {
      // Selects the marker it just inserted, so the editor can open its note
      // straight away: inserting one and writing the note is a single move,
      // and a marker with no text is useless until it has some.
      insertFootnote: (note: string) => ({ state, chain }) => {
        const at = state.selection.from;
        return chain()
          .insertContent({ type: this.name, attrs: { note } })
          .setNodeSelection(at)
          .run();
      },
      updateFootnote: (note: string) => ({ commands }) =>
        commands.updateAttributes(this.name, { note }),
    };
  },
});

/**
 * Every footnote in a piece of HTML, in document order.
 *
 * Shared by the Markdown exporter and the reader, which both need the same
 * numbering the CSS counter shows on screen.
 */
export function footnotesOf(html: string): string[] {
  if (typeof document === 'undefined' || !html) return [];
  const holder = document.createElement('div');
  holder.innerHTML = html;
  return [...holder.querySelectorAll('sup[data-footnote]')]
    .map(el => (el.getAttribute('data-footnote') ?? '').trim())
    .filter(note => note.length > 0);
}
