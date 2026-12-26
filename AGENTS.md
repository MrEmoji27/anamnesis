# AGENTS.md

Read this first. Look things up in the map before you grep.
When you learn where something lives, add one line to the map.

## 1. What this is

- Anamnesis. A private diary for the desktop. Text, voice notes, pictures, video.
- Tauri 2 shell (Rust, `src-tauri/`) around a React 19 + TypeScript + Vite app (`src/`).
- Everything is local. SQLite for entries, IndexedDB for media, localStorage for settings. No server.
- One diary page per day. Many diaries. A diary can have a password, which seals its words and media.
- Windows is the main target (NSIS installer). Linux builds in Docker.

## 2. Rules

Product
- Local first. The app goes online for two things: model downloads from Hugging Face, and the update check, which asks GitHub only when its button is pressed (see the CSP in `src-tauri/tauri.conf.json`).
- Only today's page is editable, unless the setting `allowEditPastEntries` is on. The store enforces it (`upsertEntry` in `src/hooks/useChronicleStore.ts`), not just the UI.
- Never change `identifier` (`com.mydd.diary`) in `src-tauri/tauri.conf.json`. It is the key to every user's data folder.
- Do not claim more privacy than the code gives. `DataStoragePanel.tsx` and `README.md` say what stays readable. Keep them true.
- UI copy: plain words, short, sentence case, no em dashes, no file names.

Code
- TypeScript strict, `noUnusedLocals` is on. An orphan import breaks the build.
- SQLite writes are single self-contained statements. No manual BEGIN/COMMIT. The plugin uses a connection pool (see the note above `getDb` in `src/services/db.ts`).
- Migrations are forward-only. Add a new version at the end of `MIGRATIONS`. Never edit an old one.
- Pure logic goes in a small service file with a test beside it. IO stays in thin files (`db.ts`, `mediaStorage.ts`, `videoStore.ts`).
- One module owns each table: `todoService.ts` for todos, `expenseService.ts` for expenses, `names.ts` for names. Go through it.
- API keys go through `src/services/apiKeys.ts` only. Settings never hold credentials (`stripCredentialFields`).
- Hooks go above any early `return null` in a component. `src/components/hookOrder.test.ts` checks it.
- Heavy work goes in a Worker (search, transcription, TTS). `three` stays behind a dynamic import.
- Every localStorage key in `src/services/` must be in `STORAGE_KEYS` (`src/components/DataStoragePanel.tsx`).
- Every key of `Settings` must be in `LOOK_FIELDS` or `NOT_A_LOOK` (`src/services/looks.ts`).

Tests
- Unit tests sit beside the file: `x.ts` and `x.test.ts`. Vitest, node environment by default.
- A DOM test starts with `// @vitest-environment jsdom`. React Testing Library tests call `afterEach(cleanup)`.
- A new check must be seen failing once. Break the thing it watches, confirm red, then trust green.
- Green gates are not the same as correct. Look at the screen for visual changes.

Commits
- Conventional style with a scope: `feat(names): ...`, `fix(editor): ...`, `docs(readme): ...`, `test(links): ...`, `perf(background): ...`, `refactor(...)`, `chore(release): 0.9.0`.
- The subject is a plain sentence about what the user gets, lower case, no period. Example: `fix(names): a resting pointer no longer picks the @ menu row`.
- The body says why, in a few wrapped lines.
- Use `git commit -F -` with a quoted heredoc. `-m` with backticks eats words.

## 3. Commands

Shell is PowerShell. Run from the repo root.

| Job | Command |
|---|---|
| Install | `npm install` |
| Type check | `npx tsc --noEmit` |
| Unit tests | `npm test` |
| One test file | `npx vitest run src/services/names.test.ts` |
| Watch tests | `npm run test:watch` |
| Web dev server | `npm run dev` (Vite on `http://127.0.0.1:5173`) |
| Desktop dev window | `npm run desktop` |
| Web build | `npm run build` (tsc, then Vite, into `dist/`) |
| E2E setup, once | `npx playwright install chromium` |
| E2E | `npm run test:e2e` |
| E2E on Edge | `$env:PLAYWRIGHT_CHANNEL = 'msedge'; npx playwright test e2e/names.spec.ts` |
| Rust tests | `cd src-tauri; cargo test --lib` |
| Fit check | `npm run test:fit -- --url http://127.0.0.1:5173` |
| Reach check | `npm run build; npm run test:reach` |
| Speech check | `npm run build; npm run preview -- --port 4173`, then `npm run test:speech` |
| Theme contrast | `npm run test:themes -- --url http://127.0.0.1:5173` (about seven minutes) |
| Reader perf | `npm run test:reader-perf -- --url http://127.0.0.1:5173` |
| Release installer | `npm run desktop:build` |
| Alpha installer | `npm run desktop:build:alpha` |
| Linux bundles | `npm run build:linux` (Docker, output in `dist-linux/`) |
| Linux alpha | `npm run build:linux:alpha` |
| macOS (on a Mac only) | `npm run build:mac` |

There is no linter. `npx tsc --noEmit` is the lint.

Build facts
- Installers land in `src-tauri/target/release/bundle/nsis`.
- `scripts/build.cjs` writes the version into `package.json`, `src-tauri/tauri.conf.json` and `src/version.ts`, then runs `npx tauri build`.
- An alpha build only stamps `-alpha` on the version. Nothing else differs.

Release, in order
1. Bump `version` in `package.json`. The build script copies it to the other two files. The number already in the file is not proof it is new: check what went out.
2. Put the new version at the top of `CHANGELOG` in `src/services/changelog.ts`.
3. `npx tsc --noEmit`, `npm test`, `npm run test:e2e`.
4. `npm run desktop:build`.
5. Commit as `chore(release): x.y.z`.

Test hooks and env vars
- `PLAYWRIGHT_CHANNEL`: browser channel for `e2e/day-links.spec.ts`, `e2e/names.spec.ts`, `e2e/composition-media.spec.ts`. Use `msedge` when Chromium is not installed.
- `ALPHA=1`: the Docker switch for a Linux alpha (`scripts/linux-bundle.sh`).
- `window.__TAURI_INTERNALS__`: how the code tells desktop from browser. Absent in the browser, so storage falls back to localStorage.
- `setDisplayPeriodForTest` and `resetTypingWatch` in `src/services/frameLoop.ts`: test seams for the frame loop.
- `src/test/setup.ts`: gives every unit test a working `localStorage`.
- The harness scripts take `--url`. `scripts/fit-check.mjs` also takes `--quick`.

## 4. Map

A test named `x.test.ts` lives beside `x.ts` and is not listed. Tests with no twin are listed at the end.

### Root

- `package.json`: scripts and dependencies. The build rewrites `version`.
- `vite.config.ts`: Vite and Vitest config. COOP/COEP headers, the `editor` chunk, test setup file.
- `playwright.config.ts`: e2e config. 30s timeout, base URL `http://localhost:5173`, reuses a running dev server.
- `tsconfig.json`: strict TypeScript.
- `index.html`: Vite entry page.
- `Dockerfile.linux-build`, `.dockerignore`: the Linux build container.
- `README.md`: what it is, for people. `docs/BUILDING.md`: build, release, where data lives. `THIRD_PARTY_NOTICES.md`: licenses of what ships.
- `docs/img/*.avif`: the README pictures. Each moving one has a `-still` twin for people who turn motion off. The diary in them is invented. Never photograph a real one.
- `/ort/`: the one ONNX runtime Whisper, Kokoro and Kitten share. Not in git: `ortRuntime` in `vite.config.ts` serves it from `node_modules/onnxruntime-web`. `overrides` in `package.json` keeps it to one version, and the alias in `vite.config.ts` keeps it to one build of that version (`asyncify`, the one transformers.js 4 loads).

- `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`: for people. `.github/`: issue forms, `FUNDING.yml` (the Sponsor button; the app has its own link in `projectLinks.ts`), `workflows/ci.yml` (build, tests, e2e on Linux, Rust on Windows), Dependabot.

### scripts/

- `build.cjs`: version rewrite, then `tauri build`. Keeps the builder's home path out of the program (`--remap-path-prefix`). `--alpha` adds `-alpha`. Other flags pass through.
- `linux-bundle.sh`: runs inside the Docker image, copies bundles out with clear names.
- `fit-check.mjs`: every surface at many viewports, finds overflow. Seeds state on purpose.
- `reach-check.mjs`: finds controls you cannot scroll to. Default URL is the preview server on 4173, so `dist/`. Takes `--url` too.
- `speech-check.mjs`: every voice speaks, a transcription model listens, for real. Fails on any host but Hugging Face. Runs on `dist/`. `--all` runs every transcription model.
- `theme-audit.mjs`: contrast for every theme and look.
- `reader-perf.mjs`: scroll cost of the reader over a blurred wallpaper.
- `perf-baseline.mjs`: load and search timings for a diary of N entries.

### src-tauri/

- `tauri.conf.json`: product name, identifier, CSP, bundle targets. The build rewrites `version`.
- `Cargo.toml`: Rust deps. `winreg` is Windows only.
- `capabilities/default.json`: what the window may call.
- `hooks.nsh`: installer asks about local Whisper, writes `whisper_config.json`. The answer picks the engine on the first run only (`verifyWhisper` in `App.tsx`).
- `build.rs`, `src/main.rs`: boilerplate. `main.rs` calls `mydd_lib::run`.
- `src/lib.rs` (about 720 lines): every Tauri command. Regions:
  - `check_whisper_support`: reads the installer's answer about local Whisper.
  - `validate_backup_filename`, `allow_background_path`: path guards.
  - `list_system_fonts`: Windows font registry read, stub elsewhere. Tests in `system_font_tests`.
  - `backup_write`, `backup_list`, `backup_delete`: scheduled backup files.
  - `validate_diary_id`, `validate_video_filename`, `validate_copy_filename`, `video_dir_path`, `VideoFileInfo`: video path rules.
  - `video_dir`, `video_write`, `video_read`, `video_list`, `video_delete`, `video_rename`, `video_delete_dir`, `video_copy_out`, `video_delete_copy`: video files on disk.
  - `Renderer`, `decide_renderer`, `library_on_path`, `render_marker`, `soften_webkit_rendering`: Linux GL fallback.
  - `TRAY_OPEN_ID`, `TRAY_QUIT_ID`, `show_main_window`, `run`: tray, the single-instance guard, plugins, the `generate_handler!` list.
  - `render_tests`, `video_path_tests`, `tray_tests`: Rust tests.

### src/ top level

- `main.tsx`: mounts `App` inside `AppErrorBoundary`.
- `version.ts`: `APP_VERSION` (rewritten by the build), `platformTag`, `displayVersion`.
- `styles.css` (about 10,000 lines): all CSS. Regions by banner comment, in order:
  - `CLASSIC THEMES`, `DARK THEMES`, `LIGHT THEMES`, `EXTRA THEMES`, `v0.8.5 - eleven more`: theme tokens.
  - `SURFACE TRANSPARENCY`, `BACKGROUND LAYER`, `SCREENSAVER`: glass, wallpaper, screensaver.
  - `BASE`, `SHELL`, `SIDEBAR`, `WORKSPACE`, `AUDIO PANE`, `ON THIS DAY`, `VOICE FOCUS MODE`: the main layout.
  - `SETTINGS MODAL`, `DIARY MANAGER`, `PASSWORD MODAL`, `RESPONSIVE`: modals.
  - `MEDIA BOARD`, `ENTRY CANVAS STYLES`, `MEDIA SHELF`, `MEDIA ROW + MANAGER`, `PAGE CONTROLS + PAGED READER`: media and reading.
  - `WELCOME ONBOARDING MODAL`, `ZEN/FOCUS MODE`, `Reading mode`, `PREMIUM FORMATTING TOOLBAR`, `MODE SWITCHER`.
  - Editor pieces: `Selection bubble toolbar`, `slash menu`, `block handles`, `callout + toggle blocks`, `find & replace bar`.
  - `Expense tracker`, `Insights panel`, `Video entries`, `In-app changelog`.
  - `FLUID SCALE`, `FLUID SIZING`, `BOOT SPLASH`, `FIT RULES`, `ANIMATED WALLPAPERS`, `SLIDERS`, `NO STACKED PANES`, `READABLE SECONDARY TEXT`.
  - `v0.8.4 LOOKS`, `v0.8.5 CALENDAR`, `SEARCH`, `REMINDER TOASTS`, `REMINDER HISTORY`, `OUTLINE`, `DAILY GOAL`, `CODE HIGHLIGHTING`, `FOOTNOTES`.
  - `Entry encryption pass (0.8.9)`, the 0.8.9 wallpaper blocks, then `v0.9.0 Day links`, `Name mentions`, `Mentioned on`, `Day preview`, `Name page`, `People & places`, `Reminders`.
  - New CSS goes at the bottom under a banner with the version.
- `App.tsx` (about 1,430 lines): the one `App` component. Regions, in order:
  - Store selectors and state. `activeDiary`.
  - Boot effects: bootstrap on mount, wallpaper (`applyBackground`), splash, `initScrollFade`, `initRangeFill`, screensaver.
  - Housekeeping effects: recurring expenses, video startup (`runVideoStartup`), auto backup, flush on window close, Whisper check.
  - Read aloud: `speakWithSystemVoice`, `toggleTTS`.
  - `flipFullscreen`, `updateSettings`, `setMode`, `toggleEditorCollapse`, `toggleAudioCollapse`.
  - `handleThemeChange`, `applyLookFor`, `handleDiarySwitch`.
  - Locking: `handlePasswordSubmit`, `lockDiary`, `handleInPlaceUnlock`, auto-lock on blur and on idle.
  - Derived data: `selectedEntry`, `entryDates`, `audioNoteDates`, `dayWeights`, `activeYears`, `reminderDays`, `canEditSelectedDate`.
  - `openDate`, `onOpenDayRequest` and `onOpenNameRequest` subscribers, `shiftMonth`, mode shortcuts.
  - Early returns (load error, lock screen), then the JSX: sidebar, editor pane, audio pane, modals, `ReminderToasts`.
- `vendor.d.ts`, `vite-env.d.ts`, `types/onnxruntime-web.d.ts`: type declarations only.
- `types/index.ts`: the data shapes. `Entry`, `AudioNote`, `MediaItem`, `Diary`, `Todo` (`TodoKind` includes `'reminder'`), `Expense`, `ExpenseBudget`, `RecurringExpense`, `DiaryName`, `StorageSnapshot`.
- `test/setup.ts`: storage shim for Vitest.
- `assets/lottie/*.json`: the small animations `LottieCue` plays.

### src/hooks/

- `useChronicleStore.ts`: the Zustand store. Entries, audio notes, selected date, tags. Debounced save (`SAVE_DEBOUNCE_MS`), `flushEntrySave`, `safetyNetFlushTick`, `storageBackend`.
- `useWrittenEntries.ts`: the entries to count and show. `state.entries` is every row, blank ones too; use that one for backups and deleting.
- `useDiaryTodos.ts`: one diary's todos, kept current.
- `useDialogChrome.ts`: shared modal behaviour for Planner and Expenses.
- `usePeek.ts`: hold a key to peek through the glass.
- `useScreensaver.ts`: idle timer for the screensaver.

### src/database/

- `migrations.ts`: `MIGRATIONS` (now at version 12), `SCHEMA_VERSION`, `runMigrations`.
- `sealSql.ts`: the SQL that seals and unseals entry and note rows.

### src/document/ (pure, no DOM unless said)

- `htmlContent.ts`: markdown to HTML and back, `htmlToText`, media embed tags, `sniffFormat`.
- `model.ts`: the old block document model and its legacy projection.
- `linkIndex.ts`: backlinks and name usage, worked out in memory. `backlinksFor`, `dayPreview`, `nameUsage`, `mentionDays`.
- `dayLinkEvents.ts`: the app-wide "open this day" and "open this name" requests. `requestOpenDay`, `onOpenDayRequest`, `requestOpenName`, `onOpenNameRequest`, `withCurrentNames`.
- `dateQuery.ts`: text typed after `@` turned into a day. `parseDateQuery`.
- `compositionMedia.ts`: where a new image goes and how wide. `renderCompositionMedia.ts`: the same for the reader.
- `outline.ts`: headings of an entry. `paste.ts`: `looksLikeMarkdown`.
- `findReplace.ts`: match counting. `codeHighlight.ts`, `highlightHtml.ts`: code block colours.
- `mediaMarkers.ts`, `colorMarkers.ts`: legacy inline markers.

### src/services/ storage and data

- `db.ts` (about 1,160 lines): all SQLite access. Regions:
  - `getDb`, `keyFor`: connection and the diary's key.
  - `loadSnapshot`, `countUnsealed`, `countSealed`: reads.
  - `sqlSealPort`, `sqlUnsealPort`, `runDecryptPass`, `runEncryptPass`: SQL under the encryption pass.
  - `entryParams`, `noteParams`, `writeEntryRows`, `writeNoteRows`, `writeEntriesFull`, `writeNotesFull`: low-level writers.
  - `PendingOps`, `drainAll`, `kickDrain`, `flushWrites`, `checkpointWal`: the write queue.
  - `StorageDiagnostics`, `getStorageDiagnostics`, `countAllEntries`, `diaryIdForEntry`, `entryIdsForDiary`: diagnostics and lookups.
  - `getLastWrite`, `verifyEntryWriteBack`: read back after write.
  - `saveEntry`, `saveEntries`, `saveAudioNote`, `saveAudioNotes`, `deleteAudioNote`: public write API.
  - `upsertDiary`, `deleteDiary`, `ensureDiaryListBackup`: the diary list mirror.
  - `loadTodos`, `upsertTodos`, `deleteTodo`, `loadDueReminders`, `loadNextReminderTime`: todos.
  - `loadExpenses`, `upsertExpenses`, `loadExpenseBudgets`, `loadRecurringExpenses` and friends: expenses.
  - `loadNames`, `upsertNames`, `deleteNames`: the `diary_name` table.
  - `migrateFromLocalStorage`: one-time import.
- `storage.ts`: `createStorage`. Picks SQLite on desktop, localStorage in the browser.
- `mediaStorage.ts` (about 880 lines): IndexedDB (`anamnesis-media`). Regions:
  - `openDB`, `tx`, `hydrateForDisplay`, `toPortable`: plumbing.
  - `mediaStorage`: pictures and clips per entry, orphan sweep, `decryptInPlace`.
  - `audioStorage`: voice note blobs.
  - `FontRecord`, `fontStorage`: imported fonts.
  - `BackgroundRecord`, `backgroundStorage`: wallpapers.
  - `DiarySnapshot`, `snapshotStorage`: safety snapshots before a restore.
- `diaryService.ts`: the diary list, passwords, recovery keys, active diary. Key `anamnesis.diaries`.
- `entryContent.ts`: `entryHtml`, word count, old entry to HTML.
- `blankEntries.ts`: which days have something on them. `isBlankRow`, `writtenEntries`.
- `backup.ts`: full backup format v4. Build, serialize, sealed scheduled backups, restore prompts.
- `autoBackupService.ts`: scheduled backups to a folder. `runAutoBackupIfDue`.
- `diaryKeyContainer.ts`: a file sealed with the diary's own key.
- `exportService.ts`: HTML, Markdown, zip exports.
- `contentImport.ts`: import one HTML or Markdown file. `download.ts`: hand the user a file. `dataUrl.ts`: a data: URL back into bytes.
- `todoService.ts`: the only door to todos. Tasks, goals, buckets, `TODOS_CHANGED_EVENT`.
- `dayReminders.ts`: reminders for a day. They are todos with kind `'reminder'`. `remindersOn`, `reminderDates`, `groupReminders`.
- `reminderService.ts`: the scheduler. `startReminderService`, `planNotifications`, `onReminderToasts`, `snoozeReminder`.
- `notificationLog.ts`: history of fired reminders.
- `expenseService.ts`: the only door to expenses. Totals, budgets, recurring, `EXPENSES_CHANGED_EVENT`.
- `names.ts`: the names store for `@` mentions. `useNamesStore`, `namesForBackup`, `mergeNamesFromBackup`.
- `nameModel.ts`: name rules as plain data. `normalizeName`, `resolveName`, `labelIn`, `activeNames`.
- `nameRows.ts`: one `diary_name` row, sealed or not. `sealNameRows`, `unsealNameRows`.
- `tagOps.ts`: rename and merge tags. `insights.ts`: stats and timeline, read-only.
- `searchQuery.ts`: the search engine and filters. `search.worker.ts`: runs it off the UI thread.

### src/services/ encryption

- `cryptoService.ts`: PBKDF2, AES-GCM containers, password verifiers.
- `encryptionService.ts`: data key make, wrap, unwrap. Field encryption.
- `diaryEncryption.ts`: data keys held in memory. `getDataKey`, `setDataKey`, `clearDataKey`, blob encryption.
- `entryCrypto.ts`: the sealed payload for entries, notes and names.
- `entrySealing.ts`: entry and note to row and back. `mustRefuseWrite` stops clear writes to a sealed diary.
- `entryEncryptPass.ts`: seal or unseal a whole diary in batches, resumable. `encryptDiary`, `decryptDiary`.
- `entryEncryptionService.ts`: runs the pass. `entryEncryptionState.ts`: what the UI says about it.
- `mediaEncryptDecision.ts`, `mediaOwnership.ts`, `mediaDecryptPass.ts`: whether to encrypt a blob, whose it is, and decrypting a diary's media.
- `chunkedCrypto.ts`: seekable AES-GCM container for video.
- `unlockRateLimit.ts`: cooldown after wrong passwords.
- `apiKeys.ts`: the API key vault. `apiProviders/requestHandling.ts`, `apiProviders/responseHandling.ts`: guards for cloud TTS and transcription calls.

### src/services/ video

- `videoFiles.ts`: file name rules, no IO. `videoStore.ts`: the Tauri calls for video files and the copies folder.
- `videoJournal.ts`: crash-safe journal of file operations. `videoPasses.ts`: encrypt, decrypt and migrate passes, `runVideoStartup`.
- `videoRecords.ts`: a clip to and from a file, and into backups. `videoPrivacy.ts`: the words that describe where clips sit.

### src/services/ look and feel

- `settingsService.ts`: `Settings`, `DEFAULTS`, font stacks, `applySurface`, `settingsService` (load, save, apply). Key `anamnesis.settings`.
- `settingsPlace.ts`: remembers the Settings tab and scroll.
- `themeService.ts`: `THEMES`, `sortedThemes`, `themeService.apply`. `customTheme.ts`: themes you make. `accentInk.ts`: `--accent-ink` (words in the accent) and `--on-accent` (words on it).
- `looks.ts`: a Look is a saved bundle of appearance settings. `LOOK_FIELDS`, `NOT_A_LOOK`, `captureLook`, `looksStorage`.
- `lookFile.ts`: a Look as a file. `diaryLooks.ts`: a look per diary. `resolveLook`, `globalLook`, `applyResolvedLook`.
- `backgroundService.ts` (about 1,400 lines): wallpaper rules. Regions:
  - `BgFit`, `BgPosition`, limits (`MAX_BG_EDGE`, `MAX_BG_UPLOAD_BYTES`, `MAX_BG_VIDEO_BYTES`), `BgCaps`, `capsFrom`.
  - `BackgroundPreset`, `backgroundRoles`, `geometricRings`, `conicRays`, `BG_PRESETS` (the long preset list).
  - `findPreset`, `parseBackgroundId`, `presetMotion`, `ResolvedLayer`, `flowSeconds`, `backgroundVars`: from settings to CSS variables.
  - `prefersReducedMotion`, `shouldAnimate`, `isTauriEnv`.
  - `scaleToFit`, `validateClip`, `validateStill`, `kindFromPath`, `hasAnimationMarker`: checks on a file.
  - `probeVideo`, `captureVideoPoster`, `linkedFileUrl`, `pickLinkedBackground`, `prepareVideo`, `prepareBackground`: import.
- `backgroundLayers.ts`: the DOM side of wallpapers. `applyBackground`.
- `frameLoop.ts`: the one slow animation loop, quiet while typing. `createFrameLoop`.
- `asciiArt.ts`: the text wallpapers, one ray per half character. `landMask.ts`: where the land is, a bit per three degrees. `constellations.ts`, `vantaBackdrop.ts`: the animated wallpapers.
- `scrim.ts`: readability scrim strength. `scrollFade.ts`: edge fades. `rangeFill.ts`: slider fill.
- `fontIdentity.ts`, `systemFonts.ts`: font ids and the system font list. `diaryIcon.ts`: diary badge.
- `windowMode.ts`: fullscreen, hide, close request. `closeBehaviour.ts`: what the close button does.
- `changelog.ts`: `CHANGELOG`, shown in Settings, About. `projectLinks.ts`: repo and support links, `openOutside`. `updateCheck.ts`: is there a newer release, `isNewer`, `checkForUpdate`.

### src/services/ speech

- `speechModels.ts`: the list of models you can download, and what each needs. `TRANSCRIPTION_MODELS`, `SUPERTONIC`, `isModelCached`.
- `speechText.ts`: cutting text for a voice and sound for Moonshine. `splitIntoChunks`, `splitAtQuiet`.
- `kokoroTts.ts` and `kokoroTts.worker.ts`: Kokoro read aloud. `alternativeTts.ts` and `alternativeTts.worker.ts`: Kitten and Supertonic.
- `browserSpeech.ts`: the system voice. `ttsResources.ts`: thread caps for ONNX under WebView2.

### src/audio/

- `AudioPanel.tsx` (about 1,150 lines): the voice notes pane. Regions:
  - Guards: `isCurrentTranscriptionMessage`, `isCurrentRecordingStart`, `isCurrentTranscriptionRequest`, `decodeAudioDataAndClose`.
  - Text helpers: `formatTimer`, `mapLocaleToWhisperLanguage`, `getSpeechRecClass`, `appendTranscript`.
  - `AudioPanel`: analysers (`startPlaybackAnalyser`, `startAnalyser`), `startRecording`, `stopRecording`, `transcribeAudioBlob`, `reTranscribe`, note actions, `togglePlayback`, `playFromTimestamp`, then the JSX.
- `speechLanguage.ts`: the recognition language as each engine wants it, `systemLocale`, `whisperName`, `modelFor`, `endSentence`.
- `transcriptState.ts`: what a note says while it has no words, and the error texts. `hasWords`, `shownTranscript`.
- `transcription.worker.ts`: Whisper and Moonshine in a Worker. `whisperLanguage.ts`: which language it heard.
- `Visualizer.tsx`, `visualizerModes.ts`, `themeColors.ts`: the visualiser and its colours.
- `VoiceFocusCanvas.tsx`: voice focus mode.

### src/components/

Shell and navigation
- `AppErrorBoundary.tsx`, `BootSplash.tsx`, `Screensaver.tsx`, `ShortcutHelp.tsx`.
- `CalendarMonth.tsx`, `MonthJump.tsx`, `HistoryPanel.tsx`, `OnThisDay.tsx`, `SearchPanel.tsx`.
- `DiaryManager.tsx`: make, rename, protect, delete diaries. `PasswordModal.tsx`, `LockScreen.tsx`.

Editor
- `EntryEditor.tsx`: title, tags, save state, toolbar wiring for one day.
- `EntryCanvas.tsx`: the writing surface plus the media strip.
- `RichEditor.tsx` (about 820 lines): the TipTap editor. One `RichEditor` component: extension list, paste and drop, menus, media, the imperative `RichEditorHandle`.
- `RichFormattingToolbar.tsx`, `SelectionBubble.tsx`, `SlashMenu.tsx`, `FindReplace.tsx`, `DocumentOutline.tsx`.
- `MentionMenu.tsx`: the `@` menu. Names, days, new name. `mentionMenuItems`, `detectMentionQuery`.
- `DayLinkHover.tsx`: day preview. `MentionedOn.tsx`: backlinks at the foot of an entry.
- `NamePage.tsx`: one name and its days. `PeoplePlaces.tsx`: rename, merge, delete names.
- `DayReminders.tsx`: reminders on the day's page.
- `MediaStrip.tsx`, `MediaLightbox.tsx`, `MediaAnnoPopover.tsx`.
- `extensions/`: TipTap extensions. `DayLink.ts`, `NameMention.ts`, `CompositionMedia.ts` (images in the text), `Footnote.ts`, `Blocks.ts` (`Callout`, `Toggle`), `BlockHandles.ts`, `ActiveLine.ts`, `TrailingNode.ts`, `Typography.ts`, `MediaAnnotation.ts`, `MediaAnnotationLayer.tsx`.

Reading
- `EntryReader.tsx`: read-only view of a day. The full reader is in `src/reader/`.

Modals and panels
- `SettingsModal.tsx` (about 3,520 lines): all of Settings. Regions:
  - `Tab`, `TAB_LABELS`, `THEME_GROUPS`, `SURFACE_ALPHAS`, `GLASS_PRESETS`, `Toggle`.
  - `SettingsModal` handlers: `setTab`, auto backup (`patchAutoBackup`, `handleBackupNow`), mic test (`startMicTest`), Whisper models (`scanCache`, `downloadModel`), TTS models (`handleKokoroDownload`, `handleAlternativeDownload`), fonts (`loadCustomFonts`), restore (`handleRestoreFile`, `unlockEncryptedRestore`, `applyRestore`), `clearAll`, exports (`exportRange`, `handleFullBackup`, `handleZipExport`).
  - JSX, one block per tab, found by `tab === 'appearance'`, `'editor'`, `'voice'`, `'tags'`, `'stats'`, `'insights'`, `'data'`, `'security'`, `'api'`, `'about'`.
- `BackgroundPicker.tsx`, `LooksPanel.tsx`, `ThemeEditor.tsx`: Appearance pieces.
- `DataStoragePanel.tsx` (`STORAGE_KEYS`), `EntryEncryptionPanel.tsx`, `VideoEncryptionPanel.tsx`, `EncryptionBadge.tsx`: Security pieces.
- `StorageHealth.tsx`, `VideoStoragePanel.tsx`, `TagManager.tsx`: Data pieces.
- `ActivityHeatmap.tsx`, `StreakFlame.tsx`, `InsightsModal.tsx` (exports `InsightsPanel`): Stats and Insights.
- `PlannerModal.tsx`: tasks and goals. `NotificationCenter.tsx`: Reminders. `ReminderToasts.tsx`: in-app toasts.
- `ExpensesModal.tsx` (about 870 lines): `ExpensesModal`, then `ReportsView` and `StatCard`.
- `RecordVideoModal.tsx`, `recorderGeometry.ts`: the floating video recorder and where it may sit.
- `LottieCue.tsx`: small animation wrapper. `UpdateCheck.tsx`: the Check for updates button in Settings, About.

### src/reader/

- `ReaderShell.tsx`: the reading frame. `modes.ts`: `READER_MODES` registry.
- `modes/PageMode.tsx`, `modes/ScrollMode.tsx`, `modes/SpreadMode.tsx`: the three modes.
- `EntryProse.tsx`: the entry body all modes share. `entryMeta.ts`: title, words, minutes.
- `navigation.ts`: which entries, and stepping. `pagination.ts`: measured page breaks.

### src/utils/

- `date.ts`: `toDateKey` and formatters. `expenseFormat.ts`: money. `sanitizeHtml.ts`: HTML allow-list.

### e2e/ (Playwright, browser build)

- `encryption-claim.spec.ts`: Settings, Security says encrypted only when the diary has a password.
- `voice-notes.spec.ts`: records from Chromium's fake microphone. The note is saved, and the record button's icon can be seen at rest, under the pointer and while recording. Deleting a playing note stops the sound. A note left half transcribed can be tried again. No connection is said in words.
- `shippedPolicy.ts`: `useShippedPolicy(page)` serves the page under the desktop app's own CSP. Use it for anything that stores, loads or connects.
- `update-check.spec.ts`: the update button, under the shipped policy. It asks only when pressed.
- `smoke.spec.ts`: write, reload, toolbar, settings. `editor.spec.ts`: find and replace, tables.
- `regression.spec.ts`: one test per past bug. `video-storage.spec.ts`: desktop-only panels stay hidden.
- `composition-media.spec.ts`, `day-links.spec.ts`, `names.spec.ts`: 0.9.0 features. `blank-days.spec.ts`: an untouched day is not an entry.

### Tests with no twin file

- `src/components/hookOrder.test.ts`: no hook below an early return.
- `src/services/DataStoragePanel.keys.test.ts`: every localStorage key has a row.
- `src/services/changelog.test.ts` has a twin but matters: the changelog must lead with `APP_VERSION`.
- `src/styles.layout.test.ts`, `src/styles.scrim.test.ts`, `src/styles.encrypt.test.ts`: `styles.css` read as text.
- `src/services/themePalette.test.ts`, `themeOrder.test.ts`, `surfaceAlpha.test.ts`, `settingsBgCaps.test.ts`, `settingsService.scrim.test.ts`, `readingSettings.test.ts`, `screensaverFont.test.ts`, `fontFamilies.test.ts`, `fontStorage.test.ts`: settings, themes, fonts.
- `src/services/diaryService.password.test.ts`, `names.locked.test.ts`, `backup.diaryKey.test.ts`, `backup.videos.test.ts`, `autoBackupService.encryption.test.ts`, `videoEncrypt.test.ts`, `videoPrivacy.describe.test.ts`: passwords, keys, sealed things.
- `src/services/diaryLooks.bugs.test.ts`, `diaryLooks.target.test.ts`: per-diary looks.
- `src/services/ttsContextLifecycle.test.ts`, `ttsWorkerRace.test.ts`: TTS races.
- `src/hooks/useChronicleStore.persistence.test.ts`, `useChronicleStore.tags.test.ts`, `src/components/RichEditor.composition.test.tsx`.

## 5. Where to add things

- New setting: add to `Settings` and `DEFAULTS` in `src/services/settingsService.ts`, list it in `LOOK_FIELDS` or `NOT_A_LOOK` in `src/services/looks.ts`, add the control under its tab in `src/components/SettingsModal.tsx`.
- New localStorage key: add a row to `STORAGE_KEYS` in `src/components/DataStoragePanel.tsx`, or `src/services/DataStoragePanel.keys.test.ts` fails.
- New Tauri command: write the `#[tauri::command]` in `src-tauri/src/lib.rs`, add it to `generate_handler!` in `run`, call it with `invoke` from one service file, guard for the browser.
- New table or column: append a migration in `src/database/migrations.ts`, add the SQL in `src/services/db.ts`, cover it in `migrations.test.ts`. If it holds words, seal it like `nameRows.ts` does.
- New app-wide event: copy the pattern in `src/document/dayLinkEvents.ts` (`requestOpenDay` and `onOpenDayRequest`) and subscribe in `App.tsx`.
- New editor node or mark: a file in `src/components/extensions/`, register it in `RichEditor.tsx`, allow its tags in `src/utils/sanitizeHtml.ts`, handle it in `src/document/htmlContent.ts` for text and export, and check it in the readers (`src/reader/EntryProse.tsx`; links go through `displayLinks` in `src/document/dayLinkEvents.ts`).
- New transcription model: a row in `TRANSCRIPTION_MODELS` in `src/services/speechModels.ts`. Pin the commit unless the repo is Xenova or onnx-community. Then `npm run test:speech -- --all`. It must beat real time on one thread or it is useless in WebView2.
- New slash command: add to `SLASH_COMMANDS` in `src/components/SlashMenu.tsx`.
- New theme: add to `THEMES` in `src/services/themeService.ts` and its tokens in the theme blocks of `src/styles.css`. Run `npm run test:themes`.
- New wallpaper preset: add to `BG_PRESETS` in `src/services/backgroundService.ts`.
- New reading mode: a file in `src/reader/modes/`, register it in `READER_MODES` in `src/reader/modes.ts`.
- New modal or panel: a component in `src/components/`, open state in `App.tsx`, CSS at the bottom of `styles.css`, seed it in `scripts/fit-check.mjs` if it needs state to appear.
- New thing in backups: extend `buildFullBackup` in `src/services/backup.ts` and the restore in `applyRestore` (`SettingsModal.tsx`). Names show the pattern (`namesForBackup`, `mergeNamesFromBackup`).
- New unit test: `x.test.ts` beside `x.ts`. DOM needed: first line `// @vitest-environment jsdom`, and `afterEach(cleanup)`.
- New e2e test: a spec in `e2e/`. Seed state with `page.addInitScript` before `goto`.
- New release note: top of `CHANGELOG` in `src/services/changelog.ts`, user words, one line each.

## 6. Traps

Build and release
- An alpha build leaves `x.y.z-alpha` in `package.json`, `src-tauri/tauri.conf.json` and `src/version.ts`. Restore all three afterwards.
- Restore the version line, not the file. `git checkout -- src/version.ts` once threw away uncommitted work. Commit before an alpha build.
- Bumping the version without a changelog entry fails `changelog.test.ts`. A file path in a changelog item fails it too.
- `dist/` holds whatever was built last, maybe an alpha. `npm run test:reach` runs against it. Build first.
- `src-tauri/Cargo.toml` says version `0.1.0`. The real version comes from `tauri.conf.json`.
- Do not run two builds in one tree. The build script rewrites three tracked files while it runs.

Tests
- E2E needs `npx playwright install chromium` once, and a warm dev server. A cold Vite start can pass the 30s test timeout. Start `npm run dev` first and load the page once.
- Seed localStorage in `addInitScript`, before `goto`. Settings are in React state from the first render and overwrite a late write.
- Do not seed the store by dynamic import in a Playwright probe. You get a second store the app never sees.
- In the browser build only today is editable. A test that types into another day types into nothing.
- A missing `afterEach(cleanup)` leaves the last test's DOM on the page and the next query finds two of everything.
- A fix checked only with the case that found it is not checked. List what else matches the selector or the condition.
- A test can be wrong and look like a bug. Check the premise first.
- `test:themes` reports false greens if transitions are on. It turns them off. Keep that.

Data
- SQLite runs on a pool. BEGIN and COMMIT across calls lost data up to 0.6.7. One statement per write.
- TipTap reports `<p></p>` as an edit when a page opens. `upsertEntry` drops it when the day has no row. An empty patch with a title and tags still makes a row on purpose, to hang media on.
- A load failure must show as a failure, not an empty diary (`loadError` in the store).
- A sealed diary must never get a clear write. `mustRefuseWrite` in `entrySealing.ts` is the guard.
- Changing or removing a password once destroyed media. The data key is rewrapped, never reminted. Keep it so.
- Media is keyed by entry, not by diary. Ownership is a lookup (`mediaOwnership.ts`), not a guess.
- Scheduled backups are sealed with the diary's own key (`serializeScheduledBackup`), not the password.
- The diary list is in localStorage and mirrored to SQLite (`ensureDiaryListBackup`). Lose one, the other restores it.
- Day links and name mentions store ids. Labels are filled in at read time (`withCurrentNames`). Exports must do the same.
- Names are sealed with the diary. A locked diary's names are not read (`names.locked.test.ts`).
- Reminders for a day sit with the planner, unencrypted. The storage panel says so.
- Two copies of the app over one database lose entries: `writeEntriesFull` deletes rows the stale copy never loaded. `tauri_plugin_single_instance` in `run` stops it. Keep it the first plugin.
- The guard goes by `identifier`. Quit the installed app before `npm run desktop`, or the dev window hands over to it and exits.

UI
- A hook below `if (!open) return null` crashes the modal on open. `DiaryManager` shipped that way once.
- The shared look is read from storage, never from the screen. Use `globalLook()` in `diaryLooks.ts`.
- `themeService.apply` persists unless told `persist: false`. Showing a diary's own look must not persist.
- TipTap's `.is-empty` marks only the active empty block. Do not style all empty lines with it.
- A resting pointer must not pick a menu row. Menus select on pointer move, not on hover at open.
- A background model pre-warm raced user actions under WebView2. There is none. Leave it out.
- ONNX threads crash WebView2 above the cap in `ttsResources.ts`.
- Only the built desktop app gets the CSP. The browser and the tests do not, so what it forbids works everywhere but in the installer. Voice notes were lost to `fetch('data:...')` that way, up to 0.9.2. Use `dataUrlToBlob`, never `fetch`, on a data: or blob: URL. `dataUrl.test.ts` checks the source for it.
- The CSP does not cover workers: Tauri sends it with HTML only. A library in a worker can call any host. `npm run test:speech` is the guard.
- Runtime settings go on the `env` of `@huggingface/transformers`, not the `env` of `kokoro-js`. The second one ignores them.
- Whisper told a language hears that language, whatever is spoken. The default was `en-US` up to 0.9.2, so French came out 43 percent right and Russian 4. The default is `auto`. Never send a language nobody picked.
- transformers.js does not detect the language. No language means English. `detectLanguage` in `transcription.worker.ts` does it.
- `kokoro-js` asks for transformers.js 3. The override in `package.json` gives it ours. Without that npm installs two copies, the `/ort/` setting lands on the wrong one, and Kokoro goes silent.
- `/ort/` is given to transformers.js as a string on purpose. Give it the two file names and it keeps its own copy of the runtime, which would outlive an app update.
- Old UMD packages come out of Vite 8 one `default` deeper than out of Vite 7. `factoryFrom` in `vantaBackdrop.ts` copes. Look at the built app after a bundler change: dev and tests stay green.
- Vite 8 runs one dev server and one preview per project. A second one exits.
- `three` is behind a dynamic import. A static import puts it in the first chunk.
- Sort theme colours by chroma, not saturation.
- Dim and shadow with `--shade`, never `--ink`. Ink is the light colour in a dark theme, so an ink shadow is a glow. `--record-icon` has to stand out on `--danger`: use `var(--paper)` where the red is pale.
- `--accent` is for shapes. For letters use `--accent-ink`, and `--on-accent` on top of it. The accent can be any diary colour.
- An imported Look must not change behaviour settings. That is what `NOT_A_LOOK` is for.
