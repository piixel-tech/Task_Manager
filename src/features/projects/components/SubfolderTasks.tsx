import { assigneesOf, TaskAssignees } from '../../tasks/components/TaskAssignees';
import React, { useCallback, useMemo, useState } from 'react';
import { useNavigate, type NavigateFunction } from 'react-router-dom';
import { AlertTriangle, ArrowUpRight, CalendarClock, CheckCircle2, CheckSquare, ChevronDown, Clock, Timer } from 'lucide-react';
import { Avatar } from '../../../components/ui/Avatar';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { EmptyState } from '../../../components/ui/EmptyState';
import { FilterBar, FilterSearch } from '../../../components/ui/FilterBar';
import { Stagger, StaggerItem } from '../../../components/ui/Stagger';
import { StatCard } from '../../../components/ui/StatCard';
import { StatusChip } from '../../../components/ui/StatusChip';
import { ItemCardSkeletons } from '../../../components/ui/ItemCard';
import { useAuthStore } from '../../../store/authStore';
import { toast } from '../../../store/useToastStore';
import { useApiQuery } from '../../../hooks/useApiQuery';
import { taskApi, type ApiTask } from '../../../services/http/taskApi';
import type { UserBrief } from '../../../services/http/projectApi';
import { formatDate } from '../../../utils/time';
import { formatDuration } from '../../../utils/format';
import { useNow } from '../../../hooks/useNow';
import { isOverdue, StatusDot } from '../../tasks/components/TaskMeta';
import { TaskTimerButton } from '../../tasks/components/TaskTimer';
import { useSubfolderPresence } from './useSubfolderPresence';
import { WorkingAvatars } from './WorkingAvatars';

export type TaskFilter = 'all' | 'in_progress' | 'upcoming' | 'overdue' | 'completed';
type Group = 'in_progress' | 'upcoming' | 'completed';

/** In review and changes-requested still count as in progress: the work is not finished. */
const groupOf = (t: ApiTask): Group => (t.status === 'approved' ? 'completed' : t.status === 'todo' ? 'upcoming' : 'in_progress');

const GROUPS: { id: Group; label: string }[] = [
  { id: 'in_progress', label: 'In progress' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'completed', label: 'Completed' }
];

const FILTER_LABEL: Record<TaskFilter, string> = {
  all: 'All',
  in_progress: 'In progress',
  upcoming: 'Upcoming',
  overdue: 'Overdue',
  completed: 'Completed'
};

const matches = (f: TaskFilter, t: ApiTask) => f === 'all' || (f === 'overdue' ? isOverdue(t) : groupOf(t) === f);

/** What an empty section says. */
const GROUP_EMPTY: Record<Group, { title: string; description: string }> = {
  in_progress: { title: 'Nothing in progress', description: 'Start a task’s timer and it moves here.' },
  upcoming: { title: 'Nothing coming up', description: 'Tasks nobody has started yet show up here.' },
  completed: { title: 'Nothing completed yet', description: 'Approved tasks are kept here.' }
};

const COMPLETED_SHOWN = 8;

/**
 * This subfolder's tasks through the same endpoint as the main task pages, so people only get what they may see.
 * Refreshes on task notifications and on the server's timer events (a teammate starting, pausing or stopping), and ticks once a
 * second while a timer is running.
 */
export const useSubfolderTasks = (subfolderId: string) => {
  // Through the data cache. Task notifications, timer events (anyone's) and task writes mark it stale (services/realtimeCache.ts).
  const query = useApiQuery(['tasks', 'subfolder', subfolderId], () => taskApi.list({ subfolder_id: subfolderId }), );
  const tasks: ApiTask[] | null = query.data ?? null;
  const error = tasks ? null : query.error;
  const fetchedAt = query.fetchedAt;

  // The page itself never ticks: the small <LiveSpent> / <LiveSession> below each own the one-second clock.
  /** Total tracked time at `now`, counting the running session as it grows. */
  const spent = useCallback((t: ApiTask, now: number) => t.total_seconds + (t.timer_running ? Math.max(0, (now - fetchedAt) / 1000) : 0), [fetchedAt]);
  /** How long the current session has been running at `now`. */
  const sessionSeconds = useCallback((t: ApiTask, now: number) => {
    const start = t.timer_started_at ? Date.parse(t.timer_started_at) : NaN;
    return Number.isNaN(start) ? 0 : Math.max(0, (now - start) / 1000);
  }, []);

  // Who has a timer running, live (the same websocket as chat).
  const { workersOn, activeIds } = useSubfolderPresence(subfolderId);

  return { tasks, error, spent, sessionSeconds, workersOn, activeIds };
};

export type SubfolderTasksData = ReturnType<typeof useSubfolderTasks>;

type Seconds = (t: ApiTask, now: number) => number;

/** Only these re-render every second, and only while the task's timer runs. */
const LiveSpent: React.FC<{ task: ApiTask; spent: Seconds }> = ({ task, spent }) => <>{formatDuration(spent(task, useNow(!!task.timer_running)))}</>;
const LiveSession: React.FC<{ task: ApiTask; seconds: Seconds; format: (s: number) => string }> = ({ task, seconds, format }) => <>{format(seconds(task, useNow(!!task.timer_running)))}</>;

const byDue = (a: ApiTask, b: ApiTask) => (a.due_date ?? '9999-12-31').localeCompare(b.due_date ?? '9999-12-31') || b.created_at.localeCompare(a.created_at);

const minutes = (seconds: number) => `${Math.max(1, Math.floor(seconds / 60))} min`;

const useTaskPath = () => {
  const role = useAuthStore((s) => s.user?.role);
  return (id: string) => `${role === 'admin' ? '/admin' : '/app'}/tasks/${id}`;
};

/** Everyone sees the card, but only the people on a task can open it. */
export const NO_TASK_ACCESS = 'Only people on this task can see its details';
const openTask = (navigate: NavigateFunction, taskPath: (id: string) => string, t: ApiTask) =>
  t.can_open === false ? toast.info(NO_TASK_ACCESS) : navigate(taskPath(t.id));

const counts = (tasks: ApiTask[]) => ({
  in_progress: tasks.filter((t) => groupOf(t) === 'in_progress').length,
  upcoming: tasks.filter((t) => groupOf(t) === 'upcoming').length,
  overdue: tasks.filter(isOverdue).length,
  completed: tasks.filter((t) => groupOf(t) === 'completed').length
});

/** Avatars of everyone with a running timer, with the task and how long this session has run. */
const WorkingNow: React.FC<{ tasks: ApiTask[]; sessionSeconds: Seconds; taskPath: (id: string) => string }> = ({ tasks, sessionSeconds, taskPath }) => {
  const navigate = useNavigate();
  const running = tasks.filter((t) => t.timer_running);
  if (running.length === 0) return null;
  return (
    <section aria-label="Who's working now" className="rounded-[var(--tm-radius-card)] border border-[var(--tm-border)] bg-[var(--tm-card)] p-4 shadow-soft-sm">
      <h3 className="mb-3 flex items-center gap-2 text-[13px] font-extrabold text-[var(--tm-ink)]">
        <StatusDot running /> Who's working now
        <span className="font-semibold text-[var(--tm-ink-muted)]">· {running.length}</span>
      </h3>
      <ul className="flex flex-wrap gap-3">
        {running.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              onClick={() => openTask(navigate, taskPath, t)}
              className="flex max-w-[320px] items-center gap-2.5 rounded-full bg-[var(--tm-card-muted)] py-1.5 pl-1.5 pr-4 text-left transition-colors hover:bg-[var(--tm-bg-sunken)]"
            >
              <Avatar name={t.assignee?.name ?? '?'} src={t.assignee?.avatar_url ?? undefined} size="sm" />
              <span className="min-w-0">
                <span className="block truncate text-[12.5px] font-bold text-[var(--tm-ink)]">{t.title}</span>
                <span className="block truncate text-[11.5px] text-[var(--tm-ink-muted)]">
                  {t.assignee?.name ?? 'Someone'} ·{' '}
                  <span className="font-semibold tabular-nums text-[var(--tm-success)]"><LiveSession task={t} seconds={sessionSeconds} format={formatDuration} /></span>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};

const TaskRow: React.FC<{ task: ApiTask; spent: Seconds; sessionSeconds: Seconds; workers: UserBrief[]; onOpen: () => void }> = ({
  task: t,
  spent,
  sessionSeconds,
  workers,
  onOpen
}) => (
  <StaggerItem>
    <div className="relative">
    <button
      type="button"
      onClick={onOpen}
      className={`flex w-full flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--tm-radius-card)] border bg-[var(--tm-card)] p-4 text-left shadow-soft-sm transition-[border-color,box-shadow] hover:shadow-soft ${
        t.can_work ? 'pr-16' : ''
      } ${
        t.timer_running
          ? 'border-[var(--tm-success)] shadow-[0_0_0_3px_var(--tm-success-bg)]'
          : 'border-[var(--tm-border)] hover:border-[var(--tm-primary-light)]'
      }`}
    >
      <span className="flex min-w-0 flex-1 basis-[220px] items-center gap-3">
        <TaskAssignees task={t} size="md" showName={false} />
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-bold text-[var(--tm-ink)]">{t.title}</span>
          <span className="block truncate text-[12px] text-[var(--tm-ink-muted)]">{assigneesOf(t).length > 1 ? assigneesOf(t).map((a) => a.user.name).join(', ') : (t.assignee?.name ?? 'Unassigned')}</span>
        </span>
      </span>
      <WorkingAvatars people={workers} />
      <StatusChip status={t.status} size="sm" />
      <span
        className={`flex ${t.start_date ? 'w-40' : 'w-24'} items-center gap-1.5 text-[12.5px] font-semibold ${isOverdue(t) ? 'text-[var(--tm-danger)]' : 'text-[var(--tm-ink-soft)]'}`}
        title={t.due_date ? (isOverdue(t) ? 'Overdue' : 'Due date') : undefined}
      >
        <CalendarClock className="h-4 w-4 shrink-0" />
        {t.start_date ? `${formatDate(t.start_date, 'MMM d')} → ` : ''}
        {t.due_date ? formatDate(t.due_date, 'MMM d') : 'No date'}
      </span>
      <span className="flex w-20 items-center gap-1.5 text-[12.5px] font-semibold tabular-nums text-[var(--tm-ink-soft)]" title="Time spent">
        <Clock className="h-4 w-4 shrink-0" />
        <LiveSpent task={t} spent={spent} />
      </span>
      {t.timer_running && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--tm-success-bg)] px-2.5 py-1 text-[11px] font-bold text-[var(--tm-success)]">
          <StatusDot running /> Running <LiveSession task={t} seconds={sessionSeconds} format={minutes} />
        </span>
      )}
    </button>
    {t.can_work && (
      <span className="absolute right-4 top-1/2 -translate-y-1/2">
        <TaskTimerButton task={t} />
      </span>
    )}
    </div>
  </StaggerItem>
);

interface TabProps {
  data: SubfolderTasksData;
  filter: TaskFilter;
  onFilter: (f: TaskFilter) => void;
}

/** The Tasks tab: KPI row (click to filter), who's working now, then the tasks grouped by progress. */
export const SubfolderTasksTab: React.FC<TabProps> = ({ data, filter, onFilter }) => {
  const navigate = useNavigate();
  const taskPath = useTaskPath();
  const { tasks, error, spent, sessionSeconds, workersOn } = data;
  const [search, setSearch] = useState('');
  const [allCompleted, setAllCompleted] = useState(false);
  /** Completed work is tucked into a dropdown, closed until asked for (or until the Completed filter is on). */
  const [completedOpen, setCompletedOpen] = useState(false);

  const c = useMemo(() => counts(tasks ?? []), [tasks]);
  const q = search.trim().toLowerCase();
  const visible = useMemo(
    () =>
      (tasks ?? [])
        .filter((t) => matches(filter, t) && (!q || t.title.toLowerCase().includes(q) || assigneesOf(t).some((a) => a.user.name.toLowerCase().includes(q))))
        .sort(byDue),
    [tasks, filter, q]
  );

  const toggle = (f: TaskFilter) => onFilter(filter === f ? 'all' : f);

  if (!tasks) return error ? <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div> : <ItemCardSkeletons count={4} />;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-4 max-sm:gap-2.5">
        <StatCard label="In progress" value={c.in_progress} icon={<Clock className="h-5 w-5" />} tone="warn" hint="Being worked on or in review" onClick={() => toggle('in_progress')} />
        <StatCard label="Upcoming" value={c.upcoming} icon={<CalendarClock className="h-5 w-5" />} tone="primary" hint="Not started yet" onClick={() => toggle('upcoming')} />
        <StatCard label="Overdue" value={c.overdue} icon={<AlertTriangle className="h-5 w-5" />} tone="bad" hint="Past the due date" onClick={() => toggle('overdue')} />
        <StatCard label="Completed" value={c.completed} icon={<CheckCircle2 className="h-5 w-5" />} tone="ok" hint="Approved" onClick={() => toggle('completed')} />
      </div>

      <WorkingNow tasks={tasks} sessionSeconds={sessionSeconds} taskPath={taskPath} />

      {tasks.length > 0 && (
        <FilterBar
          activeCount={(filter !== 'all' ? 1 : 0) + (q ? 1 : 0)}
          chips={filter !== 'all' ? [{ key: 'filter', label: FILTER_LABEL[filter], onRemove: () => onFilter('all') }] : []}
          onClear={() => {
            onFilter('all');
            setSearch('');
          }}
        >
          <FilterSearch value={search} onChange={setSearch} placeholder="Search tasks or people" />
        </FilterBar>
      )}

      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}

      {visible.length === 0 ? (
        <EmptyState
          icon={<CheckSquare className="h-6 w-6 text-[var(--tm-primary-dark)]" />}
          title={tasks.length === 0 ? 'No tasks in this subfolder yet' : 'No tasks match'}
          description={tasks.length === 0 ? 'Tasks created for this subfolder show up here.' : 'Try another filter or search.'}
        />
      ) : (
        <div className="space-y-5">
          {GROUPS.map((g) => {
            const all = visible.filter((t) => groupOf(t) === g.id);
            // The open-work sections stay listed when empty (unless a filter or search is on), so none seems to have gone missing.
            if (all.length === 0 && (filter !== 'all' || q)) return null;
            const rows = g.id === 'completed' && !allCompleted ? all.slice(0, COMPLETED_SHOWN) : all;
            const collapsed = g.id === 'completed' && !completedOpen && filter !== 'completed' && !q;
            return (
              <section key={`${g.id}-${filter}-${q}`} aria-label={g.label}>
                <h3 className="mb-3 px-1 text-[13px] font-extrabold text-[var(--tm-ink)]">
                  {g.id === 'completed' ? (
                    <button
                      type="button"
                      aria-expanded={!collapsed}
                      onClick={() => setCompletedOpen(!completedOpen)}
                      className="flex items-center gap-2 rounded-full py-0.5 pr-2 hover:text-[var(--tm-primary-dark)]"
                    >
                      <ChevronDown className={`h-4 w-4 transition-transform ${collapsed ? '-rotate-90' : ''}`} />
                      {g.label} ({all.length})
                    </button>
                  ) : (
                    <span className="flex items-center gap-2">
                      {g.label}
                      <span className="rounded-full bg-[var(--tm-bg-sunken)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--tm-ink-soft)]">{all.length}</span>
                    </span>
                  )}
                </h3>
                {!collapsed && all.length === 0 && <EmptyState size="compact" className="py-4" title={GROUP_EMPTY[g.id].title} description={GROUP_EMPTY[g.id].description} />}
                {!collapsed && (
                <Stagger className="space-y-3" role="list">
                  {rows.map((t) => (
                    <TaskRow key={t.id} task={t} spent={spent} sessionSeconds={sessionSeconds} workers={workersOn(t.id)} onOpen={() => openTask(navigate, taskPath, t)} />
                  ))}
                </Stagger>
                )}
                {g.id === 'completed' && !collapsed && all.length > COMPLETED_SHOWN && (
                  <div className="mt-3 flex justify-center">
                    <Button variant="outline" size="sm" onClick={() => setAllCompleted((v) => !v)}>
                      {allCompleted ? 'Show fewer' : `Show all ${all.length}`}
                    </Button>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};

/** Overview card: the four counts and the first few tasks in progress. Opens the Tasks tab, filtered. */
export const SubfolderTaskSummary: React.FC<{ data: SubfolderTasksData; onOpen: (f: TaskFilter) => void; className?: string }> = ({ data, onOpen, className = '' }) => {
  const navigate = useNavigate();
  const taskPath = useTaskPath();
  const { tasks, error, spent, workersOn } = data;
  const c = useMemo(() => counts(tasks ?? []), [tasks]);
  const active = (tasks ?? []).filter((t) => groupOf(t) === 'in_progress').sort(byDue).slice(0, 3);

  const stats: { f: TaskFilter; label: string; value: number; tone: string }[] = [
    { f: 'in_progress', label: 'In progress', value: c.in_progress, tone: 'text-[var(--tm-warning)]' },
    { f: 'upcoming', label: 'Upcoming', value: c.upcoming, tone: 'text-[var(--tm-ink)]' },
    { f: 'overdue', label: 'Overdue', value: c.overdue, tone: 'text-[var(--tm-danger)]' },
    { f: 'completed', label: 'Completed', value: c.completed, tone: 'text-[var(--tm-success)]' }
  ];

  return (
    <Card className={className}>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
<CardTitle className="text-base font-extrabold">Tasks</CardTitle>
<CardDescription>What is moving in this subfolder.</CardDescription>
</div>
          <Button variant="ghost" size="sm" onClick={() => onOpen('all')} rightIcon={<ArrowUpRight className="h-4 w-4" />}>
            View all
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {!tasks ? (
          error ? (
            <p className="text-[13px] text-[var(--tm-ink-muted)]">{error}</p>
          ) : (
            <div className="h-16 animate-pulse rounded-[var(--tm-radius-md)] bg-[var(--tm-bg-sunken)]" />
          )
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {stats.map((s) => (
                <button
                  key={s.f}
                  type="button"
                  onClick={() => onOpen(s.f)}
                  className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-3 text-left transition-colors hover:bg-[var(--tm-bg-sunken)]"
                >
                  <span className={`block text-[24px] font-extrabold leading-none tabular-nums ${s.tone}`}>{s.value}</span>
                  <span className="mt-1.5 block text-[12px] font-semibold text-[var(--tm-ink-muted)]">{s.label}</span>
                </button>
              ))}
            </div>
            {active.length > 0 && (
              <ul className="space-y-2">
                {active.map((t) => (
                  <li key={t.id} className="relative">
                    <button
                      type="button"
                      onClick={() => openTask(navigate, taskPath, t)}
                      className={`flex w-full items-center gap-3 rounded-[var(--tm-radius-md)] px-2 py-1.5 text-left transition-colors hover:bg-[var(--tm-card-muted)] ${t.can_work ? 'pr-12' : ''} ${
                        t.timer_running ? 'bg-[var(--tm-success-bg)]' : ''
                      }`}
                    >
                      <TaskAssignees task={t} size="sm" showName={false} />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--tm-ink)]">{t.title}</span>
                      <WorkingAvatars people={workersOn(t.id)} />
                      {t.timer_running && (
                        <span className="inline-flex items-center gap-1 text-[11.5px] font-bold text-[var(--tm-success)]">
                          <Timer className="h-3.5 w-3.5" />
                          <LiveSpent task={t} spent={spent} />
                        </span>
                      )}
                    </button>
                    {t.can_work && (
                      <span className="absolute right-2 top-1/2 -translate-y-1/2">
                        <TaskTimerButton task={t} size="sm" />
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {tasks.length === 0 && <p className="text-[13px] text-[var(--tm-ink-muted)]">No tasks in this subfolder yet.</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
};
