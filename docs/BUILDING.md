# Building Anamnesis

## You need

- Node 20.19 or newer.
- Rust, stable, from [rustup](https://rustup.rs).
- The [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your
  system. On Windows that is the C++ build tools and WebView2.
- Docker, only for Linux bundles.

Then `npm install`.

## Run

| Command | What you get |
|---|---|
| `npm run dev` | The app in a browser. No Rust. Data in localStorage |
| `npm run desktop` | The real app, with hot reload |

## Check

| Command | What it proves |
|---|---|
| `npx tsc --noEmit` | The types hold. This is also the linter |
| `npm test` | Unit tests |
| `npm run test:e2e` | A real browser clicks through it. Run `npx playwright install chromium` once |
| `cd src-tauri && cargo test --lib` | The Rust side |
| `npm run test:speech` | It really talks and really listens, and only calls Hugging Face. Build and `npm run preview -- --port 4173` first |

## Build

| Command | Output |
|---|---|
| `npm run desktop:build` | Windows installer in `src-tauri/target/release/bundle/nsis/` |
| `npm run build:linux` | `.deb` and `.AppImage` in `dist-linux/`, built in Docker |
| `npm run build:mac` | `.dmg` and `.app`. Needs a Mac. Never tested |

Add `:alpha` to stamp the version `x.y.z-alpha`. That is all it does.

The build script writes the version into `package.json`,
`src-tauri/tauri.conf.json` and `src/version.ts`. After an alpha build, put
those three back. Commit first, so putting them back cannot eat your work. Do
not run two builds in one tree.

## Release

1. Bump `version` in `package.json`, `src-tauri/tauri.conf.json` and
   `APP_VERSION` in `src/version.ts`. They must match.
2. Put the new version at the top of `CHANGELOG` in
   `src/services/changelog.ts`. A test fails if you forget.
3. Run the checks above.
4. Build.
5. Commit as `chore(release): x.y.z`.

## Where the data lives

On Windows, in the app data folders named `com.mydd.diary`:

- `%APPDATA%\com.mydd.diary\`: the database, `anamnesis.db`, and `videos\`.
- `%LOCALAPPDATA%\com.mydd.diary\EBWebView\`: the WebView2 profile. Pictures,
  sound and settings.

The installer replaces the program. It does not touch these.

**Never change `identifier` in `tauri.conf.json`.** `com.mydd.diary` is the name
of those folders. Change it and every user opens an empty diary.

## How a keystroke becomes durable

1. The editor updates memory at once. The disk write waits 250 ms for you to
   stop typing.
2. Every 5 seconds a timer pushes anything still waiting.
3. Leaving the editor, hiding the window, locking or closing pushes it too. A
   clean close also folds the write-ahead log into the database.

Kill the process inside that window and you lose the last few seconds. Anything
that reached SQLite survives.

## Changing the database

Migrations are in `src/database/migrations.ts`. They only go forward. Add a new
one at the end. Never edit an old one. Somebody already ran it.
