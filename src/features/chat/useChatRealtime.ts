import { useEffect } from 'react';
import { useAuthStore } from '../../store/authStore';
import { useChatStore } from '../../store/useChatStore';
import { useOutboxStore } from '../../store/useOutboxStore';
import { socket } from '../../services/socket';
import { chatApi } from '../../services/http/chatApi';
import type { ChatMessage } from '../../services/http/chatApi';
import { toast, useToastStore } from '../../store/useToastStore';
import { isMuted } from '../../store/useMutesStore';
import { previewOf } from './chatUtils';
import { amFocused } from '../../store/useFocusStore';
import { playNotificationSound, showDesktopNotification } from '../notifications/notificationAlerts';
import { router } from '../../app/router';
import { wantsPopup } from '../../store/useSettingsStore';

/** Rapid messages in one chat become one popup ("5 new messages in Design Team") instead of five. */
const BATCH_WINDOW_MS = 8000;
const batches = new Map<string, { count: number; toastId: number; timer: ReturnType<typeof setTimeout> }>();

/**
 * Keeps chat live for the signed-in person wherever they are in the app: loads their groups for the unread
 * badge and applies messages, ticks, reactions, typing hints and group changes pushed over the WebSocket.
 * The socket itself is opened by useNotificationSync.
 */
export function useChatRealtime(): void {
  const userId = useAuthStore((s) => s.user?.id);
  const role = useAuthStore((s) => s.user?.role);

  useEffect(() => {
    const store = useChatStore;
    if (!userId) {
      store.getState().reset();
      useOutboxStore.getState().reset();
      return;
    }
    void useOutboxStore.getState().hydrate(userId); // messages left unsent by an earlier visit
    void store.getState().loadGroups();
    void store.getState().loadStarred();

    let first = true;
    const offs = [
      // After a reconnect, anything pushed while we were away has to be fetched again.
      socket.on('connected', () => {
        if (first) {
          first = false;
          return;
        }
        const { activeId, loadGroups } = store.getState();
        void loadGroups();
        if (activeId && store.getState().threads[activeId]) {
          store.setState((s) => ({ threads: { ...s.threads, [activeId]: { ...s.threads[activeId], loaded: false } } }));
          void store.getState().openThread(activeId);
        }
      }),
      socket.on('socket:reconnected', () => void useOutboxStore.getState().flush()),
      socket.on('chat:message', (m: ChatMessage) => {
        const { groups, activeId, upsertMessage } = store.getState();
        const group = groups.find((g) => g.id === m.group_id);
        const looking = activeId === m.group_id && document.visibilityState === 'visible';
        // "Mentions only" chats pop up for @mentions and approvals alone; lines about the group itself never pop up.
        const wanted = group?.notify_mode !== 'mentions' || m.mentions.includes(userId) || m.type === 'approval';
        if (group && m.type !== 'system' && wanted && m.sender?.id !== userId && !looking && !amFocused() && wantsPopup('chat') && !isMuted(`chat:${m.group_id}`)) {
          const prefix = role === 'admin' ? '/admin/chat' : role === 'client' ? '/client/portal' : '/app/chat';
          const link = `${prefix}?group=${m.group_id}`;
          const running = batches.get(m.group_id);
          if (running) {
            // Already showing one for this chat: swap it for a count, quietly (no second sound).
            clearTimeout(running.timer);
            useToastStore.getState().dismiss(running.toastId);
            const count = running.count + 1;
            const toastId = toast.notify(group.name, `${count} new messages in ${group.name}`, link);
            batches.set(m.group_id, { count, toastId, timer: setTimeout(() => batches.delete(m.group_id), BATCH_WINDOW_MS) });
          } else {
            const body = `${m.sender?.name.split(' ')[0] ?? 'Someone'}: ${previewOf(m)}`;
            const toastId = toast.notify(group.name, body, link);
            batches.set(m.group_id, { count: 1, toastId, timer: setTimeout(() => batches.delete(m.group_id), BATCH_WINDOW_MS) });
            playNotificationSound();
            showDesktopNotification(group.name, body, () => router.navigate(link), `chat-${m.id}`);
          }
        }
        upsertMessage(m);
        // The echo of something I sent: it is on the server, so the waiting copy goes (even if the reply to the send was lost).
        if (m.client_id && m.sender?.id === userId) useOutboxStore.getState().discard(m.client_id);
      }),
      socket.on('chat:message_update', (m: ChatMessage) => store.getState().updateMessage(m)),
      socket.on('chat:message_removed', (e: { group_id: string; message_id: string }) => store.getState().removeMessage(e.group_id, e.message_id)),
      socket.on('chat:presence', (e: { user_id: string; online: boolean; last_seen: string | null }) => store.getState().setPresence(e.user_id, e.online, e.last_seen)),
      socket.on('chat:receipts', (e) => store.getState().applyReceipts(e)),
      socket.on('chat:typing', (e: { group_id: string; user_id: string; name: string; avatar_url?: string | null }) => {
        if (e.user_id !== userId) store.getState().setTyping(e.group_id, e.user_id, e.name, e.avatar_url);
      }),
      // I blocked or unblocked someone (here or on another device): what the lists and open chats show changes.
      socket.on('chat:blocks', () => {
        store.setState({ threads: {} });
        void store.getState().loadGroups();
      }),
      socket.on('chat:recording', (e: { group_id: string; user_id: string; name: string; active: boolean }) => {
        if (e.user_id !== userId) store.getState().setRecording(e.group_id, e.user_id, e.name, e.active);
      }),
      // A group appeared, changed, lost a member or was deleted: fetch it (a 403/404 means we're out of it).
      socket.on('chat:group', (e: { group_id: string }) => {
        chatApi
          .group(e.group_id)
          .then((g) => store.getState().upsertGroup(g))
          .catch(() => store.getState().dropGroup(e.group_id));
      })
    ];
    return () => offs.forEach((off) => off());
  }, [userId, role]);
}
