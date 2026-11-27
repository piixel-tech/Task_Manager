import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CalendarClock, CheckSquare, ChevronLeft, ChevronDown, ClipboardCheck, Clock, Inbox, LayoutList, Plus, Search, Send, User, Users } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { PageHeader } from '../../../components/ui/PageHeader';
import { StatCard } from '../../../components/ui/StatCard';
import { useMasterSelection } from '../../../components/ui/MasterDetail';
import { EmptyState } from '../../../components/ui/EmptyState';
import { SkeletonCard, SkeletonGrid } from '../../../components/ui/Skeleton';
import { useTimerStore } from '../../../store/useTimerStore';
import { SubmitReviewModal } from '../../reviews/components/SubmitReviewModal';
import { useAuthStore } from '../../../store/authStore';
import { useApiQuery } from '../../../hooks/useApiQuery';
import { reviewApi } from '../../../services/http/reviewApi';
import { plainText } from '../../reviews/reviewData';
import { taskApi, type Asset, type ApiPriority, type ApiTask, type ApiTaskStatus, type TaskScope } from '../../../services/http/taskApi';
import { getTodayDateString } from '../../../utils/time';
import { isOverdue } from '../components/TaskMeta';
import { deadlineHeat } from '../../../utils/deadlineHeat';
import { TaskFormModal } from '../components/TaskFormModal';
import { ViewTiles, type ViewTileGroup } from '../components/ViewTiles';
import { FilterChips, FiltersPopover } from '../components/TaskFilters';
import { TaskListRow } from '../components/TaskListRow';
import { PullToRefresh } from '../../../components/ui/PullToRefresh';
import { TaskDetailPanel } from '../components/TaskDetailPanel';

const STATUS_OPTIONS: { value: '' | ApiTaskStatus; label: string }[] = [
  { value: '', label: 'Any status' },
  { value: 'todo', label: 'To do' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'changes_requested', label: 'Changes requested' },
  { value: 'approved', label: 'Approved' }
];

const PRIORITY_OPTIONS: { value: '' | ApiPriority; label: string }[] = [
  { value: '', label: 'Any priority' },
  { value: 'urgent', label: 'Urgent' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' }
];

const DUE_OPTIONS = [
  { value: '', label: 'Any due date' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'none', label: 'No date' }
];

type Scope = TaskScope;
// Which tasks a view holds (created, assigned, by me, review, all) is decided by the server (backend/app/services/task_scopes.py),
// together with the counts, the search and the filters, so the tiles, the cards and the list always agree.

/** The four counted groups, same rule as the server's `bucket`: completed tasks are in none of them. */
type Bucket = 'pending' | 'upcoming' | 'in_progress' | 'overdue';
const bucketOf = (t: ApiTask, today: string): Bucket | null =>
  t.status === 'approved' ? null : t.status === 'submitted' || t.status === 'changes_requested' ? 'pending' : t.due_date && t.due_date < today ? 'overdue' : t.status === 'in_progress' ? 'in_progress' : 'upcoming';

/** Quick filters a stat card can set through `?quick=`. */
const OPEN_STATUSES = ['todo', 'in_progress', 'changes_requested'];
const QUICK: Record<string, { label: string; test: (t: ApiTask, today: string) => boolean }> = {
  overdue: { label: 'Overdue', test: (t, today) => bucketOf(t, today) === 'overdue' },
  pending: { label: 'Pending', test: (t, today) => bucketOf(t, today) === 'pending' },
  upcoming: { label: 'Upcoming', test: (t, today) => bucketOf(t, today) === 'upcoming' },
  in_progress: { label: 'In progress', test: (t, today) => bucketOf(t, today) === 'in_progress' },
  due_today: { label: 'Due today', test: (t, today) => OPEN_STATUSES.includes(t.status) && t.due_date === today },
  running: { label: 'Timer running', test: (t) => t.timer_running },
  open: { label: 'Open', test: (t) => OPEN_STATUSES.includes(t.status) },
  in_review: { label: 'In review', test: (t) => t.status === 'submitted' || t.status === 'changes_requested' }
};

const VIEW_INFO: Record<Scope, { label: string; hint: string }> = {
  created: { label: 'My tasks', hint: 'Created by me, for me' },
  assigned: { label: 'Assigned to me', hint: 'Given to me by others' },
  by_me: { label: 'Assigned by me', hint: 'Handed to others' },
  review: { label: 'Pending review', hint: 'Waiting for a review' },
  all: { label: 'All tasks', hint: 'Everything above' },
  mine: { label: 'My tasks', hint: 'Everything on my own plate' },
  team: { label: 'Team tasks', hint: 'Everyone else’s work' }
};

type GroupId = 'changes' | 'overdue' | 'in_progress' | 'upcoming' | 'submitted' | 'done';
/** Always listed (even when empty) in the views that hold open work, so these sections never seem to have gone missing. */
const CORE_GROUPS: GroupId[] = ['overdue', 'in_progress', 'upcoming', 'done'];
const GROUPS: { id: GroupId; label: string }[] = [
  { id: 'changes', label: 'Changes requested' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'submitted', label: 'Submitted' },
  { id: 'done', label: 'Completed' }
];

type SortKey = 'due' | 'newest' | 'priority' | 'title';
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'due', label: 'Due date' },
  { value: 'newest', label: 'Newest' },
  { value: 'priority', label: 'Priority' },
  { value: 'title', label: 'Title' }
];
const GROUP_DOT: Record<GroupId, string> = {
  changes: 'var(--tm-danger)',
  overdue: 'var(--tp-red)',
  in_progress: 'var(--tm-accent)',
  upcoming: 'var(--tm-primary-dark)',
  submitted: 'var(--tm-info)',
  done: 'var(--tm-success)'
};
/** What an empty section says, so Overdue, In progress, Upcoming and Completed are never just blank. */
const GROUP_EMPTY: Partial<Record<GroupId, { title: string; description: string; action?: string }>> = {
  overdue: { title: 'Nothing overdue', description: 'Tasks past their due date show up here.' },
  in_progress: { title: 'Nothing in progress', description: 'Start a task’s timer and it moves here.' },
  upcoming: { title: 'Nothing coming up', description: 'Tasks you have not started show up here.', action: 'New task' },
  done: { title: 'Nothing completed yet', description: 'Approved tasks are kept here.' }
};
const PRIORITY_RANK: Record<ApiPriority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

const byDue = (a: ApiTask, b: ApiTask) => (a.due_date ?? '9999-12-31').localeCompare(b.due_date ?? '9999-12-31') || b.created_at.localeCompare(a.created_at);
const SORTERS: Record<SortKey, (a: ApiTask, b: ApiTask) => number> = {
  due: byDue,
  newest: (a, b) => b.created_at.localeCompare(a.created_at),
  priority: (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || byDue(a, b),
  title: (a, b) => a.title.localeCompare(b.title)
};

const NO_TASKS: ApiTask[] = [];

export const TasksPage: React.FC = () => {
  const navigate = useNavigate();
  const me = useAuthStore((s) => s.user);
  const isAdmin = me?.role === 'admin';
  const prefix = isAdmin ? '/admin' : '/app';

  const [scope, setScope] = useState<Scope>('all');
  const [projectId, setProjectId] = useState('');
  const [status, setStatus] = useState<'' | ApiTaskStatus>('');
  const [subfolderId, setSubfolderId] = useState('');
  const [priority, setPriority] = useState<'' | ApiPriority>('');
  const [personId, setPersonId] = useState(''); // Team tasks: one employee
  const [due, setDue] = useState<'' | 'overdue' | 'today' | 'week' | 'none'>('');
  const [search, setSearch] = useState('');
  // The search runs on the server: wait for a pause in typing before asking.
  const [term, setTerm] = useState('');
  useEffect(() => {
    const t = window.setTimeout(() => setTerm(search.trim()), 250);
    return () => window.clearTimeout(t);
  }, [search]);
  const [sort, setSort] = useState<SortKey>('due');
  // Groups open when they hold tasks and closed when empty; Completed is always closed until clicked. A manual open/close is kept for
  // this visit only, and dropped when the group empties or gets its first task so the default applies again.
  const [manual, setManual] = useState<Partial<Record<GroupId, boolean>>>({});
  const hadTasks = useRef<Partial<Record<GroupId, boolean>>>({});
  const isOpen = (id: GroupId, count: number) => manual[id] ?? (id !== 'done' && count > 0);
  const toggleGroup = (id: GroupId, count: number) => setManual((m) => ({ ...m, [id]: !isOpen(id, count) }));
  const [creating, setCreating] = useState(false);

  // A stat card elsewhere can open this page already filtered (?quick=overdue).
  const [params, setParams] = useSearchParams();
  const quickParam = params.get('quick') ?? '';
  const quick = quickParam in QUICK ? quickParam : '';
  const setQuick = (v: string) => setParams(v ? { quick: v } : {}, { replace: true });

  // Through the data cache: a revisit shows the last list at once and refreshes it behind the scenes. Task notifications, timer
  // changes and any task write mark it stale (services/realtimeCache.ts), so there is no per-page refetch wiring here.
  // The view, project, subfolder, status, priority, due date and search are all applied by the server, so the groups and every count follow.
  // `keepPrevious`: while a new filter's answer loads, the current list stays on screen (dimmed) instead of flashing to a skeleton.
  const person = scope === 'team' ? personId : '';
  const tasksQuery = useApiQuery(
    ['tasks', 'list', scope, projectId, subfolderId, status, priority, due, term, person],
    () => taskApi.list({ scope, limit: 500, project_id: projectId || undefined, subfolder_id: subfolderId || undefined, assignee_id: person || undefined, status: status || undefined, priority: priority || undefined, due: due || undefined, q: term || undefined }),
    { keepPrevious: true }
  );
  // How many open tasks each view holds (the tiles), whatever filters are set.
  const countsQuery = useApiQuery(['tasks', 'counts'], () => taskApi.counts());
  const tasks = tasksQuery.data ?? NO_TASKS;
  const loading = tasksQuery.loading;
  const error = tasksQuery.error;
  const load = tasksQuery.reload;
  // The filter menu only offers projects and subfolders that hold a task assigned to me.
  const filterOptions = useApiQuery(['tasks', 'filter-options'], () => taskApi.filterOptions());
  const optionsLoading = filterOptions.loading && !filterOptions.data;

  // Filtered, sorted, then split into the list's groups (the flat order is what the detail selection follows).
  const visible = useMemo(() => {
    const today = getTodayDateString();
    const groupOf = (t: ApiTask): GroupId =>
      t.status === 'changes_requested' ? 'changes' : t.status === 'approved' ? 'done' : t.status === 'submitted' ? 'submitted' : isOverdue(t) ? 'overdue' : t.status === 'in_progress' ? 'in_progress' : 'upcoming';
    const kept = tasks.filter((t) => {
      return !quick || QUICK[quick].test(t, today);
    });
    kept.sort(SORTERS[sort]);
    const showCore = kept.length > 0 && ['created', 'assigned', 'all', 'mine'].includes(scope) && !quick && !status && !due && !term;
    const groups = GROUPS.map((g) => ({ ...g, tasks: kept.filter((t) => groupOf(t) === g.id) })).filter((g) => g.tasks.length > 0 || (showCore && CORE_GROUPS.includes(g.id)));
    return { groups, flat: groups.flatMap((g) => g.tasks) };
  }, [tasks, scope, quick, status, due, term, sort]);

  useEffect(() => {
    const now: Partial<Record<GroupId, boolean>> = {};
    visible.groups.forEach((g) => (now[g.id] = g.tasks.length > 0));
    const changed = GROUPS.filter(({ id }) => !!now[id] !== !!hadTasks.current[id]).map(({ id }) => id);
    hadTasks.current = now;
    if (changed.length) {
      setManual((m) => {
        const next = { ...m };
        changed.forEach((id) => delete next[id]);
        return next;
      });
    }
  }, [visible.groups]);

  const tabCount = (s: Scope) => countsQuery.data?.[s]?.total ?? 0;
  // The four cards count the same tasks the list holds (this view with the filters), in the same groups as the list.
  const cards = useMemo(() => {
    const today = getTodayDateString();
    const n: Record<Bucket, number> = { pending: 0, upcoming: 0, in_progress: 0, overdue: 0 };
    tasks.forEach((t) => {
      const b = bucketOf(t, today);
      if (b) n[b] += 1;
    });
    return n;
  }, [tasks]);
  const openCount = cards.pending + cards.upcoming + cards.in_progress + cards.overdue;

  const { selected, open, select, back } = useMasterSelection(visible.flat);

  // Timer and submit, same rules as the task detail page (only the assignee, `can_work`).
  const busy = useTimerStore((s) => s.busy);
  const [submitting, setSubmitting] = useState(false);
  // The panel counts the running time itself (a tiny leaf ticks), so this page does not re-render every second.
  const timerRunning = selected?.timer_running;
  const timerTotal = selected?.total_seconds;
  const loadedAt = useMemo(() => Date.now(), [selected?.id, timerRunning, timerTotal]);

  // Play / pause go through the shared timer (one running timer per person, toast on a switch); the list refreshes after.
  const startTimer = () => useTimerStore.getState().play(selected!);
  const stopTimer = () => useTimerStore.getState().pause();

  // Pending review tab: what the reviewer asked to change on the selected task.
  const [requested, setRequested] = useState<{ taskId: string; comments: string | null; html: boolean; files: Asset[] } | null>(null);
  const selectedId = selected?.id;
  const selectedStatus = selected?.status;
  useEffect(() => {
    if (scope !== 'review' || !selectedId || selectedStatus !== 'changes_requested') return;
    let live = true;
    reviewApi
      .rounds(selectedId)
      .then((rounds) => {
        const last = [...rounds].reverse().find((r) => r.decision === 'changes_requested');
        if (live) setRequested({ taskId: selectedId, comments: last?.comments ?? null, html: !!last?.comments_html, files: last?.comment_files ?? [] });
      })
      .catch(() => live && setRequested({ taskId: selectedId, comments: null, html: false, files: [] }));
    return () => {
      live = false;
    };
  }, [scope, selectedId, selectedStatus]);
  // Sent-back tasks show who asked for changes and what they wrote (the newest "changes requested" round).
  const [feedback, setFeedback] = useState<Record<string, { reviewer: string | null; comments: string | null }>>({});
  const sentBackKey = tasks.filter((t) => t.status === 'changes_requested').map((t) => t.id + ':' + t.review_rounds).join(','); // a new round refetches
  useEffect(() => {
    let live = true;
    sentBackKey.split(',').filter(Boolean).map((k) => k.split(':')[0]).forEach((id) =>
      reviewApi
        .rounds(id)
        .then((rounds) => {
          const last = [...rounds].reverse().find((r) => r.decision === 'changes_requested');
          if (live) setFeedback((f) => ({ ...f, [id]: { reviewer: last?.decided_by?.name ?? null, comments: plainText(last?.comments, last?.comments_html) || null } }));
        })
        .catch(() => live && setFeedback((f) => ({ ...f, [id]: { reviewer: null, comments: null } })))
    );
    return () => {
      live = false;
    };
  }, [sentBackKey]);

  const filterCount = (projectId ? 1 : 0) + (status ? 1 : 0) + (quick ? 1 : 0) + (subfolderId ? 1 : 0) + (priority ? 1 : 0) + (due ? 1 : 0) + (person ? 1 : 0);
  const clearAll = () => {
    setProjectId('');
    setStatus('');
    setQuick('');
    setSubfolderId('');
    setPriority('');
    setDue('');
    setPersonId('');
    setSearch('');
    setTerm('');
  };
  const projectOptions = [{ value: '', label: 'All projects' }, ...(filterOptions.data?.projects ?? []).map((p) => ({ value: p.id, label: p.name }))];
  // The subfolder list follows the chosen project.
  const subfolderChoices = [
    { value: '', label: 'All subfolders' },
    ...(filterOptions.data?.subfolders ?? []).filter((s) => !projectId || s.project_id === projectId).map((s) => ({ value: s.id, label: s.name }))
  ];
  const personOptions = [{ value: '', label: 'Everyone' }, ...(filterOptions.data?.people ?? []).map((p) => ({ value: p.id, label: p.name }))];
  const labelOf = (opts: { value: string; label: string }[], v: string) => opts.find((o) => o.value === v)?.label ?? v;
  const chips = [
    quick && { key: 'quick', label: QUICK[quick].label, onRemove: () => setQuick('') },
    projectId && { key: 'project', label: `Project: ${labelOf(projectOptions, projectId)}`, onRemove: () => { setProjectId(''); setSubfolderId(''); } },
    subfolderId && { key: 'subfolder', label: `Subfolder: ${labelOf(subfolderChoices, subfolderId)}`, onRemove: () => setSubfolderId('') },
    status && { key: 'status', label: `Status: ${labelOf(STATUS_OPTIONS, status)}`, onRemove: () => setStatus('') },
    priority && { key: 'priority', label: `Priority: ${labelOf(PRIORITY_OPTIONS, priority)}`, onRemove: () => setPriority('') },
    due && { key: 'due', label: `Due: ${labelOf(DUE_OPTIONS, due)}`, onRemove: () => setDue('') },
    person && { key: 'person', label: `Person: ${labelOf(personOptions, person)}`, onRemove: () => setPersonId('') }
  ].filter(Boolean) as { key: string; label: string; onRemove: () => void }[];

  const view = VIEW_INFO[scope];
  // The admin has their own work, the team's work and the overview as separate views; everyone else keeps the original views.
  const adminTiles: ViewTileGroup[] = [
    { label: 'My work', tiles: [{ id: 'mine', ...VIEW_INFO.mine, icon: <User />, count: tabCount('mine') }] },
    { label: 'Delegated', tiles: [{ id: 'by_me', ...VIEW_INFO.by_me, icon: <Send />, count: tabCount('by_me') }] },
    { label: 'Team', tiles: [{ id: 'team', ...VIEW_INFO.team, icon: <Users />, count: tabCount('team') }] },
    { label: 'To approve', tiles: [{ id: 'review', ...VIEW_INFO.review, icon: <ClipboardCheck />, count: tabCount('review'), alert: true }] },
    { label: 'Overview', tiles: [{ id: 'all', ...VIEW_INFO.all, icon: <LayoutList />, count: tabCount('all') }] }
  ];
  const tileGroups: ViewTileGroup[] = isAdmin ? adminTiles : [
    { label: 'To do', tiles: [
      { id: 'created', ...VIEW_INFO.created, icon: <User />, count: tabCount('created') },
      { id: 'assigned', ...VIEW_INFO.assigned, icon: <Inbox />, count: tabCount('assigned') }
    ] },
    { label: 'Delegated', tiles: [{ id: 'by_me', ...VIEW_INFO.by_me, icon: <Send />, count: tabCount('by_me') }] },
    { label: 'To approve', tiles: [{ id: 'review', ...VIEW_INFO.review, icon: <ClipboardCheck />, count: tabCount('review'), alert: true }] },
    { label: 'Overview', tiles: [{ id: 'all', ...VIEW_INFO.all, icon: <LayoutList />, count: tabCount('all') }] }
  ];

  return (
    <>
      <PageHeader
        title={scope === 'all' || isAdmin ? 'Tasks' : 'My tasks'}
        description="Open a task for its files, progress and timer."
        actions={
          <Button size="sm" onClick={() => setCreating(true)} leftIcon={<Plus className="h-4 w-4" />}>
            New task
          </Button>
        }
      />

      <ViewTiles groups={tileGroups} active={scope} onChange={(id) => setScope(id as Scope)} />

      <section aria-label={`${view.label} at a glance`} className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="text-[15px] font-semibold text-[var(--tm-ink)]">{view.label} at a glance</h2>
          <p className="text-[12.5px] font-medium text-[var(--tm-ink-muted)]">Click a number to show only those tasks</p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-4 max-sm:gap-2.5">
          <StatCard label="Pending" value={cards.pending} icon={<ClipboardCheck className="h-5 w-5" />} tone="neutral" hint="Waiting for review or changes" onClick={() => { setStatus(''); setQuick('pending'); }} />
          <StatCard label="Upcoming" value={cards.upcoming} icon={<CalendarClock className="h-5 w-5" />} tone="primary" hint="Not started yet" onClick={() => { setStatus(''); setQuick('upcoming'); }} />
          <StatCard label="In progress" value={cards.in_progress} icon={<Clock className="h-5 w-5" />} tone="warn" hint="Being worked on" onClick={() => { setStatus(''); setQuick('in_progress'); }} />
          <StatCard
            label="Overdue"
            value={cards.overdue}
            icon={<AlertTriangle className="h-5 w-5" />}
            tone="bad"
            className="bg-[var(--tm-danger-bg)]!"
            valueClassName="text-[var(--tm-danger)]"
            hint="Past the due date"
            onClick={() => { setStatus(''); setQuick('overdue'); }}
          />
        </div>
      </section>

      {error && (
        <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(320px,460px)_minmax(0,1fr)]">
        <section
          aria-label={view.label}
          className={`min-w-0 flex-col gap-3 rounded-[var(--tm-radius-card)] border border-[var(--tm-border)]/60 bg-[var(--tm-card)] p-4 shadow-soft-xs ${open ? 'hidden lg:flex' : 'flex'}`}
        >
          <label className="flex h-11 items-center gap-2 rounded-full border border-[var(--tm-border)] bg-[var(--tm-card)] px-4 text-[var(--tm-ink-muted)] transition-[border-color,box-shadow] focus-within:border-[var(--tm-primary-light)] focus-within:shadow-glow">
            <Search className="h-4 w-4 shrink-0" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search in ${view.label}`}
              aria-label={`Search in ${view.label}`}
              className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-[var(--tm-ink)] outline-none placeholder:text-[var(--tm-ink-muted)]"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold text-[var(--tm-ink)]">
              {view.label} <span className="tabular-nums text-[var(--tm-ink-muted)]">· {openCount}</span>
            </h3>
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:justify-end">
              <FiltersPopover
                activeCount={filterCount}
                resultCount={visible.flat.length}
                onClearAll={clearAll}
                fields={[
                  { key: 'project', label: 'Project', value: projectId, options: projectOptions, loading: optionsLoading, onChange: (v) => { setProjectId(v); setSubfolderId(''); } },
                  { key: 'subfolder', label: 'Subfolder', value: subfolderId, options: subfolderChoices, loading: optionsLoading, onChange: setSubfolderId },
                  { key: 'status', label: 'Status', value: status, options: STATUS_OPTIONS, onChange: (v) => setStatus(v as '' | ApiTaskStatus) },
                  ...(isAdmin && scope === 'team' ? [{ key: 'person', label: 'Person', value: personId, options: personOptions, loading: optionsLoading, onChange: setPersonId }] : []),
                  { key: 'priority', label: 'Priority', value: priority, options: PRIORITY_OPTIONS, onChange: (v) => setPriority(v as '' | ApiPriority) },
                  { key: 'due', label: 'Due', value: due, options: DUE_OPTIONS, onChange: (v) => setDue(v as typeof due) }
                ]}
              />
              <span className="flex-1" />
              <label className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-[var(--tm-border)] bg-[var(--tm-card)] pl-4 pr-2 text-[13px] font-semibold text-[var(--tm-ink-muted)]">
                Sort
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortKey)}
                  aria-label="Sort tasks"
                  className="bg-transparent font-semibold text-[var(--tm-ink)] outline-none"
                >
                  {SORT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {chips.length > 0 && <FilterChips chips={chips} onClearAll={clearAll} clearLabel="Clear filters" />}

          <PullToRefresh onRefresh={load} className={`max-h-[calc(100dvh-16rem)] min-h-[240px] space-y-4 overflow-y-auto pr-1 transition-opacity ${tasksQuery.refreshing ? 'opacity-60' : ''}`}>
            {loading ? (
              <SkeletonGrid count={4} />
            ) : visible.groups.length === 0 ? (
              filterCount > 0 || term ? (
                <EmptyState size="compact" title="No tasks match" description="Try another search, or clear the filters." actionLabel="Clear filters" onAction={clearAll} />
              ) : (
                <EmptyState size="compact" title="No tasks yet" description="Tasks you create or are given show up here." actionLabel="New task" onAction={() => setCreating(true)} />
              )
            ) : (
              visible.groups.map((g) => (
                <div key={g.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen(g.id, g.tasks.length)}
                    onClick={() => toggleGroup(g.id, g.tasks.length)}
                    className="mb-1 flex w-full items-center gap-2 px-3 py-1 text-left"
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: GROUP_DOT[g.id] }} />
                    <span className={`text-[11px] font-semibold uppercase tracking-[0.1em] ${g.id === 'overdue' || g.id === 'changes' ? 'text-[var(--tp-red)]' : 'text-[var(--tm-ink-muted)]'}`}>
                      {g.label} <span className="tabular-nums">({g.tasks.length})</span>
                    </span>
                    <span className="h-px flex-1 bg-[var(--tm-border)]" />
                    <ChevronDown className={`h-4 w-4 shrink-0 text-[var(--tm-ink-muted)] transition-transform ${isOpen(g.id, g.tasks.length) ? '' : '-rotate-90'}`} />
                  </button>
                  <div className={`space-y-1 ${isOpen(g.id, g.tasks.length) ? '' : 'hidden'}`}>
                    {g.tasks.map((t) => (
                      <div key={t.id} className={visible.flat.length > 50 ? 'tm-cv' : undefined}>
                        <TaskListRow
                          task={t}
                          selected={t.id === selected?.id}
                          heat={deadlineHeat(t.due_date, OPEN_STATUSES.includes(t.status))}
                          onSelect={() => select(t.id)}
                          feedback={feedback[t.id]}
                          showAssignee={isAdmin && (scope === 'team' || scope === 'all')}
                          meId={me?.id}
                          onFix={() => navigate(`${prefix}/tasks/${t.id}`)}
                        />
                      </div>
                    ))}
                    {g.tasks.length === 0 && (
                      <EmptyState
                        size="compact"
                        className="py-4"
                        title={GROUP_EMPTY[g.id]?.title ?? 'Nothing here'}
                        description={GROUP_EMPTY[g.id]?.description ?? 'Matching tasks show up here.'}
                        actionLabel={GROUP_EMPTY[g.id]?.action}
                        onAction={GROUP_EMPTY[g.id]?.action ? () => setCreating(true) : undefined}
                      />
                    )}
                  </div>
                </div>
              ))
            )}
          </PullToRefresh>
        </section>

        <div className={`min-w-0 ${open ? 'block max-md:fixed max-md:inset-0 max-md:z-[45] max-md:overflow-y-auto max-md:overscroll-contain max-md:bg-[var(--tm-bg)] max-md:px-4 max-md:pb-[calc(5rem+env(safe-area-inset-bottom))] max-md:pt-[calc(env(safe-area-inset-top)+0.75rem)]' : 'hidden lg:block'}`}>
          <button
            type="button"
            onClick={back}
            className="mb-3 inline-flex items-center gap-1 rounded-full px-3 py-2 text-[13px] font-bold text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)] lg:hidden"
          >
            <ChevronLeft className="h-4 w-4" /> All
          </button>
          {loading ? <SkeletonCard lines={6} /> : !selected ? (
            <EmptyState
              icon={<CheckSquare className="h-6 w-6 text-[var(--tm-primary-dark)]" />}
              title="No tasks here"
              description={scope !== 'all' ? 'Nothing in this tab right now.' : 'No tasks match these filters yet.'}
              actionLabel="New task"
              onAction={() => setCreating(true)}
            />
          ) : (
            <div key={selected.id} data-focus-keep className="animate-fade-in">
              <TaskDetailPanel
                task={selected}
                meId={me?.id}
                requestedChanges={
                  scope === 'review' && selected.status === 'changes_requested'
                    ? requested?.taskId === selected.id
                      ? (requested.comments ?? 'No comments were left.')
                      : 'Loading…'
                    : null
                }
                requestedHtml={requested?.taskId === selected.id ? requested.html : false}
                requestedFiles={requested?.taskId === selected.id ? requested.files : undefined}
                busy={busy}
                since={loadedAt}
                onToggleTimer={selected.timer_running ? stopTimer : startTimer}
                onSubmit={() => setSubmitting(true)}
                onOpen={() => navigate(`${prefix}/tasks/${selected.id}`)}
              />
            </div>
          )}
        </div>
      </div>

      {selected && (
        <SubmitReviewModal isOpen={submitting} onClose={() => setSubmitting(false)} task={selected} onSubmitted={load} />
      )}
      <TaskFormModal
        isOpen={creating}
        onClose={() => setCreating(false)}
        defaultProjectId={projectId || undefined}
        onSaved={(t) => navigate(`${prefix}/tasks/${t.id}`)}
      />
    </>
  );
};
