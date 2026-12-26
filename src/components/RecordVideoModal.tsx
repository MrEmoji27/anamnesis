// ─────────────────────────────────────────────────────────────────────────────
// Video entries v1 (Labs experiment).
// Record a camera video and save it as the day's entry: live preview →
// record / stop (elapsed timer, no cap) → review → save or retake.
// Uses the proven voice-note path: getUserMedia + MediaRecorder → video/webm
// Blob → mediaStorage, which since v0.8.7 writes it to a file on the desktop
// build and keeps the IndexedDB blob in the browser; the entry gets kind:'video'.
// Feature-detected: unsupported WebViews get a clean message, never a crash.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  X, Video as VideoIcon, Square, RotateCcw, Check, GripHorizontal,
  Pause, Play, ShieldCheck, ShieldAlert, FlipHorizontal2, ChevronDown,
} from 'lucide-react';
import type { MediaItem } from '../types';
import { settingsService, type Settings } from '../services/settingsService';
import { appDataFolder, currentDiaryId, describeVideoPrivacy } from '../services/videoPrivacy';
import { BACKUP_EMBED_LIMIT_BYTES, BACKUP_WARNING, formatBytes } from '../services/videoFiles';
import {
  clampSize, clampPos, centredPos, windowWidthFor, loadWindowState, serializeWindowState,
  DEFAULT_FRAME, type Bounds, type Pos, type Size,
} from './recorderGeometry';

const IDEAL_WIDTH = 1280;     // 720p cap keeps IndexedDB + backups sane

// Camera preview sizing and window placement: generous default, freely
// resizable and draggable, both remembered. The rules live in
// recorderGeometry, which is pure and is where the clamping is tested.
const SIZE_KEY = 'anamnesis.videoRecorderSize';

const viewport = (): Bounds => ({ w: window.innerWidth, h: window.innerHeight });

/**
 * Whether this phase may be dismissed by Escape or by a click outside.
 *
 * False while the camera is running or the clip is being written: with the
 * diary visible behind the window rather than a dimmed sheet, those are the
 * two gestures most likely to be made by accident, and both used to throw the
 * take away without asking. Exported so the rule is testable and has one home.
 */
export function isDismissable(phase: Phase): boolean {
  return phase !== 'recording' && phase !== 'counting' && phase !== 'saving';
}

/**
 * The warning shown while recording, once a clip has passed the point where a
 * backup could not carry it. Null below that.
 *
 * Exported and pure so the threshold is testable without a camera. It never
 * stops or pauses anything: the recording is the user's to make, and the
 * warning exists so the choice is informed rather than prevented.
 */
export function backupWarningFor(bytes: number): string | null {
  if (bytes <= BACKUP_EMBED_LIMIT_BYTES) return null;
  return `${formatBytes(bytes)} — ${BACKUP_WARNING}`;
}

export function videoRecordingSupported(): boolean {
  return typeof navigator !== 'undefined'
    && !!navigator.mediaDevices?.getUserMedia
    && typeof window.MediaRecorder !== 'undefined'
    && (MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      || MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
      || MediaRecorder.isTypeSupported('video/webm'));
}

function pickMime(): string {
  for (const m of ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

type Phase = 'preview' | 'counting' | 'recording' | 'review' | 'saving' | 'unsupported' | 'error';

type Device = { deviceId: string; label: string };

export function RecordVideoModal({ date, onClose, onSave }: {
  date: string;
  onClose: () => void;
  /** Persist the recorded video as this date's entry (storage handled by the caller). */
  onSave: (
    video: Pick<MediaItem, 'blob' | 'type' | 'caption' | 'width' | 'height' | 'duration'>,
    title: string,
  ) => Promise<void>;
}) {
  const [phase, setPhase] = useState<Phase>(videoRecordingSupported() ? 'preview' : 'unsupported');
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState(0);
  // Counted rather than estimated: the warning names a real size, and the
  // chunks are already in hand.
  const [recordedBytes, setRecordedBytes] = useState(0);
  const [title, setTitle] = useState('');
  // getUserMedia can sit pending on a permission prompt — Record stays disabled
  // (with a "starting camera" label) until the stream is actually live.
  const [streamReady, setStreamReady] = useState(false);
  const stored = useRef(loadWindowState(
    (() => { try { return localStorage.getItem(SIZE_KEY); } catch { return null; } })(),
    typeof window === 'undefined' ? { w: 1280, h: 720 } : viewport(),
  )).current;
  const [frameSize, setFrameSize] = useState<Size>(stored.size);
  /** null until the window has rendered and can be centred against its own
   *  measured height, which is content-driven and cannot be guessed. */
  const [pos, setPos] = useState<Pos | null>(stored.pos);
  /** Controls collapse while the window is being moved, so what is dragged is
   *  header-plus-preview rather than a tall panel chasing the pointer. */
  const [dragging, setDragging] = useState(false);
  const windowRef = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [cameras, setCameras] = useState<Device[]>([]);
  const [mics, setMics] = useState<Device[]>([]);
  const [settings, setSettings] = useState<Settings>(() => settingsService.load());
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  const privacy = describeVideoPrivacy(currentDiaryId(), folder ?? undefined);

  const patchSettings = (patch: Partial<Settings>) => {
    setSettings(prev => {
      const next = { ...prev, ...patch };
      settingsService.save(next);
      return next;
    });
  };
  const dragRef = useRef<{ startX: number; startY: number; w: number; h: number } | null>(null);
  const moveRef = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null);
  /** The window's height with its controls showing, captured before they are
   *  collapsed for the drag. Clamping against the collapsed height would allow
   *  a position that only fits while collapsed -- release the pointer, the
   *  controls come back, and the window grows past the bottom of the app. */
  const expandedHeight = useRef(0);
  /** False until the window has been measured and placed. It renders hidden
   *  until then, because its height is content-driven and a position cannot be
   *  clamped against a height nobody has measured yet. */
  const [placed, setPlaced] = useState(false);

  /** The window's own footprint. Width is derived from the preview; height is
   *  content-driven, so it is measured rather than computed. */
  const windowSize = useCallback((): Size => ({
    w: windowWidthFor(frameSize.w, viewport()),
    // While moving, the live height is the collapsed one; clamp against the
    // height the window will have again the moment the pointer goes up.
    h: expandedHeight.current || windowRef.current?.offsetHeight || 0,
  }), [frameSize.w]);

  useEffect(() => { // remember size and position across sessions
    if (!pos) return;
    try { localStorage.setItem(SIZE_KEY, serializeWindowState(frameSize, pos)); }
    catch { /* private mode */ }
  }, [frameSize, pos]);

  // Place it on first render, once there is a height to place it against.
  // A remembered position is clamped here rather than trusted: it may have
  // been set on a larger monitor, which is the
  // one case nothing else in the app re-checks.
  useEffect(() => {
    if (placed || !windowRef.current) return;
    const bounds = viewport();
    const size = { w: windowWidthFor(frameSize.w, bounds), h: windowRef.current.offsetHeight };
    setPos(prev => (prev ? clampPos(prev, size, bounds) : centredPos(size, bounds)));
    setPlaced(true);
  }, [placed, frameSize.w]);

  // The actual fix, and it has to fire on more than a window resize.
  //
  // The window's height is content-driven and changes under it: the camera
  // stream arrives and the preview fills out, the privacy note opens and adds
  // about 215px, the device pickers appear once permission is granted. A
  // position clamped once at mount is stale by the time any of that happens,
  // which is how a window opened on a small screen still ended up hanging out
  // of the bottom. So both the app bounds and the window's own box are watched.
  useEffect(() => {
    const reclamp = () => {
      if (dragging) return; // mid-drag the height is the collapsed one
      const el = windowRef.current;
      if (!el) return;
      const bounds = viewport();
      setFrameSize(prev => clampSize(prev, bounds));
      setPos(prev => (prev ? clampPos(prev, { w: el.offsetWidth, h: el.offsetHeight }, bounds) : prev));
    };
    window.addEventListener('resize', reclamp);
    // jsdom has no ResizeObserver; the window listener alone is enough there.
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reclamp);
    if (ro && windowRef.current) ro.observe(windowRef.current);
    return () => {
      window.removeEventListener('resize', reclamp);
      ro?.disconnect();
    };
  }, [dragging]);

  const onMovePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Let the close button and anything else interactive in the header work.
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // Measure before the controls collapse, not after.
    expandedHeight.current = windowRef.current?.offsetHeight ?? 0;
    const from = pos ?? centredPos(windowSize(), viewport());
    moveRef.current = { startX: e.clientX, startY: e.clientY, x: from.x, y: from.y };
    setDragging(true);
  };
  const onMovePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const m = moveRef.current;
    if (!m) return;
    e.preventDefault();
    setPos(clampPos(
      { x: m.x + (e.clientX - m.startX), y: m.y + (e.clientY - m.startY) },
      windowSize(), viewport(),
    ));
  };
  const onMovePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!moveRef.current) return;
    moveRef.current = null;
    setDragging(false);
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    // The controls are back, so the window is tall again. Re-clamp against
    // what it actually is now, then stop pretending to know its height.
    requestAnimationFrame(() => {
      const h = windowRef.current?.offsetHeight ?? 0;
      expandedHeight.current = 0;
      if (h) setPos(prev => (prev ? clampPos(prev, { w: windowWidthFor(frameSize.w, viewport()), h }, viewport()) : prev));
    });
  };

  const clampFrame = (w: number, h: number) => clampSize({ w, h }, viewport());

  const onResizePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, w: frameSize.w, h: frameSize.h };
  };
  const onResizePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d) return;
    e.preventDefault();
    setFrameSize(clampFrame(d.w + (e.clientX - d.startX), d.h + (e.clientY - d.startY)));
  };
  const onResizePointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
  };
  const onResizeKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? 64 : 16;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    e.stopPropagation();
    setFrameSize(prev => clampFrame(prev.w + move[0], prev.h + move[1]));
  };

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const blobRef = useRef<Blob | null>(null);
  const reviewUrlRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const countdownRef = useRef<number | null>(null);
  const dimsRef = useRef({ w: 0, h: 0 });

  const startTicking = () => {
    timerRef.current = window.setInterval(() => setElapsed(prev => prev + 1), 1000);
  };

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
  };
  const clearTimer = () => {
    if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null; }
  };

  // Acquire the camera for the preview (and release everything on unmount).
  useEffect(() => {
    if (phase !== 'preview' || streamRef.current) return;
    let cancelled = false;
    navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: IDEAL_WIDTH },
        height: { ideal: 720 },
        // `exact` would fail outright if the remembered camera has been
        // unplugged; `ideal` falls back to whatever is there.
        ...(settings.videoCameraId ? { deviceId: { ideal: settings.videoCameraId } } : {}),
      },
      audio: settings.videoMicId ? { deviceId: { ideal: settings.videoMicId } } : true,
    }).then(stream => {
      if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
      streamRef.current = stream;
      setStreamReady(true);
      const s = stream.getVideoTracks()[0]?.getSettings();
      dimsRef.current = { w: s?.width ?? 0, h: s?.height ?? 0 };
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => {});
      }
    }).catch(err => {
      console.error('[anamnesis/video] camera acquire failed', err);
      setError(err instanceof DOMException && err.name === 'NotAllowedError'
        ? 'Camera access was denied. Allow camera + microphone access and try again.'
        : 'Could not start the camera. Is another app using it?');
      setPhase('error');
    });
    return () => { cancelled = true; };
  }, [phase, settings.videoCameraId, settings.videoMicId]);

  // Device labels are blank until permission has been granted once, so this
  // runs after the stream is live rather than on mount.
  useEffect(() => {
    if (!streamReady || !navigator.mediaDevices?.enumerateDevices) return;
    let cancelled = false;
    navigator.mediaDevices.enumerateDevices().then(list => {
      if (cancelled) return;
      const pick = (kind: MediaDeviceKind) => list
        .filter(d => d.kind === kind)
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `${kind === 'videoinput' ? 'Camera' : 'Microphone'} ${i + 1}` }));
      setCameras(pick('videoinput'));
      setMics(pick('audioinput'));
    }).catch(() => { /* listing is a convenience, not a requirement */ });
    return () => { cancelled = true; };
  }, [streamReady]);

  useEffect(() => { void appDataFolder().then(setFolder); }, []);

  useEffect(() => () => { // unmount: release everything
    clearTimer();
    if (countdownRef.current) window.clearInterval(countdownRef.current);
    recorderRef.current?.state !== 'inactive' && recorderRef.current?.stop();
    stopTracks();
    if (reviewUrlRef.current) URL.revokeObjectURL(reviewUrlRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isDismissable(phase)) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, phase]);

  const startRecording = () => {
    const stream = streamRef.current;
    if (!stream) return;
    chunksRef.current = [];
    const mime = pickMime();
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch (err) {
      console.error('[anamnesis/video] MediaRecorder failed', err);
      setError('Recording is not supported in this WebView yet.');
      setPhase('error');
      return;
    }
    rec.ondataavailable = e => {
      if (e.data.size > 0) {
        chunksRef.current.push(e.data);
        setRecordedBytes(b => b + e.data.size);
      }
    };
    rec.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: mime || 'video/webm' });
      blobRef.current = blob;
      if (reviewUrlRef.current) URL.revokeObjectURL(reviewUrlRef.current);
      reviewUrlRef.current = URL.createObjectURL(blob);
      stopTracks(); // camera light off during review
      setPhase('review');
      if (videoRef.current) {
        videoRef.current.srcObject = null;
        videoRef.current.src = reviewUrlRef.current;
        videoRef.current.controls = true;
        videoRef.current.muted = false;
      }
    };
    recorderRef.current = rec;
    rec.start(1000);
    setElapsed(0);
    setRecordedBytes(0);
    setPaused(false);
    setPhase('recording');
    startTicking();
  };

  /** Give the camera a moment before it starts capturing, the way every other
   *  recorder does. A countdown of 0 skips straight to recording. */
  const beginCountdown = () => {
    const seconds = Math.max(0, Math.min(10, settings.videoCountdown ?? 3));
    if (seconds === 0) { startRecording(); return; }
    setCountdown(seconds);
    setPhase('counting');
    let left = seconds;
    const tick = window.setInterval(() => {
      left -= 1;
      setCountdown(left);
      if (left <= 0) {
        window.clearInterval(tick);
        startRecording();
      }
    }, 1000);
    countdownRef.current = tick;
  };

  const cancelCountdown = () => {
    if (countdownRef.current) { window.clearInterval(countdownRef.current); countdownRef.current = null; }
    setCountdown(0);
    setPhase('preview');
  };

  const togglePause = () => {
    const rec = recorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      clearTimer();          // the clock stops with the recording
      setPaused(true);
    } else if (rec.state === 'paused') {
      rec.resume();
      startTicking();
      setPaused(false);
    }
  };

  const stopRecording = () => {
    clearTimer();
    setPaused(false);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
  };

  const retake = () => {
    setStreamReady(false);
    blobRef.current = null;
    if (reviewUrlRef.current) { URL.revokeObjectURL(reviewUrlRef.current); reviewUrlRef.current = null; }
    if (videoRef.current) {
      videoRef.current.controls = false;
      videoRef.current.muted = true;
      videoRef.current.removeAttribute('src');
    }
    setElapsed(0);
    setRecordedBytes(0);
    setPaused(false);
    setPhase('preview'); // re-acquires the camera
  };

  const save = async () => {
    const blob = blobRef.current;
    if (!blob) return;
    setPhase('saving');
    try {
      await onSave(
        {
          blob, type: 'video', caption: title.trim(),
          width: dimsRef.current.w || 1280, height: dimsRef.current.h || 720,
          duration: elapsed,
        },
        title.trim(),
      );
      onClose();
    } catch (err) {
      console.error('[anamnesis/video] save failed', err);
      setError('Saving the video failed, it is still in memory, try again.');
      setPhase('review');
    }
  };

  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  return (
    // Still a barrier, no longer a scrim: clicks do not reach the diary, but
    // the diary is what you see behind the window rather than a dimmed sheet.
    // Clicking it no longer closes -- that used to throw a recording away, and
    // with a live-looking diary behind it the gesture looks harmless.
    <div className="settings-overlay settings-overlay--bare">
      <div
        ref={windowRef}
        role="dialog"
        aria-label="Video entry"
        className={`settings-modal video-recorder${dragging ? ' is-moving' : ''}`}
        style={{
          width: windowWidthFor(frameSize.w, viewport()),
          ...(pos && placed ? { left: pos.x, top: pos.y } : { visibility: 'hidden' as const }),
        }}
        onClick={e => e.stopPropagation()}
      >
        <div
          className="settings-modal__header video-recorder__drag"
          onPointerDown={onMovePointerDown}
          onPointerMove={onMovePointerMove}
          onPointerUp={onMovePointerEnd}
          onPointerCancel={onMovePointerEnd}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <GripHorizontal size={14} className="video-recorder__drag-hint" aria-hidden="true" />
            <h2>Video entry</h2>
            <span className="video-recorder__badge">Labs</span>
            <span style={{ fontSize: 12, color: 'var(--ink-faint)' }}>{date}</span>
          </div>
          <button
            className="icon-button"
            type="button"
            onClick={onClose}
            disabled={!isDismissable(phase)}
            title={isDismissable(phase) ? undefined : 'Stop the recording first'}
            aria-label="Close video recorder"
          ><X size={16} /></button>
        </div>

        <div className="video-recorder__body">
          {phase === 'unsupported' && (
            <p className="video-recorder__msg">
              Video recording isn't supported in this environment yet. It needs camera access
              plus MediaRecorder with WebM, try the desktop build on Windows.
            </p>
          )}
          {phase === 'error' && <p className="video-recorder__msg video-recorder__msg--error">{error}</p>}

          {(phase === 'preview' || phase === 'counting' || phase === 'recording' || phase === 'review' || phase === 'saving') && (
            <div
              className={`video-recorder__frame${phase === 'recording' ? ' is-recording' : ''}`}
              style={{ width: frameSize.w, height: frameSize.h }}
            >
              <video
                ref={videoRef}
                className="video-recorder__video"
                data-mirror={phase !== 'review' && phase !== 'saving' && settings.videoMirror !== false}
                muted
                playsInline
                autoPlay
              />
              {phase === 'counting' && (
                <div className="video-recorder__countdown" role="status" aria-live="assertive">
                  <span>{countdown}</span>
                </div>
              )}
              {phase === 'recording' && (
                <>
                  <span className="video-recorder__timer" data-paused={paused}>
                    {paused ? 'Paused' : 'Recording'} {mmss(elapsed)}
                  </span>
                  {backupWarningFor(recordedBytes) && (
                    <span className="video-recorder__backup-warning" role="status">
                      {backupWarningFor(recordedBytes)}
                    </span>
                  )}
                </>
              )}
              <button
                type="button"
                className="video-recorder__resize"
                aria-label="Resize camera preview (arrow keys adjust, Shift for larger steps)"
                role="separator"
                aria-valuenow={Math.round(frameSize.w)}
                aria-valuemin={0}
                aria-valuemax={Math.round(viewport().w)}
                aria-valuetext={`${Math.round(frameSize.w)} pixels wide`}
                tabIndex={0}
                onPointerDown={onResizePointerDown}
                onPointerMove={onResizePointerMove}
                onPointerUp={onResizePointerEnd}
                onPointerCancel={onResizePointerEnd}
                onKeyDown={onResizeKeyDown}
                onClick={e => e.stopPropagation()}
                onDoubleClick={() => {
                  // Also recentres: a reset that left the window in a corner
                  // would only be half a reset.
                  const bounds = viewport();
                  const size = clampSize(DEFAULT_FRAME, bounds);
                  setFrameSize(size);
                  setPos(centredPos({ w: windowWidthFor(size.w, bounds), h: windowSize().h }, bounds));
                }}
              >
                <GripHorizontal size={13} />
              </button>
            </div>
          )}

          {(phase === 'review' || phase === 'saving') && (
            <input
              className="video-recorder__title"
              placeholder={`Title (optional, defaults to ${date})`}
              value={title}
              onChange={e => setTitle(e.target.value)}
              aria-label="Video entry title"
            />
          )}

          {phase === 'preview' && streamReady && (
            <div className="video-recorder__setup">
              {cameras.length > 1 && (
                <label className="video-recorder__pick">
                  <span>Camera</span>
                  <select
                    className="settings-select"
                    value={settings.videoCameraId || cameras[0]?.deviceId || ''}
                    onChange={e => patchSettings({ videoCameraId: e.target.value })}
                  >
                    {cameras.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
                  </select>
                </label>
              )}
              {mics.length > 1 && (
                <label className="video-recorder__pick">
                  <span>Microphone</span>
                  <select
                    className="settings-select"
                    value={settings.videoMicId || mics[0]?.deviceId || ''}
                    onChange={e => patchSettings({ videoMicId: e.target.value })}
                  >
                    {mics.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
                  </select>
                </label>
              )}
              <label className="video-recorder__pick">
                <span>Countdown</span>
                <select
                  className="settings-select"
                  value={settings.videoCountdown ?? 3}
                  onChange={e => patchSettings({ videoCountdown: parseInt(e.target.value, 10) })}
                >
                  <option value={0}>None</option>
                  <option value={3}>3 seconds</option>
                  <option value={5}>5 seconds</option>
                  <option value={10}>10 seconds</option>
                </select>
              </label>
              <button
                type="button"
                className="export-btn"
                data-active={settings.videoMirror !== false}
                onClick={() => patchSettings({ videoMirror: settings.videoMirror === false })}
                title="Mirrors the preview only. The recording is never flipped."
              >
                <FlipHorizontal2 size={13} /> {settings.videoMirror !== false ? 'Mirrored' : 'Not mirrored'}
              </button>
            </div>
          )}

          <div className="video-recorder__actions">
            {phase === 'preview' && (
              <button className="export-btn video-recorder__rec" type="button" onClick={beginCountdown} disabled={!streamReady}>
                <VideoIcon size={14} /> {streamReady ? 'Record' : 'Starting camera, allow access if prompted'}
              </button>
            )}
            {phase === 'counting' && (
              <button className="export-btn" type="button" onClick={cancelCountdown}>
                Cancel
              </button>
            )}
            {phase === 'recording' && (
              <>
                <button className="export-btn" type="button" onClick={togglePause}>
                  {paused ? <><Play size={13} /> Resume</> : <><Pause size={13} /> Pause</>}
                </button>
                <button className="export-btn video-recorder__rec is-live" type="button" onClick={stopRecording}>
                  <Square size={13} /> Stop
                </button>
              </>
            )}
            {(phase === 'review' || phase === 'saving') && (
              <>
                <button className="export-btn" type="button" onClick={retake} disabled={phase === 'saving'}>
                  <RotateCcw size={13} /> Retake
                </button>
                <button className="export-btn video-recorder__rec" type="button" onClick={() => void save()} disabled={phase === 'saving'}>
                  <Check size={13} /> {phase === 'saving' ? 'Saving…' : 'Save entry'}
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            className="explainer"
            aria-expanded={privacyOpen}
            onClick={() => setPrivacyOpen(v => !v)}
          >
            {privacy.encrypted
              ? <ShieldCheck size={18} className="explainer__icon" aria-hidden="true" />
              : <ShieldAlert size={18} className="explainer__icon" aria-hidden="true" />}
            <span className="explainer__text">
              <strong>{privacy.encrypted ? 'Saved in the app, encrypted' : 'Saved in the app'}</strong>
              <small>Where this recording goes, and who can open it.</small>
            </span>
            <ChevronDown size={16} className="explainer__chevron" aria-hidden="true" />
          </button>

          {privacyOpen && (
            <div className="explainer__body">
              <ul>
                <li>{privacy.where}</li>
                <li>{privacy.encryptionNote}</li>
                <li>
                  A clip over {formatBytes(BACKUP_EMBED_LIMIT_BYTES)} is named by a
                  backup rather than carried inside it. The file stays on disk either way.
                </li>
                <li>
                  {settings.videoPrivateOnly === false
                    ? 'Exports currently include your recordings, so an exported file can be opened by anything that plays video.'
                    : 'Exports leave recordings out, so a file you share cannot carry them. Backups still include them, otherwise a restore would come back without them.'}
                </li>
              </ul>
              <div className="settings-row">
                <div className="settings-row__label">
                  <span>Keep recordings inside the app</span>
                  <small>Leaves them out of exported files.</small>
                </div>
                <button
                  type="button"
                  className="settings-toggle"
                  role="switch"
                  aria-checked={settings.videoPrivateOnly !== false}
                  data-active={settings.videoPrivateOnly !== false}
                  onClick={() => patchSettings({ videoPrivateOnly: settings.videoPrivateOnly === false })}
                  aria-label="Keep recordings inside the app"
                />
              </div>

              {privacy.encrypted ? (
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Encrypt recordings</span>
                    <small>
                      {settings.videoEncrypt === false
                        ? 'Off. Recordings are stored as-is, so saving and playing are quicker, but the clip is readable to anything that can open the database.'
                        : 'On. A clip is large, so this costs a moment when saving and when playing.'}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="settings-toggle"
                    role="switch"
                    aria-checked={settings.videoEncrypt !== false}
                    data-active={settings.videoEncrypt !== false}
                    onClick={() => patchSettings({ videoEncrypt: settings.videoEncrypt === false })}
                    aria-label="Encrypt recordings"
                  />
                </div>
              ) : (
                <p className="explainer__note">
                  Encryption needs a diary password. Set one under the diary name in the
                  sidebar and every recording, old and new, is covered by it.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
