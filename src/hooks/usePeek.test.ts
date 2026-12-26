// @vitest-environment jsdom
/**
 * Peek fades the Settings modal while an appearance control is being dragged,
 * so you can see the app you are actually changing instead of its effect on the
 * panel covering it.
 *
 * The whole feature rests on the release being impossible to miss. A pointerup
 * that never arrives (the pointer left the window, another element captured it,
 * the OS stole focus) would leave the panel at 8% opacity with no way back,
 * which reads as the app breaking rather than as a feature.
 *
 * So release has five independent triggers plus a timeout, and each one is
 * tested on its own. Any single survivor is enough to recover.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePeek } from './usePeek';

const peeking = () => document.documentElement.dataset.peek === 'on';

describe('usePeek', () => {
  beforeEach(() => { vi.useFakeTimers(); delete document.documentElement.dataset.peek; });
  afterEach(() => { vi.useRealTimers(); });

  it('is off to begin with', () => {
    const { result } = renderHook(() => usePeek());
    expect(result.current.peeking).toBe(false);
    expect(peeking()).toBe(false);
  });

  it('holds on pointer down and releases on pointer up', () => {
    const { result } = renderHook(() => usePeek());
    act(() => result.current.bind.onPointerDown());
    expect(peeking()).toBe(true);
    act(() => result.current.bind.onPointerUp());
    expect(peeking()).toBe(false);
  });

  it('releases on pointer cancel', () => {
    const { result } = renderHook(() => usePeek());
    act(() => result.current.bind.onPointerDown());
    act(() => result.current.bind.onPointerCancel());
    expect(peeking()).toBe(false);
  });

  it('releases when another element captures the pointer', () => {
    const { result } = renderHook(() => usePeek());
    act(() => result.current.bind.onPointerDown());
    act(() => result.current.bind.onLostPointerCapture());
    expect(peeking()).toBe(false);
  });

  it('releases when the window loses focus', () => {
    // Alt-tabbing mid-drag. The pointerup lands in another application and
    // this one never hears about it.
    const { result } = renderHook(() => usePeek());
    act(() => result.current.bind.onPointerDown());
    act(() => { window.dispatchEvent(new Event('blur')); });
    expect(peeking()).toBe(false);
  });

  it('releases on its own if every single event is missed', () => {
    const { result } = renderHook(() => usePeek());
    act(() => result.current.bind.onPointerDown());
    expect(peeking()).toBe(true);
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(peeking()).toBe(false);
  });

  it('peeks for arrow keys so the feature is not mouse-only', () => {
    const { result } = renderHook(() => usePeek());
    act(() => result.current.bind.onKeyDown({ key: 'ArrowRight' }));
    expect(peeking()).toBe(true);
    act(() => result.current.bind.onKeyUp());
    expect(peeking()).toBe(false);
  });

  it('ignores keys that do not move a slider', () => {
    // Tabbing through the panel must not strobe the whole app.
    const { result } = renderHook(() => usePeek());
    act(() => result.current.bind.onKeyDown({ key: 'Tab' }));
    expect(peeking()).toBe(false);
  });

  it('clears the flag when the component goes away mid-drag', () => {
    // Closing Settings with the mouse still down: the element that would have
    // released it no longer exists.
    const { result, unmount } = renderHook(() => usePeek());
    act(() => result.current.bind.onPointerDown());
    unmount();
    expect(peeking()).toBe(false);
  });

  it('extends the rescue timer rather than firing mid-drag', () => {
    // A slow drag past the timeout must not drop the peek under the user's
    // hand. Each new hold restarts the clock.
    const { result } = renderHook(() => usePeek());
    act(() => result.current.bind.onPointerDown());
    act(() => { vi.advanceTimersByTime(7000); });
    act(() => result.current.bind.onKeyDown({ key: 'ArrowRight' }));
    act(() => { vi.advanceTimersByTime(5000); });
    expect(peeking()).toBe(true);
  });
});
