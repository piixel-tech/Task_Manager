import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatApi, type ChatGroup, type ChatMessage, type StarredItem } from '../../services/http/chatApi';
import { useAuthStore } from '../../store/authStore';
import { useChatStore } from '../../store/useChatStore';
import { GroupList } from './components/GroupList';
import { MessageBubble } from './components/MessageBubble';
import { SelectionBar } from './components/SelectionBar';
import { StarredModal } from './components/StarredModal';

const sender = { id: 'u2', name: 'Max', avatar_url: null, role: 'employee', company_id: 'c1' };
const message = (over: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: 'm1', group_id: 'g1', sender, type: 'text', body: 'hello', html: false, text: 'hello', mentions: [], links: [], file: null, duration: null, reply: null, forwarded_from: null, approval: null, reminder: false, task: null, reactions: [], delivered_to: [], seen_by: [], status: 'sent', deleted: false, created_at: '2026-11-27T10:00:00Z', ...over }) as ChatMessage;
const chat = (over: Partial<ChatGroup> = {}): ChatGroup =>
  ({ id: 'g1', name: 'Design', members: [sender, { ...sender, id: 'u1', name: 'Mia' }], joined_at: {}, created_by: 'u1', subfolder: null, last_message: null, unread_count: 0, can_manage: false, can_invite: false, can_pin: false, pinned_ids: [], created_at: '2026-01-01T00:00:00Z', ...over }) as ChatGroup;

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'u1', role: 'employee', name: 'Mia' } as never });
  useChatStore.getState().reset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('selecting several messages', () => {
  const bubble = (props: Partial<React.ComponentProps<typeof MessageBubble>> = {}) =>
    render(
      <MemoryRouter>
        <MessageBubble message={message()} group={chat()} meId="u1" showSender={false} onReply={vi.fn()} onReact={vi.fn()} onForward={vi.fn()} onDelete={vi.fn()} onInfo={vi.fn()} onPin={vi.fn()} animate={false} {...props} />
      </MemoryRouter>
    );

  it('"Select" in the message menu starts selecting that message', () => {
    const onSelect = vi.fn();
    bubble({ onSelect });
    fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Select' }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'm1' }));
  });

  it('in selection mode a message is a checkbox: tapping ticks it and the menu is gone', () => {
    const onSelect = vi.fn();
    bubble({ onSelect, selecting: true, selected: false });
    expect(screen.queryByRole('button', { name: 'Message actions' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Select message' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    cleanup();
    bubble({ onSelect, selecting: true, selected: true });
    expect(screen.getByRole('button', { name: 'Unselect message' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('the bulk bar shows the count and only offers what is allowed', () => {
    const run = { onCancel: vi.fn(), onForward: vi.fn(), onCopy: vi.fn(), onStar: vi.fn(), onDeleteForMe: vi.fn(), onDeleteForEveryone: vi.fn() };
    const { rerender } = render(<SelectionBar count={3} canForward canDeleteForEveryone={false} allStarred={false} {...run} />);
    expect(screen.getByText('3 selected')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Delete for everyone/ }) as HTMLButtonElement).disabled).toBe(true); // someone else's message is in it
    fireEvent.click(screen.getByRole('button', { name: /^Forward/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Copy/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Star/ }));
    fireEvent.click(screen.getByRole('button', { name: /Delete for me/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel selection' }));
    for (const fn of [run.onForward, run.onCopy, run.onStar, run.onDeleteForMe, run.onCancel]) expect(fn).toHaveBeenCalledTimes(1);
    rerender(<SelectionBar count={1} canForward={false} canDeleteForEveryone allStarred {...run} />);
    expect((screen.getByRole('button', { name: /^Forward/ }) as HTMLButtonElement).disabled).toBe(true); // an approval request
    expect(screen.getByRole('button', { name: /^Unstar/ })).toBeTruthy();
    expect((screen.getByRole('button', { name: /Delete for everyone/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('Starred messages page', () => {
  const items: StarredItem[] = [
    { group_id: 'g1', group_name: 'Design', message: message({ id: 'a', text: 'Use the blue logo', created_at: '2026-11-26T09:00:00Z' }) },
    { group_id: 'g2', group_name: 'Ops', message: message({ id: 'b', text: 'Server moves at 6', created_at: '2026-11-25T09:00:00Z' }) }
  ];

  it('lists starred messages with the chat and sender, opens one in its chat, and unstars from there', async () => {
    vi.spyOn(chatApi, 'starredMessages').mockResolvedValue(items);
    const unstar = vi.spyOn(chatApi, 'unstar').mockResolvedValue(undefined);
    const onOpen = vi.fn();
    render(<StarredModal isOpen onClose={vi.fn()} onOpen={onOpen} />);
    expect(await screen.findByText('Use the blue logo')).toBeTruthy();
    expect(screen.getByText('Design · Max')).toBeTruthy();
    expect(screen.getByText('Ops · Max')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Open the message in Ops' }));
    expect(onOpen).toHaveBeenCalledWith('g2', 'b');

    fireEvent.click(within(screen.getByText('Use the blue logo').closest('li')!).getByRole('button', { name: 'Remove the star' }));
    await waitFor(() => expect(unstar).toHaveBeenCalledWith('a'));
    expect(screen.queryByText('Use the blue logo')).toBeNull();
    expect(screen.getByText('Server moves at 6')).toBeTruthy();
  });

  it('inside one chat shows only that chat’s stars', async () => {
    vi.spyOn(chatApi, 'starredMessages').mockResolvedValue(items);
    render(<StarredModal isOpen onClose={vi.fn()} groupId="g2" onOpen={vi.fn()} />);
    expect(await screen.findByText('Server moves at 6')).toBeTruthy();
    expect(screen.queryByText('Use the blue logo')).toBeNull();
  });
});

describe('archive and mark as unread', () => {
  const list = (groups: ChatGroup[], onSelect = vi.fn()) => {
    useChatStore.setState({ groups, groupsLoaded: true });
    return render(<GroupList groups={groups} loaded activeId={null} meId="u1" onSelect={onSelect} />);
  };

  it('archived chats leave the list and sit behind an "Archived" row at the top', () => {
    list([chat({ id: 'a', name: 'Active chat' }), chat({ id: 'b', name: 'Old chat', archived: true, unread_count: 2 })]);
    expect(screen.getByText('Active chat')).toBeTruthy();
    expect(screen.queryByText('Old chat')).toBeNull();
    const row = screen.getByRole('button', { name: /^Archived/ });
    expect(row.textContent).toContain('1 unread');
    fireEvent.click(row);
    expect(screen.getByText('Old chat')).toBeTruthy();
    expect(screen.queryByText('Active chat')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Archived chats' })); // back
    expect(screen.getByText('Active chat')).toBeTruthy();
  });

  it('Archive in the chat menu archives it', async () => {
    const archive = vi.spyOn(chatApi, 'archive').mockResolvedValue(chat({ id: 'a', archived: true }));
    list([chat({ id: 'a', name: 'Active chat' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Chat options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }));
    await waitFor(() => expect(archive).toHaveBeenCalledWith('a'));
    await waitFor(() => expect(useChatStore.getState().groups[0].archived).toBe(true));
  });

  it('Mark as unread shows a dot and counts in Unread; opening the chat clears it', async () => {
    const mark = vi.spyOn(chatApi, 'markUnread').mockResolvedValue(chat({ id: 'a', marked_unread: true }));
    vi.spyOn(chatApi, 'markRead').mockResolvedValue({ unread_count: 0 });
    list([chat({ id: 'a', name: 'Active chat' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Chat options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark as unread' }));
    await waitFor(() => expect(mark).toHaveBeenCalledWith('a'));
    await waitFor(() => expect(useChatStore.getState().groups[0].marked_unread).toBe(true));
    cleanup();
    list(useChatStore.getState().groups);
    expect(screen.getByLabelText('Marked unread')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Unread/ }).textContent).toContain('1');

    await useChatStore.getState().markRead('a'); // opening the chat
    expect(useChatStore.getState().groups[0].marked_unread).toBe(false);
  });
});

describe('reactions on a message', () => {
  it('lists who reacted and removes mine from there', () => {
    const onReact = vi.fn();
    const reactions = [{ emoji: '👍', user_ids: ['u1'] }, { emoji: '🔥', user_ids: ['gone'] }];
    render(
      <MemoryRouter>
        <MessageBubble message={message({ reactions })} group={chat()} meId="u1" showSender={false} onReply={vi.fn()} onReact={onReact} onForward={vi.fn()} onDelete={vi.fn()} onInfo={vi.fn()} onPin={vi.fn()} animate={false} />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: 'View reactions' }));
    expect(screen.getByRole('dialog', { name: 'Who reacted' }).textContent).toContain('Former member');
    fireEvent.click(screen.getByText('Tap to remove'));
    expect(onReact).toHaveBeenCalledWith(expect.objectContaining({ reactions }), '👍');
  });
});
