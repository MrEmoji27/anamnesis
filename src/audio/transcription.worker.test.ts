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

describe('what each model is asked', () => {
  const transcribe = async (data: Record<string, unknown>, pipe: unknown) => {
    pipeline.mockResolvedValue(pipe);
    const postMessage = vi.fn();
    let onMessage: ((event: MessageEvent) => Promise<void>) | undefined;
    vi.stubGlobal('self', {
      crossOriginIsolated: false,
      location: { origin: 'http://localhost' },
      addEventListener: (_type: string, listener: (event: MessageEvent) => Promise<void>) => { onMessage = listener; },
      postMessage,
    });
    await import('./transcription.worker');
    await onMessage?.({ data: { audio: new Float32Array(16_000).fill(0.1), task: 'transcribe', ...data } } as MessageEvent);
    return postMessage.mock.calls.map(([m]) => m).find(m => m.status === 'completed');
  };

  beforeEach(() => {
    vi.resetModules();
    pipeline.mockReset();
  });

  it('gives Moonshine sound and nothing else, in pieces, with times', async () => {
    const pipe = vi.fn(async (..._args: unknown[]) => ({ text: ' hello ' }));
    const done = await transcribe(
      { audio: new Float32Array(40 * 16_000).fill(0.1), language: 'english', modelName: 'onnx-community/moonshine-base-ONNX' }, pipe);
    expect(pipe.mock.calls.length).toBe(2);
    expect(pipe.mock.calls.every(args => args.length === 1)).toBe(true);
    expect(done.text).toBe('hello hello');
    expect(done.segments[0].start).toBe(0);
    expect(done.segments[1].end).toBe(40);
  });

  it('runs the Hinglish model as English, from its pinned commit, even for a translation', async () => {
    const pipe = vi.fn(async (..._args: unknown[]) => ({ text: 'ghar gaya', chunks: [] }));
    await transcribe({ language: null, task: 'translate', modelName: 'Hirecentive-D3l/Whisper-Hindi2Hinglish-Swift-ONNX' }, pipe);
    expect(pipe.mock.calls[0][1]).toMatchObject({ language: 'en', task: 'transcribe' });
    expect(pipeline.mock.calls[0][2].revision).toMatch(/^[0-9a-f]{40}$/);
  });

  it('downloads the model that was asked for, not a stand-in', async () => {
    await transcribe({ audio: undefined, task: 'download', modelName: 'Xenova/whisper-small.en' }, vi.fn());
    expect(pipeline.mock.calls.map(args => args[1])).toEqual(['Xenova/whisper-small.en']);
  });

  it('gives an English-only model no language, which it would refuse', async () => {
    const pipe = vi.fn(async (..._args: unknown[]) => ({ text: 'hi', chunks: [] }));
    await transcribe({ language: 'english', modelName: 'Xenova/whisper-small.en' }, pipe);
    expect(pipe.mock.calls[0][1]).not.toHaveProperty('language');
    expect(pipe.mock.calls[0][1]).not.toHaveProperty('task');
  });
});

describe('what it says while it loads', () => {
  const statuses = async (cached: string[]) => {
    vi.resetModules();
    pipeline.mockReset();
    // transformers.js calls this for a file off the disk exactly as for one off the network.
    pipeline.mockImplementation(async (_task: string, _model: string, options: any) => {
      options.progress_callback({ status: 'progress', progress: 64, file: 'onnx/encoder_model_quantized.onnx' });
      return async () => ({ text: 'hi', chunks: [] });
    });
    vi.stubGlobal('caches', { open: async () => ({ keys: async () => cached.map(url => ({ url })) }) });
    const postMessage = vi.fn();
    let onMessage: ((event: MessageEvent) => Promise<void>) | undefined;
    vi.stubGlobal('self', {
      crossOriginIsolated: false,
      location: { origin: 'http://localhost' },
      addEventListener: (_type: string, listener: (event: MessageEvent) => Promise<void>) => { onMessage = listener; },
      postMessage,
    });
    await import('./transcription.worker');
    await onMessage?.({ data: { audio: new Float32Array([0.1]), language: 'english', modelName: 'Xenova/whisper-tiny', task: 'transcribe' } } as MessageEvent);
    vi.unstubAllGlobals();
    return postMessage.mock.calls.map(([m]) => m.status);
  };
  const files = ['encoder', 'decoder'].map(half => `https://huggingface.co/Xenova/whisper-tiny/resolve/main/onnx/${half}_model_quantized.onnx`);

  it('does not claim to download a model that is already here', async () => {
    expect(await statuses(files)).toEqual(['loading', 'analyzing', 'completed']);
  });

  it('counts a real download, or the rest of one that was cut off', async () => {
    expect(await statuses([])).toContain('progress');
    expect(await statuses(files.slice(0, 1))).toContain('progress');
  });
});
