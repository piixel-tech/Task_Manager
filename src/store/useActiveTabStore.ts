import { create } from 'zustand';
import { setClockPaused } from '../hooks/useNow';

/**
 * One active tab per browser and person, like WhatsApp Web. A tab that opens takes over; the tabs that were open before show
 * "Open in another tab: Use here" and stop everything that runs in the background (the live connection, notifications and sounds,
 * the clocks). "Use here" takes it back, and then the other tab is the one that waits.
 * Tabs find each other through a BroadcastChannel, which works across tabs of the same browser only (that is the point).
 */
export const TAB_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

interface ActiveTabState {
  /** This tab is the one in use. Always true where the browser has no BroadcastChannel (nothing to coordinate with). */
  active: boolean;
  setActive: (active: boolean) => void;
}

export const useActiveTabStore = create<ActiveTabState>((set) => ({
  active: true,
  setActive: (active) => {
    setClockPaused(!active);
    set({ active });
  }
}));

let channel: BroadcastChannel | null = null;

/** Make this tab the active one: the others are told to wait. */
export function takeOverThisTab(): void {
  channel?.postMessage({ type: 'claim', tab: TAB_ID });
  useActiveTabStore.getState().setActive(true);
}

/** Start taking part for this signed-in person (the channel is per person, so another account in another tab is not affected). Returns the stop function. */
export function startActiveTab(userId: string): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const mine = new BroadcastChannel(`tm-active-tab:${userId}`);
  channel = mine;
  mine.onmessage = (e: MessageEvent) => {
    if (e.data?.type === 'claim' && e.data.tab !== TAB_ID) useActiveTabStore.getState().setActive(false);
  };
  takeOverThisTab(); // a tab that has just opened is the one being used
  return () => {
    mine.close();
    if (channel === mine) channel = null;
    useActiveTabStore.getState().setActive(true);
  };
}
