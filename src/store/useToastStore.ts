import { create } from 'zustand';
import type { AppNotification } from '../types';

export type ToastTone = 'info' | 'success' | 'error';

export interface Toast {
  id: number;
  tone: ToastTone;
  title: string;
  message?: string;
  /** In-app route opened when the toast is clicked. */
  link?: string;
  /** "notification": someone's activity (top-right popup, also in the bell). "action": the result of what you just did (bottom-right). */
  placement: 'notification' | 'action';
  /** Set for notification popups: shows that notification's icon instead of the generic bell. */
  notification?: Pick<AppNotification, 'type' | 'title' | 'actor' | 'priority'>;
}

const MAX_VISIBLE = 3;
/** "Stack" style piles popups up, so it keeps more of them (all are in the bell anyway). */
const MAX_STACKED = 30;

interface ToastState {
  toasts: Toast[];
  /** Notification popups are shown as one pile ("Stack" style), which hides them itself instead of each on its own timer. */
  stacked: boolean;
  setStacked: (stacked: boolean) => void;
  dismissPopups: () => void;
  push: (toast: Omit<Toast, 'id' | 'placement'> & { placement?: Toast['placement'] }, durationMs?: number) => number;
  dismiss: (id: number) => void;
}

let nextId = 1;

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  stacked: false,
  // Popups already on screen were timed for the other style: close them (they stay in the bell).
  setStacked: (stacked) => {
    if (stacked === get().stacked) return;
    set({ stacked });
    get().dismissPopups();
  },
  dismissPopups: () => set((state) => ({ toasts: state.toasts.filter((t) => t.placement !== 'notification') })),
  push: (toast, durationMs = 5000) => {
    const id = nextId++;
    const placement = toast.placement ?? (toast.notification ? 'notification' : 'action');
    const piled = placement === 'notification' && get().stacked;
    // The newest few of each kind stay.
    set((state) => {
      const same = [...state.toasts.filter((t) => t.placement === placement), { ...toast, id, placement }].slice(piled ? -MAX_STACKED : -MAX_VISIBLE);
      return { toasts: [...state.toasts.filter((t) => t.placement !== placement), ...same] };
    });
    if (!piled) setTimeout(() => get().dismiss(id), durationMs);
    return id;
  },
  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }))
}));

/** Non-hook access for services and sockets. */
export const toast = {
  /** A notification popup (top-right): chat messages and anything that is not the result of your own action. */
  notify: (title: string, message?: string, link?: string, notification?: Toast['notification']): number =>
    useToastStore.getState().push({ tone: 'info', title, message, link, notification, placement: 'notification' }),
  info: (title: string, message?: string, link?: string, notification?: Toast['notification']): number =>
    useToastStore.getState().push({ tone: 'info', title, message, link, notification }),
  success: (title: string, message?: string) =>
    useToastStore.getState().push({ tone: 'success', title, message }),
  error: (title: string, message?: string, link?: string) =>
    useToastStore.getState().push({ tone: 'error', title, message, link })
};
