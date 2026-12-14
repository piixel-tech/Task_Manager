import { create } from 'zustand';
import { chatApi, type ChatGroup, type ChatMessage } from '../services/http/chatApi';
import { useAuthStore } from './authStore';
import { previewOf, statusOf } from '../features/chat/chatUtils';
import { amFocused } from './useFocusStore';
import { toast } from './useToastStore';

export interface Thread {
  items: ChatMessage[]; // oldest first
  hasMore: boolean;
  /** Newer messages exist than the last one loaded (after jumping to an old message). */
  hasNewer: boolean;
  loaded: boolean;
  loadingOlder: boolean;
  loadingNewer: boolean;
}

interface TypingEntry {
  name: string;
  avatar?: string | null;
  timer: ReturnType<typeof setTimeout>;
}

interface ChatState {
  groups: ChatGroup[];
  groupsLoaded: boolean;
  /** The conversation open on screen, if any. */
  activeId: string | null;
  threads: Record<string, Thread>;
  /** A message to scroll to and flash once its conversation shows it. */
  jump: { groupId: string; messageId: string; nonce: number } | null;
  /** group id -> user id -> who is typing right now. */
  typing: Record<string, Record<string, TypingEntry>>;
  /** group id -> user id -> who is recording a voice note right now. */
  recording: Record<string, Record<string, TypingEntry>>;
  /** Message ids I starred (private to me). */
  starred: Record<string, true>;
  /** User id -> online now / when last seen. */
  presence: Record<string, { online: boolean; last_seen: string | null }>;
  /** group id -> the first message that was unread when the chat was opened (where the "unread messages" divider goes) and how many were unread. */
  unreadFrom: Record<string, { id: string; count: number } | null>;

  loadStarred: () => Promise<void>;
  setStarred: (id: string, on: boolean) => void;
  setPresence: (userId: string, online: boolean, lastSeen: string | null) => void;
  togglePinChat: (id: string) => Promise<void>;
  toggleArchive: (id: string) => Promise<void>;
  /** Mark a chat unread by hand, or read again. */
  toggleMarkedUnread: (id: string) => Promise<void>;
  loadGroups: () => Promise<void>;
  setActive: (id: string | null) => void;
  openThread: (id: string) => Promise<void>;
  loadOlder: (id: string) => Promise<void>;
  loadNewer: (id: string) => Promise<void>;
  /** Open a window around a message (search result, pin, mention link). */
  jumpTo: (groupId: string, messageId: string) => Promise<boolean>;
  clearJump: () => void;
  /** Back to the newest messages. */
  showLatest: (id: string) => Promise<void>;
  markRead: (id: string) => Promise<void>;
  /** A message that was sent (mine or someone else's). Delivered twice, it is still one message. */
  upsertMessage: (m: ChatMessage) => void;
  /** A message that changed (edit, deletion, reaction, vote, answer): changed where it is, never added or counted as new. */
  updateMessage: (m: ChatMessage) => void;
  /** One reaction each, like WhatsApp: a new one replaces mine, the same one takes it back. Shown at once, put back if refused. */
  toggleReaction: (m: ChatMessage, emoji: string) => Promise<void>;
  removeMessage: (groupId: string, messageId: string) => void;
  applyReceipts: (e: { group_id: string; user_id: string; kind: 'delivered' | 'seen'; message_ids: string[]; at: string }) => void;
  setTyping: (groupId: string, userId: string, name: string, avatar?: string | null) => void;
  /** Someone started (or stopped) recording a voice note. */
  setRecording: (groupId: string, userId: string, name: string, active: boolean) => void;
  upsertGroup: (g: ChatGroup) => void;
  dropGroup: (id: string) => void;
  reset: () => void;
}

const EMPTY_THREAD: Thread = { items: [], hasMore: false, hasNewer: false, loaded: false, loadingOlder: false, loadingNewer: false };
const TYPING_MS = 4000;

const byActivity = (a: ChatGroup, b: ChatGroup) =>
  Number(!!b.pinned) - Number(!!a.pinned) || // chats I pinned stay on top
  new Date(b.last_message?.at ?? b.created_at).getTime() - new Date(a.last_message?.at ?? a.created_at).getTime();

const me = () => useAuthStore.getState().user?.id;

export const useChatStore = create<ChatState>((set, get) => ({
  groups: [],
  groupsLoaded: false,
  activeId: null,
  threads: {},
  jump: null,
  typing: {},
  recording: {},
  starred: {},
  presence: {},
  unreadFrom: {},

  loadStarred: async () => {
    try {
      set({ starred: Object.fromEntries((await chatApi.starred()).map((id) => [id, true as const])) });
    } catch {
      // stars are a nicety
    }
  },

  setStarred: (id, on) =>
    set((s) => {
      const { [id]: _was, ...rest } = s.starred;
      return { starred: on ? { ...rest, [id]: true } : rest };
    }),

  setPresence: (userId, online, lastSeen) =>
    set((s) => ({ presence: { ...s.presence, [userId]: { online, last_seen: online ? (s.presence[userId]?.last_seen ?? null) : (lastSeen ?? s.presence[userId]?.last_seen ?? null) } } })),

  togglePinChat: async (id) => {
    const g = get().groups.find((x) => x.id === id);
    if (!g) return;
    try {
      const next = g.pinned ? await chatApi.unpinChat(id) : await chatApi.pinChat(id);
      get().upsertGroup(next);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change the pin');
    }
  },

  toggleArchive: async (id) => {
    const g = get().groups.find((x) => x.id === id);
    if (!g) return;
    try {
      get().upsertGroup(g.archived ? await chatApi.unarchive(id) : await chatApi.archive(id));
      toast.success(g.archived ? 'Chat unarchived' : 'Chat archived');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change the archive');
    }
  },

  toggleMarkedUnread: async (id) => {
    const g = get().groups.find((x) => x.id === id);
    if (!g) return;
    const on = !(g.unread_count > 0 || g.marked_unread);
    try {
      // "Mark as read" on a chat with real unread messages opens it for the server's sake: the messages count as seen.
      if (on) get().upsertGroup(await chatApi.markUnread(id));
      else {
        if (g.unread_count > 0) await chatApi.markRead(id);
        get().upsertGroup(await chatApi.clearUnread(id));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change the chat');
    }
  },

  loadGroups: async () => {
    try {
      const groups = (await chatApi.groups()).sort(byActivity);
      set((s) => ({ groups, groupsLoaded: true, presence: { ...Object.assign({}, ...groups.map((g) => g.presence ?? {})), ...s.presence } }));
    } catch {
      set({ groupsLoaded: true });
    }
  },

  setActive: (id) => {
    // Leaving a chat forgets its divider, so the next visit starts from what is unread then.
    const prev = get().activeId;
    set((s) => ({ activeId: id, unreadFrom: prev && prev !== id ? { ...s.unreadFrom, [prev]: null } : s.unreadFrom }));
    if (id) void get().openThread(id);
  },

  openThread: async (id) => {
    if (!get().threads[id]?.loaded) {
      try {
        const page = await chatApi.messages(id);
        // A jump to an older message may have opened its own window while this was loading: keep that one.
        if (get().threads[id]?.loaded) return void (get().activeId === id && (await get().markRead(id)));
        // Where the "unread messages" divider goes: the first message from someone else that I have not seen yet.
        const meId = me();
        const group = get().groups.find((g) => g.id === id);
        const firstUnread = group && group.unread_count > 0 ? page.items.find((m) => m.sender?.id !== meId && !m.deleted && !m.seen_by.some((r) => r.user_id === meId)) : undefined;
        set((s) => ({
          threads: { ...s.threads, [id]: { ...EMPTY_THREAD, items: page.items, hasMore: page.has_more, loaded: true } },
          unreadFrom: { ...s.unreadFrom, [id]: firstUnread && group ? { id: firstUnread.id, count: group.unread_count } : null }
        }));
      } catch {
        return;
      }
    }
    if (get().activeId === id) await get().markRead(id);
  },

  loadOlder: async (id) => {
    const t = get().threads[id];
    if (!t || !t.hasMore || t.loadingOlder || t.items.length === 0) return;
    set((s) => ({ threads: { ...s.threads, [id]: { ...t, loadingOlder: true } } }));
    try {
      const page = await chatApi.messages(id, { before: t.items[0].id });
      set((s) => {
        const cur = s.threads[id] ?? t;
        const known = new Set(cur.items.map((m) => m.id));
        return {
          threads: {
            ...s.threads,
            [id]: { ...cur, items: [...page.items.filter((m) => !known.has(m.id)), ...cur.items], hasMore: page.has_more, loadingOlder: false }
          }
        };
      });
    } catch {
      set((s) => ({ threads: { ...s.threads, [id]: { ...(s.threads[id] ?? t), loadingOlder: false } } }));
    }
  },

  loadNewer: async (id) => {
    const t = get().threads[id];
    if (!t || !t.hasNewer || t.loadingNewer || t.items.length === 0) return;
    set((s) => ({ threads: { ...s.threads, [id]: { ...t, loadingNewer: true } } }));
    try {
      const page = await chatApi.messages(id, { after: t.items[t.items.length - 1].id });
      set((s) => {
        const cur = s.threads[id] ?? t;
        const known = new Set(cur.items.map((m) => m.id));
        return {
          threads: { ...s.threads, [id]: { ...cur, items: [...cur.items, ...page.items.filter((m) => !known.has(m.id))], hasNewer: !!page.has_newer, loadingNewer: false } }
        };
      });
      if (!get().threads[id]?.hasNewer && get().activeId === id) await get().markRead(id);
    } catch {
      set((s) => ({ threads: { ...s.threads, [id]: { ...(s.threads[id] ?? t), loadingNewer: false } } }));
    }
  },

  jumpTo: async (groupId, messageId) => {
    const t = get().threads[groupId];
    // Already on screen: just scroll to it.
    if (t?.items.some((m) => m.id === messageId)) {
      set({ jump: { groupId, messageId, nonce: Date.now() } });
      return true;
    }
    try {
      const page = await chatApi.messages(groupId, { around: messageId });
      set((s) => ({
        threads: { ...s.threads, [groupId]: { ...EMPTY_THREAD, items: page.items, hasMore: page.has_more, hasNewer: !!page.has_newer, loaded: true } },
        jump: { groupId, messageId, nonce: Date.now() }
      }));
      return true;
    } catch {
      toast.error('Could not open that message', 'It may have been deleted.');
      return false;
    }
  },

  clearJump: () => set({ jump: null }),

  showLatest: async (id) => {
    set((s) => ({ threads: { ...s.threads, [id]: { ...(s.threads[id] ?? EMPTY_THREAD), loaded: false } } }));
    await get().openThread(id);
  },

  markRead: async (id) => {
    const g = get().groups.find((x) => x.id === id);
    if (g && (g.unread_count > 0 || g.marked_unread)) set((s) => ({ groups: s.groups.map((x) => (x.id === id ? { ...x, unread_count: 0, marked_unread: false } : x)) }));
    try {
      await chatApi.markRead(id);
    } catch {
      // The next open tries again.
    }
  },

  upsertMessage: (m) => {
    const state = get();
    const thread = state.threads[m.group_id];
    const group = state.groups.find((g) => g.id === m.group_id);
    // Already known: on screen, or (in a chat that was never opened) the one the list shows.
    if (thread?.items?.some((x) => x.id === m.id) || group?.last_message?.id === m.id) return get().updateMessage(m);

    // While reading an old stretch, newer messages are fetched when you scroll down, not spliced in here.
    if (thread?.items && !thread.hasNewer) set((s) => ({ threads: { ...s.threads, [m.group_id]: { ...thread, items: [...thread.items, m] } } }));

    if (!group) {
      void get().loadGroups(); // a group we haven't heard of yet
      return;
    }
    const mine = m.sender?.id === me();
    const watching = state.activeId === m.group_id && document.visibilityState === 'visible';
    const updated: ChatGroup = {
      ...group,
      last_message: { id: m.id, preview: previewOf(m), sender: m.sender, at: m.created_at, mine },
      // In Focus mode badges stay put; they are refreshed when Focus ends.
      unread_count: mine || watching || amFocused() ? group.unread_count : group.unread_count + 1
    };
    set((s) => ({ groups: [updated, ...s.groups.filter((g) => g.id !== m.group_id)].sort(byActivity) }));
    if (!mine && watching && !thread?.hasNewer) void get().markRead(m.group_id);
  },

  updateMessage: (m) =>
    set((s) => {
      const thread = s.threads[m.group_id];
      const items = thread?.items?.map((x) => {
        if (x.id === m.id) return m;
        // A reply quoting it shows the new words too.
        return x.reply?.id === m.id ? { ...x, reply: { ...x.reply, preview: previewOf(m), deleted: m.deleted } } : x;
      });
      const newest = items?.[items.length - 1]?.id === m.id && !thread?.hasNewer;
      return {
        threads: items ? { ...s.threads, [m.group_id]: { ...thread!, items } } : s.threads,
        // Only the preview can change, and only for the newest message. A "reacted to" line is left alone.
        groups: s.groups.map((g) => {
          const last = g.last_message;
          if (g.id !== m.group_id || !last || last.kind === 'reaction' || !(m.deleted || m.edited_at)) return g;
          if (last.id ? last.id !== m.id : !newest) return g;
          return { ...g, last_message: { ...last, preview: previewOf(m) } };
        })
      };
    }),

  toggleReaction: async (m, emoji) => {
    const mineId = me();
    if (!mineId) return;
    /** The message with `target` as my only reaction (none when undefined). Other people's stay where they are. */
    const withMine = (msg: ChatMessage, target?: string): ChatMessage => {
      const reactions = msg.reactions.map((r) => ({ emoji: r.emoji, user_ids: r.user_ids.filter((id) => id !== mineId) }));
      if (target) {
        const row = reactions.find((r) => r.emoji === target);
        if (row) row.user_ids.push(mineId);
        else reactions.push({ emoji: target, user_ids: [mineId] });
      }
      return { ...msg, reactions: reactions.filter((r) => r.user_ids.length) };
    };
    const current = () => get().threads[m.group_id]?.items?.find((x) => x.id === m.id) ?? m;
    const before = current().reactions.filter((r) => r.user_ids.includes(mineId)).map((r) => r.emoji);
    get().updateMessage(withMine(current(), before.includes(emoji) ? undefined : emoji));
    try {
      get().updateMessage(await chatApi.react(m.id, emoji));
    } catch (err) {
      get().updateMessage(withMine(current(), before[0]));
      toast.error(err instanceof Error ? err.message : 'Could not react');
    }
  },

  removeMessage: (groupId, messageId) =>
    set((s) => {
      const t = s.threads[groupId];
      return t ? { threads: { ...s.threads, [groupId]: { ...t, items: t.items.filter((m) => m.id !== messageId) } } } : s;
    }),

  applyReceipts: ({ group_id, user_id, kind, message_ids, at }) =>
    set((s) => {
      const t = s.threads[group_id];
      if (!t) return s;
      const ids = new Set(message_ids);
      const group = s.groups.find((g) => g.id === group_id);
      const items = t.items.map((m) => {
        if (!ids.has(m.id)) return m;
        const next = { ...m };
        if (kind === 'seen' && !m.seen_by.some((r) => r.user_id === user_id)) next.seen_by = [...m.seen_by, { user_id, at }];
        if (!m.delivered_to.some((r) => r.user_id === user_id)) next.delivered_to = [...m.delivered_to, { user_id, at }];
        next.status = statusOf(next, group);
        return next;
      });
      return { threads: { ...s.threads, [group_id]: { ...t, items } } };
    }),

  setTyping: (groupId, userId, name, avatar) => {
    const prev = get().typing[groupId]?.[userId];
    if (prev) clearTimeout(prev.timer);
    const timer = setTimeout(() => {
      set((s) => {
        const { [userId]: _gone, ...rest } = s.typing[groupId] ?? {};
        return { typing: { ...s.typing, [groupId]: rest } };
      });
    }, TYPING_MS);
    set((s) => ({ typing: { ...s.typing, [groupId]: { ...s.typing[groupId], [userId]: { name, avatar, timer } } } }));
  },

  setRecording: (groupId, userId, name, active) => {
    const prev = get().recording[groupId]?.[userId];
    if (prev) clearTimeout(prev.timer);
    const clear = () =>
      set((s) => {
        const { [userId]: _gone, ...rest } = s.recording[groupId] ?? {};
        return { recording: { ...s.recording, [groupId]: rest } };
      });
    if (!active) return clear();
    // The sender repeats this every couple of seconds; if it stops (a closed tab, a dropped connection) it fades out.
    const timer = setTimeout(clear, TYPING_MS);
    set((s) => ({ recording: { ...s.recording, [groupId]: { ...s.recording[groupId], [userId]: { name, timer } } } }));
  },

  upsertGroup: (g) =>
    set((s) => ({ groups: (s.groups.some((x) => x.id === g.id) ? s.groups.map((x) => (x.id === g.id ? g : x)) : [g, ...s.groups]).sort(byActivity) })),

  dropGroup: (id) =>
    set((s) => {
      const { [id]: _t, ...threads } = s.threads;
      return { groups: s.groups.filter((g) => g.id !== id), threads, activeId: s.activeId === id ? null : s.activeId };
    }),

  reset: () => {
    Object.values(get().typing).forEach((m) => Object.values(m).forEach((e) => clearTimeout(e.timer)));
    Object.values(get().recording).forEach((m) => Object.values(m).forEach((e) => clearTimeout(e.timer)));
    set({ groups: [], groupsLoaded: false, activeId: null, threads: {}, jump: null, typing: {}, recording: {}, starred: {}, presence: {}, unreadFrom: {} });
  }
}));

export { EMPTY_THREAD };
