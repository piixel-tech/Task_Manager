import React from 'react';
import { Pause, Play } from 'lucide-react';
import { useApiQuery } from '../../../hooks/useApiQuery';
import { taskApi } from '../../../services/http/taskApi';
import { useTimerStore } from '../../../store/useTimerStore';
import { useMyTimerSeconds, useMyTimerState } from './useMyTimer';

const clock = (total: number) => {
  const s = Math.max(0, Math.floor(total));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const R = 19;
const CIRC = 2 * Math.PI * R;

/** Only this ticks every second: the clock and the ring (one lap = an hour). */
const Ticking: React.FC<{ running: boolean; busy: boolean; title: string }> = ({ running, busy, title }) => {
  const seconds = useMyTimerSeconds();
  // (Sessions that started today, as of when the log loaded.)
  return (
    <>
      <div className="min-w-0 text-right">
        <p className="text-[19px] font-bold leading-none tabular-nums" aria-label="Time tracked">
          {clock(seconds)}
        </p>
      </div>
      <button
        type="button"
        disabled={busy}
        aria-label={running ? `Pause timer on ${title}` : `Resume timer on ${title}`}
        onClick={(e) => {
          e.stopPropagation();
          void (running ? useTimerStore.getState().pause() : useTimerStore.getState().resume());
        }}
        className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full disabled:opacity-60"
      >
        <svg aria-hidden viewBox="0 0 44 44" className="absolute inset-0 h-full w-full -rotate-90">
          <circle cx="22" cy="22" r={R} fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="2" />
          <circle cx="22" cy="22" r={R} fill="none" stroke="var(--tm-primary-light)" strokeWidth="2" strokeLinecap="round" strokeDasharray={CIRC} strokeDashoffset={CIRC * (1 - ((seconds % 3600) / 3600))} />
        </svg>
        <span className="relative grid h-8 w-8 place-items-center rounded-full bg-[var(--tm-primary-light)] text-[var(--tm-solid)]">
          {running ? <Pause className="h-3.5 w-3.5" fill="currentColor" /> : <Play className="ml-0.5 h-3.5 w-3.5" fill="currentColor" />}
        </span>
      </button>
    </>
  );
};

/**
 * "Now tracking" under the search: the task my own timer is on, in a charcoal card. Click it to open the task; the lavender button
 * pauses (or resumes). It is the shared timer, so it agrees with the rail and the rows. Nothing shows when there is no timer.
 */
export const NowTracking: React.FC<{ onOpen: (taskId: string) => void }> = ({ onOpen }) => {
  const { running, paused, task, busy } = useMyTimerState();
  const on = (running || paused) && !!task;
  const detail = useApiQuery(['tasks', 'working-on', task?.id ?? ''], () => taskApi.get(task!.id), { enabled: on });
  const place = on && detail.data?.id === task.id ? detail.data : null;

  if (!on || !task) return null;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${running ? 'Now tracking' : 'Paused'}: ${task.title}. Open the task`}
      onClick={() => onOpen(task.id)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen(task.id))}
      className="relative cursor-pointer overflow-hidden rounded-[18px] bg-[var(--tm-solid)] p-3.5 text-[var(--tm-solid-ink)] outline-none focus-visible:shadow-glow"
    >
      {running && <span aria-hidden className="pointer-events-none absolute -inset-6 rounded-full bg-[var(--tm-primary-light)]/15 blur-2xl motion-safe:animate-pulse" />}
      <div className="relative flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-white/70">
            <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${running ? 'bg-[var(--tm-success)] motion-safe:animate-pulse' : 'bg-white/40'}`} />
            {running ? 'Now tracking' : 'Paused'}
          </p>
          <p className="mt-1 truncate text-[14.5px] font-semibold">{task.title}</p>
          {place && (
            <p className="truncate text-[12px] text-white/60">
              {place.project_name} › {place.subfolder_name}
            </p>
          )}
        </div>
        <Ticking running={running} busy={busy} title={task.title} />
      </div>
    </div>
  );
};
