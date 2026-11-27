import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatGroup } from '../../services/http/chatApi';
import { useAuthStore } from '../../store/authStore';
import { useChatStore } from '../../store/useChatStore';
import { ChatWorkspace } from './components/ChatWorkspace';

// Only the layout is under test: the conversation and the info panel are stand-ins with the same buttons.
vi.mock('./components/Conversation', () => ({
  Conversation: ({ group, onTogglePanel, panelOpen }: { group: ChatGroup; onTogglePanel?: () => void; panelOpen?: boolean }) => (
    <div>
      <h2>Conversation {group.name}</h2>
      <button type="button" aria-label={panelOpen ? 'Hide chat info' : 'Show chat info'} onClick={onTogglePanel} />
    </div>
  )
}));
vi.mock('./components/ChatInfoPanel', () => ({
  ChatInfoPanel: ({ onClose }: { onClose?: () => void }) => (
    <div>
      <p>Info panel</p>
      {onClose && <button type="button" aria-label="Close chat info" onClick={onClose} />}
    </div>
  )
}));
vi.mock('./components/GroupList', async () => {
  const R = await import('react');
  return {
    GroupList: ({ onSelect, onCollapse }: { onSelect: (id: string) => void; onCollapse?: () => void }) => (
      <div>
        <button type="button" onClick={() => onSelect('g1')}>
          open g1
        </button>
        <button type="button" onClick={() => onSelect('g2')}>
          open g2
        </button>
        {onCollapse && <button type="button" aria-label="Hide chat list" onClick={onCollapse} />}
        {R.createElement('span', null, 'list')}
      </div>
    )
  };
});
vi.mock('../../services/socket', () => ({ socket: { send: vi.fn(), on: () => () => undefined } }));

const group = (id: string): ChatGroup => ({ id, name: id, members: [], pinned_ids: [], joined_at: {}, created_at: '2026-01-01T00:00:00Z' }) as unknown as ChatGroup;

const open = () =>
  render(
    <MemoryRouter>
      <ChatWorkspace canCreate />
    </MemoryRouter>
  );

beforeEach(() => {
  localStorage.clear();
  useAuthStore.setState({ user: { id: 'u1', role: 'employee', name: 'Mia' } as never });
  useChatStore.setState({ groups: [group('g1'), group('g2')], groupsLoaded: true, activeId: null, threads: {} });
  vi.spyOn(useChatStore.getState(), 'openThread').mockResolvedValue();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const infoOpen = () => screen.getByText('Info panel').closest('aside')!.getAttribute('aria-hidden') === 'false';

describe('chat info panel', () => {
  it('is closed when a conversation opens, opens from the info button, and closes with the X or the same button', async () => {
    open();
    fireEvent.click(screen.getByText('open g1'));
    await screen.findByText('Conversation g1');
    expect(infoOpen()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Show chat info' }));
    expect(infoOpen()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close chat info' }));
    expect(infoOpen()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Show chat info' }));
    expect(infoOpen()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Hide chat info' }));
    expect(infoOpen()).toBe(false);
  });

  it('starts closed again on another conversation', async () => {
    open();
    fireEvent.click(screen.getByText('open g1'));
    await screen.findByText('Conversation g1');
    fireEvent.click(screen.getByRole('button', { name: 'Show chat info' }));
    expect(infoOpen()).toBe(true);
    fireEvent.click(screen.getByText('open g2'));
    await screen.findByText('Conversation g2');
    await waitFor(() => expect(infoOpen()).toBe(false));
  });
});

describe('chat list collapse', () => {
  it('folds the list away, leaves a strip to bring it back, and remembers the choice for this person only', async () => {
    const first = open();
    fireEvent.click(screen.getByText('open g1'));
    await screen.findByText('Conversation g1');
    expect(screen.queryByRole('button', { name: 'Show chat list' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hide chat list' }));
    expect(screen.getByRole('button', { name: 'Show chat list' })).toBeTruthy();
    expect(screen.getByText('list').closest('aside')!.className).toMatch(/\bhidden\b/);
    expect(localStorage.getItem('tm-chat-list-collapsed:u1')).toBe('1');

    first.unmount(); // another visit, same person: still folded
    open();
    expect(screen.getByRole('button', { name: 'Show chat list' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show chat list' }));
    expect(screen.queryByRole('button', { name: 'Show chat list' })).toBeNull();
    expect(localStorage.getItem('tm-chat-list-collapsed:u1')).toBe('0');
    cleanup();

    useAuthStore.setState({ user: { id: 'u2', role: 'employee', name: 'Max' } as never });
    localStorage.setItem('tm-chat-list-collapsed:u1', '1');
    open();
    expect(screen.queryByRole('button', { name: 'Show chat list' })).toBeNull(); // someone else is not affected
  });
});
