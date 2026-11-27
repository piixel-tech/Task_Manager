import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatGroup } from '../../services/http/chatApi';
import { ChatRowMenu } from './components/ChatRowMenu';

const group = { id: 'g1', name: 'Team', unread_count: 0, members: [] } as unknown as ChatGroup;

/** jsdom has no layout: the dots are given a place on the screen so the menu can be positioned from it. */
const dotsAt = (rect: Partial<DOMRect>) =>
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return (this.getAttribute('aria-label') === 'Chat options' ? { top: 0, left: 0, width: 24, height: 24, x: 0, y: 0, ...rect, toJSON: () => ({}) } : { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = (onOpenChange = vi.fn()) => {
  render(
    <div style={{ overflow: 'hidden' }} data-testid="row">
      <ChatRowMenu group={group} onPin={vi.fn()} onArchive={vi.fn()} onToggleUnread={vi.fn()} onOpenChange={onOpenChange} />
    </div>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Chat options' }));
  return { menu: screen.getByRole('menu'), onOpenChange };
};

describe('chat row menu', () => {
  it('is drawn on top of the page (in a portal), not inside the clipped row', () => {
    dotsAt({ top: 100, bottom: 124, right: 400 });
    const { menu } = open();
    expect(menu.parentElement).toBe(document.body);
    expect(screen.getByTestId('row').contains(menu)).toBe(false);
    expect(menu.style.position === '' ? menu.className : 'fixed').toContain('fixed');
  });

  it('opens below the dots when there is room, lined up with their right edge', () => {
    dotsAt({ top: 100, bottom: 124, right: 400 });
    const { menu } = open();
    expect(menu.style.top).toBe('130px'); // 124 + 6
    expect(menu.style.bottom).toBe('');
    expect(menu.style.left).toBe('192px'); // 400 - 208
  });

  it('opens above the dots when the screen has no room below', () => {
    dotsAt({ top: window.innerHeight - 40, bottom: window.innerHeight - 16, right: 400 });
    const { menu } = open();
    expect(menu.style.top).toBe('');
    expect(menu.style.bottom).toBe('46px'); // the dots are 40px from the bottom edge, plus the 6px gap
  });

  it('keeps the menu inside the screen at the left edge', () => {
    dotsAt({ top: 100, bottom: 124, right: 60 });
    const { menu } = open();
    expect(menu.style.left).toBe('8px');
  });

  it('tells the row while it is open (so the time stays hidden) and closes on Escape, outside clicks and choosing', () => {
    dotsAt({ top: 100, bottom: 124, right: 400 });
    const { onOpenChange } = open();
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByRole('button', { name: 'Chat options' }));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Chat options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
