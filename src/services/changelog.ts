// ─────────────────────────────────────────────────────────────────────────────
// In-app changelog, shown under the version text in Settings → About.
// Hand-maintained: add a new entry at the TOP when a version ships (an entry
// may be marked inDevelopment while work is landing for the next bump).
// Keep items short — one line each, user-facing language, no file names.
// 0.3.0 is the first tracked version. 0.7.3 never shipped: 0.7.2 was followed
// by 0.7.4.
// ─────────────────────────────────────────────────────────────────────────────

export type ChangelogEntry = {
  version: string;
  /** Shown instead of a date for the version currently being worked on. */
  inDevelopment?: boolean;
  added?: string[];
  changed?: string[];
  fixed?: string[];
  removed?: string[];
};

/** Minor series a version belongs to ('0.7.9' → '0.7'; '0.6.5 – 0.6.9' → '0.6'). */
export function seriesOf(version: string): string {
  const m = version.match(/^(\d+\.\d+)/);
  return m ? m[1] : version;
}

/** One-line theme per series, shown next to the series heading. */
export const SERIES_TITLES: Record<string, string> = {
  '0.9': 'writing with images',
  '0.8': 'make it yours',
  '0.7': 'the editor era',
  '0.6': 'storage foundations',
  '0.5': 'voice & focus',
  '0.4': 'media & sound',
  '0.3': 'first tracked version',
};

export type ChangelogSeries = { series: string; title?: string; entries: ChangelogEntry[] };

/** CHANGELOG grouped into minor series, newest first (order preserved). */
export function groupedChangelog(): ChangelogSeries[] {
  const out: ChangelogSeries[] = [];
  for (const entry of CHANGELOG) {
    const key = seriesOf(entry.version);
    const last = out[out.length - 1];
    if (last && last.series === key) last.entries.push(entry);
    else out.push({ series: key, title: SERIES_TITLES[key], entries: [entry] });
  }
  return out;
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '0.9.3',
    added: [
      'Check for updates, in Settings, About. It asks GitHub for the newest version only when you press it, and takes you to the download page if there is one',
    ],
    changed: [
      'Voice notes work out which language you speak. If you pick an English-only model and speak another language on purpose, Whisper Base takes over instead of Whisper Tiny, which was much worse',
    ],
    fixed: [
      'Speaking any language but English no longer comes out as nonsense. The recognition language was set to English from the start, so French, Spanish, Japanese and the rest were heard as English. It is Auto-Detect now, for you too if yours still said English (US)',
      'Transcripts in Hindi, Chinese and Japanese end with their own full stop, not a Latin one',
      'Voice notes save again. Recording ended with “Could not save that recording” and the note was lost',
      'Restoring a backup brings its voice notes back. They were left out',
      'A Look that carries a wallpaper or a font can be imported again',
      'Exports have their pictures again: the ZIP, and a single day saved as a web page or Markdown',
      'A voice note whose transcription was cut off, by closing the app for example, can be transcribed again. It said “Transcribing” for ever',
      'When a transcript fails, the note says why: no connection, or a system speech engine that does not work. Some failures said nothing',
      'The transcription engine can always be changed in Settings, Voice. Answering No in the installer used to hide the choice',
      'Deleting a voice note while it plays stops the sound',
      'The icon on the record button can be seen while you point at it and while it records',
      'Settings no longer says a diary is encrypted when it has no password',
    ],
  },
  {
    version: '0.9.2',
    added: [
      'Supertonic, a new voice for reading aloud. It speaks 31 languages, works out which one by itself, and keeps up on slower computers',
      'Three more transcription models to download: Moonshine, which is more than twice as fast in English, Whisper Small English, which is the most accurate, and one that writes Hindi and Hinglish in English letters',
      'Each transcription model says how big it is and when to pick it',
      'Links to the source code, to report a problem and to buy me a coffee, in Settings, About',
    ],
    changed: [
      'Anamnesis is open source now',
      'The app takes less space on disk',
      'The donut, globe, cube and heartbeat wallpapers are redrawn, with real coastlines, daylight and shadows. The donut, the heaviest of them, takes 40 percent less work to draw',
      'Voice notes are written down by a newer engine, which still works out the language by itself',
    ],
    fixed: [
      'Opening Anamnesis while it is already running brings back the window you have, instead of starting a second copy with its own tray icon. Two copies could overwrite each other’s entries',
      'The tray icon now brings back a minimized window too',
      'Kokoro uses the speech engine that ships with the app. It was downloading that part from another company’s server',
      'A day counts as an entry only when there is something on it. Looking at a page, or writing a line and deleting it, used to leave a blank one in the calendar, the history and your streak. Blank ones you already have are not counted any more',
      'If a transcription model fails to download, trying again now works without a restart',
      'The Mist wallpaper has the colours of your theme. They came out much too dark',
      'The globe had east on the left, and the heartbeat ran backwards',
      'Coloured and faint text is readable in every theme, whatever colour your diary is',
      'Screen readers say the day in the calendar, and Tab stays inside the planner, the diary list and the reader while they are open',
      'Downloading an English-only transcription model downloads that model. It was fetching the multilingual Whisper Tiny instead',
      'Deleting the multilingual Whisper Tiny, Base or Small leaves the English one alone',
    ],
  },
  {
    version: '0.9.1',
    added: [
      'Type @ and a name, like Mom or Lisbon, to mention a person, a place or a topic. A new name is added the first time you use it',
      'Pointing at a name shows how many days mention it and when last; opening it lists every one of those days, by year and month',
      'People & places, in the sidebar, keeps every name in the diary: rename one and every mention follows, merge a misspelling into the right name, or delete a name and keep its mentions as plain words',
      'Names are encrypted with the diary’s key when the diary has a password, like the entries themselves',
      'Names come along in backups, Markdown export writes a day as [[2026-09-12]] and a name as @Mom, and searching for a name finds every mention of it, even ones written before a rename',
      'Set or remove a diary password and its names are sealed or opened with everything else',
      'Open a day that has not come yet and leave it a reminder. When that day arrives, the reminder is the first thing on the page, and it stays until you tick it off',
      'Reminders, in the sidebar, is now the whole of it: add a reminder for any day, with a time if it matters, and see what is for today, what is coming up, what was missed and what has already been shown',
      'A day with a reminder waiting has a folded corner in the calendar',
    ],
    changed: [
      'A new image goes beside the line you are writing. On an empty line, or when you add several at once, each one stands on its own line instead',
      'A new image no longer shows its file name as a caption. Add one yourself when you want it',
      'The controls on an image stay in one row, so they no longer cover a small picture',
    ],
    fixed: [
      'Several images placed on the same side now sit one under the other, not side by side in a staircase',
      'A long entry, or a tall image, no longer runs on underneath the media strip. The page scrolls and the strip follows the writing',
      'In the @ menu, a pointer left resting where the menu opens no longer changes which row Enter picks',
    ],
  },
  {
    version: '0.9.0',
    added: [
      'Place an image in the writing, resize it, and let the words flow around it on either side',
      'Choose inline, left, right, or full-width placement for an image',
      'Resize an image in the writing from the keyboard: arrow keys, with Shift for bigger steps, and Home or End for smallest and largest',
      'Type @ and a day, like yesterday or 12 sep, to link to that day. The link reads as a date, previews that day when you point at it, and opens it when clicked',
      'Under each entry, Mentioned on lists the days that link to it, with a line of context from each',
    ],
    changed: [
      'An image’s controls appear when you point at it or select it, instead of sitting under every picture',
      'In a narrow window an image stops floating and sits centred, so the words beside it are never squeezed into a sliver',
    ],
    fixed: [
      'Images pasted while typing appear where the caret was when the paste began',
      'Older entries with images inside the writing stay intact when opened in the editor',
      'Pasting a picture and carrying on typing no longer deletes the picture',
      'Book mode fills its pages properly around images, and never leaves an image stranded at the foot of a page',
      'Scheduled backups of a diary with a password are encrypted with that diary’s key. Until now they were saved as readable files, however locked the diary was',
      'A scheduled backup opens with the password the diary had that day, or with its recovery key, and without asking at all while that diary is unlocked',
      'A locked diary is skipped by the scheduled backup, with a note saying why, rather than backed up readable',
    ],
  },
  {
    version: '0.8.9',
    added: [
      'Mist, a drifting WebGL haze in the Animated section, tinted from whatever theme you are using. It only loads if you pick it',
      'A new kind of wallpaper: Animated. A rotating donut, a wireframe globe, a spinning cube and a heartbeat — drawn in text, a frame at a time. They have their own section in the picker because unlike the moving patterns they are genuinely being drawn, not just shifted',
      'Animated wallpapers hold still while you type, and drift back a moment after you stop. Nothing moves behind a sentence you are in the middle of — and while they are still they cost nothing at all, which your battery will notice more than your eyes do',
      'The background picker shows what every wallpaper looks like, the animated ones included. A pattern can show itself in the little chip; a rotating shape has no picture to show, so each one draws a real still frame of itself instead',
      'Constellation draws itself. Real star figures — the Plough, Orion, Cassiopeia, Cygnus, Lyra, Scorpius — build star by star with the lines joining them as they go, hold, then fade in the order they were drawn while the next one starts. Turn the panel transparency down in Settings → Appearance to see it behind your writing',
      'Wallpapers that do something other than slide. Sonar is a tunnel of rings coming towards you, Vinyl is a record turning under a light, Aurora Veil leans slowly overhead, and Maelstrom churns',
      'A diary password now covers what you wrote, not only your pictures. Entries, their tags and titles, and the transcripts of your voice notes are encrypted with your password — until now every word was stored as ordinary text however locked the diary looked',
      'Settings → Security says what is encrypted right now and encrypts the rest when you ask it to. It never calls a diary encrypted while part of it is not, and it counts up while it works so a long one does not look stuck',
      'The encryption can be stopped and picked up later. Stopping costs progress, never words, and a diary halfway through reads perfectly either way',
      'A small “Encrypting…” marker in the sidebar while that is happening, so the app is never quietly rewriting your diary without saying so',
      'Settings → Data explains where every kind of thing you make is kept and whether it is encrypted — including the parts that are not',
      'The app can keep running when you close it. Turn it on in Settings → Security and the window hides to the system tray instead of quitting, so planner reminders can still reach you. Click the tray icon to bring it back, or right-click it to quit properly',
      'Whether hiding to the tray locks a password-protected diary. On by default, because closing the app has always locked it and that should not quietly stop being true',
    ],
    changed: [
      'Removing a password now unlocks everything it had locked before the key is thrown away. Your entries come back as ordinary text instead of becoming unreadable',
      'Saving a picture into a locked diary is refused rather than quietly saved unencrypted. Unlock it and the picture saves normally',
      'A backup will not be made while part of a diary is still sealed. A file that looks complete and restores blank pages over your entries is worse than no file',
      'The security questions screen now says that the questions themselves are readable — the lock screen has to show them before your diary is open. Your answers are still hashed',
    ],
    fixed: [
      'A reminder that came due while the app sat in the tray now arrives as a desktop notification. It was being handed to the in-app pop-up instead, which meant it appeared inside a window nobody could see',
      'A picture or voice note saved with a second diary unlocked is no longer locked to the wrong diary’s password — which, for a diary with no password, meant it could never be opened again',
      'The tabs across the top of Settings fill the row instead of leaving a gap at the end',
    ],
  },
  {
    version: '0.8.8',
    added: [
      'Three wallpapers that scroll rather than drift: Rainfall, Grid Drift and Ruled Drift. A pattern can move now, which it never could before',
      'A motion speed for animated wallpapers, from a quarter of the usual to three times it. Turning animation off still wins, and so does asking your system for less motion',
      'A background clip plays right through and then loops, however long it is. There is no length limit unless you set one — the size and length limits are three sliders in Settings → Appearance now, and any of them can be turned off',
      'The screensaver clock and the date under it follow the app’s font. They used to follow your writing font instead, so setting the app to a sans left the clock in a serif you had never chosen — pick “Same as your writing font” if you liked it the old way',
    ],
    changed: [
      'More kinds of file can be a wallpaper: Matroska, Ogg and QuickTime clips, animated PNGs, and any picture your machine can actually open — a photo straight off a phone included, where the system can read it',
      'A file that will not play says what it is and what to convert it to, instead of calling the file broken. On Linux it says so plainly, because that is where it usually happens',
    ],
    fixed: [
      'Animated wallpapers move. They were travelling about a pixel every half second, which is slow enough to look like a still picture — and one of them could not move at all, however it was set',
      'The day and date above your entry follows the app font. So do the headings, the app name, the settings titles and the welcome screen: all of them were pinned to one face whatever you chose',
      'The title of an entry follows your writing font, which is the text it sits above',
      'The insert menu you get from typing / follows the arrow keys. It always moved, you just could not see it: the list scrolls, and the highlight walked off the bottom without taking the list with it',
      'A clip you can point at can also be copied in. Copy and Link were offering different kinds of file, so some could be linked but not copied, with nothing on screen saying why',
    ],
    removed: [
      'The “Limit clip length” switch. It is a slider now, beside the two size ones, and off is simply zero',
    ],
  },
  {
    version: '0.8.7',
    added: [
      'Your recordings are real video files now, kept in a folder inside the app, one folder per diary. A clip from a diary with no password is an ordinary video file you can double-click and play in anything',
      'A diary with a password encrypts its clips instead, so the file is no use to anyone who does not have it',
      'Settings → Data shows where your videos are, how many there are and how much room they take, with a button to open the folder',
      'You can choose a second folder anywhere on your machine to keep copies of the unencrypted clips, the same way you choose a backup folder',
      'Settings → Security says, diary by diary, whether its clips are protected and whether they would play outside the app',
      'The recorder is a window you can move. Drag it by its title bar and put it wherever suits you — and with the app see-through, what is behind it is your diary rather than a grey sheet',
    ],
    changed: [
      'Setting a password on a diary encrypts the clips already in it, and removing the password decrypts them again, so what is on disk always matches what the lock says. If the app closes partway through, it picks up where it left off next time you open it',
      'Past a certain length the recorder says a backup will not be able to carry that clip. It never stops or pauses you — the recording is yours to make, and the file is kept either way',
      'A backup that meets a clip too large to carry names it, and its size, rather than failing. Trying to fit it in would have lost the whole backup, every entry in it included',
      'Clips you recorded before this version are moved into the new folder the first time you open it. Nothing is removed until the new copy has been checked',
      'Deleting a diary now removes its recordings with it',
      'Clicking outside the recorder no longer closes it, and Escape does nothing while the camera is running. Both used to throw away the take you were part-way through',
    ],
    removed: [
      'The three-minute limit on video recordings. It was never protecting the camera — it was keeping backups from growing past what they could handle, which is now dealt with properly',
    ],
  },
  {
    version: '0.8.6',
    added: [
      'A diary can have a look of its own. Give one its own wallpaper, theme and fonts and the others keep the shared one',
      'The Appearance panel says which look you are editing -- this diary, or all of them -- so a wallpaper change never surprises you in a diary you were not looking at',
    ],
    fixed: [
      'Changing a diary password no longer makes that diary’s pictures unreadable. The password was the key itself, so replacing it left everything locked behind the old one',
      'A recovery key now really does recover. It used to let you back into the diary while leaving its pictures behind',
      'Answering your security questions no longer offers to reset a password it cannot unlock. Questions prove who you are; only the recovery key can open the pictures',
      'Removing a diary’s password now asks you to prove you can open it first. It used to take the key away on the spot, which left every picture in that diary unreadable',
      'The selected day on the calendar stays visible however transparent you make the app. It was fading into the days around it, which left nothing saying where you were',
    ],
    changed: [
      'A diary made before this version issues a fresh recovery key the next time you unlock it with your password. The old one stops working, so write the new one down',
      'The wait after several wrong unlock attempts now survives closing the app',
    ],
  },
  {
    version: '0.8.5',
    added: [
      'Eleven new themes. Five dark -- Petrol, Moss, Aubergine, Claret and Cocoa -- and six light: Celadon, Glacier, Orchid, Overcast, Clay and Chalk. Fifty-nine in total now',
      'The calendar shows how much you wrote, not just that you wrote: a heavier mark for a longer day, and a line underneath for the month',
      'Click the month name to jump to any month or year, instead of stepping there one click at a time',
      'Search says how many entries matched and lets you see more of them, and tells you where the match was in words rather than a field name',
      'Ctrl+K puts the cursor in the search box from anywhere. Arrow keys walk the results, Enter opens one, Escape clears',
      'Reminders now happen inside the app. A card in the corner with done, snooze and open on it, instead of only a Windows notification',
      'A Reminders list in the sidebar keeps what has already fired, so a reminder that arrived while you were away is not gone',
      'Choose where reminders appear: in the app, in Windows, with or without the chime. All three are in Settings',
      'An outline beside long entries, listing your headings and following the cursor. Click one to jump there',
      'An optional daily word goal, shown as progress under the editor. Off unless you set one',
      'Code blocks are syntax highlighted, in the editor and when reading back. Type ```js and go',
      'Footnotes. Add an aside without breaking the line you are writing, from the toolbar or with Ctrl+Alt+F. They number themselves and are listed under the entry when you read it',
      'The formatting toolbar stays put while a long entry scrolls under it',
      'An interface font setting. The sidebar, buttons and menus can use any font you have installed, or one you uploaded, while the writing surface keeps its own',
      'Fullscreen. F11, or the button beside the view modes, drops the window frame and gives the whole screen to the diary. It is remembered, so if you close it fullscreen it opens that way',
    ],
    fixed: [
      'The first-day-of-week setting works. It has been in Settings for a while and the calendar ignored it, always starting the week on Sunday',
      'Arrow keys in the calendar move between days without opening every entry they pass over. Enter or Space opens the day you land on',
      'The word count setting works. Like the first-day-of-week one, it had a switch in Settings and nothing read it, so the count showed whichever way it was set',
      'A reminder answered from its card no longer arrives a second time',
      'An empty-page hint mentions the / menu, which has been there for several releases and was invisible until you happened to type a slash',
      'Frosted glass no longer hides your wallpaper. Nothing in the main window blurs what is behind it any more, so see-through means see-through',
      'The coloured bar behind an empty line is gone. The readability pad only paints where there are words to read',
      'Ctrl+K searches your diary. It used to insert a link, which meant a Windows dialog appeared when you were looking for search. Linking is Ctrl+Shift+K',
      'The link box is part of the app instead of a Windows dialog that blocked the window and said "tauri.localhost says"',
      'The Reminders button in the sidebar is the same button as the ones around it, instead of a lookalike with its own border and alignment',
      'The theme picker is arranged by colour, so the fifty-nine sit in a spectrum and the newest are among their relatives rather than tacked on the end. The cards line up in real columns and long names fit',
    ],
  },
  {
    version: '0.8.4',
    added: [
      'Looks. Save everything on the Appearance page at once -- your theme, wallpaper, transparency, fonts, screensaver and reading mode -- under a name, and switch between them with one click',
      'Carry a Look to another machine, or send it to someone. Export writes a single file with the wallpaper and any font you uploaded inside it',
      'Importing a Look shows you what it will do first: its name, its theme, its wallpaper and anything that could not travel. Nothing is saved until you say so',
      'Applying a Look keeps the one you had as "Previous look", so there is always a way back',
      'A Look only ever carries how things look. Your voice, transcription, locking, microphone and tags are never touched by one, whoever wrote it',
    ],
  },
  {
    version: '0.8.3',
    added: [
      'Make your own themes. Pick one of the 47 as a starting point, choose your paper, ink and accent, name it and keep it. It sits in the theme list beside the others',
      'The theme editor tells you how readable your colours are as you pick them, without stopping you. It is your diary',
      'Edit or delete a theme you made. Deleting the one you are using drops you back to the theme it was based on',
      'Changing what a theme is based on keeps the colours you picked, and swaps only the parts you did not choose',
    ],
  },
  {
    version: '0.8.2',
    added: [
      'A proper reading mode. Press Read in the sidebar and your past entries fill the window, sitting on your background with everything else out of the way',
      'Three ways to read: one page at a time, everything in one continuous flow, or two pages side by side like a book',
      'Arrow keys move between entries, Home and End jump to either end, and Escape puts you back exactly where you were',
      "Today's entry stays out of the reader unless you ask for it, since today is for writing",
      'Pick your reading mode in Settings, under Editor',
      'The editor now says "Type here" rather than "Write your thoughts"',
      "The reader shows an entry's title, how long it is and how long it takes to read",
      'In the continuous view the date stays pinned at the top of whatever you are reading',
      'Turn the backdrop behind your text off, if you would rather see the background through your writing',
      'Turn off the two minute limit on background clips, if you want a longer one looping behind you',
      'The screensaver clock sits straight on your background now, with the background softened behind it instead of a panel around it. The old panel is a setting if you liked it',
      'Give the screensaver clock its own font, including any font you have imported or installed',
    ],
    fixed: [
      'The background picker collapsed into unreadable columns after being grouped',
      'Reading mode did not actually cover the app: the toolbar and side panels showed through around the page',
      'In the book view the arrow keys skipped whole entries instead of turning the page',
      'The calendar looked more solid than everything around it. It was painting a second surface on top of the sidebar, and the day cells a third',
      'The video entry window cut off its own Record button. The camera preview was sized against the screen rather than against the window holding it',
      'The video entry window also cut off the note explaining where recordings are kept. It scrolls now, so nothing in it can be out of reach',
      'Settings text could get hard to read over a background on some themes, because the panel let the dimming behind it show through',
      'The pad that keeps text readable over a background drew as a stack of stripes down the page. It is one soft surface now',
    ],
  },
  {
    version: '0.8.1',
    added: [
      'Text stays readable over any wallpaper. A soft pad of paper sits behind what you write, and it gets stronger the more see-through you make things, so you can go further without the words getting lost',
      'The See-through slider reaches twice as far as it used to, because the pad is doing the work the old limit used to do',
      'Background and Transparency are one place now, in the order you actually use them',
      'Drag any appearance slider and the Settings window fades out of the way so you can see the app change under your hand. Arrow keys do it too',
      'Eight more backgrounds: Graph, Contour, Pinstripe, Crosshatch, Dawn, Fog, Depths, and Current, which drifts',
      'The background picker is grouped into Patterns, Washes and Moving',
      'Give the background its own colour, separate from the diary colour. Turn it off and it follows the diary again',
      'Twelve built-in fonts instead of three, each with proper fallbacks',
      'The Insights tab is rebuilt: a streak hero with animated stats, a words-per-month trend, weekday rhythm and bookmark counts, every card following your theme',
      'Use any font installed on your computer. Nothing is copied: the app just uses what is already there, and each one is shown in its own lettering so you can see it before you pick it',
    ],
    changed: [
      'Blur and its amount sit together now, instead of the amount hiding until blur was switched on',
      'Custom fonts are stored more efficiently. Existing ones are converted quietly the next time they load, so nothing is lost',
    ],
    fixed: [
      'A bad font file raised a system popup that blocked the whole window. It says what went wrong, in place, and tells you the 20 MB size limit',
      'Two custom fonts whose names used the same script could overwrite each other, and the first one was gone for good',
      'Vantablack, and every other theme, was checked for readable text over a background rather than only over plain paper',
    ],
  },
  {
    version: '0.8.0',
    added: [
      'Backgrounds: put a wallpaper behind the whole window. Nine built-in patterns and washes, plus three that move gently on their own (Nebula, Tide, Ember)',
      'Use your own images and clips. Point at a file where it already lives and nothing gets copied, or store a copy inside the app',
      'Animated wallpapers: GIFs and short clips up to 2 minutes, with a Play toggle that freezes them on one frame and stops the video entirely',
      'Slideshow: rotate through your own images on a timer, with a slow crossfade',
      'Dim and blur any wallpaper so it never fights with your writing',
      'Transparency: three looks to pick from (Solid, Frosted, Glass), one slider for how much shows through, and the surfaces set separately if you want them',
      'Screensaver: after a while with no activity everything fades out and leaves just the background. Nothing closes, and it all comes back exactly as you left it. Ctrl+Shift+B shows it on demand',
      'A proper opening animation when the app starts',
      'The paper ruling is now a background you can pick, so None really is a blank page',
      'Video entries got a real recorder: pick your camera and microphone, count yourself in, pause and resume mid take, mirror the preview, and watch how much of the time limit is left',
      'Video entries tell you where recordings are kept and who can open them, and stay out of exported files so a shared file cannot carry them',
      'Choose whether recordings are encrypted. On by default for diaries with a password, with a note on what it costs either way',
      'Give a diary its own picture, or let it show the initials of its name',
    ],
    changed: [
      'The writing surface fills the space it is given instead of sitting at a fixed width, so a big screen finally gets a big page',
      'Everything scales with your window. The sidebar, calendar and panels shrink together on a small laptop instead of overflowing',
      'No scrollbars anywhere. Panels fade softly at the edge when there is more to see',
      'Settings reads as one clean column instead of controls stranded at opposite ends of a wide window',
      'Every slider is drawn properly now, filled up to the handle in your accent colour',
      'The Autosaved badge slides in when something saves and slides away again, instead of sitting there forever',
      'Plain language throughout, with the encryption explanation tucked into a section you can open when you want it',
    ],
    fixed: [
      'The Diaries window crashed the app when opened. It also closes with Escape now, like every other window',
      'Long entry histories were cut off with no way to scroll to the rest',
      'The sidebar overflowed on smaller laptop screens',
      'The activity chart in Stats no longer runs off the edge of the window',
      'Hints, placeholders and dates were too faint to read on most themes. All 47 were measured and corrected',
      'Vantablack was unreadable even by its own standards. Its text is lifted just enough to be legible while staying grey on black',
      'The visualiser said it followed your theme but was always green. It now takes its colours from whichever theme is on, and stays visible on light and dark alike',
    ],
  },
  {
    version: '0.7.9',
    added: [
      'Zen mode goes all-in on focus: the calendar sidebar and voice panel tuck themselves away and the writing surface takes the whole screen',
      'A new reading mode for past entries, a comfortable single column with date, word count and reading time, a scroll-progress bar, clickable images, and the familiar annotation hover previews',
      'Expense tracker: monthly log with categories, per-category budgets with over-budget warnings, and recurring expenses logged automatically each month',
      'Income tracking: log income alongside expenses, with a running Spent / Income / Net summary',
      'Expenses Reports tab: a spending-vs-income trend, category breakdown, and headline stats (daily average, biggest expense)',
      'Powerful expense log: search, category and amount filters, sorting, and month / year / all-time / custom date ranges',
      'Import and export your expense log as CSV',
      'Category colours carried across chips, budget bars and charts',
      'Spending charts in Insights (category breakdown + 6-month trend)',
      'Insights moved into Settings as its own tab (it was previously unreachable)',
      'Video entries (Labs, off by default): record a camera video as a diary entry',
      'Improved local transcription defaults with lighter English and multilingual Whisper model choices',
      'In-app changelog, you are reading it',
      'Animation pass: modals, popovers, charts, lists and the calendar ease in (respects reduced motion)',
      'Panel collapse/expand now glides smoothly, the collapsed editor becomes a compact floating pill, and buttons give subtle press feedback',
      'Search moved to its own worker thread with an incremental index, typing stays smooth even in very large diaries',
      'Kokoro neural voices for Read aloud: natural speech generated entirely on your device, with 13 voice choices and a download / delete manager in Settings',
      'Optional Kitten Nano 15M local speech engine with an explicit download / delete control and 8 voice choices',
      'Read aloud starts speaking after the first sentence and keeps synthesizing the rest in the background',
      'Bigger, resizable camera preview in the video recorder, drag its corner handle (or use arrow keys) and your choice is remembered',
    ],
    changed: [
      'Media row thumbnails now resize with the window (96–140px fluid grid)',
      'The Settings window grows with large screens (up to ~1100px) and charts stretch to use it',
      'Voice generation now uses several CPU cores when available, making speech noticeably faster',
      'Read aloud preloads downloaded Kokoro models in the background and starts with a short first phrase for faster response',
      'TTS Compute Budget control: use a safe 4-thread cap by default, or unlock an exact per-device thread budget',
      'Whisper transcription now has the same safe cap, unlockable thread budget, and CPU-use controls',
      'English-only transcription models now switch to a light multilingual model automatically for non-English recordings',
      'New API Models settings tab: a clear home for future cloud engines, with plain-language privacy notes about what would leave the device',
      'Foundation for optional cloud TTS/transcription: requests are built from strict allowlists, responses are validated before playback or entry use, and every failure shows as an actionable message',
      'API keys have a dedicated secure vault, they can never leak into settings storage, backups, logs, or error messages',
    ],
    fixed: [
      'Restoring a backup now also restores planner tasks (they were saved but never restored)',
      'Media lightbox can navigate to every item of an entry, including the cover image',
      'Cleaned up leftover styles from the old media UI that squashed thumbnails',
      'Read aloud no longer freezes the whole app while a voice is being generated',
      'Text-to-speech and transcription now load their AI runtimes from inside the app, so they work offline and start reliably',
      'Voice errors from any engine now show a clear, consistent message in the header instead of raw technical text',
      'Stopping Read aloud or a voice sample takes effect immediately and frees CPU right away',
    ],
    removed: [
      'Page sizes, book-style page turning and live page-break markers, past entries now open in a clean, scrollable reading view instead',
      'Pocket TTS experiment, its speech engine was unstable on Windows (WebView2); anyone who had it selected now uses Kokoro',
    ],
  },
  {
    version: '0.7.8',
    added: [
      'Reader hover-preview: annotated words show the same image popover as the editor',
      'A small image glyph marks every word that carries a picture',
      'Image button in the text-selection toolbar, select a word, attach a picture',
      'Ctrl/Cmd-click (or Alt+Enter) on an annotated word opens the image full size',
      'Ctrl/Cmd-K links the selection; clicking a link offers Open / Edit / Remove',
      'Click below the last line to keep writing; a trailing paragraph always follows tables and callouts',
      'Annotated words are keyboard-accessible in the reader (Tab + Enter)',
    ],
    removed: [
      'Old block-figure media system, page emoji picker and media manager (replaced by word annotations in 0.7.7)',
    ],
  },
  {
    version: '0.7.7',
    added: [
      'Inline media as word annotations (Wikipedia-style): attach an image to a word, hover to preview, click to view',
      'Real book pages in reading mode: entries are measured into fixed A5/A4 pages',
      'Media stored as Blobs (much lower memory use) with automatic orphan cleanup',
      'Past entries open directly as a book; editable entries open as the writing surface',
    ],
    removed: ['Block-figure inline media (superseded by word annotations)'],
  },
  {
    version: '0.7.6',
    added: [
      'Slash menu (/), block handles with drag-reorder, callout and toggle blocks',
      'Typewriter / focus mode (centered active line, dimmed rest)',
      'Paged book reading view with page-turn animation and two-page spreads',
      'Per-entry page size (Small ≈ A5 / Large ≈ A4) with an up-front prompt',
      'Cover image per entry',
      'Storage health panel in Settings, see where your data actually lives',
    ],
    fixed: [
      'ROOT CAUSE of data loss: the SQLite driver was never enabled in packaged builds',
      'Write verification after every save; load errors no longer masked as an empty diary',
    ],
    removed: ['Writing prompts/templates, command palette and the old insights modal (focus trim)'],
  },
  {
    version: '0.7.5',
    added: [
      'Save as PDF and themed HTML exports',
      'Find & replace in the editor (Ctrl/Cmd-F)',
      'Command palette (Ctrl/Cmd-K), insights view and writing prompts',
      'Re-transcribe action for voice notes',
      'Dedicated Security tab in Settings; encryption-at-rest core (flag-gated)',
    ],
    changed: ['Planner & Goals UX rework; backup UX improvements'],
  },
  {
    version: '0.7.4',
    changed: [
      'The editor became a true rich-text editor (TipTap): entries are stored as rich HTML with lazy, reversible migration from markdown',
      'Contextual table controls appear when the caret is inside a table',
    ],
    fixed: [
      'Data lost on next boot: unsaved changes are now flushed when the app closes or locks',
      'Backup restore preserves rich-text entries instead of re-migrating them',
    ],
    removed: ['CodeMirror editor (replaced by TipTap)'],
  },
  {
    version: '0.7.2',
    added: [
      'Voice focus mode with live visualizer',
      'Collapsible panels (sidebar, editor)',
      'Voice note naming and microphone selection',
      '11 new themes and a text color / highlight picker',
    ],
  },
  {
    version: '0.7.1',
    added: [
      'Planner & Goals rework: tasks and goals with priorities, due dates and progress, stored in the database so they ride in backups',
      'Rebuilt reminder pipeline with desktop notifications',
      'Password recovery for locked diaries: recovery key + security questions',
      'Editor polish: text colors, hidden markdown markers, working hyperlinks',
    ],
  },
  {
    version: '0.7.0',
    added: [
      'Versioned database migrations, the foundation for safe upgrades',
      'Encrypted backups, scheduled auto-backup, and pre-restore safety snapshots with revert',
      'Password-protected exports (self-decrypting HTML) and themed HTML exports with embedded media',
      'Diary locking that actually protects: startup lock, instant lock, auto-lock, no data in the DOM while locked',
      'Inline media in the text and a Pinterest-style media board',
    ],
    changed: ['One minimal, robust editor; big performance pass (search debounce, memoized calendar)'],
    removed: ['The fragile freeform/magazine layout modes and their text-flow engine (~3,400 lines)'],
  },
  {
    version: '0.6.5 – 0.6.9',
    added: [
      'SQLite database storage with automatic migration from browser storage',
      'Activity heatmap, a GitHub-style 52-week writing grid',
      'Media import from URLs; media anchored to text so it follows your writing',
    ],
    fixed: ['Media drag jitter eliminated'],
  },
  {
    version: '0.5.x',
    added: [
      'Whisper transcription for voice notes (on-device) alongside native speech recognition',
      'Read entries aloud (text-to-speech with voice, rate and pitch controls)',
      'Zen mode, global tags and onboarding',
    ],
  },
  {
    version: '0.4.0',
    added: ['Audio visualizer for voice recording', 'Media board', 'Cloud-folder export'],
  },
  {
    version: '0.3.0',
    added: [
      'Multiple diaries, 27 themes, tags and bookmarks, improved exports (first tracked version)',
    ],
  },
];
