// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  readonly state = 'running';
  readonly destination = {};
  readonly close = vi.fn(async () => undefined);
  readonly resume = vi.fn(async () => undefined);
  readonly createGain = vi.fn(() => ({
    gain: { value: 1 },
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));

  constructor() {
    FakeAudioContext.instances.push(this);
  }
}

class ThrowingWorker {
  constructor() {
    throw new Error('worker spawn failed');
  }
}

async function expectContextIsClosedOnWorkerSetupFailure(modulePath: './kokoroTts' | './alternativeTts'): Promise<void> {
  vi.resetModules();
  FakeAudioContext.instances = [];
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('Worker', ThrowingWorker);

  const service = await import(modulePath);
  const promise = modulePath === './kokoroTts'
    ? service.speakWithKokoro('hello')
    : service.speakWithAlternative('kitten', 'hello');

  await expect(promise).rejects.toThrow('worker spawn failed');
  expect(FakeAudioContext.instances).toHaveLength(1);
  expect(FakeAudioContext.instances[0].close).toHaveBeenCalledTimes(1);
}

describe('TTS AudioContext lifecycle', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('closes a Kokoro context when worker setup fails', async () => {
    await expectContextIsClosedOnWorkerSetupFailure('./kokoroTts');
  });

  it('closes a Kitten context when worker setup fails', async () => {
    await expectContextIsClosedOnWorkerSetupFailure('./alternativeTts');
  });
});
