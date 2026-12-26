# Third party notices

Anamnesis is GPL-3.0-or-later. It stands on other people's code. The full list
is in `package-lock.json` and `src-tauri/Cargo.lock`. These are the parts worth
naming.

## Shipped in the app

| What | Does | License |
|---|---|---|
| Tauri | The desktop shell | MIT or Apache-2.0 |
| React | The interface | MIT |
| TipTap, ProseMirror | The editor | MIT |
| Transformers.js, Hugging Face | Runs Whisper and Kokoro | Apache-2.0 |
| ONNX Runtime Web, Microsoft | Runs every speech model | MIT |
| kokoro-js | Read aloud | Apache-2.0 |
| kitten-tts-js, KittenML / Stellon Labs | Read aloud | Apache-2.0 |
| phonemizer | Text to phonemes. Contains eSpeak NG | Apache-2.0, eSpeak NG is GPL-3.0-or-later |
| three.js, Vanta | One animated wallpaper | MIT |
| lottie-react, Motion | Small animations | MIT |
| Lucide | Icons | ISC |

eSpeak NG is why a permissive license was never a clean choice for this app.

The coastlines on the globe wallpaper come from Natural Earth. Public domain, so
nobody has to be thanked. Thank you anyway.

## Downloaded at run time, not shipped

These come from Hugging Face when you ask for them, and not before.

| Model | Does | License |
|---|---|---|
| Whisper, OpenAI | Transcription | Apache-2.0 |
| Whisper Hindi2Hinglish Swift, Oriserve | Transcription, Hinglish | Apache-2.0 |
| Moonshine, Useful Sensors | Transcription, English | MIT |
| Kokoro 82M, hexgrad | Voice, English | Apache-2.0 |
| Kitten TTS Nano, KittenML | Voice, English | Apache-2.0 |
| Supertonic 3, Supertone | Voice, 31 languages | OpenRAIL-M |

OpenRAIL-M is free to use, also for money, but it lists harmful uses it forbids.
That makes the weights not open source in the strict sense. The app is.
