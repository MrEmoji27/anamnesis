import { describe, expect, it } from 'vitest';
import { getTtsThreadCount, resolveLocalInferenceThreads, runtimeSupportsWasmThreads } from './ttsResources';

describe('getTtsThreadCount', () => {
  it('keeps locked local inference at the four-thread safety cap', () => {
    expect(getTtsThreadCount({ profile: 'high', unlocked: false, maxThreads: 32 }, 16, true)).toBe(4);
  });

  it('allows the exact unlocked budget up to hardware concurrency', () => {
    expect(getTtsThreadCount({ profile: 'balanced', unlocked: true, maxThreads: 12 }, 16, true)).toBe(12);
    expect(getTtsThreadCount({ profile: 'balanced', unlocked: true, maxThreads: 32 }, 8, true)).toBe(8);
  });

  it('uses one thread when cross-origin isolation is unavailable', () => {
    expect(getTtsThreadCount({ profile: 'high', unlocked: true, maxThreads: 16 }, 16, false)).toBe(1);
  });
});

describe('WebView2 single-thread guard', () => {
  it('detects WebView2 (Edge-based) runtimes', () => {
    expect(runtimeSupportsWasmThreads('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/151.0.0.0 Safari/537.36 Edg/151.0.4129.93')).toBe(false);
    expect(runtimeSupportsWasmThreads('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36')).toBe(true);
  });

  it('pins local inference to one thread under WebView2 even when unlocked', () => {
    const cfg = { profile: 'high' as const, unlocked: true, maxThreads: 16 };
    expect(resolveLocalInferenceThreads(cfg, 16, true, 'Chrome/151 Edg/151.0.4129.93')).toBe(1);
    expect(resolveLocalInferenceThreads(cfg, 16, true, 'Chrome/140.0 Safari/537.36')).toBe(16);
  });
});
