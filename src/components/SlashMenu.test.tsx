// @vitest-environment jsdom
/**
 * v0.8.8 - the slash menu follows the keyboard.
 *
 * Reported as "the / block is not movable thru keyboard and only thru mouse it
 * actually scrolls". The arrow keys were never the problem: RichEditor's
 * capture-phase handler moves the index and `.is-active` moves with it. The
 * menu is `max-height: 300px; overflow-y: auto` with sixteen commands in it,
 * and nothing ever scrolled the highlighted item back into view — so past the
 * eighth entry the selection was below the fold and the menu looked frozen.
 *
 * jsdom has no layout and no scrollIntoView, so these assert the call rather
 * than a scroll position. That is the whole of the fix: the browser decides
 * how far to scroll, `block: 'nearest'` decides that it is the least possible.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { SLASH_COMMANDS, SlashMenu } from './SlashMenu';

const scrollIntoView = vi.fn();

beforeEach(() => {
  scrollIntoView.mockClear();
  // jsdom does not implement it; every element gets the same spy.
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(cleanup);

const renderAt = (index: number, items = SLASH_COMMANDS) =>
  render(
    <SlashMenu
      items={items}
      index={index}
      left={0}
      top={0}
      onPick={() => {}}
      onHoverIndex={() => {}}
    />,
  );

describe('the slash menu keeps the selection visible', () => {
  it('scrolls the highlighted item into view when it is selected', () => {
    renderAt(9);
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('asks for the least scrolling that works', () => {
    // 'nearest' leaves an already-visible item alone, which is what stops the
    // mouse fighting the list: hovering an item cannot scroll it under the
    // cursor when it is fully visible already.
    renderAt(9);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('scrolls the item that is actually active, not the first one', () => {
    const { container } = renderAt(9);
    const active = container.querySelector('.slash-menu__item.is-active');
    expect(active).toBeTruthy();
    expect(active!.textContent).toContain(SLASH_COMMANDS[9].label);
  });

  it('re-scrolls when filtering changes the list under a held index', () => {
    // Typing narrows the list and RichEditor resets the index to 0. When it was
    // already 0 the index prop does not change, so an effect keyed only on the
    // index would leave the container scrolled where the old list left it.
    const { rerender } = renderAt(0);
    scrollIntoView.mockClear();
    rerender(
      <SlashMenu
        items={SLASH_COMMANDS.slice(0, 3)}
        index={0}
        left={0}
        top={0}
        onPick={() => {}}
        onHoverIndex={() => {}}
      />,
    );
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('does nothing at all when there is nothing to show', () => {
    const { container } = renderAt(0, []);
    expect(container.firstChild).toBeNull();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
