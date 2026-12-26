import { captureLook } from '../services/looks';
import { diaryLooksStorage, hasOwnLook } from '../services/diaryLooks';
import { Archive, Bookmark, ChevronDown, Download, FileText, Globe, SlidersHorizontal, Trash2, X, ShieldCheck, ShieldOff, Key } from 'lucide-react';
import type { ChangeEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { useWrittenEntries } from '../hooks/useWrittenEntries';
import {
  backupUnlockKind,
  buildFullBackup,
  decryptBackup,
  decryptBackupWithUnlockedDiary,
  downloadFullBackup,
  isEncryptedBackup,
  mergeBackup,
  parseAny,
  restorePromptCopy,
  writeBackupMediaToIndexedDb,
  type ParsedBackup,
} from '../services/backup';
import {
  formatClipLimit,
  MAX_BG_CLIP_SECONDS_SETTING,
} from '../services/backgroundService';
import { parseDocumentImport } from '../services/contentImport';
import { flushWrites } from '../services/db';
import { mergeFromBackup as todoMergeFromBackup } from '../services/todoService';
import { mergeFromBackup as expenseMergeFromBackup } from '../services/expenseService';
import { mergeNamesFromBackup } from '../services/names';
import { diaryService } from '../services/diaryService';
import { exportService } from '../services/exportService';
import type { AudioNote, Entry } from '../types';
import {
  MIN_SURFACE_ALPHA,
  SPEECH_LANGS,
  VIZ_COLOR_SCHEMES,
  VIZ_MODES,
  type EditorWidth,
  type FontSize,
  type LineHeight,
  type Settings,
} from '../services/settingsService';
import { BackgroundPicker } from './BackgroundPicker';
import { usePeek } from '../hooks/usePeek';
import { READER_MODES } from '../reader/modes';
import { ThemeEditor } from './ThemeEditor';
import { LooksPanel } from './LooksPanel';
import {
  findCustomTheme, loadCustomThemes, newCustomTheme, saveCustomThemes,
  type CustomTheme, type CustomThemeInput,
} from '../services/customTheme';
import { FONT_FAMILIES, resolveInterfaceFont } from '../services/settingsService';
import { browserVoices, stopBrowserSpeech } from '../services/browserSpeech';
import { cssFontFamily, fontIdFor } from '../services/fontIdentity';
import { loadSystemFonts, systemFamilyOf } from '../services/systemFonts';
import { createStorage } from '../services/storage';
import { sortedThemes, THEMES, type ThemeId } from '../services/themeService';
import { audioStorage, fontStorage, mediaStorage, snapshotStorage, type DiarySnapshot } from '../services/mediaStorage';
import { loadPlace, savePlace, scrollFor, tabToOpen, withScroll, withTab } from '../services/settingsPlace';
import {
  loadAutoBackupConfig,
  saveAutoBackupConfig,
  backupScheduleLabel,
  pickBackupFolder,
  runAutoBackupNow,
  type AutoBackupConfig,
} from '../services/autoBackupService';
import { ActivityHeatmap } from './ActivityHeatmap';
import { InsightsPanel } from './InsightsModal';
import { TagManager } from './TagManager';
import { UpdateCheck } from './UpdateCheck';
import { StorageHealth } from './StorageHealth';
import { VideoStoragePanel } from './VideoStoragePanel';
import { VideoEncryptionPanel } from './VideoEncryptionPanel';
import { EntryEncryptionPanel } from './EntryEncryptionPanel';
import { DataStoragePanel } from './DataStoragePanel';
import { displayVersion } from '../version';
import { groupedChangelog } from '../services/changelog';
import {
  KOKORO_VOICE_OPTIONS,
  deleteKokoroModel,
  downloadKokoroModel,
  getKokoroModelStatus,
  speakWithKokoro,
  stopKokoroSpeech,
} from '../services/kokoroTts';
import {
  deleteAlternativeModel,
  downloadAlternativeModel,
  getAlternativeModelStatus,
  KITTEN_VOICE_OPTIONS,
  speakWithAlternative,
  stopAlternativeTts,
  type AlternativeTtsEngine,
} from '../services/alternativeTts';
import { REPO_URL, SUPPORT_URL, openOutside } from '../services/projectLinks';
import {
  SUPERTONIC_VOICE_OPTIONS,
  TRANSCRIPTION_MODELS,
  isModelCached,
  isModelUrl,
  transcriptionModel,
} from '../services/speechModels';
import { runtimeSupportsWasmThreads } from '../services/ttsResources';

type Tab = 'appearance' | 'editor' | 'voice' | 'api' | 'tags' | 'stats' | 'insights' | 'data' | 'security' | 'about';

type Props = {
  open: boolean;
  settings: Settings;
  activeTheme: ThemeId;
  onClose: () => void;
  onChange: (patch: Partial<Settings>) => void;
  onThemeChange: (id: ThemeId) => void;
  whisperSupported: boolean;
  /** v0.8.0 — start the screensaver from Settings (which closes first). */
  onStartScreensaver?: () => void;
  /** v0.8.6 — called after this diary's look is given or taken away, so the
   *  app can reapply whichever look is now in force. */
  onOwnLookChanged?: () => void;
};

/** Which setting holds the chosen voice, for each engine. */
const VOICE_SETTING = {
  kokoro: 'kokoroVoice',
  kitten: 'kittenVoice',
  supertonic: 'supertonicVoice',
  system: 'ttsVoiceURI',
} as const;

const TAB_LABELS: { id: Tab; label: string }[] = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'editor',     label: 'Editor' },
  { id: 'voice',      label: 'Voice' },
  { id: 'api',        label: 'API' },
  { id: 'tags',       label: 'Tags' },
  { id: 'stats',      label: 'Stats' },
  { id: 'insights',   label: 'Insights' },
  { id: 'data',       label: 'Data' },
  { id: 'security',   label: 'Security' },
  { id: 'about',      label: 'About' },
];

// Derived from THEMES so newly registered themes can never be silently
// missing from the picker (a 0.7.0 bug).
const THEME_GROUPS = [
  { label: 'Classic', group: 'classic' as const },
  { label: 'Dark',    group: 'dark' as const },
  { label: 'Light',   group: 'light' as const },
];

/** v0.8.0 — idle delays offered for the screensaver. */
const SCREENSAVER_MINUTES = [1, 2, 5, 10, 15, 30, 60];

/** v0.8.0 — the three independent surface-alpha knobs. */
const SURFACE_ALPHAS: {
  key: 'alphaSidebar' | 'alphaEditor' | 'alphaPanel';
  label: string;
  hint: string;
}[] = [
  { key: 'alphaEditor',  label: 'Writing surface', hint: 'The page you type on' },
  { key: 'alphaSidebar', label: 'Sidebar',         hint: 'Calendar and side buttons' },
  { key: 'alphaPanel',   label: 'Everything else', hint: 'Panels, windows, popovers' },
];

/** Three named looks, so nobody has to discover the right numbers by dragging.
 *  The writing surface stays more solid than the chrome in every one of them:
 *  glass is a nice effect until it is behind the words you are reading. */
const GLASS_PRESETS: {
  label: string;
  values: Partial<Settings>;
}[] = [
  { label: 'Solid',   values: { alphaEditor: 100, alphaSidebar: 100, alphaPanel: 100, glassBlur: false } },
  { label: 'Frosted', values: { alphaEditor: 88, alphaSidebar: 78, alphaPanel: 78, glassBlur: true, glassBlurRadius: 12 } },
  { label: 'Glass',   values: { alphaEditor: 66, alphaSidebar: 45, alphaPanel: 45, glassBlur: true, glassBlurRadius: 20 } },
];

function matchesPreset(settings: Settings, preset: { values: Partial<Settings> }): boolean {
  return (Object.keys(preset.values) as (keyof Settings)[])
    .every(k => settings[k] === preset.values[k]);
}

function Toggle({ active, onToggle, label }: { active: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      type="button"
      className="settings-toggle"
      role="switch"
      aria-checked={active}
      data-active={active}
      onClick={onToggle}
      aria-label={label}
    />
  );
}

export function SettingsModal({ open, settings, activeTheme, onClose, onChange, onThemeChange, whisperSupported, onStartScreensaver, onOwnLookChanged }: Props) {
  // Every row, for backups and for deleting. `written` is what people see.
  const entries         = useChronicleStore(s => s.entries);
  const written         = useWrittenEntries();
  const audioNotes      = useChronicleStore(s => s.audioNotes);
  const currentDiaryId  = useChronicleStore(s => s.currentDiaryId);
  const setSelectedDate = useChronicleStore(s => s.setSelectedDate);
  const fileRef         = useRef<HTMLInputElement>(null);
  const availableTtsThreads = Math.max(1, typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 1 : 1);
  const threadsUsable = typeof navigator !== 'undefined' && runtimeSupportsWasmThreads(navigator.userAgent);

  /*
   * v0.8.9 - Settings reopens where you left it.
   *
   * The tab already survived a close, because this modal stays mounted and
   * renders null rather than unmounting, so its state outlives the dialog.
   * The SCROLL did not: the body element goes with the null render and takes
   * its scrollTop with it. Both are remembered now, and on disk rather than in
   * a ref, so a restart does not undo it either.
   */
  const placeRef = useRef(loadPlace());
  const bodyRef = useRef<HTMLDivElement>(null);
  const [tab, setTabState] = useState<Tab>(() =>
    tabToOpen(placeRef.current, TAB_LABELS.map(t => t.id), 'appearance'),
  );

  /** Switch tabs, banking the offset of the one being left. */
  const setTab = useCallback((next: Tab) => {
    const top = bodyRef.current?.scrollTop ?? 0;
    placeRef.current = withTab(withScroll(placeRef.current, tab, top), next);
    savePlace(placeRef.current);
    setTabState(next);
    // A new tab starts wherever it was left, which for a tab never scrolled is
    // the top -- carrying the previous tab's offset across is the bug this
    // whole thing exists to avoid.
    requestAnimationFrame(() => {
      if (bodyRef.current) bodyRef.current.scrollTop = scrollFor(placeRef.current, next);
    });
  }, [tab]);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [cryptoOpen,    setCryptoOpen]    = useState(false);
  const [fineTune,      setFineTune]      = useState(false);
  const [restoreMsg,    setRestoreMsg]    = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<ParsedBackup | null>(null);
  const [pendingEncrypted, setPendingEncrypted] = useState<string | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [pendingEncryptedKind, setPendingEncryptedKind] = useState<'passphrase' | 'diary-password'>('passphrase');
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [autoBackup, setAutoBackup] = useState<AutoBackupConfig>(() => loadAutoBackupConfig());
  const [autoBackupMsg, setAutoBackupMsg] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<DiarySnapshot[]>([]);

  const patchAutoBackup = (patch: Partial<AutoBackupConfig>) => {
    setAutoBackup(saveAutoBackupConfig(patch));
  };

  const handlePickBackupFolder = async () => {
    const dir = await pickBackupFolder();
    if (dir) patchAutoBackup({ dir });
  };

  const handleBackupNow = async () => {
    if (dataBusy) return;
    setDataBusy(true);
    setAutoBackupMsg('Backing up…');
    try {
      const result = await runAutoBackupNow();
      setAutoBackup(loadAutoBackupConfig()); // refresh lastRunAt
      setAutoBackupMsg(result.ran
        ? `Backed up ${result.diaries} ${result.diaries === 1 ? 'diary' : 'diaries'}${result.errors.length ? ` (${result.errors.length} failed)` : ''}.`
        : result.errors[0] ?? 'Nothing to back up.');
    } catch (err) {
      console.error('[anamnesis] manual auto-backup failed', err);
      setAutoBackupMsg('Backup failed.');
    } finally {
      setDataBusy(false);
    }
  };
  const [exportMsg,     setExportMsg]     = useState<string | null>(null);
  const [dataBusy,      setDataBusy]      = useState(false);
  const [confirmClear,  setConfirmClear]  = useState(false);
  const [exportFrom,    setExportFrom]    = useState('');
  const [exportTo,      setExportTo]      = useState('');
  const [exportFormat,  setExportFormat]  = useState<'md' | 'html'>('md');
  const [exportPassword, setExportPassword] = useState('');
  // v0.8.1 - peek. Declared here with the other hooks and well above the
  // `if (!open) return null` at line 657: a hook below that early return makes
  // React throw "Rendered more hooks than during the previous render" the first
  // time the modal opens. DiaryManager shipped exactly that bug, which is why
  // src/components/hookOrder.test.ts exists.
  const peek = usePeek();
  const [customFonts, setCustomFonts] = useState<{ id: string; name: string; blob: Blob }[]>([]);
  // Import failures show here rather than in a native alert(), which blocks the
  // whole window and is unlike every other error in the app.
  const [fontError, setFontError] = useState<string | null>(null);
  // Installed families, fetched once. Empty means the OS could not be asked
  // (browser development, or a platform the command does not cover yet), and
  // the picker hides rather than showing an empty box that looks broken.
  // v0.8.3 - custom themes. Declared here with the other hooks, above the
  // `if (!open) return null`, for the reason hookOrder.test.ts exists.
  const [customThemes, setCustomThemes] = useState<CustomTheme[]>([]);
  // Read once per open rather than on every render: hasOwnLook hits
  // localStorage, and the appearance tab re-renders on every slider drag.
  const [ownLook, setOwnLook] = useState(false);
  const currentDiaryName = diaryService.loadList().diaries.find(d => d.id === currentDiaryId)?.name;
  useEffect(() => {
    if (open && currentDiaryId) setOwnLook(hasOwnLook(currentDiaryId));
  }, [open, currentDiaryId]);
  const [themeDraft, setThemeDraft] = useState<(CustomThemeInput & { id?: string; name: string }) | null>(null);
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const [fontSearch, setFontSearch] = useState('');
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [isPlayingSample, setIsPlayingSample] = useState(false);
  
  const [micDevices,    setMicDevices]    = useState<MediaDeviceInfo[]>([]);
  const [micTestState,  setMicTestState]  = useState<'idle' | 'recording' | 'playing'>('idle');
  const [micTestError,  setMicTestError]  = useState<string | null>(null);
  const micTestRecorder = useRef<MediaRecorder | null>(null);
  const micTestChunks   = useRef<Blob[]>([]);
  const micTestAudio    = useRef<HTMLAudioElement | null>(null);

  const enumMicDevices = async () => {
    await navigator.mediaDevices.getUserMedia({ audio: true })
      .then(s => s.getTracks().forEach(t => t.stop()))
      .catch(() => {});
    const devices = await navigator.mediaDevices.enumerateDevices();
    setMicDevices(devices.filter(d => d.kind === 'audioinput'));
  };

  const startMicTest = async () => {
    if (micTestState !== 'idle') return;
    setMicTestError(null);
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setMicTestError('Recording is not available in this environment (no microphone API).');
      return;
    }
    try {
      const constraints = settings.micDeviceId
        ? { audio: { deviceId: { ideal: settings.micDeviceId } } }
        : { audio: true };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);

      const tracks = stream.getAudioTracks();
      if (tracks.length === 0) {
        setMicTestError('No microphone audio track returned, check app/OS mic permissions.');
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      const track = tracks[0];
      console.info('[mic-test] track:', { label: track.label, enabled: track.enabled, muted: track.muted, readyState: track.readyState });
      if (track.muted) {
        setMicTestError(`Microphone "${track.label || 'default'}" is muted by the system, check Windows microphone privacy settings.`);
      }

      const recorder = new MediaRecorder(stream);
      micTestChunks.current = [];
      recorder.ondataavailable = e => { if (e.data.size > 0) micTestChunks.current.push(e.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(micTestChunks.current, { type: 'audio/webm' });
        console.info('[mic-test] recorded blob bytes:', blob.size);
        if (blob.size === 0) {
          setMicTestError('Captured no audio, the microphone produced silence. Check OS mic permissions/privacy settings.');
          setMicTestState('idle');
          return;
        }
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        micTestAudio.current = audio;
        setMicTestState('playing');
        audio.onended = () => { URL.revokeObjectURL(url); setMicTestState('idle'); };
        audio.play().catch(() => setMicTestState('idle'));
      };
      micTestRecorder.current = recorder;
      recorder.start();
      setMicTestState('recording');
      setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, 3000);
    } catch (err: any) {
      console.error('[mic-test] getUserMedia failed:', err);
      setMicTestError(`Microphone error: ${err?.name || 'unknown'}, ${err?.message || 'access was blocked or unavailable.'}`);
      setMicTestState('idle');
    }
  };

  const stopMicTest = () => {
    if (micTestState === 'recording') micTestRecorder.current?.stop();
    if (micTestState === 'playing') { micTestAudio.current?.pause(); setMicTestState('idle'); }
  };

  const [cachedModels, setCachedModels] = useState<Record<string, boolean>>({}); 
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadingModel, setDownloadingModel] = useState<string | null>(null);
  const [downloadProgressFile, setDownloadProgressFile] = useState<string>('');
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [kokoroCached, setKokoroCached] = useState(false);
  const [kokoroFiles, setKokoroFiles] = useState(0);
  const [kokoroProgress, setKokoroProgress] = useState<number | null>(null);
  const [kokoroProgressFile, setKokoroProgressFile] = useState('');
  const [kokoroBusy, setKokoroBusy] = useState(false);
  const [kokoroError, setKokoroError] = useState<string | null>(null);
  const [alternativeStatus, setAlternativeStatus] = useState<Record<AlternativeTtsEngine, { cached: boolean; files: number }>>({
    kitten: { cached: false, files: 0 },
    supertonic: { cached: false, files: 0 },
  });
  const [alternativeBusy, setAlternativeBusy] = useState(false);
  const [alternativeProgress, setAlternativeProgress] = useState<number | null>(null);
  const [alternativeError, setAlternativeError] = useState<string | null>(null);
  
  const scanCache = async () => {
    try {
      if (!('caches' in window)) return;
      const cache = await caches.open('transformers-cache');
      const keys = await cache.keys();
      const urls = keys.map(k => k.url);
      const status: Record<string, boolean> = {};
      for (const m of TRANSCRIPTION_MODELS) {
        status[m.id] = isModelCached(m.id, urls);
      }
      setCachedModels(status);
    } catch (err) {
      console.error('Failed to scan model cache:', err);
    }
  };

  const downloadModel = (modelId: string) => {
    setDownloadingModel(modelId);
    setDownloadProgress(0);
    setDownloadProgressFile('');
    setDownloadError(null);
    
    try {
      const worker = new Worker(
        new URL('../audio/transcription.worker.ts', import.meta.url),
        { type: 'module' }
      );
      
      worker.addEventListener('message', (event: MessageEvent) => {
        const { status, progress, file, error } = event.data;
        if (status === 'progress') {
          setDownloadProgress(progress || 0);
          if (file) setDownloadProgressFile(file);
        } else if (status === 'completed') {
          setDownloadingModel(null);
          setDownloadProgress(null);
          scanCache();
          worker.terminate();
        } else if (status === 'error') {
          setDownloadError(error || 'Download failed');
          setDownloadingModel(null);
          setDownloadProgress(null);
          worker.terminate();
        }
      });
      
      worker.postMessage({
        task: 'download',
        modelName: modelId,
        resourceProfile: settings.transcriptionResourceProfile,
        resourceUnlocked: settings.transcriptionResourceUnlocked,
        maxThreads: settings.transcriptionMaxThreads,
      });
    } catch (err: any) {
      setDownloadError(err.message || 'Could not start download');
      setDownloadingModel(null);
      setDownloadProgress(null);
    }
  };

  const deleteModel = async (modelId: string) => {
    try {
      if (!('caches' in window)) return;
      const cache = await caches.open('transformers-cache');
      const keys = await cache.keys();
      for (const key of keys) {
        if (isModelUrl(modelId, key.url)) {
          await cache.delete(key);
        }
      }
      scanCache();
    } catch (err) {
      console.error('Failed to delete model cache:', err);
    }
  };

  const scanKokoroModel = async () => {
    try {
      const status = await getKokoroModelStatus();
      setKokoroCached(status.cached);
      setKokoroFiles(status.files);
    } catch (err) {
      console.error('[anamnesis/tts] Failed to scan Kokoro cache', err);
    }
  };

  const handleKokoroDownload = async () => {
    if (kokoroBusy) return;
    setKokoroBusy(true);
    setKokoroError(null);
    setKokoroProgress(0);
    setKokoroProgressFile('');
    try {
      await downloadKokoroModel(info => {
        if (typeof info.progress === 'number') setKokoroProgress(info.progress);
        if (info.file) setKokoroProgressFile(info.file);
      }, {
        profile: settings.ttsResourceProfile,
        unlocked: settings.ttsResourceUnlocked,
        maxThreads: settings.ttsMaxThreads,
      });
      await scanKokoroModel();
    } catch (err: any) {
      setKokoroError(err?.message || String(err));
    } finally {
      setKokoroBusy(false);
      setKokoroProgress(null);
    }
  };

  const handleKokoroDelete = async () => {
    if (kokoroBusy) return;
    setKokoroBusy(true);
    setKokoroError(null);
    try {
      await deleteKokoroModel();
      await scanKokoroModel();
    } catch (err: any) {
      setKokoroError(err?.message || String(err));
    } finally {
      setKokoroBusy(false);
    }
  };

  const scanAlternativeModel = async (engine: AlternativeTtsEngine) => {
    try {
      const status = await getAlternativeModelStatus(engine);
      setAlternativeStatus(prev => ({ ...prev, [engine]: status }));
    } catch (err) {
      console.error('[anamnesis/tts] Failed to scan alternative TTS cache', err);
    }
  };

  const handleAlternativeDownload = async (engine: AlternativeTtsEngine) => {
    if (alternativeBusy) return;
    setAlternativeBusy(true);
    setAlternativeError(null);
    setAlternativeProgress(0);
    try {
      await downloadAlternativeModel(engine, info => {
        if (typeof info.progress === 'number') setAlternativeProgress(info.progress);
        else if (info.total && typeof info.loaded === 'number') setAlternativeProgress((info.loaded / info.total) * 100);
      }, {
        profile: settings.ttsResourceProfile,
        unlocked: settings.ttsResourceUnlocked,
        maxThreads: settings.ttsMaxThreads,
      });
      await scanAlternativeModel(engine);
    } catch (err: any) {
      // A cancelled download (user started playback) is not an error worth a red box.
      setAlternativeError(err?.name === 'AbortError' ? null : (err?.message || String(err)));
    } finally {
      setAlternativeBusy(false);
      setAlternativeProgress(null);
    }
  };

  const handleAlternativeDelete = async (engine: AlternativeTtsEngine) => {
    if (alternativeBusy) return;
    setAlternativeBusy(true);
    setAlternativeError(null);
    try {
      await deleteAlternativeModel(engine);
      await scanAlternativeModel(engine);
    } catch (err: any) {
      setAlternativeError(err?.message || String(err));
    } finally {
      setAlternativeBusy(false);
    }
  };

  useEffect(() => {
    if (tab === 'voice' && open) {
      scanCache();
      void scanKokoroModel();
      void scanAlternativeModel('kitten');
      void scanAlternativeModel('supertonic');
      void enumMicDevices();
    }
  }, [tab, open]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void loadSystemFonts().then(list => { if (alive) setSystemFonts(list); });
    return () => { alive = false; };
  }, [open]);

  useEffect(() => {
    if (open) setCustomThemes(loadCustomThemes());
  }, [open]);

  /*
   * v0.8.9 - put the scroll back after the body exists again.
   *
   * One frame later, not in the effect body: the effect runs after commit but
   * the panel's own content (fonts, snapshots, look swatches) lands in the same
   * paint, and setting scrollTop before the element has its full height is
   * silently clamped to whatever it can reach.
   */
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => {
      if (bodyRef.current) bodyRef.current.scrollTop = scrollFor(placeRef.current, tab);
    });
    return () => cancelAnimationFrame(id);
  }, [open, tab]);

  /*
   * Bank the offset as it changes, so closing by any route keeps the place.
   *
   * The ref is updated on every scroll event, which is cheap. The WRITE is
   * debounced, which matters: scroll fires at roughly the frame rate, and a
   * JSON.stringify plus a synchronous localStorage write per frame is a real
   * cost to pay for a convenience. Two hundred milliseconds after the user
   * stops is soon enough for something only read when the dialog reopens.
   */
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onBodyScroll = useCallback(() => {
    const top = bodyRef.current?.scrollTop ?? 0;
    // `withScroll` deletes the entry at zero on its own. Passing an empty tab
    // to mean "top" would instead skip the update and leave the stale offset.
    placeRef.current = withScroll(withTab(placeRef.current, tab), tab, top);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => savePlace(placeRef.current), 200);
  }, [tab]);

  // A close that lands inside the debounce window would otherwise lose the
  // last move -- which is exactly the scroll the user just made.
  useEffect(() => () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      savePlace(placeRef.current);
    }
  }, []);

  useEffect(() => {
    if (open || !saveTimer.current) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    savePlace(placeRef.current);
  }, [open]);

  const loadCustomFonts = () => {
    fontStorage.getAll()
      .then(setCustomFonts)
      .catch(() => setCustomFonts([]));
  };

  // Transparency is expressed to the user as "see-through", the opposite of the
  // stored alpha: 0 reads as solid, which is what people expect from a slider
  // labelled transparency.
  const seeThrough = 100 - (settings.alphaPanel ?? 100);
  const spreadSeeThrough = (v: number): Partial<Settings> => ({
    alphaPanel: 100 - v,
    alphaSidebar: 100 - v,
    // The page you write on stays noticeably more solid than the chrome.
    alphaEditor: 100 - Math.round(v * 0.55),
  });
  const noBackground = !settings.background || settings.background === 'none';

  const currentYear = new Date().getFullYear().toString();

  // Speech voices changed listener
  useEffect(() => {
    const updateVoices = () => {
      if ('speechSynthesis' in window) {
        setVoices(browserVoices());
      }
    };
    updateVoices();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.addEventListener('voiceschanged', updateVoices);
    }
    return () => {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.removeEventListener('voiceschanged', updateVoices);
      }
    };
  }, []);

  const playVoiceSample = () => {
    if (isPlayingSample) {
      stopKokoroSpeech();
      stopAlternativeTts();
      stopBrowserSpeech();
      setIsPlayingSample(false);
      return;
    }

    if (settings.ttsEngine === 'kokoro') {
      setIsPlayingSample(true);
      void speakWithKokoro('Hello! This is a preview of your local Kokoro text-to-speech voice.', {
        voice: settings.kokoroVoice,
        speed: settings.ttsRate,
        volume: settings.ttsVolume,
        resourceConfig: {
          profile: settings.ttsResourceProfile,
          unlocked: settings.ttsResourceUnlocked,
          maxThreads: settings.ttsMaxThreads,
        },
        onEnd: () => setIsPlayingSample(false),
      }).catch(error => {
        // Stopping the sample aborts in-flight work on purpose - not an error.
        if ((error as DOMException)?.name !== 'AbortError') {
          console.error('[anamnesis/tts] Kokoro sample failed', error);
        }
        setIsPlayingSample(false);
      });
      return;
    }

    if (settings.ttsEngine === 'kitten' || settings.ttsEngine === 'supertonic') {
      setIsPlayingSample(true);
      void speakWithAlternative(settings.ttsEngine, 'Hello! This is a preview of your local text-to-speech voice.', {
        voice: settings.ttsEngine === 'kitten' ? settings.kittenVoice : settings.supertonicVoice,
        speed: settings.ttsRate,
        volume: settings.ttsVolume,
        resourceConfig: {
          profile: settings.ttsResourceProfile,
          unlocked: settings.ttsResourceUnlocked,
          maxThreads: settings.ttsMaxThreads,
        },
        onEnd: () => setIsPlayingSample(false),
      }).catch(error => {
        if ((error as DOMException)?.name !== 'AbortError') {
          console.error('[anamnesis/tts] alternative sample failed', error);
        }
        setIsPlayingSample(false);
      });
      return;
    }

    if (!('speechSynthesis' in window)) return;
    stopBrowserSpeech();
    const utterance = new SpeechSynthesisUtterance("Hello! This is a preview of my text-to-speech voice.");
    
    if (settings.ttsVoiceURI) {
      const selectedVoice = voices.find(v => v.voiceURI === settings.ttsVoiceURI);
      if (selectedVoice) utterance.voice = selectedVoice;
    }
    
    utterance.rate = settings.ttsRate ?? 1.0;
    utterance.pitch = settings.ttsPitch ?? 1.0;
    utterance.volume = settings.ttsVolume ?? 1.0;
    utterance.lang = settings.speechLang || 'en-US';

    utterance.onend = () => setIsPlayingSample(false);
    utterance.onerror = () => setIsPlayingSample(false);

    window.speechSynthesis.speak(utterance);
    setIsPlayingSample(true);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);

    loadCustomFonts();

    return () => {
      window.removeEventListener('keydown', onKey);
      stopKokoroSpeech();
      if ('speechSynthesis' in window) {
        stopBrowserSpeech();
      }
    };
  }, [open, onClose]);

  // v0.7.5 (R2): load this diary's safety snapshots when the Data tab opens.
  // Must stay above the early return below so the hook count is stable.
  useEffect(() => {
    if (open && tab === 'data') {
      snapshotStorage.list(currentDiaryId).then(setSnapshots).catch(() => setSnapshots([]));
    }
  }, [open, tab, currentDiaryId]);

  if (!open) return null;

  // Storage bound to the ACTIVE diary (previously the 'default'-diary
  // singleton was used, so restore/clear from another diary hit the wrong one).
  const diaryStorage = createStorage(currentDiaryId);
  // Read every time: a password can be set while Settings is open behind it.
  const hasPassword = !!diaryService.loadList().diaries.find(d => d.id === currentDiaryId)?.passwordHash;
  const diaryName =
    diaryService.loadList().diaries.find(d => d.id === currentDiaryId)?.name ?? 'diary';

  const refreshSnapshots = () => {
    snapshotStorage.list(currentDiaryId).then(setSnapshots).catch(() => setSnapshots([]));
  };

  // Loading a snapshot reuses the normal restore confirmation (merge/replace)
  // — which also takes a fresh pre-revert snapshot, so reverts are themselves
  // reversible.
  const loadSnapshot = (snap: DiarySnapshot) => {
    const parsed = parseAny(snap.data);
    if (!parsed) {
      setRestoreMsg('This snapshot could not be read.');
      return;
    }
    setRestoreMsg(null);
    setPendingRestore(parsed);
  };

  const handleRestoreFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result);
      if (isEncryptedBackup(raw)) {
        setPendingRestore(null);
        setRestoreMsg(null);
        void (async () => {
          // v0.9.0 - a scheduled backup of a diary that is unlocked right now
          // opens with the key already in memory; nothing to ask.
          const opened = await decryptBackupWithUnlockedDiary(raw);
          const parsedNow = opened ? parseAny(opened) : null;
          if (parsedNow) {
            setPendingRestore(parsedNow);
            return;
          }
          // Otherwise ask, for a passphrase or for the diary's password.
          setRestorePassphrase('');
          setPendingEncryptedKind(backupUnlockKind(raw) ?? 'passphrase');
          setPendingEncrypted(raw);
        })();
        return;
      }
      const parsed = parseAny(raw) ?? parseDocumentImport(raw, file.name);
      if (!parsed) {
        setPendingRestore(null);
        setRestoreMsg('Invalid or unsupported file. Use a backup .json, or an exported .html / .md file.');
        return;
      }
      setRestoreMsg(null);
      setPendingRestore(parsed); // user chooses merge / replace next
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const unlockEncryptedRestore = async () => {
    if (!pendingEncrypted || dataBusy) return;
    setDataBusy(true);
    try {
      const json = await decryptBackup(pendingEncrypted, restorePassphrase);
      const parsed = parseAny(json);
      if (!parsed) {
        setRestoreMsg('Decrypted, but the contents are not a valid backup.');
        return;
      }
      setPendingEncrypted(null);
      setRestorePassphrase('');
      setRestoreMsg(null);
      setPendingRestore(parsed);
    } catch {
      setRestoreMsg(restorePromptCopy(pendingEncryptedKind).wrong);
    } finally {
      setDataBusy(false);
    }
  };

  const applyRestore = async (mode: 'merge' | 'replace') => {
    if (!pendingRestore || dataBusy) return;
    setDataBusy(true);
    try {
      // Pre-restore safety snapshot (v0.7.0): every merge/replace is
      // reversible. If the snapshot cannot be written, the restore aborts.
      try {
        const snap = await buildFullBackup(currentDiaryId, diaryName, entries, audioNotes);
        await snapshotStorage.put({
          id: crypto.randomUUID(),
          diaryId: currentDiaryId,
          createdAt: new Date().toISOString(),
          reason: `pre-restore (${mode})`,
          data: JSON.stringify(snap),
        });
      } catch (snapErr) {
        console.error('[anamnesis] pre-restore snapshot failed, aborting restore', snapErr);
        setRestoreMsg('Could not create the safety snapshot, restore was NOT applied.');
        return;
      }
      let next: { entries: Entry[]; audioNotes: AudioNote[] };
      if (mode === 'merge') {
        const merged = mergeBackup(entries, audioNotes, pendingRestore);
        await writeBackupMediaToIndexedDb(pendingRestore, merged.idMap);
        next = { entries: merged.entries, audioNotes: merged.audioNotes };
      } else {
        await writeBackupMediaToIndexedDb(pendingRestore, null);
        const entryIds = new Set(pendingRestore.entries.map(en => en.id));
        next = {
          entries: pendingRestore.entries,
          audioNotes: pendingRestore.audioNotes.filter(n => entryIds.has(n.entryId)),
        };
      }
      diaryStorage.saveEntries(next.entries);
      diaryStorage.saveAudioNotes(next.audioNotes);
      // Planner + expense data ride in v4 backups; merge them non-destructively
      // in BOTH modes (replace only replaces entries/notes — deleting tasks or
      // expenses on an entry restore would surprise). Best-effort: a failure
      // here must not fail the entry restore.
      try { await todoMergeFromBackup(currentDiaryId, pendingRestore.todos); } catch (err) { console.error('[anamnesis] todo restore failed', err); }
      try { await expenseMergeFromBackup(currentDiaryId, pendingRestore); } catch (err) { console.error('[anamnesis] expense restore failed', err); }
      // v0.9.0 - names too, or restored mentions would open nothing.
      try { await mergeNamesFromBackup(currentDiaryId, pendingRestore.names); } catch (err) { console.error('[anamnesis] names restore failed', err); }
      await flushWrites(); // make sure everything hit SQLite before reporting success
      useChronicleStore.setState({ entries: next.entries, audioNotes: next.audioNotes });
      setRestoreMsg(
        `${mode === 'merge' ? 'Merged' : 'Restored'} ${pendingRestore.entries.length} entries` +
        `${pendingRestore.media.length ? `, ${pendingRestore.media.length} media items` : ''}, applied immediately.`,
      );
      setPendingRestore(null);
      refreshSnapshots();
    } catch (err) {
      console.error('[anamnesis] restore failed', err);
      setRestoreMsg('Restore failed, your existing data was not changed.');
    } finally {
      setDataBusy(false);
    }
  };

  const clearAll = async () => {
    if (dataBusy) return;
    setDataBusy(true);
    try {
      // Only THIS diary's media + audio blobs (previously the whole IndexedDB
      // was dropped, wiping every diary's media).
      for (const en of entries) {
        await mediaStorage.deleteForEntry(en.id).catch(() => {});
      }
      for (const n of audioNotes) {
        await audioStorage.delete(n.id).catch(() => {});
      }
      diaryStorage.saveEntries([]);
      diaryStorage.saveAudioNotes([]);
      await flushWrites(); // deletion must be durable before we report it
      useChronicleStore.setState({ entries: [], audioNotes: [] });
      setConfirmClear(false);
      setRestoreMsg('All entries in this diary were deleted.');
    } catch (err) {
      console.error('[anamnesis] clear failed', err);
      setRestoreMsg('Clearing failed, some data may remain.');
    } finally {
      setDataBusy(false);
    }
  };

  // v0.7.0 — optional password on exports: HTML becomes a
  // self-decrypting page; markdown is wrapped in the encrypted container.
  const exportRange = async () => {
    if (!exportFrom || !exportTo || dataBusy) return;
    setDataBusy(true);
    try {
      if (exportFormat === 'html') {
        const allMedia = await mediaStorage.getAll();
        reportExport(await exportService.dateRangeAsHTML(written, exportFrom, exportTo, allMedia, exportPassword || undefined));
      } else if (exportPassword) {
        const [lo, hi] = exportFrom <= exportTo ? [exportFrom, exportTo] : [exportTo, exportFrom];
        const filtered = written.filter(en => en.date >= lo && en.date <= hi);
        if (!filtered.length) { reportExport(0); return; }
        const md = [...filtered].sort((a, b) => a.date.localeCompare(b.date))
          .map(en => `# ${en.title || 'Untitled'}\n\n**Date:** ${en.date}\n\n---\n\n${en.content}`)
          .join('\n\n---\n\n');
        await exportService.markdownProtected(md, `anamnesis-${lo}-to-${hi}.md`, exportPassword);
        reportExport(filtered.length);
      } else {
        reportExport(exportService.dateRangeAsMarkdown(written, exportFrom, exportTo));
      }
    } catch (err) {
      console.error('[anamnesis] range export failed', err);
      setExportMsg('Export failed.');
    } finally {
      setDataBusy(false);
    }
  };

  const exportTag = async (tag: string) => {
    if (dataBusy) return;
    setDataBusy(true);
    try {
      if (exportFormat === 'html') {
        const allMedia = await mediaStorage.getAll();
        reportExport(await exportService.tagAsHTML(written, tag, allMedia, exportPassword || undefined));
      } else {
        reportExport(exportService.byTagAsMarkdown(written, tag));
      }
    } catch (err) {
      console.error('[anamnesis] tag export failed', err);
      setExportMsg('Export failed.');
    } finally {
      setDataBusy(false);
    }
  };

  const reportExport = (count: number) => {
    setExportMsg(count > 0
      ? `Exported ${count} ${count === 1 ? 'entry' : 'entries'}.`
      : 'Nothing to export for that selection.');
  };

  const handleFullBackup = async () => {
    if (dataBusy) return;
    setDataBusy(true);
    setExportMsg('Preparing backup…');
    try {
      const skipped = await downloadFullBackup(currentDiaryId, diaryName, entries, audioNotes, backupPassphrase || undefined);
      // v0.8.7 - a clip too large to embed is named rather than silently
      // missing. The file is safe on disk; saying so is what makes the skip
      // acceptable instead of a gap someone finds at restore time.
      const { describeSkippedVideos } = await import('../services/videoRecords');
      const gap = describeSkippedVideos(skipped);
      setExportMsg(
        `${backupPassphrase ? 'Encrypted backup' : 'Backup'} created ` +
        `(${entries.length} entries, ${audioNotes.length} voice notes, media included).`
        + (gap ? ` ${gap}` : ''),
      );
    } catch (err) {
      console.error('[anamnesis] backup failed', err);
      setExportMsg('Backup failed.');
    } finally {
      setDataBusy(false);
    }
  };

  const handleZipExport = async () => {
    if (dataBusy) return;
    setDataBusy(true);
    setExportMsg('Building ZIP…');
    try {
      const allMedia = await mediaStorage.getAll();
      const count = await exportService.diaryAsZIP(currentDiaryId, diaryName, entries, audioNotes, allMedia);
      reportExport(count);
    } catch (err) {
      console.error('[anamnesis] ZIP export failed', err);
      setExportMsg('ZIP export failed.');
    } finally {
      setDataBusy(false);
    }
  };

  const allTags = Array.from(new Set(entries.flatMap(e => e.tags))).sort();

  return (
    <div
      className="settings-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="settings-modal settings-modal--wide settings-modal--fluid">

        <div className="settings-modal__header">
          <div>
            <p className="eyebrow">Preferences</p>
            <h2>Settings</h2>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close settings">
            <X size={16} />
          </button>
        </div>

        {/* ── Tabs ── */}
        <div className="settings-tabs">
          {TAB_LABELS.map(t => (
            <button
              key={t.id}
              type="button"
              className="settings-tab"
              data-active={tab === t.id}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="settings-modal__body" ref={bodyRef} onScroll={onBodyScroll}>

          {/* ══ Appearance ══ */}
          {tab === 'appearance' && (
            <>
              {currentDiaryId && (
                <section className="settings-section look-scope">
                  <div className="look-scope__row">
                    <span className="look-scope__chip">
                      Editing: {ownLook ? currentDiaryName : 'All diaries'}
                    </span>
                    <button
                      type="button"
                      className="look-scope__btn"
                      onClick={() => {
                        if (ownLook) {
                          // Warned, because the look made for this diary is not
                          // kept anywhere else and cannot be got back.
                          const ok = window.confirm(
                            `"${currentDiaryName}" will go back to the shared look. `
                            + 'The look you made for it is not kept.');
                          if (!ok) return;
                          diaryLooksStorage.clear(currentDiaryId);
                        } else {
                          diaryLooksStorage.set(
                            currentDiaryId,
                            captureLook(currentDiaryName ?? 'Diary', settings, activeTheme, loadCustomThemes()),
                          );
                        }
                        setOwnLook(hasOwnLook(currentDiaryId));
                        onOwnLookChanged?.();
                      }}
                    >
                      {ownLook ? 'Use the shared look' : `Give "${currentDiaryName}" its own look`}
                    </button>
                  </div>
                  <p className="look-scope__note">
                    {ownLook
                      ? 'Changes here affect this diary only.'
                      : 'This diary follows the shared look, so changes here affect every diary that does.'}
                  </p>
                </section>
              )}

              <section className="settings-section">
                <p className="settings-section-title">Theme</p>
                {THEME_GROUPS.map(group => {
                  const groupThemes = sortedThemes(group.group);
                  return (
                    <div key={group.label} style={{ marginBottom: 14 }}>
                      <p style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-muted)', margin: '0 0 8px' }}>
                        {group.label}
                      </p>
                      <div className="theme-grid">
                        {groupThemes.map(t => (
                          <button
                            key={t.id}
                            type="button"
                            className="theme-card"
                            data-active={t.id === activeTheme}
                            onClick={() => onThemeChange(t.id as ThemeId)}
                            title={t.label}
                            aria-label={t.label}
                            aria-pressed={t.id === activeTheme}
                          >
                            {/* Mini app mockup */}
                            <span
                              className="theme-card__swatch"
                              style={{
                                background: t.colors.bg,
                                borderRadius: 6,
                                overflow: 'hidden',
                                display: 'flex',
                                padding: 0,
                                width: 48,
                                height: 36,
                                flexShrink: 0,
                                border: `1px solid ${t.dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.10)'}`,
                              }}
                            >
                              {/* Sidebar strip */}
                              <span style={{
                                width: 12,
                                background: t.colors.sidebar,
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                paddingTop: 5,
                                gap: 3,
                                flexShrink: 0,
                              }}>
                                <span style={{ width: 6, height: 2, borderRadius: 1, background: t.colors.accent, opacity: 0.9 }} />
                                <span style={{ width: 6, height: 2, borderRadius: 1, background: t.colors.inkFaint, opacity: 0.6 }} />
                                <span style={{ width: 6, height: 2, borderRadius: 1, background: t.colors.inkFaint, opacity: 0.6 }} />
                                <span style={{ width: 6, height: 2, borderRadius: 1, background: t.colors.inkFaint, opacity: 0.4 }} />
                              </span>
                              {/* Editor area */}
                              <span style={{
                                flex: 1,
                                background: t.colors.bright,
                                display: 'flex',
                                flexDirection: 'column',
                                padding: '5px 4px 4px',
                                gap: 3,
                              }}>
                                <span style={{ width: '65%', height: 2, borderRadius: 1, background: t.colors.ink, opacity: 0.7 }} />
                                <span style={{ width: '90%', height: 1.5, borderRadius: 1, background: t.colors.ink, opacity: 0.35 }} />
                                <span style={{ width: '75%', height: 1.5, borderRadius: 1, background: t.colors.ink, opacity: 0.35 }} />
                                <span style={{ width: '80%', height: 1.5, borderRadius: 1, background: t.colors.ink, opacity: 0.35 }} />
                                <span style={{ width: 10, height: 2, borderRadius: 1, background: t.colors.accent, opacity: 0.85, marginTop: 2 }} />
                              </span>
                            </span>
                            <span className="theme-card__label">{t.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}

                {/* v0.8.3 - your own themes. A base plus three colours; every
                    other token is inherited from that base. */}
                <div style={{ marginBottom: 4 }}>
                  <p style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-muted)', margin: '0 0 8px' }}>
                    Yours
                  </p>
                  <div className="theme-grid">
                    {customThemes.map(t => (
                      <button
                        key={t.id}
                        type="button"
                        className="theme-card"
                        data-active={t.id === activeTheme}
                        onClick={() => onThemeChange(t.id as ThemeId)}
                        title={t.name}
                        aria-label={t.name}
                        aria-pressed={t.id === activeTheme}
                      >
                        <span
                          className="theme-card__swatch"
                          style={{ background: t.paper, borderRadius: 6, width: 48, height: 36, flexShrink: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 3, padding: 6 }}
                        >
                          <span style={{ width: '80%', height: 2, borderRadius: 1, background: t.ink, opacity: 0.75 }} />
                          <span style={{ width: '60%', height: 2, borderRadius: 1, background: t.ink, opacity: 0.45 }} />
                          <span style={{ width: 12, height: 2, borderRadius: 1, background: t.accent }} />
                        </span>
                        <span className="theme-card__label">{t.name}</span>
                      </button>
                    ))}

                    <button
                      type="button"
                      className="theme-card theme-card--new"
                      onClick={() => {
                        const base = (findCustomTheme(activeTheme)?.base ?? activeTheme) as ThemeId;
                        const from = THEMES.find(t => t.id === base) ?? THEMES[0];
                        setThemeDraft({
                          name: '', base: from.id as ThemeId,
                          paper: from.colors.bg, ink: from.colors.ink, accent: from.colors.accent,
                        });
                      }}
                      aria-label="Make a theme"
                    >
                      <span className="theme-card__swatch theme-card__swatch--new" aria-hidden="true">+</span>
                      <span className="theme-card__label">Make a theme</span>
                    </button>
                  </div>
                </div>

                {themeDraft && (
                  <ThemeEditor
                    draft={themeDraft}
                    onDraft={setThemeDraft}
                    onCancel={() => setThemeDraft(null)}
                    onDelete={themeDraft.id ? () => {
                      const rest = customThemes.filter(t => t.id !== themeDraft.id);
                      saveCustomThemes(rest);
                      setCustomThemes(rest);
                      // Deleting the theme in use falls back to its base, the
                      // closest thing to what was on screen.
                      if (activeTheme === themeDraft.id) onThemeChange(themeDraft.base);
                      setThemeDraft(null);
                    } : undefined}
                    onSave={() => {
                      const existing = themeDraft.id ? customThemes.find(t => t.id === themeDraft.id) : null;
                      const saved: CustomTheme = existing
                        ? { ...existing, ...themeDraft, name: themeDraft.name.trim() || existing.name }
                        : newCustomTheme(themeDraft.name, themeDraft);
                      const next = existing
                        ? customThemes.map(t => (t.id === saved.id ? saved : t))
                        : [...customThemes, saved];
                      saveCustomThemes(next);
                      setCustomThemes(next);
                      setThemeDraft(null);
                      onThemeChange(saved.id as ThemeId);
                    }}
                    onEditExisting={id => {
                      const t = customThemes.find(x => x.id === id);
                      if (t) setThemeDraft({ id: t.id, name: t.name, base: t.base, paper: t.paper, ink: t.ink, accent: t.accent });
                    }}
                    customThemes={customThemes}
                  />
                )}
              </section>

              {/* v0.8.4 - Looks. The whole rice under a name: theme, wallpaper,
                  transparency, fonts, screensaver, reader. */}
              <section className="settings-section">
                <p className="settings-section-title">Looks</p>
                <p className="settings-note">
                  A Look is everything on this page at once. Save the one you have, switch
                  between them, or carry one to another machine as a file.
                </p>
                <LooksPanel
                  settings={settings}
                  activeTheme={activeTheme}
                  customThemes={customThemes}
                  onChange={onChange}
                  onThemeChange={onThemeChange}
                  onCustomThemesChanged={() => setCustomThemes(loadCustomThemes())}
                />
              </section>

              <section className="settings-section">
                <p className="settings-section-title">Font</p>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Font size</span>
                  </div>
                  <div className="font-size-group">
                    {(['sm', 'md', 'lg'] as FontSize[]).map(size => (
                      <button
                        key={size}
                        type="button"
                        className="font-size-btn"
                        data-active={settings.fontSize === size}
                        onClick={() => onChange({ fontSize: size })}
                        aria-pressed={settings.fontSize === size}
                      >
                        {size === 'sm' ? 'S' : size === 'md' ? 'M' : 'L'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Font family</span>
                  </div>
                  <div className="font-size-group">
                    {(['serif', 'sans', 'mono'] as const).map(fam => (
                      <button
                        key={fam}
                        type="button"
                        className="font-size-btn"
                        data-active={settings.fontFamily === fam}
                        onClick={() => onChange({ fontFamily: fam })}
                        aria-pressed={settings.fontFamily === fam}
                        style={{ width: 64 }}
                      >
                        {fam === 'serif' ? 'Serif' : fam === 'sans' ? 'Sans' : 'Mono'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row" style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '8px' }}>
                  <div className="settings-row__label">
                    <span>Custom Fonts</span>
                    <small>Choose from your imported custom fonts</small>
                  </div>
                  {customFonts.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
                      {customFonts.map(f => {
                        const isActive = settings.fontFamily === f.id;
                        return (
                          <div
                            key={f.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              padding: '8px 12px',
                              background: isActive ? 'color-mix(in srgb, var(--accent) 10%, var(--paper-lift))' : 'var(--paper-lift)',
                              border: isActive ? '1px solid var(--accent)' : '1px solid var(--border)',
                              borderRadius: '6px',
                              transition: 'all 150ms ease'
                            }}
                          >
                            <span style={{ fontSize: '13px', fontFamily: isActive ? f.id : 'inherit', fontWeight: isActive ? '600' : 'normal' }}>
                              {f.name}
                            </span>
                            <div style={{ display: 'flex', gap: '8px' }}>
                              {!isActive && (
                                <button
                                  type="button"
                                  className="font-size-btn"
                                  style={{ width: 'auto', padding: '0 10px', height: '26px', fontSize: '12px' }}
                                  onClick={() => onChange({ fontFamily: f.id })}
                                >
                                  Apply
                                </button>
                              )}
                              {isActive && (
                                <span style={{ fontSize: '12px', color: 'var(--accent-ink)', fontWeight: '600', padding: '0 8px', display: 'flex', alignItems: 'center' }}>
                                  Active
                                </span>
                              )}
                              <button
                                type="button"
                                className="font-size-btn"
                                style={{
                                  width: 'auto',
                                  padding: '0 10px',
                                  height: '26px',
                                  fontSize: '12px',
                                  borderColor: 'var(--danger)',
                                  color: 'var(--danger)'
                                }}
                                onClick={async () => {
                                  await fontStorage.delete(f.id);
                                  if (isActive) {
                                    onChange({ fontFamily: 'serif' });
                                  }
                                  loadCustomFonts();
                                }}
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <span style={{ fontSize: '12px', color: 'var(--ink-faint)', fontStyle: 'italic' }}>
                      No custom fonts imported yet. Upload a font file below to get started.
                    </span>
                  )}
                </div>

                <div className="settings-row" style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '8px' }}>
                  <div className="settings-row__label" style={{ marginBottom: '4px' }}>
                    <span>Import Custom Font</span>
                    <small>Support for .ttf, .otf, .woff, or .woff2 files. Loaded dynamically.</small>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <input
                      type="file"
                      accept=".ttf,.otf,.woff,.woff2"
                      style={{ display: 'none' }}
                      id="custom-font-upload-input"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        e.target.value = '';
                        setFontError(null);

                        // A CJK font runs to 10 or 20 MB and there was no limit
                        // at all before. The number is in the message because a
                        // refusal that does not say the limit is just a wall.
                        const MAX_FONT_BYTES = 20 * 1024 * 1024;
                        if (file.size > MAX_FONT_BYTES) {
                          setFontError('That font is over the 20 MB limit. Try a lighter version of it.');
                          return;
                        }

                        try {
                          const bytes = await file.arrayBuffer();
                          // Id from the bytes, not the file name. The old id
                          // stripped the name to alphanumerics, so two fonts
                          // named in a non-Latin script both became a bare
                          // 'custom-font-' and the second silently replaced the
                          // first.
                          const fontId = await fontIdFor(bytes);
                          const blob = new Blob([bytes], { type: file.type || 'font/ttf' });
                          const url = URL.createObjectURL(blob);
                          try {
                            const face = await new FontFace(fontId, `url(${url})`).load();
                            document.fonts.add(face);
                            const name = file.name.replace(/\.[^.]+$/, '') || file.name;
                            await fontStorage.put(fontId, name, blob);
                            onChange({ fontFamily: fontId });
                            loadCustomFonts();
                          } finally {
                            // The loaded face keeps its own copy, so holding the
                            // URL for the life of the app is pure waste.
                            URL.revokeObjectURL(url);
                          }
                        } catch {
                          setFontError('That file could not be read as a font. TTF, OTF, WOFF and WOFF2 all work.');
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="font-size-btn"
                      style={{ width: 'auto', padding: '0 12px' }}
                      onClick={() => document.getElementById('custom-font-upload-input')?.click()}
                    >
                      Choose Font File...
                    </button>
                  </div>
                  {fontError && (
                    <p className="settings-error" role="alert">{fontError}</p>
                  )}

                {systemFonts.length > 0 && (
                  <div className="settings-row settings-row--stack">
                    <div className="settings-row__label">
                      <span>Installed fonts</span>
                      <small>
                        {systemFonts.length} font families are installed on this computer.
                        Nothing is copied: the app just uses what is already there.
                      </small>
                    </div>
                    <input
                      type="search"
                      className="settings-input"
                      placeholder="Search installed fonts"
                      value={fontSearch}
                      onChange={e => setFontSearch(e.target.value)}
                      aria-label="Search installed fonts"
                    />
                    <div className="font-list" role="listbox" aria-label="Installed fonts">
                      {systemFonts
                        .filter(n => n.toLowerCase().includes(fontSearch.trim().toLowerCase()))
                        .slice(0, 60)
                        .map(name => {
                          const active = systemFamilyOf(settings.fontFamily) === name;
                          return (
                            <button
                              key={name}
                              type="button"
                              role="option"
                              aria-selected={active}
                              className="font-list__row"
                              data-active={active}
                              // Each row previews itself, which is the only way
                              // to choose a font you have never seen.
                              style={{ fontFamily: `${cssFontFamily(name)}, serif` }}
                              onClick={() => onChange({ fontFamily: `system:${name}` })}
                            >
                              {name}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}
                </div>

                {/* v0.8.5 - the font the app itself is set in. A separate
                    setting rather than a reuse of the editor's: wanting a serif
                    to write in and a sans to navigate in is the normal case,
                    and a whole interface in a display face is hard to use.
                    A select rather than the picker above, because this is a
                    thing you set once and the picker is for choosing by eye. */}
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Interface font</span>
                    <small>
                      The sidebar, buttons and menus. The writing surface keeps the font above,
                      and the screensaver clock follows whichever you told it to.
                    </small>
                  </div>
                  <select
                    className="settings-select"
                    aria-label="Interface font"
                    value={settings.interfaceFont || 'default'}
                    style={{ fontFamily: resolveInterfaceFont(settings.interfaceFont || 'default') }}
                    onChange={e => onChange({ interfaceFont: e.target.value })}
                  >
                    <option value="default">App default</option>
                    <optgroup label="Built in">
                      {Object.keys(FONT_FAMILIES).map(id => (
                        <option key={id} value={id}>{id[0].toUpperCase() + id.slice(1)}</option>
                      ))}
                    </optgroup>
                    {customFonts.length > 0 && (
                      <optgroup label="Yours">
                        {customFonts.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                      </optgroup>
                    )}
                    {systemFonts.length > 0 && (
                      <optgroup label="Installed on this computer">
                        {systemFonts.map(name => (
                          <option key={name} value={`system:${name}`}>{name}</option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Line height</span>
                  </div>
                  <div className="font-size-group">
                    {(['compact', 'normal', 'relaxed'] as LineHeight[]).map(lh => (
                      <button
                        key={lh}
                        type="button"
                        className="font-size-btn"
                        data-active={settings.lineHeight === lh}
                        onClick={() => onChange({ lineHeight: lh })}
                        aria-pressed={settings.lineHeight === lh}
                        style={{ width: 62 }}
                      >
                        {lh.charAt(0).toUpperCase() + lh.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Editor width</span>
                  </div>
                  <div className="font-size-group">
                    {(['normal', 'wide', 'full'] as EditorWidth[]).map(w => (
                      <button
                        key={w}
                        type="button"
                        className="font-size-btn"
                        data-active={settings.editorWidth === w}
                        onClick={() => onChange({ editorWidth: w })}
                        aria-pressed={settings.editorWidth === w}
                        style={{ width: 52 }}
                      >
                        {w.charAt(0).toUpperCase() + w.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>

              </section>

              {/* ══ v0.8.0, screensaver ══ */}
              <section className="settings-section">
                <p className="settings-section-title">Screensaver</p>
                <p className="settings-section-hint">
                  After a while with no activity, everything fades out and leaves just the
                  background. Nothing closes. Move the mouse and it all comes back exactly
                  as you left it.
                </p>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Show the background when idle</span>
                    <small>Off by default.</small>
                  </div>
                  <Toggle
                    active={settings.screensaverEnabled ?? false}
                    onToggle={() => onChange({ screensaverEnabled: !settings.screensaverEnabled })}
                    label="Screensaver"
                  />
                </div>

                {settings.screensaverEnabled && (
                  <>
                    <div className="settings-row">
                      <div className="settings-row__label">
                        <span>After</span>
                        <small>Idle time before it starts</small>
                      </div>
                      <select
                        className="settings-select"
                        value={settings.screensaverMinutes ?? 5}
                        onChange={e => onChange({ screensaverMinutes: parseInt(e.target.value, 10) })}
                        aria-label="Screensaver idle time"
                      >
                        {SCREENSAVER_MINUTES.map(m => (
                          <option key={m} value={m}>{m === 60 ? '1 hour' : `${m} minutes`}</option>
                        ))}
                      </select>
                    </div>

                    <div className="settings-row">
                      <div className="settings-row__label">
                        <span>Show the clock</span>
                        <small>Turn off for nothing but the background.</small>
                      </div>
                      <Toggle
                        active={settings.screensaverClock !== false}
                        onToggle={() => onChange({ screensaverClock: settings.screensaverClock === false })}
                        label="Screensaver clock"
                      />
                    </div>

                    {settings.screensaverClock !== false && (
                      <>
                        <div className="settings-row">
                          <div className="settings-row__label">
                            <span>Box behind the clock</span>
                            <small>
                              {settings.screensaverClockBox
                                ? 'A tinted panel behind the time.'
                                : 'Off. The background is softened behind the time instead, with no edges.'}
                            </small>
                          </div>
                          <Toggle
                            active={!!settings.screensaverClockBox}
                            onToggle={() => onChange({ screensaverClockBox: !settings.screensaverClockBox })}
                            label="Box behind the clock"
                          />
                        </div>

                        <div className="settings-row">
                          <div className="settings-row__label">
                            <span>Clock font</span>
                            <small>Follows the app's font unless you pick another.</small>
                          </div>
                          <select
                            className="settings-select"
                            aria-label="Clock font"
                            value={settings.screensaverClockFont || 'match'}
                            onChange={e => onChange({ screensaverClockFont: e.target.value })}
                          >
                            <option value="match">Same as the app</option>
                            <option value="editor">Same as your writing font</option>
                            {Object.keys(FONT_FAMILIES).map(id => (
                              <option key={id} value={id}>{id}</option>
                            ))}
                            {customFonts.map(f => (
                              <option key={f.id} value={f.id}>{f.name}</option>
                            ))}
                            {systemFonts.slice(0, 120).map(name => (
                              <option key={name} value={`system:${name}`}>{name}</option>
                            ))}
                          </select>
                        </div>
                      </>
                    )}
                  </>
                )}

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Start now</span>
                    <small>Also Ctrl+Shift+B, any time.</small>
                  </div>
                  <button
                    type="button"
                    className="font-size-btn"
                    style={{ width: 'auto', padding: '0 12px' }}
                    onClick={() => onStartScreensaver?.()}
                    disabled={!onStartScreensaver}
                  >
                    Show
                  </button>
                </div>
              </section>

              {/* ══ v0.8.1 Appearance: background and transparency, one flow ══ */}
              {/* They only make sense together. Transparency does nothing
                  without a background, and a background is half invisible
                  without transparency, so they stopped being two sections you
                  scroll between. */}
              <section className="settings-section">
                <p className="settings-section-title">Appearance</p>
                <p className="settings-section-hint">
                  A wallpaper behind the whole window, and how much of it shows through
                  your panels. Drag any slider here to see the change on the app itself.
                </p>

                <BackgroundPicker settings={settings} onChange={onChange} embedded peek={peek.bind} />

                {/* v0.8.8 - the copy limits, as numbers rather than a switch.
                    A limit here is about a wallpaper living in IndexedDB and
                    being decoded for as long as the app is open, not about
                    anything breaking — so it is the user's call, and 0 is a
                    real answer rather than a hidden checkbox.

                    Deliberately no peek.bind on these three, unlike every other
                    slider in this section. Peek fades the panel to 8% so you
                    can watch what you are changing, and a megabyte cap changes
                    nothing you could watch — the modal would just vanish under
                    your hand for no reason. Motion speed below does take it,
                    because the wallpaper behind really is what it alters. */}
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Largest still</span>
                    <small>
                      {settings.bgMaxImageMB > 0
                        ? `Photos up to ${settings.bgMaxImageMB} MB can be copied in. Bigger ones can still be linked.`
                        : 'No limit. A very large photo will take a moment to copy in.'}
                    </small>
                  </div>
                  <input
                    type="range"
                    className="settings-range"
                    min="0"
                    max="250"
                    step="5"
                    value={settings.bgMaxImageMB}
                    onChange={e => onChange({ bgMaxImageMB: parseInt(e.target.value, 10) })}
                    aria-label="Largest still that can be copied in, in megabytes"
                  />
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Largest clip</span>
                    <small>
                      {settings.bgMaxClipMB > 0
                        ? `Clips up to ${settings.bgMaxClipMB} MB can be copied in. Bigger ones can still be linked.`
                        : 'No limit. Everything copied in shares one browser storage quota.'}
                    </small>
                  </div>
                  <input
                    type="range"
                    className="settings-range"
                    min="0"
                    max="250"
                    step="5"
                    value={settings.bgMaxClipMB}
                    onChange={e => onChange({ bgMaxClipMB: parseInt(e.target.value, 10) })}
                    aria-label="Largest clip that can be copied in, in megabytes"
                  />
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Longest clip</span>
                    <small>
                      {settings.bgMaxClipSeconds > 0
                        ? `Clips up to ${formatClipLimit(settings.bgMaxClipSeconds)} can be used. A clip always plays to its end and then loops — this only decides which ones you can add.`
                        : 'No limit — the default. A clip of any length plays right through and then loops. A long one is decoded for as long as the app is open.'}
                    </small>
                  </div>
                  <input
                    type="range"
                    className="settings-range"
                    min="0"
                    max={MAX_BG_CLIP_SECONDS_SETTING}
                    step="30"
                    value={settings.bgMaxClipSeconds}
                    onChange={e => onChange({ bgMaxClipSeconds: parseInt(e.target.value, 10) })}
                    aria-label="Longest background clip, in seconds"
                  />
                </div>

                {/* v0.8.8 - how fast an animated wallpaper moves. A multiplier
                    on duration rather than new keyframes, so it reaches every
                    animated preset at once. bgMotion off still wins, and so
                    does the OS reduced-motion setting. */}
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Motion speed</span>
                    <small>
                      {settings.bgMotion === false
                        ? 'Turn on animated wallpapers to use this.'
                        : `${(settings.bgMotionSpeed ?? 1).toFixed(2)}x. Higher moves sooner; lower drifts.`}
                    </small>
                  </div>
                  <input
                    type="range"
                    className="settings-range"
                    min="0.25"
                    max="3"
                    step="0.25"
                    disabled={settings.bgMotion === false}
                    value={settings.bgMotionSpeed ?? 1}
                    onChange={e => onChange({ bgMotionSpeed: parseFloat(e.target.value) })}
                    aria-label="Wallpaper motion speed"
                    {...peek.bind}
                  />
                </div>

                {/* v0.8.1 - the wallpaper's colour, separate from the diary's.
                    Seven presets pulled var(--accent) and five pulled
                    var(--ink), so the wallpaper always tracked the diary accent
                    with no way to break the link. */}
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Background colour</span>
                    <small>
                      {settings.bgAccent
                        ? 'Using your own colour. The rest of the app keeps the diary colour.'
                        : 'Follows the diary colour. Turn this on to pick a different one just for the background.'}
                    </small>
                  </div>
                  <div className="settings-row__pair">
                    {settings.bgAccent && (
                      <input
                        type="color"
                        className="settings-color"
                        value={settings.bgAccent}
                        onChange={e => onChange({ bgAccent: e.target.value })}
                        aria-label="Background colour"
                        {...peek.bind}
                      />
                    )}
                    <Toggle
                      active={!!settings.bgAccent}
                      onToggle={() => onChange({ bgAccent: settings.bgAccent ? null : '#7aa2a0' })}
                      label="Use my own background colour"
                    />
                  </div>
                </div>

                <p className="settings-section-hint" style={{ marginTop: 18 }}>
                  {noBackground
                    ? 'See-through needs a background. Pick one above, otherwise there is nothing to see through to.'
                    : 'How much of your background comes through.'}
                </p>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Style</span>
                    <small>Start here, then adjust below if you want.</small>
                  </div>
                  <div className="font-size-group">
                    {GLASS_PRESETS.map(preset => (
                      <button
                        type="button"
                        key={preset.label}
                        className="font-size-btn font-size-btn--wide"
                        data-active={matchesPreset(settings, preset)}
                        onClick={() => onChange(preset.values)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>See-through</span>
                    <small>
                      {seeThrough === 0
                        ? 'Everything is solid'
                        : `${seeThrough}% of the background comes through`}
                    </small>
                  </div>
                  <input
                    type="range"
                    className="settings-range"
                    min="0"
                    max={100 - MIN_SURFACE_ALPHA}
                    step="1"
                    value={seeThrough}
                    onChange={e => onChange(spreadSeeThrough(parseInt(e.target.value, 10)))}
                    aria-label="See-through amount"
                    {...peek.bind}
                  />
                </div>

                {seeThrough > 0 && (
                  <>
                    <div className="settings-row">
                      <div className="settings-row__label">
                        <span>Frosted glass</span>
                        {/* v0.8.5 - says what it does now. Nothing in the main
                            window frosts any more, so promising to blur "what
                            shows through" described a thing that stopped
                            happening. */}
                        <small>Blurs the page behind menus and popups. Turn it off if things stutter.</small>
                      </div>
                      <Toggle
                        active={settings.glassBlur ?? false}
                        onToggle={() => onChange({ glassBlur: !settings.glassBlur })}
                        label="Frosted glass"
                      />
                    </div>

                    {/* Shown alongside its toggle rather than behind it. This
                        used to be three disclosures deep: see-through above
                        zero, then Frosted glass on, then the amount appeared.
                        Disabled reads as "available, not yet on"; hidden reads
                        as "does not exist". */}
                    <div className="settings-row" data-disabled={!settings.glassBlur}>
                      <div className="settings-row__label">
                        <span>Blur amount</span>
                        <small>
                          {settings.glassBlur ? `${settings.glassBlurRadius ?? 12}px` : 'Turn on frosted glass to use this'}
                        </small>
                      </div>
                      <input
                        type="range"
                        className="settings-range"
                        min="2"
                        max="40"
                        step="1"
                        disabled={!settings.glassBlur}
                        value={settings.glassBlurRadius ?? 12}
                        onChange={e => onChange({ glassBlurRadius: parseInt(e.target.value, 10) })}
                        aria-label="Blur amount"
                        {...peek.bind}
                      />
                    </div>

                    <div className="settings-row">
                      <div className="settings-row__label">
                        <span>Backdrop behind text</span>
                        <small>
                          {settings.textBackdrop === false
                            ? 'Off. The background shows through your writing, and keeping it readable is up to you.'
                            : 'A soft pad of paper behind your words so they stay readable over any background. Turn it off to see the background through them.'}
                        </small>
                      </div>
                      <Toggle
                        active={settings.textBackdrop !== false}
                        onToggle={() => onChange({ textBackdrop: settings.textBackdrop === false })}
                        label="Backdrop behind text"
                      />
                    </div>

                    <button
                      type="button"
                      className="explainer"
                      aria-expanded={fineTune}
                      onClick={() => setFineTune(v => !v)}
                    >
                      <SlidersHorizontal size={18} className="explainer__icon" aria-hidden="true" />
                      <span className="explainer__text">
                        <strong>Set each surface separately</strong>
                        <small>The page you write on, the sidebar and everything else.</small>
                      </span>
                      <ChevronDown size={16} className="explainer__chevron" aria-hidden="true" />
                    </button>

                    {fineTune && (
                      <div className="explainer__body">
                        {SURFACE_ALPHAS.map(({ key, label, hint }) => (
                          <div className="settings-row" key={key}>
                            <div className="settings-row__label">
                              <span>{label}</span>
                              <small>{hint} &middot; {100 - (settings[key] ?? 100)}% see-through</small>
                            </div>
                            <input
                              type="range"
                              className="settings-range"
                              min="0"
                              max={100 - MIN_SURFACE_ALPHA}
                              step="1"
                              value={100 - (settings[key] ?? 100)}
                              onChange={e => onChange({
                                [key]: 100 - parseInt(e.target.value, 10),
                              } as Partial<Settings>)}
                              aria-label={label}
                              {...peek.bind}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </section>
            </>
          )}

          {/* ══ Editor ══ */}
          {tab === 'editor' && (
            <>
              <section className="settings-section">
                <p className="settings-section-title">Editor Behaviour</p>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Zen Mode</span>
                    <small>Enable distraction-free writing layout</small>
                  </div>
                  <Toggle active={settings.zenMode} onToggle={() => onChange({ zenMode: !settings.zenMode })} label="Toggle Zen Mode" />
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Show word count</span>
                    <small>Display words and characters below the editor</small>
                  </div>
                  <Toggle active={settings.showWordCount} onToggle={() => onChange({ showWordCount: !settings.showWordCount })} label="Toggle word count" />
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Daily word goal</span>
                    <small>Shown as progress under the editor. Zero turns it off</small>
                  </div>
                  <input
                    type="number"
                    className="settings-input"
                    style={{ width: 90 }}
                    min={0}
                    max={20000}
                    step={50}
                    value={settings.dailyGoal}
                    aria-label="Daily word goal"
                    onChange={e => onChange({ dailyGoal: Math.max(0, Math.min(20000, Number(e.target.value) || 0)) })}
                  />
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Outline beside long entries</span>
                    <small>Lists the headings in an entry, on wide windows</small>
                  </div>
                  <Toggle active={settings.editorOutline} onToggle={() => onChange({ editorOutline: !settings.editorOutline })} label="Toggle entry outline" />
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Show reading time</span>
                    <small>Estimated read time based on 238 wpm</small>
                  </div>
                  <Toggle active={settings.showReadingTime} onToggle={() => onChange({ showReadingTime: !settings.showReadingTime })} label="Toggle reading time" />
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Spell check</span>
                    <small>Browser spell checking in the editor</small>
                  </div>
                  <Toggle active={settings.spellCheck} onToggle={() => onChange({ spellCheck: !settings.spellCheck })} label="Toggle spell check" />
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Typewriter mode</span>
                    <small>Keep the line you're writing centered and dim the rest</small>
                  </div>
                  <Toggle active={settings.typewriter} onToggle={() => onChange({ typewriter: !settings.typewriter })} label="Toggle typewriter mode" />
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Edit past entries</span>
                    <small>Allow editing and annotating entries from previous days</small>
                  </div>
                  <Toggle active={settings.allowEditPastEntries} onToggle={() => onChange({ allowEditPastEntries: !settings.allowEditPastEntries })} label="Toggle past entry editing" />
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>First day of week</span>
                  </div>
                  <div className="font-size-group">
                    <button type="button" className="font-size-btn" data-active={settings.firstDayOfWeek === 0} onClick={() => onChange({ firstDayOfWeek: 0 })} style={{ width: 40 }}>Sun</button>
                    <button type="button" className="font-size-btn" data-active={settings.firstDayOfWeek === 1} onClick={() => onChange({ firstDayOfWeek: 1 })} style={{ width: 40 }}>Mon</button>
                  </div>
                </div>
              </section>

              {/* v0.8.2 - reading modes. A mode owns layout only, so this list
                  is generated from the registry and a fourth mode needs no
                  change here. */}
              <section className="settings-section">
                <p className="settings-section-title">Reading</p>
                <p className="settings-section-hint">
                  How the Read button shows your past entries.
                </p>

                {READER_MODES.map(m => (
                  <div className="settings-row" key={m.id}>
                    <div className="settings-row__label">
                      <span>{m.label}</span>
                      <small>{m.hint}</small>
                    </div>
                    <input
                      type="radio"
                      name="reading-mode"
                      aria-label={m.label}
                      checked={settings.readingMode === m.id}
                      onChange={() => onChange({ readingMode: m.id })}
                    />
                  </div>
                ))}

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Include today</span>
                    <small>
                      Today's entry is a writing surface, so it stays out of the reader
                      unless you want it there.
                    </small>
                  </div>
                  <Toggle
                    active={settings.readingIncludesToday}
                    onToggle={() => onChange({ readingIncludesToday: !settings.readingIncludesToday })}
                    label="Include today in the reader"
                  />
                </div>
              </section>
            </>
          )}

          {/* ══ Voice & Transcription ══ */}
          {tab === 'voice' && (
            <section className="settings-section">
              <p className="settings-section-title">Voice &amp; Transcription</p>

              <div className="settings-row">
                <div className="settings-row__label">
                  <span>Recognition language</span>
                  <small>Language used for speech-to-text</small>
                </div>
                <select
                  className="settings-select"
                  value={settings.speechLang}
                  onChange={e => onChange({ speechLang: e.target.value })}
                  aria-label="Speech recognition language"
                >
                  {SPEECH_LANGS.map(l => (
                    <option key={l.value} value={l.value}>{l.label}</option>
                  ))}
                </select>
              </div>

              {whisperSupported && (
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Transcription Service</span>
                    <small>Engine used to transcribe voice recordings</small>
                  </div>
                  <select
                    className="settings-select"
                    value={settings.transcriptionBackend}
                    onChange={e => onChange({ transcriptionBackend: e.target.value as any })}
                    aria-label="Transcription service backend"
                  >
                    <option value="native">Browser Native (Web Speech)</option>
                    <option value="whisper">Local Whisper AI (Private)</option>
                  </select>
                </div>
              )}

              <div className="settings-row">
                <div className="settings-row__label">
                  <span>Auto-append transcript</span>
                  <small>Automatically add transcript to diary entry after recording</small>
                </div>
                <Toggle active={settings.dualEntry} onToggle={() => onChange({ dualEntry: !settings.dualEntry })} label="Toggle dual entry mode" />
              </div>

              <div className="settings-row">
                <div className="settings-row__label">
                  <span>Auto-insert on stop</span>
                  <small>Insert transcript into entry when you stop recording</small>
                </div>
                <Toggle active={settings.autoInsertTranscript} onToggle={() => onChange({ autoInsertTranscript: !settings.autoInsertTranscript })} label="Toggle auto-insert transcript" />
              </div>

              {/* Text-To-Speech (TTS) Configuration */}
              <div style={{ marginTop: 20, borderTop: '1px solid var(--border)', paddingTop: 16 }}>
                <p className="settings-section-title" style={{ fontSize: 12, textTransform: 'uppercase', color: 'var(--accent-ink)', fontWeight: 600, letterSpacing: '0.05em', marginBottom: 16 }}>Text-To-Speech (TTS)</p>
                
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Speech Engine</span>
                    <small>AI voices run locally after an explicit model download</small>
                  </div>
                  <select
                    className="settings-select"
                    value={settings.ttsEngine}
                    onChange={e => onChange({ ttsEngine: e.target.value as Settings['ttsEngine'] })}
                    aria-label="Text-to-speech engine"
                    >
                      <option value="supertonic">Supertonic 3 (31 languages, fastest)</option>
                      <option value="kokoro">Kokoro (English)</option>
                      <option value="kitten">Kitten Nano (English, smallest)</option>
                      <option value="system">System voice</option>
                   </select>
                 </div>

                {settings.ttsEngine !== 'system' && (
                  <p className="settings-note">
                    Local voice generation uses your device's CPU and memory. Speech may take a few seconds to begin, especially the first time a model is loaded. Future API engines will use network/provider resources instead.
                  </p>
                )}

                {settings.ttsEngine !== 'system' && (
                  <div className="settings-row">
                    <div className="settings-row__label">
                      <span>Compute Budget</span>
                      <small>
                        {settings.ttsResourceProfile === 'low'
                          ? 'Uses fewer CPU cores; slower, cooler, quieter'
                          : settings.ttsResourceProfile === 'high'
                            ? 'Uses more CPU cores; fastest generation, higher load'
                            : 'Balanced CPU use and generation speed'}
                      </small>
                    </div>
                    <select
                      className="settings-select"
                      value={settings.ttsResourceProfile}
                      onChange={e => onChange({ ttsResourceProfile: e.target.value as Settings['ttsResourceProfile'] })}
                      aria-label="TTS compute budget"
                    >
                      <option value="low">Low resource use</option>
                      <option value="balanced">Balanced</option>
                      <option value="high">High performance</option>
                    </select>
                  </div>
                )}

                {settings.ttsEngine !== 'system' && (
                  <div style={{ marginTop: 8, padding: '9px 10px', border: '1px solid var(--border)', borderRadius: 7, background: 'var(--paper-lift)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <strong style={{ fontSize: 11.5 }}>Advanced resource control</strong>
                        <small style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          {settings.ttsResourceUnlocked
                            ? `Exact thread budget: ${Math.min(settings.ttsMaxThreads, availableTtsThreads)} of ${availableTtsThreads}`
                            : threadsUsable
                              ? 'Default safety cap: 4 inference threads'
                              : 'Single-threaded on this device (WebView2 limitation)'}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="font-size-btn"
                        onClick={() => onChange({ ttsResourceUnlocked: !settings.ttsResourceUnlocked })}
                        style={{ width: 'auto', height: 24, padding: '0 9px', fontSize: 10 }}
                      >
                        {settings.ttsResourceUnlocked ? 'Lock control' : 'Unlock control'}
                      </button>
                    </div>
                    {settings.ttsResourceUnlocked && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
                        <input
                          type="range"
                          min={1}
                          max={availableTtsThreads}
                          step={1}
                          value={Math.min(settings.ttsMaxThreads, availableTtsThreads)}
                          onChange={e => onChange({ ttsMaxThreads: Number(e.target.value) })}
                          aria-label="Maximum TTS worker threads"
                          style={{ flex: 1 }}
                        />
                        <output style={{ minWidth: 42, textAlign: 'right', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                          {Math.min(settings.ttsMaxThreads, availableTtsThreads)} threads
                        </output>
                      </div>
                    )}
                    <small className="settings-note" style={{ display: 'block' }}>
                      More threads can speed generation but may make the rest of the app less responsive and use more battery. Model memory is determined by the selected model. These controls apply only to local models.
                    </small>
                  </div>
                )}

                 <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Voice Profile</span>
                    <small>{{ kokoro: 'Kokoro voice', kitten: 'Kitten voice', supertonic: 'Speaks the language it is given', system: 'System synthesized voice' }[settings.ttsEngine]}</small>
                  </div>
                  <select
                    className="settings-select"
                    value={settings[VOICE_SETTING[settings.ttsEngine]]}
                    onChange={e => onChange({ [VOICE_SETTING[settings.ttsEngine]]: e.target.value })}
                    aria-label="Speech synthesis voice"
                    style={{ maxWidth: '220px' }}
                  >
                    {settings.ttsEngine === 'kokoro' ? (
                      KOKORO_VOICE_OPTIONS.map(v => <option key={v.id} value={v.id}>{v.label}</option>)
                    ) : settings.ttsEngine === 'kitten' ? (
                      KITTEN_VOICE_OPTIONS.map(v => <option key={v} value={v}>{v}</option>)
                    ) : settings.ttsEngine === 'supertonic' ? (
                      SUPERTONIC_VOICE_OPTIONS.map(v => <option key={v.id} value={v.id}>{v.label}</option>)
                    ) : (
                      <>
                        <option value="">Default System Voice</option>
                        {voices.map(v => (
                          <option key={v.voiceURI} value={v.voiceURI}>
                            {v.name} ({v.lang})
                          </option>
                        ))}
                      </>
                    )}
                  </select>
                </div>

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Speed / Rate</span>
                    <small>Value: {(settings.ttsRate ?? 1.0).toFixed(1)}x</small>
                  </div>
                  <input
                    type="range"
                    min="0.5"
                    max="2.0"
                    step="0.1"
                    value={settings.ttsRate ?? 1.0}
                    onChange={e => onChange({ ttsRate: parseFloat(e.target.value) })}
                    aria-label="Speech speed"
                    className="settings-range"
                  />
                </div>

                {settings.ttsEngine === 'system' && (
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Pitch</span>
                    <small>Value: {(settings.ttsPitch ?? 1.0).toFixed(1)}</small>
                  </div>
                  <input
                    type="range"
                    min="0.5"
                    max="2.0"
                    step="0.1"
                    value={settings.ttsPitch ?? 1.0}
                    onChange={e => onChange({ ttsPitch: parseFloat(e.target.value) })}
                    aria-label="Speech pitch"
                    className="settings-range"
                  />
                </div>
                )}

                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Volume</span>
                    <small>Value: {Math.round((settings.ttsVolume ?? 1.0) * 100)}%</small>
                  </div>
                  <input
                    type="range"
                    min="0.0"
                    max="1.0"
                    step="0.1"
                    value={settings.ttsVolume ?? 1.0}
                    onChange={e => onChange({ ttsVolume: parseFloat(e.target.value) })}
                    aria-label="Speech volume"
                    className="settings-range"
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                  <button
                    type="button"
                    className="font-size-btn"
                    onClick={playVoiceSample}
                    disabled={alternativeBusy || kokoroBusy}
                    style={{ width: 'auto', padding: '0 12px', fontSize: 11, height: 26, background: 'var(--paper)', borderRadius: '4px', opacity: (alternativeBusy || kokoroBusy) ? 0.5 : 1 }}
                  >
                    {isPlayingSample ? 'Stop Sample' : (alternativeBusy ? 'Downloading model…' : 'Play Test Sample')}
                  </button>
                </div>

                {settings.ttsEngine === 'kokoro' && (
                  <div style={{ marginTop: 14, background: 'var(--paper-lift)', padding: 12, borderRadius: 6, border: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <strong style={{ fontSize: 11, color: 'var(--accent-ink)' }}>Kokoro local model</strong>
                        <small style={{ fontSize: 10, color: kokoroCached ? 'var(--accent-ink)' : 'var(--ink-faint)' }}>
                          {kokoroCached ? `Downloaded / cached${kokoroFiles ? ` (${kokoroFiles} files)` : ''}` : 'Not downloaded'}
                        </small>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {!kokoroCached ? (
                          <button type="button" className="font-size-btn" onClick={() => void handleKokoroDownload()} disabled={kokoroBusy} style={{ height: 24, width: 'auto', padding: '0 9px', fontSize: 10 }}>
                            {kokoroBusy ? 'Downloading…' : 'Download model'}
                          </button>
                        ) : (
                          <button type="button" className="font-size-btn" onClick={() => void handleKokoroDelete()} disabled={kokoroBusy} style={{ height: 24, width: 'auto', padding: '0 9px', fontSize: 10, color: 'var(--danger-text)' }}>
                            {kokoroBusy ? 'Removing…' : 'Delete model'}
                          </button>
                        )}
                      </div>
                    </div>
                    {kokoroProgress !== null && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10 }}>
                          <span>Downloading Kokoro…</span><span>{Math.round(kokoroProgress)}%</span>
                        </div>
                        <div style={{ height: 4, background: 'var(--border)', borderRadius: 2, overflow: 'hidden' }}>
                          <div style={{ width: `${kokoroProgress}%`, height: '100%', background: 'var(--accent)' }} />
                        </div>
                        {kokoroProgressFile && <small style={{ fontSize: 9, color: 'var(--ink-faint)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{kokoroProgressFile}</small>}
                      </div>
                    )}
                    {kokoroError && <p style={{ margin: '8px 0 0', color: 'var(--danger-text)', fontSize: 10 }}>{kokoroError}</p>}
                  </div>
                )}
                {(settings.ttsEngine === 'kitten' || settings.ttsEngine === 'supertonic') && (() => {
                  const engine: AlternativeTtsEngine = settings.ttsEngine;
                  const status = alternativeStatus[engine];
                  const label = engine === 'kitten' ? 'Kitten Nano' : 'Supertonic 3 (206 MB)';
                  return (
                    <div style={{ marginTop: 14, background: 'var(--paper-lift)', padding: 12, borderRadius: 6, border: '1px solid var(--border)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <strong style={{ fontSize: 11, color: 'var(--accent-ink)' }}>{label}</strong>
                          <small style={{ fontSize: 10, color: status.cached ? 'var(--accent-ink)' : 'var(--ink-faint)' }}>
                            {status.cached ? `Downloaded / cached${status.files ? ` (${status.files} files)` : ''}` : 'Not downloaded'}
                          </small>
                        </div>
                        {status.cached ? (
                          <button type="button" className="font-size-btn" onClick={() => void handleAlternativeDelete(engine)} disabled={alternativeBusy} style={{ height: 24, width: 'auto', padding: '0 9px', fontSize: 10, color: 'var(--danger-text)' }}>
                            {alternativeBusy ? 'Removing…' : 'Delete model'}
                          </button>
                        ) : (
                          <button type="button" className="font-size-btn" onClick={() => void handleAlternativeDownload(engine)} disabled={alternativeBusy} style={{ height: 24, width: 'auto', padding: '0 9px', fontSize: 10 }}>
                            {alternativeBusy ? 'Downloading…' : 'Download model'}
                          </button>
                        )}
                      </div>
                      {alternativeProgress !== null && (
                        <div style={{ marginTop: 8, fontSize: 10 }}>
                          <span>Downloading {label}… {Math.round(alternativeProgress)}%</span>
                          <div style={{ height: 4, marginTop: 4, background: 'var(--border)', borderRadius: 2, overflow: 'hidden' }}>
                            <div style={{ width: `${alternativeProgress}%`, height: '100%', background: 'var(--accent)' }} />
                          </div>
                        </div>
                      )}
                      {alternativeError && <p style={{ margin: '8px 0 0', color: 'var(--danger-text)', fontSize: 10 }}>{alternativeError}</p>}
                    </div>
                  );
                })()}
              </div>

              {/* Local transcription */}
              {whisperSupported && settings.transcriptionBackend === 'whisper' && (
                <div style={{ marginTop: 20, borderTop: '1px solid var(--border)', paddingTop: 16 }}>
                  <p className="settings-section-title" style={{ fontSize: 12, textTransform: 'uppercase', color: 'var(--accent-ink)', fontWeight: 600, letterSpacing: '0.05em', marginBottom: 16 }}>Transcription model</p>

                  <div className="settings-row">
                    <div className="settings-row__label">
                      <span>Model</span>
                      <small>{transcriptionModel(settings.transcriptionModel).note}</small>
                    </div>
                    <select
                      className="settings-select"
                      value={settings.transcriptionModel}
                      onChange={e => onChange({ transcriptionModel: e.target.value })}
                      aria-label="Transcription model"
                    >
                       {TRANSCRIPTION_MODELS.map(m => (
                         <option key={m.id} value={m.id}>{m.label}</option>
                       ))}
                    </select>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row__label">
                      <span>Transcription Task</span>
                      <small>
                        <strong>Transcribe</strong>, output speech as-is (Hinglish, Hindi, etc).
                        <strong> Translate</strong>, convert meaning to English (e.g. "kya kar rhe ho" → "what are you doing").
                        Use Transcribe for Hinglish Roman-script output.
                      </small>
                    </div>
                    <select
                      className="settings-select"
                      value={settings.transcriptionTask}
                      onChange={e => onChange({ transcriptionTask: e.target.value as any })}
                      aria-label="Whisper task selection"
                    >
                      <option value="transcribe">Transcribe, keep original language / script</option>
                      <option value="translate">Translate, convert to English meaning</option>
                    </select>
                    {settings.transcriptionTask === 'translate' && (
                      <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--accent-note)', lineHeight: 1.5 }}>
                        ⚠ Translate mode converts speech meaning to English. Switch to Transcribe for Hinglish or phonetic output.
                      </p>
                    )}
                  </div>

                  <div style={{ marginTop: 12, padding: '9px 10px', border: '1px solid var(--border)', borderRadius: 7, background: 'var(--paper-lift)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <strong style={{ fontSize: 11.5 }}>Whisper Compute Budget</strong>
                        <small style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          {settings.transcriptionResourceUnlocked
                            ? `Exact thread budget: ${Math.min(settings.transcriptionMaxThreads, availableTtsThreads)} of ${availableTtsThreads}`
                            : threadsUsable
                              ? 'Default safety cap: 4 inference threads'
                              : 'Single-threaded on this device (WebView2 limitation)'}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="font-size-btn"
                        onClick={() => onChange({ transcriptionResourceUnlocked: !settings.transcriptionResourceUnlocked })}
                        style={{ width: 'auto', height: 24, padding: '0 9px', fontSize: 10 }}
                      >
                        {settings.transcriptionResourceUnlocked ? 'Lock control' : 'Unlock control'}
                      </button>
                    </div>
                    <div className="settings-row" style={{ marginTop: 8 }}>
                      <div className="settings-row__label">
                        <span>Thread Preset</span>
                        <small>
                          {settings.transcriptionResourceProfile === 'low'
                            ? 'Lower CPU use'
                            : settings.transcriptionResourceProfile === 'high'
                              ? 'Fastest within the active cap'
                              : 'Balanced CPU use'}
                        </small>
                      </div>
                      <select
                        className="settings-select"
                        value={settings.transcriptionResourceProfile}
                        onChange={e => onChange({ transcriptionResourceProfile: e.target.value as Settings['transcriptionResourceProfile'] })}
                        aria-label="Whisper compute budget"
                      >
                        <option value="low">Low resource use</option>
                        <option value="balanced">Balanced</option>
                        <option value="high">High performance</option>
                      </select>
                    </div>
                    {settings.transcriptionResourceUnlocked && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
                        <input
                          type="range"
                          min={1}
                          max={availableTtsThreads}
                          step={1}
                          value={Math.min(settings.transcriptionMaxThreads, availableTtsThreads)}
                          onChange={e => onChange({ transcriptionMaxThreads: Number(e.target.value) })}
                          aria-label="Maximum Whisper worker threads"
                          style={{ flex: 1 }}
                        />
                        <output style={{ minWidth: 42, textAlign: 'right', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                          {Math.min(settings.transcriptionMaxThreads, availableTtsThreads)} threads
                        </output>
                      </div>
                    )}
                    <small className="settings-note" style={{ display: 'block' }}>
                      More threads can speed transcription but may reduce responsiveness and battery life. Model memory is determined by the selected Whisper model. Future API transcription engines will have separate network and privacy-risk controls.
                    </small>
                  </div>

                  {/* Model Storage Manager */}
                  <div style={{ marginTop: 16, background: 'var(--paper-lift)', padding: '12px', borderRadius: '6px', border: '1px solid var(--border)' }}>
                    <p style={{ fontSize: '11px', fontWeight: 600, color: 'var(--accent-ink)', textTransform: 'uppercase', marginBottom: '8px', letterSpacing: '0.02em', marginTop: 0 }}>Model Storage Manager</p>
                    
                    {downloadError && (
                      <div style={{ color: 'var(--danger-text)', background: 'var(--danger-bg)', padding: '6px 8px', borderRadius: '4px', fontSize: '11px', marginBottom: '10px' }}>
                        {downloadError}
                      </div>
                    )}

                    {downloadingModel && downloadProgress !== null && (
                      <div style={{ marginBottom: '12px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px' }}>
                          <strong style={{ fontWeight: 600 }}>Downloading {transcriptionModel(downloadingModel).label}…</strong>
                          <span>{Math.round(downloadProgress)}%</span>
                        </div>
                        <div style={{ width: '100%', height: '4px', background: 'var(--border)', borderRadius: '2px', overflow: 'hidden' }}>
                          <div style={{ width: `${downloadProgress}%`, height: '100%', background: 'var(--accent)', transition: 'width 0.1s ease' }} />
                        </div>
                        {downloadProgressFile && (
                          <small style={{ fontSize: '9px', color: 'var(--ink-faint)', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap', display: 'block' }}>
                            {downloadProgressFile}
                          </small>
                        )}
                      </div>
                    )}

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {TRANSCRIPTION_MODELS.map(m => {
                        const isCached = cachedModels[m.id];
                        const isCurrent = settings.transcriptionModel === m.id;
                        const isDownloadingThis = downloadingModel === m.id;

                        return (
                          <div key={m.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid color-mix(in srgb, var(--border) 50%, transparent)' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', textAlign: 'left' }}>
                              <span style={{ fontSize: '12px', fontWeight: isCurrent ? 600 : 500, color: isCurrent ? 'var(--ink)' : 'var(--ink-muted)' }}>
                                {m.label} {isCurrent && <span style={{ color: 'var(--accent-ink)', fontSize: '10px' }}>(Selected)</span>}
                              </span>
                              <span style={{ fontSize: '10px', color: isCached ? 'var(--accent-ink)' : 'var(--ink-faint)' }}>
                                {m.size}, {isCached ? 'downloaded' : 'not downloaded'}. {m.note}
                              </span>
                            </div>
                            <div style={{ display: 'flex', gap: '6px' }}>
                              {!isCached ? (
                                <button
                                  type="button"
                                  className="font-size-btn"
                                  onClick={() => downloadModel(m.id)}
                                  disabled={!!downloadingModel}
                                  style={{ height: '22px', fontSize: '10px', padding: '0 8px', width: 'auto', background: 'var(--paper)', borderRadius: '4px' }}
                                >
                                  {isDownloadingThis ? 'Downloading...' : 'Download'}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="font-size-btn"
                                  onClick={() => deleteModel(m.id)}
                                  disabled={!!downloadingModel}
                                  style={{ height: '22px', fontSize: '10px', padding: '0 8px', width: 'auto', background: 'var(--danger-bg)', color: 'var(--danger-text)', borderColor: 'transparent', borderRadius: '4px' }}
                                >
                                  Delete Cache
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </section>
          )}

          {tab === 'voice' && (
            <section className="settings-section">
              <p className="settings-section-title">Input Device</p>
              <div className="settings-row mic-device-row">
                <div className="mic-device-head">
                  <span className="mic-device-title">Microphone</span>
                  <div className="mic-device-actions">
                    <button
                      type="button"
                      className="mic-device-btn"
                      onClick={() => void enumMicDevices()}
                      title="Refresh microphone list"
                    >
                      Refresh
                    </button>
                    <button
                      type="button"
                      className="mic-device-btn"
                      data-active={micTestState !== 'idle'}
                      onClick={micTestState === 'idle' ? startMicTest : stopMicTest}
                    >
                      {micTestState === 'idle' ? 'Test (3s)' : micTestState === 'recording' ? 'Recording…' : 'Playing back…'}
                    </button>
                  </div>
                </div>
                <div className="mic-device-list">
                  <label className="mic-device-option" data-selected={!settings.micDeviceId}>
                    <input
                      type="radio"
                      name="micDevice"
                      value=""
                      checked={!settings.micDeviceId}
                      onChange={() => onChange({ micDeviceId: '' })}
                    />
                    <span>System Default</span>
                  </label>
                  {micDevices.map(d => (
                    <label key={d.deviceId} className="mic-device-option" data-selected={settings.micDeviceId === d.deviceId}>
                      <input
                        type="radio"
                        name="micDevice"
                        value={d.deviceId}
                        checked={settings.micDeviceId === d.deviceId}
                        onChange={() => onChange({ micDeviceId: d.deviceId })}
                      />
                      <span>{d.label || `Microphone ${d.deviceId.slice(0, 8)}`}</span>
                    </label>
                  ))}
                  {micDevices.length === 0 && (
                    <small className="mic-device-empty">No microphones detected. Click Refresh or grant mic permission.</small>
                  )}
                  {micTestError && (
                    <small className="mic-device-error" role="alert">{micTestError}</small>
                  )}
                </div>
              </div>
            </section>
          )}

          {tab === 'voice' && (
            <section className="settings-section" style={{ borderBottom: 'none' }}>
              <p className="settings-section-title">Visualizer</p>

              <div className="settings-row">
                <div className="settings-row__label">
                  <span>Mode</span>
                  <small>Visual style for the audio visualizer</small>
                </div>
                <div className="font-size-group">
                  {VIZ_MODES.map(m => (
                    <button
                      key={m.value}
                      type="button"
                      className="font-size-btn"
                      data-active={settings.vizMode === m.value}
                      onClick={() => onChange({ vizMode: m.value })}
                      aria-pressed={settings.vizMode === m.value}
                      style={{ width: 'auto', minWidth: 56, padding: '0 10px', flex: '1 1 auto' }}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row__label">
                  <span>Color scheme</span>
                </div>
                <select
                  className="settings-select"
                  value={settings.vizColorScheme}
                  onChange={e => onChange({ vizColorScheme: e.target.value as Settings['vizColorScheme'] })}
                  aria-label="Visualizer color scheme"
                >
                  {VIZ_COLOR_SCHEMES.map(c => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>

              <div className="settings-row">
                <div className="settings-row__label">
                  <span>Band count</span>
                  <small>Number of frequency bands rendered</small>
                </div>
                <div className="font-size-group">
                  {([16, 24, 32, 48] as const).map(n => (
                    <button
                      key={n}
                      type="button"
                      className="font-size-btn"
                      data-active={settings.vizBarCount === n}
                      onClick={() => onChange({ vizBarCount: n })}
                      aria-pressed={settings.vizBarCount === n}
                      style={{ width: 36 }}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row__label">
                  <span>Peak markers</span>
                  <small>Show peak hold markers in Bars mode</small>
                </div>
                <Toggle active={settings.vizShowPeaks} onToggle={() => onChange({ vizShowPeaks: !settings.vizShowPeaks })} label="Toggle peak markers" />
              </div>
            </section>
          )}

          {/* ══ Global Tags ══ */}
          {tab === 'tags' && (
            <section className="settings-section" style={{ borderBottom: 'none' }}>
              <p className="settings-section-title">Global Tags Manager</p>
              <p className="settings-desc" style={{ marginBottom: 16, fontSize: 12, color: 'var(--ink-faint)', lineHeight: 1.5 }}>
                Create and manage tags that can be used consistently across all your diary entries and diaries.
              </p>
              
              <div className="settings-row" style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '8px', borderBottom: 'none' }}>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    className="welcome-input"
                    id="new-global-tag-input"
                    placeholder="New tag name (e.g. Travel, Family)"
                    style={{ flex: 1 }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const input = e.currentTarget;
                        const val = input.value.trim();
                        if (val && !settings.globalTags.includes(val)) {
                          onChange({ globalTags: [...settings.globalTags, val] });
                          input.value = '';
                        }
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="font-size-btn"
                    style={{ width: 'auto', padding: '0 16px', background: 'var(--accent)', color: 'var(--on-accent)', border: 'none' }}
                    onClick={() => {
                      const input = document.getElementById('new-global-tag-input') as HTMLInputElement;
                      const val = input?.value.trim();
                      if (val && !settings.globalTags.includes(val)) {
                        onChange({ globalTags: [...settings.globalTags, val] });
                        input.value = '';
                      }
                    }}
                  >
                    Add
                  </button>
                </div>
              </div>

              <div style={{ marginTop: 16 }}>
                <p className="eyebrow" style={{ marginBottom: 12 }}>Your Global Tags List</p>
                <div className="tag-chips" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {settings.globalTags.length > 0 ? (
                    settings.globalTags.map(tag => (
                      <span key={tag} className="tag-chip" style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 10px', fontSize: 13, background: 'var(--paper-lift)', border: '1px solid var(--border)', borderRadius: '16px' }}>
                        {tag}
                        <button
                          type="button"
                          className="tag-chip__remove"
                          onClick={() => onChange({ globalTags: settings.globalTags.filter(t => t !== tag) })}
                          aria-label={`Remove global tag ${tag}`}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontSize: '13px', color: 'var(--ink-faint)' }}
                        >
                          ×
                        </button>
                      </span>
                    ))
                  ) : (
                    <span style={{ fontSize: 12, color: 'var(--ink-faint)', fontStyle: 'italic' }}>No global tags created yet.</span>
                  )}
                </div>
              </div>
              <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
                <TagManager
                  globalTags={settings.globalTags}
                  onGlobalTagsChange={(tags) => onChange({ globalTags: tags })}
                />
              </div>
            </section>
          )}

          {/* ══ Stats ══ */}
          {tab === 'stats' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
              <ActivityHeatmap
                entries={written}
                onSelectDate={(date) => {
                  setSelectedDate(date);
                  onClose();
                }}
              />
            </div>
          )}

          {/* ══ Insights (0.7.5 N3, moved into Settings in 0.7.9) ══ */}
          {tab === 'insights' && (
            <InsightsPanel
              onSelectDate={(date) => {
                setSelectedDate(date);
                onClose();
              }}
            />
          )}

          {/* ══ Data & Backup ══ */}
          {tab === 'data' && (
            <>
              <section className="settings-section">
                <p className="settings-section-title">Export</p>
                <div className="settings-data-grid">
                  <button className="export-btn" type="button" onClick={() => reportExport(exportService.allAsMarkdown(written))}>
                    <FileText size={13} /> All entries (.md)
                  </button>
                  <button className="export-btn" type="button" onClick={() => reportExport(exportService.yearAsMarkdown(written, currentYear))}>
                    <FileText size={13} /> {currentYear} entries (.md)
                  </button>
                  <button className="export-btn" type="button" onClick={() => reportExport(exportService.bookmarkedAsMarkdown(written))}>
                    <Bookmark size={13} /> Bookmarked (.md)
                  </button>
                  <button className="export-btn" type="button" disabled={dataBusy} onClick={handleZipExport}>
                    <Archive size={13} /> Diary as ZIP (full)
                  </button>
                </div>
                {exportMsg && <p className="settings-msg">{exportMsg}</p>}

                <div style={{ marginTop: 12 }}>
                  <p style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-muted)', margin: '0 0 8px' }}>
                    Export by tag
                  </p>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    {allTags.length > 0 ? (
                      allTags.map(tag => (
                        <button
                          key={tag}
                          type="button"
                          className="tag-chip"
                          style={{ cursor: 'pointer' }}
                          onClick={() => { void exportTag(tag); }}
                          title={`Export entries tagged "${tag}"`}
                        >
                          {tag}
                        </button>
                      ))
                    ) : (
                      <span style={{ fontSize: 12, color: 'var(--ink-faint)' }}>No tags yet</span>
                    )}
                  </div>
                </div>

                <div style={{ marginTop: 14 }}>
                  <p style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-muted)', margin: '0 0 8px' }}>
                    Export date range
                  </p>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <input
                      type="date"
                      className="settings-select"
                      value={exportFrom}
                      onChange={e => setExportFrom(e.target.value)}
                      style={{ maxWidth: 'none', flex: 1 }}
                      aria-label="From date"
                    />
                    <span style={{ color: 'var(--ink-muted)', fontSize: 12 }}>to</span>
                    <input
                      type="date"
                      className="settings-select"
                      value={exportTo}
                      onChange={e => setExportTo(e.target.value)}
                      style={{ maxWidth: 'none', flex: 1 }}
                      aria-label="To date"
                    />
                    <select
                      className="settings-select"
                      value={exportFormat}
                      onChange={e => setExportFormat(e.target.value as 'md' | 'html')}
                      aria-label="Export format"
                      style={{ maxWidth: 110 }}
                    >
                      <option value="md">Markdown</option>
                      <option value="html">HTML</option>
                    </select>
                    <button
                      type="button"
                      className="export-btn"
                      onClick={() => { void exportRange(); }}
                      disabled={!exportFrom || !exportTo || dataBusy}
                    >
                      <Globe size={13} /> Export
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                    <Key size={13} color="var(--ink-muted)" />
                    <input
                      type="password"
                      className="settings-select"
                      placeholder="Optional export password"
                      value={exportPassword}
                      onChange={e => setExportPassword(e.target.value)}
                      style={{ maxWidth: 'none', flex: 1 }}
                      aria-label="Export password"
                      autoComplete="new-password"
                    />
                  </div>
                  {exportPassword && (
                    <p style={{ fontSize: 12, color: 'var(--warning, #b45309)', margin: '6px 0 0' }}>
                      HTML exports become self-decrypting pages (open in any browser, password required);
                      markdown is wrapped in an encrypted file. Forgotten password = unreadable export.
                    </p>
                  )}
                  <p style={{ fontSize: 12, color: 'var(--ink-faint)', margin: '6px 0 0' }}>
                    HTML exports follow your active theme and embed media, including pictures placed in the text.
                  </p>
                </div>
              </section>

              <section className="settings-section">
                <p className="settings-section-title">Backup &amp; Restore</p>
                <div className="settings-data-grid">
                  <button className="export-btn" type="button" disabled={dataBusy} onClick={handleFullBackup}>
                    <Archive size={13} /> Full backup (.json)
                  </button>
                  <button className="export-btn" type="button" disabled={dataBusy} onClick={() => fileRef.current?.click()}>
                    <Download size={13} /> Restore backup
                  </button>
                </div>
                <div style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Key size={13} color="var(--ink-muted)" />
                  <input
                    type="password"
                    className="settings-select"
                    placeholder="Optional backup passphrase"
                    value={backupPassphrase}
                    onChange={e => setBackupPassphrase(e.target.value)}
                    style={{ maxWidth: 'none', flex: 1 }}
                    aria-label="Backup passphrase"
                    autoComplete="new-password"
                  />
                </div>
                {backupPassphrase && (
                  <p style={{ fontSize: 12, color: 'var(--warning, #b45309)', margin: '6px 0 0' }}>
                    The backup will be encrypted (AES-256). If you forget this passphrase, the backup
                    CANNOT be recovered, there is no reset.
                  </p>
                )}
                <p style={{ fontSize: 12, color: 'var(--ink-faint)', margin: '8px 0 0' }}>
                  Backups include entries, voice notes, media and audio. Older backup files are also accepted.
                  A safety snapshot of the current diary is taken automatically before any restore.
                </p>
                <div style={{ marginTop: 12, padding: '10px 12px', background: 'var(--paper-lift)', border: '1px solid var(--border)', borderRadius: 8 }}>
                  <strong style={{ color: 'var(--accent-ink)', fontSize: 12 }}>Encryption in backups:</strong>
                  <ul style={{ margin: '6px 0 0 20px', padding: 0, fontSize: 11, lineHeight: 1.7, color: 'var(--ink-muted)' }}>
                    <li>With passphrase: AES-256-GCM encrypted backup (self-contained, portable)</li>
                    <li>Without passphrase: plaintext JSON (for migration/import compatibility)</li>
                    <li>Media & voice notes encrypted alongside entries</li>
                    <li>Diary password is NOT stored in backup, only the wrapped DEK</li>
                  </ul>
                </div>
                <input ref={fileRef} type="file" accept=".json,application/json,.html,.htm,.md,.markdown,.txt" style={{ display: 'none' }} onChange={handleRestoreFile} aria-label="Select backup or document file" />
                {pendingEncrypted && (
                  <div className="confirm-clear" style={{ marginTop: 10 }}>
                    <p>{restorePromptCopy(pendingEncryptedKind).message}</p>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                      <input
                        type="password"
                        className="settings-select"
                        placeholder={restorePromptCopy(pendingEncryptedKind).placeholder}
                        value={restorePassphrase}
                        onChange={e => setRestorePassphrase(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') unlockEncryptedRestore(); }}
                        style={{ maxWidth: 'none', flex: 1 }}
                        aria-label="Restore passphrase"
                        autoFocus
                      />
                      <button className="export-btn" type="button" disabled={dataBusy || !restorePassphrase} onClick={unlockEncryptedRestore}>
                        {dataBusy ? 'Decrypting…' : 'Unlock'}
                      </button>
                      <button className="export-btn" type="button" disabled={dataBusy} onClick={() => { setPendingEncrypted(null); setRestorePassphrase(''); }}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
                {pendingRestore && (
                  <div className="confirm-clear" style={{ marginTop: 10 }}>
                    <p>
                      Backup contains {pendingRestore.entries.length} {pendingRestore.entries.length === 1 ? 'entry' : 'entries'},{' '}
                      {pendingRestore.audioNotes.length} voice notes and {pendingRestore.media.length} media items
                      {' '}({pendingRestore.sourceInfo}). How should it be applied to “{diaryName}”?
                    </p>
                    <div className="confirm-clear__actions">
                      <button className="export-btn" type="button" disabled={dataBusy} onClick={() => applyRestore('merge')}>
                        Merge (keep newer)
                      </button>
                      <button className="danger-btn" type="button" disabled={dataBusy} onClick={() => applyRestore('replace')}>
                        Replace everything
                      </button>
                      <button className="export-btn" type="button" disabled={dataBusy} onClick={() => setPendingRestore(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
                {restoreMsg && <p className="settings-msg">{restoreMsg}</p>}

                <div style={{ marginTop: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <p style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-muted)', margin: 0 }}>
                      Safety snapshots
                    </p>
                    <button className="export-btn" type="button" onClick={refreshSnapshots} style={{ fontSize: 11 }}>
                      Refresh
                    </button>
                  </div>
                  {snapshots.length > 0 && (
                    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {snapshots.map(snap => (
                        <div key={snap.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ink-muted)' }}>
                          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {new Date(snap.createdAt).toLocaleString()} · {snap.reason}
                          </span>
                          <button className="export-btn" type="button" disabled={dataBusy} onClick={() => loadSnapshot(snap)} style={{ fontSize: 11 }}>
                            Revert to this
                          </button>
                          <button
                            className="icon-button subtle"
                            type="button"
                            disabled={dataBusy}
                            onClick={() => { void snapshotStorage.delete(snap.id).then(refreshSnapshots); }}
                            title="Delete snapshot"
                            aria-label="Delete snapshot"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {snapshots.length === 0 && (
                    <p style={{ fontSize: 12, color: 'var(--ink-faint)', margin: '8px 0 0', fontStyle: 'italic' }}>
                      No snapshots yet. One is saved automatically before each restore, tag rename, or merge, so those actions are reversible.
                    </p>
                  )}
                </div>

                <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
                  <div className="settings-row">
                    <div className="settings-row__label">
                      <span>Automatic backups</span>
                      <small>Backs up every diary to a folder on a schedule; missed runs are caught up at launch</small>
                    </div>
                    <Toggle
                      active={autoBackup.enabled}
                      onToggle={() => patchAutoBackup({ enabled: !autoBackup.enabled })}
                      label="Toggle automatic backups"
                    />
                  </div>
                  {autoBackup.enabled && (
                    <>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
                        <select
                          className="settings-select"
                          value={autoBackup.frequency}
                          onChange={e => patchAutoBackup({ frequency: e.target.value as AutoBackupConfig['frequency'] })}
                          aria-label="Backup frequency"
                        >
                          <option value="daily">Daily</option>
                          <option value="weekly">Weekly</option>
                        </select>
                        <select
                          className="settings-select"
                          value={autoBackup.keepLast}
                          onChange={e => patchAutoBackup({ keepLast: Number(e.target.value) })}
                          aria-label="Backups to keep"
                        >
                          {[3, 5, 10, 20].map(n => <option key={n} value={n}>Keep last {n}</option>)}
                        </select>
                        <button className="export-btn" type="button" onClick={handlePickBackupFolder}>
                          <Archive size={13} /> {autoBackup.dir ? 'Change folder' : 'Choose folder'}
                        </button>
                        <button className="export-btn" type="button" disabled={dataBusy || !autoBackup.dir} onClick={handleBackupNow}>
                          Back up now
                        </button>
                      </div>
                      <p style={{ fontSize: 12, color: 'var(--ink-faint)', margin: '6px 0 0', wordBreak: 'break-all' }}>
                        {autoBackup.dir ? `Folder: ${autoBackup.dir}` : 'No folder chosen yet, automatic backups are paused until one is set.'}
                        {autoBackup.lastRunAt ? ` · Last run ${new Date(autoBackup.lastRunAt).toLocaleString()}` : ''}
                      </p>
                      {autoBackup.dir && (
                        <p style={{ fontSize: 12, color: 'var(--ink-faint)', margin: '2px 0 0' }}>
                          {backupScheduleLabel(autoBackup.lastRunAt, autoBackup.frequency)}
                        </p>
                      )}
                    </>
                  )}
                  {autoBackupMsg && <p className="settings-msg">{autoBackupMsg}</p>}
                </div>
              </section>

              <section className="settings-section">
                <StorageHealth />
              </section>

              <section className="settings-section">
                <VideoStoragePanel />
              </section>

              <section className="settings-section" style={{ borderBottom: 'none' }}>
                <p className="settings-section-title">Danger Zone</p>
                <div className="settings-danger-zone">
                  {!confirmClear ? (
                    <button className="danger-btn" type="button" onClick={() => setConfirmClear(true)}>
                      <Trash2 size={13} /> Clear all data in this diary
                    </button>
                  ) : (
                    <div className="confirm-clear">
                      <p>Delete all {written.length} {written.length === 1 ? 'entry' : 'entries'} and recordings? Cannot be undone.</p>
                      <div className="confirm-clear__actions">
                        <button className="danger-btn" type="button" disabled={dataBusy} onClick={clearAll}>
                          {dataBusy ? 'Deleting…' : 'Yes, delete everything'}
                        </button>
                        <button className="export-btn" type="button" disabled={dataBusy} onClick={() => setConfirmClear(false)}>Cancel</button>
                      </div>
                    </div>
                  )}
                </div>
              </section>
            </>
          )}

{/* ══ About ══ */}
          {tab === 'security' && (
            <>
              <section className="settings-section">
                <p className="settings-section-title">Encryption</p>

                <button
                  type="button"
                  className="explainer"
                  aria-expanded={cryptoOpen}
                  onClick={() => setCryptoOpen(v => !v)}
                >
                  {hasPassword
                    ? <ShieldCheck size={20} className="explainer__icon" aria-hidden="true" />
                    : <ShieldOff size={20} className="explainer__icon" aria-hidden="true" />}
                  <span className="explainer__text">
                    <strong>{hasPassword ? 'Your diary is encrypted on this device' : 'This diary is not encrypted'}</strong>
                    <small>{hasPassword
                      ? 'Only your password can open it. Here is how that works.'
                      : 'It has no password. Set one and it will be. Here is how that works.'}</small>
                  </span>
                  <ChevronDown size={16} className="explainer__chevron" aria-hidden="true" />
                </button>

                {cryptoOpen && (
                  <div className="explainer__body">
                    <ul>
                      <li>
                        Your pages are scrambled with AES-256, the same
                        standard banks and password managers use. Entries, tags,
                        images and voice notes are all covered.
                      </li>
                      <li>
                        Your password is never stored. It is put through 310,000
                        rounds of PBKDF2 to derive a key, which makes guessing
                        attempts slow and expensive.
                      </li>
                      <li>
                        That key only unwraps a second key, which is what actually
                        opens the diary. It lives in memory while the diary is
                        unlocked and is wiped when you lock it or close the app.
                      </li>
                      <li>
                        Because of that, changing your password is instant. Nothing
                        has to be re-encrypted.
                      </li>
                      <li>
                        Forgot it? Your recovery key or security questions can set a
                        new one without losing anything.
                      </li>
                    </ul>
                    <p className="explainer__note">
                      This covers diaries that have a password. A diary without one
                      is stored as ordinary text on your device.
                    </p>
                  </div>
                )}

                {/* v0.8.9 - the half a password never used to cover: the words.
                    Above the video panel because entry text is what a user means
                    when they say they locked their diary. */}
                <EntryEncryptionPanel />

                <VideoEncryptionPanel />

                {/* v0.8.9 - where each category of data lives, and whether it is
                    encrypted. Deliberately adjacent to the encryption story:
                    the explainer above says what the password covers, and this
                    panel says — for this diary, today — what it does not. */}
                <DataStoragePanel />

                {/* v0.8.5 - where a planner reminder may appear. All three on
                    by default, which is what the app did before they existed. */}
                <p className="settings-section-title">Reminders</p>
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Show reminders in the app</span>
                    <small>A card in the corner while you are here, with done and snooze on it</small>
                  </div>
                  <Toggle active={settings.notifyToasts} onToggle={() => onChange({ notifyToasts: !settings.notifyToasts })} label="Toggle in-app reminders" />
                </div>
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Show reminders in Windows</span>
                    <small>Only while the app is not the window you are looking at</small>
                  </div>
                  <Toggle active={settings.notifyNative} onToggle={() => onChange({ notifyNative: !settings.notifyNative })} label="Toggle system reminders" />
                </div>
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Chime</span>
                    <small>Two notes when a reminder is due</small>
                  </div>
                  <Toggle active={settings.notifyChime} onToggle={() => onChange({ notifyChime: !settings.notifyChime })} label="Toggle reminder chime" />
                </div>
                {!settings.notifyToasts && !settings.notifyNative && (
                  <p className="settings-note">
                    Both are off, so reminders will fire quietly. You will still find them under
                    Reminders in the sidebar.
                  </p>
                )}

                <p className="settings-section-title">Privacy & Locking</p>
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Lock when the window loses focus</span>
                    <small>Password-protected diaries lock the moment you switch away from the app</small>
                  </div>
                  <Toggle active={settings.lockOnBlur} onToggle={() => onChange({ lockOnBlur: !settings.lockOnBlur })} label="Toggle lock on blur" />
                </div>
                {/* v0.8.9 - the close button, and what it does to your keys.
                    Together on purpose: they are one question with two halves,
                    and separating them hides the fact that the first makes the
                    second matter. */}
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>When you close the window</span>
                    <small>
                      {settings.closeAction === 'tray'
                        ? 'The app keeps running in the system tray, so reminders can still reach you. Click the tray icon to bring it back.'
                        : 'The app quits. Reminders cannot reach you while it is closed.'}
                    </small>
                  </div>
                  <select
                    className="settings-select"
                    aria-label="What closing the window does"
                    value={settings.closeAction}
                    onChange={e => onChange({ closeAction: e.target.value as 'quit' | 'tray' })}
                  >
                    <option value="quit">Quit the app</option>
                    <option value="tray">Keep running in the tray</option>
                  </select>
                </div>
                {settings.closeAction === 'tray' && (
                  <div className="settings-row">
                    <div className="settings-row__label">
                      <span>Lock when it hides to the tray</span>
                      <small>
                        {settings.lockOnHide
                          ? 'Password-protected diaries lock, the same as closing the app used to do.'
                          : 'Off. An unlocked diary stays open in the tray, readable by anyone who clicks the icon.'}
                      </small>
                    </div>
                    <Toggle
                      active={settings.lockOnHide}
                      onToggle={() => onChange({ lockOnHide: !settings.lockOnHide })}
                      label="Toggle lock when hiding to tray"
                    />
                  </div>
                )}
                <div className="settings-row">
                  <div className="settings-row__label">
                    <span>Auto-lock when idle</span>
                    <small>Lock protected diaries after a period of no activity</small>
                  </div>
                  <select
                    className="settings-select"
                    value={settings.autoLockMinutes}
                    onChange={e => onChange({ autoLockMinutes: Number(e.target.value) })}
                    aria-label="Auto-lock after idle minutes"
                  >
                    <option value={0}>Off</option>
                    <option value={1}>1 minute</option>
                    <option value={5}>5 minutes</option>
                    <option value={15}>15 minutes</option>
                    <option value={30}>30 minutes</option>
                  </select>
                </div>
                <p style={{ fontSize: 12, color: 'var(--ink-faint)', margin: '8px 0 0' }}>
                  Applies to diaries with a password. You can also lock instantly with the lock button in the entry header.
                </p>
              </section>
            </>
          )}

          {tab === 'api' && (
            <>
              <section className="settings-section">
                <p className="settings-section-title">API Models, cloud engines</p>
                <p style={{ fontSize: 12, lineHeight: 1.6, color: 'var(--ink-muted)', margin: '0 0 14px' }}>
                  Run mainstream text-to-speech and transcription models from cloud providers.
                  Unlike the local engines, API requests send your text or audio off this device
                  to the provider you choose. Everything here is strictly opt-in: nothing runs,
                  and no key is stored, until you add one yourself.
                </p>
                <div style={{
                  padding: '10px 12px',
                  border: '1px solid color-mix(in srgb, var(--accent) 35%, transparent)',
                  borderRadius: 7,
                  background: 'var(--paper-lift)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}>
                  <strong style={{ fontSize: 11.5, color: 'var(--accent-ink)' }}>Coming in a future release</strong>
                  <small className="settings-note" style={{ margin: 0 }}>
                    Planned: provider selection (OpenAI, ElevenLabs, Groq, and similar), secure
                    key storage outside diary storage, per-engine model pickers for TTS and
                    transcription, a connection test button, usage/cost limits, and explicit
                    privacy warnings before any request leaves the device.
                  </small>
                </div>
              </section>
              <section className="settings-section" style={{ borderBottom: 'none' }}>
                <p className="settings-section-title">What will leave your device</p>
                <ul style={{ margin: '0 0 0 18px', padding: 0, fontSize: 11, lineHeight: 1.7, color: 'var(--ink-muted)' }}>
                  <li>Text-to-speech: the exact text you ask it to read</li>
                  <li>Transcription: the recorded audio of a voice note</li>
                  <li>Never: diary entries, media, tags, or any other stored data</li>
                </ul>
                <p className="settings-note">
                  Local engines (Kokoro, Kitten, Whisper) remain fully offline and are
                  unaffected by anything on this tab.
                </p>
              </section>
            </>
          )}

          {tab === 'about' && (
            <>
            <section className="settings-section">
              <p className="settings-section-title">Labs, experiments</p>
              <div className="settings-row">
                <div className="settings-row__label">
                  <span>Video entries</span>
                  <small>
                    Record a camera video as a diary entry (experimental, Windows-first).
                    Adds a Record video button to the entry header.
                  </small>
                </div>
                <Toggle
                  active={settings.labsVideoEntries}
                  onToggle={() => onChange({ labsVideoEntries: !settings.labsVideoEntries })}
                  label="Toggle video entries experiment"
                />
              </div>
            </section>
            <section className="settings-section" style={{ borderBottom: 'none' }}>
              <p className="settings-about-name">Anamnesis</p>
              <p className="settings-about-sub">Zemo's Diary Project</p>
              <button
                type="button"
                className="settings-about-version settings-about-version--btn"
                onClick={() => setChangelogOpen(o => !o)}
                aria-expanded={changelogOpen}
              >
                Version {displayVersion()} · {changelogOpen ? 'hide changelog' : "what's new?"}
              </button>
              {changelogOpen && (
                <div className="changelog">
                  {groupedChangelog().map((group, gi) => (
                    <details key={group.series} className="changelog__series" open={gi === 0}>
                      <summary className="changelog__series-summary">
                        <span className="changelog__vnum">{group.series}.x</span>
                        {group.title && <span className="changelog__series-title">- {group.title}</span>}
                        <span className="changelog__series-count">
                          {group.entries.length} {group.entries.length === 1 ? 'release' : 'releases'}
                        </span>
                      </summary>
                      {group.entries.map((entry, i) => (
                        <details key={entry.version} className="changelog__version" open={gi === 0 && i === 0}>
                          <summary className="changelog__summary">
                            <span className="changelog__vnum">{entry.version}</span>
                            {entry.inDevelopment && <span className="changelog__dev">in development</span>}
                          </summary>
                          {([['Added', entry.added], ['Changed', entry.changed], ['Fixed', entry.fixed], ['Removed', entry.removed]] as const)
                            .filter(([, items]) => items && items.length > 0)
                            .map(([label, items]) => (
                              <div key={label} className="changelog__group">
                                <span className={`changelog__label changelog__label--${label.toLowerCase()}`}>{label}</span>
                                <ul className="changelog__list">
                                  {items!.map(item => <li key={item}>{item}</li>)}
                                </ul>
                              </div>
                            ))}
                        </details>
                      ))}
                    </details>
                  ))}
                </div>
              )}
              <UpdateCheck />
              <div className="settings-about-links">
                <button type="button" className="settings-about-link" onClick={() => void openOutside(REPO_URL)}>Source code</button>
                <button type="button" className="settings-about-link" onClick={() => void openOutside(`${REPO_URL}/issues/new/choose`)}>Report a problem</button>
                {SUPPORT_URL && (
                  <button type="button" className="settings-about-link" onClick={() => void openOutside(SUPPORT_URL)}>Buy me a coffee</button>
                )}
              </div>
              <p className="settings-about-note">
                All entries and recordings are stored locally on your device.
                No cloud. No account. No tracking. Your memories belong to you.
              </p>
              <div style={{ marginTop: 20, borderTop: '1px solid var(--border)', paddingTop: 16, fontSize: 12, color: 'var(--ink-faint)', lineHeight: 1.7 }}>
                <p style={{ margin: '0 0 6px' }}>
                  <strong style={{ color: 'var(--ink-muted)' }}>Anamnesis</strong> (ἀνάμνησις), from Greek, meaning "recollection" or
                  "reminiscence". The act of recalling things past.
                </p>
                <p style={{ margin: 0 }}>Built with Tauri · React · TypeScript</p>
              </div>
            </section>
            </>
          )}

        </div>
      </div>
    </div>
  );
}
