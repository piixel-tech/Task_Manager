import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../../services/http/chatApi';

/** A stand-in for the browser's audio element: it plays instantly and lets the test end a note. */
class FakeAudio {
  static last: FakeAudio;
  src = '';
  playbackRate = 1;
  currentTime = 0;
  duration = 5;
  onplay: (() => void) | null = null;
  onpause: (() => void) | null = null;
  ontimeupdate: (() => void) | null = null;
  onloadedmetadata: (() => void) | null = null;
  onended: (() => void) | null = null;
  constructor() {
    FakeAudio.last = this;
  }
  play() {
    this.onplay?.();
    return Promise.resolve();
  }
  pause() {
    this.onpause?.();
  }
  removeAttribute() {
    this.src = '';
  }
}

const voice = (id: string, from = 'u2'): ChatMessage =>
  ({ id, group_id: 'g1', type: 'voice', sender: { id: from, name: 'Max' }, file: { id: `f${id}`, url: `blob:note-${id}` }, duration: 4, deleted: false, played_by: [] }) as unknown as ChatMessage;
const item = (id: string, mine = false) => ({ id, groupId: 'g1', url: `blob:note-${id}`, seconds: 4, from: 'Max', mine });

type Mods = {
  useVoicePlayerStore: typeof import('../../store/useVoicePlayerStore').useVoicePlayerStore;
  useChatStore: typeof import('../../store/useChatStore').useChatStore;
  chatApi: typeof import('../../services/http/chatApi').chatApi;
};
let mods: Mods;

// The player makes its one audio element when it is first loaded, so the stand-in goes in before that.
beforeAll(async () => {
  vi.stubGlobal('Audio', FakeAudio);
  vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['x']) })));
  const { chatApi } = await import('../../services/http/chatApi');
  const { useChatStore } = await import('../../store/useChatStore');
  const { useAuthStore } = await import('../../store/authStore');
  const { useVoicePlayerStore } = await import('../../store/useVoicePlayerStore');
  useAuthStore.setState({ user: { id: 'u1', role: 'employee', name: 'Mia' } as never });
  mods = { useVoicePlayerStore, useChatStore, chatApi };
}, 90_000); // the app's modules take a while to load when the whole suite runs at once

async function setup() {
  const { useChatStore, chatApi, useVoicePlayerStore } = mods;
  useVoicePlayerStore.getState().close();
  useChatStore.setState({ groups: [], threads: { g1: { items: [voice('a'), { id: 't', type: 'text' } as ChatMessage, voice('b'), voice('c', 'u1')], hasMore: false, hasNewer: false, loaded: true, loadingOlder: false, loadingNewer: false } } });
  const played = vi.spyOn(chatApi, 'markPlayed').mockImplementation(async (id) => ({ ...voice(id), played_by: [{ user_id: 'u1', at: 'now' }] }));
  return { useVoicePlayerStore, played, useChatStore };
}

beforeEach(() => vi.useRealTimers());
afterEach(() => vi.restoreAllMocks());
afterAll(() => vi.unstubAllGlobals());

describe('voice player', () => {
  it('plays a note, tells the sender once that it was listened to, and not for my own notes', async () => {
    const { useVoicePlayerStore, played } = await setup();
    await useVoicePlayerStore.getState().toggle(item('a'));
    expect(useVoicePlayerStore.getState()).toMatchObject({ playing: true, current: { id: 'a' } });
    await useVoicePlayerStore.getState().toggle(item('a')); // pause
    await useVoicePlayerStore.getState().toggle(item('a')); // play again
    expect(played).toHaveBeenCalledTimes(1);
    await useVoicePlayerStore.getState().toggle(item('c', true));
    expect(played).toHaveBeenCalledTimes(1);
  });

  it('plays the next voice note in the chat after one ends, skipping other messages, and stops at the last', async () => {
    const { useVoicePlayerStore } = await setup();
    await useVoicePlayerStore.getState().toggle(item('a'));
    FakeAudio.last.onended?.();
    await vi.waitFor(() => expect(useVoicePlayerStore.getState().current?.id).toBe('b'));
    await vi.waitFor(() => expect(useVoicePlayerStore.getState().playing).toBe(true));
    FakeAudio.last.onended?.();
    await vi.waitFor(() => expect(useVoicePlayerStore.getState().current?.id).toBe('c'));
    FakeAudio.last.onended?.();
    await Promise.resolve();
    expect(useVoicePlayerStore.getState()).toMatchObject({ current: { id: 'c' }, playing: false });
  });

  it('cycles 1x, 1.5x, 2x and keeps the speed for the next note', async () => {
    const { useVoicePlayerStore } = await setup();
    const { cycleSpeed } = useVoicePlayerStore.getState();
    cycleSpeed();
    cycleSpeed();
    expect(useVoicePlayerStore.getState().speed).toBe(2);
    await useVoicePlayerStore.getState().toggle(item('a'));
    expect(FakeAudio.last.playbackRate).toBe(2);
    cycleSpeed();
    expect(useVoicePlayerStore.getState().speed).toBe(1);
  });

  it('closing the player stops it', async () => {
    const { useVoicePlayerStore } = await setup();
    await useVoicePlayerStore.getState().toggle(item('a'));
    useVoicePlayerStore.getState().close();
    expect(useVoicePlayerStore.getState()).toMatchObject({ current: null, playing: false });
  });
});
