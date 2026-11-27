import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatApi } from '../../services/http/chatApi';
import { NetworkError } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { useChatStore } from '../../store/useChatStore';
import { useOutboxStore } from '../../store/useOutboxStore';

const real = (id: string, client_id: string) => ({ id, client_id, group_id: 'g1' }) as never;
const online = (on: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(on);

beforeEach(() => {
  localStorage.clear();
  useAuthStore.setState({ user: { id: 'u1', role: 'employee', name: 'Mia' } as never });
  useOutboxStore.setState({ entries: [] });
  useChatStore.setState({ groups: [], threads: {} });
});
afterEach(() => vi.restoreAllMocks());

describe('outbox', () => {
  it('shows a message at once as sending, then drops it when the server confirms, sending its client id', async () => {
    const send = vi.spyOn(chatApi, 'send').mockResolvedValue(real('m1', 'x'));
    const id = useOutboxStore.getState().queue('g1', { type: 'text', body: 'hi' });
    expect(useOutboxStore.getState().entries[0]).toMatchObject({ clientId: id, state: 'sending' });
    expect(useOutboxStore.getState().entries[0].message.local).toEqual({ state: 'sending' });
    await vi.waitFor(() => expect(useOutboxStore.getState().entries).toHaveLength(0));
    expect(send.mock.calls[0][1]).toMatchObject({ body: 'hi', client_id: id });
  });

  it('keeps messages while offline and sends them in order, once, when the connection returns', async () => {
    online(false);
    const send = vi.spyOn(chatApi, 'send').mockImplementation(async (_g, input) => real(`m-${input.body}`, input.client_id!));
    useOutboxStore.getState().queue('g1', { type: 'text', body: 'one' });
    useOutboxStore.getState().queue('g1', { type: 'text', body: 'two' });
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('tm-outbox:u1')!)).toHaveLength(2); // survives a reload

    online(true);
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(useOutboxStore.getState().entries).toHaveLength(0));
    expect(send.mock.calls.map((c) => c[1].body)).toEqual(['one', 'two']);
  });

  it('waits and tries again when the server cannot be reached, with the same client id', async () => {
    const send = vi.spyOn(chatApi, 'send').mockRejectedValueOnce(new NetworkError('down')).mockImplementation(async (_g, i) => real('m1', i.client_id!));
    const id = useOutboxStore.getState().queue('g1', { type: 'text', body: 'hello' });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(useOutboxStore.getState().entries[0].state).toBe('sending'); // still waiting, not failed
    await vi.waitFor(async () => {
      await useOutboxStore.getState().flush(); // what the 5 s timer, the browser's online event or the socket reconnecting does
      expect(useOutboxStore.getState().entries).toHaveLength(0);
    });
    expect(send.mock.calls[1][1].client_id).toBe(id);
  });

  it('marks a refused message failed, and Try again / Delete work on it', async () => {
    const send = vi.spyOn(chatApi, 'send').mockRejectedValueOnce(new Error('Too long')).mockImplementation(async (_g, i) => real('m1', i.client_id!));
    const id = useOutboxStore.getState().queue('g1', { type: 'text', body: 'a' });
    await vi.waitFor(() => expect(useOutboxStore.getState().entries[0]?.state).toBe('failed'));
    expect(useOutboxStore.getState().entries[0].message.local).toEqual({ state: 'failed', error: 'Too long' });
    useOutboxStore.getState().retry(id);
    await vi.waitFor(() => expect(useOutboxStore.getState().entries).toHaveLength(0));
    expect(send).toHaveBeenCalledTimes(2);

    send.mockRejectedValueOnce(new Error('No'));
    const other = useOutboxStore.getState().queue('g1', { type: 'text', body: 'b' });
    await vi.waitFor(() => expect(useOutboxStore.getState().entries[0]?.state).toBe('failed'));
    useOutboxStore.getState().discard(other);
    expect(useOutboxStore.getState().entries).toHaveLength(0);
  });

  it('a failed message does not hold back the ones after it', async () => {
    const send = vi.spyOn(chatApi, 'send').mockRejectedValueOnce(new Error('No')).mockImplementation(async (_g, i) => real(`m-${i.body}`, i.client_id!));
    useOutboxStore.getState().queue('g1', { type: 'text', body: 'bad' });
    useOutboxStore.getState().queue('g1', { type: 'text', body: 'good' });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(useOutboxStore.getState().entries.map((e) => e.state)).toEqual(['failed']);
  });

  it('restores unsent messages after a reload', async () => {
    online(false);
    useOutboxStore.getState().queue('g1', { type: 'text', body: 'kept' });
    useOutboxStore.setState({ entries: [] }); // the page was reloaded
    await useOutboxStore.getState().hydrate('u1');
    expect(useOutboxStore.getState().entries[0].message.body).toBe('kept');
  });
});
