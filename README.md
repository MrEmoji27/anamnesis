# Anamnesis

**A private diary for your desktop. It runs on your machine. That is the whole idea.**

ἀνάμνησις. Greek. The act of recalling things past.

![Anamnesis: the calendar on the left, today's page in the middle](docs/img/screenshot.png)

One page per day. You write on it. It saves to a SQLite file on your own disk.
There is no account. There is no server. Pull the network cable out and it
still works.

## What it does

**Write.** A real editor: headings, tables, tasks, callouts, code, footnotes.
Paste a picture and it sits in the text. Type `/` for blocks. Type `@yesterday`
to link a day. Type `@Mom` to mention a person, then see every day they are in.

**Speak.** Record voice notes. Whisper or Moonshine turns them into text.
Supertonic, Kokoro or Kitten reads your entries back to you, in 31 languages.
All of it on your CPU. Pick a model in Settings, Voice, and download it once.

**Read.** A full window reader: one page, one long scroll, or an open book.

**Make it yours.** 58 themes, or build your own. Wallpapers, glass, any font on
your computer. Save the whole setup as one file and give it to a friend.

**Keep your life in order.** Planner, goals, reminders, expenses, budgets,
streaks. All in the same database.

**Get out.** Markdown, HTML, plain text, PDF, CSV, JSON. Your words are never
trapped in here.

## Privacy, exactly

Do not trust adjectives. Here is what the code does.

- The app goes online to download speech models from Hugging Face, once, when
  you ask for them. No other host. `npm run test:speech` makes it talk and
  listen for real, and fails if anything calls anywhere else.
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

Installers are not signed. Windows SmartScreen will warn you.

## Run it

You need [Node](https://nodejs.org) 20.19 or newer, [Rust](https://rustup.rs),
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

1. Open an issue first if it is big.
2. `npx tsc --noEmit` and `npm test` must pass.
3. New logic gets a test beside it. Break the thing once and see the test go
   red. A test that has never failed has proved nothing.
4. If it changes the screen, look at the screen.

Never change `com.mydd.diary` in `tauri.conf.json`. That string is the path to
every user's diary.

## License

[GPL-3.0-or-later](LICENSE). Use it, read it, change it, share it. If you hand
out a changed copy, hand out the source too.

Other people's work inside: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
