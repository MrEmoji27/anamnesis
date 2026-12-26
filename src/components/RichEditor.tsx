// ─────────────────────────────────────────────────────────────────────────────
// Rich-text editor (TipTap v3 / ProseMirror). Canonical content is an HTML
// string (editor.getHTML()). Pasted and dropped images are composition nodes
// backed by the entry media store. Explicitly attaching to selected text keeps
// the existing mediaAnnotation mark. Both reference IDs, never image bytes.
// ─────────────────────────────────────────────────────────────────────────────

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TextStyle, Color, FontFamily, FontSize } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { codeHighlighter } from '../document/codeHighlight';
import { newMediaPlacement } from '../document/compositionMedia';
import { Footnote } from './extensions/Footnote';
import { BlockHandles } from './extensions/BlockHandles';
import { ActiveLine } from './extensions/ActiveLine';
import { Callout, Toggle } from './extensions/Blocks';
import { DOMParser as PMDOMParser } from '@tiptap/pm/model';
import { Selection, TextSelection } from '@tiptap/pm/state';
import { markdownToHtml } from '../document/htmlContent';
import { looksLikeMarkdown } from '../document/paste';
import { RichFormattingToolbar } from './RichFormattingToolbar';
import { flushEntrySave } from '../hooks/useChronicleStore';
import { FindReplace } from './FindReplace';
import { SlashMenu, filterSlashCommands, type SlashCommand } from './SlashMenu';
import { MentionMenu, defaultMentionIndex, detectMentionQuery, mentionMenuItems, type MentionItem, type MentionNames } from './MentionMenu';
import { Typography } from './extensions/Typography';
import { TrailingNode } from './extensions/TrailingNode';
import { DayLink } from './extensions/DayLink';
import { NameMention } from './extensions/NameMention';
import { MediaAnnotation } from './extensions/MediaAnnotation';
import { MediaAnnotationLayer } from './extensions/MediaAnnotationLayer';
import { CompositionMedia, refreshCompositionMedia } from './extensions/CompositionMedia';
import { SelectionBubble } from './SelectionBubble';
import { ShortcutHelp } from './ShortcutHelp';
import type { MediaItem } from '../types';

export interface RichEditorHandle {
  focus: () => void;
  getEditor: () => Editor | null;
}

/** Stable empty fallback — a fresh `[]` per render would re-trigger effects
 *  keyed on the media array (the page ruler re-measures on identity change). */
const EMPTY_MEDIA: MediaItem[] = [];

interface RichEditorProps {
  /** Document identity (entry date). Changing it remounts via React key upstream. */
  docId?: string;
  /** Canonical HTML content. */
  value: string;
  onChange: (html: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  spellCheck?: boolean;
  fontFamily: string;
  fontSize: string;
  lineHeight: number; // px
  minHeight?: number;
  /** Files dropped or pasted into the editor → added to the entry media strip (not inline). */
  onAddFiles?: (files: File[]) => void;
  /** v0.7.6 — typewriter / focus mode (center the active line + dim the rest). */
  typewriter?: boolean;
  /** Entry media for resolving document references. */
  media?: MediaItem[];
  /** Store dropped/pasted/picked files and return items for document references. */
  onInsertFiles?: (files: File[]) => Promise<MediaItem[]>;
  /** v0.7.7 — open a media item full-size (lightbox). */
  onOpenMedia?: (item: MediaItem) => void;
  /** v0.8.5 - hands the editor out so the outline can read and drive it. */
  onEditorReady?: (editor: Editor | null) => void;
  /** v0.9.0 - the date of the entry being edited: "@yesterday" is relative to it. */
  docDate?: string;
  /** v0.9.0 - whether a day has an entry, for the "@" menu's hint. */
  hasEntryOn?: (date: string) => boolean;
  /** v0.9.0 - the names "@" offers, and how to make a new one. Days only without it. */
  mentionNames?: MentionNames;
}

export const RichEditor = forwardRef<RichEditorHandle, RichEditorProps>(
  function RichEditor(props, ref) {
    const onChangeRef = useRef(props.onChange);
    const onAddFilesRef = useRef(props.onAddFiles);
    const onInsertFilesRef = useRef(props.onInsertFiles);
    const mediaRef = useRef(props.media ?? EMPTY_MEDIA);
    const onOpenMediaRef = useRef(props.onOpenMedia);
    const readOnlyRef = useRef(!!props.readOnly);
    const lastEmittedRef = useRef<string>(props.value);
    const mediaInputRef = useRef<HTMLInputElement>(null);
    const pickerModeRef = useRef<'composition' | 'annotation'>('composition');
    // Declared before useEditor (its paste/drop handlers reference it); the real
    // implementation is assigned once `editor` exists, below.
    const insertMediaRef = useRef<(files: File[]) => void>(() => {});
    const insertAnnotationRef = useRef<(files: File[]) => void>(() => {});
    onChangeRef.current = props.onChange;
    onAddFilesRef.current = props.onAddFiles;
    onInsertFilesRef.current = props.onInsertFiles;
    mediaRef.current = props.media ?? EMPTY_MEDIA;
    onOpenMediaRef.current = props.onOpenMedia;
    readOnlyRef.current = !!props.readOnly;
    const [findOpen, setFindOpen] = useState(false);
    const [helpOpen, setHelpOpen] = useState(false);
    // v0.7.8 — small open / edit / remove menu shown when a link is clicked.
    const [linkMenu, setLinkMenu] = useState<{ href: string; left: number; top: number } | null>(null);
    // v0.8.5 - the footnote being written. A marker with no text yet opens it
    // straight away, so inserting one and typing the note is a single move.
    const [footnoteEdit, setFootnoteEdit] = useState<{ note: string; left: number; top: number } | null>(null);
    const [linkEdit, setLinkEdit] = useState<{ href: string; left: number; top: number } | null>(null);

    // Slash-menu state. Detection + keyboard live in effects below;
    // refs keep the capture-phase key handler reading fresh values.
    const [slash, setSlash] = useState<{ query: string; left: number; top: number; from: number; to: number } | null>(null);
    const [slashIndex, setSlashIndex] = useState(0);
    const slashRef = useRef(slash);
    const slashIndexRef = useRef(0);
    const slashItemsRef = useRef<SlashCommand[]>([]);
    slashRef.current = slash;
    slashIndexRef.current = slashIndex;
    const slashItems = slash ? filterSlashCommands(slash.query) : [];
    slashItemsRef.current = slashItems;

    // v0.9.0 - the "@" menu, same shape as the slash menu.
    const [mention, setMention] = useState<{ query: string; left: number; top: number; from: number; to: number } | null>(null);
    // null until an arrow key or the pointer picks a row; until then the
    // menu's own default applies (see defaultMentionIndex).
    const [mentionIndex, setMentionIndex] = useState<number | null>(null);
    const mentionRef = useRef(mention);
    mentionRef.current = mention;
    const docDateRef = useRef(props.docDate);
    docDateRef.current = props.docDate;
    const mentionNamesRef = useRef(props.mentionNames);
    mentionNamesRef.current = props.mentionNames;
    const mentionItems: MentionItem[] = mention && props.docDate
      ? mentionMenuItems(mention.query, props.docDate, props.hasEntryOn ?? (() => false), props.mentionNames)
      : [];
    const activeMention = mentionIndex ?? defaultMentionIndex(mentionItems, mention?.query ?? '');
    const mentionIndexRef = useRef(activeMention);
    mentionIndexRef.current = activeMention;
    const mentionItemsRef = useRef<MentionItem[]>([]);
    mentionItemsRef.current = mentionItems;
    // The "@" the menu was dismissed for with Escape: it stays plain text.
    const mentionDismissedRef = useRef<number | null>(null);

    const editor = useEditor({
      editable: !props.readOnly,
      content: props.value || '',
      extensions: [
        // v0.8.5 - code blocks that can be read. StarterKit ships one with no
        // language and no highlighting, so an entry recording a command was a
        // grey box. Its own codeBlock is switched off here so the two do not
        // both claim the node.
        // trailingNode: our own TrailingNode below does this job; two of them
        // registered under one name was a warning on every load (v0.9.0).
        StarterKit.configure({ link: { openOnClick: false }, codeBlock: false, trailingNode: false }),
        CodeBlockLowlight.configure({ lowlight: codeHighlighter }),
        Footnote,
        TextStyle,
        Color,
        FontFamily,
        FontSize,
        Highlight.configure({ multicolor: true }),
        TextAlign.configure({ types: ['heading', 'paragraph'] }),
        Subscript,
        Superscript,
        Table.configure({ resizable: true }),
        TableRow,
        TableHeader,
        TableCell,
        TaskList,
        TaskItem.configure({ nested: true }),
        Placeholder.configure({
          // v0.8.5 - the slash menu has existed since 0.7.x and is invisible
          // until you happen to type "/". Said once, on an empty entry, where
          // there is nothing else to read anyway.
          placeholder: ({ node, editor }) => {
            const base = props.placeholder ?? 'Type here...';
            if (node.type.name !== 'paragraph') return base;
            if (!editor.isEmpty) return base;
            return `${base}  Press / for headings, lists and more`;
          },
        }),
        BlockHandles,
        ActiveLine,
        Callout,
        Toggle,
        Typography,
        TrailingNode,
        MediaAnnotation,
        CompositionMedia.configure({ provider: {
          getMedia: id => mediaRef.current.find(item => item.id === id),
          onOpen: item => onOpenMediaRef.current?.(item),
        } }),
        DayLink,
        NameMention,
      ],
      editorProps: {
        attributes: {
          spellcheck: props.spellCheck ? 'true' : 'false',
          class: 'tt-content',
          'aria-label': 'Diary entry',
        },
        handlePaste: (view, event) => {
          const cd = event.clipboardData;
          const files = Array.from(cd?.files ?? []);
          if (files.length && !readOnlyRef.current && (onInsertFilesRef.current || onAddFilesRef.current)) {
            event.preventDefault();
            // Prefer composition insertion at the caret; fall back to the strip.
            if (onInsertFilesRef.current) void insertMediaRef.current(files);
            else onAddFilesRef.current!(files);
            return true;
          }
          // Markdown pasted as plain text → convert to HTML, but only when the
          // clipboard carries no real HTML (native rich copies still paste
          // verbatim through TipTap's schema-sanitized HTML path).
          if (!readOnlyRef.current) {
            const html = cd?.getData('text/html') ?? '';
            const text = cd?.getData('text/plain') ?? '';
            if (!html.trim() && text && looksLikeMarkdown(text)) {
              event.preventDefault();
              const dom = new window.DOMParser().parseFromString(markdownToHtml(text), 'text/html');
              const slice = PMDOMParser.fromSchema(view.state.schema).parseSlice(dom.body);
              view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
              return true;
            }
          }
          return false;
        },
        handleDrop: (view, event) => {
          const files = Array.from((event as DragEvent).dataTransfer?.files ?? []);
          if (files.length && !readOnlyRef.current && (onInsertFilesRef.current || onAddFilesRef.current)) {
            event.preventDefault();
            event.stopPropagation();
            if (onInsertFilesRef.current) {
              const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
              if (at) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(at.pos))));
              void insertMediaRef.current(files);
            }
            else onAddFilesRef.current!(files);
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor: ed }) => {
        const html = ed.getHTML();
        lastEmittedRef.current = html;
        onChangeRef.current(html);
      },
      // v0.7.5: leaving the editor persists immediately.
      onBlur: () => {
        flushEntrySave();
      },
      // Remounted (via a React key on docId) when the entry changes, so the editor
      // is created exactly once per mount.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useImperativeHandle(ref, () => ({
      focus: () => editor?.chain().focus().run(),
      getEditor: () => editor,
    }), [editor]);

    const { onEditorReady } = props;
    useEffect(() => {
      onEditorReady?.(editor ?? null);
      return () => onEditorReady?.(null);
    }, [editor, onEditorReady]);

    // Put reference nodes at the selection before storage starts. Storage can
    // take time; a later caret position must not decide where the image lands.
    const insertMedia = async (files: File[]) => {
      if (!editor || readOnlyRef.current) return;
      const fn = onInsertFilesRef.current;
      if (!fn || !files.length) return;
      const pending = files.map(() => `pending-${crypto.randomUUID()}`);
      const { $from } = editor.state.selection;
      const placement = newMediaPlacement(files.length, $from.parent.isTextblock && $from.parent.content.size > 0);
      // caption '' and not null: null falls back to the file's name, and
      // "IMG_20261112_0931" under a photo is not a caption anyone wrote.
      editor.chain().focus().insertContent(pending.map(id => ({
        type: 'mediaEmbed', attrs: { id, ...placement, caption: '' },
      }))).run();
      // Leave the caret in text after the last image, never on the image
      // itself: a selected image is replaced by the next keystroke, so pasting
      // a photo and carrying on writing used to delete the photo (v0.9.0).
      {
        let end = -1;
        editor.state.doc.descendants((node, at) => {
          if (node.type.name === 'mediaEmbed' && node.attrs.id === pending[pending.length - 1]) {
            end = at + node.nodeSize;
            return false;
          }
          return true;
        });
        if (end >= 0) {
          const tr = editor.state.tr;
          const next = tr.doc.nodeAt(end);
          if (!next || !next.isTextblock) tr.insert(end, editor.state.schema.nodes.paragraph.create());
          editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 1)).scrollIntoView());
        }
      }
      for (let i = 0; i < files.length; i++) {
        let item: MediaItem | undefined;
        try { item = (await fn([files[i]]))[0]; }
        catch (error) { console.error('[anamnesis/media] insertion failed', error); }
        if (editor.isDestroyed) return;
        let pos = -1;
        editor.state.doc.descendants((node, at) => {
          if (node.type.name === 'mediaEmbed' && node.attrs.id === pending[i]) { pos = at; return false; }
          return true;
        });
        if (pos < 0) continue; // user removed it while storage was running
        const tr = item
          ? editor.state.tr.setNodeMarkup(pos, undefined, { ...editor.state.doc.nodeAt(pos)!.attrs, id: item.id })
          : editor.state.tr.delete(pos, pos + 1);
        editor.view.dispatch(tr);
      }
    };
    insertMediaRef.current = insertMedia;

    const insertAnnotation = async (files: File[]) => {
      if (!editor || !onInsertFilesRef.current || editor.state.selection.empty || files.length !== 1) {
        void insertMediaRef.current(files);
        return;
      }
      const pendingId = `pending-${crypto.randomUUID()}`;
      editor.chain().focus().setMark('mediaAnnotation', { mediaId: pendingId }).run();
      let item: MediaItem | undefined;
      try { item = (await onInsertFilesRef.current([files[0]]))[0]; }
      catch (error) { console.error('[anamnesis/media] annotation failed', error); }
      if (editor.isDestroyed) return;
      const type = editor.state.schema.marks.mediaAnnotation;
      const tr = editor.state.tr;
      editor.state.doc.descendants((node, pos) => {
        if (!node.isText || !node.marks.some(mark => mark.type === type && mark.attrs.mediaId === pendingId)) return true;
        tr.removeMark(pos, pos + node.nodeSize, type);
        if (item) tr.addMark(pos, pos + node.nodeSize, type.create({ mediaId: item.id }));
        return true;
      });
      if (tr.docChanged) editor.view.dispatch(tr);
    };
    insertAnnotationRef.current = insertAnnotation;

    useEffect(() => {
      if (editor && !editor.isDestroyed) refreshCompositionMedia(editor.view);
    }, [editor, props.media, props.readOnly]);

    // External value changes within the same entry (e.g. voice transcript
    // append). Our own edits echo back as value === lastEmitted and are ignored.
    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      if (props.value === lastEmittedRef.current) return;
      const current = editor.getHTML();
      if (props.value !== current) {
        lastEmittedRef.current = props.value;
        editor.commands.setContent(props.value || '', { emitUpdate: false });
      }
    }, [props.value, editor]);

    // Read-only toggles without remount.
    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      editor.setEditable(!props.readOnly);
    }, [props.readOnly, editor]);

    // v0.8.5 - a selected footnote opens its note. This is what makes the
    // toolbar button and Ctrl+Alt+F work: both insert a marker and select it,
    // and it is also how the keyboard reaches an existing one.
    useEffect(() => {
      if (!editor) return;
      const check = () => {
        if (readOnlyRef.current) return;
        const sel = editor.state.selection as unknown as { node?: { type: { name: string }; attrs: { note?: string } } };
        if (sel.node?.type.name !== 'footnote') return;
        const dom = editor.view.nodeDOM(editor.state.selection.from) as HTMLElement | null;
        const box = dom?.getBoundingClientRect();
        setFootnoteEdit({
          note: String(sel.node.attrs.note ?? ''),
          left: Math.round(Math.min(box?.left ?? 40, window.innerWidth - 300)),
          top: Math.round((box?.bottom ?? 80) + 6),
        });
      };
      editor.on('selectionUpdate', check);
      return () => { editor.off('selectionUpdate', check); };
    }, [editor]);

    /**
     * Close the note editor and put the cursor back in the text.
     *
     * The marker is a node selection while its editor is open, so leaving it
     * selected means the next character typed *replaces it*: write a note, keep
     * writing the sentence, and the footnote is gone. Collapsing to just after
     * the node is what makes it a marker you passed rather than a thing you are
     * still holding.
     */
    const closeFootnote = (note?: string) => {
      setFootnoteEdit(null);
      if (!editor) return;
      const after = editor.state.selection.to;
      const chain = editor.chain().focus();
      if (note !== undefined) chain.updateFootnote(note);
      chain.setTextSelection(after).run();
    };

    // ── Slash menu ──
    const runSlash = (cmd: SlashCommand) => {
      if (!editor) return;
      const r = slashRef.current;
      if (r) editor.chain().focus().deleteRange({ from: r.from, to: r.to }).run();
      setSlash(null);
      setSlashIndex(0);
      // "/image" opens the picker for a composition image.
      if (cmd.id === 'image') { pickerModeRef.current = 'composition'; mediaInputRef.current?.click(); return; }
      cmd.run(editor);
    };

    // Detect "/" at the start of an empty paragraph and track the query.
    useEffect(() => {
      if (!editor) return;
      const detect = () => {
        if (readOnlyRef.current) { setSlash(null); return; }
        const sel = editor.state.selection;
        if (!sel.empty) { setSlash(null); return; }
        const $from = sel.$from;
        const parent = $from.parent;
        if (!parent.isTextblock || parent.type.name !== 'paragraph') { setSlash(null); return; }
        const before = parent.textBetween(0, $from.parentOffset, '\n', '￼');
        const m = /^\/(\S*)$/.exec(before);
        if (!m) { setSlash(null); return; }
        const query = m[1];
        const to = sel.from;
        const from = to - (query.length + 1);
        let coords: { left: number; bottom: number };
        try { coords = editor.view.coordsAtPos(to); } catch { setSlash(null); return; }
        setSlash({ query, left: coords.left, top: coords.bottom + 4, from, to });
        setSlashIndex(0);
      };
      editor.on('update', detect);
      editor.on('selectionUpdate', detect);
      return () => { editor.off('update', detect); editor.off('selectionUpdate', detect); };
    }, [editor]);

    // Capture-phase key handling while the menu is open (before ProseMirror).
    useEffect(() => {
      if (!editor) return;
      const dom = editor.view.dom;
      const onKeyDown = (e: KeyboardEvent) => {
        if (!slashRef.current || slashItemsRef.current.length === 0) return;
        const items = slashItemsRef.current;
        if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); setSlashIndex(i => (items.length ? (i + 1) % items.length : 0)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setSlashIndex(i => (items.length ? (i - 1 + items.length) % items.length : 0)); }
        else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); const cmd = items[slashIndexRef.current]; if (cmd) runSlash(cmd); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSlash(null); }
      };
      dom.addEventListener('keydown', onKeyDown, true);
      return () => dom.removeEventListener('keydown', onKeyDown, true);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor]);

    // ── v0.9.0 — "@" links a day ──
    const pickMention = (item: MentionItem) => {
      const r = mentionRef.current;
      setMention(null);
      setMentionIndex(null);
      if (!editor || !r) return;
      if (item.kind === 'day') {
        editor.chain().focus().deleteRange({ from: r.from, to: r.to }).insertDayLink(item.date).insertContent(' ').run();
        return;
      }
      // A new name is made first; if that is refused (a locked diary) the
      // "@words" stay as typed rather than vanishing.
      const target = item.kind === 'name' ? item : mentionNamesRef.current?.create(item.label);
      if (!target) return;
      editor.chain().focus().deleteRange({ from: r.from, to: r.to }).insertNameMention(target.id, target.label).insertContent(' ').run();
    };

    useEffect(() => {
      if (!editor) return;
      const detect = () => {
        if (readOnlyRef.current || !docDateRef.current) { setMention(null); return; }
        const sel = editor.state.selection;
        // Not in code: "@Override" is code, and a day link cannot live there.
        if (!sel.empty || !sel.$from.parent.isTextblock || sel.$from.parent.type.spec.code) { setMention(null); return; }
        const before = sel.$from.parent.textBetween(0, sel.$from.parentOffset, '\n', '\uFFFC');
        const query = detectMentionQuery(before);
        if (query === null) { mentionDismissedRef.current = null; setMention(null); return; }
        const to = sel.from;
        const from = to - (query.length + 1);
        if (from === mentionDismissedRef.current) { setMention(null); return; }
        // Where the caret cannot be measured (no layout yet), open the menu at
        // the editor's corner rather than not at all.
        let coords: { left: number; bottom: number };
        try { coords = editor.view.coordsAtPos(to); }
        catch { const r = editor.view.dom.getBoundingClientRect(); coords = { left: r.left, bottom: r.top }; }
        setMention(prev => (prev && prev.query === query && prev.from === from ? prev : { query, left: coords.left, top: coords.bottom + 4, from, to }));
        setMentionIndex(null);
      };
      editor.on('update', detect);
      editor.on('selectionUpdate', detect);
      return () => { editor.off('update', detect); editor.off('selectionUpdate', detect); };
    }, [editor]);

    useEffect(() => {
      if (!editor) return;
      const dom = editor.view.dom;
      const onKeyDown = (e: KeyboardEvent) => {
        if (!mentionRef.current) return;
        const items = mentionItemsRef.current;
        if (e.key === 'Escape') {
          e.preventDefault(); e.stopPropagation();
          mentionDismissedRef.current = mentionRef.current.from;
          setMention(null);
          return;
        }
        if (!items.length) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); setMentionIndex((mentionIndexRef.current + 1) % items.length); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); const cur = mentionIndexRef.current; setMentionIndex(cur < 0 ? items.length - 1 : (cur - 1 + items.length) % items.length); }
        else if (e.key === 'Enter') {
          const item = items[mentionIndexRef.current];
          if (!item) return; // nothing chosen: Enter is an ordinary Enter
          e.preventDefault(); e.stopPropagation(); pickMention(item);
        }
      };
      dom.addEventListener('keydown', onKeyDown, true);
      return () => dom.removeEventListener('keydown', onKeyDown, true);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor]);

    // ── v0.7.8 — link niceties ──
    // Clicking a link (openOnClick is off, so the click just places the caret)
    // pops a small open / edit / remove menu next to it.
    useEffect(() => {
      if (!editor) return;
      const dom = editor.view.dom as HTMLElement;
      const onClick = (e: MouseEvent) => {
        if (e.ctrlKey || e.metaKey) return; // modifier-clicks are annotation/open gestures
        // v0.8.5 - a footnote marker opens its own editor. Checked before the
        // link case so a footnote inside a link still edits the note.
        const fn = (e.target as HTMLElement)?.closest?.('sup[data-footnote]') as HTMLElement | null;
        if (fn && !readOnlyRef.current) {
          const box = fn.getBoundingClientRect();
          setLinkMenu(null);
          setFootnoteEdit({
            note: fn.getAttribute('data-footnote') ?? '',
            left: Math.round(Math.min(box.left, window.innerWidth - 300)),
            top: Math.round(box.bottom + 6),
          });
          return;
        }
        setFootnoteEdit(null);

        const a = (e.target as HTMLElement)?.closest?.('a[href]') as HTMLAnchorElement | null;
        if (!a) { setLinkMenu(null); return; }
        const r = a.getBoundingClientRect();
        setLinkMenu({ href: a.getAttribute('href') ?? '', left: Math.round(r.left), top: Math.round(r.bottom + 6) });
      };
      dom.addEventListener('click', onClick);
      return () => dom.removeEventListener('click', onClick);
    }, [editor]);

    /**
     * v0.8.5 - the link box is part of the app now.
     *
     * This was window.prompt, which in the packaged build is a Windows dialog
     * titled "tauri.localhost says". It blocks the whole webview, ignores the
     * theme, and announces the app's internal host to the person using it.
     */
    const promptLink = () => {
      if (!editor || readOnlyRef.current) return;
      const prev = editor.getAttributes('link').href as string | undefined;
      const box = (() => {
        try { return editor.view.coordsAtPos(editor.state.selection.from); }
        catch { return { left: 80, bottom: 120 }; }
      })();
      setLinkEdit({
        href: prev ?? 'https://',
        left: Math.round(Math.min(box.left, window.innerWidth - 320)),
        top: Math.round(box.bottom + 8),
      });
    };

    const applyLink = (href: string) => {
      setLinkEdit(null);
      if (!editor) return;
      const url = href.trim();
      if (!url || url === 'https://') { editor.chain().focus().extendMarkRange('link').unsetLink().run(); return; }
      editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
    };

    // Typewriter / focus mode: toggle the root class (CSS dims non-active lines)
    // and keep the active line vertically centered as the caret moves.
    useEffect(() => {
      if (!editor) return;
      const root = editor.view.dom.closest('.rich-editor');
      if (root) root.classList.toggle('typewriter', !!props.typewriter);
    }, [editor, props.typewriter]);

    useEffect(() => {
      if (!editor || !props.typewriter) return;
      const center = () => {
        const $from = editor.state.selection.$from;
        if ($from.depth === 0) return;
        const dom = editor.view.nodeDOM($from.before(1));
        if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'center', inline: 'nearest' });
      };
      editor.on('selectionUpdate', center);
      editor.on('update', center);
      center();
      return () => { editor.off('selectionUpdate', center); editor.off('update', center); };
    }, [editor, props.typewriter]);

    const cssVars = {
      '--tt-font-family': props.fontFamily,
      '--tt-font-size': props.fontSize,
      '--tt-line-height': `${props.lineHeight}px`,
      '--tt-min-height': `${props.minHeight ?? 200}px`,
    } as React.CSSProperties;

    return (
      <div
        className="rich-editor"
        style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, ...cssVars }}
        onKeyDown={(e) => {
          // v0.8.5 - a footnote from the keyboard, without leaving the line.
          if ((e.metaKey || e.ctrlKey) && e.altKey && (e.key === 'f' || e.key === 'F')) {
            if (props.readOnly) return;
            e.preventDefault();
            editor?.chain().focus().insertFootnote('').run();
            return;
          }
          if ((e.metaKey || e.ctrlKey) && (e.key === 'f' || e.key === 'F')) {
            if (props.readOnly) return;
            e.preventDefault();
            setFindOpen(true);
          }
          if ((e.metaKey || e.ctrlKey) && e.key === '/') {
            e.preventDefault();
            setHelpOpen(true);
          }
          // v0.8.5 - Ctrl+K is search, everywhere, which is what it means in
          // almost everything else. It was the link shortcut here from 0.7.8,
          // so pressing it looking for search opened a link dialog instead.
          // The link keeps the same key with Shift.
          if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'k' || e.key === 'K')) {
            if (props.readOnly) return;
            e.preventDefault();
            promptLink();
          }
          if (e.key === 'Escape' && linkMenu) setLinkMenu(null);
        }}
      >
        {!props.readOnly && (
          <RichFormattingToolbar
            editor={editor}
            onInsertMedia={props.onInsertFiles ? () => {
              pickerModeRef.current = editor && !editor.state.selection.empty ? 'annotation' : 'composition';
              mediaInputRef.current?.click();
            } : undefined}
          />
        )}
        {!props.readOnly && (
          <SelectionBubble
            editor={editor}
            onAttachMedia={props.onInsertFiles ? () => {
              pickerModeRef.current = 'annotation';
              mediaInputRef.current?.click();
            } : undefined}
          />
        )}
        {findOpen && editor && !props.readOnly && (
          <FindReplace
            editor={editor}
            onClose={() => { setFindOpen(false); editor.chain().focus().run(); }}
          />
        )}
        <div
          className="rich-editor__content-wrap"
          style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
          // v0.7.8 — click-anywhere-to-write: clicking the empty column below the
          // last line focuses the editor with the caret at the end, so the whole
          // page feels writable. Clicks inside the prose keep their meaning.
          onClick={e => {
            if (!editor || props.readOnly) return;
            const target = e.target as HTMLElement;
            if (target.closest('.ProseMirror')) return;
            // A drag-select that ends outside the prose also lands here (the
            // click target becomes the common ancestor) — don't stomp on the
            // selection the user just made.
            if (!editor.state.selection.empty) return;
            editor.chain().focus('end').run();
          }}
        >
          <EditorContent editor={editor} className="rich-editor__content" />
        </div>
        {linkEdit && !props.readOnly && (
          <div className="footnote-editor link-editor" style={{ left: linkEdit.left, top: linkEdit.top }}>
            <input
              autoFocus
              type="url"
              value={linkEdit.href}
              aria-label="Link URL"
              placeholder="https://"
              onChange={e => setLinkEdit({ ...linkEdit, href: e.target.value })}
              onKeyDown={e => {
                if (e.key === 'Escape') { e.stopPropagation(); setLinkEdit(null); editor?.chain().focus().run(); }
                if (e.key === 'Enter') { e.preventDefault(); applyLink(linkEdit.href); }
              }}
            />
            <div className="footnote-editor__row">
              <small>Enter to apply</small>
              <button type="button" className="link-menu__btn" onClick={() => { setLinkEdit(null); editor?.chain().focus().run(); }}>Cancel</button>
              <button type="button" className="link-menu__btn" onClick={() => applyLink(linkEdit.href)}>Apply</button>
            </div>
          </div>
        )}

        {footnoteEdit && !props.readOnly && (
          <div className="footnote-editor" style={{ left: footnoteEdit.left, top: footnoteEdit.top }}>
            <textarea
              autoFocus
              value={footnoteEdit.note}
              aria-label="Footnote text"
              maxLength={2000}
              placeholder="The aside itself"
              onChange={e => setFootnoteEdit({ ...footnoteEdit, note: e.target.value })}
              onKeyDown={e => {
                if (e.key === 'Escape') { e.stopPropagation(); closeFootnote(); }
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) closeFootnote(footnoteEdit.note);
              }}
            />
            <div className="footnote-editor__row">
              <small>Ctrl+Enter to save</small>
              <button
                type="button"
                className="link-menu__btn"
                onClick={() => { editor?.chain().focus().deleteSelection().run(); setFootnoteEdit(null); }}
              >Remove</button>
              <button
                type="button"
                className="link-menu__btn"
                onClick={() => closeFootnote(footnoteEdit.note)}
              >Save</button>
            </div>
          </div>
        )}

        {linkMenu && !props.readOnly && (
          <div className="link-menu" style={{ position: 'fixed', left: linkMenu.left, top: linkMenu.top }}>
            <span className="link-menu__href" title={linkMenu.href}>{linkMenu.href}</span>
            <button
              type="button"
              className="link-menu__btn"
              onClick={() => { window.open(linkMenu.href, '_blank', 'noopener'); setLinkMenu(null); }}
            >Open</button>
            <button
              type="button"
              className="link-menu__btn"
              onClick={() => { setLinkMenu(null); promptLink(); }}
            >Edit</button>
            <button
              type="button"
              className="link-menu__btn"
              onClick={() => { editor?.chain().focus().extendMarkRange('link').unsetLink().run(); setLinkMenu(null); }}
            >Remove</button>
          </div>
        )}
        {editor && (
          <MediaAnnotationLayer editor={editor} media={props.media ?? EMPTY_MEDIA} onOpenMedia={props.onOpenMedia} />
        )}
        <input
          ref={mediaInputRef}
          type="file"
          accept="image/*,video/*"
          multiple
          style={{ display: 'none' }}
          onChange={e => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            const mode = pickerModeRef.current;
            pickerModeRef.current = 'composition';
            if (mode === 'annotation') void insertAnnotationRef.current(files);
            else void insertMediaRef.current(files);
          }}
          aria-label="Insert media"
        />
        {mention && (
          <MentionMenu
            items={mentionItems}
            index={activeMention}
            left={mention.left}
            top={mention.top}
            onPick={pickMention}
            onHoverIndex={setMentionIndex}
          />
        )}
        {slash && slashItems.length > 0 && (
          <SlashMenu
            items={slashItems}
            index={slashIndex}
            left={slash.left}
            top={slash.top}
            onPick={runSlash}
            onHoverIndex={setSlashIndex}
          />
        )}
        {helpOpen && <ShortcutHelp onClose={() => setHelpOpen(false)} />}
      </div>
    );
  },
);
