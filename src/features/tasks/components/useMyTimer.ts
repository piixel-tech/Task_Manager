import { useEffect } from 'react';
import { useNow } from '../../../hooks/useNow';
import { ensureTimerLoaded, useTimerStore } from '../../../store/useTimerStore';

/**
 * My own timer's state (no ticking): where it is, the task. Components that do not show seconds use this and stay still.
 */
export function useMyTimerState() {
  const current = useTimerStore((s) => s.current);
  const busy = useTimerStore((s) => s.busy);
  const running = current?.state === 'running';

  useEffect(() => ensureTimerLoaded(), []);

  return { state: current?.state ?? 'idle', running, paused: current?.state === 'paused', task: current?.task ?? null, busy };
}

/**
 * The task's total time ticking up while it runs. The seconds start from the server's total in the last answer; the browser only
 * adds the time that passed since. Only the component that calls this re-renders every second, so call it in a small leaf, and pass
 * `live = false` while nothing on screen shows the seconds.
 */
export function useMyTimerSeconds(live = true) {
  const current = useTimerStore((s) => s.current);
  const receivedAt = useTimerStore((s) => s.receivedAt);
  const running = current?.state === 'running';
  const now = useNow(running && live);
  const task = current?.task ?? null;
  return task ? task.total_seconds + (running ? Math.max(0, (now - receivedAt) / 1000) : 0) : 0;
}

/** State plus live seconds, for the small components that show both (rail timer, phone chip). */
export function useMyTimer(live = true) {
  const state = useMyTimerState();
  const seconds = useMyTimerSeconds(live);
  return { ...state, seconds };
}
