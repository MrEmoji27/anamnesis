# Contributing

You found a bug or you want to build something. Good. Here is how it goes.

## Tell me about a bug

Open an issue. Say what you did, what you saw, and what you expected. The
version is in Settings, About. A bug I can repeat is a bug I can fix.

**Do not paste your diary into an issue.** Issues are public forever. Make up a
sentence that breaks the same way.

Found a hole in the security? Do not open an issue. Read
[SECURITY.md](SECURITY.md).

## Run it

You need Node 22.18 or newer. You need Rust only for the desktop window.

```bash
npm install
npm run dev        # in a browser, at http://127.0.0.1:5173
npm run desktop    # the real app
```

Quit your installed copy before `npm run desktop`. Only one Anamnesis runs at a
time, on purpose, because two of them can overwrite each other. They also share
one diary folder. The dev window opens your real diary. Make a test diary in it,
or back up first.

## Change it

[AGENTS.md](AGENTS.md) is the map. Every file and what it owns. Read the traps at
the end before you touch storage or encryption. Each one is there because
somebody fell in.

Small fix? Send it. Big idea? Open an issue first, so you do not build a thing
I have to say no to.

What I say no to:

- Accounts, servers, sync through somebody's cloud, tracking of any kind.
- Anything that sends words off the machine without the person asking.
- A new library for something fifty lines can do.

## Rules that are not taste

1. Never change `com.mydd.diary` in `tauri.conf.json`. It is the path to every
   user's diary.
2. Never edit an old migration. Somebody already ran it. Add a new one.
3. Never write a sealed diary's words in the clear. `mustRefuseWrite` is the
   guard. Leave it alone.
4. If the privacy page or the README says something about your data, it has to
   be true after your change too.

## Before you send it

```bash
npx tsc --noEmit
npm test
npm run test:e2e        # npx playwright install chromium, once
```

- New logic gets a test beside it. Break the thing once and watch the test go
  red. A test that has never failed has proved nothing.
- Touched speech? `npm run test:speech`. It really talks and really listens.
- Touched a theme? `npm run test:themes`.
- Touched the screen? Look at the screen. Put a picture in the pull request.
- Commits look like `fix(editor): a pasted table keeps its header row`. Say what
  the person gets, not what you typed.

Did an AI help? Fine. You still read every line, you still ran it, and you
answer for it.

## License

Your change ships under [GPL-3.0-or-later](LICENSE), like the rest. You keep
your copyright.
