/**
 * v0.8.2 - the reading frame.
 *
 * Portalled to <body> rather than rendered inside #root, for the same reason
 * Screensaver is: CSS fades #root for overlays, and a reader living inside it
 * would fade with it.
 *
 * Owns everything that is not layout, so no mode can forget any of it: which
 * entry is open, stepping, Escape, focus and scroll restore, and the keyboard
 * map. A reader you cannot leave is worse than no reader.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { Entry } from '../types';
import { readerMode } from './modes';
import { indexOfDate, readableEntries, stepIndex } from './navigation';

type Props = {
  entries: Entry[];
  todayKey: string;
  openDate: string;
  modeId: string;
  includeToday: boolean;
  onClose: () => void;
};

export function ReaderShell({ entries, todayKey, openDate, modeId, includeToday, onClose }: Props) {
  const mode = readerMode(modeId);
  const readable = useMemo(
    () => readableEntries(entries, todayKey, includeToday),
    [entries, todayKey, includeToday],
  );
  const [index, setIndex] = useState(() => indexOfDate(readable, openDate));

  // Whatever had focus when the reader opened gets it back on the way out, and
  // the page underneath is left where it was. The reader is a fixed overlay so
  // it does not scroll the app itself, but focusing the opener can, and landing
  // somewhere you did not leave is disorienting in a way that is hard to blame
  // on the reader at all.
  const openerRef = useRef<Element | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef({ x: 0, y: 0 });
  useEffect(() => {
    openerRef.current = document.activeElement;
    scrollRef.current = { x: window.scrollX, y: window.scrollY };
    return () => {
      const el = openerRef.current;
      if (el instanceof HTMLElement && document.body.contains(el)) {
        el.focus({ preventScroll: true });
      }
      window.scrollTo(scrollRef.current.x, scrollRef.current.y);
    };
  }, []);

  // Hide the app behind the reader, the way the screensaver does.
  //
  // Without this the reader was a transparent fixed layer: it covered nothing,
  // so the editor toolbar, the save badge and the voice panel all showed
  // through around the page, and the close button read as a stray icon
  // floating over the editor rather than as the way out of a reading view.
  //
  // #root is faded rather than unmounted, so scroll positions, open modals and
  // unsaved edits all survive, and leaving is a fade rather than a re-render.
  useEffect(() => {
    document.documentElement.dataset.reading = 'on';
    // Out of sight is out of reach too: Tab stays in the reader.
    const app = document.getElementById('root');
    if (app) app.inert = true;
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      delete document.documentElement.dataset.reading;
      if (app) app.inert = false;
    };
  }, []);

  const step = useCallback((delta: number) => {
    setIndex(i => stepIndex(i, delta, readable.length));
  }, [readable.length]);

  // A mode with internal steps gets first refusal on the arrows.
  const modeStep = useRef<((delta: number) => boolean) | null>(null);
  const registerStep = useCallback((fn: ((delta: number) => boolean) | null) => {
    modeStep.current = fn;
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      // A continuous mode has nothing to step: it scrolls, and hijacking the
      // arrows there would fight the scroll.
      if (mode?.navigation === 'continuous') return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); if (!modeStep.current?.(-1)) step(-1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); if (!modeStep.current?.(1)) step(1); }
      if (e.key === 'Home') { e.preventDefault(); setIndex(0); }
      if (e.key === 'End') { e.preventDefault(); setIndex(Math.max(0, readable.length - 1)); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode?.navigation, onClose, step, readable.length]);

  const Mode = mode?.render;

  return createPortal(
    <div ref={dialogRef} tabIndex={-1} className="reader" role="dialog" aria-modal="true" aria-label="Reading">
      <button type="button" className="reader__close" onClick={onClose} aria-label="Close reader">
        <X size={16} />
        <span>Close</span>
      </button>

      {readable.length === 0 || !Mode ? (
        <p className="reader__empty">
          Nothing to read yet. Entries appear here once you have written on a past day.
        </p>
      ) : (
        <Mode entries={readable} index={index} onIndexChange={setIndex} registerStep={registerStep} />
      )}
    </div>,
    document.body,
  );
}
