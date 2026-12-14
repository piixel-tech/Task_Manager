import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpDown, Download, TableProperties } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { FilterDate, FilterPill } from '../../components/ui/FilterBar';
import { PageHeader } from '../../components/ui/PageHeader';
import { PillTabs } from '../../components/ui/PillTabs';
import { SkeletonRows } from '../../components/ui/Skeleton';
import { StatusChip, type ChipTone } from '../../components/ui/StatusChip';
import { dailyTasksApi, type DailyProject, type DailyTaskRow } from '../../services/http/dailyTasksApi';
import type { ApiPriority, ApiTaskStatus } from '../../services/http/taskApi';
import { useAuthStore } from '../../store/authStore';
import { clientProject, CSV_HEADERS, DATE_PRESETS, dayLabel, downloadText, groupByDate, monthLabel, PRIORITY_LABEL, PROJECT_HEADER, rangeFor, sortRows, STATUS_LABEL, toCsv, type DatePreset, type SortDir, type SortKey } from './dailyTasksData';

const STATUS_TONE: Record<ApiTaskStatus, ChipTone> = { todo: 'neutral', in_progress: 'warn', submitted: 'info', changes_requested: 'bad', approved: 'ok' };
const PRIORITY_TONE: Record<ApiPriority, ChipTone> = { low: 'neutral', medium: 'info', high: 'warn', urgent: 'bad' };

/** The columns, in order, with what each sorts by. */
const COLUMNS: { key: SortKey; label: string; width: string }[] = [
  { key: 'date', label: CSV_HEADERS[0], width: 'w-[120px]' },
  { key: 'month', label: CSV_HEADERS[1], width: 'w-[100px]' },
  { key: 'title', label: CSV_HEADERS[2], width: 'w-[240px]' },
  { key: 'details', label: CSV_HEADERS[3], width: 'w-[320px]' },
  { key: 'assignee', label: CSV_HEADERS[4], width: 'w-[160px]' },
  { key: 'deadline', label: CSV_HEADERS[5], width: 'w-[120px]' },
  { key: 'status', label: CSV_HEADERS[6], width: 'w-[140px]' },
  { key: 'priority', label: CSV_HEADERS[7], width: 'w-[110px]' },
  { key: 'completed', label: CSV_HEADERS[8], width: 'w-[150px]' }
];

/** The first tab: every project the person can see in one sheet. */
const ALL = 'all';
const PROJECT_COLUMN: { key: SortKey; label: string; width: string } = { key: 'project', label: PROJECT_HEADER, width: 'w-[200px]' };

const STATUS_OPTIONS = [{ value: '', label: 'All statuses' }, ...(Object.keys(STATUS_LABEL) as ApiTaskStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))];

const TD = 'px-3 py-2.5 align-top text-[13px] text-[var(--tm-ink-soft)]';

/**
 * Daily tasks: a read-only, spreadsheet-style list of a project's tasks (one tab per project). Everyone sees only what they may:
 * their own tasks, a head also the members' tasks in the subfolders they head, an admin everyone's. Newest day first, grouped by day.
 */
export const DailyTasksPage: React.FC = () => {
  const me = useAuthStore((s) => s.user);
  const prefix = me?.role === 'admin' ? '/admin' : '/app';
  const month = useMemo(() => rangeFor('this_month'), []);

  const [projects, setProjects] = useState<DailyProject[] | null>(null);
  const [projectId, setProjectId] = useState(ALL);
  const [preset, setPreset] = useState<DatePreset>('this_month');
  const [from, setFrom] = useState(month.from);
  const [to, setTo] = useState(month.to);
  const [person, setPerson] = useState('');
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<DailyTaskRow[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [people, setPeople] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: 'date', dir: 'desc' });

  useEffect(() => {
    dailyTasksApi
      .projects()
      .then((list) => {
        setProjects(list);
      })
      .catch((e) => {
        setProjects([]);
        setError(e instanceof Error ? e.message : 'Could not load your projects');
      });
  }, []);

  // A new project starts with a clean person list.
  useEffect(() => {
    setPerson('');
    setPeople(new Map());
  }, [projectId]);

  useEffect(() => {
    if (from && to && to < from) return;
    let live = true;
    setRows(null);
    dailyTasksApi
      .list({ projectId: projectId === ALL ? undefined : projectId, from: from || undefined, to: to || undefined, assigneeId: person || undefined, status: (status || undefined) as ApiTaskStatus | undefined })
      .then((r) => {
        if (!live) return;
        setRows(r.rows);
        setTruncated(r.truncated);
        setError(null);
        setPeople((prev) => new Map([...prev, ...r.rows.map((x) => [x.assignee.id, x.assignee.name] as [string, string])]));
      })
      .catch((e) => live && (setRows([]), setError(e instanceof Error ? e.message : 'Could not load the tasks')));
    return () => {
      live = false;
    };
  }, [projectId, from, to, person, status]);

  const sorted = useMemo(() => sortRows(rows ?? [], sort.key, sort.dir), [rows, sort]);
  // Grouped by day while the sheet is in date order (newest first by default); any other sort is one flat list.
  const groups = sort.key === 'date' || sort.key === 'month' ? groupByDate(sorted) : null;
  const personOptions = useMemo(() => [{ value: '', label: 'Everyone' }, ...[...people].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label))], [people]);
  const all = projectId === ALL;
  const columns = all ? [COLUMNS[0], PROJECT_COLUMN, ...COLUMNS.slice(1)] : COLUMNS;
  const projectName = all ? 'all-projects' : (projects?.find((p) => p.id === projectId)?.name ?? 'project');

  const pickPreset = (value: string) => {
    const next = value as DatePreset;
    setPreset(next);
    if (next !== 'custom') {
      const r = rangeFor(next);
      setFrom(r.from);
      setTo(r.to);
    }
  };
  const rangeBad = !!from && !!to && to < from;

  const toggleSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'date' || key === 'month' ? 'desc' : 'asc' }));

  const exportCsv = () => downloadText(`daily-tasks-${projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${from || 'start'}-to-${to || 'now'}.csv`, toCsv(sorted, all));

  const cells = (r: DailyTaskRow) => (
    <>
      <td className={`${TD} whitespace-nowrap tabular-nums`}>{dayLabel(r.date)}</td>
      {all && <td className={`${TD} text-[12.5px] font-semibold text-[var(--tm-ink)]`}>{clientProject(r) || '—'}</td>}
      <td className={`${TD} whitespace-nowrap`}>{monthLabel(r.date)}</td>
      <td className={`${TD} font-semibold text-[var(--tm-ink)]`}>
        <Link to={`${prefix}/tasks/${r.id}`} className="hover:underline">
          {r.title}
        </Link>
      </td>
      <td className={`${TD} text-[12.5px]`}>
        <span className="line-clamp-3">{r.details || <span className="text-[var(--tm-ink-muted)]">—</span>}</span>
      </td>
      <td className={`${TD} whitespace-nowrap`}>{r.assignee.name}</td>
      <td className={`${TD} whitespace-nowrap tabular-nums`}>{dayLabel(r.deadline) || '—'}</td>
      <td className={`${TD} whitespace-nowrap`}>
        <StatusChip tone={STATUS_TONE[r.status]} size="sm" dot>
          {STATUS_LABEL[r.status]}
        </StatusChip>
      </td>
      <td className={`${TD} whitespace-nowrap`}>
        <StatusChip tone={PRIORITY_TONE[r.priority]} size="sm">
          {PRIORITY_LABEL[r.priority]}
        </StatusChip>
      </td>
      <td className={`${TD} whitespace-nowrap tabular-nums`}>{dayLabel(r.completed_on) || '—'}</td>
    </>
  );

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Daily tasks"
        description="Every task of a project (or all of them) as one sheet, newest day first."
        actions={
          <Button variant="outline" leftIcon={<Download className="h-4 w-4" />} disabled={!rows || rows.length === 0} onClick={exportCsv} title="Saves a CSV file that opens in Excel">
            Export to Excel / CSV
          </Button>
        }
      />

      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}

      {projects === null ? (
        <SkeletonRows count={4} />
      ) : projects.length === 0 ? (
        <EmptyState icon={<TableProperties className="h-6 w-6" />} title="No projects yet" description="Tasks show up here once you are part of a project." />
      ) : (
        <>
          <PillTabs activeTab={projectId} onChange={setProjectId} tabs={[{ id: ALL, label: 'All' }, ...projects.map((p) => ({ id: p.id, label: p.name }))]} />

          <div className="flex flex-wrap items-center gap-3">
            <FilterPill label="Person" value={person} onChange={setPerson} options={personOptions} />
            <FilterPill label="Date" value={preset} onChange={pickPreset} options={DATE_PRESETS} allValue="this_month" />
            {preset === 'custom' && (
              <>
                <FilterDate label="From" value={from} max={to || undefined} onChange={setFrom} />
                <FilterDate label="To" value={to} min={from || undefined} onChange={setTo} />
              </>
            )}
            <FilterPill label="Status" value={status} onChange={setStatus} options={STATUS_OPTIONS} />
          </div>
          {rangeBad && <p role="alert" className="text-[12.5px] font-medium text-[var(--tm-danger)]">The end date can’t be before the start date.</p>}

          {rows === null && !rangeBad ? (
            <SkeletonRows count={6} />
          ) : sorted.length === 0 ? (
            <EmptyState size="compact" icon={<TableProperties className="h-6 w-6" />} title="No tasks for these filters" description="Try another person, status or date range." />
          ) : (
            <Card className="overflow-hidden p-0">
              {/* Scrolls both ways inside the card: the header row stays on top, and a phone scrolls sideways. */}
              <div className="max-h-[68vh] overflow-auto" tabIndex={0} aria-label="Daily tasks sheet">
                <table className={`tm-stack w-full ${all ? 'min-w-[1560px]' : 'min-w-[1360px]'} table-fixed border-separate border-spacing-0`}>
                  <thead>
                    <tr>
                      {columns.map((c) => {
                        const on = sort.key === c.key;
                        return (
                          <th
                            key={c.key}
                            scope="col"
                            aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                            className={`sticky top-0 z-10 border-b border-[var(--tm-border)] bg-[var(--tm-card-muted)] p-0 text-left ${c.width}`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleSort(c.key)}
                              className="flex w-full items-center gap-1.5 whitespace-nowrap px-3 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--tm-ink-muted)] hover:text-[var(--tm-ink)]"
                            >
                              {c.label}
                              {on ? sort.dir === 'asc' ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" /> : <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />}
                            </button>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {groups
                      ? groups.map((g) => (
                          <React.Fragment key={g.date}>
                            <tr>
                              <th colSpan={columns.length} scope="colgroup" className="border-b border-[var(--tm-border)] bg-[var(--tm-bg-sunken)] px-3 py-1.5 text-left text-[12px] font-bold text-[var(--tm-ink)]">
                                {dayLabel(g.date)} <span className="font-medium text-[var(--tm-ink-muted)]">· {g.rows.length} {g.rows.length === 1 ? 'task' : 'tasks'}</span>
                              </th>
                            </tr>
                            {g.rows.map((r) => (
                              <tr key={r.id} className="border-b border-[var(--tm-border)] hover:bg-[var(--tm-card-muted)]/60">
                                {cells(r)}
                              </tr>
                            ))}
                          </React.Fragment>
                        ))
                      : sorted.map((r) => (
                          <tr key={r.id} className="border-b border-[var(--tm-border)] hover:bg-[var(--tm-card-muted)]/60">
                            {cells(r)}
                          </tr>
                        ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {truncated && <p className="text-[12.5px] text-[var(--tm-ink-muted)]">Only the newest 2000 tasks are shown. Narrow the dates to see the rest.</p>}
        </>
      )}
    </div>
  );
};
