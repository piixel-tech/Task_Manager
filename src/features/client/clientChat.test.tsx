import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GroupList } from '../chat/components/GroupList';
import { inProject } from '../chat/chatUtils';
import { ClientNewChatModal } from './components/ClientNewChatModal';
import { chatApi, type ChatGroup } from '../../services/http/chatApi';

const person = (id: string, name: string, role: string) => ({ id, name, avatar_url: null, role, company_id: null });

const chat: ChatGroup = {
  id: 'g1', name: 'Acme design', members: [person('u1', 'Mia', 'employee'), person('k1', 'Cleo', 'client'), person('u2', 'Max', 'employee')],
  joined_at: {}, created_by: 'u1', subfolder: null, last_message: null, unread_count: 0, can_manage: false, can_invite: false, can_pin: false,
  pinned_ids: [], created_at: '2026-12-01T10:00:00Z', has_client: true
};

const list = (meId: string) =>
  render(
    <MemoryRouter>
      <GroupList groups={[chat]} loaded activeId={null} meId={meId} onSelect={() => {}} onNew={() => {}} newKind="message" />
    </MemoryRouter>
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('client chats', () => {
  it('tags a chat with a client for the team only', () => {
    list('u1');
    expect(screen.getByText('Client')).toBeTruthy();
    cleanup();
    list('k1');
    expect(screen.queryByText('Client')).toBeNull();
    expect(screen.queryByRole('button', { name: 'New group' })).toBeNull();
    expect(screen.getByRole('button', { name: 'New message' })).toBeTruthy();
  });

  it('lists chats under their project, and unlinked ones under every project', () => {
    expect(inProject({ project_ids: ['p1'] }, 'p1')).toBe(true);
    expect(inProject({ project_ids: ['p1'] }, 'p2')).toBe(false);
    expect(inProject({ project_ids: [] }, 'p2')).toBe(true);
  });

  it('starts a one-to-one chat with someone on the project team', async () => {
    const open = vi.spyOn(chatApi, 'openDirect').mockResolvedValue(chat);
    const opened = vi.fn();
    render(
      <ClientNewChatModal isOpen project={{ id: 'p1', name: 'Acme', company_id: 'c', subfolders: [], team: [{ user: person('u1', 'Mia', 'employee'), is_head: true }] }} onClose={() => {}} onOpened={opened} />
    );
    fireEvent.click(screen.getByRole('button', { name: /Mia/ }));
    await waitFor(() => expect(opened).toHaveBeenCalledWith(chat));
    expect(open).toHaveBeenCalledWith('u1');
  });
});
