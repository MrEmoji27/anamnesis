import { backgroundStorage, type BackgroundRecord } from './mediaStorage';
import {
  backgroundVars,
  linkedFileUrl,
  parseBackgroundId,
  presetMotion,
  reducedMotionQuery,
  shouldAnimate,
  type ResolvedLayer,
} from './backgroundService';
import { constellationSvg } from './constellations';
import { SHAPES, SPIN, type ShapeId } from './asciiArt';
import { createFrameLoop, type FrameLoop } from './frameLoop';
import {
  cssColorToInt,
  startVanta,
  stopVanta,
  type VantaEffectId,
  type VantaHandle,
  type VantaPalette,
} from './vantaBackdrop';
import { findPreset } from './backgroundService';
import type { Settings } from './settingsService';

/* ══ v0.8.0 — background layers (the imperative half) ════════════════
 *
 * Everything that has to touch the DOM or hold a URL open lives here: the
 * object-URL pool, the <video> element for clips, and the two crossfading
 * layers for the slideshow. All of it is created imperatively and appended to
 * <body> rather than rendered by React, for the same reason the still layer is
 * pure CSS — it has to survive the lock screen, the loading state and the crash
 * boundary, none of which render the app shell.
 *
 * Resource rules this file exists to enforce:
 *   - never hold a URL open for a wallpaper that is not on screen;
 *   - never create a video decoder for a wallpaper shown as a still;
 *   - never keep a decoder or a slideshow timer running while the window is
 *     hidden.
 */

const MIN_SLIDE_SECONDS = 3;
const MAX_SLIDE_SECONDS = 3600;

// ── URL pool ────────────────────────────────────────────────────────────────
// Keyed so the same blob is not re-minted on every settings change (a slider
// drag would otherwise leak one object URL per tick — they live until the
// document unloads). Linked files resolve to an asset:// URL, which must NOT be
// revoked; the flag keeps the two apart.

type Handle = { url: string; revocable: boolean };
const pool = new Map<string, Handle>();

function acquireBlob(key: string, blob: Blob): string {
  const existing = pool.get(key);
  if (existing) return existing.url;
  const url = URL.createObjectURL(blob);
  pool.set(key, { url, revocable: true });
  return url;
}

async function acquireLinked(key: string, path: string): Promise<string> {
  const existing = pool.get(key);
  if (existing) return existing.url;
  const url = await linkedFileUrl(path);
  pool.set(key, { url, revocable: false });
  return url;
}

function retainOnly(keys: Set<string>) {
  for (const [key, handle] of pool) {
    if (keys.has(key)) continue;
    if (handle.revocable) URL.revokeObjectURL(handle.url);
    pool.delete(key);
  }
}

// ── Resolving one record ────────────────────────────────────────────────────

type Resolved = { layer: ResolvedLayer; key: string };

/**
 * Turn a stored record into something paintable.
 *
 * The `animate` branch is the whole point of the poster: a clip (or GIF) shown
 * as a still resolves to a plain *image*, so no <video> is created and no
 * decoder runs. Only a wallpaper actually looping pays for one.
 */
async function resolveRecord(rec: BackgroundRecord, animate: boolean): Promise<Resolved | null> {
  const wantsStill = !animate && !!rec.poster && (rec.kind === 'video' || !!rec.animated);
  if (wantsStill) {
    return { layer: { kind: 'image', url: acquireBlob(`${rec.id}:poster`, rec.poster!) }, key: `${rec.id}:poster` };
  }

  const key = `${rec.id}:main`;
  let url: string;
  if (rec.source === 'linked') {
    if (!rec.path) return null;
    url = await acquireLinked(key, rec.path);
  } else {
    if (!rec.blob) return null;
    url = acquireBlob(key, rec.blob);
  }
  return { layer: { kind: rec.kind === 'video' ? 'video' : 'image', url }, key };
}

async function loadRecord(id: string): Promise<BackgroundRecord | null> {
  try {
    return await backgroundStorage.get(id);
  } catch {
    return null;
  }
}

// ── Shared visibility handling ──────────────────────────────────────────────

let visibilityAttached = false;

function onVisibilityChange() {
  if (document.hidden) {
    videoEl?.pause();
    stopSlideTimer();
  } else {
    if (videoEl?.dataset.motion === 'on') void videoEl.play().catch(() => {});
    startSlideTimer();
  }
}

function ensureVisibilityWatch() {
  if (visibilityAttached) return;
  document.addEventListener('visibilitychange', onVisibilityChange);
  visibilityAttached = true;
}

function releaseVisibilityWatch() {
  if (!visibilityAttached || videoEl || slideEls) return;
  document.removeEventListener('visibilitychange', onVisibilityChange);
  visibilityAttached = false;
}

// ── The <video> layer ───────────────────────────────────────────────────────

let videoEl: HTMLVideoElement | null = null;

function unmountVideo() {
  if (!videoEl) return;
  videoEl.pause();
  // Detach the source before dropping the element, or Chromium can keep the
  // decoder (and the blob) alive until GC gets around to it.
  videoEl.removeAttribute('src');
  videoEl.load();
  videoEl.remove();
  videoEl = null;
  releaseVisibilityWatch();
}

function mountVideo(url: string, animate: boolean) {
  if (!videoEl) {
    videoEl = document.createElement('video');
    videoEl.className = 'app-bg-video';
    videoEl.loop = true;
    videoEl.muted = true;          // a wallpaper must never make noise…
    videoEl.defaultMuted = true;   // …including on the very first frame
    videoEl.playsInline = true;
    videoEl.setAttribute('aria-hidden', 'true');
    videoEl.disablePictureInPicture = true;
    document.body.appendChild(videoEl);
    ensureVisibilityWatch();
  }
  // Only buffer ahead for a clip that is actually going to play. A paused one
  // is here because there was no poster to fall back on, so metadata is enough.
  videoEl.preload = animate ? 'auto' : 'metadata';
  if (videoEl.getAttribute('src') !== url) {
    videoEl.src = url;
    videoEl.load();
  }
  videoEl.dataset.motion = animate ? 'on' : 'off';
  if (animate && !document.hidden) {
    // Autoplay can still be refused (a policy quirk, a codec the WebView lacks);
    // the paused first frame is a fine fallback, so swallow it.
    void videoEl.play().catch(() => {});
  } else {
    videoEl.pause();
  }
}

// ── The night sky layer ─────────────────────────────────────────────────────
// Real elements, because the whole point is that each constellation has its
// own opacity and CSS cannot animate one background-image layer's opacity.
// Nothing here translates: the sky is fixed and only the light changes.

let starsEl: HTMLDivElement | null = null;

/** How long one full round of constellations takes. */
const SKY_CYCLE_SECONDS = 72;

function unmountStars() {
  if (!starsEl) return;
  starsEl.remove();
  starsEl = null;
}

function mountStars(animate: boolean) {
  if (!starsEl) {
    starsEl = document.createElement('div');
    starsEl.className = 'app-bg-stars';
    starsEl.setAttribute('aria-hidden', 'true');
    // Built once. It is static markup from two constant tables -- no user
    // input reaches it -- and rebuilding on every settings change would
    // restart every animation mid-fade.
    starsEl.innerHTML = constellationSvg(SKY_CYCLE_SECONDS);
    document.body.appendChild(starsEl);
  }
  // Motion off holds the sky on one frame, the same bargain the slideshow and
  // the clip make: the wallpaper is still there, it just stops changing.
  starsEl.dataset.motion = animate ? 'on' : 'off';
}

// ── The Animated layer ──────────────────────────────────────────────────────
// A real render loop, and the only thing in this file that costs anything while
// it sits there. Everything else is a compositor transform or a static SVG; a
// rotating solid cannot be either, which is the whole reason these presets are
// a separate group in the picker rather than more of the "Moving" ones.
//
// Three things keep the cost honest: it runs at 24fps rather than the display
// rate, it stops dead when the window is hidden, and motion-off renders a
// single frame and then nothing at all.

let asciiEl: HTMLPreElement | null = null;
let asciiLoop: FrameLoop | null = null;
let asciiShape: ShapeId = 'torus';
let asciiCols = 96;
let asciiRows = 32;
/** Character width over line height, measured. See `Aspect` in asciiArt. */
let asciiAspect = 0.5;
let asciiA = 0;
let asciiB = 0;
let asciiSpeed = 1;

/**
 * Frames per second.
 *
 * This has been 24, then 30, then 60, and is now 48. The rises were all for
 * the same reason: against a 144Hz screen, sitting next to Moving presets that
 * the compositor runs at the full refresh rate, a slow cap reads as stepping
 * rather than turning. 24 and 30 both did.
 *
 * 48 rather than 60 buys two things. It is an exact divisor of 144, so every
 * wallpaper frame lands on the same number of display frames -- 60 does not
 * divide, and straddles them 2-3-2-3, which is a judder of its own even though
 * the average rate is right. And it is a fifth off the cost: the dearest shape
 * goes from about a fifth of one core to about an eighth.
 *
 * The whole cost is here and in the DOM write, which is about half a
 * millisecond of each frame -- replacing five thousand characters of text was
 * the first suspect and it was never the expensive part.
 */
const ASCII_FPS = 48;

function unmountAscii() {
  stopAscii();
  asciiLoop = null;
  if (!asciiEl) return;
  asciiEl.remove();
  asciiEl = null;
  window.removeEventListener('resize', sizeAscii);
  releaseVisibilityWatch();
}

/**
 * Work out how many characters fit, by measuring one.
 *
 * A monospace advance is near enough 0.6em for most faces and not for all of
 * them, and being wrong shows up as a shape that is stretched or that runs off
 * the edge. Measuring a probe costs one layout on mount and on resize.
 */
function sizeAscii() {
  if (!asciiEl) return;
  const probe = document.createElement('span');
  probe.textContent = '0'.repeat(50);
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
  asciiEl.appendChild(probe);
  const charW = probe.getBoundingClientRect().width / 50;
  probe.remove();

  const style = getComputedStyle(asciiEl);
  const lineH = parseFloat(style.lineHeight) || parseFloat(style.fontSize) || 16;
  if (charW > 0) asciiCols = Math.max(24, Math.floor(window.innerWidth / charW));
  if (lineH > 0) asciiRows = Math.max(12, Math.floor(window.innerHeight / lineH));
  // Both numbers are already here, so the shapes get the real ratio instead of
  // assuming one. Assuming 0.5 against an actual 0.54 drew everything about
  // eight per cent too tall.
  if (charW > 0 && lineH > 0) asciiAspect = charW / lineH;
}

function drawAscii() {
  if (!asciiEl) return;
  asciiEl.textContent =
    SHAPES[asciiShape](asciiCols, asciiRows, asciiA, asciiB, asciiAspect).text;
}

/**
 * The render loop, which is not this module's problem any more.
 *
 * This was a hand-rolled pairing of a timer and a frame callback, with a
 * deadline, a slack, and the quiet-while-typing gain -- all of which the WebGL
 * backdrop needed too and had its own subtly different copy of. Both got the
 * timing wrong in ways that looked correct on an average. It lives in
 * `frameLoop` now, once, with tests.
 */
function ensureAsciiLoop(): FrameLoop {
  if (asciiLoop) return asciiLoop;
  asciiLoop = createFrameLoop({
    fps: ASCII_FPS,
    onFrame: (dtMs, gain) => {
      const spin = SPIN[asciiShape];
      // Real elapsed time, so the shape turns at the same speed whatever
      // cadence delivered the frame; scaled by the gain, so it eases to a stop
      // while somebody is typing rather than stopping dead.
      const dt = (dtMs / 1000) * asciiSpeed * gain;
      asciiA += spin.a * dt;
      asciiB += spin.b * dt;
      drawAscii();
    },
  });
  return asciiLoop;
}

function startAscii() {
  ensureAsciiLoop().start();
}

function stopAscii() {
  asciiLoop?.stop();
}

function mountAscii(shape: ShapeId, animate: boolean, speed: number) {
  if (!asciiEl) {
    asciiEl = document.createElement('pre');
    asciiEl.className = 'app-bg-ascii';
    asciiEl.setAttribute('aria-hidden', 'true');
    document.body.appendChild(asciiEl);
    window.addEventListener('resize', sizeAscii);
    ensureVisibilityWatch();
  }
  asciiShape = shape;
  asciiSpeed = speed;
  sizeAscii();

  if (animate) {
    startAscii();
  } else {
    // One frame, then nothing. A blank wallpaper would not be honouring
    // "less motion", it would be removing the feature.
    stopAscii();
    drawAscii();
  }
}

// ── The WebGL backdrop ──────────────────────────────────────────────────────
// Vanta, and the only third-party rendering in the app. Mounted the same way
// the video layer is, and torn down just as eagerly: a GPU context left running
// behind a wallpaper nobody chose is the expensive kind of leak.

let vantaEl: HTMLDivElement | null = null;
let vantaHandle: VantaHandle | null = null;
let vantaCurrent: VantaEffectId | null = null;
let vantaStarting = false;

function unmountVanta() {
  stopVanta(vantaHandle);
  vantaHandle = null;
  vantaCurrent = null;
  if (!vantaEl) return;
  vantaEl.remove();
  vantaEl = null;
  releaseVisibilityWatch();
}

/** The theme's own colours, as the integers Vanta wants. */
function vantaPalette(root: HTMLElement): VantaPalette {
  const style = getComputedStyle(root);
  const pick = (name: string, fallback: number) =>
    cssColorToInt(style.getPropertyValue(name)) ?? fallback;
  return {
    highlight: pick('--accent', 0x3e7d6a),
    midtone: pick('--accent-soft', 0xb9d0bf),
    base: pick('--paper', 0xe8e3d7),
  };
}

async function mountVanta(id: VantaEffectId, animate: boolean, root: HTMLElement) {
  if (!animate) {
    // No paused first frame to fall back on the way a clip has: an effect that
    // is not running has nothing on screen. Motion off means no backdrop.
    unmountVanta();
    return;
  }
  if (vantaCurrent === id && vantaHandle) return;
  // Starting is asynchronous, and a fast run through the picker can call this
  // again before the first import resolves. Without the latch, two contexts
  // start and only the second is ever torn down.
  if (vantaStarting) return;

  stopVanta(vantaHandle);
  vantaHandle = null;

  if (!vantaEl) {
    vantaEl = document.createElement('div');
    vantaEl.className = 'app-bg-vanta';
    vantaEl.setAttribute('aria-hidden', 'true');
    document.body.appendChild(vantaEl);
    ensureVisibilityWatch();
  }

  vantaStarting = true;
  try {
    // Stillness while typing comes with the shared frame loop that drives it;
    // there is nothing to pass in. A drifting haze is not the loudest thing on
    // screen, but freezing it while somebody types is free, and fog has no hard
    // edges so stopping and starting it is invisible.
    const handle = await startVanta(id, vantaEl, vantaPalette(root));
    // The selection may have moved on while three.js was loading.
    if (!vantaEl) { stopVanta(handle); return; }
    vantaHandle = handle;
    vantaCurrent = handle ? id : null;
    if (!handle) unmountVanta();     // WebGL refused; leave no empty layer
  } finally {
    vantaStarting = false;
  }
}

// ── The slideshow layers ────────────────────────────────────────────────────
// Two stacked divs that crossfade, because `background-image` cannot be
// transitioned. Only the visible slide and the one being faded in are ever
// held open.

let slideEls: [HTMLDivElement, HTMLDivElement] | null = null;
let slideFront = 0;
let slideIndex = 0;
let slideIds: string[] = [];
let slideTimer: ReturnType<typeof setInterval> | null = null;
let slidePeriodMs = 20_000;
let slideAdvancing = false;

function ensureSlides(): [HTMLDivElement, HTMLDivElement] {
  if (slideEls) return slideEls;
  const make = () => {
    const el = document.createElement('div');
    el.className = 'app-bg-slide';
    el.setAttribute('aria-hidden', 'true');
    el.dataset.front = 'false';
    document.body.appendChild(el);
    return el;
  };
  slideEls = [make(), make()];
  slideFront = 0;
  ensureVisibilityWatch();
  return slideEls;
}

function unmountSlides() {
  stopSlideTimer();
  if (!slideEls) return;
  for (const el of slideEls) el.remove();
  slideEls = null;
  slideIds = [];
  slideIndex = 0;
  releaseVisibilityWatch();
}

function stopSlideTimer() {
  if (slideTimer) clearInterval(slideTimer);
  slideTimer = null;
}

function startSlideTimer() {
  stopSlideTimer();
  if (!slideEls || slideIds.length < 2 || document.hidden) return;
  slideTimer = setInterval(() => { void advanceSlide(); }, slidePeriodMs);
}

/** Paint slide `index` onto the back layer and bring it forward. */
async function showSlide(index: number, immediate: boolean) {
  const els = ensureSlides();
  const id = slideIds[index];
  if (!id) return;
  const rec = await loadRecord(id);
  if (!rec) return;
  // A slideshow of stills only: a clip belongs to the <video> layer, and
  // rotating decoders would defeat the point of keeping this cheap.
  if (rec.kind === 'video') return;
  const resolved = await resolveRecord(rec, false);
  if (!resolved || resolved.layer.kind !== 'image') return;

  const target = immediate ? slideFront : 1 - slideFront;
  els[target].style.backgroundImage = `url("${resolved.layer.url}")`;
  if (!immediate) {
    els[target].dataset.front = 'true';
    els[slideFront].dataset.front = 'false';
    slideFront = target;
  } else {
    els[target].dataset.front = 'true';
    els[1 - target].dataset.front = 'false';
  }
  slideIndex = index;

  // Hold open only what is on screen plus the frame being faded in.
  retainOnly(new Set([resolved.key, ...(currentKey ? [currentKey] : [])]));
  currentKey = resolved.key;
}

let currentKey: string | null = null;

async function advanceSlide() {
  if (slideAdvancing || slideIds.length < 2) return;
  slideAdvancing = true;
  try {
    await showSlide((slideIndex + 1) % slideIds.length, false);
  } finally {
    slideAdvancing = false;
  }
}

// ── Apply ───────────────────────────────────────────────────────────────────

let lastSettings: Settings | null = null;
let motionWatchAttached = false;

/** Re-apply when the OS reduced-motion setting flips, so a running clip or
 *  slideshow stops (or resumes) without the user reopening Settings. */
function attachMotionWatch() {
  if (motionWatchAttached) return;
  const mq = reducedMotionQuery();
  if (!mq) return;
  const handler = () => { if (lastSettings) void applyBackground(lastSettings); };
  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', handler);
  else mq.addListener(handler); // older WebKit
  motionWatchAttached = true;
}

function writeVars(settings: Settings, resolved: ResolvedLayer | null, root: HTMLElement) {
  const vars = backgroundVars(settings, resolved);
  for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);

  // Animated presets are driven by an attribute rather than a var, because an
  // animation name cannot come from a custom property.
  const motion = presetMotion(settings);
  if (motion) root.dataset.bgAnim = motion;
  else delete root.dataset.bgAnim;
}

/** Resolve the wallpaper and write its CSS vars. Safe to call on every settings
 *  change; the pool and the layer elements are reused across calls. */
export async function applyBackground(settings: Settings, root: HTMLElement = document.documentElement) {
  lastSettings = settings;
  attachMotionWatch();

  const target = parseBackgroundId(settings.background);
  const animate = shouldAnimate(settings);

  // The sky belongs to exactly one preset, so every other path takes it down.
  const wantsStars = target.kind === 'preset' && findPreset(target.id)?.layer === 'stars';
  if (wantsStars) mountStars(animate); else unmountStars();

  // The rendered shapes. `shape` on the preset names which one; nothing else
  // in the app mounts this layer, so every other path takes it down.
  const backdrop = target.kind === 'preset' ? findPreset(target.id)?.backdrop : undefined;
  if (backdrop) void mountVanta(backdrop, animate, root); else unmountVanta();

  const shape = target.kind === 'preset' ? findPreset(target.id)?.shape : undefined;
  if (shape) {
    // The same clamp settingsService applies when it writes --bg-motion-speed,
    // so the slider means one thing whether a wallpaper is driven by CSS or by
    // this loop.
    const speed = Math.min(3, Math.max(0.25, settings.bgMotionSpeed || 1));
    mountAscii(shape, animate, speed);
  } else unmountAscii();

  if (target.kind === 'slideshow') {
    unmountVideo();
    const ids = (settings.slideshowIds ?? []).filter(Boolean);
    slidePeriodMs = Math.min(MAX_SLIDE_SECONDS, Math.max(MIN_SLIDE_SECONDS,
      Math.round(settings.slideshowSeconds || 20))) * 1000;

    if (ids.length === 0) {
      unmountSlides();
      retainOnly(new Set());
      currentKey = null;
      writeVars(settings, null, root);
      return;
    }

    const changed = ids.join('|') !== slideIds.join('|');
    slideIds = ids;
    ensureSlides();
    if (changed || slideIndex >= ids.length) {
      slideIndex = 0;
      await showSlide(0, true);
    }
    // Motion off (or the OS asking for less) holds it on one frame rather than
    // silently turning into a very slow animation.
    if (animate) startSlideTimer();
    else stopSlideTimer();

    writeVars(settings, { kind: 'slideshow' }, root);
    return;
  }

  unmountSlides();

  if (target.kind !== 'custom') {
    unmountVideo();
    retainOnly(new Set());
    currentKey = null;
    writeVars(settings, null, root);
    return;
  }

  const rec = await loadRecord(target.id);
  const resolved = rec ? await resolveRecord(rec, animate) : null;

  if (!resolved) {
    unmountVideo();
    retainOnly(new Set());
    currentKey = null;
    writeVars(settings, null, root);
    return;
  }

  retainOnly(new Set([resolved.key]));
  currentKey = resolved.key;

  if (resolved.layer.kind === 'video') mountVideo(resolved.layer.url, animate);
  else unmountVideo();

  writeVars(settings, resolved.layer, root);
}
