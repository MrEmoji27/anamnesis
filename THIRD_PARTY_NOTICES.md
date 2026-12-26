# Third party notices

Anamnesis is GPL-3.0-or-later. It stands on other people's code. The full list
is in `package-lock.json` and `src-tauri/Cargo.lock`. These are the parts worth
naming.

## In this repository

| What | Where | License |
|---|---|---|
| ONNX Runtime Web, Microsoft | `public/ort/` | MIT |

## Shipped in the app

| What | Does | License |
|---|---|---|
| Tauri | The desktop shell | MIT or Apache-2.0 |
| React | The interface | MIT |
| TipTap, ProseMirror | The editor | MIT |
| Transformers.js | Runs Whisper | Apache-2.0 |
| kokoro-js | Read aloud | Apache-2.0 |
| kitten-tts-js, KittenML / Stellon Labs | Read aloud | Apache-2.0 |
| phonemizer | Text to phonemes. Contains eSpeak NG | Apache-2.0, eSpeak NG is GPL-3.0-or-later |
| three.js, Vanta | One animated wallpaper | MIT |
| lottie-react, Motion | Small animations | MIT |
| Lucide | Icons | ISC |

eSpeak NG is why a permissive license was never a clean choice for this app.

## Downloaded at run time, not shipped

The Whisper, Kokoro and Kitten models come from Hugging Face when you ask for
them. Each has its own license on its own page.
