# Anamnesis

**A private diary for your desktop. It runs on your machine. That is the whole idea.**

ἀνάμνησις. Greek. The act of recalling things past.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/img/themes-still.avif" type="image/avif">
  <img src="docs/img/themes.avif" alt="Anamnesis with one diary page open, cut into 58 slanted slices. Each slice is a different theme, from black on the left to white on the right." width="100%">
</picture>

That is one window. Every slice is a different theme. There are 58.

One page per day. You write on it. It saves to a SQLite file on your own disk.
There is no account. There is no server. Pull the network cable out and it
still works.

[Get the film](https://github.com/MrEmoji27/anamnesis/releases/download/v0.9.2/anamnesis.mp4).
25 seconds, 6 MB, with sound. The app in it is the real app. The diary in it is
made up.

## Get it

Windows 10 or 11: take the installer from the
[latest release](https://github.com/MrEmoji27/anamnesis/releases/latest) and run
it. It is not signed, so SmartScreen will warn you: More info, Run anyway. Or
trust nobody and [build it yourself](#run-it).

It is free. All of it. There is no paid version hiding behind it.

## What it does

### Write

A real editor: headings, tables, tasks, callouts, code, footnotes. Paste a
picture and it sits in the text. Type `/` for blocks. Type `@yesterday` to link
a day. Type `@Mom` to mention a person, then see every day they are in.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/img/mention-still.avif" type="image/avif">
  <img src="docs/img/mention.avif" alt="Typing “Told @Mom about it.” in the editor, then clicking the name. A page opens with the four days Mom is mentioned on." width="100%">
</picture>

### Speak

Record voice notes. Whisper or Moonshine turns them into text. Supertonic,
Kokoro or Kitten reads your entries back to you, in 31 languages. All of it on
your CPU. Pick a model in Settings, Voice, and download it once.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/img/voice-still.avif" type="image/avif">
  <img src="docs/img/voice.avif" alt="Recording a two second voice note. The sound bars move, the recording stops, and the words “Call home on Sunday.” appear under it." width="100%">
</picture>

### Read

A full window reader: one page, one long scroll, or an open book.

<picture>
  <img src="docs/img/book.avif" alt="The reader in book mode: a Christmas entry laid out over two facing pages." width="100%">
</picture>

### And the rest

**Make it yours.** 58 themes, or build your own. Wallpapers, glass, any font on
your computer. Save the whole setup as one file and give it to a friend.

**Keep your life in order.** Planner, goals, reminders, expenses, budgets,
streaks. All in the same database.

**Get out.** Markdown, HTML, plain text, PDF, CSV, JSON. Your words are never
trapped in here.

## Privacy, exactly

Do not trust adjectives. Here is what the code does.

- The app goes online to download speech models from Hugging Face, once, when
  you ask for them. `npm run test:speech` makes it talk and listen for real,
  and fails if anything calls anywhere else.
- Settings, About has a button, Check for updates. Press it and the app asks
  GitHub for the newest version number. It never asks on its own, and it
  installs nothing.
- Transcription uses Whisper, on your machine, unless you switch it to the
  system engine. The system engine and the system voices are not mine. They
  belong to your OS or its browser engine, and those may send sound or text to
  a server. If that matters to you, stay on the models you download.
- A diary **with a password** is sealed. Text, titles, tags, transcripts, names
  and pictures. AES-256-GCM. The key is wrapped with PBKDF2-SHA256, 310,000
  rounds.
- A diary **without a password** is not encrypted. Anyone who can read your
  disk can read it.
- Even with a password, some things stay readable: dates, word counts, how many
  entries there are, and everything in the planner, reminders and expenses.
- Forget the password and lose the recovery key, and the diary is gone. There
  is no back door. That is what encryption means.

Settings, Security shows the full list inside the app. Nobody has audited this
code. You can. It is right here.

## State of things

Version 0.9.2. It is alpha software. Keep backups. The app makes them on a
schedule if you turn that on.

| System | State |
|---|---|
| Windows 10 and 11 | The main target |
| Linux | Builds in Docker, `.deb` and `.AppImage`. Less tested |
| macOS | Never built. The script is there. Try it and say what broke |

## Run it

You need [Node](https://nodejs.org) 22.18 or newer, [Rust](https://rustup.rs),
and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run desktop          # the app, with hot reload
npm run desktop:build    # a Windows installer
```

No Rust? `npm run dev` runs it in a browser at `http://127.0.0.1:5173`. Good
enough for most interface work. Data goes to localStorage there.

More in [docs/BUILDING.md](docs/BUILDING.md).

## How it is built

A thin Rust shell ([Tauri 2](https://tauri.app)) around React and TypeScript.
SQLite for words. IndexedDB for pictures and sound. Plain CSS. No framework for
the CSS, no charting library, no backend.

[AGENTS.md](AGENTS.md) is the map. Every file, what it owns, and the traps
people already fell into. It is written for coding agents. It works on humans.

## Send a fix

[CONTRIBUTING.md](CONTRIBUTING.md) says how, and what I will say no to. A
security hole goes in the private form, see [SECURITY.md](SECURITY.md). Be
decent, see [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

Never change `com.mydd.diary` in `tauri.conf.json`. That string is the path to
every user's diary.

## Buy me a coffee

I make this and give it away. If it is useful to you,
[buy me a coffee](https://buymeacoffee.com/zemo_127). You get nothing extra for
it. No badge, no secret feature. I get time to build the next thing.

No money? Report a bug. That is worth a coffee too.

## License

[GPL-3.0-or-later](LICENSE). Use it, read it, change it, share it. If you hand
out a changed copy, hand out the source too.

Other people's work inside: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
