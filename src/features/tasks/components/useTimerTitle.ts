import { useEffect } from 'react';
import { formatClock } from '../../../utils/format';
import { useMyTimerSeconds, useMyTimerState } from './useMyTimer';

/**
 * While my timer runs the browser tab reads "▶ 42:18 · Task name"; when it stops the original title comes back.
 * Renders nothing: mount it as `<TimerTitle />` so the once-a-second tick re-renders only this empty component, not the layout.
 */
export function useTimerTitle() {
  const { running, task } = useMyTimerState();
  const seconds = useMyTimerSeconds();
  const name = task?.title;

  // Remember the normal title when the timer starts, and put it back when it stops (or the task changes).
  useEffect(() => {
    if (!running || !name) return;
    const normal = document.title;
    return () => {
      document.title = normal;
    };
  }, [running, name]);

  useEffect(() => {
    if (running && name) document.title = `▶ ${formatClock(seconds)} · ${name}`;
  }, [running, name, seconds]);
}

export const TimerTitle = (): null => {
  useTimerTitle();
  return null;
};
