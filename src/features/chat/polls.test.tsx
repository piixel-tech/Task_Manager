import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatApi, type ChatGroup, type ChatMessage } from '../../services/http/chatApi';
import { useChatStore } from '../../store/useChatStore';
import { previewOf } from './chatUtils';
import { PollCard } from './components/PollCard';
import { PollModal } from './components/PollModal';

const person = (id: string, name: string) => ({ id, name, role: 'employee', avatar_url: null, company_id: null });
const group = { id: 'g1', name: 'Team', members: [person('u1', 'Mia'), person('u2', 'Max'), person('u3', 'Hana')] } as unknown as ChatGroup;

const poll = (over: Partial<NonNullable<ChatMessage['poll']>> = {}): ChatMessage =>
  ({
    id: 'm1',
    group_id: 'g1',
    type: 'poll',
    text: 'Lunch?',
    body: 'Lunch?',
    poll: {
      question: 'Lunch?',
      multiple: false,
      options: [
        { id: 'o1', text: 'Pizza', voter_ids: ['u2', 'u3'] },
        { id: 'o2', text: 'Sushi', voter_ids: ['u1'] }
      ],
      ...over
    }
  }) as unknown as ChatMessage;

beforeEach(() => useChatStore.setState({ groups: [], threads: {} }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('poll card', () => {
  it('shows counts, who voted for what, and highlights my vote', () => {
    render(<PollCard message={poll()} group={group} meId="u1" />);
    expect(screen.getByRole('button', { name: 'Pizza, 2 votes' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sushi, 1 vote, your vote' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('3 people voted')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View votes' }));
    expect(screen.getByText('Hana')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
  });

  it('tapping an option changes my vote to it (one answer), and tapping my own takes it back', async () => {
    const send = vi.spyOn(chatApi, 'votePoll').mockResolvedValue(poll());
    const { rerender } = render(<PollCard message={poll()} group={group} meId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: /^Pizza/ }));
    await waitFor(() => expect(send).toHaveBeenCalledWith('m1', ['o1']));
    rerender(<PollCard message={poll()} group={group} meId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: /^Sushi/ }));
    await waitFor(() => expect(send).toHaveBeenLastCalledWith('m1', []));
  });

  it('a multiple-answer poll keeps the other choices when one more is ticked', async () => {
    const send = vi.spyOn(chatApi, 'votePoll').mockResolvedValue(poll());
    render(<PollCard message={poll({ multiple: true })} group={group} meId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: /^Pizza/ }));
    await waitFor(() => expect(send).toHaveBeenCalledWith('m1', ['o2', 'o1']));
  });

  it('puts my vote back when the server refuses it', async () => {
    vi.spyOn(chatApi, 'votePoll').mockRejectedValue(new Error('No'));
    const message = poll();
    useChatStore.setState({ groups: [group], threads: { g1: { items: [message], hasMore: false, hasNewer: false, loaded: true, loadingOlder: false, loadingNewer: false } } });
    render(<PollCard message={message} group={group} meId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: /^Pizza/ }));
    await waitFor(() => expect(useChatStore.getState().threads.g1.items[0].poll!.options[0].voter_ids).toEqual(['u2', 'u3']));
  });
});

describe('poll maker', () => {
  it('needs a question and two different options, allows up to 10, and sends the multiple-answers choice', async () => {
    const create = vi.spyOn(chatApi, 'createPoll').mockResolvedValue(poll());
    const onClose = vi.fn();
    render(<PollModal groupId="g1" isOpen onClose={onClose} />);
    const send = screen.getByRole('button', { name: 'Send poll' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: ' Lunch? ' } });
    fireEvent.change(screen.getByLabelText('Option 1'), { target: { value: 'Pizza' } });
    fireEvent.change(screen.getByLabelText('Option 2'), { target: { value: 'pizza' } });
    expect(screen.getByText('Two options are the same.')).toBeTruthy();
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Option 2'), { target: { value: 'Sushi' } });
    for (let i = 0; i < 8; i++) fireEvent.click(screen.getByRole('button', { name: 'Add option' }));
    expect(screen.queryByRole('button', { name: 'Add option' })).toBeNull(); // 10 is the most
    for (let i = 10; i > 2; i--) fireEvent.click(screen.getByRole('button', { name: `Remove option ${i}` }));
    expect(screen.queryByRole('button', { name: /Remove option/ })).toBeNull(); // 2 is the least
    fireEvent.click(screen.getByRole('switch', { name: 'Allow multiple answers' }));
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    await waitFor(() => expect(create).toHaveBeenCalledWith('g1', { question: 'Lunch?', options: ['Pizza', 'Sushi'], multiple: true }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe('poll previews', () => {
  it('read as "Poll: question" in lists', () => {
    expect(previewOf(poll())).toBe('📊 Poll: Lunch?');
  });
});
