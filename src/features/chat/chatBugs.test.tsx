import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placeMenu } from '../../components/ui/FloatingMenu';
import { RouteError } from '../../components/ui/RouteError';
import { safeHtml } from '../../components/editor/RichText';
import { chatApi, type ChatGroup, type ChatMessage } from '../../services/http/chatApi';
import { useAuthStore } from '../../store/authStore';
import { useChatStore } from '../../store/useChatStore';
import { FloatingChat } from './components/FloatingChat';
import { typingText } from './components/TypingNow';

const sender = { id: 'u2', name: 'Riya Rao', avatar_url: null, role: 'employee' };
const msg = (over: Partial<ChatMessage> = {}) =>
  ({ id: 'm1', group_id: 'g1', sender, type: 'text', body: 'hello', html: false, text: 'hello', mentions: [], links: [], file: null, duration: null, reply: null, forwarded_from: null, approval: null, reminder: false, task: null, reactions: [], delivered_to: [], seen_by: [], status: 'sent', deleted: false, created_at: '2026-12-05T10:00:00Z', ...over }) as ChatMessage;
const group = (over: Partial<ChatGroup> = {}) =>
  ({ id: 'g1', name: 'Design Team', members: [{ id: 'u1', name: 'Mia' }, sender, { id: 'u3', name: 'Aman' }], pinned_ids: [], joined_at: {}, unread_count: 0, created_at: '2026-01-01T00:00:00Z', last_message: { id: 'm1', preview: 'hello', sender, at: '2026-12-05T10:00:00Z', mine: false }, ...over }) as unknown as ChatGroup;

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'u1', role: 'employee', name: 'Mia' } as never });
  useChatStore.setState({ groups: [group()], groupsLoaded: true, activeId: null, threads: {} });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('floating chat', () => {
  it('opens a chat in a browser whose scrollIntoView returns a Promise, and closes it again', () => {
    Element.prototype.scrollIntoView = vi.fn(() => Promise.resolve()) as never;
    useChatStore.setState({ threads: { g1: { items: [msg()], hasMore: false, hasNewer: false, loaded: true, loadingOlder: false, loadingNewer: false } } });
    vi.spyOn(chatApi, 'markRead').mockResolvedValue({ unread_count: 0 });
    render(
      <MemoryRouter>
        <FloatingChat />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Chats' }));
    fireEvent.click(screen.getByText('Design Team'));
    fireEvent.click(screen.getByRole('button', { name: 'Back to chats' })); // this is where React ran the "clean-up"
    expect(screen.getByRole('dialog', { name: 'Chats' })).toBeTruthy();
  });
});

describe('a broken page', () => {
  it('shows the app’s own error card', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const Broken = () => {
      throw new Error('destroy is not a function');
    };
    render(<RouterProvider router={createMemoryRouter([{ path: '/', element: <Broken />, errorElement: <RouteError fullScreen /> }])} />);
    expect(screen.getByText('Something went wrong')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Go home' })).toBeTruthy();
  });
});

describe('one message stays one message', () => {
  it('does not count an edit or a second delivery as a new message in a chat that was never opened', () => {
    const { upsertMessage, updateMessage } = useChatStore.getState();
    upsertMessage(msg()); // delivered twice
    updateMessage(msg({ text: 'hello again', edited_at: '2026-12-05T10:01:00Z' }));
    const [g] = useChatStore.getState().groups;
    expect(g.unread_count).toBe(0);
    expect(g.last_message?.preview).toBe('hello again');
  });

  it('leaves the preview alone when an older message is edited', () => {
    useChatStore.getState().updateMessage(msg({ id: 'm0', text: 'old, edited', edited_at: '2026-12-05T10:01:00Z', created_at: '2026-12-04T10:00:00Z' }));
    expect(useChatStore.getState().groups[0].last_message?.preview).toBe('hello');
    expect(useChatStore.getState().groups[0].unread_count).toBe(0);
  });

  it('changes an edited message where it is, along with replies quoting it', () => {
    const reply = msg({ id: 'm2', reply: { id: 'm1', sender, type: 'text', preview: 'hello', deleted: false } as never });
    useChatStore.setState({ threads: { g1: { items: [msg(), reply], hasMore: false, hasNewer: false, loaded: true, loadingOlder: false, loadingNewer: false } } });
    useChatStore.getState().updateMessage(msg({ text: 'changed', edited_at: '2026-12-05T10:01:00Z' }));
    const { items } = useChatStore.getState().threads.g1;
    expect(items.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(items[0].text).toBe('changed');
    expect(items[1].reply?.preview).toBe('changed');
  });
});

describe('quick reactions', () => {
  const thread = () => ({ g1: { items: [msg()], hasMore: false, hasNewer: false, loaded: true, loadingOlder: false, loadingNewer: false } });

  it('shows my reaction before the server answers', async () => {
    useChatStore.setState({ threads: thread() });
    let answer!: (m: ChatMessage) => void;
    vi.spyOn(chatApi, 'react').mockReturnValue(new Promise((r) => (answer = r)));
    const done = useChatStore.getState().toggleReaction(msg(), '👍');
    expect(useChatStore.getState().threads.g1.items[0].reactions).toEqual([{ emoji: '👍', user_ids: ['u1'] }]);
    answer(msg({ reactions: [{ emoji: '👍', user_ids: ['u1', 'u3'] }] }));
    await done;
    expect(useChatStore.getState().threads.g1.items[0].reactions[0].user_ids).toEqual(['u1', 'u3']);
  });

  it('takes it back when the server refuses', async () => {
    useChatStore.setState({ threads: thread() });
    vi.spyOn(chatApi, 'react').mockRejectedValue(new Error('no'));
    await useChatStore.getState().toggleReaction(msg(), '👍');
    await waitFor(() => expect(useChatStore.getState().threads.g1.items[0].reactions).toEqual([]));
  });
});

describe('one reaction each', () => {
  const mineOn = (emoji: string) => msg({ reactions: [{ emoji, user_ids: ['u3', 'u1'] }] });

  it('replaces mine with the new one, and puts it back when refused', async () => {
    useChatStore.setState({ threads: { g1: { items: [mineOn('👍')], hasMore: false, hasNewer: false, loaded: true, loadingOlder: false, loadingNewer: false } } });
    let refuse!: (e: Error) => void;
    vi.spyOn(chatApi, 'react').mockReturnValue(new Promise((_, r) => (refuse = r)));
    const done = useChatStore.getState().toggleReaction(mineOn('👍'), '🔥');
    expect(useChatStore.getState().threads.g1.items[0].reactions).toEqual([{ emoji: '👍', user_ids: ['u3'] }, { emoji: '🔥', user_ids: ['u1'] }]);
    refuse(new Error('no'));
    await done;
    expect(useChatStore.getState().threads.g1.items[0].reactions).toEqual([{ emoji: '👍', user_ids: ['u3', 'u1'] }]);
  });
});

describe('typing', () => {
  const t = (...names: string[]) => names.map((name, i) => ({ id: String(i), name }));
  it('says who in a group, and only "typing" one to one', () => {
    expect(typingText(t('Riya Rao'))).toBe('Riya is typing…');
    expect(typingText(t('Riya', 'Aman'))).toBe('Riya and Aman are typing…');
    expect(typingText(t('Riya', 'Aman', 'Zed'))).toBe('Riya and 2 others are typing…');
    expect(typingText(t('Riya'), true)).toBe('typing…');
  });
});

describe('pop-up menus', () => {
  const view = { width: 1366, height: 768 };
  const size = { width: 224, height: 420 };
  const inside = (p: ReturnType<typeof placeMenu>) => p.left >= 8 && p.top >= 8 && p.left + p.width <= view.width - 8 && p.top + p.maxHeight <= view.height - 8;

  it('opens beside the bubble and hangs upwards near the bottom of the screen', () => {
    const mine = placeMenu({ left: 1100, right: 1290, top: 620, bottom: 670 }, size, view, 'beside-left');
    expect(mine.left + mine.width).toBeLessThanOrEqual(1100);
    expect(mine.top + mine.maxHeight).toBe(670);
    expect(inside(mine)).toBe(true);
    const theirs = placeMenu({ left: 500, right: 690, top: 100, bottom: 150 }, size, view, 'beside-right');
    expect(theirs.left).toBeGreaterThanOrEqual(690);
    expect(theirs.top).toBe(100);
  });

  it('stays on a small phone screen, scrolling inside itself', () => {
    const phone = { width: 320, height: 380 };
    const p = placeMenu({ left: 60, right: 310, top: 200, bottom: 250 }, size, phone, 'beside-left');
    expect(p.left).toBeGreaterThanOrEqual(8);
    expect(p.left + p.width).toBeLessThanOrEqual(312);
    expect(p.maxHeight).toBe(364);
    expect(p.top).toBe(8);
  });

  it('flips a dropdown above its button when there is no room below', () => {
    const p = placeMenu({ left: 1200, right: 1240, top: 700, bottom: 740 }, { width: 256, height: 200 }, view, 'below');
    expect(p.top + p.maxHeight).toBeLessThanOrEqual(700);
  });
});

describe('blank lines', () => {
  it('keeps empty paragraphs and a trailing line break', () => {
    expect(safeHtml('<p>one</p><p></p><p>two</p>')).toBe('<p>one</p><p></p><p>two</p>');
    expect(safeHtml('<p>one<br></p>')).toBe('<p>one<br><br></p>');
    expect(safeHtml('<p><br></p>')).toBe('<p><br></p>');
  });
});
