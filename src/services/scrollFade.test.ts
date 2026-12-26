/**
 * The pure half of the scroll-fade affordance. Node-env; the DOM plumbing is on
 * the runtime checklist.
 *
 * The point of the fade is that it is *conditional*. A permanent gradient over
 * the bottom of every panel would soften the last row of a list you have
 * already scrolled to the end of, which reads as a rendering fault rather than
 * "there is more below" — so the flags are what actually matter here.
 */
import { describe, expect, it } from 'vitest';
import { fadeFlags } from './scrollFade';

describe('fadeFlags', () => {
  it('fades nothing when the content fits', () => {
    expect(fadeFlags(0, 300, 300)).toEqual({ top: 0, bottom: 0 });
    // A few stray pixels of overflow are not worth a mask.
    expect(fadeFlags(0, 305, 300)).toEqual({ top: 0, bottom: 0 });
  });

  it('fades only the bottom at the start of a long list', () => {
    expect(fadeFlags(0, 1000, 300)).toEqual({ top: 0, bottom: 1 });
  });

  it('fades both edges in the middle', () => {
    expect(fadeFlags(400, 1000, 300)).toEqual({ top: 1, bottom: 1 });
  });

  it('fades only the top at the end', () => {
    expect(fadeFlags(700, 1000, 300)).toEqual({ top: 1, bottom: 0 });
  });

  it('treats a near-miss of the end as the end', () => {
    // Smooth scrolling and fractional device pixels rarely land exactly on the
    // last pixel; without slack the bottom fade would flicker back on.
    expect(fadeFlags(698, 1000, 300)).toEqual({ top: 1, bottom: 0 });
    expect(fadeFlags(3, 1000, 300)).toEqual({ top: 0, bottom: 1 });
  });

  it('does not go negative or over-fade past the ends', () => {
    // Overscroll (rubber-banding, a stale scrollTop after a resize).
    expect(fadeFlags(-20, 1000, 300)).toEqual({ top: 0, bottom: 1 });
    expect(fadeFlags(5000, 1000, 300)).toEqual({ top: 1, bottom: 0 });
  });
});
