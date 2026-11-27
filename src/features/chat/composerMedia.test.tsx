import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatApi, type ChatGroup } from '../../services/http/chatApi';
import { assetApi } from '../../services/http/taskApi';
import { useAuthStore } from '../../store/authStore';
import { useDraftStore } from '../../store/useDraftStore';
import { Composer } from './components/Composer';

// A plain box instead of the real editor: what matters here is what the composer does around it.
vi.mock('../../components/editor/RichEditor', async () => {
  const R = await import('react');
  return {
    RichEditor: R.forwardRef(function Stub(props: { initialHtml?: string; onChange?: (s: { html: string; empty: boolean }) => void; leading?: React.ReactNode; trailing?: React.ReactNode }, ref: React.Ref<unknown>) {
      const [text, setText] = R.useState(props.initialHtml ? props.initialHtml.replace(/<[^>]+>/g, '') : '');
      R.useImperativeHandle(ref, () => ({ isEmpty: () => !text, html: () => (text ? `<p>${text}</p>` : ''), clear: () => setText(''), focus: () => undefined, setHtml: () => undefined }));
      return (
        <div>
          {props.leading}
          <input aria-label="Message" value={text} onChange={(e) => (setText(e.target.value), props.onChange?.({ html: `<p>${e.target.value}</p>`, empty: !e.target.value }))} />
          {props.trailing}
        </div>
      );
    })
  };
});
vi.mock('../../components/ui/AuthImage', () => ({ AuthImage: ({ alt }: { alt?: string }) => <img alt={alt} /> }));
vi.mock('../../services/socket', () => ({ socket: { send: vi.fn(), on: () => () => undefined } }));

const asset = (id: string, mime = 'image/png') => ({ id, owner_id: 'u1', name: `${id}.${mime.startsWith('image') ? 'png' : 'pdf'}`, mime, size: 5, kind: 'upload' as const, url: `/api/v1/files/${id}/download`, created_at: '2026-11-27T10:00:00Z' });
const group = { id: 'g1', name: 'Team', members: [{ id: 'u1', name: 'Mia', role: 'employee' }], pinned_ids: [], joined_at: {}, created_at: '2026-01-01T00:00:00Z' } as unknown as ChatGroup;

const open = () =>
  render(
    <MemoryRouter>
      <Composer group={group} meId="u1" replyTo={null} onCancelReply={vi.fn()} />
    </MemoryRouter>
  );
const png = (name: string) => new File(['x'], name, { type: 'image/png' });

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'u1', role: 'employee', name: 'Mia' } as never });
  localStorage.clear();
  useDraftStore.setState({ drafts: {} });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('composer: attachments', () => {
  it('takes pictures dropped or pasted, then sends them as one album with a caption each, in the order chosen', async () => {
    const upload = vi.spyOn(assetApi, 'upload');
    upload.mockResolvedValueOnce([asset('a'), asset('b')]).mockResolvedValueOnce([asset('c')]);
    const send = vi.spyOn(chatApi, 'send').mockResolvedValue({ id: 'm9', group_id: 'g1' } as never);
    const { container } = open();
    const box = container.firstElementChild as HTMLElement;

    fireEvent.drop(box, { dataTransfer: { types: ['Files'], files: [png('a.png'), png('b.png')] } });
    await screen.findByLabelText('Caption for a.png');
    fireEvent.paste(box, { clipboardData: { files: [png('c.png')], getData: () => '' } });
    await screen.findByLabelText('Caption for c.png');
    expect(upload).toHaveBeenCalledTimes(2);

    fireEvent.change(screen.getByLabelText('Caption for a.png'), { target: { value: 'front' } });
    fireEvent.change(screen.getByLabelText('Caption for c.png'), { target: { value: 'back' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move c.png earlier' })); // a, c, b
    fireEvent.click(screen.getByRole('button', { name: 'Remove b.png' })); // a, c
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'new shots' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send/i }));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][1]).toMatchObject({
      type: 'image',
      body: '<p>new shots</p>',
      album: [{ file_id: 'a', caption: 'front' }, { file_id: 'c', caption: 'back' }]
    });
  });

  it('sends one picture as a normal image message and other files one by one', async () => {
    vi.spyOn(assetApi, 'upload').mockResolvedValue([asset('a'), asset('d', 'application/pdf')]);
    const send = vi.spyOn(chatApi, 'send').mockResolvedValue({ id: 'm9', group_id: 'g1' } as never);
    const { container } = open();
    fireEvent.drop(container.firstElementChild as HTMLElement, { dataTransfer: { types: ['Files'], files: [png('a.png')] } });
    fireEvent.change(await screen.findByLabelText('Caption for a.png'), { target: { value: 'solo' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send/i }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[0][1]).toMatchObject({ type: 'image', file_id: 'a', body: '<p>solo</p>' });
    expect(send.mock.calls[1][1]).toMatchObject({ type: 'file', file_id: 'd' });
  });

  it('keeps the unsent text as a draft and brings it back', async () => {
    const first = open();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'half a thought' } });
    first.unmount(); // switching chats
    expect(useDraftStore.getState().drafts.g1.text).toBe('half a thought');
    open();
    expect((screen.getByLabelText('Message') as HTMLInputElement).value).toBe('half a thought');
  });
});
