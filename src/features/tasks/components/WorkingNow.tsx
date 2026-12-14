import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight, Pause, Play, Timer } from 'lucide-react';
import { EASE_OUT } from '../../../components/ui/motion';
import { useMotionPrefs } from '../../../components/ui/useMotionPrefs';
import { useApiQuery } from '../../../hooks/useApiQuery';
import { taskApi } from '../../../services/http/taskApi';
import { useTimerStore } from '../../../store/useTimerStore';
import { formatDuration } from '../../../utils/format';
import { projectColor } from '../projectGroups';
import { useMyTimerSeconds, useMyTimerState } from './useMyTimer';

/** Only this ticks every second. */
const Seconds: React.FC = () => <>{formatDuration(useMyTimerSeconds())}</>;

/**
 * "You're working on": the task my own timer is on (running or paused), with its time and Pause / Resume. It is the shared timer,
 * so it always agrees with the rail and the rows. With no timer it is one quiet line saying how to start one.
 */
export const WorkingNow: React.FC<{ onOpen: (taskId: string) => void }> = ({ onOpen }) => {
  const { reduced } = useMotionPrefs();
  const { running, paused, task, busy } = useMyTimerState();
  const on = (running || paused) && !!task;
  // Where the task belongs (the timer itself only knows its title).
  const detail = useApiQuery(['tasks', 'working-on', task?.id ?? ''], () => taskApi.get(task!.id), { enabled: on });
  const place = on && detail.data?.id === task.id ? detail.data : null;

  return (
    <section aria-label="You are working on">
      <AnimatePresence mode="wait" initial={false}>
        {!on ? (
          <motion.p
            key="idle"
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="flex items-center gap-2 rounded-full border border-dashed border-[var(--tm-border-strong)] px-4 py-2.5 text-[12.5px] font-semibold text-[var(--tm-ink-muted)]"
          >
            <Timer className="h-4 w-4 shrink-0" />
            No timer running. Press play on a task and it shows here.
          </motion.p>
        ) : (
          <motion.div
            key={task.id}
            initial={reduced ? false : { opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
            transition={{ duration: 0.28, ease: EASE_OUT }}
            className="relative flex flex-wrap items-center gap-x-4 gap-y-3 overflow-hidden rounded-[var(--tm-radius-card)] border bg-[var(--tm-card)] px-4 py-3 shadow-soft-sm"
            style={{ borderColor: running ? 'var(--tm-success)' : 'var(--tm-border-strong)' }}
          >
            {running && !reduced && (
              <motion.span
                aria-hidden
                className="absolute inset-x-0 top-0 h-0.5 bg-[var(--tm-success)]"
                animate={{ x: ['-100%', '100%'] }}
                transition={{ duration: 2.4, repeat: Infinity, ease: 'linear' }}
              />
            )}
            <button
              type="button"
              disabled={busy}
              aria-label={running ? `Pause timer on ${task.title}` : `Resume timer on ${task.title}`}
              onClick={() => void (running ? useTimerStore.getState().pause() : useTimerStore.getState().resume())}
              className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition-transform hover:scale-105 active:scale-95 disabled:opacity-60 ${
                running ? 'bg-[var(--tm-success)] text-[var(--tm-on-primary)]' : 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]'
              }`}
            >
              {running ? <Pause className="h-4 w-4" fill="currentColor" /> : <Play className="ml-0.5 h-4 w-4" fill="currentColor" />}
            </button>
            <div className="min-w-0 flex-1">
              <p className={`text-[11px] font-bold uppercase tracking-[0.1em] ${running ? 'text-[var(--tm-success)]' : 'text-[var(--tm-ink-muted)]'}`}>
                {running ? 'You are working on' : 'Paused'}
              </p>
              <p className="truncate text-[16px] font-bold text-[var(--tm-ink)]">{task.title}</p>
              {place && (
                <p className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-medium text-[var(--tm-ink-muted)]">
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: projectColor(place.project_id) }} />
                  <span className="truncate">
                    {place.project_name} › {place.subfolder_name}
                  </span>
                </p>
              )}
            </div>
            <span className="text-[24px] font-bold tabular-nums text-[var(--tm-ink)]" aria-label="Time tracked">
              <Seconds />
            </span>
            <button
              type="button"
              onClick={() => onOpen(task.id)}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--tm-border)] px-4 text-[13px] font-semibold text-[var(--tm-ink)] transition-colors hover:bg-[var(--tm-bg-sunken)]"
            >
              Open task <ArrowUpRight className="h-4 w-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
};
