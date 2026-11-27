import { create } from 'zustand';
import { api } from '../services/api';
import { chatApi } from '../services/http/chatApi';
import { useAuthStore } from './authStore';
import { useChatStore } from './useChatStore';

/** One voice note the player knows about. */
export interface VoiceItem {
  id: string;
  groupId: string;
  url: string;
  seconds: number | null;
  /** Who sent it, for the mini player. */
  from: string;
  /** Sent by me: listening to it does not count as "played". */
  mine: boolean;
}

export const SPEEDS = [1, 1.5, 2] as const;
export type Speed = (typeof SPEEDS)[number];

/** One download per note, shared by the bubble (waveform) and the player. */
const sources = new Map<string, Promise<{ blob: Blob; src: string }>>();
export function voiceSource(url: string): Promise<{ blob: Blob; src: string }> {
  let found = sources.get(url);
  if (!found) {
    found = url.startsWith('blob:')
      ? fetch(url).then(async (r) => ({ blob: await r.blob(), src: url }))
      : api.get<Blob>(url.replace(/^\/api\/v1/, ''), { responseType: 'blob' }).then(({ data }) => ({ blob: data, src: URL.createObjectURL(data) }));
    found.catch(() => sources.delete(url)); // tried again next time
    sources.set(url, found);
  }
  return found;
}

interface PlayerState {
  current: VoiceItem | null;
  playing: boolean;
  /** Seconds played, and the length once known. */
  at: number;
  length: number;
  speed: Speed;
  toggle: (item: VoiceItem) => Promise<void>;
  seek: (fraction: number) => void;
  cycleSpeed: () => void;
  close: () => void;
}

// A single audio element for the whole app: playback goes on while the list scrolls, the chat changes or the page moves.
const audio = typeof Audio !== 'undefined' ? new Audio() : null;
const counted = new Set<string>();

/** The next voice note after this one in the same chat that is already loaded. */
function nextVoice(item: VoiceItem): VoiceItem | null {
  const items = useChatStore.getState().threads[item.groupId]?.items ?? [];
  const meId = useAuthStore.getState().user?.id;
  const i = items.findIndex((m) => m.id === item.id);
  const next = i < 0 ? undefined : items.slice(i + 1).find((m) => m.type === 'voice' && m.file && !m.deleted && !m.local);
  if (!next?.file) return null;
  const mine = next.sender?.id === meId;
  return { id: next.id, groupId: item.groupId, url: next.file.url, seconds: next.duration, from: mine ? 'You' : (next.sender?.name ?? ''), mine };
}

export const useVoicePlayerStore = create<PlayerState>((set, get) => {
  const load = async (item: VoiceItem) => {
    set({ current: item, playing: false, at: 0, length: item.seconds ?? 0 });
    if (!audio) return;
    const { src } = await voiceSource(item.url);
    if (get().current?.id !== item.id) return; // another note was chosen while this one downloaded
    audio.src = src;
    audio.playbackRate = get().speed;
    await audio.play();
    // Listening to someone else's note is told to the sender (once).
    if (!item.mine && !counted.has(item.id) && !item.id.startsWith('local-')) {
      counted.add(item.id);
      chatApi
        .markPlayed(item.id)
        .then((m) => useChatStore.getState().upsertMessage(m))
        .catch(() => counted.delete(item.id));
    }
  };

  if (audio) {
    audio.onplay = () => set({ playing: true });
    audio.onpause = () => set({ playing: false });
    audio.ontimeupdate = () => set({ at: audio.currentTime });
    audio.onloadedmetadata = () => Number.isFinite(audio.duration) && set({ length: audio.duration });
    audio.onended = () => {
      const done = get().current;
      set({ playing: false, at: 0 });
      const next = done ? nextVoice(done) : null;
      if (next) void load(next).catch(() => undefined); // the next one in the chat plays by itself
    };
  }

  return {
    current: null,
    playing: false,
    at: 0,
    length: 0,
    speed: 1,

    toggle: async (item) => {
      const { current, playing } = get();
      if (current?.id === item.id && audio?.src) {
        if (playing) audio.pause();
        else await audio.play();
        return;
      }
      await load(item);
    },

    seek: (fraction) => {
      const { length } = get();
      if (audio && length) audio.currentTime = Math.min(1, Math.max(0, fraction)) * length;
    },

    cycleSpeed: () => {
      const speed = SPEEDS[(SPEEDS.indexOf(get().speed) + 1) % SPEEDS.length];
      set({ speed });
      if (audio) audio.playbackRate = speed;
    },

    close: () => {
      audio?.pause();
      audio?.removeAttribute('src');
      set({ current: null, playing: false, at: 0, length: 0 });
    }
  };
});
