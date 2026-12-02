import { create } from 'zustand';
import { chatApi, type ChatMessage, type SendInput } from '../services/http/chatApi';
import { assetApi, type Asset } from '../services/http/taskApi';
import { NetworkError } from '../services/api';
import { localBlobs } from '../services/localBlobs';
import { isJobCancelled } from '../services/jobs';
import { plainText } from '../features/reviews/reviewData';
import { previewOf } from '../features/chat/chatUtils';
import { useAuthStore } from './authStore';
import { useChatStore } from './useChatStore';

/**
 * Messages I have sent that the server has not confirmed yet: sending (clock), or failed (red "!", tap to retry or delete).
 * They are kept in this browser so a message typed offline, or a page reload mid-send, is not lost; each carries a
 * client id so the server recognises a retry and never posts it twice.
 */
export interface OutboxEntry {
  clientId: string;
  groupId: string;
  /** What will be posted; file ids that start with `local:` are uploaded first. */
  input: SendInput;
  /** Local file key -> its details (the bytes live in IndexedDB). */
  files: Record<string, { name: string; type: string }>;
  state: 'sending' | 'failed';
  error?: string;
  /** What the sender sees in the meantime. */
  message: ChatMessage;
}

interface OutboxState {
  entries: OutboxEntry[];
  /** Put a message in the queue and start sending it. */
  queue: (groupId: string, input: SendInput, opts?: { assets?: Asset[]; replyTo?: ChatMessage | null }) => string;
  flush: () => Promise<void>;
  retry: (clientId: string) => void;
  discard: (clientId: string) => void;
  /** Load what was left behind by an earlier visit (after a reload or a sign-in). */
  hydrate: (userId: string) => Promise<void>;
  /** Signed out: forget what is on screen (what is saved stays for the next sign-in). */
  reset: () => void;
}

const LOCAL = 'local:';
export const isLocalId = (id: string) => id.startsWith(LOCAL);
const RETRY_MS = 5000;

const keyOf = () => `tm-outbox:${useAuthStore.getState().user?.id ?? ''}`;
const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '');

/** A file the person picked while offline: shown like an upload, sent later. */
const pending = new Map<string, File>();
export function localAsset(file: File): Asset {
  const id = `${LOCAL}${newId()}`;
  pending.set(id, file);
  return { id, owner_id: useAuthStore.getState().user?.id ?? '', name: file.name, mime: file.type || 'application/octet-stream', size: file.size, kind: 'upload', url: URL.createObjectURL(file), created_at: new Date().toISOString() };
}

const save = (entries: OutboxEntry[]) => {
  try {
    localStorage.setItem(keyOf(), JSON.stringify(entries));
  } catch {
    // storage full or blocked: the queue still works until the page closes
  }
};

function optimistic(clientId: string, groupId: string, input: SendInput, assets: Asset[], replyTo: ChatMessage | null | undefined): ChatMessage {
  const me = useAuthStore.getState().user!;
  const byId = Object.fromEntries(assets.map((a) => [a.id, a]));
  const html = !!input.html;
  const text = html ? plainText(input.body ?? '', true) : (input.body ?? '');
  return {
    id: `local-${clientId}`,
    client_id: clientId,
    group_id: groupId,
    sender: { id: me.id, name: me.name, avatar_url: (me as { avatar_url?: string | null }).avatar_url ?? null, role: me.role, company_id: null },
    type: input.type ?? 'text',
    body: input.body ?? '',
    html,
    text,
    mentions: [],
    links: [],
    file: input.file_id ? (byId[input.file_id] ?? null) : null,
    gif: input.gif ?? null,
    album: input.album?.length ? input.album.filter((a) => byId[a.file_id]).map((a) => ({ file: byId[a.file_id], caption: a.caption ?? '' })) : undefined,
    duration: input.duration ?? null,
    reply: replyTo ? { id: replyTo.id, sender: replyTo.sender, type: replyTo.type, preview: previewOf(replyTo), deleted: false } : null,
    forwarded_from: null,
    approval: null,
    reminder: false,
    task: null,
    reactions: [],
    delivered_to: [],
    seen_by: [],
    status: 'sent',
    deleted: false,
    local: { state: 'sending' },
    created_at: new Date().toISOString()
  };
}

let running = false;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

export const useOutboxStore = create<OutboxState>((set, get) => {
  const update = (clientId: string, patch: (e: OutboxEntry) => OutboxEntry) => {
    const entries = get().entries.map((e) => (e.clientId === clientId ? patch(e) : e));
    set({ entries });
    save(entries);
  };
  const drop = (clientId: string) => {
    const gone = get().entries.find((e) => e.clientId === clientId);
    const entries = get().entries.filter((e) => e.clientId !== clientId);
    set({ entries });
    save(entries);
    if (gone) Object.keys(gone.files).forEach((k) => void localBlobs.remove(k));
  };

  /** Upload the files that were picked offline, then post the message. 'network' means try again when the connection is back. */
  const deliver = async (entry: OutboxEntry): Promise<'ok' | 'network' | 'failed'> => {
    try {
      let input = entry.input;
      for (const key of Object.keys(entry.files)) {
        const file = pending.get(key) ?? (await localBlobs.get(key));
        if (!file) throw new Error('That attachment is no longer available. Delete this message and attach it again.');
        const [asset] = await assetApi.upload([file]);
        const swap = (id: string) => (id === key ? asset.id : id);
        input = { ...input, file_id: input.file_id ? swap(input.file_id) : undefined, album: input.album?.map((a) => ({ ...a, file_id: swap(a.file_id) })) };
        if (!input.album) delete input.album;
        pending.delete(key);
        void localBlobs.remove(key);
        const { [key]: _done, ...left } = get().entries.find((e) => e.clientId === entry.clientId)?.files ?? {};
        update(entry.clientId, (e) => ({ ...e, input, files: left }));
      }
      const real = await chatApi.send(entry.groupId, { ...input, client_id: entry.clientId });
      drop(entry.clientId);
      useChatStore.getState().upsertMessage(real);
      return 'ok';
    } catch (err) {
      if (err instanceof NetworkError || !navigator.onLine) return 'network';
      const message = isJobCancelled(err) ? 'The upload was cancelled' : err instanceof Error ? err.message : 'Could not send the message';
      update(entry.clientId, (e) => ({ ...e, state: 'failed', error: message, message: { ...e.message, local: { state: 'failed', error: message } } }));
      return 'failed';
    }
  };

  return {
    entries: [],

    queue: (groupId, input, opts = {}) => {
      const clientId = newId();
      const assets = opts.assets ?? [];
      const used = new Set([input.file_id, ...(input.album ?? []).map((a) => a.file_id)].filter((x): x is string => !!x));
      const files: OutboxEntry['files'] = {};
      for (const a of assets) {
        const file = pending.get(a.id);
        if (used.has(a.id) && file) {
          files[a.id] = { name: file.name, type: file.type };
          void localBlobs.put(a.id, file);
        }
      }
      const entry: OutboxEntry = { clientId, groupId, input, files, state: 'sending', message: optimistic(clientId, groupId, input, assets, opts.replyTo) };
      const entries = [...get().entries, entry];
      set({ entries });
      save(entries);
      void get().flush();
      return clientId;
    },

    flush: async () => {
      if (running) return;
      running = true;
      clearTimeout(retryTimer);
      try {
        for (;;) {
          if (!navigator.onLine) break;
          const next = get().entries.find((e) => e.state === 'sending');
          if (!next) return;
          if ((await deliver(next)) === 'network') {
            retryTimer = setTimeout(() => void get().flush(), RETRY_MS); // also tried when the browser says it is back online
            return;
          }
        }
      } finally {
        running = false;
      }
    },

    retry: (clientId) => {
      update(clientId, (e) => ({ ...e, state: 'sending', error: undefined, message: { ...e.message, local: { state: 'sending' } } }));
      void get().flush();
    },

    discard: (clientId) => drop(clientId),

    hydrate: async (userId) => {
      let saved: OutboxEntry[] = [];
      try {
        saved = JSON.parse(localStorage.getItem(`tm-outbox:${userId}`) ?? '[]');
      } catch {
        saved = [];
      }
      const have = new Set(get().entries.map((e) => e.clientId));
      const revived: OutboxEntry[] = [];
      for (const e of saved.filter((x) => !have.has(x.clientId))) {
        // A picture or voice note: show it again from the saved bytes.
        const urls: Record<string, Asset> = {};
        for (const key of Object.keys(e.files)) {
          const file = pending.get(key) ?? (await localBlobs.get(key));
          if (file) {
            pending.set(key, file);
            urls[key] = { ...(e.message.file ?? e.message.album?.find((a) => a.file.id === key)?.file ?? ({} as Asset)), id: key, url: URL.createObjectURL(file) };
          }
        }
        const message = { ...e.message, file: e.message.file && urls[e.message.file.id] ? urls[e.message.file.id] : e.message.file, album: e.message.album?.map((a) => (urls[a.file.id] ? { ...a, file: urls[a.file.id] } : a)) };
        revived.push({ ...e, message });
      }
      set({ entries: [...get().entries, ...revived] });
      void get().flush();
    },

    reset: () => {
      clearTimeout(retryTimer);
      set({ entries: [] });
    }
  };
});

// Back online: send what is waiting.
if (typeof window !== 'undefined') window.addEventListener('online', () => void useOutboxStore.getState().flush());
