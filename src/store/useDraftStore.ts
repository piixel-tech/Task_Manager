import { create } from 'zustand';
import type { ChatMessage } from '../services/http/chatApi';
import { useAuthStore } from './authStore';

/** An unsent message: its text (as the editor made it), the plain version for the chat list, and the message being replied to. */
export interface Draft {
  html: string;
  text: string;
  reply: ChatMessage | null;
}

const KEY = (userId: string) => `tm.chat.drafts.${userId}`;
const MAX_DRAFTS = 50;

const read = (userId: string | undefined): Record<string, Draft> => {
  if (!userId) return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY(userId)) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const write = (userId: string | undefined, drafts: Record<string, Draft>) => {
  if (!userId) return;
  try {
    localStorage.setItem(KEY(userId), JSON.stringify(drafts));
  } catch {
    /* storage unavailable or full: the draft only lives until the page is reloaded */
  }
};

interface DraftState {
  /** Chat id -> its draft, for the signed-in person only. */
  drafts: Record<string, Draft>;
  /** Load this person's drafts (on sign-in and when the person changes). */
  load: () => void;
  /** Keep (or, when there is nothing left, drop) a chat's draft. */
  save: (groupId: string, draft: Draft) => void;
  clear: (groupId: string) => void;
}

export const useDraftStore = create<DraftState>((set, get) => ({
  drafts: read(useAuthStore.getState().user?.id),
  load: () => set({ drafts: read(useAuthStore.getState().user?.id) }),
  save: (groupId, draft) => {
    const userId = useAuthStore.getState().user?.id;
    const next = { ...get().drafts };
    if (!draft.text.trim() && !draft.reply) delete next[groupId];
    else next[groupId] = draft;
    const keys = Object.keys(next);
    if (keys.length > MAX_DRAFTS) delete next[keys[0]]; // the oldest goes first
    set({ drafts: next });
    write(userId, next);
  },
  clear: (groupId) => get().save(groupId, { html: '', text: '', reply: null })
}));

// Another person signing in on this browser gets their own drafts, never the previous person's.
useAuthStore.subscribe((s, prev) => {
  if (s.user?.id !== prev.user?.id) useDraftStore.getState().load();
});
