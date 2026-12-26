import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

// @huggingface/transformers statically references its ONNX WASM binary via
// new URL(), so Rollup emits a hashed copy into dist/assets/. We ship the same
// binary from public/ort/ (where the runtime actually loads it from), so drop
// the duplicate to avoid doubling the installer size.
function dropDuplicateOrtWasm(): Plugin {
  return {
    name: "drop-duplicate-ort-wasm",
    generateBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) {
        if (/ort-wasm-simd-threaded\.jsep-.+\.wasm$/.test(name)) {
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
  plugins: [react(), dropDuplicateOrtWasm(), crossOriginIsolation()],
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
  resolve: {
    alias: {
      // Share the exact ORT instance used by Kitten's browser package so its
      // WASM path can be configured before model initialisation.
      "kitten-ort": path.resolve(process.cwd(), "node_modules/kitten-tts-js/node_modules/onnxruntime-web"),
    },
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
