import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createReadStream, readFileSync } from "node:fs";
import path from "node:path";

// Whisper, Kokoro and Kitten all run on one copy of the ONNX runtime, served
// from /ort/. It comes straight from node_modules, so the binary can never be a
// different version from the JavaScript that loads it.
const ORT_DIR = path.resolve(process.cwd(), "node_modules/onnxruntime-web/dist");
// transformers.js 4 loads the "asyncify" build. The alias below points everybody
// else at the same one, so the installer carries it once.
const ORT_FILES = ["ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.wasm"];

function ortRuntime(): Plugin {
  return {
    name: "ort-runtime",
    configureServer(server) {
      server.middlewares.use("/ort/", (req, res, next) => {
        const file = ORT_FILES.find(name => req.url?.split("?")[0] === `/${name}`);
        if (!file) return next();
        res.setHeader("Content-Type", file.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        createReadStream(path.join(ORT_DIR, file)).pipe(res);
      });
    },
    generateBundle() {
      for (const file of ORT_FILES) {
        this.emitFile({ type: "asset", fileName: `ort/${file}`, source: readFileSync(path.join(ORT_DIR, file)) });
      }
    },
  };
}

// The speech libraries also reference that WASM binary via new URL(), so Rollup
// emits a hashed copy into dist/assets/. Nothing loads it. Drop it, or the
// installer carries the runtime twice.
function dropDuplicateOrtWasm(): Plugin {
  return {
    name: "drop-duplicate-ort-wasm",
    generateBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) {
        if (/ort-wasm-simd-threaded\.[a-z]+-.+\.wasm$/.test(name)) {
          delete bundle[name];
        }
      }
    },
  };
}

// Match the packaged Tauri app, which sends COOP/COEP headers: this enables
// SharedArrayBuffer so the ONNX WASM runtime can use multiple threads.
function crossOriginIsolation(): Plugin {
  const headers = (_req: unknown, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
    next();
  };
  return {
    name: "cross-origin-isolation",
    configureServer(server) {
      server.middlewares.use(headers as never);
    },
    configurePreviewServer(server) {
      server.middlewares.use(headers as never);
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), dropDuplicateOrtWasm(), crossOriginIsolation(), ortRuntime()],
  resolve: {
    // Kitten asks for plain onnxruntime-web, which wants a different binary.
    alias: [{ find: /^onnxruntime-web$/, replacement: "onnxruntime-web/webgpu" }],
  },
  // Worker bundles go through their own Rollup pass, which needs the same
  // cleanup (the duplicate WASM reference lives inside the Kokoro worker).
  worker: {
    format: "es",
    plugins: () => [dropDuplicateOrtWasm()],
  },
  optimizeDeps: {
    // Both community TTS packages have Node exports with native bindings.
    // Keep their browser exports in the Worker bundle instead of letting
    // esbuild prebundle the Node entry and .node files.
    exclude: ["kitten-tts-js", "pocket-tts-js"],
  },
  build: {
    rollupOptions: {
      output: {
        // v0.7.4 — keep the rich-text editor (TipTap/ProseMirror, ~200 kB) in
        // its own chunk so it lazy-loads separately from the app shell.
        manualChunks(id: string) {
          if (id.includes('node_modules') && (id.includes('@tiptap') || id.includes('prosemirror'))) {
            return 'editor';
          }
        },
      },
    },
  },
  test: {
    setupFiles: ['./src/test/setup.ts'],
    exclude: ['e2e/**', '**/node_modules/**', 'dist/**'], // e2e runs via Playwright
  }
});
