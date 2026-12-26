// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { pipeline } = vi.hoisted(() => ({
  pipeline: vi.fn(),
}));

vi.mock('@huggingface/transformers', () => ({
  env: { allowLocalModels: true, backends: { onnx: { wasm: {} } } },
  pipeline,
}));

describe('transcription worker request identity', () => {
  beforeEach(() => {
    vi.resetModules();
    pipeline.mockReset();
    pipeline.mockResolvedValue(async () => ({ text: 'new transcript', chunks: [] }));
  });

  it('echoes requestId on completion so same-note requests can reject stale results', async () => {
    const postMessage = vi.fn();
    let onMessage: ((event: MessageEvent) => Promise<void>) | undefined;
    vi.stubGlobal('self', {
      crossOriginIsolated: false,
      location: { origin: 'http://localhost' },
      addEventListener: vi.fn((_type: string, listener: (event: MessageEvent) => Promise<void>) => {
        onMessage = listener;
      }),
      postMessage,
    });

    await import('./transcription.worker');
    await onMessage?.({
      data: {
        audio: new Float32Array([0.1]),
        language: 'english',
        modelName: 'Xenova/whisper-tiny',
        task: 'transcribe',
        noteId: 'note-1',
        requestId: 42,
      },
    } as MessageEvent);

    expect(postMessage.mock.calls.some(([message]) =>
      message.status === 'completed' && message.noteId === 'note-1' && message.requestId === 42,
    )).toBe(true);
  });
});
