# Security

This app holds diaries. A hole in it matters.

## Report a hole

Not in a public issue. Use the private form:
[report a vulnerability](https://github.com/MrEmoji27/anamnesis/security/advisories/new).

Say what you did and what you got. A small proof beats a long theory. Use a test
diary, not your own.

One person runs this in spare time. You will get an answer, not a stopwatch.
When it is fixed you get the credit, unless you do not want it.

Only the newest version gets fixes.

## What counts

- Reading a diary that has a password, without the password.
- Words, sound or pictures from a sealed diary landing on disk in the clear.
- The app calling any host but Hugging Face and GitHub. Calling Hugging Face when
  nobody asked for a model, or GitHub when nobody pressed Check for updates.
- A file, a paste or an imported backup that runs code.
- Getting out of the app's own folders on disk.

## What does not

- A diary with no password can be read by anyone who can read the disk. That is
  how it works, and the README says so.
- Dates, word counts, the planner, reminders and expenses stay readable even
  with a password. Also said there.
- Someone who controls your computer while the diary is open can read it. No app
  can fix that.
- Installers are not signed. Known.

Nobody has audited this code. If you do, thank you.
