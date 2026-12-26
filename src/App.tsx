import { Book, BookOpen, Calendar, ChevronLeft, ChevronRight, Clock, Expand, Eye, Mic, PenLine, Settings as SettingsIcon, PanelLeftClose, PanelLeftOpen, Volume2, VolumeX, ListTodo, Lock, Wallet, Clapperboard, Maximize, Minimize, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioPanel } from './audio/AudioPanel';
import { VoiceFocusCanvas } from './audio/VoiceFocusCanvas';
import { CalendarMonth } from './components/CalendarMonth';
import { MonthJump } from './components/MonthJump';
import { NotificationCenter } from './components/NotificationCenter';
import { ReminderToasts } from './components/ReminderToasts';
import { DiaryManager } from './components/DiaryManager';
import { EntryEditor } from './components/EntryEditor';
import { HistoryPanel } from './components/HistoryPanel';
import { onOpenDayRequest, onOpenNameRequest } from './document/dayLinkEvents';
import { useNamesStore } from './services/names';
import { OnThisDay } from './components/OnThisDay';
import { PasswordModal } from './components/PasswordModal';
import { LockScreen } from './components/LockScreen';
import { LottieCue, LOTTIE_ENABLED } from './components/LottieCue';
import { SearchPanel } from './components/SearchPanel';
import { EncryptionBadge } from './components/EncryptionBadge';
import { SettingsModal } from './components/SettingsModal';
import { Screensaver } from './components/Screensaver';
import { BootSplash } from './components/BootSplash';
import { useScreensaver } from './hooks/useScreensaver';
import { PlannerModal } from './components/PlannerModal';
import { ReaderShell } from './reader/ReaderShell';
import { ExpensesModal } from './components/ExpensesModal';
import { NamePage } from './components/NamePage';
import { DayReminders } from './components/DayReminders';
import { useDiaryTodos } from './hooks/useDiaryTodos';
import { reminderDates } from './services/dayReminders';
import { PeoplePlaces } from './components/PeoplePlaces';
import { useChronicleStore } from './hooks/useChronicleStore';
import { useWrittenEntries } from './hooks/useWrittenEntries';
import { diaryService } from './services/diaryService';
import { applyResolvedLook, writeAppearance } from './services/diaryLooks';
import { LOOK_FIELDS } from './services/looks';
import { loadCustomThemes } from './services/customTheme';
import { settingsService, type Settings } from './services/settingsService';
import { applyBackground } from './services/backgroundLayers';
import { diaryInitials } from './services/diaryIcon';
import { initScrollFade } from './services/scrollFade';
import { initRangeFill } from './services/rangeFill';
import { themeService, type ThemeId } from './services/themeService';
import { fontStorage, mediaStorage } from './services/mediaStorage';
import { RecordVideoModal } from './components/RecordVideoModal';
import type { DiaryListData, MediaItem } from './types';
import { formatLongDate, formatMonthLabel, toDateKey, getTodayButtonLabel } from './utils/date';
import { htmlToText } from './document/htmlContent';
import { startReminderService, stopReminderService } from './services/reminderService';
import { browserVoices, stopBrowserSpeech } from './services/browserSpeech';
import { applyFullscreen, hideWindow, isFullscreenKey, toggleFullscreen } from './services/windowMode';
import { closeBehaviour } from './services/closeBehaviour';
import { resetKokoroTts, speakWithKokoro, stopKokoroSpeech } from './services/kokoroTts';
import { resetAlternativeTts, speakWithAlternative, stopAlternativeTts } from './services/alternativeTts';

export function App() {
  const entries        = useChronicleStore(s => s.entries);
  const audioNotes     = useChronicleStore(s => s.audioNotes);
  const selectedDate   = useChronicleStore(s => s.selectedDate);
  const setSelectedDate       = useChronicleStore(s => s.setSelectedDate);
  const switchDiary           = useChronicleStore(s => s.switchDiary);
  const setAllowEditPastEntries = useChronicleStore(s => s.setAllowEditPastEntries);
  const currentDiaryId = useChronicleStore(s => s.currentDiaryId);
  const isLoading      = useChronicleStore(s => s.isLoading);
  const loadError      = useChronicleStore(s => s.loadError);
  const dismissLoadError = useChronicleStore(s => s.dismissLoadError);
  const initStore      = useChronicleStore(s => s.initStore);

  const [monthCursor,   setMonthCursor]   = useState(() => new Date());
  const [monthJumpOpen, setMonthJumpOpen] = useState(false);
  const [voiceFocus,    setVoiceFocus]    = useState(false);
  const [voiceMode,     setVoiceMode]     = useState(false);
  const [editorCollapsed, setEditorCollapsed] = useState(() => {
    try { return localStorage.getItem('anamnesis:editorCollapsed') === 'true'; } catch { return false; }
  });
  const [audioCollapsed, setAudioCollapsed] = useState(() => {
    try { return localStorage.getItem('anamnesis:audioCollapsed') === 'true'; } catch { return false; }
  });
  const vfFreqDataRef = useRef<Uint8Array | null>(null);
  const [vfIsRecording,   setVfIsRecording]   = useState(false);
  const [vfFinalTranscript,  setVfFinalTranscript]  = useState('');
  const [vfInterimTranscript, setVfInterimTranscript] = useState('');

  const [settingsOpen,  setSettingsOpen]  = useState(false);
  // A recovery key minted by the pre-0.8.6 upgrade, held only long enough to
  // show it. The user's old key stopped working the moment this was issued, so
  // it must not be missable.
  const [reissuedRecoveryKey, setReissuedRecoveryKey] = useState<string | null>(null);
  const [diaryMgrOpen,  setDiaryMgrOpen]  = useState(false);
  const [settings,      setSettings]      = useState<Settings>(() => settingsService.load());
  const [activeTheme,   setActiveTheme]   = useState<ThemeId>(() => themeService.load());
  const [diaryList,     setDiaryList]     = useState<DiaryListData>(() => diaryService.loadList());
  const [pendingDiaryId, setPendingDiaryId] = useState<string | null>(null);
  // v0.7.0 — in-place lock state for the ACTIVE diary. Initialized
  // from isUnlocked so a protected diary is locked at startup too (previously
  // only diary SWITCHING was gated).
  const [diaryLocked, setDiaryLocked] = useState<boolean>(() => !diaryService.isUnlocked(diaryService.getActiveDiaryId()));
  const lastActivityRef = useRef<number>(Date.now());
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [whisperSupported, setWhisperSupported] = useState(true);
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [namePageId, setNamePageId] = useState<string | null>(null);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [expensesOpen, setExpensesOpen] = useState(false);
  // Video entries experiment (Labs).
  const [recordVideoOpen, setRecordVideoOpen] = useState(false);

  const activeDiary = useMemo(
    () => diaryList.diaries.find(d => d.id === currentDiaryId) ?? diaryList.diaries[0],
    [diaryList, currentDiaryId],
  );

  // Bootstrap on mount
  useEffect(() => {
    themeService.apply(activeTheme);
    settingsService.apply(settings);
    setAllowEditPastEntries(settings.allowEditPastEntries);

    // Load all custom fonts if stored
    fontStorage.getAll()
      .then(fonts => {
        const promises = fonts.map(f => {
          const url = URL.createObjectURL(f.blob);
          const fontFace = new FontFace(f.id, `url(${url})`);
          return fontFace.load()
            .then(loaded => { document.fonts.add(loaded); })
            .catch(err => { console.error(`Failed to load custom font: ${f.name}`, err); })
            // The face keeps its own copy once loaded, so the URL is free either way.
            .finally(() => URL.revokeObjectURL(url));
        });
        Promise.all(promises)
          .then(() => {
            // Reapply settings to make sure custom font property is active
            settingsService.apply(settings);
          });
      })
      .catch(err => console.error('Failed to retrieve custom fonts', err));

    // Apply diary accent
    // themeService owns --accent: it decides between the diary colour and a
    // custom theme's own, so there is one writer rather than three effects
    // racing.
    themeService.apply(activeTheme, activeDiary?.color);

    initStore(diaryService.getActiveDiaryId()).catch(err =>
      console.error('[anamnesis] initStore error', err)
    );
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // v0.8.0 — resolve the wallpaper and write its CSS vars. Its own
  // effect rather than part of settingsService.apply(), because a custom
  // wallpaper is a Blob that has to be read out of IndexedDB first.
  useEffect(() => {
    void applyBackground(settings);
  }, [ // eslint-disable-line react-hooks/exhaustive-deps
    settings.background, settings.bgFit, settings.bgPosition, settings.bgDim, settings.bgBlur,
    settings.bgMotion, settings.slideshowIds, settings.slideshowSeconds,
    // v0.8.1 - bgAccent belongs here for the same reason as the rest: it feeds
    // backgroundVars. Leaving it out made the background colour control look
    // completely inert, and the eslint-disable above hides exactly this kind
    // of omission, so anything new that backgroundVars reads has to be added
    // by hand.
    settings.bgAccent,
  ]);

  // v0.8.0 — boot splash. `firstRun` is read before anything writes the flag,
  // so the very first launch gets the longer opening.
  const [firstRun] = useState(() => {
    try { return localStorage.getItem('anamnesis.hasBooted') === null; } catch { return false; }
  });
  const [splashDone, setSplashDone] = useState(false);
  useEffect(() => {
    try { localStorage.setItem('anamnesis.hasBooted', '1'); } catch { /* private mode */ }
  }, []);

  // Scrollbar chrome is hidden app-wide, so panels with more content below get
  // a soft fade at that edge instead. One delegated listener for the whole app.
  useEffect(() => initScrollFade(), []);

  // Sliders paint their own filled track, which needs the thumb position as a
  // custom property; a styled range input loses the browser's own fill.
  useEffect(() => initRangeFill(), []);

  // v0.8.0 — screensaver. Suspended while the diary is locked (the lock
  // screen already shows the wallpaper) and while recording, where hiding the
  // timer would be alarming.
  const screensaver = useScreensaver({
    settings,
    suspended: diaryLocked || vfIsRecording,
  });

  // v0.7.9 — apply due recurring expenses at app/diary init so Insights and any
  // other surface always reflect the current month (previously this only ran when
  // the Expenses modal opened). Idempotent via `lastApplied`, so running it here
  // alongside the modal's own call is safe.
  useEffect(() => {
    if (isLoading || !currentDiaryId) return;
    import('./services/expenseService')
      .then(({ expenseService: es }) => es.applyRecurring(currentDiaryId))
      .catch(err => console.error('[anamnesis] applyRecurring init failed', err));
  }, [isLoading, currentDiaryId]);

  // v0.8.7 — video housekeeping for this diary, in this order: finish any pass
  // the last run was interrupted in the middle of, then write out clips that
  // are still in IndexedDB. Resuming comes first because an interrupted encrypt
  // pass is a diary with plaintext clips beside a lock.
  //
  // Runs after unlock too, not only at boot: a locked diary's clips cannot be
  // decrypted, so its migration is deferred to the moment its key is in hand,
  // which is what `diaryLocked` in the dependency list is for.
  //
  // Silent by design, and a no-op after the first successful run.
  useEffect(() => {
    if (isLoading || !currentDiaryId || diaryLocked) return;
    const diaryId = currentDiaryId;
    // The asset scope is not persisted, so the folder has to be re-allowed on
    // every launch before a clip can be streamed — the same shape a linked
    // wallpaper uses.
    void import('./services/videoStore')
      .then(m => (m.isVideoFileStore() ? m.videoDir(diaryId) : ''))
      .catch(() => { /* browser build: there is no folder */ });
    const entryIds = new Set(useChronicleStore.getState().entries.map(e => e.id));
    void import('./services/videoPasses')
      .then(m => m.runVideoStartup(diaryId, entryIds))
      .catch(err => console.error('[anamnesis/video] startup pass failed', err));
  }, [isLoading, currentDiaryId, diaryLocked]);

  // v0.7.0 — scheduled auto-backup: catch up on launch if a run was missed,
  // then re-check coarsely while the app stays open (no background daemon).
  useEffect(() => {
    let cancel: (() => void) | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      try {
        const { runAutoBackupIfDue, startAutoBackupTimer } = await import('./services/autoBackupService');
        // Small delay so backup IO never competes with the startup path (budget: <2s).
        timeout = setTimeout(() => { void runAutoBackupIfDue(); }, 15_000);
        cancel = startAutoBackupTimer();
      } catch (err) {
        console.error('[anamnesis] auto-backup init failed', err);
      }
    })();
    return () => { cancel?.(); if (timeout) clearTimeout(timeout); };
  }, []);

  /*
   * v0.8.9 - what the close handler needs, always current.
   *
   * The handler below registers once and must not be torn down and rebuilt
   * every time a setting changes, so it cannot close over `settings`. A ref
   * refreshed each render gives it the live values without re-registering.
   *
   * `lockDiary` is declared further down, so it starts null and is filled in
   * beside its own definition. A close that somehow arrives first falls back
   * to quitting, which is the old behaviour and the safe one.
   */
  const closeCtxRef = useRef<{
    settings: Settings;
    currentDiaryId: string;
    lockDiary: (() => Promise<void>) | null;
  }>({ settings, currentDiaryId, lockDiary: null });

  // Flush any pending SQLite writes before the window closes (Tauri only).
  useEffect(() => {
    const isTauriEnv = typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ !== undefined;
    if (!isTauriEnv) return;
    let unlisten: (() => void) | undefined;
    let closing = false;
    (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const win = getCurrentWindow();
        unlisten = await win.onCloseRequested(async (event) => {
          if (closing) return;
          closing = true;
          event.preventDefault();
          try {
            // Layer A: hand the debounced last edit to the write queue FIRST,
            // otherwise an edit made within the debounce window is lost on close
            // (root cause of 0.7.3 "data missing on next boot").
            const { flushEntrySave } = await import('./hooks/useChronicleStore');
            flushEntrySave();
            // Layer B: drain the SQLite write queue to durability.
            const { flushWrites, checkpointWal } = await import('./services/db');
            await flushWrites();
            // Layer C (0.7.5): fold the WAL into the main DB file so a cleanly
            // closed app leaves no unreplayed write-ahead log.
            await checkpointWal();
          } catch (err) {
            console.error('[anamnesis] flush on close failed', err);
          }
          /*
           * v0.8.9 - quit, or hide to the tray.
           *
           * Extends this handler rather than adding a second onCloseRequested.
           * Two listeners would both preventDefault and then race — one
           * destroying the window while the other hid it.
           *
           * The flush above already ran, and it is more thorough than the one
           * lockDiary does (it checkpoints the WAL as well), so by this point
           * the edit is safe either way. lockDiary is still what clears the
           * key: it is the only lock path, and it no-ops on a diary with no
           * password.
           */
          const ctx = closeCtxRef.current;
          const diary = diaryService.loadList().diaries.find(d => d.id === ctx.currentDiaryId);
          const action = ctx.lockDiary ? closeBehaviour(ctx.settings, !!diary?.passwordHash) : 'quit';

          if (action !== 'quit') {
            if (action === 'hide-and-lock') await ctx.lockDiary?.();
            await hideWindow();
            // Without this the flag stays set and the *next* close returns
            // early, leaving a window that can never be closed again.
            closing = false;
            return;
          }

          try {
            await win.destroy();
          } catch {
            // Fallback: re-request close; the `closing` flag makes the handler
            // pass through without preventDefault, so the window still closes.
            win.close().catch(() => {});
          }
        });
      } catch (err) {
        console.error('[anamnesis] close-flush hook failed', err);
      }
    })();
    return () => unlisten?.();
  }, []);

  // Check Whisper support from the backend
  useEffect(() => {
    async function verifyWhisper() {
      try {
        const isTauri = typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ !== undefined;
        if (isTauri) {
          const { invoke } = await import('@tauri-apps/api/core');
          const supported = await invoke<boolean>('check_whisper_support');
          setWhisperSupported(supported);
          
          const isFirstRun = localStorage.getItem('anamnesis.settings') === null && 
                             localStorage.getItem('chronicle.settings') === null;
          
          if (!supported) {
            setSettings(prev => {
              if (prev.transcriptionBackend === 'whisper') {
                const next = { ...prev, transcriptionBackend: 'native' as const };
                settingsService.save(next);
                settingsService.apply(next);
                return next;
              }
              return prev;
            });
          } else if (isFirstRun) {
            setSettings(prev => {
              const next = { ...prev, transcriptionBackend: 'whisper' as const };
              settingsService.save(next);
              settingsService.apply(next);
              return next;
            });
          }
        }
      } catch (err) {
        console.error('Failed to check whisper support:', err);
      }
    }
    verifyWhisper();
  }, []);

  // Start the SQLite-aware reminder scheduler after the diary store is ready.
  useEffect(() => {
    if (isLoading) return;
    void startReminderService().catch(err => console.error('[anamnesis/reminders] startup failed', err));
    return () => stopReminderService();
  }, [isLoading]);

  // NOTE: no background model pre-warm — under WebView2 it raced user actions
  // and destabilized first inference. The first Read aloud simply loads the
  // cached model directly (a few seconds, once per app start).

  // Thread count is selected when the model session is created. Reload the
  // selected Worker immediately when the user changes the compute budget.
  useEffect(() => {
    if (isLoading) return;
    resetKokoroTts();
    resetAlternativeTts();
  }, [isLoading, settings.ttsResourceProfile]);

  const speakWithSystemVoice = (text: string) => {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      console.error('[anamnesis/tts] Neither Kokoro nor the system speech engine is available.');
      setIsSpeaking(false);
      return;
    }
    stopBrowserSpeech();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = browserVoices();
    if (settings.ttsVoiceURI) {
      const selectedVoice = voices.find(v => v.voiceURI === settings.ttsVoiceURI);
      if (selectedVoice) {
        utterance.voice = selectedVoice;
      }
    } else {
      const lang = settings.speechLang || 'en-US';
      const matchingVoice = voices.find(v => v.lang === lang) ?? 
                            voices.find(v => v.lang.startsWith(lang.split('-')[0]));
      if (matchingVoice) {
        utterance.voice = matchingVoice;
      }
    }

    utterance.rate = settings.ttsRate ?? 1.0;
    utterance.pitch = settings.ttsPitch ?? 1.0;
    utterance.volume = settings.ttsVolume ?? 1.0;
    utterance.lang = settings.speechLang || 'en-US';

    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);

    window.speechSynthesis.speak(utterance);
    setIsSpeaking(true);
  };

  const toggleTTS = () => {
    if (isSpeaking) {
      stopKokoroSpeech();
      stopAlternativeTts();
      stopBrowserSpeech();
      setIsSpeaking(false);
      setTtsError(null);
      return;
    }

    const currentEntry = entries.find(e => e.date === selectedDate);
    if (!currentEntry || !currentEntry.content.trim()) return;
    const text = currentEntry.contentText ?? htmlToText(currentEntry.content);

    if (settings.ttsEngine === 'kokoro') {
      setIsSpeaking(true);
      setTtsError(null);
      void speakWithKokoro(text, {
        voice: settings.kokoroVoice,
        speed: settings.ttsRate,
        volume: settings.ttsVolume,
        resourceConfig: {
          profile: settings.ttsResourceProfile,
          unlocked: settings.ttsResourceUnlocked,
          maxThreads: settings.ttsMaxThreads,
        },
        onEnd: () => setIsSpeaking(false),
      }).catch(error => {
        console.error('[anamnesis/tts] Kokoro failed', error);
        setIsSpeaking(false);
        setTtsError(error instanceof Error ? error.message : String(error));
      });
      return;
    }

    if (settings.ttsEngine === 'kitten' || settings.ttsEngine === 'supertonic') {
      setIsSpeaking(true);
      setTtsError(null);
      void speakWithAlternative(settings.ttsEngine, text, {
        voice: settings.ttsEngine === 'kitten' ? settings.kittenVoice : settings.supertonicVoice,
        speed: settings.ttsRate,
        volume: settings.ttsVolume,
        resourceConfig: {
          profile: settings.ttsResourceProfile,
          unlocked: settings.ttsResourceUnlocked,
          maxThreads: settings.ttsMaxThreads,
        },
        onEnd: () => setIsSpeaking(false),
      }).catch(error => {
        console.error('[anamnesis/tts] alternative engine failed', error);
        setIsSpeaking(false);
        setTtsError(error instanceof Error ? error.message : String(error));
      });
      return;
    }

    setTtsError(null);
    speakWithSystemVoice(text);
  };

  // Stop TTS when date changes
  useEffect(() => {
    stopKokoroSpeech();
    stopAlternativeTts();
    stopBrowserSpeech();
    setIsSpeaking(false);
    setTtsError(null);
  }, [selectedDate]);

  // Re-apply diary accent when diary changes
  useEffect(() => {
    // themeService owns --accent: it decides between the diary colour and a
    // custom theme's own, so there is one writer rather than three effects
    // racing.
    themeService.apply(activeTheme, activeDiary?.color);
  }, [activeDiary?.color]);

  /**
   * v0.8.5 - fullscreen.
   *
   * Restored once at launch, then owned by the window: the setting records what
   * was last asked for rather than driving the window on every render, or a
   * fullscreen exited from the title bar would be forced straight back.
   */
  useEffect(() => {
    if (!settings.fullscreen) return;
    void applyFullscreen(true);
    // Deliberately once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flipFullscreen = useCallback(async () => {
    const now = await toggleFullscreen();
    setSettings(prev => {
      const next = { ...prev, fullscreen: now };
      settingsService.save(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isFullscreenKey(e)) return;
      e.preventDefault();
      void flipFullscreen();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flipFullscreen]);

  const updateSettings = (patch: Partial<Settings>) => {
    setSettings(prev => {
      const next = { ...prev, ...patch };
      // Applied always -- what is on screen is this diary's look either way.
      settingsService.apply(next);

      const target = currentDiaryId
        ? writeAppearance(currentDiaryId, patch, {
            settings: next, theme: activeTheme, customThemes: loadCustomThemes(),
          })
        : 'global';

      // The shared settings file is what a following diary sees. When this
      // diary has a look of its own, its look fields must not go in there --
      // saving `next` wholesale would repaint every following diary with a
      // change the user made for one. Behaviour still belongs to everyone.
      if (target === 'diary') {
        const behaviourOnly = Object.fromEntries(
          Object.entries(patch).filter(([k]) => !(LOOK_FIELDS as readonly string[]).includes(k)),
        );
        if (Object.keys(behaviourOnly).length) {
          settingsService.save({ ...settingsService.load(), ...behaviourOnly });
        }
      } else {
        settingsService.save(next);
      }
      if ('allowEditPastEntries' in patch) {
        setAllowEditPastEntries(!!patch.allowEditPastEntries);
      }
      return next;
    });
  };

  const setMode = useCallback((mode: 'default' | 'voice' | 'zen') => {
    if (mode === 'zen') {
      setVoiceMode(prev => { if (prev) { vfFreqDataRef.current = null; setVfIsRecording(false); } return false; });
      updateSettings({ zenMode: !settings.zenMode });
    } else if (mode === 'voice') {
      const next = !voiceMode;
      setVoiceMode(next);
      if (next) {
        updateSettings({ zenMode: false });
        setVfFinalTranscript('');
        setVfInterimTranscript('');
        vfFreqDataRef.current = null;
      } else {
        vfFreqDataRef.current = null;
        setVfIsRecording(false);
      }
    } else {
      setVoiceMode(prev => { if (prev) { vfFreqDataRef.current = null; setVfIsRecording(false); } return false; });
      updateSettings({ zenMode: false });
    }
  }, [voiceMode, settings.zenMode]);

  const toggleEditorCollapse = useCallback(() => {
    setEditorCollapsed(v => {
      const next = !v;
      try { localStorage.setItem('anamnesis:editorCollapsed', String(next)); } catch {}
      return next;
    });
  }, []);

  const toggleAudioCollapse = useCallback(() => {
    setAudioCollapsed(v => {
      const next = !v;
      try { localStorage.setItem('anamnesis:audioCollapsed', String(next)); } catch {}
      return next;
    });
  }, []);

  // Zen mode auto-collapses BOTH side panels — the calendar sidebar and the
  // voice-notes pane — so the editor claims the full screen. Works no matter
  // where zen mode was toggled from (mode switcher, shortcut, or Settings).
  useEffect(() => {
    if (!settings.zenMode) return;
    setSidebarCollapsed(true);
    setAudioCollapsed(v => {
      if (v) return v;
      try { localStorage.setItem('anamnesis:audioCollapsed', 'true'); } catch {}
      return true;
    });
  }, [settings.zenMode]);

  const handleThemeChange = (id: ThemeId) => {
    setActiveTheme(id);
    const target = currentDiaryId
      ? writeAppearance(currentDiaryId, {}, { settings, theme: id, customThemes: loadCustomThemes() }, id)
      : 'global';
    // `id`, not activeTheme: setActiveTheme has not flushed yet, so passing the
    // state value here re-applied the theme being replaced and undid the change.
    // Persisted only when this diary follows the shared look; otherwise the
    // theme belongs to the diary and lives in diaryLooks.
    themeService.apply(id, activeDiary?.color, target === 'global');
    // Re-apply settings CSS vars — theme stylesheet can reset them
    settingsService.apply(settings);
  };

  /**
   * Show a diary in its own look, or in the shared one when it has none.
   *
   * Routed through the ordinary change handlers rather than settingsService
   * directly, so a diary's look cannot quietly overwrite the global settings
   * file on its way to the screen.
   */
  const applyLookFor = useCallback((diaryId: string) => {
    const resolved = applyResolvedLook(diaryId, loadCustomThemes());
    if (resolved.theme !== activeTheme) {
      setActiveTheme(resolved.theme as ThemeId);
      themeService.apply(resolved.theme as ThemeId, activeDiary?.color, false);
    }
    if (Object.keys(resolved.settings).length) {
      setSettings(prev => {
        const next = { ...prev, ...resolved.settings };
        settingsService.apply(next);
        return next;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, activeTheme, activeDiary?.color]);

  const handleDiarySwitch = (diaryId: string) => {
    if (diaryId === currentDiaryId) return;
    const unlocked = diaryService.isUnlocked(diaryId);
    if (!unlocked) {
      setPendingDiaryId(diaryId);
    } else {
      switchDiary(diaryId).then(() => applyLookFor(diaryId)).catch(console.error);
      setDiaryList(diaryService.loadList());
    }
  };

  const handlePasswordSubmit = async (pw: string): Promise<boolean> => {
    if (!pendingDiaryId) return false;
    const ok = await diaryService.verifyPassword(pendingDiaryId, pw);
    if (ok) {
      diaryService.unlock(pendingDiaryId);
      switchDiary(pendingDiaryId).then(() => applyLookFor(pendingDiaryId)).catch(console.error);
      setDiaryList(diaryService.loadList());
      setPendingDiaryId(null);
      const reissued = diaryService.consumeReissuedRecoveryKey(pendingDiaryId);
      if (reissued) setReissuedRecoveryKey(reissued);
    }
    return ok;
  };

  // Keep lock state in sync when the active diary changes.
  useEffect(() => {
    setDiaryLocked(!diaryService.isUnlocked(currentDiaryId));
  }, [currentDiaryId]);

  // v0.9.0 - the unlocked diary's names. A locked diary's names are not read.
  useEffect(() => {
    if (diaryLocked) { useNamesStore.getState().clear(); return; }
    void useNamesStore.getState().load(currentDiaryId);
  }, [currentDiaryId, diaryLocked]);

  const lockDiary = useCallback(async () => {
    const diary = diaryService.loadList().diaries.find(d => d.id === currentDiaryId);
    if (!diary?.passwordHash) return; // nothing to lock
    try {
      // Flush pending debounced saves BEFORE locking.
      // Layer A (store debounce) first, then Layer B (SQLite queue) — otherwise
      // an edit made just before an auto-lock is lost.
      const { flushEntrySave } = await import('./hooks/useChronicleStore');
      flushEntrySave();
      const { flushWrites } = await import('./services/db');
      await flushWrites();
    } catch (err) {
      console.error('[anamnesis] flush before lock failed', err);
    }
    diaryService.lock(currentDiaryId);
    setDiaryLocked(true);
  }, [currentDiaryId]);

  // v0.8.9 - keep the close handler's view of the world current. Assigned on
  // every render rather than in an effect, so a close that lands between a
  // settings change and the next commit still reads the new value.
  closeCtxRef.current = { settings, currentDiaryId, lockDiary };

  const handleInPlaceUnlock = useCallback(async (pw: string): Promise<boolean> => {
    const ok = await diaryService.verifyPassword(currentDiaryId, pw);
    if (ok) {
      diaryService.unlock(currentDiaryId);
      setDiaryList(diaryService.loadList()); // verify may have upgraded the hash
      // When the lock animation is enabled, defer the unmount briefly so it can
      // play; otherwise unlock immediately (no delay for the dormant build).
      if (LOTTIE_ENABLED) setTimeout(() => setDiaryLocked(false), 800);
      else setDiaryLocked(false);
    }
    return ok;
  }, [currentDiaryId]);

  // Auto-lock on window blur (opt-in).
  useEffect(() => {
    if (!settings.lockOnBlur) return;
    const onBlur = () => { void lockDiary(); };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [settings.lockOnBlur, lockDiary]);

  // Auto-lock after N idle minutes (opt-in). Activity is tracked with a
  // timestamp + coarse 30s sweep, so frequent pointer events stay cheap.
  useEffect(() => {
    const minutes = settings.autoLockMinutes;
    if (!minutes || diaryLocked) return;
    const markActivity = () => { lastActivityRef.current = Date.now(); };
    markActivity();
    const events: Array<keyof WindowEventMap> = ['pointermove', 'pointerdown', 'keydown', 'wheel'];
    for (const ev of events) window.addEventListener(ev, markActivity, { passive: true });
    const sweep = setInterval(() => {
      if (Date.now() - lastActivityRef.current >= minutes * 60_000) void lockDiary();
    }, 30_000);
    return () => {
      for (const ev of events) window.removeEventListener(ev, markActivity);
      clearInterval(sweep);
    };
  }, [settings.autoLockMinutes, diaryLocked, lockDiary]);

  const selectedEntry = useMemo(
    () => entries.find(e => e.date === selectedDate),
    [entries, selectedDate],
  );

  // Date sets keyed by a primitive string so their IDENTITY only changes when
  // the dates actually change — entries change every keystroke, but dates
  // don't, so the memoized CalendarMonth skips re-rendering while typing.
  const written = useWrittenEntries();
  const entryDatesKey = useMemo(() => written.map(e => e.date).sort().join('|'), [written]);
  const entryDates = useMemo(
    () => new Set(entryDatesKey ? entryDatesKey.split('|') : []),
    [entryDatesKey],
  );

  const audioNoteDatesKey = useMemo(() => {
    const idToDate = new Map(entries.map(e => [e.id, e.date]));
    const dates = new Set<string>();
    for (const note of audioNotes) {
      const date = idToDate.get(note.entryId);
      if (date) dates.add(date);
    }
    return Array.from(dates).sort().join('|');
  }, [entries, audioNotes]);
  const audioNoteDates = useMemo(
    () => new Set(audioNoteDatesKey ? audioNoteDatesKey.split('|') : []),
    [audioNoteDatesKey],
  );

  // v0.8.5 - how much was written each day, so the calendar can show weight
  // rather than a single "something happened" dot. Keyed on the same principle
  // as the sets above: the value only changes when a day's total does.
  const dayWeightsKey = useMemo(
    () => written.map(e => `${e.date}:${e.wordCount ?? 0}`).sort().join('|'),
    [written],
  );
  const dayWeights = useMemo(() => {
    const map = new Map<string, number>();
    if (!dayWeightsKey) return map;
    for (const pair of dayWeightsKey.split('|')) {
      const at = pair.lastIndexOf(':');
      const date = pair.slice(0, at);
      map.set(date, (map.get(date) ?? 0) + Number(pair.slice(at + 1)));
    }
    return map;
  }, [dayWeightsKey]);

  /** Years you actually wrote in, so the jump can offer them directly. */
  const activeYears = useMemo(
    () => new Set([...entryDates].map(d => Number(d.slice(0, 4))).filter(Number.isFinite)),
    [entryDates],
  );

  const todayKey            = toDateKey(new Date());
  // v0.9.0 - days with a reminder waiting, for the calendar.
  const diaryTodos = useDiaryTodos(diaryLocked ? null : currentDiaryId);
  const reminderDays = useMemo(() => reminderDates(diaryTodos), [diaryTodos]);
  const canEditSelectedDate = selectedDate === todayKey || settings.allowEditPastEntries;

  // Autosave cue: play a one-shot check shortly after edits settle (~ when the
  // debounced save has flushed). updatedAt changes on each edit; the 700ms
  // timer coalesces a burst of keystrokes into a single "saved" check.
  const [savedTick, setSavedTick] = useState(0);
  const selectedUpdatedAt = selectedEntry?.updatedAt;
  useEffect(() => {
    if (!selectedUpdatedAt || !canEditSelectedDate) return;
    const t = setTimeout(() => setSavedTick(v => v + 1), 700);
    return () => clearTimeout(t);
  }, [selectedUpdatedAt, canEditSelectedDate]);

  const openDate = (date: string) => {
    setSelectedDate(date);
    setMonthCursor(new Date(`${date}T12:00:00`));
  };

  // v0.9.0 - day links anywhere ask for their day here. From the reader the
  // reader closes first, so the day opens where you can write in it.
  useEffect(() => onOpenDayRequest(date => {
    setNamePageId(null);
    setReaderOpen(false);
    setSelectedDate(date);
    setMonthCursor(new Date(`${date}T12:00:00`));
  }), []);

  // v0.9.0 - a name anywhere opens its page.
  useEffect(() => onOpenNameRequest(id => { setPeopleOpen(false); setNamePageId(id); }), []);

  const shiftMonth = (delta: number) =>
    setMonthCursor(c => new Date(c.getFullYear(), c.getMonth() + delta, 1));

  const diaryBadge = diaryInitials(activeDiary.name);

  const accentColor = activeDiary.color || 'var(--accent)';

  // v0.7.2 keyboard shortcuts for mode switcher
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
        if (e.key === 'F') { e.preventDefault(); setMode('voice'); }
        if (e.key === 'E') { e.preventDefault(); setMode('zen'); }
        if (e.key === 'D') { e.preventDefault(); setMode('default'); }
        // B for Background — show the wallpaper on demand.
        if (e.key === 'B') { e.preventDefault(); screensaver.start(); }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [setMode, screensaver.start]); // eslint-disable-line react-hooks/exhaustive-deps


  // Portalled to <body>, so it can ride along with whichever branch returns.
  const splash = splashDone ? null : (
    <BootSplash
      loading={isLoading}
      firstRun={firstRun}
      diaryName={activeDiary?.name}
      onDone={() => setSplashDone(true)}
    />
  );

  if (isLoading) {
    return (
      <>
        {splash}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          height: '100dvh', background: 'var(--paper)',
        }}>
          <span style={{ color: 'var(--ink-muted)', fontSize: 14 }}>Loading diary…</span>
        </div>
      </>
    );
  }

  // v0.7.6 — a load FAILURE is shown explicitly (data is not lost; the read
  // errored). Previously this fell back to an empty snapshot, which looked
  // exactly like data loss.
  if (loadError) {
    return (
      <div style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        height: '100vh', background: 'var(--paper)', gap: 14, padding: 24, textAlign: 'center',
      }}>
        <span style={{ fontSize: 16, fontWeight: 600, color: 'var(--ink)' }}>Couldn’t load your entries</span>
        <span style={{ fontSize: 13, color: 'var(--ink-muted)', maxWidth: 520 }}>
          Your data is still on disk, the app just failed to read it. Details:
        </span>
        <code style={{ fontSize: 12, color: 'var(--ink-faint)', background: 'var(--paper-lift)', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 12px', maxWidth: 560, overflowWrap: 'anywhere' }}>
          {loadError}
        </code>
        <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
          <button
            type="button"
            className="today-button"
            onClick={() => { void initStore(currentDiaryId); }}
          >
            Retry
          </button>
          <button
            type="button"
            className="today-button"
            onClick={dismissLoadError}
          >
            Continue anyway
          </button>
        </div>
      </div>
    );
  }

  if (diaryLocked) {
    return (
      <>
        {splash}
        <LockScreen diaryId={currentDiaryId} diaryName={activeDiary.name} onUnlock={handleInPlaceUnlock} />
      </>
    );
  }

  return (
    <>
      {splash}
      {screensaver.active && (
        <Screensaver showClock={settings.screensaverClock !== false} onWake={screensaver.stop} />
      )}

      {readerOpen && (
        <ReaderShell
          entries={written}
          todayKey={todayKey}
          openDate={selectedDate}
          modeId={settings.readingMode}
          includeToday={settings.readingIncludesToday}
          onClose={() => setReaderOpen(false)}
        />
      )}

      {reissuedRecoveryKey && (
        <div className="reissued-key-backdrop" role="dialog" aria-modal="true" aria-label="New recovery key">
          <div className="reissued-key-card">
            <h2>Your recovery key has been reissued</h2>
            <p>
              This diary was made before recovery keys could unlock it. Your old key no longer
              works. Write this one down — it is the only way back in if you forget your password.
            </p>
            <code className="reissued-key-code">{reissuedRecoveryKey}</code>
            <div className="reissued-key-actions">
              <button
                type="button"
                onClick={() => { void navigator.clipboard?.writeText(reissuedRecoveryKey); }}
              >
                Copy
              </button>
              {/* Dismissed only by this button. Losing the key to a stray click
                  outside is the failure this whole notice exists to prevent. */}
              <button type="button" onClick={() => setReissuedRecoveryKey(null)}>
                I have written it down
              </button>
            </div>
          </div>
        </div>
      )}

      <main className={`shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''} ${settings.zenMode ? 'zen-mode-active' : ''} ${voiceMode ? 'voice-mode-active' : ''}`} data-voice-focus={voiceFocus}>
        {/* Zen mode exit, visible eye icon (the mode switcher is hidden in zen) */}
        {settings.zenMode && (
          <button
            type="button"
            className="zen-exit-btn"
            onClick={() => setMode('default')}
            title="Exit zen mode"
            aria-label="Exit zen mode"
          >
            <Eye size={18} />
          </button>
        )}
        {/* ─── Sidebar ─── */}
        <aside className="sidebar" aria-label="Anamnesis navigation">
          <div className="brand">
            <div
              className="brand-mark"
              style={{ borderColor: accentColor }}
              title={activeDiary.name}
            >
              {activeDiary.icon
                ? <img src={activeDiary.icon} alt="" className="brand-mark__icon" />
                : diaryBadge}
            </div>
            <div className="brand-text">
              <p className="eyebrow">Anamnesis</p>
              <button
                type="button"
                className="diary-name-btn"
                onClick={() => setDiaryMgrOpen(true)}
                title="Manage diaries"
              >
                <span className="diary-dot-sm" style={{ background: accentColor }} />
                <span>{activeDiary.name}</span>
                <Book size={11} style={{ flexShrink: 0, opacity: 0.5 }} />
              </button>
            </div>
            <button
              type="button"
              className="sidebar-toggle-btn"
              onClick={() => setSidebarCollapsed(true)}
              title="Collapse Sidebar"
              aria-label="Collapse Sidebar"
            >
              <PanelLeftClose size={16} />
            </button>
          </div>

          {/* v0.8.9 - the encryption pass keeps running when Settings is closed,
              and on a large diary it runs for minutes. An app rewriting every row
              on disk without saying so is the quiet behaviour this release has
              been removing. Renders nothing at all when no pass is running. */}
          <EncryptionBadge />

          <SearchPanel onOpenDate={openDate} />

          <section className="month-panel" aria-label="Calendar">
            <div className="month-panel__header">
              <button className="icon-button" type="button" onClick={() => shiftMonth(-1)} aria-label="Previous month">
                <ChevronLeft size={16} />
              </button>
              <div className="month-panel__label">
                <p className="eyebrow">Calendar</p>
                {/* The label is the control: stepping a month at a time put
                    last January twelve clicks away. */}
                <button
                  type="button"
                  className="month-panel__jump"
                  aria-haspopup="dialog"
                  aria-expanded={monthJumpOpen}
                  aria-label={`${formatMonthLabel(monthCursor)}. Jump to another month`}
                  title={formatMonthLabel(monthCursor)}
                  onClick={() => setMonthJumpOpen(o => !o)}
                >
                  <h2>{formatMonthLabel(monthCursor)}</h2>
                </button>
                {monthJumpOpen && (
                  <MonthJump
                    cursor={monthCursor}
                    activeYears={activeYears}
                    onPick={(y, m) => setMonthCursor(new Date(y, m, 1))}
                    onClose={() => setMonthJumpOpen(false)}
                  />
                )}
              </div>
              <button className="icon-button" type="button" onClick={() => shiftMonth(1)} aria-label="Next month">
                <ChevronRight size={16} />
              </button>
            </div>
            <CalendarMonth
              monthCursor={monthCursor}
              selectedDate={selectedDate}
              entryDates={entryDates}
              audioNoteDates={audioNoteDates}
              reminderDates={reminderDays}
              onSelectDate={openDate}
              weekStart={settings.firstDayOfWeek}
              weights={dayWeights}
              onShiftMonth={shiftMonth}
            />
          </section>

          <button className="today-button" type="button" onClick={() => openDate(todayKey)} aria-label="Go to today">
            <Calendar size={15} /> {getTodayButtonLabel(selectedDate, todayKey)}
          </button>

          <HistoryPanel onOpenDate={openDate} />
          <button
            className="today-button"
            type="button"
            onClick={() => setPeopleOpen(true)}
          >
            <Users size={15} /> People & places
          </button>

          <button
            className="today-button"
            type="button"
            onClick={() => setPlannerOpen(true)}
            data-open="planner"
          >
            <ListTodo size={15} /> Planner & Goals
          </button>

          {/* v0.8.5 - what has already fired. Sits under the planner because
              that is where the reminders were set. */}
          <NotificationCenter diaryId={currentDiaryId} todayKey={todayKey} onOpenDate={openDate} />

          <button
            className="today-button"
            type="button"
            onClick={() => setExpensesOpen(true)}
            data-open="expenses"
          >
            <Wallet size={15} /> Expenses
          </button>

          <button
            className="today-button"
            type="button"
            onClick={() => setReaderOpen(true)}
            aria-label="Read past entries"
          >
            <BookOpen size={15} /> Read
          </button>

          <button
            className="today-button settings-trigger"
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open settings"
          >
            <SettingsIcon size={15} /> Settings
          </button>
        </aside>

        {/* ─── Workspace ─── */}
        <section className="workspace">
          <header className="entry-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              {/* Hidden in zen mode, zen pins the sidebar closed regardless of state */}
              {sidebarCollapsed && !settings.zenMode && (
                <button
                  className="icon-button subtle sidebar-expand-btn"
                  type="button"
                  onClick={() => setSidebarCollapsed(false)}
                  title="Expand Sidebar"
                  aria-label="Expand Sidebar"
                >
                  <PanelLeftOpen size={16} />
                </button>
              )}
              <div>
                <p className="eyebrow">Selected entry · {activeDiary.name}</p>
                <h2 role="heading" aria-level={1}>{formatLongDate(selectedDate)}</h2>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div className="mode-switcher" role="group" aria-label="View mode">
                <button
                  type="button"
                  className={`mode-btn ${!voiceMode && !settings.zenMode ? 'mode-btn--active' : ''}`}
                  onClick={() => setMode('default')}
                  title="Text mode (Ctrl+Shift+D)"
                  aria-label="Text mode"
                >
                  <PenLine size={13} />
                </button>
                <button
                  type="button"
                  className={`mode-btn ${voiceMode ? 'mode-btn--active' : ''}`}
                  onClick={() => setMode('voice')}
                  title="Voice focus mode (Ctrl+Shift+F)"
                  aria-label="Voice focus mode"
                >
                  <Mic size={13} />
                </button>
                <button
                  type="button"
                  className={`mode-btn ${settings.zenMode ? 'mode-btn--active' : ''}`}
                  onClick={() => setMode('zen')}
                  title="Zen mode (Ctrl+Shift+E)"
                  aria-label="Zen mode"
                >
                  <Expand size={13} />
                </button>
                <button
                  type="button"
                  className={`mode-btn ${settings.fullscreen ? 'mode-btn--active' : ''}`}
                  onClick={() => void flipFullscreen()}
                  title={settings.fullscreen ? 'Leave fullscreen (F11)' : 'Fullscreen (F11)'}
                  aria-label={settings.fullscreen ? 'Leave fullscreen' : 'Fullscreen'}
                  aria-pressed={settings.fullscreen}
                >
                  {settings.fullscreen ? <Minimize size={13} /> : <Maximize size={13} />}
                </button>
                {settings.labsVideoEntries && canEditSelectedDate && (
                  <button
                    type="button"
                    className="mode-btn"
                    onClick={() => setRecordVideoOpen(true)}
                    title="Record a video entry (Labs)"
                    aria-label="Record a video entry"
                  >
                    <Clapperboard size={13} />
                  </button>
                )}
              </div>
              {activeDiary.passwordHash && (
                <button
                  className="icon-button subtle"
                  type="button"
                  onClick={() => { void lockDiary(); }}
                  title="Lock diary now"
                  aria-label="Lock diary now"
                >
                  <Lock size={15} />
                </button>
              )}
              {selectedEntry && (
                <>
                  <button
                    className={`icon-button subtle ${isSpeaking ? 'active' : ''}`}
                    type="button"
                    onClick={toggleTTS}
                    title={isSpeaking ? 'Stop speaking' : 'Read entry aloud'}
                    aria-label={isSpeaking ? 'Stop speaking' : 'Read entry aloud'}
                    disabled={!selectedEntry || !selectedEntry.content.trim()}
                  >
                    <span className="tts-icon-swap" data-state={isSpeaking ? 'on' : 'off'}>
                      <Volume2 size={15} className="tts-icon-swap__icon" />
                      <VolumeX size={15} className="tts-icon-swap__icon tts-icon-swap__icon--alt" />
                    </span>
                  </button>
                </>
              )}
              {ttsError && (
                <span className="tts-status" role="status" aria-live="polite" title={ttsError}>
                  Voice error: {ttsError}
                </span>
              )}
              <div className="save-state-slot">
              <div
                className="save-state"
                // Re-keyed on every save so the whole badge replays: it slides
                // in, says its piece, then leaves to the right. A status that
                // is permanently on screen stops being read after a day.
                key={canEditSelectedDate ? savedTick : 'locked'}
                data-locked={!canEditSelectedDate}
                aria-live="polite"
                title={canEditSelectedDate ? 'Entries autosave locally' : "Only today's date can be edited"}
              >
                {canEditSelectedDate && LOTTIE_ENABLED
                  ? <LottieCue name="check" size={15} trigger={savedTick} ariaLabel="" />
                  : <Clock size={13} />}
                {canEditSelectedDate
                  ? <span className="save-state__label">Autosaved</span>
                  : 'Read only'}
              </div>
              </div>
            </div>
          </header>

          {/* v0.9.0 - what this day was asked to remind you of, before anything else. */}
          <DayReminders date={selectedDate} todayKey={todayKey} diaryId={currentDiaryId} />

          {voiceMode ? (
            <div className="voice-focus-layout">
              <VoiceFocusCanvas
                freqDataRef={vfFreqDataRef}
                isRecording={vfIsRecording}
                finalTranscript={vfFinalTranscript}
                interimTranscript={vfInterimTranscript}
                vizMode={settings.vizMode}
                vizColorScheme={settings.vizColorScheme}
                vizBarCount={settings.vizBarCount}
                vizShowPeaks={settings.vizShowPeaks}
              />
              <AudioPanel
                entry={selectedEntry}
                selectedDate={selectedDate}
                canEdit={canEditSelectedDate}
                onRecordingChange={setVoiceFocus}
                dualEntry={settings.dualEntry}
                speechLang={settings.speechLang}
                autoInsertTranscript={settings.autoInsertTranscript}
                vizMode={settings.vizMode}
                vizColorScheme={settings.vizColorScheme}
                vizBarCount={settings.vizBarCount}
                vizShowPeaks={settings.vizShowPeaks}
                transcriptionBackend={settings.transcriptionBackend}
                transcriptionModel={settings.transcriptionModel}
                transcriptionTask={settings.transcriptionTask}
                transcriptionResourceProfile={settings.transcriptionResourceProfile}
                transcriptionResourceUnlocked={settings.transcriptionResourceUnlocked}
                transcriptionMaxThreads={settings.transcriptionMaxThreads}
                micDeviceId={settings.micDeviceId}
                voiceMode={true}
                onFreqData={data => { vfFreqDataRef.current = data; }}
                onVoiceState={(rec, final, interim) => {
                  setVfIsRecording(rec);
                  if (final !== undefined) setVfFinalTranscript(final);
                  if (interim !== undefined) setVfInterimTranscript(interim);
                }}
              />
            </div>
          ) : (
            <div className={`work-grid${(audioCollapsed || settings.zenMode) ? ' voice-notes-collapsed' : ''}${editorCollapsed ? ' editor-collapsed' : ''}`}>
              <EntryEditor
                date={selectedDate}
                entry={selectedEntry}
                canEdit={canEditSelectedDate}
                showReadingTime={settings.showReadingTime}
                showWordCount={settings.showWordCount}
                dailyGoal={settings.dailyGoal}
                globalTags={settings.globalTags}
                collapsed={editorCollapsed}
                onToggleCollapse={toggleEditorCollapse}
              />
              <AudioPanel
                entry={selectedEntry}
                selectedDate={selectedDate}
                canEdit={canEditSelectedDate}
                onRecordingChange={setVoiceFocus}
                dualEntry={settings.dualEntry}
                speechLang={settings.speechLang}
                autoInsertTranscript={settings.autoInsertTranscript}
                vizMode={settings.vizMode}
                vizColorScheme={settings.vizColorScheme}
                vizBarCount={settings.vizBarCount}
                vizShowPeaks={settings.vizShowPeaks}
                transcriptionBackend={settings.transcriptionBackend}
                transcriptionModel={settings.transcriptionModel}
                transcriptionTask={settings.transcriptionTask}
                transcriptionResourceProfile={settings.transcriptionResourceProfile}
                transcriptionResourceUnlocked={settings.transcriptionResourceUnlocked}
                transcriptionMaxThreads={settings.transcriptionMaxThreads}
                micDeviceId={settings.micDeviceId}
                collapsed={audioCollapsed}
                onToggleCollapse={toggleAudioCollapse}
              />
            </div>
          )}

          <OnThisDay selectedDate={selectedDate} onOpenDate={openDate} />
        </section>
      </main>

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        activeTheme={activeTheme}
        onClose={() => setSettingsOpen(false)}
        onChange={updateSettings}
        onThemeChange={handleThemeChange}
        whisperSupported={whisperSupported}
        onStartScreensaver={() => { setSettingsOpen(false); screensaver.start(); }}
        onOwnLookChanged={() => { if (currentDiaryId) applyLookFor(currentDiaryId); }}
      />

      <DiaryManager
        open={diaryMgrOpen}
        onClose={() => { setDiaryMgrOpen(false); setDiaryList(diaryService.loadList()); }}
        onSwitch={handleDiarySwitch}
        activeDiaryId={currentDiaryId}
      />

      {/* v0.8.5 - the subscriber reminderService has been waiting for since 0.7.1. */}
      <ReminderToasts onOpenTodo={todo => { if (todo.kind === 'reminder') openDate(todayKey); else setPlannerOpen(true); }} />

      <PlannerModal
        open={plannerOpen}
        onClose={() => setPlannerOpen(false)}
        diaryId={currentDiaryId}
      />

      <ExpensesModal
        open={expensesOpen}
        onClose={() => setExpensesOpen(false)}
      />

      <PeoplePlaces open={peopleOpen} onClose={() => setPeopleOpen(false)} />
      <NamePage nameId={namePageId} onClose={() => setNamePageId(null)} />

      {recordVideoOpen && (
        <RecordVideoModal
          date={selectedDate}
          onClose={() => setRecordVideoOpen(false)}
          onSave={async (video, title) => {
            // Create/convert the day's entry, then attach the video blob to it.
            const store = useChronicleStore.getState();
            store.upsertEntry(selectedDate, { title, kind: 'video' });
            const entry = useChronicleStore.getState().entries.find(e => e.date === selectedDate);
            if (!entry) throw new Error('entry create failed');
            const item: MediaItem = {
              id: crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2, 11),
              entryId: entry.id,
              type: 'video',
              blob: video.blob,
              dataUrl: '',
              caption: video.caption,
              width: video.width,
              height: video.height,
              createdAt: new Date().toISOString(),
              // v0.8.7 — the writer records which diary's folder this belongs
              // in. Media records key by entryId, which does not say, and
              // mediaStorage would otherwise have to guess.
              videoDiaryId: currentDiaryId,
              duration: video.duration,
            };
            await mediaStorage.put(item);
            // Nudge the open editor to re-read this entry's media (avoids a race
            // between entry creation and the blob write).
            window.dispatchEvent(new CustomEvent('anamnesis:media-changed'));
          }}
        />
      )}

      {pendingDiaryId && (
        <PasswordModal
          diaryName={diaryList.diaries.find(d => d.id === pendingDiaryId)?.name ?? 'Diary'}
          onSubmit={handlePasswordSubmit}
          onCancel={() => setPendingDiaryId(null)}
        />
      )}
    </>
  );
}
