import { ChevronRight, ClipboardCopy, FileText, Mic, Pause, Play, Square, Trash2, Download, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChronicleStore } from '../hooks/useChronicleStore';
import type { AudioNote, Entry, VizColorScheme, VizMode } from '../types';
import { Visualizer } from './Visualizer';
import { audioStorage } from '../services/mediaStorage';
import { downloadBlob } from '../services/download';
import type { TtsResourceProfile } from '../services/ttsResources';

interface ISpeechRecognitionEvent {
  readonly resultIndex: number;
  readonly results: { length: number; [i: number]: { isFinal: boolean; [i: number]: { transcript: string } } };
}
interface ISpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: ISpeechRecognitionEvent) => void) | null;
  onerror:  ((e: Event) => void) | null;
  onend:    (() => void) | null;
  start(): void;
  stop(): void;
}
declare global {
  interface Window {
    SpeechRecognition?: new () => ISpeechRecognition;
    webkitSpeechRecognition?: new () => ISpeechRecognition;
  }
}

type AudioPanelProps = {
  entry?: Entry;
  selectedDate: string;
  canEdit: boolean;
  onRecordingChange: (recording: boolean) => void;
  dualEntry: boolean;
  speechLang: string;
  autoInsertTranscript: boolean;
  vizMode: VizMode;
  vizColorScheme: VizColorScheme;
  vizBarCount: number;
  vizShowPeaks: boolean;
  transcriptionBackend: 'native' | 'whisper';
  transcriptionModel: string;
  transcriptionTask: 'transcribe' | 'translate';
  transcriptionResourceProfile: TtsResourceProfile;
  transcriptionResourceUnlocked: boolean;
  transcriptionMaxThreads: number;
  micDeviceId?: string;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  voiceMode?: boolean;
  onFreqData?: (data: Uint8Array | null) => void;
  onVoiceState?: (recording: boolean, final?: string, interim?: string) => void;
};

export function isCurrentTranscriptionMessage(
  message: { noteId?: string; requestId?: number },
  noteId: string,
  requestId: number,
): boolean {
  return message.noteId === noteId && message.requestId === requestId;
}

export function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && error.name === 'AbortError');
}

export function isCurrentRecordingStart(startId: number, currentId: number): boolean {
  return startId === currentId;
}

export function isCurrentTranscriptionRequest(requestId: number, currentId: number): boolean {
  return requestId === currentId;
}

export async function decodeAudioDataAndClose(context: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  try {
    return await context.decodeAudioData(data);
  } finally {
    await context.close().catch(() => {});
  }
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60).toString().padStart(2, '0');
  const s = (seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function formatTimestamp(seconds: number): string {
  const m = Math.floor(seconds / 60).toString().padStart(2, '0');
  const s = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function mapLocaleToWhisperLanguage(locale: string): string | null {
  if (locale === 'auto') return null;
  // Hinglish: pass null so Whisper auto-detects. On mixed Hindi-English audio,
  // auto-detect produces Roman-script output ("kya kar rhe ho") instead of
  // Devanagari, which is what we want for code-switched speech.
  if (locale === 'hi-en') return null;
  if (!locale) return 'en';
  const base = locale.split('-')[0].toLowerCase();
  const map: Record<string, string> = {
    en: 'english',
    es: 'spanish',
    fr: 'french',
    de: 'german',
    it: 'italian',
    pt: 'portuguese',
    ja: 'japanese',
    ko: 'korean',
    zh: 'chinese',
    ar: 'arabic',
    hi: 'hindi',
    ru: 'russian',
    nl: 'dutch',
    sv: 'swedish',
    tr: 'turkish',
  };
  return map[base] ?? null;
}

function getSpeechRecClass(): (new () => ISpeechRecognition) | null {
  return (window.SpeechRecognition ?? window.webkitSpeechRecognition) ?? null;
}

function capitalizeFirst(text: string): string {
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function addTrailingPeriod(text: string): string {
  const t = text.trimEnd();
  if (!t) return t;
  const last = t[t.length - 1];
  if (/[.!?]/.test(last)) return t;
  return t + '.';
}

import { LottieCue } from '../components/LottieCue';

function appendTranscript(current: string, transcript: string): string {
  const cleanTranscript = transcript.trim();
  if (!cleanTranscript) return current;
  // v0.7.4 — entry content is rich HTML; append the transcript as paragraph(s).
  const esc = (t: string) => t
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = cleanTranscript
    .split(/\n{2,}/)
    .map(p => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('');
  const trimmedCurrent = current.trimEnd();
  return trimmedCurrent ? trimmedCurrent + html : html;
}

export function AudioPanel({
  entry,
  selectedDate,
  canEdit,
  onRecordingChange,
  dualEntry,
  speechLang,
  autoInsertTranscript,
  vizMode,
  vizColorScheme,
  vizBarCount,
  vizShowPeaks,
  transcriptionBackend,
  transcriptionModel,
  transcriptionTask,
  transcriptionResourceProfile,
  transcriptionResourceUnlocked,
  transcriptionMaxThreads,
  micDeviceId,
  collapsed,
  onToggleCollapse,
  voiceMode,
  onFreqData,
  onVoiceState,
}: AudioPanelProps) {
  const upsertEntry              = useChronicleStore(s => s.upsertEntry);
  const addAudioNote             = useChronicleStore(s => s.addAudioNote);
  const deleteAudioNote          = useChronicleStore(s => s.deleteAudioNote);
  const updateAudioNoteTranscript = useChronicleStore(s => s.updateAudioNoteTranscript);
  const renameAudioNote           = useChronicleStore(s => s.renameAudioNote);
  const audioNotes               = useChronicleStore(s => s.audioNotes);
 
  const [isRecording,       setIsRecording]       = useState(false);
  const [activeNoteId,      setActiveNoteId]       = useState<string | null>(null);
  const [isPlaying,         setIsPlaying]          = useState(false);
  const [error,             setError]              = useState<string | null>(null);
  const [timerSecs,         setTimerSecs]          = useState(0);
  const [finalTranscript,   setFinalTranscript]    = useState('');
  const [interimTranscript, setInterimTranscript]  = useState('');
  const [expandedNoteId,    setExpandedNoteId]     = useState<string | null>(null);
  const [copied,            setCopied]             = useState<string | null>(null);
  const [editingNoteId,    setEditingNoteId]    = useState<string | null>(null);
  const [editingName,      setEditingName]      = useState('');
  const [transcribingStatus, setTranscribingStatus] = useState<'idle' | 'loading' | 'progress' | 'analyzing' | 'completed' | 'error'>('idle');
  const [transcribingProgress, setTranscribingProgress] = useState(0);
  const [transcribingProgressFile, setTranscribingProgressFile] = useState('');

  const mediaRecorder     = useRef<MediaRecorder | null>(null);
  const chunks            = useRef<Blob[]>([]);
  const startedAt         = useRef<number>(0);
  const audioRef          = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef       = useRef<AudioContext | null>(null);
  const analyserRef       = useRef<AnalyserNode | null>(null);
  const animFrameRef      = useRef<number>(0);
  const timerRef          = useRef<ReturnType<typeof setInterval> | null>(null);
  const recognitionRef    = useRef<ISpeechRecognition | null>(null);
  const finalRef          = useRef('');
  const dualRef           = useRef(dualEntry);
  const autoInsertRef     = useRef(autoInsertTranscript);
  const speechLangRef     = useRef(speechLang);
  const onChangeRef       = useRef(onRecordingChange);
  const targetEntryIdRef  = useRef<string | undefined>(undefined);
  const workerRef         = useRef<Worker | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const liveFreqDataRef    = useRef<Uint8Array | null>(null);

  const sourceNodeRef     = useRef<MediaStreamAudioSourceNode | null>(null);
  const playbackSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const playbackCtxRef    = useRef<AudioContext | null>(null);
  const playbackRafRef    = useRef<number>(0);
  const playbackAnalyserRef = useRef<AnalyserNode | null>(null);

  const onFreqDataRef    = useRef(onFreqData);
  const onVoiceStateRef  = useRef(onVoiceState);
  const nameEditCancelled = useRef(false);
  const transcriptionModelRef = useRef(transcriptionModel);
  const transcriptionTaskRef = useRef(transcriptionTask);
  const transcriptionRequestRef = useRef(0);
  const recordingAttemptRef = useRef(0);

  dualRef.current       = dualEntry;
  autoInsertRef.current = autoInsertTranscript;
  speechLangRef.current = speechLang;
  onChangeRef.current   = onRecordingChange;
  onFreqDataRef.current  = onFreqData;
  onVoiceStateRef.current = onVoiceState;
  transcriptionModelRef.current = transcriptionModel;
  transcriptionTaskRef.current = transcriptionTask;

  useEffect(() => {
    // Whisper selects its thread count when the model worker initializes.
    workerRef.current?.terminate();
    workerRef.current = null;
    transcriptionRequestRef.current += 1;
  }, [transcriptionResourceProfile, transcriptionResourceUnlocked, transcriptionMaxThreads]);

  const entryId = entry?.id;
  const notes = useMemo(
    () => (entryId ? audioNotes.filter(n => n.entryId === entryId) : []),
    [audioNotes, entryId],
  );

  const startPlaybackAnalyser = useCallback(() => {
    if (!audioRef.current) return;
    let ctx = playbackCtxRef.current;
    if (!ctx || ctx.state === 'closed') {
      ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      playbackCtxRef.current = ctx;
    }
    let analyser = playbackAnalyserRef.current;
    if (!analyser) {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 512; // 256 bins — enough resolution to spread across bands
      analyser.smoothingTimeConstant = 0.75;
      playbackAnalyserRef.current = analyser;
    }
    let source = playbackSourceRef.current;
    if (!source) {
      source = ctx.createMediaElementSource(audioRef.current);
      playbackSourceRef.current = source;
      source.connect(analyser);
      analyser.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    cancelAnimationFrame(playbackRafRef.current);
    const tick = () => {
      if (!playbackAnalyserRef.current) return;
      const data = new Uint8Array(playbackAnalyserRef.current.frequencyBinCount);
      playbackAnalyserRef.current.getByteFrequencyData(data);
      liveFreqDataRef.current = data;
      playbackRafRef.current = requestAnimationFrame(tick);
    };
    playbackRafRef.current = requestAnimationFrame(tick);
  }, []);

  const stopPlaybackAnalyser = useCallback(() => {
    cancelAnimationFrame(playbackRafRef.current);
    liveFreqDataRef.current = null;
  }, []);

  useEffect(() => {
    const audio = new Audio();
    const onEnded = () => {
      setIsPlaying(false);
      stopPlaybackAnalyser();
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
        activeObjectUrlRef.current = null;
      }
    };
    audio.addEventListener('ended', onEnded);
    audioRef.current = audio;
    return () => {
      audio.removeEventListener('ended', onEnded);
      audio.pause();
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
        activeObjectUrlRef.current = null;
      }
    };
  }, [stopPlaybackAnalyser]);

  /*
   * The player holds the sound itself, so it plays on after its note is gone.
   * This watches the notes and not the delete button: a restore or a change of
   * diary takes notes away too, and a note can go while its sound still loads.
   */
  const playingNoteGone = isPlaying && !audioNotes.some(n => n.id === activeNoteId);
  useEffect(() => {
    if (!playingNoteGone) return;
    audioRef.current?.pause();
    setIsPlaying(false);
    setActiveNoteId(null);
    stopPlaybackAnalyser();
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, [playingNoteGone, stopPlaybackAnalyser]);

  useEffect(() => {
    return () => {
      cancelAnimationFrame(animFrameRef.current);
      audioCtxRef.current?.close().catch(() => {});
      cancelAnimationFrame(playbackRafRef.current);
      playbackCtxRef.current?.close().catch(() => {});
      if (timerRef.current) clearInterval(timerRef.current);
      recognitionRef.current?.stop();
      onChangeRef.current(false);
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      transcriptionRequestRef.current += 1;
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
      }
    };
  }, []);

  const startAnalyser = useCallback((stream: MediaStream) => {
    const ctx      = new AudioContext();
    // Some webviews/browsers create the context in a "suspended" state. While
    // suspended, getByteFrequencyData() only ever returns zeros, so the
    // visualizer stays flat and audio looks like it's "not being picked up"
    // regardless of which mic is selected. Resume it explicitly.
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512; // 256 bins — enough resolution to spread across bands
    analyser.smoothingTimeConstant = 0.75;
    // Retain the source node in a ref. If it's only referenced locally it can be
    // garbage-collected mid-recording, silently disconnecting the audio graph
    // and freezing the analyser output at zero.
    const source = ctx.createMediaStreamSource(stream);
    source.connect(analyser);
    sourceNodeRef.current = source;
    audioCtxRef.current  = ctx;
    analyserRef.current  = analyser;
    const tick = () => {
      const data = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(data);
      liveFreqDataRef.current = data;
      onFreqDataRef.current?.(data);
      animFrameRef.current = requestAnimationFrame(tick);
    };
    animFrameRef.current = requestAnimationFrame(tick);
  }, []);

  const stopAnalyser = useCallback(() => {
    cancelAnimationFrame(animFrameRef.current);
    try { sourceNodeRef.current?.disconnect(); } catch { /* already gone */ }
    sourceNodeRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    analyserRef.current = null;
    liveFreqDataRef.current = null;
    onFreqDataRef.current?.(null);
  }, []);

  const ensureEntry = () => {
    if (entryId) return entryId;
    upsertEntry(selectedDate, { title: '', content: '', tags: [] });
    return useChronicleStore.getState().getEntryByDate(selectedDate)?.id;
  };

  const startRecording = async () => {
    if (!canEdit) { setError("Voice notes can only be added to today's entry."); return; }
    const startId = ++recordingAttemptRef.current;
    const targetId = ensureEntry();
    if (!targetId) return;
    targetEntryIdRef.current = targetId;

    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setError('Recording is not available in this environment.');
      return;
    }

    try {
      setError(null);
      const stream   = await navigator.mediaDevices.getUserMedia(micDeviceId ? { audio: { deviceId: { ideal: micDeviceId } } } : { audio: true });
      if (!isCurrentRecordingStart(startId, recordingAttemptRef.current)) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      // Diagnostics: a stream can be returned with no track, or with a track the
      // OS has muted (Windows mic privacy / hardware mute) — both yield silent
      // recordings and a dead visualizer. Surface that instead of failing quietly.
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        setError('No microphone audio track was returned — check your microphone permissions for this app.');
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      const track = audioTracks[0];
      console.info('[mic] capture track:', { label: track.label, enabled: track.enabled, muted: track.muted, readyState: track.readyState });
      if (track.muted) {
        setError(`Microphone "${track.label || 'default'}" is muted by the system. Check Windows microphone privacy settings and that the device isn't hardware-muted.`);
      }

      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunks.current    = [];
      startedAt.current = performance.now();

      recorder.addEventListener('dataavailable', e => { if (e.data.size) chunks.current.push(e.data); });
      recorder.addEventListener('stop', async () => {
        let transcript = null;
        if (transcriptionBackend === 'native') {
          const rawTranscript = finalRef.current.trim();
          transcript = rawTranscript ? addTrailingPeriod(capitalizeFirst(rawTranscript)) : null;
        }

        try {
          const blob     = new Blob(chunks.current, { type: mimeType || 'audio/webm' });
          console.info('[mic] recorded blob bytes:', blob.size, 'chunks:', chunks.current.length);
          if (blob.size === 0) {
            setError('Recording captured no audio data — the microphone produced silence. Check OS mic permissions/privacy settings.');
          }
          const tid      = targetEntryIdRef.current!;
          const noteIndex = useChronicleStore.getState().getAudioForEntry(tid).length + 1;
          const noteId = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 9);
          
          // Save the sound to IndexedDB.
          //
          // v0.8.9 - the owning diary comes with it. audioStorage used to
          // encrypt with the first unlocked encrypted diary's key whatever
          // diary the note belonged to, which could put a note recorded in an
          // unencrypted diary under a key nothing would ever unwrap.
          const { diaryIdForEntry } = await import('../services/db');
          const ownerId = await diaryIdForEntry(tid);
          await audioStorage.put(noteId, blob, ownerId ?? undefined);

          // Save the metadata to Zustand/localStorage
          addAudioNote({
            id:       noteId,
            entryId:  tid,
            audioUrl: '',
            name:     `Voice note ${noteIndex}`,
            duration: Math.max(1, Math.round((performance.now() - startedAt.current) / 1000)),
            transcript: transcriptionBackend === 'whisper' ? 'Transcribing...' : transcript,
          });

          if (transcriptionBackend === 'native' && (dualRef.current || autoInsertRef.current) && transcript) {
            const current = useChronicleStore.getState().getEntryByDate(selectedDate)?.content ?? '';
            upsertEntry(selectedDate, { content: appendTranscript(current, transcript) });
          }

          if (transcriptionBackend === 'whisper') {
            try {
              setTranscribingStatus('loading');
              setTranscribingProgress(0);
              setTranscribingProgressFile('');

              const arrayBuffer = await blob.arrayBuffer();
              const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
              const audioBuffer = await decodeAudioDataAndClose(audioCtx, arrayBuffer);

              const offlineCtx = new OfflineAudioContext(
                1,
                Math.round(audioBuffer.duration * 16000),
                16000
              );
              const bufferSource = offlineCtx.createBufferSource();
              bufferSource.buffer = audioBuffer;
              bufferSource.connect(offlineCtx.destination);
              bufferSource.start();

              const renderedBuffer = await offlineCtx.startRendering();
              const audioData = renderedBuffer.getChannelData(0);

              if (!workerRef.current) {
                workerRef.current = new Worker(
                  new URL('./transcription.worker.ts', import.meta.url),
                  { type: 'module' }
                );
              }

              const worker = workerRef.current;
              const requestId = ++transcriptionRequestRef.current;
              
              const handleWorkerMessage = (event: MessageEvent) => {
                const { status, progress, file, text, segments, error, noteId: msgNoteId, requestId: msgRequestId } = event.data;
                if (!isCurrentTranscriptionMessage({ noteId: msgNoteId, requestId: msgRequestId }, noteId, requestId)) return;
                
                if (status === 'loading') {
                  setTranscribingStatus('loading');
                } else if (status === 'progress') {
                  setTranscribingStatus('progress');
                  setTranscribingProgress(progress || 0);
                  if (file) setTranscribingProgressFile(file);
                } else if (status === 'analyzing') {
                  setTranscribingStatus('analyzing');
                } else if (status === 'completed') {
                  setTranscribingStatus('completed');
                  const cleanText = text ? addTrailingPeriod(capitalizeFirst(text.trim())) : '';
                  
                  updateAudioNoteTranscript(noteId, cleanText || 'No speech detected.', segments);
                  
                  if ((dualRef.current || autoInsertRef.current) && cleanText) {
                    const current = useChronicleStore.getState().getEntryByDate(selectedDate)?.content ?? '';
                    upsertEntry(selectedDate, { content: appendTranscript(current, cleanText) });
                  }
                  
                  worker.removeEventListener('message', handleWorkerMessage);
                } else if (status === 'error') {
                  setTranscribingStatus('error');
                  setError(error || 'Whisper transcription failed.');
                  updateAudioNoteTranscript(noteId, 'Transcription failed.');
                  worker.removeEventListener('message', handleWorkerMessage);
                }
              };

              worker.addEventListener('message', handleWorkerMessage);
              
              const whisperLang = mapLocaleToWhisperLanguage(speechLangRef.current);
              worker.postMessage({
                audio: audioData,
                language: whisperLang,
                modelName: transcriptionModelRef.current,
                task: transcriptionTaskRef.current,
                resourceProfile: transcriptionResourceProfile,
                resourceUnlocked: transcriptionResourceUnlocked,
                maxThreads: transcriptionMaxThreads,
                noteId: noteId,
                requestId,
              });

            } catch (err: any) {
              console.error(err);
              setError('Failed to process audio for Whisper.');
              updateAudioNoteTranscript(noteId, 'Failed to process audio.');
              setTranscribingStatus('error');
            }
          }
        } catch (err) {
          console.error(err);
          setError('Could not save that recording.');
        }
        finally {
          stream.getTracks().forEach(t => t.stop());
          stopAnalyser();
          if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
          setTimerSecs(0);
          finalRef.current = '';
          setFinalTranscript('');
          setInterimTranscript('');
          onChangeRef.current(false);
        }
      });

      const SpeechRec = getSpeechRecClass();
      if (SpeechRec && transcriptionBackend === 'native') {
        const rec       = new SpeechRec();
        rec.continuous      = true;
        rec.interimResults  = true;
        // hi-en (Hinglish): use en-IN so the browser engine outputs Roman-script
        // transliteration for code-switched Hindi-English speech.
        // hi-IN outputs Devanagari; en-IN handles Hinglish in Roman alphabet.
        rec.lang            = speechLangRef.current === 'hi-en' ? 'en-IN' : (speechLangRef.current === 'auto' ? (navigator.language || 'en-US') : speechLangRef.current);
        finalRef.current    = '';
        setFinalTranscript('');
        setInterimTranscript('');
        rec.onresult = event => {
          let interim = '';
          let final   = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const text = event.results[i][0].transcript;
            if (event.results[i].isFinal) final += text + ' ';
            else interim += text;
          }
          setInterimTranscript(interim);
          onVoiceStateRef.current?.(true, finalRef.current, interim);
          if (final) {
            finalRef.current += final;
            setFinalTranscript(finalRef.current);
            onVoiceStateRef.current?.(true, finalRef.current, '');
          }
        };
        rec.onerror = (e: any) => {
          console.error('[SpeechRecognition error]', e);
          if (e.error === 'language-not-supported') {
            setError(`Language '${speechLangRef.current}' is not supported by your browser or system speech engine.`);
          } else if (e.error === 'not-allowed') {
            setError('Microphone permission denied.');
          } else {
            setInterimTranscript('');
          }
        };
        rec.onend   = () => { recognitionRef.current = null; };
        // rec.start() can throw (e.g. recognition unavailable in this webview).
        // Isolate it so a failure here never aborts the recording + visualizer.
        try {
          rec.start();
          recognitionRef.current = rec;
        } catch (recErr) {
          console.error('[SpeechRecognition start failed]', recErr);
          recognitionRef.current = null;
          setError('Live transcription is unavailable in this environment — recording audio only. Switch to the Whisper backend in Settings → Voice for transcripts.');
        }
      } else if (transcriptionBackend === 'native' && !SpeechRec) {
        // Native Web Speech API is missing (common in desktop WebView builds).
        // Record audio anyway, but tell the user why no transcript appears.
        setError('Live transcription isn’t supported in this environment — recording audio only. Switch to the Whisper backend in Settings → Voice for transcripts.');
      }

      startAnalyser(stream);
      setTimerSecs(0);
      timerRef.current = setInterval(() => setTimerSecs(s => s + 1), 1000);
      mediaRecorder.current = recorder;
      recorder.start(100);
      setIsRecording(true);
      onRecordingChange(true);
      onVoiceStateRef.current?.(true, '', '');
      setFinalTranscript('');
      setInterimTranscript('');
    } catch { setError('Microphone access was blocked or unavailable.'); }
  };

  const stopRecording = () => {
    recordingAttemptRef.current += 1;
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    mediaRecorder.current?.stop();
    mediaRecorder.current = null;
    setIsRecording(false);
    onVoiceStateRef.current?.(false);
    // onRecordingChange(false) fires in the recorder 'stop' event's finally block
    // so parent state updates after all async writes are done
  };

  const insertTranscript = (transcript: string) => {
    if (!canEdit || !transcript.trim()) return;
    const current = useChronicleStore.getState().getEntryByDate(selectedDate)?.content ?? '';
    upsertEntry(selectedDate, { content: appendTranscript(current, transcript) });
  };

  // v0.7.5 R5 — re-run Whisper on an already-recorded note. Reuses the same
  // decode→worker pipeline as live recording; the worker filters by noteId.
  const transcribeAudioBlob = async (blob: Blob, noteId: string) => {
    const requestId = ++transcriptionRequestRef.current;
    try {
      setError(null);
      setTranscribingStatus('loading');
      setTranscribingProgress(0);
      setTranscribingProgressFile('');
      const arrayBuffer = await blob.arrayBuffer();
      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const audioBuffer = await decodeAudioDataAndClose(audioCtx, arrayBuffer);
      const offlineCtx = new OfflineAudioContext(1, Math.round(audioBuffer.duration * 16000), 16000);
      const bufferSource = offlineCtx.createBufferSource();
      bufferSource.buffer = audioBuffer;
      bufferSource.connect(offlineCtx.destination);
      bufferSource.start();
      const renderedBuffer = await offlineCtx.startRendering();
      const audioData = renderedBuffer.getChannelData(0);
      if (!workerRef.current) {
        workerRef.current = new Worker(new URL('./transcription.worker.ts', import.meta.url), { type: 'module' });
      }
      const worker = workerRef.current;
      const handleWorkerMessage = (event: MessageEvent) => {
        const { status, progress, file, text, segments, error, noteId: msgNoteId, requestId: msgRequestId } = event.data;
        if (!isCurrentTranscriptionMessage({ noteId: msgNoteId, requestId: msgRequestId }, noteId, requestId)) return;
        if (status === 'loading') {
          setTranscribingStatus('loading');
        } else if (status === 'progress') {
          setTranscribingStatus('progress');
          setTranscribingProgress(progress || 0);
          if (file) setTranscribingProgressFile(file);
        } else if (status === 'analyzing') {
          setTranscribingStatus('analyzing');
        } else if (status === 'completed') {
          setTranscribingStatus('completed');
          const cleanText = text ? addTrailingPeriod(capitalizeFirst(text.trim())) : '';
          updateAudioNoteTranscript(noteId, cleanText || 'No speech detected.', segments);
          worker.removeEventListener('message', handleWorkerMessage);
        } else if (status === 'error') {
          setTranscribingStatus('error');
          setError(error || 'Whisper transcription failed.');
          updateAudioNoteTranscript(noteId, 'Transcription failed.');
          worker.removeEventListener('message', handleWorkerMessage);
        }
      };
      worker.addEventListener('message', handleWorkerMessage);
      const whisperLang = mapLocaleToWhisperLanguage(speechLangRef.current);
      worker.postMessage({
        audio: audioData,
        language: whisperLang,
        modelName: transcriptionModelRef.current,
        task: transcriptionTaskRef.current,
        resourceProfile: transcriptionResourceProfile,
        resourceUnlocked: transcriptionResourceUnlocked,
        maxThreads: transcriptionMaxThreads,
        noteId,
        requestId,
      });
    } catch (err) {
      if (!isCurrentTranscriptionRequest(requestId, transcriptionRequestRef.current)) return;
      console.error(err);
      setError('Failed to process audio for Whisper.');
      setTranscribingStatus('error');
      updateAudioNoteTranscript(noteId, 'Transcription failed.');
    }
  };

  const reTranscribe = async (note: AudioNote) => {
    if (!canEdit) { setError('Past voice notes are read-only.'); return; }
    if (transcriptionBackend !== 'whisper') {
      setError('Re-transcribe uses the Whisper engine — enable it in Settings → Voice.');
      return;
    }
    const blob = await audioStorage.get(note.id);
    if (!blob) { setError('Audio for this note could not be loaded.'); return; }
    updateAudioNoteTranscript(note.id, 'Transcribing...');
    await transcribeAudioBlob(blob, note.id);
  };

  const copyTranscript = async (text: string, noteId: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(noteId);
      setTimeout(() => setCopied(null), 1800);
    } catch { /* silently fail */ }
  };

  const removeNote = async (noteId: string) => {
    if (!canEdit) { setError('Past voice notes are read-only.'); return; }
    deleteAudioNote(noteId);
    await audioStorage.delete(noteId);
  };

  const downloadAudioNote = async (note: AudioNote) => {
    try {
      const blob = await audioStorage.get(note.id);
      if (!blob) {
        setError('Could not retrieve audio recording file.');
        return;
      }
      downloadBlob(blob, `${note.name.toLowerCase().replace(/\s+/g, '_')}_${note.id.slice(0, 8)}.webm`);
    } catch (err) {
      console.error(err);
      setError('Could not download audio note.');
    }
  };

  const togglePlayback = async (note: AudioNote) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (activeNoteId === note.id && isPlaying) {
      audio.pause();
      setIsPlaying(false);
      stopPlaybackAnalyser();
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
        activeObjectUrlRef.current = null;
      }
      return;
    }
    try {
      setError(null);
      let playbackUrl: string | null = note.audioUrl;
      if (!playbackUrl) {
        playbackUrl = await audioStorage.getObjectUrl(note.id);
      }
      if (!playbackUrl) {
        throw new Error('Audio source not found.');
      }
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
        activeObjectUrlRef.current = null;
      }
      activeObjectUrlRef.current = playbackUrl;
      if (audio.src !== playbackUrl) {
        audio.src = playbackUrl;
      }
      await audio.play();
      setActiveNoteId(note.id);
      setIsPlaying(true);
      startPlaybackAnalyser();
    } catch (err) {
      if (isAbortError(err)) return;
      console.error(err);
      setError('Could not play that recording.');
    }
  };

  const playFromTimestamp = async (note: AudioNote, startTime: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    try {
      setError(null);
      if (activeNoteId !== note.id || !isPlaying) {
        let playbackUrl: string | null = note.audioUrl;
        if (!playbackUrl) {
          playbackUrl = await audioStorage.getObjectUrl(note.id);
        }
        if (!playbackUrl) {
          throw new Error('Audio source not found.');
        }
        if (activeObjectUrlRef.current) {
          URL.revokeObjectURL(activeObjectUrlRef.current);
          activeObjectUrlRef.current = null;
        }
        activeObjectUrlRef.current = playbackUrl;
        if (audio.src !== playbackUrl) {
          audio.src = playbackUrl;
        }
        audio.currentTime = startTime;
        await audio.play();
        setActiveNoteId(note.id);
        setIsPlaying(true);
        startPlaybackAnalyser();
      } else {
        audio.currentTime = startTime;
        if (audio.paused) {
          await audio.play();
        }
      }
    } catch (err) {
      if (isAbortError(err)) return;
      console.error(err);
      setError('Could not play audio from timestamp.');
    }
  };

  if (collapsed) {
    return (
      <aside className="audio-pane audio-pane--collapsed" aria-label="Voice notes">
        <button type="button" className="audio-pull-tab" onClick={onToggleCollapse}>
          <Mic size={14} />
          {notes.length > 0 && (
            <span className="audio-pull-tab__badge">{notes.length}</span>
          )}
        </button>
      </aside>
    );
  }

  return (
    <aside className={`audio-pane${voiceMode ? ' audio-pane--voice-focus' : ''}`} aria-label="Voice notes">
      <div className="audio-pane__header">
        <div>
          <p className="eyebrow">Voice notes</p>
          <h3 role="heading" aria-level={2}>
            {isRecording
              ? <span className="recording-timer">{formatTimer(timerSecs)}</span>
              : `${notes.length} ${notes.length === 1 ? 'recording' : 'recordings'}`}
          </h3>
        </div>
        <div className="audio-pane__controls">
          {onToggleCollapse && !voiceMode && (
            <button
              type="button"
              className="icon-button subtle"
              onClick={onToggleCollapse}
              title="Collapse voice notes"
              aria-label="Collapse voice notes"
            >
              <ChevronRight size={15} />
            </button>
          )}
          <button
            className="record-button"
            data-recording={isRecording}
            type="button"
            onClick={isRecording ? stopRecording : startRecording}
            disabled={!canEdit && !isRecording}
            aria-label={isRecording ? 'Stop recording' : 'Start recording'}
            title={canEdit ? 'Record voice note' : "Only today's entry can receive voice notes"}
          >
            {isRecording ? <Square size={16} /> : <Mic size={16} />}
          </button>
        </div>
      </div>

      {!voiceMode && (
        <>
          <Visualizer
            active={isRecording || isPlaying}
            freqData={null}
            liveRef={liveFreqDataRef}
            mode={vizMode}
            colorScheme={vizColorScheme}
            barCount={vizBarCount}
            showPeaks={vizShowPeaks}
          />
          {isRecording && (finalTranscript || interimTranscript) && (
            <div className="transcript-live">
              <p className="eyebrow">Live transcript</p>
              <p className="transcript-text">
                {capitalizeFirst(finalTranscript)}
                {interimTranscript && <em className="transcript-interim">{interimTranscript}</em>}
              </p>
            </div>
          )}
        </>
      )}

      {isRecording && (dualEntry || autoInsertTranscript) && (
        <p className="dual-entry-hint">
          Transcript will be added to your diary entry
        </p>
      )}

      {transcribingStatus !== 'idle' && transcribingStatus !== 'completed' && transcribingStatus !== 'error' && (
        <div className="transcribing-overlay" style={{
          padding: '12px',
          background: 'var(--paper-lift)',
          border: '1px dashed var(--accent)',
          borderRadius: '8px',
          margin: '12px 0',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '8px',
          textAlign: 'center'
        }}>
          <div className="spinner" style={{
            width: '16px',
            height: '16px',
            border: '2px solid var(--border)',
            borderTopColor: 'var(--accent)',
            borderRadius: '50%',
            animation: 'spin 1s linear infinite'
          }} />
          <strong style={{ fontSize: '13px' }}>
            {transcribingStatus === 'loading' && 'Loading the transcription model...'}
            {transcribingStatus === 'progress' && `Downloading transcription model... ${Math.round(transcribingProgress)}%`}
            {transcribingStatus === 'analyzing' && 'Transcribing audio note locally...'}
          </strong>
          {transcribingStatus === 'progress' && transcribingProgressFile && (
            <small style={{ fontSize: '10px', color: 'var(--ink-faint)', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap', maxWidth: '240px' }}>
              {transcribingProgressFile}
            </small>
          )}
        </div>
      )}

      {error ? <p className="audio-error">{error}</p> : null}

      <div className="recording-list">
        {notes.length ? (
          notes.map(note => {
            const isExpanded = expandedNoteId === note.id;
            return (
              <div className="recording-row" key={note.id}>
                <button
                  className="icon-button"
                  type="button"
                  onClick={() => togglePlayback(note)}
                  aria-label={activeNoteId === note.id && isPlaying ? 'Pause' : 'Play'}
                >
                  {activeNoteId === note.id && isPlaying ? <Pause size={14} /> : <Play size={14} />}
                </button>

                <div className="recording-row__info">
                  {editingNoteId === note.id ? (
                    <input
                      className="recording-name-input"
                      value={editingName}
                      autoFocus
                      onChange={e => setEditingName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          if (editingName.trim()) renameAudioNote(note.id, editingName.trim());
                          setEditingNoteId(null);
                        } else if (e.key === 'Escape') {
                          nameEditCancelled.current = true;
                          setEditingNoteId(null);
                        }
                      }}
                      onBlur={() => {
                        if (nameEditCancelled.current) { nameEditCancelled.current = false; return; }
                        if (editingName.trim()) renameAudioNote(note.id, editingName.trim());
                        setEditingNoteId(null);
                      }}
                    />
                  ) : (
                    <strong
                      onDoubleClick={() => { setEditingNoteId(note.id); setEditingName(note.name); }}
                      title="Double-click to rename"
                      style={{ cursor: 'text' }}
                    >
                      {note.name}
                    </strong>
                  )}
                  <small>
                    {note.duration}s · local
                    {note.transcript ? ' · transcribed' : ''}
                  </small>

                  {note.transcript && (
                    <div className="note-transcript-container" style={{ marginTop: '8px' }}>
                      <p
                        className="note-transcript"
                        data-expanded={isExpanded}
                        onClick={() => setExpandedNoteId(isExpanded ? null : note.id)}
                        title={isExpanded ? 'Collapse transcript' : 'Expand transcript'}
                        style={{ cursor: 'pointer' }}
                      >
                        {note.transcript}
                      </p>

                      {isExpanded && note.segments && note.segments.length > 0 && (
                        <div className="transcript-segments" style={{
                          marginTop: '8px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '4px',
                          borderLeft: '2px solid var(--accent)',
                          paddingLeft: '8px',
                          fontSize: '11px'
                        }}>
                          {note.segments.map((seg, idx) => (
                            <div
                              key={idx}
                              onClick={(e) => {
                                e.stopPropagation();
                                playFromTimestamp(note, seg.start);
                              }}
                              className="transcript-segment-row"
                              style={{
                                cursor: 'pointer',
                                padding: '2px 4px',
                                borderRadius: '4px',
                                display: 'flex',
                                gap: '6px',
                                alignItems: 'flex-start'
                              }}
                            >
                              <span style={{
                                color: 'var(--accent-ink)',
                                fontWeight: 500,
                                fontFamily: 'monospace',
                                whiteSpace: 'nowrap'
                              }}>
                                [{formatTimestamp(seg.start)}]
                              </span>
                              <span style={{ color: 'var(--ink-muted)' }}>
                                {seg.text}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="recording-row__actions">
                  <button
                    className="icon-button subtle"
                    type="button"
                    onClick={() => downloadAudioNote(note)}
                    title="Download audio recording (.webm)"
                    aria-label="Download audio recording"
                  >
                    <Download size={13} />
                  </button>
                  {note.transcript && note.transcript !== 'Transcribing...' && note.transcript !== 'Transcription failed.' && (
                    <button
                      className="icon-button subtle"
                      type="button"
                      onClick={() => copyTranscript(note.transcript!, note.id)}
                      title="Copy transcript"
                      aria-label="Copy transcript"
                    >
                      {copied === note.id
                        ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="20 6 9 17 4 12"/></svg>
                        : <ClipboardCopy size={12} />}
                    </button>
                  )}
                  {note.transcript && note.transcript !== 'Transcribing...' && note.transcript !== 'Transcription failed.' && canEdit && (
                    <button
                      className="icon-button subtle"
                      type="button"
                      onClick={() => insertTranscript(note.transcript!)}
                      title="Insert transcript into diary entry"
                      aria-label="Insert transcript"
                    >
                      <FileText size={12} />
                    </button>
                  )}
                  {transcriptionBackend === 'whisper' && canEdit && note.transcript && note.transcript !== 'Transcribing...' && (
                    <button
                      className="icon-button subtle"
                      type="button"
                      onClick={() => { void reTranscribe(note); }}
                      title="Re-transcribe this recording (Whisper)"
                      aria-label="Re-transcribe"
                    >
                      <RefreshCw size={12} />
                    </button>
                  )}
                  <button
                    className="icon-button subtle"
                    type="button"
                    onClick={() => removeNote(note.id)}
                    disabled={!canEdit}
                    aria-label="Delete recording"
                    title={canEdit ? 'Delete' : "Only today's recordings can be deleted"}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })
        ) : (
          <div className="audio-empty">
            <LottieCue name="pulse" loop size={56} ariaLabel="" />
            <p>Record a note when typing would break the thought.</p>
          </div>
        )}
      </div>
    </aside>
  );
}
