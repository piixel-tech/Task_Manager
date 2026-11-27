import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatApi, type ChatGroup, type ChatMessage } from '../../services/http/chatApi';
import { useAuthStore } from '../../store/authStore';
import { useDraftStore } from '../../store/useDraftStore';
import { usePreviewStore } from '../../store/usePreviewStore';
import { MessageBubble } from './components/MessageBubble';

vi.mock('../../components/ui/AuthImage', () => ({ AuthImage: ({ alt }: { alt?: string }) => <img alt={alt} /> }));

const file = (id: string, mime = 'image/png') => ({ id, owner_id: 'u1', name: `${id}.png`, mime, size: 10, kind: 'upload' as const, url: `/api/v1/files/${id}/download`, created_at: '2026-11-27T10:00:00Z' });
const sender = { id: 'u2', name: 'Max', avatar_url: null, role: 'employee', company_id: 'c1' };
const message = (over: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: 'm1', group_id: 'g1', sender, type: 'text', body: 'hello', html: false, text: 'hello', mentions: [], links: [], file: null, duration: null, reply: null, forwarded_from: null, approval: null, reminder: false, task: null, reactions: [], delivered_to: [], seen_by: [], status: 'sent', deleted: false, created_at: '2026-11-27T10:00:00Z', ...over }) as ChatMessage;
const group = { id: 'g1', name: 'Team', members: [sender], pinned_ids: [], joined_at: {}, created_at: '2026-01-01T00:00:00Z', can_pin: false } as unknown as ChatGroup;

const show = (m: ChatMessage, onJump = vi.fn()) =>
  render(
    <MemoryRouter>
      <MessageBubble message={m} group={group} meId="u1" showSender={false} onReply={vi.fn()} onReact={vi.fn()} onForward={vi.fn()} onDelete={vi.fn()} onInfo={vi.fn()} onPin={vi.fn()} onJump={onJump} animate={false} />
    </MemoryRouter>
  );

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'u1', role: 'employee', name: 'Mia' } as never });
  localStorage.clear();
  useDraftStore.setState({ drafts: {} });
  usePreviewStore.setState({ files: [], index: 0, isOpen: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('chat media and drafts', () => {
  it('tapping a quoted reply asks to jump to the original', () => {
    const onJump = vi.fn();
    show(message({ reply: { id: 'old1', sender, type: 'text', preview: 'the first idea', deleted: false } }), onJump);
    fireEvent.click(screen.getByRole('button', { name: 'Go to the original message' }));
    expect(onJump).toHaveBeenCalledWith('old1');
  });

  it('shows an album as one grid and opens the gallery of the whole chat on the tapped picture', async () => {
    const pics = ['a', 'b', 'c', 'd', 'e'].map((id) => file(id));
    const gallery = vi.spyOn(chatApi, 'gallery').mockResolvedValue([file('z'), ...pics].map((f) => ({ message_id: 'm1', file: f, caption: '' })));
    show(message({ type: 'image', file: pics[0], album: pics.map((f, i) => ({ file: f, caption: i === 1 ? 'the logo' : '' })) }));
    expect(screen.getByRole('group', { name: '5 photos' })).toBeTruthy();
    expect(screen.getByText('+1')).toBeTruthy(); // only four tiles, the fifth is a count
    expect(screen.getByText('the logo')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open photo 2 of 5' }));
    await waitFor(() => expect(usePreviewStore.getState().isOpen).toBe(true));
    expect(gallery).toHaveBeenCalledWith('g1');
    const { files, index } = usePreviewStore.getState();
    expect(files).toHaveLength(6); // the whole chat, not just this album
    expect(files[index].id).toBe('b');
  });

  it('opens a single photo in the same gallery', async () => {
    vi.spyOn(chatApi, 'gallery').mockResolvedValue([file('p1'), file('p2')].map((f) => ({ message_id: 'm', file: f, caption: '' })));
    show(message({ type: 'image', file: file('p2') }));
    fireEvent.click(screen.getByRole('button', { name: 'Open photo' }));
    await waitFor(() => expect(usePreviewStore.getState().isOpen).toBe(true));
    expect(usePreviewStore.getState().files.map((f) => f.id)).toEqual(['p1', 'p2']);
    expect(usePreviewStore.getState().index).toBe(1);
  });

  it('keeps a draft per chat and per person, and drops it when nothing is left', () => {
    const { save, clear } = useDraftStore.getState();
    save('g1', { html: '<p>half a thou</p>', text: 'half a thou', reply: null });
    save('g2', { html: '', text: '', reply: message() });
    expect(Object.keys(useDraftStore.getState().drafts).sort()).toEqual(['g1', 'g2']); // a reply alone is a draft
    expect(JSON.parse(localStorage.getItem('tm.chat.drafts.u1')!).g1.text).toBe('half a thou'); // survives a reload
    clear('g2');
    expect(useDraftStore.getState().drafts.g2).toBeUndefined();
    useAuthStore.setState({ user: { id: 'u9', role: 'employee', name: 'Other' } as never });
    expect(useDraftStore.getState().drafts).toEqual({}); // another person on this browser sees none of them
    useAuthStore.setState({ user: { id: 'u1', role: 'employee', name: 'Mia' } as never });
    expect(useDraftStore.getState().drafts.g1.text).toBe('half a thou');
  });
});
