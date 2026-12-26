import { expect, it, vi } from 'vitest';

const { env } = vi.hoisted(() => ({ env: { backends: { onnx: { wasm: {} as Record<string, unknown> } } } }));
vi.mock('@huggingface/transformers', () => ({ env }));
// The real one has only a `wasmPaths` accessor. What the worker used to write,
// `env.backends.onnx.wasm`, goes nowhere on it.
vi.mock('kokoro-js', () => ({ KokoroTTS: {}, env: {} }));

it('runs on the engine that ships with the app, not one from a CDN', async () => {
  vi.stubGlobal('self', { location: { origin: 'http://localhost' }, addEventListener: vi.fn(), postMessage: vi.fn() });
  await import('./kokoroTts.worker');
  expect(env.backends.onnx.wasm.wasmPaths).toBe('http://localhost/ort/');
  expect(env.backends.onnx.wasm.numThreads).toBeGreaterThanOrEqual(1);
});
