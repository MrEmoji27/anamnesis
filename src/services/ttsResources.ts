export type TtsResourceProfile = 'low' | 'balanced' | 'high';

export const DEFAULT_TTS_THREAD_CAP = 4;

export type TtsResourceConfig = {
  profile: TtsResourceProfile;
  unlocked: boolean;
  maxThreads: number;
};

export function getTtsThreadCount(
  config: TtsResourceConfig,
  hardwareConcurrency: number,
  isolated: boolean,
): number {
  if (!isolated) return 1;
  const cores = Math.max(1, Math.floor(hardwareConcurrency || 1));
  if (config.unlocked) {
    return Math.min(cores, Math.max(1, Math.floor(config.maxThreads || 1)));
  }
  const preset = config.profile === 'low' ? 1 : DEFAULT_TTS_THREAD_CAP;
  return Math.min(cores, preset, DEFAULT_TTS_THREAD_CAP);
}

/**
 * WebView2 (the packaged Windows app) crashes when ONNX spawns pthread
 * workers — every inference fails with an opaque Event. Until that is fixed
 * upstream, local inference stays single-threaded there. Regular browsers
 * (dev server, tests) keep multi-threaded allocation.
 */
export function runtimeSupportsWasmThreads(userAgent: string): boolean {
  return !/Edg\//.test(userAgent);
}

/** Single source of truth used by every local-AI worker. */
export function resolveLocalInferenceThreads(
  config: TtsResourceConfig,
  hardwareConcurrency: number,
  isolated: boolean,
  userAgent: string,
): number {
  if (!runtimeSupportsWasmThreads(userAgent)) return 1;
  return getTtsThreadCount(config, hardwareConcurrency, isolated);
}

/**
 * WebView2 sometimes kills a freshly spawned inference worker with an
 * event-shaped error ("Uncaught [object Event]" / "Worker error"). A retry on
 * a fresh worker succeeds, so callers treat these as recoverable.
 */
export function isRecoverableWorkerError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes('Uncaught') || message.includes('Worker error');
}
