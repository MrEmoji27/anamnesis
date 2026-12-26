// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly postMessage = vi.fn();
  readonly terminate = vi.fn();

  constructor() {
    FakeWorker.instances.push(this);
  }
}

async function expectLateWorkerErrorIsIgnored(modulePath: './kokoroTts' | './alternativeTts'): Promise<void> {
  vi.resetModules();
  FakeWorker.instances = [];
  vi.stubGlobal('Worker', FakeWorker);

  const service = await import(modulePath);
  const promise = modulePath === './kokoroTts'
    ? service.downloadKokoroModel()
    : service.downloadAlternativeModel('kitten');

  await vi.waitFor(() => expect(FakeWorker.instances).toHaveLength(1));
  const staleWorker = FakeWorker.instances[0];
  staleWorker.onerror?.({ message: 'Worker error' } as ErrorEvent);
  await vi.waitFor(() => expect(FakeWorker.instances).toHaveLength(2));

  const currentWorker = FakeWorker.instances[1];
  staleWorker.onerror?.({ message: 'late Worker error' } as ErrorEvent);
  currentWorker.onmessage?.({ data: modulePath === './kokoroTts' ? { type: 'ready' } : { type: 'ready', engine: 'kitten' } } as MessageEvent);

  await expect(promise).resolves.toBeUndefined();
}

describe('TTS worker replacement races', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('ignores a late Kokoro worker error after retrying with a fresh worker', async () => {
    await expectLateWorkerErrorIsIgnored('./kokoroTts');
  });

  it('ignores a late Kitten worker error after retrying with a fresh worker', async () => {
    await expectLateWorkerErrorIsIgnored('./alternativeTts');
  });

  it('terminates an idle Kitten worker when its model is deleted', async () => {
    vi.resetModules();
    FakeWorker.instances = [];
    vi.stubGlobal('Worker', FakeWorker);

    const service = await import('./alternativeTts');
    const load = service.downloadAlternativeModel('kitten');
    await vi.waitFor(() => expect(FakeWorker.instances).toHaveLength(1));
    FakeWorker.instances[0].onmessage?.({ data: { type: 'ready', engine: 'kitten' } } as MessageEvent);
    await load;

    await service.deleteAlternativeModel('kitten');
    expect(FakeWorker.instances[0].terminate).toHaveBeenCalledTimes(1);
  });
});
