import { useSyncExternalStore } from 'react';

/**
 * One shared one-second clock for every live time on screen. Only the components that call `useNow(true)` re-render on a tick,
 * and the interval exists only while at least one of them is mounted, so there is never more than one and none is left behind.
 */
let current = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let paused = false;

/** A tab that is not the active one stops its clocks (nothing re-renders every second behind the "Use here" screen). */
export const setClockPaused = (value: boolean) => {
  paused = value;
  if (!value) {
    current = Date.now();
    listeners.forEach((l) => l());
  }
};

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  current = Date.now();
  if (timer === null) {
    timer = setInterval(() => {
      if (paused) return;
      current = Date.now();
      listeners.forEach((l) => l());
    }, 1000);
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
};

const idle = () => () => {};
const snapshot = () => current;

/** The current time in ms, refreshed every second while `active`. When not active it never ticks (and never re-renders). */
export const useNow = (active = true): number => useSyncExternalStore(active ? subscribe : idle, snapshot);
