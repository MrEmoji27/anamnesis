import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fromPretrained } = vi.hoisted(() => ({
  fromPretrained: vi.fn(),
}));

vi.mock('onnxruntime-web', () => ({
  env: { wasm: {} },
}));

vi.mock('kitten-tts-js', () => ({
  KittenTTS: { from_pretrained: fromPretrained },
}));

describe('alternative TTS worker', () => {
  beforeEach(() => {
    vi.resetModules();
    fromPretrained.mockReset();
    fromPretrained.mockResolvedValue({ stream: vi.fn() });
  });

  it('acknowledges a completed model load so download callers can settle', async () => {
    const postMessage = vi.fn();
    let onMessage: ((event: MessageEvent) => void) | undefined;
    vi.stubGlobal('self', {
      crossOriginIsolated: false,
      location: { origin: 'http://localhost' },
      addEventListener: vi.fn((_type: string, listener: (event: MessageEvent) => void) => {
        onMessage = listener;
      }),
      postMessage,
    });

    await import('./alternativeTts.worker');
    onMessage?.({ data: { type: 'load', engine: 'kitten' } } as MessageEvent);
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledWith({ type: 'ready', engine: 'kitten' }));
  });
});
