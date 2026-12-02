import { api } from './api';
import { queryClient } from './queryClient';
import { socket } from './socket';
import { useAuthStore } from '../store/authStore';
import { useTimerStore } from '../store/useTimerStore';

/**
 * Keeps the cache honest from the websocket: a notification about a task, project or review marks the matching cached data stale,
 * so open pages refresh once and pages not on screen refresh when next opened. Returns the unsubscribe.
 */
export const installRealtimeCache = () => {
  const stale = (...keys: string[]) => keys.forEach((k) => void queryClient.invalidateQueries({ queryKey: [k] }));

  const offNote = socket.on('notification', (n: { type?: string }) => {
    const t = n?.type ?? '';
    if (t.startsWith('task_') || t.startsWith('review_')) stale('tasks');
    if (t.startsWith('project_') || t.startsWith('subfolder_')) stale('projects', 'project', 'subfolder');
  });
  const offTimer = socket.on('timer', () => stale('tasks'));
  const offTaskTimer = socket.on('task_timer', () => stale('tasks', 'subfolder', 'project'));
  const offPresence = socket.on('presence', () => stale('tasks'));
  const offBack = socket.on('socket:reconnected', () => stale('tasks', 'projects', 'project', 'subfolder')); // what was missed while the socket was down
  const offConnected = socket.on('connected', () => stale('tasks', 'projects', 'project', 'subfolder')); // what was missed while away

  // Any play / pause of my own timer (the store's counter) changes the task lists.
  let rev = useTimerStore.getState().rev;
  const offRev = useTimerStore.subscribe((s) => {
    if (s.rev !== rev) {
      rev = s.rev;
      stale('tasks');
    }
  });

  // Another person signing in on this browser must never see the previous person's data.
  const offAuth = useAuthStore.subscribe((state, prev) => {
    if (state.user?.id !== prev.user?.id) queryClient.clear();
  });

  // Any successful write through the API marks what it touches stale, so a page opened next never shows what the write changed.
  const writes = api.interceptors.response.use((res) => {
    const method = (res.config.method ?? 'get').toLowerCase();
    if (method !== 'get') {
      const url = res.config.url ?? '';
      if (/^\/(tasks|timer|reviews)/.test(url)) stale('tasks');
      if (/^\/(projects|subfolders|requirements|checklist)/.test(url)) stale('projects', 'project', 'subfolder', 'tasks');
    }
    return res;
  });

  return () => {
    api.interceptors.response.eject(writes);
    offNote();
    offTimer();
    offTaskTimer();
    offPresence();
    offBack();
    offConnected();
    offRev();
    offAuth();
  };
};
