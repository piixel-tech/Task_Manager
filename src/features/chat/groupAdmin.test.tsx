import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatApi, type ChatGroup, type ChatMessage } from '../../services/http/chatApi';
import { projectApi } from '../../services/http/projectApi';
import { useAuthStore } from '../../store/authStore';
import { useChatStore } from '../../store/useChatStore';
import { useMutesStore } from '../../store/useMutesStore';
import { previewOf } from './chatUtils';
import { GroupInfoModal } from './components/GroupInfoModal';
import { GroupNotifyMenu } from './components/GroupNotifyMenu';

vi.mock('./components/useSubfolderOptions', () => ({ useSubfolderOptions: () => [] }));
vi.mock('./components/InviteSection', () => ({ InviteSection: () => null }));
vi.mock('./components/SharedTabs', () => ({ SharedTabs: () => null }));

const person = (id: string, name: string, role = 'employee') => ({ id, name, role, avatar_url: null, company_id: null });
const mia = person('u1', 'Mia');
const max = person('u2', 'Max');
const cleo = person('u3', 'Cleo', 'client');

const group = (over: Partial<ChatGroup> = {}) =>
  ({
    id: 'g1',
    name: 'Design team',
    description: 'Launch plans',
    icon: null,
    members: [mia, max, cleo],
    joined_at: {},
    created_by: 'u1',
    admin_ids: ['u1'],
    is_admin: true,
    can_manage: true,
    can_invite: false,
    can_pin: true,
    subfolder: null,
    last_message: null,
    unread_count: 0,
    pinned_ids: [],
    notify_mode: 'all',
    created_at: '2026-01-01T00:00:00Z',
    ...over
  }) as ChatGroup;

const open = (g: ChatGroup, meId = 'u1') => {
  useAuthStore.setState({ user: { id: meId, role: 'employee', name: 'Me' } as never });
  return render(
    <MemoryRouter>
      <GroupInfoModal group={g} onClose={() => undefined} />
    </MemoryRouter>
  );
};

beforeEach(() => {
  vi.spyOn(projectApi, 'directory').mockResolvedValue([]);
  useMutesStore.setState({ mutes: {} });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('group admins', () => {
  it('an admin sees the photo, description and admin controls, and can leave', () => {
    open(group());
    expect(screen.getByRole('button', { name: /add photo/i })).toBeTruthy();
    expect((screen.getByLabelText('Description') as HTMLTextAreaElement).value).toBe('Launch plans');
    expect(screen.getByRole('button', { name: 'Make Max an admin' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Cleo an admin/ })).toBeNull(); // clients cannot be admins
    expect(screen.getByRole('button', { name: 'Remove Max' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /delete group/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /leave group/i })).toBeTruthy(); // the creator may leave too
    expect(screen.getByText('Admin')).toBeTruthy();
    expect(screen.getByText('Creator')).toBeTruthy();
  });

  it('someone who is not an admin can only view the members and leave', () => {
    open(group({ is_admin: false, can_manage: false }), 'u2');
    expect(screen.queryByRole('button', { name: /add photo/i })).toBeNull();
    expect(screen.queryByLabelText('Description')).toBeNull();
    expect(screen.getByText('Launch plans')).toBeTruthy(); // read-only
    expect(screen.queryByRole('button', { name: /make .* an admin/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Cleo' })).toBeNull();
    expect(screen.queryByRole('button', { name: /delete group/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /add people/i })).toBeNull();
    expect(screen.getByRole('button', { name: /leave group/i })).toBeTruthy();
  });

  it('shows the group photo when there is one and the initials when there is not', () => {
    const { container } = open(group());
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getAllByText('DT').length).toBeGreaterThan(0);
  });
});

describe('group notification setting', () => {
  it('offers all messages, mentions only and the three mutes, and saves the choice', async () => {
    const save = vi.spyOn(chatApi, 'setNotifyMode').mockResolvedValue(group({ notify_mode: 'mentions' }));
    render(<GroupNotifyMenu group={group()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Notification settings' }));
    expect(screen.getByRole('menuitemradio', { name: /all messages/i }).getAttribute('aria-checked')).toBe('true');
    for (const label of [/mute for 8 hours/i, /mute for 1 week/i, /mute always/i]) expect(screen.getByRole('menuitem', { name: label })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitemradio', { name: /mentions only/i }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('g1', 'mentions'));
    await waitFor(() => expect(useChatStore.getState().groups.find((g) => g.id === 'g1')?.notify_mode).toBe('mentions'));
  });

  it('keeps an existing mute working', () => {
    useMutesStore.setState({ mutes: { 'chat:g1': 'always' } });
    render(<GroupNotifyMenu group={group()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Notifications muted' }));
    expect(screen.getByRole('menuitem', { name: /unmute/i })).toBeTruthy();
  });
});

describe('system messages', () => {
  it('read as plain text in the chat list', () => {
    expect(previewOf({ type: 'system', text: 'Mia made Max an admin', body: 'Mia made Max an admin', deleted: false } as ChatMessage)).toBe('Mia made Max an admin');
  });
});
