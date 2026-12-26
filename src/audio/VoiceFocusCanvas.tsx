// ─────────────────────────────────────────────────────────────────────────────
// v0.7.6 — voice focus canvas, polished. A deliberate, calm
// mode: a large quiet visualizer, clear recording/transcribing state with the
// elapsed time front-and-centre, and the live transcript with quick actions
// (insert into the entry / copy) that don't require leaving focus. Motion is
// reduced-motion aware (CSS).
// ─────────────────────────────────────────────────────────────────────────────

import { Check, ClipboardCopy, CornerDownLeft } from 'lucide-react';
import { type RefObject, useEffect, useRef, useState } from 'react';
import type { VizColorScheme, VizMode } from '../types';
import { Visualizer } from './Visualizer';
import { useChronicleStore } from '../hooks/useChronicleStore';

type Props = {
  freqDataRef:       RefObject<Uint8Array | null>;
  isRecording:       boolean;
  finalTranscript:   string;
  interimTranscript: string;
  vizMode:           VizMode;
  vizColorScheme:    VizColorScheme;
  vizBarCount:       number;
  vizShowPeaks:      boolean;
};

function formatElapsed(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function VoiceFocusCanvas({
  freqDataRef,
  isRecording,
  finalTranscript,
  interimTranscript,
  vizMode,
  vizColorScheme,
  vizBarCount,
  vizShowPeaks,
}: Props) {
  const transcriptEndRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const [inserted, setInserted] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  // Self-contained elapsed timer: counts up while recording, resets on stop.
  useEffect(() => {
    if (!isRecording) { setElapsed(0); return; }
    setElapsed(0);
    const id = window.setInterval(() => setElapsed(e => e + 1), 1000);
    return () => window.clearInterval(id);
  }, [isRecording]);

  // Auto-scroll to bottom as transcript grows.
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [finalTranscript, interimTranscript]);

  const hasTranscript = !!(finalTranscript.trim() || interimTranscript.trim());
  const hasFinal = !!finalTranscript.trim();
  const status: 'recording' | 'ready' | 'idle' =
    isRecording ? 'recording' : hasFinal ? 'ready' : 'idle';

  const copyTranscript = async () => {
    const text = finalTranscript.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* silently fail */ }
  };

  // Quick action: drop the captured transcript straight into the open entry
  // without leaving focus. upsertEntry guards non-editable (past) dates.
  const insertIntoEntry = () => {
    const text = finalTranscript.trim();
    if (!text) return;
    const { selectedDate, getEntryByDate, upsertEntry } = useChronicleStore.getState();
    const current = getEntryByDate(selectedDate)?.content ?? '';
    const para = `<p>${escapeHtml(text)}</p>`;
    upsertEntry(selectedDate, { content: current ? current + para : para });
    setInserted(true);
    setTimeout(() => setInserted(false), 1800);
  };

  return (
    <div className="voice-focus-canvas" data-status={status}>
      {/* ── Status: state + elapsed time, front and centre ── */}
      <div className="voice-focus-canvas__status">
        <span className={`vf-status-dot vf-status-dot--${status}`} aria-hidden="true" />
        <span className="vf-status-label">
          {isRecording ? 'Recording' : hasFinal ? 'Transcript ready' : 'Ready when you are'}
        </span>
        <span className="vf-status-time" aria-live="polite">
          {isRecording ? formatElapsed(elapsed) : ''}
        </span>
      </div>

      {/* ── Large, calm visualizer ── */}
      <div className="voice-focus-canvas__viz">
        <Visualizer
          active={isRecording}
          freqData={null}
          liveRef={freqDataRef}
          mode={vizMode}
          colorScheme={vizColorScheme}
          barCount={vizBarCount}
          showPeaks={vizShowPeaks}
        />
        {!isRecording && !hasTranscript && (
          <div className="voice-focus-canvas__idle-hint">
            <p>Hit record in the voice panel to begin</p>
          </div>
        )}
      </div>

      {/* ── Live transcript + quick actions ── */}
      <div className="voice-focus-canvas__transcript-wrap">
        <div className="voice-focus-canvas__transcript-header">
          <p className="eyebrow">Live Transcript</p>
          {hasFinal && (
            <div className="voice-focus-canvas__actions">
              <button
                type="button"
                className="icon-button subtle voice-focus-canvas__action-btn"
                onClick={insertIntoEntry}
                title="Insert transcript into the entry"
                aria-label="Insert transcript into the entry"
              >
                {inserted ? <Check size={13} /> : <CornerDownLeft size={13} />}
                <span>{inserted ? 'Inserted' : 'Insert'}</span>
              </button>
              <button
                type="button"
                className="icon-button subtle voice-focus-canvas__action-btn"
                onClick={copyTranscript}
                title="Copy transcript"
                aria-label="Copy transcript to clipboard"
              >
                {copied ? <Check size={13} /> : <ClipboardCopy size={13} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          )}
        </div>

        <div className="voice-focus-canvas__transcript-body">
          {hasTranscript ? (
            <p className="voice-focus-canvas__transcript-text">
              {finalTranscript}
              {interimTranscript && (
                <em className="transcript-interim"> {interimTranscript}</em>
              )}
            </p>
          ) : (
            <p className="voice-focus-canvas__transcript-empty">
              {isRecording ? 'Listening…' : 'Transcript will appear here while recording'}
            </p>
          )}
          <div ref={transcriptEndRef} />
        </div>
      </div>
    </div>
  );
}
